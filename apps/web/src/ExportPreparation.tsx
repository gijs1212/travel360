import {useEffect,useRef,useState} from 'react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';

type State={state:'idle'|'preparing'|'ready'|'cancelled'|'failed';completed:number;total:number;error?:string;cancellable?:boolean};

export function ExportPreparation({trip,offlineSaved}:{trip:Trip;offlineSaved?:()=>void}){
  const [status,setStatus]=useState<State>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [yaw,setYaw]=useState('');
  const [offlineProgress,setOfflineProgress]=useState<number>();
  const offlineTask=useRef<AbortController|null>(null);
  useEffect(()=>()=>offlineTask.current?.abort(),[]);
  const base='/trips/'+trip.id+'/export';
  const revision='?revision='+trip.revision;
  const path=base+'/prepare'+revision;
  useEffect(()=>{
    let active=true;
    const read=()=>void api<State>(path).then(value=>{if(active)setStatus(value);}).catch(error=>{if(active)setError(error.message);});
    read();
    const timer=setInterval(read,status?.state==='preparing'?1300:4000);
    return ()=>{active=false;clearInterval(timer);};
  },[path,status?.state]);
  async function change(method:'POST'|'DELETE'){
    setBusy(true);setError('');
    try{setStatus(await api<State>(path,method));}
    catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  async function saveOffline(){
    const controller=new AbortController();
    offlineTask.current=controller;setBusy(true);setError('');setOfflineProgress(0);
    try{
      const response=await fetch('/api/v1'+base+revision,{signal:controller.signal,cache:'no-store'});
      if(!response.ok)throw new Error('Het reisarchief kon niet worden opgehaald.');
      const reader=response.body?.getReader();
      if(!reader)throw new Error('Deze browser kan het reisarchief niet lezen.');
      const chunks:BlobPart[]=[];let received=0;
      const length=Number(response.headers.get('Content-Length')||0);
      if(length>1024*1024*1024){await reader.cancel();throw new Error('Dit reisarchief is groter dan 1 GB.');}
      try{
        while(true){
          const {done,value}=await reader.read();
          if(done)break;
          received+=value.byteLength;
          if(received>1024*1024*1024){await reader.cancel();throw new Error('Dit reisarchief is groter dan 1 GB.');}
          chunks.push(value.slice().buffer);
          if(length)setOfflineProgress(Math.min(50,Math.round(received/length*50)));
        }
      }finally{reader.releaseLock();}
      const {importArchive}=await import('./archive-io.ts');
      await importArchive(new File(chunks,trip.title+'.travel360',{type:'application/zip'}),{signal:controller.signal,progress:percent=>setOfflineProgress(50+Math.round(percent/2))});
      offlineSaved?.();
    }catch(error){if(!controller.signal.aborted)setError((error as Error).message);}
    finally{offlineTask.current=null;setBusy(false);setOfflineProgress(undefined);}
  }
  return <section aria-label="Reisarchief voorbereiden">
    <h3>{trip.title}</h3>
    <p>Een gedownloade kopie blijft op dit apparaat staan nadat cloudtoegang is ingetrokken.</p>
    {status?.state==='preparing'&&<div className="upload-progress"><span role="status">{status.total?`${status.completed} van ${status.total} bestanden toegevoegd`:'Reisarchief voorbereiden…'}</span>
      <progress aria-label="Voortgang reisarchief" max={status.total||undefined} value={status.total?status.completed:undefined}/>
      {status.cancellable&&<button className="button outline small" disabled={busy} onClick={()=>void change('DELETE')}>Voorbereiding annuleren</button>}</div>}
    {status?.state==='ready'&&<div className="inline"><a href={'/api/v1'+base+revision} className="button primary">Reisarchief downloaden</a>
      {offlineSaved&&<button className="button outline" disabled={busy} onClick={()=>void saveOffline()}>Offline bewaren in bibliotheek</button>}</div>}
    {offlineProgress!==undefined&&<div className="upload-progress"><span role="status">Reis offline opslaan… {offlineProgress}%</span><progress aria-label="Offline opslaan" value={offlineProgress} max={100}/><button className="button outline small" onClick={()=>offlineTask.current?.abort()}>Annuleren</button></div>}
    {status&&['idle','cancelled','failed'].includes(status.state)&&<>
      {status.state==='cancelled'&&<p role="status">Voorbereiding geannuleerd.</p>}
      <button className="button primary" disabled={busy} onClick={()=>void change('POST')}>{status.state==='idle'?'Archief voorbereiden':'Opnieuw voorbereiden'}</button>
    </>}
    {(error||status?.error)&&<p className="error" role="alert">{error||status?.error}</p>}
    <div className="surface"><h3>MP4 met reismedia</h3><form onSubmit={event=>{
      event.preventDefault();
      const bridge=(window as Window&{ReactNativeWebView?:{postMessage:(message:string)=>void}}).ReactNativeWebView;
      if(bridge){bridge.postMessage(JSON.stringify({type:'export-mp4',trip:trip.id,title:trip.title,yaw}));return;}
      const link=document.createElement('a');link.href='/api/v1'+base+'/movie'+(yaw?`?yaw=${encodeURIComponent(yaw)}`:'');link.download='Reis.mp4';link.click();
    }}><p>Foto’s en video’s worden in reisvolgorde samengevoegd. 360°-beelden krijgen een vaste kijkrichting. Maximaal 80 media-items en 12 minuten.</p>
      <label>Kijkrichting voor alle 360°-beelden (optioneel)<input type="number" min={-180} max={180} value={yaw} onChange={event=>setYaw(event.target.value)} placeholder="Kijkrichting per media-item"/></label>
      <button className="button outline small">MP4 downloaden</button>
    </form></div>
  </section>;
}
