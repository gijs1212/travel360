import {useEffect,useRef,useState} from 'react';
import {Cast} from 'lucide-react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';
import type {WatchState} from '../../../packages/story.ts';
import {cloudTripPath} from './navigation.ts';

type PresentationWindow=Window&{PresentationRequest?:new(url:string)=>{start:()=>Promise<unknown>}};

export function WatchTogether({trip,canHost,join,tv=false,receiver=false}:{trip:Trip;canHost:boolean;join:(state:WatchState,receiver?:boolean)=>void;tv?:boolean;receiver?:boolean}){
  const [code,setCode]=useState(()=>new URLSearchParams(location.search).get('samen')??'');
  const [room,setRoom]=useState<WatchState>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [copied,setCopied]=useState(false);
  const [created,setCreated]=useState(false);
  const [screenNotice,setScreenNotice]=useState('');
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
  const tvLink=invite?invite+'&tv=1':undefined;
  function start(){if(room)join(created?{...room,paused:false}:room,receiver);}
  async function present(){
    const Request=(window as PresentationWindow).PresentationRequest;
    if(!Request||!tvLink){setScreenNotice('Open de tv-link in de browser van je tv of cast het browsertabblad.');return;}
    setScreenNotice('');
    try{await new Request(tvLink).start();if(mounted.current)start();}
    catch{if(mounted.current)setScreenNotice('Geen scherm verbonden. Open de tv-link op de tv of gebruik Casten in je browser.');}
  }
  return <section className="surface" aria-label={tv||receiver?'Tv-kijksessie':'Samen kijken'}><h2>{tv||receiver?'Tv-kijksessie':'Samen kijken'}</h2>
    {(tv||receiver)&&<p className="muted">{receiver?'Meld je aan met een account dat toegang heeft tot deze reis. De tv volgt de bediening van de host.':'Open de tv-link in de browser van je smart-tv, meld je aan met een account dat toegang heeft en bedien de reis vanaf je telefoon of computer.'}</p>}
    {!room&&<>
      {(!tv||receiver)&&<form className="inline" onSubmit={event=>{event.preventDefault();void connect(false);}}><label>Code van de kijksessie<input value={code} onChange={event=>setCode(event.target.value)} maxLength={36} required/></label><button className="button outline small" disabled={busy}>Sessie openen</button></form>}
      {canHost&&!receiver&&<button type="button" className="button primary" disabled={busy} onClick={()=>void connect(true)}>{tv?'Tv-sessie aanmaken':'Kijksessie aanmaken'}</button>}
      {receiver&&busy&&<p role="status">Tv verbinden…</p>}
    </>}
    {room&&<>
      {!receiver&&<>
        {!tv&&<label>Uitnodigingslink<input value={invite} readOnly/></label>}
        <label>Tv-link<input value={tvLink} readOnly/></label>
        <div className="inline">
          <button className="button outline small" onClick={()=>void navigator.clipboard.writeText((tv?tvLink:invite)!).then(()=>setCopied(true)).catch(()=>setError('Kopiëren is niet beschikbaar.'))}>{tv?'Tv-link kopiëren':'Link kopiëren'}</button>
          {tv&&<button className="button outline small" onClick={()=>void present()}><Cast size={16}/> Verbinden met scherm</button>}
          <button className="button primary" onClick={start}>{tv?'Tv bedienen':'Samen kijken starten'}</button>
        </div>
      </>}
      {receiver&&<button className="button primary" onClick={start}>Op tv afspelen</button>}
      {copied&&<p role="status">Kijklink gekopieerd.</p>}
    </>}
    {screenNotice&&<p role="status">{screenNotice}</p>}
    {error&&<p role="alert" className="error">{error}</p>}
  </section>;
}
