import {useEffect,useRef,useState} from 'react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';
import type {WatchState} from '../../../packages/story.ts';
import {cloudTripPath} from './navigation.ts';

export function WatchTogether({trip,canHost,join,receiver=false}:{trip:Trip;canHost:boolean;join:(state:WatchState,receiver?:boolean)=>void;receiver?:boolean}){
  const [code,setCode]=useState(()=>new URLSearchParams(location.search).get('samen')??'');
  const [room,setRoom]=useState<WatchState>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [copied,setCopied]=useState(false);
  const [created,setCreated]=useState(false);
  const mounted=useRef(true);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  async function connect(create:boolean){
    setBusy(true);setError('');setCopied(false);
    try{
      const state=create?await api<WatchState>('/watch','POST',{tripId:trip.id}):await api<WatchState>('/watch/'+encodeURIComponent(code.trim()));
      if(!mounted.current)return;
      if(state.tripId!==trip.id)throw new Error('Gebruik de uitnodigingslink voor de reis die bij deze sessie hoort.');
      setRoom(state);setCreated(create);
      if(receiver)join(state,true);
    }catch(error){if(mounted.current)setError((error as Error).message);}
    finally{if(mounted.current)setBusy(false);}
  }
  useEffect(()=>{
    if(receiver&&code)void connect(false);
  },[receiver]);
  const invite=room?location.origin+cloudTripPath(trip)+'?samen='+room.id:undefined;
  function start(){if(room)join(created?{...room,paused:false}:room,receiver);}
  return <section className="surface" aria-label={receiver?'Tv-kijksessie':'Samen kijken'}><h2>{receiver?'Tv-kijksessie':'Samen kijken'}</h2>

    {!room&&<>
      {(!receiver)&&<form className="inline" onSubmit={event=>{event.preventDefault();void connect(false);}}><label>Code van de kijksessie<input value={code} onChange={event=>setCode(event.target.value)} maxLength={36} required/></label><button className="button outline small" disabled={busy}>Sessie openen</button></form>}
      {canHost&&!receiver&&<button type="button" className="button primary" disabled={busy} onClick={()=>void connect(true)}>Kijksessie aanmaken</button>}
      {receiver&&busy&&<p role="status">Tv verbinden…</p>}
    </>}
    {room&&<>
      {!receiver&&<>
        <label>Uitnodigingslink<input value={invite} readOnly/></label>
        <div className="inline">
          <button className="button outline small" onClick={()=>void navigator.clipboard.writeText(invite!).then(()=>setCopied(true)).catch(()=>setError('Kopiëren is niet beschikbaar.'))}>Link kopiëren</button>
          <button className="button primary" onClick={start}>Samen kijken starten</button>
        </div>
      </>}
      {receiver&&<button className="button primary" onClick={start}>Op tv afspelen</button>}
      {copied&&<p role="status">Kijklink gekopieerd.</p>}
    </>}
    {error&&<p role="alert" className="error">{error}</p>}
  </section>;
}
