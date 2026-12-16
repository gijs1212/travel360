import {useEffect,useState} from 'react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';

type State={state:'idle'|'preparing'|'ready'|'cancelled'|'failed';completed:number;total:number;error?:string;cancellable?:boolean};

export function ExportPreparation({trip}:{trip:Trip}){
  const [status,setStatus]=useState<State>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [yaw,setYaw]=useState('');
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
  return <section aria-label="Reisarchief voorbereiden">
    <h3>{trip.title}</h3>
    <p>Een gedownloade kopie blijft op dit apparaat staan nadat cloudtoegang is ingetrokken.</p>
    {status?.state==='preparing'&&<div className="upload-progress"><span role="status">{status.total?`${status.completed} van ${status.total} bestanden toegevoegd`:'Reisarchief voorbereiden…'}</span>
      <progress aria-label="Voortgang reisarchief" max={status.total||undefined} value={status.total?status.completed:undefined}/>
      {status.cancellable&&<button className="button outline small" disabled={busy} onClick={()=>void change('DELETE')}>Voorbereiding annuleren</button>}</div>}
    {status?.state==='ready'&&<a href={'/api/v1'+base+revision} className="button primary">Reisarchief downloaden</a>}
    {status&&['idle','cancelled','failed'].includes(status.state)&&<>
      {status.state==='cancelled'&&<p role="status">Voorbereiding geannuleerd.</p>}
      <button className="button primary" disabled={busy} onClick={()=>void change('POST')}>{status.state==='idle'?'Archief voorbereiden':'Opnieuw voorbereiden'}</button>
    </>}
    {(error||status?.error)&&<p className="error" role="alert">{error||status?.error}</p>}
    <details className="surface"><summary>MP4 met reismedia</summary><form onSubmit={event=>{
      event.preventDefault();
      const link=document.createElement('a');link.href='/api/v1'+base+'/movie'+(yaw?`?yaw=${encodeURIComponent(yaw)}`:'');link.download='Reis.mp4';link.click();
    }}><p>Foto’s en video’s worden in reisvolgorde samengevoegd. 360°-beelden krijgen een vaste kijkrichting.</p>
      <label>Kijkrichting voor alle 360°-beelden (optioneel)<input type="number" min={-180} max={180} value={yaw} onChange={event=>setYaw(event.target.value)} placeholder="Kijkrichting per media-item"/></label>
      <button className="button outline small">MP4 downloaden</button>
    </form></details>
  </section>;
}
