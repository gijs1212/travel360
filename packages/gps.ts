import {z} from 'zod';
import {id,point,route,type Route} from './domain.ts';
import {bearing,distance,interpolate,type Coordinate} from './route.ts';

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
export type GPSPoint={coordinates:Coordinate;time:string;accuracy?:number;speed?:number;altitude?:number;provider?:'gps'|'network'|'passive'|'fused'};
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

// Estimate transport from a short window of accurate GPS speeds. Water versus road is ambiguous at similar speeds.
export function detectTransport(points:GPSPoint[]):Route['mode']{
  const speeds=points.flatMap((point,index)=>{
    const previous=points[index-1];
    if((point.accuracy??0)>80)return [];
    if(point.speed!==undefined&&Number.isFinite(point.speed)&&point.speed>=0)return [point.speed];
    if(!previous)return [];
    const seconds=(Date.parse(point.time)-Date.parse(previous.time))/1000;
    return seconds>0&&seconds<300?[distance(previous.coordinates,point.coordinates)/seconds]:[];
  }).sort((a,b)=>a-b);
  if(!speeds.length)return 'other';
  const median=speeds[Math.floor(speeds.length/2)];
  const altitudes=points.flatMap(point=>point.altitude===undefined?[]:[point.altitude]);
  if(median>=70&&altitudes.some(altitude=>altitude>=1200))return 'plane';
  if(median>=55)return 'train';
  if(median>=9)return 'car';
  if(median>=2.4)return 'bike';
  return median>=.25?'walk':'other';
}

function smoothSection(points:GPSPoint[],zones:GPSSettings['zones']):Coordinate[]{
  return points.map((point,index)=>{
    const previous=points[index-1],next=points[index+1];
    if(!previous||!next)return point.coordinates;
    const before=(Date.parse(point.time)-Date.parse(previous.time))/1000;
    const after=(Date.parse(next.time)-Date.parse(point.time))/1000;
    if(before<=0||after<=0||before>90||after>90||
      privateLeg(previous.coordinates,next.coordinates,zones,Math.max(previous.accuracy??0,next.accuracy??0)))return point.coordinates;
    const error=point.accuracy??8;
    const turn=Math.abs((bearing(point.coordinates,next.coordinates)-bearing(previous.coordinates,point.coordinates)+540)%360-180);
    if(turn>90)return point.coordinates;
    const expected=interpolate(previous.coordinates,next.coordinates,before/(before+after));
    return distance(point.coordinates,expected)<=Math.min(80,Math.max(40,error*3))?interpolate(point.coordinates,expected,.4):point.coordinates;
  });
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
      if(section.length>=2){
        const excursion=track.uid!==primary.uid;
        let first=0,mode=track.mode==='other'?detectTransport(section.slice(0,5)):track.mode;
        for(let index=5;track.mode==='other'&&index<section.length;index+=5){
          const next=detectTransport(section.slice(index-1,index+5));
          if(next===mode||next==='other')continue;
          segments.push({mode,points:smoothSection(section.slice(first,index),zones),excursion,time:section[first].time});
          first=index-1;mode=next;
        }
        if(section.length-first>=2)segments.push({mode,points:smoothSection(section.slice(first),zones),excursion,time:section[first].time});
      }
      section=[];
    }
    for(const point of track.points){
      if((point.accuracy??0)>80){finish();continue;}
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
        const seconds=(time-Date.parse(previous.time))/1000;
        const speedLimit=track.mode==='plane'||(point.altitude??0)>=1200||(previous.altitude??0)>=1200?350:100;
        if(crossesZone||seconds>300||seconds<=0||leg/seconds>speedLimit||point.speed!==undefined&&point.speed<2&&leg/seconds>15||section.length>=20000)finish();
        else if(leg<.1)continue;
      }
      section.push(point);
    }
    finish();
  }
  return segments.sort((a,b)=>a.time.localeCompare(b.time)).slice(0,90);
}

// Fill long gaps only between reliable fixes. Coarse fixes remain visibly estimated;
// they must never be presented as a measured road or replace the original points.
export function estimatedSegments(tracks:GPSTrack[],zones:GPSSettings['zones']){
  const result:{mode:Route['mode'];points:Coordinate[];excursion:boolean;time:string}[]=[];
  for(const track of tracks){
    const points=track.points.filter(point=>(point.accuracy??Infinity)<=200);
    const maxSpeed=track.mode==='plane'||points.some(point=>(point.altitude??0)>=1200)?350:65;
    const anchors=points.map((point,index)=>(point.accuracy??Infinity)<=80?index:-1).filter(index=>index>=0);
    for(let index=1;index<anchors.length;index++){
      const start=points[anchors[index-1]],end=points[anchors[index]];
      const elapsed=(Date.parse(end.time)-Date.parse(start.time))/1000;
      if(elapsed<=300||elapsed>3*3600||distance(start.coordinates,end.coordinates)<500&&elapsed<900)continue;
      const section=[start];
      for(const point of points.slice(anchors[index-1]+1,anchors[index])){
        if((point.accuracy??0)<=80)continue;
        const previous=section.at(-1)!;
        const seconds=(Date.parse(point.time)-Date.parse(previous.time))/1000;
        const leg=distance(previous.coordinates,point.coordinates);
        if(seconds<=0||leg<Math.max(100,point.accuracy??100)||leg/seconds>maxSpeed)continue;
        if(privateLeg(previous.coordinates,point.coordinates,zones,Math.max(previous.accuracy??0,point.accuracy??0)))continue;
        section.push(point);
      }
      const previous=section.at(-1)!;
      const seconds=(Date.parse(end.time)-Date.parse(previous.time))/1000;
      if(section.length<2||seconds<=0||distance(previous.coordinates,end.coordinates)/seconds>maxSpeed)continue;
      if(privateLeg(previous.coordinates,end.coordinates,zones,Math.max(previous.accuracy??0,end.accuracy??0)))continue;
      section.push(end);
      const travelled=section.reduce((sum,point,i)=>i?sum+distance(section[i-1].coordinates,point.coordinates):0,0);
      if(section.length<3||travelled<1000)continue;
      const average=travelled/elapsed;
      const inferred=track.mode==='other'?average>=70&&section.some(point=>(point.altitude??0)>=1200)?'plane':average>=55?'train':average>=9?'car':detectTransport(section):track.mode;
      result.push({mode:inferred,points:section.map(point=>point.coordinates),excursion:false,time:start.time});
    }
  }
  return result.sort((a,b)=>a.time.localeCompare(b.time)).slice(0,90);
}
