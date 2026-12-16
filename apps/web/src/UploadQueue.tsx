import {useEffect,useRef,useState} from 'react';
import {connection,uploadAllowed,type UploadPolicy} from './network.ts';
import {queued,removeJob,runJob,stagedFiles,storeJob,type UploadJob} from './outbox.ts';
import {UploadControl,type UploadStatus} from './uploads.ts';

export function UploadQueue({uid,policy,completed,visible,edit,compare}:{uid:string;policy:UploadPolicy;completed:(job:UploadJob)=>void;visible:boolean;edit:(job:UploadJob,files:Map<string,File>)=>void;compare:(job:UploadJob,files:Map<string,File>)=>Promise<void>}){
  const [jobs,setJobs]=useState<UploadJob[]>([]);
  const [active,setActive]=useState('');
  const [progress,setProgress]=useState<UploadStatus>();
  const [error,setError]=useState('');
  const wake=useRef<(manual?:boolean)=>void>(()=>{});
  const control=useRef<UploadControl|undefined>(undefined);
  const callback=useRef(completed);
  callback.current=completed;
  useEffect(()=>{
    let alive=true;
    let running=false;
    setActive('');setProgress(undefined);
    async function check(manual=false){
      if(!alive)return;
      try{
        const jobs=await queued(uid);
        if(!alive)return;
        setJobs(jobs);
        if(running||!navigator.onLine||(!manual&&!uploadAllowed(policy)))return;
        if(!navigator.locks){setError('Deze browser ondersteunt geen veilige automatische uploadwachtrij.');return;}
        const job=jobs.find(job=>job.state==='waiting');
        if(!job)return;
        running=true;
        let completed=false;
        const task=new UploadControl(status=>{if(alive)setProgress(status);});
        control.current=task;setActive(job.id);
        try{
          await navigator.locks.request('travel360-upload-outbox',{ifAvailable:true},async lock=>{
            if(!lock||!alive)return;
            const latest=(await queued(uid)).find(item=>item.id===job.id);
            if(latest?.state!=='waiting')return;
            await runJob(latest,task);
            completed=!(await queued(uid)).some(item=>item.id===job.id);
          });
          if(alive&&completed)callback.current(job);
        }finally{
          running=false;
          if(alive){
            control.current=undefined;setActive('');setProgress(undefined);
            setJobs(await queued(uid));
            if(completed)void check(manual);
          }
        }
      }catch(error){if(alive)setError((error as Error).message);}
    }
    wake.current=manual=>void check(manual);
    const refresh=()=>void check();
    const foreground=()=>{if(!document.hidden)refresh();};
    const network=()=>{control.current?.cancel();void check();};
    void check();
    window.addEventListener('travel360-outbox',refresh);
    window.addEventListener('online',network);
    window.addEventListener('offline',network);
    document.addEventListener('visibilitychange',foreground);
    const info=connection();
    info?.addEventListener('change',network);
    const interval=setInterval(refresh,20000);
    return ()=>{
      alive=false;control.current?.cancel();wake.current=()=>{};
      window.removeEventListener('travel360-outbox',refresh);
      window.removeEventListener('online',network);
      window.removeEventListener('offline',network);
      document.removeEventListener('visibilitychange',foreground);
      info?.removeEventListener('change',network);
      clearInterval(interval);
    };
  },[uid,policy]);
  if(!visible)return null;
  const allowed=uploadAllowed(policy);
  async function pause(job:UploadJob){
    if(job.id===active)control.current?.cancel();
    await storeJob({...job,state:job.state==='paused'?'waiting':'paused',error:undefined});
  }
  return <section className="surface upload-queue"><h2>Klaargezette uploads</h2>
    <p>Bestanden blijven op dit apparaat staan totdat de upload is afgerond. Bij wifi-only moet Travel360 open zijn. Ondersteunde browsers kunnen met je toestemming ook op de achtergrond uploaden.</p>
    {!navigator.onLine&&<p>{policy==='wifi'?'Wacht op een internetverbinding en wifi.':'De upload start zodra internet terug is en Travel360 open is.'}</p>}
    {policy==='wifi'&&!allowed&&navigator.onLine&&<p>Wacht op wifi. Als deze browser wifi niet kan herkennen, kun je de upload zelf starten of wifi en mobiele data toestaan.</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    {!jobs.length&&<p>Er staan geen uploads klaar.</p>}
    <ul>{jobs.map(job=><li key={job.id}><div>
      <strong>{job.trip.title}</strong><p>{job.trip.published?'Publiceren na upload':'Concept'} · {job.fileIDs.length} bestanden · {active===job.id?'Bezig met uploaden':job.state==='paused'?'Gepauzeerd':job.state==='conflict'?'Wijziging controleren':job.state==='error'?'Opnieuw proberen':'Klaargezet'}</p>
      {job.dayIDs?.length?<p>{job.trip.days.filter(day=>job.dayIDs?.includes(day.id)).map(day=>day.title).join(' · ')}</p>:null}
      {job.error&&<p className="error">{job.error}</p>}
      {active===job.id&&progress&&<><span>{progress.name}</span><progress aria-label="Uploadvoortgang" value={progress.sent} max={progress.total}/></>}
    </div><div className="inline">
      {job.state==='conflict'&&job.base&&<button className="button outline small" onClick={()=>void (async()=>{
        await compare(job,await stagedFiles(job));
      })().catch(error=>setError(error.message))}>Wijzigingen vergelijken</button>}
      {!(job.state==='conflict'&&job.base)&&<button className="button outline small" disabled={active===job.id} onClick={()=>void (async()=>{
        const paused={...job,state:'paused' as const,error:undefined};
        await storeJob(paused);
        edit(paused,await stagedFiles(paused));
      })().catch(error=>setError(error.message))}>Bewerken</button>}
      {['waiting','paused'].includes(job.state)&&<button className="button outline small" onClick={()=>void pause(job).catch(error=>setError(error.message))}>{job.state==='paused'?'Hervatten':'Pauzeren'}</button>}
      {job.state==='error'&&<button className="button outline small" onClick={()=>void storeJob({...job,state:'waiting',error:undefined})}>Opnieuw proberen</button>}
      <button className="button flat small" onClick={()=>{if(window.confirm('Verwijder de klaargezette upload voor ‘'+job.trip.title+'’ van dit apparaat?'))void (async()=>{
        if(active===job.id)control.current?.cancel();
        await removeJob(job.id);
      })().catch(error=>setError(error.message));}}>Verwijderen</button>
    </div></li>)}</ul>
    {jobs.some(job=>job.state==='waiting')&&policy==='wifi'&&!allowed&&navigator.onLine&&
      <button className="button outline small" onClick={()=>wake.current(true)}>Upload nu via deze verbinding</button>}
  </section>;
}
