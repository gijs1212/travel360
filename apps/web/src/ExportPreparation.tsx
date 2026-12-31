import {useEffect,useMemo,useRef,useState} from 'react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';
import {filmSceneSeconds,filmScenes,splitFilmScenes} from '../../../packages/film.ts';

type State={state:'idle'|'preparing'|'ready'|'cancelled'|'failed';completed:number;total:number;error?:string;cancellable?:boolean};

export function ExportPreparation({trip,initialDayId,localKey,offlineSaved}:{trip:Trip;initialDayId?:string;localKey?:string;offlineSaved?:()=>void}){
  const [status,setStatus]=useState<State>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [yaw,setYaw]=useState('');
  const [selectedDays,setSelectedDays]=useState<string[]>(initialDayId?[initialDayId]:[]);
  const [mode,setMode]=useState<'full'|'no-gps'|'no-descriptions'|'photos'>('full');
  const [photoSeconds,setPhotoSeconds]=useState(4);
  const [photos,setPhotos]=useState(true);
  const [videos,setVideos]=useState(true);
  const [covers,setCovers]=useState(true);
  const [descriptions,setDescriptions]=useState(true);
  const [tripTitle,setTripTitle]=useState(true);
  const [dayTitles,setDayTitles]=useState(true);
  const [activityTitles,setActivityTitles]=useState(true);
  const [gps,setGps]=useState(true);
  const [offlineProgress,setOfflineProgress]=useState<number>();
  const [offlineMovieProgress,setOfflineMovieProgress]=useState('');
  const [jpgProgress,setJpgProgress]=useState('');
  const [previewIndex,setPreviewIndex]=useState<number>();
  const [previewURL,setPreviewURL]=useState('');
  const [maxSeconds,setMaxSeconds]=useState(720);
  const [longChoice,setLongChoice]=useState<'trim'|'split'>();
  const scenes=useMemo(()=>filmScenes(trip,{mode,days:selectedDays.length?new Set(selectedDays):undefined,photoSeconds,covers,descriptions,tripTitle,dayTitles,activityTitles,photos,videos,gps}),[trip,mode,selectedDays,photoSeconds,covers,descriptions,tripTitle,dayTitles,activityTitles,photos,videos,gps]);
  function chooseMode(next:typeof mode){
    setMode(next);
    if(next==='full'){setGps(true);setDescriptions(true);}
    if(next==='no-gps'){setGps(false);setDescriptions(true);}
    if(next==='no-descriptions'){setGps(true);setDescriptions(false);setTripTitle(true);setDayTitles(true);setActivityTitles(true);}
  }
  const mediaCount=scenes.filter(scene=>scene.asset).length;
  const seconds=scenes.reduce((total,scene)=>total+filmSceneSeconds(scene,photoSeconds),0);
  const estimateUnknown=scenes.some(scene=>scene.asset?.type.startsWith('video')&&!scene.asset.durationSeconds);
  const limit=Math.min(720,maxSeconds);
  const exceeds=seconds>limit||mediaCount>80||scenes.length>160;
  const parts=useMemo(()=>{try{return splitFilmScenes(scenes,limit,photoSeconds);}catch{return [];}},[scenes,limit,photoSeconds]);
  let trimmedEnd=0,trimmedSeconds=0,trimmedMedia=0;
  for(const scene of scenes){const length=filmSceneSeconds(scene,photoSeconds);if(trimmedSeconds+length>limit||trimmedMedia+Number(!!scene.asset)>80||trimmedEnd>=160)break;trimmedSeconds+=length;trimmedMedia+=Number(!!scene.asset);trimmedEnd++;}
  useEffect(()=>{
    if(previewIndex===undefined||!scenes[previewIndex])return;
    let active=true,url='';setPreviewURL('');
    void import('./film-preview.ts').then(module=>module.filmPreview(trip,scenes[previewIndex],localKey)).then(blob=>{url=URL.createObjectURL(blob);if(active)setPreviewURL(url);else URL.revokeObjectURL(url);}).catch(issue=>{if(active)setError((issue as Error).message);});
    return ()=>{active=false;if(url)URL.revokeObjectURL(url);};
  },[trip,scenes,previewIndex,localKey]);
  const offlineTask=useRef<AbortController|null>(null);
  const offlineMovieTask=useRef<AbortController|null>(null);
  useEffect(()=>()=>{offlineTask.current?.abort();offlineMovieTask.current?.abort();},[]);
  const base='/trips/'+trip.id+'/export';
  const revision='?revision='+trip.revision;
  const path=base+'/prepare'+revision;
  function movieURL(start=0,end=scenes.length){
    const options=new URLSearchParams();options.set('revision',String(trip.revision));options.set('mode',mode);if(yaw)options.set('yaw',yaw);options.set('photoSeconds',String(photoSeconds));options.set('photos',photos?'1':'0');options.set('videos',videos?'1':'0');options.set('covers',covers?'1':'0');options.set('descriptions',descriptions?'1':'0');options.set('tripTitle',tripTitle?'1':'0');options.set('dayTitles',dayTitles?'1':'0');options.set('activityTitles',activityTitles?'1':'0');options.set('gps',gps?'1':'0');options.set('sceneStart',String(start));options.set('sceneEnd',String(end));
    for(const day of selectedDays)options.append('day',day);
    return '/api/v1'+base+'/movie?'+options;
  }
  useEffect(()=>{
    if(localKey)return;
    let active=true;
    const read=()=>void api<State>(path).then(value=>{if(active)setStatus(value);}).catch(error=>{if(active)setError(error.message);});
    read();
    const timer=setInterval(read,status?.state==='preparing'?1300:4000);
    return ()=>{active=false;clearInterval(timer);};
  },[path,status?.state,localKey]);
  async function saveJpg(){
    setBusy(true);setError('');setJpgProgress('JPG’s voorbereiden…');
    try{
      const {exportJpg}=await import('./export-jpg.ts');
      const blob=await exportJpg(trip,selectedDays,localKey,(done,total)=>setJpgProgress(`${done} van ${total} dia’s`));
      const url=URL.createObjectURL(blob);
      const link=document.createElement('a');link.href=url;link.download=(trip.title.replace(/[^\p{L}\p{N}-]+/gu,'-')||'Travel360')+'-dia’s.zip';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch(error){setError((error as Error).message);}
    finally{setBusy(false);setJpgProgress('');}
  }
  async function saveOfflineMovie(start:number,end:number,part?:number){
    if(!localKey)return;
    const controller=new AbortController();offlineMovieTask.current=controller;setBusy(true);setError('');setOfflineMovieProgress('Film voorbereiden…');
    try{
      const {exportOfflineMp4}=await import('./export-mp4.ts');
      const blob=await exportOfflineMp4(trip,scenes.slice(start,end),localKey,photoSeconds,(done,total)=>setOfflineMovieProgress(`${done} van ${total} dia’s verwerkt`),controller.signal);
      const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=`${trip.title.replace(/[^\p{L}\p{N}-]+/gu,'-')||'Travel360'}${part?'-deel-'+part:''}.mp4`;link.click();setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch(issue){if(!controller.signal.aborted)setError((issue as Error).message);}
    finally{offlineMovieTask.current=null;setBusy(false);setOfflineMovieProgress('');}
  }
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
  return <section aria-label="Reis exporteren">
    <h3>{trip.title}</h3>
    {!localKey&&<>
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
    </>}
    {(error||status?.error)&&<p className="error" role="alert">{error||status?.error}</p>}
    <fieldset><legend>Dagen exporteren</legend>{trip.days.map(day=><label key={day.id}><input type="checkbox" checked={selectedDays.includes(day.id)} onChange={event=>setSelectedDays(current=>event.target.checked?[...current,day.id]:current.filter(id=>id!==day.id))}/>{day.date} · {day.title}</label>)}<p>Geen dag geselecteerd betekent de hele reis.</p></fieldset>
    <div className="surface"><h3>Dia’s als JPG</h3><p>Eén stilstaand beeld per dia, samen in een ZIP. Werkt ook vanuit je offline bibliotheek.</p><button className="button outline small" disabled={busy} onClick={()=>void saveJpg()}>JPG’s downloaden</button>{jpgProgress&&<p role="status">{jpgProgress}</p>}</div>
    <div className="surface"><h3>MP4 van het verhaal</h3><form className="film-form" onSubmit={event=>{
      event.preventDefault();
      if(exceeds&&longChoice!=='trim')return;
      if(localKey){void saveOfflineMovie(0,exceeds?trimmedEnd:scenes.length);return;}
      const bridge=(window as Window&{ReactNativeWebView?:{postMessage:(message:string)=>void}}).ReactNativeWebView;
      if(bridge){
        if(mode!=='full'||selectedDays.length||photoSeconds!==4||!photos||!videos||!covers||!descriptions||!tripTitle||!dayTitles||!activityTitles||!gps){setError('Deze exportinstellingen zijn in de huidige Android-app nog niet beschikbaar. Gebruik de website.');return;}
        bridge.postMessage(JSON.stringify({type:'export-mp4',trip:trip.id,title:trip.title,yaw}));return;
      }
      const link=document.createElement('a');link.href=movieURL(0,exceeds?trimmedEnd:scenes.length);link.download='Reis.mp4';link.click();
    }}><p>Kies wat de film laat zien. Maximaal 80 media-items en 12 minuten.</p>
      <fieldset><legend>Filmmodus</legend>
        <label><input type="radio" name="filmMode" checked={mode==='full'} onChange={()=>chooseMode('full')}/> Volledig verhaal</label>
        <label><input type="radio" name="filmMode" checked={mode==='no-gps'} onChange={()=>chooseMode('no-gps')}/> Zonder GPS-route</label>
        <label><input type="radio" name="filmMode" checked={mode==='no-descriptions'} onChange={()=>chooseMode('no-descriptions')}/> Zonder beschrijvingen, met namen</label>
        <label><input type="radio" name="filmMode" checked={mode==='photos'} onChange={()=>chooseMode('photos')}/> Alleen foto’s, ook 360°</label>
      </fieldset>
      <label>Seconden per foto<input type="number" min={2} max={60} value={photoSeconds} onChange={event=>setPhotoSeconds(Number(event.target.value))} required/></label>
      {mode!=='photos'&&<fieldset><legend>Onderdelen in de film</legend>
        <label><input type="checkbox" checked={tripTitle} onChange={event=>setTripTitle(event.target.checked)}/> Reisnaam</label>
        <label><input type="checkbox" checked={dayTitles} onChange={event=>setDayTitles(event.target.checked)}/> Dagnamen</label>
        <label><input type="checkbox" checked={activityTitles} onChange={event=>setActivityTitles(event.target.checked)}/> Activiteitnamen</label>
        {mode!=='no-descriptions'&&<label><input type="checkbox" checked={descriptions} onChange={event=>setDescriptions(event.target.checked)}/> Beschrijvingen en bijschriften</label>}
        {mode!=='no-gps'&&<label><input type="checkbox" checked={gps} onChange={event=>setGps(event.target.checked)}/> GPS-route</label>}
        <label><input type="checkbox" checked={covers} onChange={event=>setCovers(event.target.checked)}/> Coverfoto’s</label>
        <label><input type="checkbox" checked={photos} onChange={event=>setPhotos(event.target.checked)}/> Foto’s</label>
        <label><input type="checkbox" checked={videos} onChange={event=>setVideos(event.target.checked)}/> Video’s</label>
      </fieldset>}
      <details><summary>Meer instellingen</summary><label>Kijkrichting voor alle 360°-beelden (optioneel)<input type="number" min={-180} max={180} value={yaw} onChange={event=>setYaw(event.target.value)} placeholder="Kijkrichting per media-item"/></label></details>
      <p role="status">{scenes.length} {scenes.length===1?'dia':'dia’s'} · {mediaCount} {mediaCount===1?'media-item':'media-items'} · geschatte filmduur {Math.floor(seconds/60)}:{String(Math.round(seconds%60)).padStart(2,'0')}{estimateUnknown?' (videoduur deels onbekend)':''}</p>
      {!!scenes.length&&<button type="button" className="button outline small" onClick={()=>setPreviewIndex(current=>current===undefined?0:undefined)}>{previewIndex===undefined?'Voorbeeld bekijken':'Voorbeeld sluiten'}</button>}
      {previewIndex!==undefined&&<div className="film-preview"><div className="inline"><button type="button" className="button outline small" disabled={previewIndex===0} onClick={()=>setPreviewIndex(previewIndex-1)}>Vorige</button><span>Dia {previewIndex+1} van {scenes.length}</span><button type="button" className="button outline small" disabled={previewIndex>=scenes.length-1} onClick={()=>setPreviewIndex(previewIndex+1)}>Volgende</button></div>{previewURL?<img src={previewURL} alt={'Voorbeeld van dia '+(previewIndex+1)}/>:<p role="status">Voorbeeld laden…</p>}</div>}
      <label>Maximale duur per MP4 (seconden)<input type="number" min={30} max={720} value={maxSeconds} onChange={event=>setMaxSeconds(Math.max(30,Math.min(720,Number(event.target.value)||30)))}/></label>
      {exceeds&&<fieldset><legend>Film is te lang voor één bestand</legend><p>Kies wat je wilt doen. Per deel gelden maximaal 80 media-items, 160 dia’s en 12 minuten.</p><label><input type="radio" name="longFilm" checked={longChoice==='trim'} onChange={()=>setLongChoice('trim')}/> Inkorten tot {trimmedEnd} dia’s ({scenes.length-trimmedEnd} vallen weg)</label><label><input type="radio" name="longFilm" checked={longChoice==='split'} onChange={()=>setLongChoice('split')}/> Verdelen in {parts.length||'meerdere'} delen</label></fieldset>}
      {exceeds&&longChoice==='split'&&parts.length>0&&<div className="film-parts">{parts.map((part,index)=>localKey?<button type="button" key={part.start} className="button outline small" disabled={busy} onClick={()=>void saveOfflineMovie(part.start,part.end,index+1)}>Deel {index+1} lokaal maken · {part.end-part.start} dia’s</button>:<a key={part.start} className="button outline small" href={movieURL(part.start,part.end)} download={`Reis-deel-${index+1}.mp4`}>Deel {index+1} downloaden · {part.end-part.start} dia’s</a>)}</div>}
      {exceeds&&longChoice==='split'&&!parts.length&&<p className="error" role="alert">Eén video is langer dan de gekozen duur. Kort deze video eerst in bij de media-instellingen.</p>}
      {offlineMovieProgress&&<div className="upload-progress"><span role="status">{offlineMovieProgress}</span><button type="button" className="button outline small" onClick={()=>offlineMovieTask.current?.abort()}>Film annuleren</button></div>}
      {(!exceeds||longChoice==='trim')&&<button className="button outline small" disabled={busy||!scenes.length||!trimmedEnd}>{localKey?'MP4 lokaal maken':'MP4 downloaden'}</button>}
    </form></div>
  </section>;
}
