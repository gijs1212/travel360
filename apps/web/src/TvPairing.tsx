import {useEffect,useRef,useState} from 'react';
import {Cast,Monitor} from 'lucide-react';
import type {Trip} from '../../../packages/domain.ts';
import type {WatchState} from '../../../packages/story.ts';
import {api} from './api.ts';
import {androidAppURL} from './app-download.ts';
import {androidCastBridge,nativeCast,type CastPosition,castPosition,connectCast,controlCast,loadCastMovie,loadCastSender,type CastContext} from './google-cast.ts';

let activeFilm:{token:string;tripId:string}|undefined;

type Film={token:string;url:string};
type FilmJob={state:'preparing'|'ready'|'failed';completed:number;total:number;phase:'rendering'|'finalizing';film?:Film;error?:string};
type Pairing={code:string;expiresAt:number;status:'waiting'|'paired'|'connected'|'expired'};
export function TvPairing({trip,roomId,slideId,join}:{trip:Trip;roomId?:string;slideId?:string;join:(state:WatchState)=>void}){
  const androidApp=!!androidCastBridge().ReactNativeWebView;
  const native=androidApp&&!!androidCastBridge().travel360NativeCast;
  const [room,setRoom]=useState<WatchState>();
  const [pairing,setPairing]=useState<Pairing>();
  const [castContext,setCastContext]=useState<CastContext>();
  const [castStatus,setCastStatus]=useState('Google Cast laden…');
  const [filmPosition,setFilmPosition]=useState<ReturnType<typeof castPosition>>();
  const [casting,setCasting]=useState(false);
  const [progress,setProgress]=useState<FilmJob>();
  const [prepared,setPrepared]=useState<Film>();
  const job=useRef<string|undefined>(undefined);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const alive=useRef(true);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;const id=job.current;job.current=undefined;if(id)void api('/tv/movie-jobs/'+id,'DELETE').catch(()=>{});};},[]);
  useEffect(()=>{
    if(native){setCastStatus('');return;}
    if(androidApp){setCastStatus('Installeer de nieuwste Travel360-app voor Chromecast, of verbind direct met een TV-code.');return;}
    let active=true;
    void loadCastSender().then(context=>{
      if(active){setCastContext(context);setCastStatus('');}
    }).catch(error=>{if(active)setCastStatus((error as Error).message);});
    return()=>{active=false;};
  },[native,androidApp]);
  useEffect(()=>{
    if(native){
      let active=true;
      const update=()=>{if(activeFilm)void nativeCast<CastPosition|null>('position').then(position=>{if(active)setFilmPosition(position??undefined);}).catch(()=>{});};
      update();const timer=setInterval(update,1000);return()=>{active=false;clearInterval(timer);};
    }
    if(!castContext)return;
    const update=()=>setFilmPosition(activeFilm&&castContext.getCurrentSession()?castPosition(castContext):undefined);
    update();
    const timer=setInterval(update,1000);
    return()=>clearInterval(timer);
  },[castContext,native]);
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
  async function cancelPreparation(){
    const id=job.current;job.current=undefined;
    setCasting(false);setPrepared(undefined);setProgress(undefined);setCastStatus('');
    if(id)await api('/tv/movie-jobs/'+id,'DELETE').catch(()=>{});
  }
  async function cast(){
    if(!castContext&&!native)return;
    setCasting(true);setError('');setCastStatus('Reisfilm voorbereiden…');setProgress(undefined);
    try{
      const {id}=await api<{id:string}>('/tv/movie-jobs','POST',{tripId:trip.id});
      if(!alive.current){void api('/tv/movie-jobs/'+id,'DELETE').catch(()=>{});return;}
      job.current=id;
      let failures=0;
      while(alive.current&&job.current===id){
        let state:FilmJob;
        try{state=await api<FilmJob>('/tv/movie-jobs/'+id);failures=0;}
        catch(error){if(++failures>=5)throw error;await new Promise(resolve=>setTimeout(resolve,2000));continue;}
        if(!alive.current||job.current!==id)return;
        setProgress(state);
        if(state.state==='failed')throw new Error(state.error||'De reisfilm kon niet worden gemaakt.');
        if(state.state==='ready'&&state.film){setPrepared(state.film);setCastStatus('Reisfilm klaar. Kies je televisie om te streamen.');return;}
        await new Promise(resolve=>setTimeout(resolve,1000));
      }
    }catch(error){if(alive.current){await cancelPreparation();setError(error instanceof Error?error.message:'De reisfilm kon niet worden gemaakt.');}}
    finally{if(alive.current)setCasting(false);}
  }
  async function startStream(){
    if(!prepared||(!castContext&&!native))return;
    setCasting(true);setError('');setCastStatus('Televisie verbinden…');
    try{
      const session=native?(await nativeCast('connect'),undefined):await connectCast(castContext!);
      if(native)await nativeCast('load',new URL(prepared.url,location.origin).href);
      else await loadCastMovie(session!,prepared.url);
      const previous=activeFilm;
      activeFilm={token:prepared.token,tripId:trip.id};job.current=undefined;
      if(previous&&previous.token!==prepared.token)void api('/tv/movie/'+previous.token,'DELETE').catch(()=>{});
      if(alive.current){setPrepared(undefined);setProgress(undefined);setCastStatus('Reisfilm wordt op de televisie afgespeeld.');}
    }catch(error){if(alive.current){setCastStatus('Reisfilm klaar. Probeer opnieuw te verbinden.');setError(error instanceof Error?error.message:'Google Cast is niet beschikbaar.');}}
    finally{if(alive.current)setCasting(false);}
  }
  async function stopCast(){
    if(!castContext&&!native)return;
    try{if(native)await nativeCast('stop');else castContext!.endCurrentSession(true);}
    catch(error){setError((error as Error).message);return;}
    const film=activeFilm;
    activeFilm=undefined;setFilmPosition(undefined);setCastStatus('');
    if(film)await api('/tv/movie/'+film.token,'DELETE').catch(()=>{});
  }
  function control(action:'play'|'pause'|'seek',seconds=0){
    return (native?nativeCast(action,String(seconds)):controlCast(castContext!,action,seconds)).catch(error=>setError(error.message));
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
      <button type="button" className="button primary" disabled={busy||casting||!!prepared||(!castContext&&!native)} onClick={()=>void cast()}><Cast size={18}/> Cast reisfilm</button>
      {activeFilm&&(castContext||native)&&<button type="button" className="button outline" onClick={()=>void stopCast()}>Cast stoppen</button>}
    </div>
    {castStatus&&<p role="status">{castStatus}</p>}
    {progress&&!prepared&&<div className="film-progress" role="status"><progress aria-label="Voortgang reisfilm" max={progress.total+1||1} value={progress.completed}/><span>{progress.phase==='finalizing'?'Film samenvoegen…':progress.total?`${progress.completed} van ${progress.total} media-items verwerkt · ${Math.floor(progress.completed/(progress.total+1)*100)}%`:'Media ophalen…'}</span></div>}
    {prepared&&<button type="button" className="button primary" disabled={casting} onClick={()=>void startStream()}><Cast size={18}/> Stream film starten</button>}
    {(prepared||casting&&job.current)&&<button type="button" className="button outline small" disabled={!!prepared&&casting} onClick={()=>void cancelPreparation()}>Voorbereiding annuleren</button>}

    {filmPosition&&(castContext||native)&&<div className="inline">
      <button type="button" className="button outline" onClick={()=>void control(filmPosition.paused?'play':'pause')}>{filmPosition.paused?'Hervatten':'Pauzeren'}</button>
      {filmPosition.duration>0&&<label>Filmpositie<input aria-label="Filmpositie" type="range" min={0} max={filmPosition.duration} value={Math.min(filmPosition.seconds,filmPosition.duration)} onChange={event=>void control('seek',Number(event.target.value))}/></label>}
    </div>}
    </div>
    <div className="tv-choice">
    <h3>2. Interactief verhaal op Android TV of smart-tv</h3>
    <p>Bekijk het volledige verhaal met kaarten, tekst, foto’s en interactieve 360°-media. Open de Travel360-app op Android TV of de tv-pagina in de webbrowser van je smart-tv.</p>
    <a className="button outline" href={androidAppURL}>Download Travel360 voor Android en Android TV</a>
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
