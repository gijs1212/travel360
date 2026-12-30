import {useEffect,useRef,useState} from 'react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';
import {defaults,duration,story} from '../../../packages/story.ts';

type State={state:'idle'|'preparing'|'ready'|'cancelled'|'failed';completed:number;total:number;error?:string;cancellable?:boolean};

export function ExportPreparation({trip,initialDayId,localKey,offlineSaved}:{trip:Trip;initialDayId?:string;localKey?:string;offlineSaved?:()=>void}){
  const [status,setStatus]=useState<State>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [yaw,setYaw]=useState('');
  const [selectedDays,setSelectedDays]=useState<string[]>(initialDayId?[initialDayId]:[]);
  const [photoSeconds,setPhotoSeconds]=useState(4);
  const [photos,setPhotos]=useState(true);
  const [videos,setVideos]=useState(true);
  const [covers,setCovers]=useState(true);
  const [descriptions,setDescriptions]=useState(true);
  const [activities,setActivities]=useState(true);
  const [offlineProgress,setOfflineProgress]=useState<number>();
  const [jpgProgress,setJpgProgress]=useState('');
  const slides=story(trip,430,selectedDays.length?new Set(selectedDays):undefined,undefined,undefined,!selectedDays.length);
  const media=slides.flatMap(slide=>slide.kind==='asset'&&(slide.asset.type.startsWith('video')?videos:photos)?[slide.asset]:[]);
  const cards=slides.filter(slide=>slide.kind==='cover'?covers:slide.kind==='text'?descriptions&&(!slide.activityId||activities):false);
  const mediaCount=media.length+cards.filter(slide=>slide.kind==='cover'&&slide.image).length;
  const seconds=media.reduce((total,asset)=>total+(asset.type.startsWith('video')?Math.max(0,(asset.clip?.end??asset.durationSeconds??0)-(asset.clip?.start??0)):photoSeconds),0)+cards.reduce((total,slide)=>total+(duration(slide,{...defaults,photoSeconds})??0)/1000,0);
  const estimateUnknown=media.some(asset=>asset.type.startsWith('video')&&!asset.durationSeconds);
  const offlineTask=useRef<AbortController|null>(null);
  useEffect(()=>()=>offlineTask.current?.abort(),[]);
  const base='/trips/'+trip.id+'/export';
  const revision='?revision='+trip.revision;
  const path=base+'/prepare'+revision;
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
    {!localKey&&
    <div className="surface"><h3>MP4 van het verhaal</h3><form onSubmit={event=>{
      event.preventDefault();
      const bridge=(window as Window&{ReactNativeWebView?:{postMessage:(message:string)=>void}}).ReactNativeWebView;
      if(bridge){
        if(selectedDays.length||photoSeconds!==4||!photos||!videos||!covers||!descriptions||!activities){setError('Deze exportinstellingen zijn in de huidige Android-app nog niet beschikbaar. Gebruik de website.');return;}
        bridge.postMessage(JSON.stringify({type:'export-mp4',trip:trip.id,title:trip.title,yaw}));return;
      }
      const options=new URLSearchParams();options.set('revision',String(trip.revision));if(yaw)options.set('yaw',yaw);options.set('photoSeconds',String(photoSeconds));options.set('photos',photos?'1':'0');options.set('videos',videos?'1':'0');options.set('covers',covers?'1':'0');options.set('descriptions',descriptions?'1':'0');options.set('activities',activities?'1':'0');
      for(const day of selectedDays)options.append('day',day);
      const link=document.createElement('a');link.href='/api/v1'+base+'/movie?'+options;link.download='Reis.mp4';link.click();
    }}><p>Covers, tekst, foto’s en video’s volgen de verhaalvolgorde. 360°-beelden krijgen een vaste kijkrichting. Maximaal 80 media-items en 12 minuten.</p>
      <label>Seconden per foto<input type="number" min={2} max={60} value={photoSeconds} onChange={event=>setPhotoSeconds(Number(event.target.value))} required/></label>
      <label><input type="checkbox" checked={covers} onChange={event=>setCovers(event.target.checked)}/> Covers opnemen</label>
      <label><input type="checkbox" checked={descriptions} onChange={event=>setDescriptions(event.target.checked)}/> Beschrijvingen opnemen</label>
      <label><input type="checkbox" checked={activities} onChange={event=>setActivities(event.target.checked)}/> Activiteitsteksten opnemen</label>
      <label><input type="checkbox" checked={photos} onChange={event=>setPhotos(event.target.checked)}/> Foto’s opnemen</label>
      <label><input type="checkbox" checked={videos} onChange={event=>setVideos(event.target.checked)}/> Video’s opnemen</label>
      <details><summary>Meer instellingen</summary><label>Kijkrichting voor alle 360°-beelden (optioneel)<input type="number" min={-180} max={180} value={yaw} onChange={event=>setYaw(event.target.value)} placeholder="Kijkrichting per media-item"/></label></details>
      <p role="status">{mediaCount} media-items · {cards.length} tekst- en coverdia’s · geschatte filmduur {Math.floor(seconds/60)}:{String(Math.round(seconds%60)).padStart(2,'0')}{estimateUnknown?' (videoduur deels onbekend)':''}</p>
      {(mediaCount>80||media.length+cards.length>160||seconds>720)&&<p className="error" role="alert">Kies minder onderdelen: deze export ondersteunt maximaal 80 media-items, 160 dia’s en 12 minuten.</p>}
      <button className="button outline small" disabled={!media.length&&!cards.length||mediaCount>80||media.length+cards.length>160||seconds>720}>MP4 downloaden</button>
    </form></div>}
  </section>;
}
