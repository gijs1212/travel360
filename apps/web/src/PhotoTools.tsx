import {lazy,Suspense,useMemo,useRef,useState} from 'react';
import {z} from 'zod';
import type {Route} from '../../../packages/domain.ts';
import {roadNetwork} from '../../../packages/road-matching.ts';
import roadsURL from '../../../data/texel-roads.osm.json?url';
import {nl} from './nl.ts';
import {groupPhotos,readPhoto,zipPhotos,type Photo,type PhotoGroup} from './photo-metadata.ts';
import {writeGPX} from './route-files.ts';

const RouteView=lazy(()=>import('./RouteView.tsx').then(module=>({default:module.RouteView})));
const region=z.object({elements:z.array(z.object({type:z.string()}).loose()).max(100_000)});
const wayData=z.array(z.object({type:z.literal('way'),nodes:z.array(z.number().int()),tags:z.record(z.string(),z.string()),
  geometry:z.array(z.object({lon:z.number().min(-180).max(180),lat:z.number().min(-90).max(90)})),
}).refine(way=>way.nodes.length===way.geometry.length)).max(25_000);
const modes=['walk','bike','car','train','plane','boat','other'] as const;
const byteLimit=512*1024*1024;
let texelRoads:Promise<ReturnType<typeof roadNetwork>|undefined>|undefined;

export function PhotoTools({save,styleURL}:{save:(blob:Blob,name:string)=>void;styleURL?:string}){
  const [photos,setPhotos]=useState<Photo[]>([]);
  const [progress,setProgress]=useState('');
  const [zipBusy,setZipBusy]=useState(false);
  const [error,setError]=useState('');
  const [clockInput,setClockInput]=useState('0');
  const [mode,setMode]=useState<Route['mode']>('other');
  const [date,setDate]=useState('');
  const [baseMap,setBaseMap]=useState(false);
  const [network,setNetwork]=useState<{match:ReturnType<typeof roadNetwork>;name:string}>();
  const [regionsBusy,setRegionsBusy]=useState(false);
  const selection=useRef(0);
  const correction=Math.max(-168,Math.min(168,Number(clockInput)||0));
  const groups=useMemo(()=>groupPhotos(photos,correction),[photos,correction]);
  const days=useMemo(()=>[...new Set(groups.filter(group=>group.point).map(group=>group.date))],[groups]);
  const selectedDay=days.includes(date)?date:days[0];
  const samples=useMemo(()=>groups.filter(group=>group.date===selectedDay).flatMap(group=>group.photos)
    .filter(photo=>photo.point).sort((a,b)=>a.order-b.order||a.file.name.localeCompare(b.file.name,undefined,{numeric:true})),[groups,selectedDay]);
  const routes=useMemo<Route[]>(()=>{
    const points=samples.flatMap(photo=>photo.point?[photo.point]:[])
      .filter((coordinate,index,list)=>index===0||coordinate.some((value,axis)=>value!==list[index-1][axis]));
    if(!points.length)return [];
    if(points.length===1)return [{id:'foto-punt',mode,source:'estimated',points:[points[0],points[0]]}];
    return [{id:'fotoroute',mode,source:'estimated',...(network?.match(points,mode,()=>true)??{points})}];
  },[samples,network,mode]);
  const stops=useMemo(()=>samples.map((photo,index)=>({id:String(index),title:photo.file.name,point:photo.point!})),[samples]);

  async function loadPhotos(files:File[]){
    const run=++selection.current;
    setError('');setPhotos([]);setDate('');
    if(files.length>3000||files.reduce((size,file)=>size+file.size,0)>byteLimit){
      setProgress('');setError('Kies maximaal 3.000 foto’s en 512 MB per keer.');return;
    }
    const selected:Photo[]=[];
    for(let i=0;i<files.length;i+=8){
      setProgress(`Fotometadata lezen · ${i} van ${files.length}`);
      selected.push(...await Promise.all(files.slice(i,i+8).map(readPhoto)));
      if(run!==selection.current)return;
    }
    setPhotos(selected);setProgress('');
    if(selected.some(photo=>photo.point)){
      const match=await (texelRoads??=fetch(roadsURL).then(response=>response.json()).then(data=>roadNetwork(data.elements)).catch(()=>{texelRoads=undefined;return undefined;}));
      if(run===selection.current&&match)setNetwork(current=>current??{match,name:'Texel'});
    }
  }

  async function loadRegion(file:File){
    setError('');setRegionsBusy(true);
    try{
      if(file.size>12*1024*1024)throw new Error();
      const {elements}=region.parse(JSON.parse(await file.text()));
      const ways=wayData.parse(elements.filter(item=>item.type==='way'&&item.geometry&&item.tags));
      if(!ways.length||ways.reduce((sum,way)=>sum+way.nodes.length,0)>100_000)throw new Error();
      setNetwork({match:roadNetwork(ways),name:file.name});
    }catch{setError('Kies een OSM JSON-bestand met wegsegmenten en geometrie van maximaal 12 MB.');}
    finally{setRegionsBusy(false);}
  }

  async function download(group?:PhotoGroup){
    setError('');setZipBusy(true);
    try{save(await zipPhotos(group?[group]:groups),group?`${group.date}-${group.name}.zip`:'travel360-fotos.zip');}
    catch{setError('Het maken van de ZIP is mislukt. Probeer het met minder foto’s per keer.');}
    finally{setZipBusy(false);}
  }

  return <section className="surface photo-tools" aria-labelledby="photo-tools-heading">
    <h2 id="photo-tools-heading">Foto’s ordenen en route maken</h2>
    <p>Lees opnamegegevens op dit apparaat. De ZIP krijgt mappen per dag en per plek, met plekken binnen ongeveer 500 meter.</p>
    <label className="button outline upload-label">Foto’s kiezen<input type="file" multiple disabled={zipBusy} accept="image/*,.heic,.heif,.avif,.tiff,.tif" onChange={event=>{const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';if(files.length)void loadPhotos(files);}}/></label>
    {progress&&<p role="status">{progress}</p>}
    {error&&<p role="alert">{error}</p>}
    {!!photos.length&&<>
      <div className="inline photo-tools-controls">
        <label>Correctie cameraklok (uren)<input type="number" min={-168} max={168} step={0.25} value={clockInput} onChange={event=>setClockInput(event.currentTarget.value)}/></label>
        <button className="button outline" disabled={zipBusy} onClick={()=>void download()}>{zipBusy?'ZIP maken…':'ZIP downloaden'}</button>
      </div>
      <p>{photos.length} foto’s · {groups.length} {groups.length===1?'map':'mappen'} · {photos.filter(photo=>photo.point).length} met gps. Bij ontbrekende opnametijd gebruikt Travel360 waar mogelijk gps-tijd, de bestandsnaam of de wijzigingsdatum.</p>
      <details><summary>ZIP per dag en plek</summary><ul>{groups.map(group=><li key={group.date+'/'+group.name}>{group.date} / {group.name} · {group.photos.length} foto’s{group.photos.some(photo=>photo.estimated)?' · tijd deels geschat of gecorrigeerd':''} <button type="button" className="button flat small" disabled={zipBusy} aria-label={`ZIP downloaden voor ${group.date}, ${group.name}`} onClick={()=>void download(group)}>ZIP</button></li>)}</ul></details>
      {!!routes.length&&<>
        <h3>Geschatte fotoroute</h3>
        <div className="inline photo-tools-controls">
          <label>Routedag<select value={selectedDay} onChange={event=>setDate(event.target.value)}>{days.map(value=><option key={value} value={value}>{value==='onbekende-dag'?'Onbekende dag':value}</option>)}</select></label>
          <label>Vervoer<select value={mode} onChange={event=>setMode(event.target.value as Route['mode'])}>{modes.map(value=><option key={value} value={value}>{nl.modes[value]}</option>)}</select></label>
          <button className="button outline" disabled={routes[0].id==='foto-punt'} onClick={()=>save(writeGPX('Geschatte fotoroute',routes),`fotoroute-${selectedDay}.gpx`)}>Fotoroute als GPX downloaden</button>
        </div>
        <p>{routes[0].id==='foto-punt'?'Eén fotolocatie op deze dag.':routes[0].networkMatch?'Verbonden met beschikbare wegen of paden.':'De lijn verbindt de fotolocaties. Er is hier geen passende wegverbinding gevonden.'}</p>
        <details><summary>Wegen en kaarttegels</summary>
          <p>Ingebouwde wegenkaart: Texel. Voor een andere regio kun je OSM JSON met wegsegmenten en geometrie kiezen. Routeberekening blijft lokaal.</p>
          <label className="button outline upload-label">Regionaal wegennet kiezen<input type="file" accept=".json,application/json" disabled={regionsBusy} onChange={event=>{const file=event.currentTarget.files?.[0];event.currentTarget.value='';if(file)void loadRegion(file);}}/></label>
          {network&&<p>Actief wegennet: {network.name}</p>}
          {(styleURL||import.meta.env.DEV)&&<label className="check"><input type="checkbox" checked={baseMap} onChange={event=>setBaseMap(event.target.checked)}/> Online kaarttegels laden (de kaartprovider ontvangt het bekeken gebied)</label>}
        </details>
        <div className="timeline-map"><Suspense fallback={<p>Routekaart laden…</p>}><RouteView routes={routes} stops={stops} styleURL={baseMap?styleURL:undefined} online={baseMap}/></Suspense></div>
      </>}
    </>}
  </section>;
}
