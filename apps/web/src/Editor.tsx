import {useEffect,useRef,useState,type FormEvent} from 'react';
import {ArrowDown,ArrowUp,ImagePlus,MapPin,Plus,Trash2,X} from 'lucide-react';
import {date,permitted,point,route as routeSchema,trip as schema,type Activity,type Asset,type Day,type Route,type Trip} from '../../../packages/domain.ts';
import {copyActivity,copyDay} from '../../../packages/editor.ts';
import {checkSignature} from './library.ts';
import {nl} from './nl.ts';
import {UploadControl,type UploadStatus} from './uploads.ts';
import {TripMedia} from './TripMedia.tsx';

export function makeTrip(uid:string,name:string):Trip {
  return {id:crypto.randomUUID(),ownerId:uid,title:'',description:'',location:'',timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'Europe/Amsterdam',
    status:'planned',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid,name,role:'owner'}],days:[]};
}
const today=()=>new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
function reorder<T>(items:T[],index:number,delta:number){
  const copy=[...items];[copy[index],copy[index+delta]]=[copy[index+delta],copy[index]];return copy;
}
export function Editor({initial,initialFiles,loadMedia,local,contributor,close,save}:{initial:Trip;initialFiles?:Map<string,File>;loadMedia?:(id:string)=>Promise<Blob|undefined>;local:boolean;contributor?:string;close:()=>void;save:(trip:Trip,files:Map<string,File>,control:UploadControl,mode:'save'|'draft'|'queue'|'offline')=>Promise<void>}){
  const [trip,setTrip]=useState(initial);
  const [files,setFiles]=useState(initialFiles??new Map<string,File>());
  const [error,setError]=useState('');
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
  async function addMedia(dayId:string,activityId:string,selected:FileList|null){
    setError('');
    if(!selected) return;
    try{
      const items=new Map<string,File>();
      const assets:Asset[]=[];
      for(const file of selected){
        if(!['image/jpeg','image/png','image/webp','video/mp4'].includes(file.type)) throw new Error('Gebruik JPEG, PNG, WebP of MP4.');
        if(file.size>256*1024*1024) throw new Error('Een bestand mag maximaal 256 MB zijn.');
        const mime=file.type as Asset['mime'];
        await checkSignature(file,mime);
        const id=crypto.randomUUID();
        items.set(id,file);
        assets.push({id,mime,type:mime==='video/mp4'?'video':'photo',caption:'',status:'ready'});
      }
      setFiles(old=>new Map([...old,...items]));
      changeActivity(dayId,activityId,activity=>({...activity,media:[...activity.media,...assets]}));
    }catch(error){setError((error as Error).message);}
  }
  async function addRoute(dayId:string,file:File|undefined){
    if(!file)return;
    setError('');
    try{
      if(file.size>5*1024*1024)throw new Error('Gebruik een GPX-bestand van maximaal 5 MB.');
      const input=await file.text();
      if(/<!DOCTYPE|<!ENTITY/i.test(input))throw new Error('Het GPX-bestand bevat ongeldige metadata.');
      const xml=new DOMParser().parseFromString(input,'application/xml');
      if(xml.documentElement.localName!=='gpx'||xml.querySelector('parsererror'))throw new Error('Dit is geen geldig GPX-bestand.');
      const segments=[...xml.getElementsByTagNameNS('*','trkseg')];
      const routes=[...(segments.length?segments:xml.getElementsByTagNameNS('*','rte'))].map(segment=>{
        const nodes=[...segment.children].filter(node=>node.localName==='trkpt'||node.localName==='rtept');
        const points=nodes.map(node=>{
          const longitude=node.getAttribute('lon');
          const latitude=node.getAttribute('lat');
          if(!longitude?.trim()||!latitude?.trim())throw new Error('Een routepunt mist een coördinaat.');
          return point.parse([Number(longitude),Number(latitude)]);
        });
        return routeSchema.parse({id:crypto.randomUUID(),mode:'other',source:'estimated',points});
      });
      if(!routes.length||routes.length+(trip.days.find(day=>day.id===dayId)?.routes.length??0)>90)
        throw new Error('Kies een GPX-bestand met 1 tot 90 routesegmenten per dag.');
      changeDay(dayId,day=>({...day,routes:[...day.routes,...routes]}));
    }catch(error){setError(error instanceof Error&&error.name!=='ZodError'?error.message:'Het GPX-bestand bevat ongeldige coördinaten of te veel routepunten.');}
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
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setError('');
    const parsed=schema.safeParse(trip);
    if(!parsed.success){setError('Controleer de titels, datums en tijdzone.');return;}
    setBusy(true);
    const task=new UploadControl(setUpload);
    control.current=task;
    const button=(event.nativeEvent as SubmitEvent).submitter;
    const mode=button instanceof HTMLButtonElement?button.value:'save';
    try{await save(parsed.data,files,task,mode==='draft'||mode==='queue'||mode==='offline'?mode:'save');}
    catch(error){setError(task.signal.signal.aborted?'Upload gestopt. Je kunt deze reis opnieuw opslaan om verder te gaan.':(error as Error).message);}
    finally{control.current=undefined;setBusy(false);setUpload(undefined);}
  }
  return <form className="editor" onSubmit={submit}>
    <header className="dialog-heading"><div><h2>{contributor?'Activiteiten bijwerken':initial.title?'Reis bewerken':'Nieuwe reis'}</h2><p>{contributor?trip.title:local?'Lokaal concept op dit apparaat':'Gedeelde reis in je account'}</p></div><button type="button" className="icon-btn" disabled={busy} onClick={close} aria-label="Sluiten"><X/></button></header>
    <fieldset className="editor-fields" disabled={busy}>
    {undo.length>0&&<button type="button" className="button outline small" onClick={()=>{setTrip(undo.at(-1)!);setUndo(items=>items.slice(0,-1));}}>Laatste verwijdering of verplaatsing herstellen</button>}
    <div className="inline"><button type="button" className="button outline small" aria-pressed={!showMedia} onClick={()=>setShowMedia(false)}>Reisgegevens</button><button type="button" className="button outline small" aria-pressed={showMedia} onClick={()=>setShowMedia(true)}>Mediaoverzicht</button></div>
    {showMedia?<TripMedia trip={trip} selection={{ids:selected,canEdit:canEditActivity,toggle:(id,checked)=>setSelected(items=>checked?[...items,id]:items.filter(item=>item!==id))}}/>:<>
    <label>Zoek in deze editor<input type="search" value={query} onChange={event=>setQuery(event.target.value)} placeholder="Dag, activiteit of bijschrift"/></label>
    {!contributor&&<div className="form-grid">
      <label>Reisnaam<input autoFocus required maxLength={160} value={trip.title} onChange={event=>patch({title:event.target.value})} placeholder="Waar ging de reis naartoe?"/></label>
      <label>Bestemming<input maxLength={160} value={trip.location} onChange={event=>patch({location:event.target.value})} placeholder="Stad, regio of land"/></label>
      <label>Status<select value={trip.status} onChange={event=>patch({status:event.target.value as Trip['status']})}>{Object.entries(nl.status).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
      <label>Tijdzone<input required value={trip.timeZone} onChange={event=>patch({timeZone:event.target.value})}/></label>
      {!local&&<><label>Wie mag meekijken?<select value={trip.privacy} onChange={event=>patch({privacy:event.target.value as Trip['privacy']})}>{Object.entries(nl.privacy).map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
      <label className="switch"><input type="checkbox" checked={trip.published} onChange={event=>patch({published:event.target.checked})}/> Reis publiceren</label></>}
      {!local&&<label>Reis publiceren op (apparaat-tijdzone)<input type="datetime-local" value={localDate(trip.scheduledAt)} onChange={event=>patch({scheduledAt:schedule(event.target.value),published:false})}/></label>}
      <label className="span-all">Beschrijving<textarea rows={3} value={trip.description} onChange={event=>patch({description:event.target.value})}/></label>
      <label className="span-all">Reiscover<select value={trip.coverId??''} onChange={event=>patch({coverId:event.target.value||undefined})}><option value="">Automatisch kiezen</option>{trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.filter(media=>media.type==='photo').map((media,index)=><option value={media.id} key={media.id}>{day.title} · {activity.title} · foto {index+1}</option>)))}</select></label>
    </div>}
    <div className="section-line"><h3>Reisdagen</h3>{!contributor&&<button className="button outline small" type="button" onClick={()=>patch({days:[...trip.days,{id:crypto.randomUUID(),date:trip.days.at(-1)?.date??today(),title:'',description:'',published:local,revision:1,routes:[],activities:[]}]})}><Plus size={16}/> Dag toevoegen</button>}</div>
    {trip.days.map((day,index)=>(!query||[day.title,day.description,...day.activities.flatMap(activity=>[activity.title,activity.description,...activity.media.map(media=>media.caption)])].join(' ').toLowerCase().includes(query.toLowerCase()))&&<fieldset className="edit-day" key={day.id}
      onDragOver={event=>event.preventDefault()} onDrop={event=>{
        event.preventDefault();
        if(drag?.kind==='activity')moveActivity(drag.id,day.id);
        if(drag?.kind==='day'&&drag.id!==day.id){const days=trip.days.filter(item=>item.id!==drag.id);days.splice(days.findIndex(item=>item.id===day.id),0,trip.days.find(item=>item.id===drag.id)!);remember();patch({days});}
        setDrag(undefined);
      }}><legend>Dag {index+1}{contributor?' · '+day.title:''}</legend>
      {!contributor&&<>
      <div className="inline end">
        <button type="button" className="button flat small" draggable onDragStart={()=>setDrag({kind:'day',id:day.id})}>Dag slepen</button>
        <button type="button" className="button flat small" onClick={()=>void duplicateDay(day).catch(error=>setError(error.message))}>Dag kopiëren</button>
        <button className="icon-btn" type="button" aria-label="Dag omhoog" disabled={index===0} onClick={()=>patch({days:reorder(trip.days,index,-1)})}><ArrowUp size={17}/></button>
        <button className="icon-btn" type="button" aria-label="Dag omlaag" disabled={index===trip.days.length-1} onClick={()=>patch({days:reorder(trip.days,index,1)})}><ArrowDown size={17}/></button>
        <button className="icon-btn" type="button" aria-label="Dag verwijderen" onClick={()=>{remember();patch({days:trip.days.filter(item=>item.id!==day.id)});}}><Trash2 size={17}/></button>
      </div>
      <div className="form-grid">
        <label>Dagnaam<input required value={day.title} onChange={event=>changeDay(day.id,value=>({...value,title:event.target.value}))}/></label>
        <label>Datum<input required type="date" value={day.date} onChange={event=>{if(date.safeParse(event.target.value).success)changeDay(day.id,value=>({...value,date:event.target.value}));}}/></label>
        <label className="span-all">Dagtekst<textarea rows={3} value={day.description} onChange={event=>changeDay(day.id,value=>({...value,description:event.target.value}))}/></label>
        <label>Dagcover<select value={day.coverId??''} onChange={event=>changeDay(day.id,value=>({...value,coverId:event.target.value||undefined}))}><option value="">Automatisch kiezen</option>{day.activities.flatMap(activity=>activity.media.filter(media=>media.type==='photo').map((media,photoIndex)=><option value={media.id} key={media.id}>{activity.title} · foto {photoIndex+1}</option>))}</select></label>
        {!local&&<label className="switch"><input type="checkbox" checked={day.published} onChange={event=>changeDay(day.id,value=>({...value,published:event.target.checked}))}/> Dag publiceren</label>}
        {!local&&<label>Dag publiceren op (apparaat-tijdzone)<input type="datetime-local" value={localDate(day.scheduledAt)} onChange={event=>changeDay(day.id,value=>({...value,scheduledAt:schedule(event.target.value),published:false}))}/></label>}
      </div>
      </>}
      {canRoute&&<>
      {(day.routes.length>0)&&<div className="route-edit-list">{day.routes.map((route,index)=><div className="route-edit-row" key={route.id}>
        <div><strong>Route {index+1}</strong><small>{route.points.length} punten · {route.source==='recorded'?'Opgenomen':'Handmatig'}</small></div>
        {route.source==='recorded'&&!local?<span>{nl.modes[route.mode]} · Aanpassen via GPS beheren</span>:<>
          <label>Vervoer<select value={route.mode} onChange={event=>changeDay(day.id,value=>({...value,routes:value.routes.map(item=>item.id===route.id?{...item,mode:event.target.value as Route['mode'],networkMatch:undefined}:item)}))}>{Object.entries(nl.modes).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>
          {route.source==='estimated'&&route.points.length>=3&&day.routes.length<90&&<div className="inline">
            <label>Splits bij routepunt<input type="number" min={2} max={route.points.length-1} value={splitAt[route.id]??Math.ceil(route.points.length/2)} onChange={event=>setSplitAt(current=>({...current,[route.id]:event.target.valueAsNumber}))}/></label>
            <button type="button" className="button outline small" onClick={()=>splitRoute(day,route)}>Routesegment splitsen</button>
          </div>}
          <button type="button" className="icon-btn" aria-label="Route verwijderen" onClick={()=>{remember();changeDay(day.id,value=>({...value,routes:value.routes.filter(item=>item.id!==route.id)}));}}><Trash2 size={16}/></button>
        </>}
      </div>)}</div>}
      <label className="button outline small upload-label"><MapPin size={16}/> GPX-route toevoegen<input type="file" accept=".gpx,application/gpx+xml" onChange={event=>{void addRoute(day.id,event.target.files?.[0]);event.currentTarget.value='';}}/></label>
      </>}
      {contributor&&canPublish&&<label className="switch"><input type="checkbox" checked={day.published} onChange={event=>changeDay(day.id,value=>({...value,published:event.target.checked}))}/> Dag publiceren</label>}
      {day.activities.map((activity,activityIndex)=>canEditActivity(activity)&&<div className="edit-activity" key={activity.id}
        onDragOver={event=>event.preventDefault()} onDrop={event=>{
          if(drag?.kind!=='media')return;
          event.preventDefault();event.stopPropagation();moveMedia(drag.id,activity.id);setDrag(undefined);
        }}>
        <div className="section-line"><strong>Activiteit {activityIndex+1}</strong><div className="inline">
          <button type="button" className="button flat small" draggable onDragStart={()=>setDrag({kind:'activity',id:activity.id})}>Activiteit slepen</button>
          <button type="button" className="button flat small" onClick={()=>void duplicateActivity(day.id,activity).catch(error=>setError(error.message))}>Kopiëren</button>
          {!contributor&&<button type="button" className="icon-btn" aria-label="Activiteit omhoog" disabled={activityIndex===0} onClick={()=>changeDay(day.id,value=>({...value,activities:reorder(value.activities,activityIndex,-1)}))}><ArrowUp size={16}/></button>}
          {!contributor&&<button type="button" className="icon-btn" aria-label="Activiteit omlaag" disabled={activityIndex===day.activities.length-1} onClick={()=>changeDay(day.id,value=>({...value,activities:reorder(value.activities,activityIndex,1)}))}><ArrowDown size={16}/></button>}
          <button type="button" className="icon-btn" aria-label="Activiteit verwijderen" onClick={()=>{remember();changeDay(day.id,value=>({...value,activities:value.activities.filter(item=>item.id!==activity.id)}));}}><Trash2 size={16}/></button>
        </div></div>
        <label>Naam activiteit<input required value={activity.title} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,title:event.target.value}))}/></label>
        <small>Door {trip.members.find(member=>member.uid===activity.authorId)?.name??'Voormalige reisgenoot'}</small>
        <label>Verplaatsen naar dag<select value={day.id} onChange={event=>moveActivity(activity.id,event.target.value)}>{trip.days.map(target=><option key={target.id} value={target.id}>{target.title||'Naamloze dag'}</option>)}</select></label>
        <div className="form-grid"><label>Locatie<input maxLength={160} value={activity.location?.name??''} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,location:event.target.value?{...value.location,name:event.target.value}:undefined}))}/></label>
          <label>Tijdstip<input type="time" value={activity.time??''} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,time:event.target.value||undefined}))}/></label>
          <label>Breedtegraad<input type="number" step="any" min="-90" max="90" value={activity.location?.coordinates?.[1]??''} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,location:{name:value.location?.name??'',coordinates:event.target.value===''?undefined:[value.location?.coordinates?.[0]??0,Number(event.target.value)]}}))}/></label>
          <label>Lengtegraad<input type="number" step="any" min="-180" max="180" value={activity.location?.coordinates?.[0]??''} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,location:{name:value.location?.name??'',coordinates:event.target.value===''?undefined:[Number(event.target.value),value.location?.coordinates?.[1]??0]}}))}/></label>
        </div>
        <label>Activiteittekst<textarea rows={2} value={activity.description} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,description:event.target.value}))}/></label>
        {activity.media.map((asset,assetIndex)=><div className="media-edit" key={asset.id}>
          <label className="switch"><input type="checkbox" checked={selected.includes(asset.id)} onChange={event=>setSelected(items=>event.target.checked?[...items,asset.id]:items.filter(id=>id!==asset.id))}/> Media selecteren</label>
          <div className="inline"><span className="media-name">{files.get(asset.id)?.name??'Media '+(assetIndex+1)}</span>
            <button type="button" className="button flat small" draggable onDragStart={()=>setDrag({kind:'media',id:asset.id})}>Media slepen</button>
            <button type="button" className="icon-btn" aria-label="Media omhoog" disabled={assetIndex===0} onClick={()=>changeActivity(day.id,activity.id,value=>({...value,media:reorder(value.media,assetIndex,-1)}))}><ArrowUp size={15}/></button>
            <button type="button" className="icon-btn" aria-label="Media omlaag" disabled={assetIndex===activity.media.length-1} onClick={()=>changeActivity(day.id,activity.id,value=>({...value,media:reorder(value.media,assetIndex,1)}))}><ArrowDown size={15}/></button>
            <button type="button" className="icon-btn" aria-label="Media verwijderen" onClick={()=>{remember();changeActivity(day.id,activity.id,value=>({...value,media:value.media.filter(item=>item.id!==asset.id)}));}}><Trash2 size={15}/></button>
          </div>
          <label>Projectie<select value={asset.type} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,type:event.target.value as Asset['type']}:item)}))}>{Object.entries(nl.media).filter(([key])=>key.startsWith(asset.mime.startsWith('video')?'video':'photo')).map(([key,name])=><option value={key} key={key}>{name}</option>)}</select></label>
          <label>Bijschrift<input value={asset.caption} maxLength={800} onChange={event=>changeActivity(day.id,activity.id,value=>({...value,media:value.media.map(item=>item.id===asset.id?{...item,caption:event.target.value}:item)}))}/></label>
          <label>Media verplaatsen naar<select value={activity.id} onChange={event=>moveMedia(asset.id,event.target.value)}>{trip.days.flatMap(day=>day.activities.filter(canEditActivity).map(item=><option key={item.id} value={item.id}>{day.title} · {item.title}</option>))}</select></label>
        </div>)}
        <label className="button outline small upload-label"><ImagePlus size={16}/> Media toevoegen<input type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4" onChange={event=>{void addMedia(day.id,activity.id,event.target.files);event.currentTarget.value='';}}/></label>
      </div>)}
      {canContribute&&<button className="button outline small" type="button" onClick={()=>changeDay(day.id,value=>({...value,activities:[...value.activities,{id:crypto.randomUUID(),authorId:contributor??trip.ownerId,title:'',description:'',media:[]}]}))}><Plus size={15}/> Activiteit toevoegen</button>}
    </fieldset>)}
    </>}
    {selected.length>0&&<div className="bulk-actions"><span>{selected.length} geselecteerd</span>
      <label>Doelactiviteit<select value={destination??''} onChange={event=>setBulkTarget(event.target.value)}>{destinations.map(activity=><option key={activity.id} value={activity.id}>{activity.label}</option>)}</select></label>
      <button type="button" className="button outline small" onClick={moveSelection}>Selectie verplaatsen</button>
      <button type="button" className="button outline small" onClick={()=>void copySelection().catch(error=>setError(error.message))}>Selectie kopiëren</button>
      <button type="button" className="button outline small" onClick={()=>{remember();patch({days:trip.days.map(day=>({...day,activities:day.activities.map(activity=>({...activity,media:activity.media.filter(media=>!selected.includes(media.id))}))}))});setSelected([]);}}>Selectie verwijderen</button>
      <button type="button" className="button flat small" onClick={()=>setSelected([])}>Selectie wissen</button>
    </div>}
    {contributor&&canPublish&&<label className="switch"><input type="checkbox" checked={trip.published} onChange={event=>patch({published:event.target.checked})}/> Reis publiceren</label>}
    </fieldset>
    {upload&&<section className="upload-progress" aria-label="Uploadvoortgang"><strong>{upload.name}</strong>
      <progress value={upload.sent} max={upload.total} aria-label="Verzonden bestand"/>
      <span>{upload.paused?'Gepauzeerd':Math.round(100*upload.sent/upload.total)+'% verzonden'}</span>
      <div className="inline"><button className="button outline small" type="button" onClick={()=>control.current?.toggle()}>{upload.paused?'Upload hervatten':'Upload pauzeren'}</button>
        <button className="button flat small" type="button" onClick={()=>control.current?.cancel()}>Upload stoppen</button></div>
    </section>}
    {error&&<p className="error" role="alert">{error}</p>}
    <footer className="dialog-actions"><button type="button" className="button outline" disabled={busy} onClick={close}>Annuleren</button>
      {!local&&!contributor&&<button className="button outline" disabled={busy} value="draft">Als concept opslaan</button>}
      {!local&&<button className="button outline" disabled={busy} value="queue">Uploads klaarzetten</button>}
      {!local&&<button className="button outline" disabled={busy} value="offline">Offline concept bewaren</button>}
      <button className="button primary" value="save" disabled={busy}>{busy?'Opslaan…':'Reis opslaan'}</button></footer>
  </form>;
}

