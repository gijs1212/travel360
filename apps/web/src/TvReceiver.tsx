import {lazy,Suspense,useCallback,useEffect,useRef,useState} from 'react';
import {Monitor} from 'lucide-react';
import {api} from './api.ts';
import {defaults,story,togetherTextBudget,type WatchState} from '../../../packages/story.ts';
import type {Trip} from '../../../packages/domain.ts';

const Story=lazy(()=>import('./Story.tsx').then(module=>({default:module.Story})));
type State={status:'unpaired'|'paired'}|{status:'connected';watch:WatchState;trip:Trip;journey?:Trip['days'][number]['routes'];mapStyle?:string};
const nothing=()=>{};
const source=async(tripId:string,assetId:string)=>'/api/v1/tv/trips/'+tripId+'/assets/'+assetId;
export function TvReceiver(){
  const [state,setState]=useState<State>({status:'unpaired'});
  const [code,setCode]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [settings,setSettings]=useState(defaults);
  const disconnected=useRef(false);
  useEffect(()=>{
    if(state.status==='connected')return;
    let alive=true,running=false;
    const refresh=async()=>{
      if(running||disconnected.current||!navigator.onLine)return;
      running=true;
      try{const next=await api<State>('/tv/state');if(alive)setState(next);}
      catch(error){if(alive)setError((error as Error).message);}
      finally{running=false;}
    };
    void refresh();
    const timer=setInterval(()=>{if(state.status==='paired')void refresh();},1500);
    window.addEventListener('online',refresh);
    return()=>{alive=false;clearInterval(timer);window.removeEventListener('online',refresh);};
  },[state.status]);
  const disconnect=useCallback(()=>{
    disconnected.current=true;
    void api('/tv/session','DELETE').catch(()=>{}).finally(()=>{setState({status:'unpaired'});setCode('');setError('');});
  },[]);
  async function pair(){
    disconnected.current=false;setBusy(true);setError('');
    try{setState(await api<State>('/tv/pair','POST',{code}));}
    catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  if(state.status==='connected'){
    const slides=story(state.trip,togetherTextBudget,undefined,undefined,state.journey);
    const start=Math.max(0,slides.findIndex(slide=>slide.id===state.watch.slideId));
    return <div className="tv-receiver"><Suspense fallback={<p>Reis laden…</p>}><Story slides={slides} source={source} mapStyle={state.mapStyle} online settings={settings} change={setSettings} close={disconnect} complete={nothing} position={nothing} start={start} tv watch={{id:state.watch.id,leader:false,paused:state.watch.paused,receiver:true}}/></Suspense></div>;
  }
  return <main className="tv-receiver"><section className="tv-entry">
    <Monitor size={40}/><strong>Travel360</strong>
    <h1>{state.status==='paired'?'Wachten op de telefoon':'Koppel je televisie'}</h1>
    {state.status==='unpaired'?<form onSubmit={event=>{event.preventDefault();void pair();}}>
      <label>Voer de 6-cijferige tv-code in<input autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} pattern="[0-9]{6}" value={code} onChange={event=>setCode(event.target.value.replace(/\D/g,'').slice(0,6))} required/></label>
      <button className="button primary" disabled={busy||code.length!==6}>Tv verbinden</button>
    </form>:<><p role="status">Bevestig de stream op je telefoon.</p><button className="button outline" onClick={disconnect}>Andere code invoeren</button></>}
    {error&&<p role="alert" className="error">{error}</p>}
  </section></main>;
}
