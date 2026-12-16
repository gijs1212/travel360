import {useState} from 'react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';
import type {WatchState} from '../../../packages/story.ts';
import {cloudTripPath} from './navigation.ts';

export function WatchTogether({trip,canHost,join}:{trip:Trip;canHost:boolean;join:(state:WatchState)=>void}){
  const [code,setCode]=useState(()=>new URLSearchParams(location.search).get('samen')??'');
  const [room,setRoom]=useState<WatchState>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [copied,setCopied]=useState(false);
  async function connect(create:boolean){
    setBusy(true);setError('');setCopied(false);
    try{
      const state=create?await api<WatchState>('/watch','POST',{tripId:trip.id}):await api<WatchState>('/watch/'+encodeURIComponent(code.trim()));
      if(state.tripId!==trip.id)throw new Error('Gebruik de uitnodigingslink voor de reis die bij deze sessie hoort.');
      setRoom(state);
    }catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  const invite=room?location.origin+cloudTripPath(trip)+'?samen='+room.id:undefined;
  return <section className="surface" aria-label="Samen kijken"><h2>Samen kijken</h2>
    {!room&&<>
      <form className="inline" onSubmit={event=>{event.preventDefault();void connect(false);}}><label>Code van de kijksessie<input value={code} onChange={event=>setCode(event.target.value)} maxLength={36} required/></label><button className="button outline small" disabled={busy}>Sessie openen</button></form>
      {canHost&&<button type="button" className="button primary" disabled={busy} onClick={()=>void connect(true)}>Kijksessie aanmaken</button>}
    </>}
    {room&&<>
      <label>Uitnodigingslink<input value={invite} readOnly/></label>
      <div className="inline"><button className="button outline small" onClick={()=>void navigator.clipboard.writeText(invite!).then(()=>setCopied(true)).catch(()=>setError('Kopiëren is niet beschikbaar.'))}>Link kopiëren</button><button className="button primary" onClick={()=>join(room)}>Samen kijken starten</button></div>
      {copied&&<p role="status">Kijklink gekopieerd.</p>}
    </>}
    {error&&<p role="alert" className="error">{error}</p>}
  </section>;
}
