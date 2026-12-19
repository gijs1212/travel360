import {keyFor,HttpError} from './appwrite.ts';
import type {Day,Route} from '../packages/domain.ts';

type Point=Route['points'][number];
const cache=new Map<string,Point>();
let geocoding=Promise.resolve();
let lastRequest=0;
async function locate(place:string):Promise<Point>{
  const known=cache.get(place.toLowerCase());if(known)return known;
  const job=geocoding.then(async()=>{
    const known=cache.get(place.toLowerCase());if(known)return known;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,1100-(Date.now()-lastRequest))));lastRequest=Date.now();
    const url=new URL('https://nominatim.openstreetmap.org/search');url.searchParams.set('q',place);url.searchParams.set('format','jsonv2');url.searchParams.set('limit','1');
    const response=await fetch(url,{headers:{'User-Agent':'Travel360 (https://travel360.gijsoverweel.nl)'},signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw new HttpError(503,'Locaties opzoeken is tijdelijk niet beschikbaar.');
    const results=await response.json() as {lon:string;lat:string}[];
    if(!results.length)throw new HttpError(400,'Locatie niet gevonden: '+place);
    const point:Point=[Number(results[0].lon),Number(results[0].lat)];
    if(cache.size>=1000)cache.clear();cache.set(place.toLowerCase(),point);return point;
  });
  geocoding=job.then(()=>{},()=>{});return job;
}
export async function estimateDayRoute(day:Day):Promise<Route[]>{
  const manual=day.manualRoute;if(!manual)return [];
  const places=manual.places.map(place=>place.trim()).filter(Boolean);
  if(places.length<2)return [];
  const points=await Promise.all(places.map(locate));
  const route:Route={id:keyFor('manual-route',day.id),source:'estimated',mode:manual.mode,points};
  const profile=manual.mode==='car'?'car':manual.mode==='bike'?'bike':manual.mode==='walk'?'foot':undefined;
  if(!profile)return [route];
  const coordinates=points.map(point=>point.join(',')).join(';');
  try{
    const response=await fetch('https://routing.openstreetmap.de/routed-'+profile+'/route/v1/driving/'+coordinates+'?overview=simplified&geometries=geojson',{signal:AbortSignal.timeout(10000),headers:{'User-Agent':'Travel360 (https://travel360.gijsoverweel.nl)'}});
    if(response.ok){const data=await response.json() as {routes?:{geometry:{coordinates:Point[]}}[]};const line=data.routes?.[0]?.geometry.coordinates;if(line&&line.length>=2&&line.length<=20000)return [{...route,points:line,networkMatch:'full'}];}
  }catch{/* Preserve the ordered waypoints if no road route is available. */}
  return [route];
}
