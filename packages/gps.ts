import {z} from 'zod';
import {id,point,route,type Route} from './domain.ts';
import {distance,type Coordinate} from './route.ts';

export const privacyZone=z.object({center:point,radius:z.number().int().min(25).max(5000)});
export const transport=route.shape.mode;
const routeEdit=z.object({segment:id,mode:transport,cuts:z.array(z.object({at:z.number().int().min(1).max(19998),mode:transport})).max(12)});
export const gpsSettings=z.object({
  revision:z.number().int().positive(),
  primary:id.optional(),
  zones:z.array(privacyZone).max(10),
  delayMinutes:z.number().int().min(0).max(1440).optional(),
  routeEdits:z.array(routeEdit).max(90).optional(),
});
export type GPSSettings=z.infer<typeof gpsSettings>;
export type GPSRouteEdit=z.infer<typeof routeEdit>;
export type GPSRoutePart={segment:string;mode:Route['mode'];count:number;excursion:boolean};
export type GPSPoint={coordinates:Coordinate;time:string;accuracy?:number};
export type GPSTrack={id:string;uid:string;mode:Route['mode'];points:GPSPoint[]};
export const isGPSRoute=(route:Route)=>route.id.startsWith('gps-');

export function dueGPS(tracks:GPSTrack[],minutes=0,now=Date.now()){
  if(!minutes)return {tracks,nextAt:undefined};
  const delay=minutes*60000;
  let next=Infinity;
  const visible=tracks.map(track=>({...track,points:track.points.filter(point=>{
    const time=Date.parse(point.time)+delay;
    if(time<=now)return true;
    next=Math.min(next,time);
    return false;
  })})).filter(track=>track.points.length>=2);
  return {tracks:visible,nextAt:Number.isFinite(next)?new Date(next).toISOString():undefined};
}

export function privateLeg(a:Coordinate,b:Coordinate,zones:GPSSettings['zones'],accuracy=0){
  if(!zones.length)return false;
  const halfLeg=distance(a,b)/2;
  // An intersecting leg passes within half its length of the zone from one endpoint.
  return zones.some(zone=>Math.min(distance(a,zone.center),distance(b,zone.center))<=zone.radius+halfLeg+accuracy);
}

export function sharedSegments(tracks:GPSTrack[],primaryId:string|undefined,zones:GPSSettings['zones']){
  const primary=tracks.find(track=>track.id===primaryId)??tracks[0];
  if(!primary)return [];
  const times=primary.points.map(point=>Date.parse(point.time));
  const segments:{mode:Route['mode'];points:Coordinate[];excursion:boolean;time:string}[]=[];
  for(const track of [primary,...tracks.filter(track=>track!==primary)]){
    let start=0;
    let section:GPSPoint[]=[];
    function finish(){
      if(section.length>=2)segments.push({mode:track.mode,points:section.map(point=>point.coordinates),excursion:track.uid!==primary.uid,time:section[0].time});
      section=[];
    }
    for(const point of track.points){
      const time=Date.parse(point.time);
      while(start<times.length&&times[start]<time-90000)start++;
      let overlaps=false;
      if(track.uid!==primary.uid)for(let index=start;index<times.length&&times[index]<=time+90000;index++){
        if(distance(point.coordinates,primary.points[index].coordinates)<=40){overlaps=true;break;}
      }
      if(overlaps||zones.some(zone=>distance(point.coordinates,zone.center)<=zone.radius+(point.accuracy??0))){
        finish();
        continue;
      }
      const previous=section.at(-1);
      if(previous){
        const leg=distance(previous.coordinates,point.coordinates);
        const crossesZone=privateLeg(previous.coordinates,point.coordinates,zones,Math.max(previous.accuracy??0,point.accuracy??0));
        if(crossesZone||time-Date.parse(previous.time)>300000||section.length>=20000)finish();
        else if(leg<.1)continue;
      }
      section.push(point);
    }
    finish();
  }
  return segments.sort((a,b)=>a.time.localeCompare(b.time)).slice(0,90);
}
