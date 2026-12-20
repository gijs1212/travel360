import {useEffect,useRef,useState} from 'react';
import {Cast,Monitor} from 'lucide-react';
import type {Trip} from '../../../packages/domain.ts';
import type {WatchState} from '../../../packages/story.ts';
import {api} from './api.ts';
import {castPosition,connectCast,controlCast,loadCastMovie,loadCastSender,type CastContext} from './google-cast.ts';

let activeFilm:{token:string;tripId:string}|undefined;

type Pairing={code:string;expiresAt:number;status:'waiting'|'paired'|'connected'|'expired'};
export function TvPairing({trip,roomId,slideId,join}:{trip:Trip;roomId?:string;slideId?:string;join:(state:WatchState)=>void}){
  const [room,setRoom]=useState<WatchState>();
  const [pairing,setPairing]=useState<Pairing>();
  const [castContext,setCastContext]=useState<CastContext>();
  const [castStatus,setCastStatus]=useState('Google Cast laden…');
  const [filmPosition,setFilmPosition]=useState<ReturnType<typeof castPosition>>();
  const [casting,setCasting]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    let active=true;
    void loadCastSender().then(context=>{
      if(active){setCastContext(context);setCastStatus('');}
    }).catch(error=>{if(active)setCastStatus((error as Error).message);});
    return()=>{active=false;};
  },[]);
  useEffect(()=>{
    if(!castContext)return;
    const update=()=>setFilmPosition(activeFilm&&castContext.getCurrentSession()?castPosition(castContext):undefined);
    update();
    const timer=setInterval(update,1000);
    return()=>clearInterval(timer);
  },[castContext]);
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
  async function cast(){
    if(!castContext)return;
    setCasting(true);setError('');setCastStatus('');
    let token:string|undefined;
    try{
      const session=await connectCast(castContext);
      if(activeFilm){await api('/tv/movie/'+activeFilm.token,'DELETE');activeFilm=undefined;}
      setCastStatus('Reisfilm voorbereiden… Dit kan even duren.');
      const film=await api<{token:string;url:string}>('/tv/movie','POST',{tripId:trip.id});
      token=film.token;
      await loadCastMovie(session,film.url);
      activeFilm={token,tripId:trip.id};
      if(alive.current){setCastStatus('Reisfilm wordt op de televisie afgespeeld.');setFilmPosition(castPosition(castContext));}
    }catch(error){
      if(token)void api('/tv/movie/'+token,'DELETE').catch(()=>{});
      if(alive.current){setCastStatus('');setError(error instanceof Error?error.message:'Google Cast is geannuleerd of niet beschikbaar.');}
    }finally{if(alive.current)setCasting(false);}
  }
  async function stopCast(){
    if(!castContext)return;
    castContext.endCurrentSession(true);
    const film=activeFilm;
    activeFilm=undefined;setFilmPosition(undefined);setCastStatus('');
    if(film)await api('/tv/movie/'+film.token,'DELETE').catch(()=>{});
  }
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
    <h2>Hoe wil je op tv kijken?</h2>
    <div className="tv-choice">
    <h3>1. Chromecast / Google Cast</h3>
    <p>Speel een reisfilm af op een Cast-apparaat. Pauzeren en doorspoelen werken. Foto’s en 360°-media worden als film weergegeven. Maximaal 12 minuten en 80 media-items.</p>
    <div className="inline">
      <button type="button" className="button primary" disabled={busy||casting||!castContext} onClick={()=>void cast()}><Cast size={18}/> Cast reisfilm</button>
      {activeFilm&&castContext&&<button type="button" className="button outline" onClick={()=>void stopCast()}>Cast stoppen</button>}
    </div>
    {castStatus&&<p role="status">{castStatus}</p>}
    {filmPosition&&castContext&&<div className="inline">
      <button type="button" className="button outline" onClick={()=>void controlCast(castContext,filmPosition.paused?'play':'pause').catch(error=>setError(error.message))}>{filmPosition.paused?'Hervatten':'Pauzeren'}</button>
      {filmPosition.duration>0&&<label>Filmpositie<input aria-label="Filmpositie" type="range" min={0} max={filmPosition.duration} value={Math.min(filmPosition.seconds,filmPosition.duration)} onChange={event=>void controlCast(castContext,'seek',Number(event.target.value)).catch(error=>setError(error.message))}/></label>}
    </div>}
    </div>
    <div className="tv-choice">
    <h3>2. Interactief verhaal op Android TV of smart-tv</h3>
    <p>Bekijk het volledige verhaal met kaarten, tekst, foto’s en interactieve 360°-media. Open de Travel360-app op Android TV of de tv-pagina in de webbrowser van je smart-tv.</p>
    <a className="button outline" href="https://github.com/gijs1212/travel360/releases/download/v1.4.0/Travel360-1.4.apk">Download Travel360 voor Android en Android TV</a>
    <p>Open <strong>{location.host}/tv</strong> op de televisie. Maak hieronder een code, vul hem op de tv in en bevestig op je telefoon.</p>
    {!pairing&&<button type="button" className="button primary" disabled={busy||casting} onClick={()=>void create()}><Monitor size={17}/> Tv-code maken</button>}
    {pairing&&<>
      <output className="tv-code" aria-label="Tv-code">{pairing.code}</output>
      <p role="status">{pairing.status==='paired'?'Tv gevonden. Bevestig om de reis te streamen.':pairing.status==='expired'?'De code is verlopen. Maak een nieuwe code.':pairing.status==='connected'?'De tv is verbonden.':'Wacht op de tv. De code is vijf minuten geldig.'}</p>
      <div className="inline">
        <button type="button" className="button outline small" disabled={busy||casting} onClick={()=>void create()}>Nieuwe code</button>
        <button type="button" className="button primary" disabled={busy||pairing.status!=='paired'} onClick={()=>void start()}>Stream starten</button>
      </div>
    </>}
    </div>
    {error&&<p role="alert" className="error">{error}</p>}
  </section>;
}
