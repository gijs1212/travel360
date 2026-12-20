import {useEffect,useRef,useState} from 'react';
import {Monitor} from 'lucide-react';
import type {Trip} from '../../../packages/domain.ts';
import type {WatchState} from '../../../packages/story.ts';
import {api} from './api.ts';

type Pairing={code:string;expiresAt:number;status:'waiting'|'paired'|'connected'|'expired'};
export function TvPairing({trip,roomId,slideId,join}:{trip:Trip;roomId?:string;slideId?:string;join:(state:WatchState)=>void}){
  const [room,setRoom]=useState<WatchState>();
  const [pairing,setPairing]=useState<Pairing>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  const path=room?'/watch/'+room.id+'/tv':undefined;
  useEffect(()=>{
    if(!path||!pairing||pairing.status==='connected'||pairing.status==='expired')return;
    let active=true,running=false;
    const poll=async()=>{
      if(running||!navigator.onLine)return;
      running=true;
      try{const state=await api<Pairing>(path);if(active)setPairing(state);}
      catch(error){if(active)setError((error as Error).message);}
      finally{running=false;}
    };
    const timer=setInterval(()=>void poll(),1500);
    return()=>{active=false;clearInterval(timer);};
  },[path,pairing?.status]);
  async function create(){
    setBusy(true);setError('');
    try{
      const state=room??(roomId?await api<WatchState>('/watch/'+roomId):await api<WatchState>('/watch','POST',{tripId:trip.id,slideId}));
      const result=await api<Pairing>('/watch/'+state.id+'/tv','POST',{});
      if(alive.current){setRoom(state);setPairing(result);}
    }catch(error){if(alive.current)setError((error as Error).message);}
    finally{if(alive.current)setBusy(false);}
  }
  async function start(){
    if(!room||!path)return;
    setBusy(true);setError('');
    try{
      await api<Pairing>(path,'PATCH',{});
      if(alive.current)join({...room,paused:false});
    }catch(error){if(alive.current)setError((error as Error).message);}
    finally{if(alive.current)setBusy(false);}
  }
  return <section className="tv-pairing" aria-label="Tv-koppeling">
    <h2>Televisie verbinden</h2>
    <p>Open <strong>{location.host}/tv</strong> op je smart-tv. Vul de code in en start de stream hier.</p>
    {!pairing&&<button type="button" className="button primary" disabled={busy} onClick={()=>void create()}><Monitor size={17}/> Tv-code maken</button>}
    {pairing&&<>
      <output className="tv-code" aria-label="Tv-code">{pairing.code}</output>
      <p role="status">{pairing.status==='paired'?'Tv gevonden. Bevestig om de reis te streamen.':pairing.status==='expired'?'De code is verlopen. Maak een nieuwe code.':pairing.status==='connected'?'De tv is verbonden.':'Wacht op de tv. De code is vijf minuten geldig.'}</p>
      <div className="inline">
        <button type="button" className="button outline small" disabled={busy} onClick={()=>void create()}>Nieuwe code</button>
        <button type="button" className="button primary" disabled={busy||pairing.status!=='paired'} onClick={()=>void start()}>Stream starten</button>
      </div>
    </>}
    {error&&<p role="alert" className="error">{error}</p>}
  </section>;
}
