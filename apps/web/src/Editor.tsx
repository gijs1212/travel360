import {mediaMimes,type MediaMime} from '../../../packages/media.ts';
import {dateInTrip,newDayDate} from '../../../packages/publication.ts';
import {LocationPicker} from './LocationPicker.tsx';
import {Select} from './Select.tsx';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowDown,ArrowUp,Copy,FolderInput,ImagePlus,Image as ImageIcon,Film,MapPin,Plus,Trash2,X} from 'lucide-react';
import {changeGPSMode,dayGPSMode,coverPosition,date,permitted,trip as schema,type Activity,type Asset,type Day,type Route,type Trip} from '../../../packages/domain.ts';
import {copyActivity,copyDay} from '../../../packages/editor.ts';
import {checkSignature,checksum} from './library.ts';
import {nl} from './nl.ts';
import {UploadControl,type UploadStatus} from './uploads.ts';
import {detectMedia,heicAsJpeg,needsPhotoConversion,isLivePhotoVideo,recognizeMedia} from './photo-input.ts';
import {TripMedia} from './TripMedia.tsx';
import {readRouteFile} from './route-files.ts';

export function makeTrip(uid:string,name:string):Trip {
  return {id:crypto.randomUUID(),ownerId:uid,title:'',description:'',location:'',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Europe/Amsterdam',
    status:'active',startDate:localDay(),gpsMode:'none',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid,name,role:'owner'}],days:[]};
}
function localDay(offset=0){
  const day=new Date();
  day.setDate(day.getDate()+offset);
  return new Date(day.getTime()-day.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
export function makeDay(published=false,date=localDay(),gpsMode?:Trip['gpsMode']):Day{
  return {id:crypto.randomUUID(),date,title:'',description:'',published,revision:1,routes:[],activities:[],gpsMode};
}
function reorder<T>(items:T[],index:number,delta:number){
  const copy=[...items];[copy[index],copy[index+delta]]=[copy[index+delta],copy[index]];return copy;
}
function EditorPreview({asset,file,loadMedia,tripId,local}:{asset:Asset;file?:File;loadMedia?:(id:string)=>Promise<Blob|undefined>;tripId:string;local:boolean}){
  const [url,setURL]=useState<string>();
  useEffect(()=>{
    if(!asset.type.startsWith('photo')&&!file)return;
    let active=true,created:string|undefined;
    const get=file?Promise.resolve(file):loadMedia?.(asset.id);
    if(get)void get.then(blob=>{if(blob&&active){created=URL.createObjectURL(blob);setURL(created);}}).catch(()=>{});
    return ()=>{active=false;if(created)URL.revokeObjectURL(created);};
  },[asset.id,asset.type,file,loadMedia]);
  const source=url??(!file&&!local&&asset.type.startsWith('photo')&&asset.status==='ready'?'/api/v1/trips/'+tripId+'/assets/'+asset.id:undefined);
  return <span className="editor-preview" aria-hidden="true">{source?(asset.type.startsWith('video')?<video src={source+'#t=0.1'} preload="metadata" muted playsInline/>:<img loading="lazy" src={source} alt=""/>):asset.type.startsWith('video')?<Film size={24}/>:<ImageIcon size={24}/>}</span>;
}
export function Editor({initial,initialFiles,loadMedia,local,contributor,dayOnly=false,dayEdit=false,close,save}:{initial:Trip;initialFiles?:Map<string,File>;loadMedia?:(id:string)=>Promise<Blob|undefined>;local:boolean;contributor?:string;dayOnly?:boolean;dayEdit?:boolean;close:()=>void;save:(trip:Trip,files:Map<string,File>,control:UploadControl,mode:'save'|'draft'|'queue'|'offline')=>Promise<void>}){
  const [trip,setTrip]=useState(initial);
  const [files,setFiles]=useState(initialFiles??new Map<string,File>());
  const [error,setError]=useState('');
  const [mediaNotice,setMediaNotice]=useState('');
  const [selectingFiles,setSelectingFiles]=useState(false);
  const [busy,setBusy]=useState(false);
  const [upload,setUpload]=useState<UploadStatus>();
  const [undo,setUndo]=useState<Trip[]>([]);
  const [query,setQuery]=useState('');
  const [showMedia,setShowMedia]=useState(false);
  const [splitAt,setSplitAt]=useState<Record<string,number>>({});
  const [selected,setSelected]=useState<string[]>([]);
  const [bulkTarget,setBulkTarget]=useState('');
  const [drag,setDrag]=useState<{kind:'day'|'activity'|'media';id:string}>();
  const control=useRef<UploadControl|undefined>(undefined);
  useEffect(()=>()=>control.current?.cancel(),[]);
  const patch=(update:Partial<Trip>)=>setTrip(value=>({...value,...update}));
  const changeDay=(id:string,fn:(day:Trip['days'][number])=>Trip['days'][number])=>setTrip(value=>({...value,days:value.days.map(day=>day.id===id?fn(day):day)}));
  const changeActivity=(dayId:string,activityId:string,fn:(activity:Trip['days'][number]['activities'][number])=>Trip['days'][number]['activities'][number])=>
    changeDay(dayId,day=>({...day,activities:day.activities.map(activity=>activity.id===activityId?fn(activity):activity)}));
  const remember=()=>setUndo(items=>[...items.slice(-9),structuredClone(trip)]);
  const author=contributor??trip.ownerId;
  const canEditOthers=!contributor||permitted(trip,contributor,'editOthers');
  const canContribute=!contributor||permitted(trip,contributor,'contribute');
  const canPublish=!contributor||permitted(trip,contributor,'publish');
  const canRoute=!contributor||permitted(trip,contributor,'route');
  const canEditActivity=(activity:Activity)=>!contributor||(activity.authorId===contributor?canContribute:canEditOthers);
  const destinations=trip.days.flatMap(day=>day.activities.filter(canEditActivity).map(activity=>({id:activity.id,label:(day.title||'Naamloze dag')+' · '+(activity.title||'Naamloze activiteit')})));
  const destination=destinations.some(activity=>activity.id===bulkTarget)?bulkTarget:destinations[0]?.id;
  async function copyFiles(activities:Activity[]){
    const additions=new Map<string,File>();
    for(const media of activities.flatMap(activity=>activity.media)){
      const source=media.sourceId;
      if(!source)continue;
      const original=files.get(source)??await loadMedia?.(source);
      if(original)additions.set(media.id,new File([original],original instanceof File?original.name:'Kopie',{type:original.type}));
    }
    setFiles(previous=>new Map([...previous,...additions]));
  }
  async function duplicateDay(day:Day){
    const copied=copyDay(day,author);
    await copyFiles(copied.activities);
    remember();patch({days:[...trip.days,copied]});
  }
  async function duplicateActivity(dayId:string,activity:Activity){
    const copied=copyActivity(activity,author);
    await copyFiles([copied]);
    remember();changeDay(dayId,day=>({...day,activities:[...day.activities,copied]}));
  }
  function moveActivity(activityId:string,target:string){
    const activity=trip.days.flatMap(day=>day.activities).find(activity=>activity.id===activityId);
    if(!activity)return;
    remember();patch({days:trip.days.map(day=>({...day,activities:[...day.activities.filter(item=>item.id!==activityId),...(day.id===target?[activity]:[])]}))});
  }
  function moveMedia(mediaId:string,target:string){
    const media=trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media)).find(media=>media.id===mediaId);
    if(!media)return;
    remember();patch({days:trip.days.map(day=>({...day,activities:day.activities.map(activity=>({...activity,media:[...activity.media.filter(item=>item.id!==mediaId),...(activity.id===target?[media]:[])]}))}))});
  }
  function moveSelection(){
    if(!destination)return;
    const ids=new Set(selected);
    const assets=trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.filter(media=>ids.has(media.id))));
    if(!assets.length)return;
    remember();
    patch({days:trip.days.map(day=>({...day,activities:day.activities.map(activity=>({...activity,
      media:[...activity.media.filter(media=>!ids.has(media.id)),...(activity.id===destination?assets:[])],
    }))}))});
    setSelected([]);
  }
  async function copySelection(){
    if(!destination)return;
    const ids=new Set(selected);
    const assets=trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.filter(media=>ids.has(media.id))));
    if(!assets.length)return;
    const copies=assets.map(media=>({...media,id:crypto.randomUUID(),sourceId:media.sourceId??media.id}));
    await copyFiles([{id:crypto.randomUUID(),authorId:author,title:'Kopie',description:'',media:copies}]);
    remember();
    patch({days:trip.days.map(day=>({...day,activities:day.activities.map(activity=>activity.id===destination?{...activity,media:[...activity.media,...copies]}:activity)}))});
    setSelected([]);
  }
  function schedule(value:string){
    return value?new Date(value).toISOString():undefined;
  }
  function localDate(value?:string){
    if(!value)return '';
    const date=new Date(value);
    return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
  }
  async function addCover(file?:File){
    if(!file)return;
    setSelectingFiles(true);setError('');
    try{
      const photo=needsPhotoConversion(file)?await heicAsJpeg(file):file;
      if(!['image/jpeg','image/png','image/webp'].includes(photo.type))throw new Error('Gebruik JPEG, PNG of WebP.');
      await checkSignature(photo,photo.type);
      const id=crypto.randomUUID();
      setFiles(old=>new Map([...old,[id,photo]]));
      patch({coverAsset:{id,mime:photo.type as Asset['mime'],type:'photo',caption:'',status:'ready'},coverId:undefined});
    }catch(error){setError((error as Error).message);}
    finally{setSelectingFiles(false);}
  }
  async function addMedia(dayId:string,activityId:string|undefined,selected:FileList|null,folder=false){
    if(!selected||!selected.length||selectingFiles)return;
    setError('');setMediaNotice('');setSelectingFiles(true);
    try{
      const items=new Map<string,File>();
      const assets:Asset[]=[];
      const day=trip.days.find(day=>day.id===dayId);
      const target=day?.activities.find(activity=>activityId?activity.id===activityId:activity.dayMedia&&activity.authorId===author)??(!activityId?{id:crypto.randomUUID(),title:"Media van de dag",description:"",authorId:author,dayMedia:true,media:[]}:undefined);
      if(!target)return;
      const existing=target.media.map(asset=>files.get(asset.id)).filter(file=>file!==undefined);
      const knownHashes=new Map<File,string>();
      const hash=async(file:File)=>{
        const digest=knownHashes.get(file)??await checksum(file);knownHashes.set(file,digest);return digest;
      };
      let unsupported=0,duplicates=0,overflow=0;
      for(const original of Array.from(selected)){
        if(target.media.length+assets.length>=100){overflow++;continue;}
        if(original.size>256*1024*1024)throw new Error('Een bestand mag maximaal 256 MB zijn.');
        let file=await recognizeMedia(original);
        if(isLivePhotoVideo(original,Array.from(selected)))continue;
        if(needsPhotoConversion(original)){
          try{file=await heicAsJpeg(original);}
          catch(error){if(!folder)throw error;unsupported++;continue;}
        }
        if(!mediaMimes.includes(file.type as MediaMime)){
          if(!folder)throw new Error(/\.(heic|heif|raw|dng|cr2|nef|arw)$/i.test(file.name)?'Zet HEIC- of RAW-foto’s vóór upload om naar JPEG of PNG.':'Gebruik JPEG, PNG, WebP, MP4, MOV, WebM, MKV, AVI of MPEG.');
          unsupported++;continue;
        }
        const mime=file.type as Asset['mime'];
        await checkSignature(file,mime);
        const candidates=[...existing,...items.values()].filter(item=>item.size===file.size&&item.type===file.type);
        let duplicate=false;
        if(candidates.length){
          const digest=await hash(file);
          for(const candidate of candidates)if(await hash(candidate)===digest){duplicate=true;break;}
        }
        if(duplicate){duplicates++;continue;}
        const id=crypto.randomUUID();
        items.set(id,file);
        assets.push({id,mime,type:await detectMedia(file),caption:'',status:'ready'});
      }
      setFiles(old=>new Map([...old,...items]));
      if(assets.length)changeDay(dayId,day=>({...day,activities:day.activities.some(activity=>activity.id===target.id)?day.activities.map(activity=>activity.id===target.id?{...activity,media:[...activity.media,...assets]}:activity):[...day.activities,{...target,media:assets}]}));
      setMediaNotice([duplicates?`${duplicates} dubbele bestanden overgeslagen.`:'',unsupported?`${unsupported} bestanden met een ander formaat overgeslagen.`:'',overflow?`${overflow} bestanden overgeslagen. Een activiteit kan maximaal 100 media-items bevatten.`:''].filter(Boolean).join(' '));
    }catch(error){setError((error as Error).message);}
    finally{setSelectingFiles(false);}
  }
  function pickMedia(dayId:string,activityId:string|undefined,input:HTMLInputElement,folder=false){
    void addMedia(dayId,activityId,input.files,folder).finally(()=>{input.value='';});
  }
  async function setCaptions(dayId:string,activityId:string,assetId:string,file?:File){
    setError('');
    if(file)setSelectingFiles(true);
    try{
      let captionsVtt:string|undefined;
      if(file){
        if(file.size>48000)throw new Error('Gebruik een WebVTT-bestand van maximaal 48 kB.');
        captionsVtt=(await file.text()).replace(/^\uFEFF/u,'');
        if(captionsVtt.length>16000||!/^WEBVTT(?:[ \t][^\r\n]*)?\r?\n/u.test(captionsVtt)||!/-->/u.test(captionsVtt))
          throw new Error('Kies een geldig .vtt-bestand met ondertitels.');
      }
      changeActivity(dayId,activityId,activity=>({...activity,media:activity.media.map(asset=>asset.id===assetId?{...asset,captionsVtt}:asset)}));
    }catch(error){setError((error as Error).message);}
    finally{if(file)setSelectingFiles(false);}
  }
  async function addRoute(dayId:string,file:File|undefined){
    if(!file)return;
    setError('');
    try{
      const routes=await readRouteFile(file);
      if(routes.length+(trip.days.find(day=>day.id===dayId)?.routes.length??0)>90)throw new Error('Een reisdag kan maximaal 90 routesegmenten bevatten.');
      changeDay(dayId,day=>({...day,routes:[...day.routes,...routes]}));
    }catch(error){setError(error instanceof Error&&error.name!=='ZodError'?error.message:'Het routebestand bevat ongeldige coördinaten of te veel routepunten.');}
  }
  function splitRoute(day:Day,route:Route){
    const at=(splitAt[route.id]??Math.ceil(route.points.length/2))-1;
    if(route.source!=='estimated'||!Number.isInteger(at)||at<1||at>=route.points.length-1||day.routes.length>=90)return;
    remember();
    const first={...route,points:route.points.slice(0,at+1),networkMatch:undefined};
    const second={...route,id:crypto.randomUUID(),points:route.points.slice(at),networkMatch:undefined};
    changeDay(day.id,value=>({...value,routes:value.routes.flatMap(item=>item.id===route.id?[first,second]:[item])}));
    setSplitAt(current=>{const next={...current};delete next[route.id];return next;});
  }
  function canJoin(first:Route,second?:Route):second is Route{
    const end=first.points.at(-1),start=second?.points[0];
    return !!(second&&first.source==='estimated'&&second.source==='estimated'&&first.mode===second.mode&&first.excursion===second.excursion&&
      end&&start&&end[0]===start[0]&&end[1]===start[1]&&first.points.length+second.points.length-1<=20000);
  }
  function joinRoute(day:Day,index:number){
    const first=day.routes[index],second=day.routes[index+1];
    if(!canJoin(first,second))return;
    remember();
    changeDay(day.id,value=>({...value,routes:[...value.routes.slice(0,index),{...first,networkMatch:undefined,points:[...first.points,...second.points.slice(1)]},...value.routes.slice(index+2)]}));
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setError('');
    if(!trip.days.every(day=>dateInTrip(trip,day.date))){setError('Kies een reisdag tussen de start- en einddatum.');return;}
    const parsed=schema.safeParse(trip);
    if(!parsed.success){setError(parsed.error.issues.find(issue=>issue.path[0]==='startDate'||issue.path[0]==='endDate')?.message??'Controleer de titels, datums en tijdzone.');return;}
    setBusy(true);
    const task=new UploadControl(setUpload);
    control.current=task;
    const button=(event.nativeEvent as SubmitEvent).submitter;
    const mode=button instanceof HTMLButtonElement?button.value:'save';
    try{await save(parsed.data,files,task,mode==='draft'||mode==='queue'||mode==='offline'?mode:'save');}
    catch(error){setError(task.signal.signal.aborted?'Upload gestopt. Je kunt deze reis opnieuw opslaan om verder te gaan.':(error as Error).message);}
    finally{control.current=undefined;setBusy(false);setUpload(undefined);}
  }
  return <form className={'editor'+(dayOnly?' day-composer':'')} onSubmit={submit}>
    <header className="dialog-heading"><div><h2>{dayOnly?(dayEdit?'Dag bewerken':'Nieuwe reisdag'):contributor?'Activiteiten bijwerken':initial.title?'Reis bewerken':'Nieuwe reis'}</h2><p>{dayOnly||contributor?trip.title:local?'Lokaal concept op dit apparaat':'Sla de reis op en zet hem online wanneer je klaar bent'}</p></div><button type="button" className="icon-btn" disabled={busy} onClick={close} aria-label="Sluiten"><X/></button></header>
    <fieldset className="editor-fields" disabled={busy||selectingFiles}>
    {undo.length>0&&<button type="button" className="button outline small" onClick={()=>{setTrip(undo.at(-1)!);setUndo(items=>items.slice(0,-1));}}>Laatste verwijdering of verplaatsing herstellen</button>}
    {!dayOnly&&(initial.title||trip.days.length>0)&&<div className="inline"><button type="button" className="button outline small" aria-pressed={!showMedia} onClick={()=>setShowMedia(false)}>Reisgegevens</button><button type="button" className="button outline small" aria-pressed={showMedia} onClick={()=>setShowMedia(value=>!value)}>Mediaoverzicht</button></div>}
    {selected.length>0&&<div className="bulk-actions"><span>{selected.length} geselecteerd</span>
      <label>Doelactiviteit<Select value={destination??''} onChange={event=>setBulkTarget(event.target.value)}>{destinations.map(activity=><option key={activity.id} value={activity.id}>{activity.label}</option>)}</Select></label>
      <button type="button" className="icon-btn" title="Selectie verplaatsen" aria-label="Selectie verplaatsen" onClick={moveSelection}><FolderInput size={20}/></button>
      <button type="button" className="icon-btn" title="Selectie kopiëren" aria-label="Selectie kopiëren" onClick={()=>void copySelection().catch(error=>setError(error.message))}><Copy size={20}/></button>
      <button type="button" className="icon-btn" title="Selectie verwijderen" aria-label="Selectie verwijderen" onClick={()=>{remember();patch({days:trip.days.map(day=>({...day,activities:day.activities.map(activity=>({...activity,media:activity.media.filter(media=>!selected.includes(media.id))}))}))});setSelected([]);}}><Trash2 size={20}/></button>
      <button type="button" className="icon-btn" title="Selectie wissen" aria-label="Selectie wissen" onClick={()=>setSelected([])}><X size={20}/></button>
    </div>}
    {showMedia?<TripMedia trip={trip} thumbnail={asset=><EditorPreview asset={asset} file={files.get(asset.id)} loadMedia={loadMedia} tripId={trip.id} local={local}/>} selection={{ids:selected,canEdit:canEditActivity,toggle:(id,checked)=>setSelected(items=>checked?[...items,id]:items.filter(item=>item!==id))}}/>:<>
    {!dayOnly&&(initial.title||trip.days.length>0)&&<label>Zoek in deze editor<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Dag, activiteit of bijschrift"/></label>}
    {!dayOnly&&!contributor&&<div className="form-grid">
      <div className="span-all trip-form-heading"><h3>Reisgegevens</h3><p>Geef je reis een naam. De bestemming en beschrijving zijn optioneel.</p></div>
      <label>Reisnaam<input autoFocus required maxLength={160} value={trip.title} onChange={event=>patch({title:event.target.value})} placeholder="Bijvoorbeeld Zomervakantie Italië"/></label>
      <LocationPicker label="Bestemming" value={trip.location} change={place=>patch({location:place?.name??''})}/>
      <label className="span-all">Beschrijving<textarea rows={3} value={trip.description} onChange={event=>patch({description:event.target.value})} placeholder="Waar gaat deze reis over?"/></label>
      <div className="span-all trip-form-heading"><h3>Wanneer ga je op reis?</h3></div>
      <label>{initial.title?'Status':'Soort reis'}<Select value={trip.status} onChange={event=>{
        const status=event.target.value as Trip['status'];
        patch({status,...(!initial.title?{startDate:status==='active'?localDay():undefined,endDate:undefined}:{})});
      }}>{Object.entries(initial.title?nl.status:{planned:'Toekomstige reis',active:'Huidige reis',complete:'Reis uit het verleden'}).map(([key,label])=><option key={key} value={key}>{label}</option>)}</Select></label>
      <p className="trip-field-help">{trip.status==='planned'?'De reis begint later. Een startdatum is verplicht.':trip.status==='active'?'Je reis is begonnen. Voor een nieuwe reis wordt vandaag ingevuld als startdatum.':'Je reis is al geweest. Vul beide datums in.'}</p>
      {trip.gpsMode&&<>
        <label>Startdatum<input type="date" required
          min={!initial.title&&trip.status==='planned'?localDay(1):undefined} max={!initial.title&&trip.status==='complete'?localDay():undefined}
          value={trip.startDate??''} onChange={event=>patch({startDate:event.target.value||undefined})}/></label>
        <label>Einddatum{trip.status==='planned'?' (optioneel)':''}<input type="date" required={trip.status!=='planned'} min={trip.startDate} max={!initial.title&&trip.status==='complete'?localDay():undefined}
          value={trip.endDate??''} onChange={event=>patch({endDate:event.target.value||undefined})}/></label>
      </>}
        <div className="span-all trip-form-heading"><h3>Locatie op de kaart</h3></div>
        <label>GPS<Select variant="gps" value={trip.gpsMode??'android'} aria-describedby="photo-gps-help" onChange={event=>setTrip(value=>changeGPSMode(value,event.target.value as Trip['gpsMode']))}><option value="none">Geen GPS</option>{trip.gpsMode==='photos'&&<option value="photos">Bestaande fotolocaties</option>}<option value="android">GPS met Android-app</option><option value="manual">Locaties handmatig invoeren</option></Select></label>
        {!!initial.title&&<p className="trip-field-help">Je kunt de methode wijzigen. Bestaande routes blijven bewaard. Nieuwe reisdagen gebruiken de gekozen methode.</p>}
        {trip.gpsMode==='android'&&<label>Vertraging gedeelde GPS-locaties (minuten)<input type="number" min="0" max="1440" step="1" value={trip.gpsDelayMinutes??0} onChange={event=>patch({gpsDelayMinutes:Math.max(0,Math.min(1440,Math.trunc(Number(event.target.value)||0)))})}/><small>0 = live bij de volgende synchronisatie. Een langere vertraging per dag blijft gelden.</small></label>}
        <p id="photo-gps-help" className="trip-field-help">{trip.gpsMode==='photos'?'Je ziet alleen fotoplekken op de kaart. Deze reis krijgt geen routeanimatie. Iedereen met toegang tot de foto kan de fotolocatie zien.':trip.gpsMode==='manual'?'Voer per dag de bezochte plaatsen in voor een geschatte route.':(!trip.gpsMode||trip.gpsMode==='android')?'GPS-opname start bij het opslaan van een huidige reis in de Android-app, na toestemming. Je kunt altijd pauzeren of stoppen.':'Nieuwe reisdagen tonen geen reisroute.'}</p>
       <div className="span-all trip-form-heading"><h3>Zichtbaarheid</h3></div><label>Wie mag meekijken?<Select privacy value={trip.privacy} onChange={event=>patch({privacy:event.target.value as Trip['privacy']})}>{Object.entries(nl.privacy).map(([key,value])=><option key={key} value={key}>{value}</option>)}</Select></label>
      <div className="span-all trip-form-heading"><h3>Extra instellingen</h3><p>Je kunt deze later aanpassen.</p></div>
      <label>Tijdzone<input required value={trip.timeZone} onChange={event=>patch({timeZone:event.target.value})}/></label>
      <label>Reistags<input defaultValue={trip.tags?.join(', ')} maxLength={380} onChange={event=>patch({tags:[...new Set(event.target.value.split(',').map(tag=>tag.trim().slice(0,30)).filter(Boolean))].slice(0,12)})} placeholder="Wandelen, weekend"/></label>
      <div className="span-all"><label className="button outline upload-label"><ImagePlus size={16}/> Reiscover uploaden<input type="file" accept="image/*,.heic,.heif,.tif,.tiff,.dng,.cr2,.nef,.arw,.raf,.orf,.rw2" onChange={event=>void addCover(event.target.files?.[0])}/></label>
       {trip.coverAsset&&<div className="inline"><span>{files.get(trip.coverAsset.id)?.name??'Cover geselecteerd'}</span><button type="button" className="button flat small" onClick={()=>patch({coverAsset:undefined})}>Cover verwijderen</button></div>}</div>
       {initial.title&&!trip.coverAsset&&<label className="span-all">Reiscover<Select value={trip.coverId??''} onChange={event=>patch({coverId:event.target.value||undefined})}><option value="">Automatisch kiezen</option>{trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.filter(media=>media.type==='photo').map((media,index)=><option value={media.id} key={media.id}>{day.title} · {activity.title} · foto {index+1}</option>)))}</Select></label>}
    </div>}
    {!dayOnly&&!!initial.title&&<div className="section-line"><h3>Reisdagen</h3>{!contributor&&<button className="button outline small" type="button" onClick={()=>patch({days:[...trip.days,makeDay(trip.published||local,newDayDate(trip),trip.gpsMode)]})}><Plus size={16}/> Dag toevoegen</button>}</div>}
    {!dayOnly&&!contributor&&!trip.days.length&&<p className="muted">Je kunt de reis alvast opslaan. Voeg na het opslaan een reisdag toe met activiteiten, verhalen en foto’s.</p>}
    {trip.days.map((day,index)=>(!query||[day.title,day.description,...day.activities.flatMap(activity=>[activity.title,activity.description,...activity.media.map(media=>media.caption)])].join(' ').toLowerCase().includes(query.toLowerCase()))&&<fieldset className={'edit-day'+(dayOnly?' composer-day':'')} key={day.id}
      onDragOver={event=>event.preventDefault()} onDrop={event=>{
        event.preventDefault();
        if(drag?.kind==='activity')moveActivity(drag.id,day.id);
        if(drag?.kind==='day'&&drag.id!==day.id){const days=trip.days.filter(item=>item.id!==drag.id);days.splice(days.findIndex(item=>item.id===day.id),0,trip.days.find(item=>item.id===drag.id)!);remember();patch({days});}
        setDrag(undefined);
      }}><legend>{dayOnly?'Daggegevens':`Dag ${index+1}${contributor?' · '+day.title:''}`}</legend>
      {!contributor&&<>
      {!dayOnly&&<div className="inline end">
        <button type="button" className="button flat small" draggable onDragStart={()=>setDrag({kind:'day',id:day.id})}>Dag slepen</button>
        <button type="button" className="button flat small" onClick={()=>void duplicateDay(day).catch(error=>setError(error.message))}>Dag kopiëren</button>
        <button className="icon-btn" type="button" aria-label="Dag omhoog" disabled={index===0} onClick={()=>patch({days:reorder(trip.days,index,-1)})}><ArrowUp size={17}/></button>
        <button className="icon-btn" type="button" aria-label="Dag omlaag" disabled={index===trip.days.length-1} onClick={()=>patch({days:reorder(trip.days,index,1)})}><ArrowDown size={17}/></button>
        <button className="icon-btn" type="button" aria-label="Dag verwijderen" onClick={()=>{remember();patch({days:trip.days.filter(item=>item.id!==day.id)});}}><Trash2 size={17}/></button>
      </div>}
      <div className="form-grid day-basics">
        {dayOnly&&<div className="span-all composer-section-heading"><h3>Waar en wanneer?</h3></div>}
        <label className={dayOnly?"span-all composer-title":undefined}>Dagnaam<input required placeholder="Geef je dag een naam" value={day.title} onChange={event=>changeDay(day.id,value=>({...value,title:event.target.value}))}/></label>
        <LocationPicker label="Locatie" value={day.location} change={place=>changeDay(day.id,value=>({...value,location:place?.name}))}/>
        <label>Datum<input required type="date" min={trip.startDate} max={trip.endDate} value={day.date} onChange={event=>{if(date.safeParse(event.target.value).success)changeDay(day.id,value=>({...value,date:event.target.value}));}}/></label>
        <label className="span-all day-story-text">Dagtekst<textarea placeholder="Wat heb je vandaag meegemaakt?" rows={dayOnly?5:3} value={day.description} onChange={event=>changeDay(day.id,value=>({...value,description:event.target.value}))}/></label>
        {(!dayOnly||day.activities.some(activity=>activity.media.some(media=>media.type==='photo')))&&<label>Dagcover<Select value={day.coverId??''} onChange={event=>changeDay(day.id,value=>({...value,coverId:event.target.value||undefined}))}><option value="">Automatisch kiezen</option>{day.activities.flatMap(activity=>activity.media.filter(media=>media.type==='photo').map((media,photoIndex)=><option value={media.id} key={media.id}>{activity.title} · foto {photoIndex+1}</option>))}</Select></label>}
      </div>
      </>}
      {canContribute&&<div className={dayOnly?'composer-media-add':'inline'}>
        {dayOnly&&<div className="composer-section-heading"><h3>Foto’s en video’s</h3><p>Voeg je herinneringen direct toe aan deze dag.</p></div>}
        <label className={dayOnly?'composer-upload upload-label':'button outline small upload-label'}><ImagePlus size={dayOnly?28:16}/><span>Dagmedia toevoegen</span><input type="file" multiple accept="image/*,.heic,.heif,.tif,.tiff,.dng,.cr2,.nef,.arw,.raf,.orf,.rw2,video/*,.mov,.mkv,.avi,.mpg,.mpeg,.m4v" onChange={event=>pickMedia(day.id,undefined,event.currentTarget)}/></label>
      </div>}
      {canRoute&&dayGPSMode(trip,day)==='manual'&&<div className="form-grid"><div className="span-all"><h4>Bezochte plaatsen</h4>{day.manualRoute?.places.map((place,index)=><div className="inline" key={index}><span>{place}</span><button type="button" className="icon-btn" aria-label="Plaats verwijderen" onClick={()=>changeDay(day.id,value=>({...value,manualRoute:{...value.manualRoute!,places:value.manualRoute!.places.filter((_,i)=>i!==index),coordinates:value.manualRoute!.coordinates?.filter((_,i)=>i!==index)},routes:[]}))}><Trash2 size={16}/></button></div>)}{(day.manualRoute?.places.length??0)<12&&<LocationPicker key={day.manualRoute?.places.length??0} label="Plaats toevoegen" change={place=>{if(!place)return;changeDay(day.id,value=>({...value,manualRoute:{mode:value.manualRoute?.mode??'car',places:[...(value.manualRoute?.places??[]),place.name],coordinates:value.manualRoute?.places.length&&!value.manualRoute.coordinates?undefined:[...(value.manualRoute?.coordinates??[]),place.coordinates]},routes:[]}));}}/>}</div><label>Vervoer<Select value={day.manualRoute?.mode??'car'} onChange={event=>changeDay(day.id,value=>({...value,manualRoute:{...value.manualRoute,places:value.manualRoute?.places??[],mode:event.target.value as Route['mode']},routes:[]}))}>{Object.entries(nl.modes).map(([key,name])=><option key={key} value={key}>{name}</option>)}</Select></label><p>Voeg de plaatsen in reisvolgorde toe. De kaart springt van plaats naar plaats.</p></div>}
      {canRoute&&dayGPSMode(trip,day)==='android'&&<>
      {(day.routes.length>0)&&<div className="route-edit-list">{day.routes.map((route,index)=><div className="route-edit-row" key={route.id}>
        <div><strong>Route {index+1}</strong><small>{route.points.length} punten · {route.source==='recorded'?'Opgenomen':'Handmatig'}</small></div>
        {route.source==='recorded'&&!local?<span>{nl.modes[route.mode]} · Aanpassen via GPS beheren</span>:<>
          <label>Vervoer<Select value={route.mode} onChange={event=>changeDay(day.id,value=>({...value,routes:value.routes.map(item=>item.id===route.id?{...item,mode:event.target.value as Route['mode'],networkMatch:undefined}:item)}))}>{Object.entries(nl.modes).map(([key,name])=><option key={key} value={key}>{name}</option>)}</Select></label>
          {route.source==='estimated'&&route.points.length>=3&&day.routes.length<90&&<div className="inline">
            <label>Splits bij routepunt<input type="number" min={2} max={route.points.length-1} value={splitAt[route.id]??Math.ceil(route.points.length/2)} onChange={event=>setSplitAt(current=>({...current,[route.id]:event.target.valueAsNumber}))}/></label>
            <button type="button" className="button outline small" onClick={()=>splitRoute(day,route)}>Routesegment splitsen</button>
          </div>}
          {canJoin(route,day.routes[index+1])&&<button type="button" className="button outline small" onClick={()=>joinRoute(day,index)}>Samenvoegen met volgende</button>}
          <button type="button" className="icon-btn" aria-label="Route verwijderen" onClick={()=>{remember();changeDay(day.id,value=>({...value,routes:value.routes.filter(item=>item.id!==route.id)}));}}><Trash2 size={16}/></button>
        </>}
      </div>)}</div>}
      <label className="button outline small upload-label"><MapPin size={16}/> GPX- of KML-route toevoegen<input type="file" accept=".gpx,.kml,application/gpx+xml,application/vnd.google-earth.kml+xml" onChange={event=>{void addRoute(day.id,event.target.files?.[0]);event.currentTarget.value='';}}/></label>
      </>}

      {day.activities.map((activity,activityIndex)=>canEditActivity(activity)&&<div className="edit-activity" key={activity.id}
        onDragOver={event=>event.preventDefault()} onDrop={event=>{
          if(drag?.kind!=='media')return;
          event.preventDefault();event.stopPropagation();moveMedia(drag.id,activity.id);setDrag(undefined);
        }}>
        <div className="section-line"><strong>{activity.dayMedia?"Media van de dag":`Activiteit ${activityIndex+1}`}</strong>{!(dayOnly&&activity.dayMedia)&&<div className="inline">
          <button type="button" className="button flat small" draggable onDragStart={()=>setDrag({kind:'activity',id:activity.id})}>Activiteit slepen</button>
          <button type="button" className="button flat small" onClick={()=>void duplicateActivity(day.id,activity).catch(error=>setError(error.message))}>Kopiëren</button>
          {!contributor&&<button type="button" className="icon-btn" aria-label="Activiteit omhoog" disabled={activityIndex===0} onClick={()=>changeDay(day.id,value=>({...value,activities:reorder(value.activities,activityIndex,-1)}))}><ArrowUp size={16}/></button>}
          {!contributor&&<button type="button" className="icon-btn" aria-label="Activiteit omlaag" disabled={activityIndex===day.activities.length-1} onClick={()=>changeDay(day.id,value=>({...value,activities:reorder(value.activities,activityIndex,1)}))}><ArrowDown size={16}/></button>}
          <button type="button" className="icon-btn" aria-label="Activiteit verwijderen" onClick={()=>{remember();changeDay(day.id,value=>({...value,activities:value.activities.filter(item=>item.id!==activity.id)}));}}><Trash2 size={16}/></button>
        </div>}</div>
        {!activity.dayMedia&&<><label>Naam activiteit<input required value={activity.title} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,title:event.target.value}))}/></label>
        {!local&&canPublish&&<label className="switch"><input type="checkbox" checked={activity.published!==false} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,published:event.target.checked}))}/> Activiteit publiceren</label>}
        <small>Door {trip.members.find(member=>member.uid===activity.authorId)?.name??'Voormalige reisgenoot'}</small>
        <div className="form-grid"><LocationPicker label="Locatie" value={activity.location?.name} change={place=>changeActivity(day.id,activity.id,value=>({...value,location:place}))}/>
          <label>Tijdstip<input type="time" value={activity.time??''} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,time:event.target.value||undefined}))}/></label>
        </div>
        <label>Activiteittekst<textarea rows={2} value={activity.description} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,description:event.target.value}))}/></label>
        </>}
        <div className={dayOnly?"composer-media-grid":"media-edit-list"}>{activity.media.map((asset,assetIndex)=><div className="media-edit" key={asset.id}>
          <label className="media-select"><input type="checkbox" checked={selected.includes(asset.id)} onChange={event=>setSelected(items=>event.target.checked?[...items,asset.id]:items.filter(id=>id!==asset.id))}/> Media selecteren</label>
          <div className="inline media-edit-heading"><EditorPreview asset={asset} file={files.get(asset.id)} loadMedia={loadMedia} tripId={trip.id} local={local}/><span className="media-name"><strong>{files.get(asset.id)?.name??'Media '+(assetIndex+1)}</strong><small>{nl.media[asset.type]}{files.get(asset.id)?' · '+(files.get(asset.id)!.size/1024/1024).toFixed(1)+' MB':''}</small></span>
            <button type="button" className="button flat small" draggable onDragStart={()=>setDrag({kind:'media',id:asset.id})}>Media slepen</button>
            <button type="button" className="icon-btn" aria-label="Media omhoog" disabled={assetIndex===0} onClick={()=>changeActivity(day.id,activity.id,value=>({...value,media:reorder(value.media,assetIndex,-1)}))}><ArrowUp size={15}/></button>
            <button type="button" className="icon-btn" aria-label="Media omlaag" disabled={assetIndex===activity.media.length-1} onClick={()=>changeActivity(day.id,activity.id,value=>({...value,media:reorder(value.media,assetIndex,1)}))}><ArrowDown size={15}/></button>
            <button type="button" className="icon-btn" aria-label="Media verwijderen" onClick={()=>{remember();changeActivity(day.id,activity.id,value=>({...value,media:value.media.filter(item=>item.id!==asset.id)}));}}><Trash2 size={15}/></button>
          </div>
          <label>Bijschrift<input value={asset.caption} maxLength={800} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,caption:event.target.value}:item)}))}/></label>
          {asset.photoLocation&&<button type="button" className="button flat small" onClick={()=>{remember();changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,photoLocation:undefined}:item)}));}}>Verberg op de kaart</button>}
          {!contributor&&asset.type==='photo'&&<button type="button" className="button outline small" aria-pressed={day.coverId===asset.id} onClick={()=>changeDay(day.id,value=>({...value,coverId:asset.id}))}>{day.coverId===asset.id?'Dagcover gekozen':'Gebruik als dagcover'}</button>}
           {!activity.dayMedia&&asset.type==='photo'&&<button type="button" className="button outline small" aria-pressed={activity.coverId===asset.id} onClick={()=>changeActivity(day.id,activity.id,value=>({...value,coverId:asset.id}))}>{activity.coverId===asset.id?'Activiteitcover gekozen':'Gebruik als activiteitcover'}</button>}
          <details className="media-settings" open={!dayOnly}><summary>Media-instellingen</summary>
          <label>Projectie<Select value={asset.type} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,type:event.target.value as Asset['type']}:item)}))}>{Object.entries(nl.media).filter(([key])=>key.startsWith(asset.mime.startsWith('video')?'video':'photo')).map(([key,name])=><option value={key} key={key}>{name}</option>)}</Select></label>
          {asset.type==='photo'&&<label>Focus bij gebruik als cover<Select value={asset.coverPosition??'center center'} onChange={event=>{
            const position=coverPosition.parse(event.target.value);
            changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,coverPosition:position}:item)}));
          }}>{coverPosition.options.map((position,index)=><option value={position} key={position}>
            {['Linksboven','Boven midden','Rechtsboven','Links','Midden','Rechts','Linksonder','Onder midden','Rechtsonder'][index]}
          </option>)}</Select></label>}
          {asset.type==='video'&&<label>Video-omslag<Select value={asset.posterId??''} onChange={event=>{
            const posterId=event.target.value||undefined;
            changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,posterId}:item)}));
          }}><option value="">Automatisch</option>
            {activity.media.filter(item=>item.type==='photo').map((item,index)=>
              <option key={item.id} value={item.id}>{item.caption||files.get(item.id)?.name||`Foto ${index+1}`}</option>)}
          </Select></label>}
          {asset.type.startsWith('video')&&<div className="inline">
            <label className="button outline small upload-label">{asset.captionsVtt?'Ondertiteling vervangen':'Ondertiteling toevoegen'}<input type="file" accept=".vtt,text/vtt" onChange={event=>{
              const input=event.currentTarget;
              if(input.files?.[0])void setCaptions(day.id,activity.id,asset.id,input.files[0]).finally(()=>{input.value='';});
            }}/></label>
            {asset.captionsVtt&&<button type="button" className="button flat small" onClick={()=>void setCaptions(day.id,activity.id,asset.id)}>Ondertiteling verwijderen</button>}
          </div>}
          {!contributor&&<label className="switch"><input type="checkbox" checked={trip.highlights?.includes(asset.id)??false} disabled={!trip.highlights?.includes(asset.id)&&(trip.highlights?.length??0)>=100} onChange={event=>patch({highlights:event.target.checked?[...(trip.highlights??[]),asset.id]:(trip.highlights??[]).filter(id=>id!==asset.id)})}/> Opnemen in hoogtepunten</label>}
          <label>Alternatieve tekst<input value={asset.alt??''} maxLength={250} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,alt:event.target.value}:item)}))}/></label>
          <label>Mediatags<input defaultValue={asset.tags?.join(', ')} maxLength={380} onChange={event=>{
            const tags=[...new Set(event.target.value.split(',').map(tag=>tag.trim().slice(0,30)).filter(Boolean))].slice(0,12);
            changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,tags}:item)}));
          }}/></label>
          {asset.type.endsWith('360')&&<label>Startkijkrichting (graden)<input type="number" min={-180} max={180} value={asset.view?.yaw??0} onChange={event=>{
            const yaw=Math.max(-180,Math.min(180,event.target.valueAsNumber||0));
            changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,view:{yaw}}:item)}));
          }}/></label>}
          {asset.type.startsWith('video')&&<details><summary>Video uitsnijden en draaien</summary>
            <label>Start (seconden)<input type="number" min={0} max={10800} step="any" value={asset.clip?.start??0} onChange={event=>{
              const start=event.target.valueAsNumber||0;
              changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,clip:{...item.clip,start}}:item)}));
            }}/></label>
            <label>Einde (seconden)<input type="number" min={0.01} max={10800} step="any" value={asset.clip?.end??''} onChange={event=>{
              const end=Number.isFinite(event.target.valueAsNumber)?event.target.valueAsNumber:undefined;
              changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,clip:{start:item.clip?.start??0,...item.clip,end}}:item)}));
            }}/></label>
            {asset.type==='video'&&<label>Rotatie<Select value={asset.clip?.rotation??0} onChange={event=>{
              const rotation=Number(event.target.value) as 0|90|180|270;
              changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,clip:{start:item.clip?.start??0,...item.clip,rotation}}:item)}));
            }}>{[0,90,180,270].map(angle=><option key={angle} value={angle}>{angle}°</option>)}</Select></label>}
            <p>Deze bewerking geldt voor het verhaal. De speler en het reisarchief gebruiken het volledige mediabestand.</p>
          </details>}
          <label>Media verplaatsen naar<Select value={activity.id} onChange={event=>moveMedia(asset.id,event.target.value)}>{trip.days.flatMap(day=>day.activities.filter(canEditActivity).map(item=><option key={item.id} value={item.id}>{day.title} · {item.title}</option>))}</Select></label>
          </details>
        </div>)}</div>
        {!(dayOnly&&activity.dayMedia)&&<label className="button outline small upload-label"><ImagePlus size={16}/> Media toevoegen<input type="file" multiple accept="image/*,.heic,.heif,.tif,.tiff,.dng,.cr2,.nef,.arw,.raf,.orf,.rw2,video/*,.mov,.mkv,.avi,.mpg,.mpeg,.m4v" onChange={event=>pickMedia(day.id,activity.id,event.currentTarget)}/></label>}
        <label className="button outline small upload-label">Map importeren<input type="file" multiple {...{webkitdirectory:''}} onChange={event=>pickMedia(day.id,activity.id,event.currentTarget,true)}/></label>
      </div>)}
      {canContribute&&<button className="button outline small" type="button" onClick={()=>changeDay(day.id,value=>({...value,activities:[...value.activities,{id:crypto.randomUUID(),authorId:contributor??trip.ownerId,title:'',description:'',media:[]}]}))}><Plus size={15}/> Activiteit toevoegen</button>}
    </fieldset>)}
    </>}

    </fieldset>
    {upload&&<section className="upload-progress" aria-label="Uploadvoortgang"><strong>{upload.name}</strong>
      <progress value={upload.sent} max={upload.total} aria-label="Verzonden bestand"/>
      <span>{upload.paused?'Gepauzeerd':Math.round(100*upload.sent/upload.total)+'% verzonden'}</span>
      <div className="inline"><button className="button outline small" type="button" onClick={()=>control.current?.toggle()}>{upload.paused?'Upload hervatten':'Upload pauzeren'}</button>
        <button className="button flat small" type="button" onClick={()=>control.current?.cancel()}>Upload stoppen</button></div>
    </section>}
    {error&&<p className="error" role="alert">{error}</p>}
    {mediaNotice&&<p role="status">{mediaNotice}</p>}
    <footer className="dialog-actions"><button type="button" className="button outline" disabled={busy} onClick={close}>Annuleren</button>
      {!dayOnly&&!local&&!contributor&&!initial.title&&<button className="button outline" value="offline" disabled={busy||selectingFiles}>Offline opslaan</button>}
      <button className="button primary" value="save" disabled={busy||selectingFiles}>{busy?'Opslaan…':dayOnly?'Dag opslaan':'Reis opslaan'}</button></footer>
  </form>;
}

