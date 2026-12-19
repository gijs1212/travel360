import {keyFor,HttpError} from './appwrite.ts';
import type {Day,Route} from '../packages/domain.ts';

type Point=Route['points'][number];
type Place={name:string;coordinates:Point};
const cache=new Map<string,Place[]>();
let geocoding=Promise.resolve();
let lastRequest=0;
export async function searchPlaces(place:string):Promise<Place[]>{
  const query=place.trim().toLowerCase();
  const known=cache.get(query);if(known)return known;
  const job=geocoding.then(async()=>{
    const known=cache.get(query);if(known)return known;
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,1100-(Date.now()-lastRequest))));lastRequest=Date.now();
    const url=new URL(process.env.TRAVEL360_GEOCODER_URL||'https://nominatim.openstreetmap.org/search');url.searchParams.set('q',place);url.searchParams.set('format','jsonv2');url.searchParams.set('limit','6');url.searchParams.set('accept-language','nl');
    let response:Response;
    try{response=await fetch(url,{headers:{'User-Agent':'Travel360 (https://travel360.gijsoverweel.nl)'},signal:AbortSignal.timeout(8000)});}catch{throw new HttpError(503,'Locaties opzoeken is tijdelijk niet beschikbaar.');}
    if(!response.ok)throw new HttpError(503,'Locaties opzoeken is tijdelijk niet beschikbaar.');
    const results=await response.json() as {display_name:string;lon:string;lat:string}[];
    const places=results.map(result=>({name:result.display_name.slice(0,160),coordinates:[Number(result.lon),Number(result.lat)] as Point}));
    if(cache.size>=1000)cache.clear();cache.set(query,places);return places;
  });
  geocoding=job.then(()=>{},()=>{});return job;
}
async function locate(place:string):Promise<Point>{
  const results=await searchPlaces(place);if(!results.length)throw new HttpError(400,'Locatie niet gevonden: '+place);
  return results[0].coordinates;
}
export async function estimateDayRoute(day:Day):Promise<Route[]>{
  const manual=day.manualRoute;if(!manual)return [];
  const places=manual.places.map(place=>place.trim()).filter(Boolean);
  if(places.length<2)return [];
  const points=manual.coordinates?.length===places.length?manual.coordinates:await Promise.all(places.map(locate));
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
