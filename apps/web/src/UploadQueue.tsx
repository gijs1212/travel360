import {useEffect,useRef,useState} from 'react';
import {CloudUpload,WifiOff,ArrowRight} from 'lucide-react';
import {connection,uploadAllowed,type UploadPolicy} from './network.ts';
import {queued,removeJob,runJob,stagedFiles,storeJob,type UploadJob} from './outbox.ts';
import {UploadControl,type UploadStatus} from './uploads.ts';

export function UploadQueue({uid,policy,completed,visible,openQueue,edit,compare}:{uid:string;policy:UploadPolicy;completed:(job:UploadJob)=>void;visible:boolean;openQueue:()=>void;edit:(job:UploadJob,files:Map<string,File>)=>void;compare:(job:UploadJob,files:Map<string,File>)=>Promise<void>}){
  const [jobs,setJobs]=useState<UploadJob[]>([]);
  const [active,setActive]=useState('');
  const [progress,setProgress]=useState<UploadStatus>();
  const [error,setError]=useState('');
  const [,setNetworkVersion]=useState(0);
  const wake=useRef<(manual?:boolean)=>void>(()=>{});
  const control=useRef<UploadControl|undefined>(undefined);
  const callback=useRef(completed);
  callback.current=completed;
  useEffect(()=>{
    let alive=true;
    let running=false;
    let restart=false;
    let workerJob:string|undefined;
    let workerLastSeen=0;
    setActive('');setProgress(undefined);
    async function check(manual=false){
      if(!alive)return;
      try{
        const jobs=await queued(uid);
        if(!alive)return;
        setJobs(jobs);
        if(workerJob&&(!jobs.some(job=>job.id===workerJob)||Date.now()-workerLastSeen>65000)){workerJob=undefined;setActive('');setProgress(undefined);}
        if(running||workerJob||!navigator.onLine||(!manual&&!uploadAllowed(policy)))return;
        if(!navigator.locks){setError('Deze browser ondersteunt geen veilige automatische uploadwachtrij.');return;}
        const job=jobs.find(job=>job.state==='waiting'&&(manual||!job.retryAt||job.retryAt<=Date.now()));
        if(!job)return;
        running=true;
        let completed=false;
        const task=new UploadControl(status=>{if(alive)setProgress(status);});
        control.current=task;
        try{
          await navigator.locks.request('travel360-upload-outbox',{ifAvailable:true},async lock=>{
            if(!lock||!alive)return;
            const latest=(await queued(uid)).find(item=>item.id===job.id);
            if(latest?.state!=='waiting')return;
            setActive(latest.id);
            await runJob(latest,task);
            completed=!(await queued(uid)).some(item=>item.id===job.id);
          });
          if(alive&&completed)callback.current(job);
        }finally{
          running=false;
          if(alive){
            control.current=undefined;setActive('');setProgress(undefined);
            setJobs(await queued(uid));
            if(completed||restart){restart=false;void check(manual);}
          }
        }
      }catch(error){if(alive)setError((error as Error).message);}
    }
    wake.current=manual=>void check(manual);
    const workerMessage=(event:MessageEvent)=>{
      const message=event.data;
      if(message?.uid!==uid)return;
      if(message.type==='travel360-upload-progress'){
        workerJob=message.jobId;workerLastSeen=Date.now();setActive(workerJob??'');setProgress(message.progress);
        void queued(uid).then(value=>{if(alive)setJobs(value);}).catch(()=>{});
      }else if(message.type==='travel360-upload-finished'){
        workerJob=undefined;setActive('');setProgress(undefined);
        if(message.completed)callback.current(message.completed);
        void check();
      }
    };
    navigator.serviceWorker?.addEventListener('message',workerMessage);
    const refresh=()=>void check();
    const foreground=()=>{if(!document.hidden)refresh();};
    const network=()=>{setNetworkVersion(value=>value+1);if(running){restart=true;control.current?.cancel();}else void check();};
    void check();
    window.addEventListener('travel360-outbox',refresh);
    window.addEventListener('online',network);
    window.addEventListener('offline',network);
    window.addEventListener('travel360-network',network);
    document.addEventListener('visibilitychange',foreground);
    const info=connection();
    info?.addEventListener('change',network);
    const interval=setInterval(refresh,20000);
    return ()=>{
      alive=false;control.current?.cancel();wake.current=()=>{};
      window.removeEventListener('travel360-outbox',refresh);
      navigator.serviceWorker?.removeEventListener('message',workerMessage);
      window.removeEventListener('online',network);
      window.removeEventListener('offline',network);
      window.removeEventListener('travel360-network',network);
      document.removeEventListener('visibilitychange',foreground);
      info?.removeEventListener('change',network);
      clearInterval(interval);
    };
  },[uid,policy]);
  const allowed=uploadAllowed(policy);
  const current=jobs.find(job=>job.id===active);
  const waiting=jobs.filter(job=>job.state==='waiting');
  const currentProgress=progress?.batch;
  const percent=currentProgress&&currentProgress.total>0?Math.round(currentProgress.sent/currentProgress.total*100):undefined;
  const mb=(bytes:number)=>new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(bytes/1024/1024)+' MB';
  const progressView=current&&<div className="queue-progress">
    <strong>{current.trip.title}</strong>
    <div className="queue-progress-label"><span>{progress?.name||'Reis voorbereiden…'}</span>{percent!==undefined&&<span>{percent}%</span>}</div>
    <progress aria-label="Uploadvoortgang" value={currentProgress&&currentProgress.total>0?currentProgress.sent:undefined} max={currentProgress?.total||undefined}/>
    {currentProgress&&currentProgress.count>0&&<small>{mb(currentProgress.sent)} van {mb(currentProgress.total)} · Bestand {currentProgress.index} van {currentProgress.count}</small>}
  </div>;
  if(!visible){
    if(!jobs.length)return null;
    return <aside className="upload-mini" aria-label="Uploadstatus">
      <div className="upload-mini-header">
        {allowed?<CloudUpload size={20}/>:<WifiOff size={20}/>}
        <div role="status"><strong>{current?'Uploaden gestart':waiting.length?'Klaar voor uploaden':'Uploadwachtrij'}</strong>
          {!current&&<p>{waiting.length?(!navigator.onLine?'Geen internet. Automatische upload zodra je weer verbonden bent.':!allowed?'Wacht op wifi.':'De upload start automatisch.'):'Bekijk je klaargezette wijzigingen.'}</p>}</div>
        <button className="icon-btn" type="button" aria-label="Uploadwachtrij bekijken" onClick={openQueue}><ArrowRight size={19}/></button>
      </div>
      {!current&&waiting[0]&&<small>{waiting[0].trip.title}</small>}{progressView}{jobs.length>1&&<small>{jobs.length} reizen in de wachtrij</small>}
    </aside>;
  }
  async function pause(job:UploadJob){
    if(job.id===active)control.current?.cancel();
    await storeJob({...job,state:job.state==='paused'?'waiting':'paused',error:undefined,retryAt:undefined,attempts:undefined});
  }
  return <section className="surface upload-queue"><h2>Klaargezette uploads</h2>
    <p>Bestanden blijven op dit apparaat staan totdat de upload is afgerond. Bij wifi-only moet Travel360 open zijn. Ondersteunde browsers kunnen met je toestemming ook op de achtergrond uploaden.</p>
    {!navigator.onLine&&<p>{policy==='wifi'?'Wacht op een internetverbinding en wifi.':'De upload start zodra internet terug is en Travel360 open is.'}</p>}
    {policy==='wifi'&&!allowed&&navigator.onLine&&<p>Wacht op wifi. Je verbinding is als mobiel netwerk herkend.</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    {!jobs.length&&<p>Er staan geen uploads klaar.</p>}
    <ul>{jobs.map(job=><li key={job.id}><div>
      <strong>{job.trip.title}</strong><p>{job.trip.published?'Publiceren na upload':'Concept'} · {job.fileIDs.length} bestanden · {active===job.id?'Bezig met uploaden':job.state==='paused'?'Gepauzeerd':job.state==='conflict'?'Wijziging controleren':job.state==='error'?'Opnieuw proberen':job.retryAt&&job.retryAt>Date.now()?'Wacht op nieuwe poging':'Klaargezet'}</p>
      {job.dayIDs?.length?<p>{job.trip.days.filter(day=>job.dayIDs?.includes(day.id)).map(day=>day.title).join(' · ')}</p>:null}
      {job.error&&<p className="error">{job.error}</p>}
      {active===job.id&&progressView}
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
      {(job.state==='error'||job.state==='waiting'&&job.error)&&<button className="button outline small" disabled={active===job.id} onClick={()=>void storeJob({...job,state:'waiting',retryAt:undefined,attempts:undefined,error:undefined})}>Opnieuw proberen</button>}
      <button className="button flat small" onClick={()=>{if(window.confirm('Verwijder de klaargezette upload voor ‘'+job.trip.title+'’ van dit apparaat?'))void (async()=>{
        if(active===job.id)control.current?.cancel();
        await removeJob(job.id);
      })().catch(error=>setError(error.message));}}>Verwijderen</button>
    </div></li>)}</ul>
    {jobs.some(job=>job.state==='waiting')&&policy==='wifi'&&!allowed&&navigator.onLine&&
      <button className="button outline small" onClick={()=>wake.current(true)}>Upload nu via deze verbinding</button>}
  </section>;
}
