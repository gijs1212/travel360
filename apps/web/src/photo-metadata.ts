import {parse} from 'exifr';
import {BlobReader,BlobWriter,ZipWriter} from '@zip.js/zip.js';
import {distance,type Coordinate} from '../../../packages/route.ts';

const minute=60_000;
const day=1440*minute;
type Tags=Record<string,unknown>;
export type Photo={file:File;camera:string;wall?:number;utc?:number;offset?:number;point?:Coordinate;filenameTime?:number};
type DatedPhoto=Photo&{date:string;order:number;estimated:boolean};
export type PhotoGroup={date:string;name:string;point?:Coordinate;photos:DatedPhoto[]};

function parseTime(value:unknown){
  if(typeof value!=='string')return;
  const parts=value.match(/^(\d{4})[:-]?(\d{2})[:-]?(\d{2})(?:[T _-]?(\d{2}):?(\d{2}):?(\d{2}))?(?!\d)/u);
  if(!parts)return;
  const [,y,m,d,h='12',min='00',s='00']=parts;
  const iso=`${y}-${m}-${d}T${h}:${min}:${s}`;
  const time=Date.parse(iso+'Z');
  if(Number.isFinite(time)&&new Date(time).toISOString().startsWith(iso))return time;
}

function gpsTime(tags:Tags){
  const date=parseTime(tags.GPSDateStamp);
  const time=Array.isArray(tags.GPSTimeStamp)?tags.GPSTimeStamp:
    typeof tags.GPSTimeStamp==='string'?tags.GPSTimeStamp.split(':').map(Number):[];
  if(date===undefined||time.length!==3||!time.every((part,index)=>typeof part==='number'&&Number.isFinite(part)&&part>=0&&part<(index?60:24)))return;
  return Math.floor(date/day)*day+(time[0]*3600+time[1]*60+time[2])*1000;
}

export function photoFromTags(file:File,tags:Tags):Photo{
  const {latitude,longitude}=tags;
  const point:Coordinate|undefined=typeof latitude==='number'&&typeof longitude==='number'&&Math.abs(latitude)<=90&&Math.abs(longitude)<=180?[longitude,latitude]:undefined;
  const offsetText=typeof tags.OffsetTimeOriginal==='string'?tags.OffsetTimeOriginal.match(/^([+-])(\d{2}):(\d{2})$/u):null;
  const offset=offsetText?(offsetText[1]==='-'?-1:1)*(Number(offsetText[2])*60+Number(offsetText[3])):undefined;
  return {file,point,offset:offset!==undefined&&Math.abs(offset)<=840&&Number(offsetText?.[3])<60?offset:undefined,
    camera:[tags.Make,tags.Model,tags.BodySerialNumber].filter(Boolean).join(' '),
    wall:parseTime(tags.DateTimeOriginal)??parseTime(tags.CreateDate),utc:gpsTime(tags),
    filenameTime:parseTime(file.name.replace(/^.*?(?=(?:19|20)\d{2}[-:]?[01]\d[-:]?[0-3]\d)/u,''))};
}

export async function readPhoto(file:File):Promise<Photo>{
  const tags=await parse(file,{reviveValues:false,pick:['Make','Model','BodySerialNumber','DateTimeOriginal','CreateDate','OffsetTimeOriginal','GPSDateStamp','GPSTimeStamp','GPSLatitude','GPSLatitudeRef','GPSLongitude','GPSLongitudeRef']}).catch(()=>undefined);
  return photoFromTags(file,tags??{});
}

export function groupPhotos(photos:Photo[],correctionHours:number):PhotoGroup[]{
  const deltas=new Map<string,number[]>();
  for(const photo of photos){
    if(!photo.camera||photo.wall===undefined||photo.utc===undefined)continue;
    if(photo.offset===undefined&&Math.abs(photo.wall-photo.utc)<=14*60*minute)continue;
    const timezone=photo.offset??(-new Date(photo.utc).getTimezoneOffset());
    const delta=photo.utc+timezone*minute-photo.wall;
    if(!deltas.has(photo.camera))deltas.set(photo.camera,[]);
    deltas.get(photo.camera)!.push(delta);
  }
  const offsets=new Map([...deltas].flatMap(([camera,values])=>{
    values.sort((a,b)=>a-b);
    const median=values[Math.floor(values.length/2)];
    return values.filter(value=>Math.abs(value-median)<=15*minute).length>Math.max(1,values.length/2)?[[camera,median] as const]:[];
  }));
  const sorted=photos.map(photo=>{
    const time=photo.utc??photo.wall??photo.filenameTime??(photo.file.lastModified||undefined);
    const timezone=photo.offset??(time===undefined?0:-new Date(time).getTimezoneOffset());
    const localGPS=photo.utc===undefined?undefined:photo.utc+timezone*minute;
    const delta=offsets.get(photo.camera)??0;
    const correction=correctionHours?correctionHours*60*minute:delta;
    const localCamera=photo.wall===undefined?undefined:photo.wall+correction;
    const useGPS=localGPS!==undefined&&(localCamera===undefined||Math.abs(localGPS-localCamera)>(photo.offset===undefined&&!offsets.has(photo.camera)?14*60*minute:20*minute));
    const localFile=photo.file.lastModified?photo.file.lastModified+timezone*minute:undefined;
    const local=(useGPS?localGPS:localCamera)??photo.filenameTime??localFile;
    return {...photo,date:local===undefined?'onbekende-dag':new Date(local).toISOString().slice(0,10),
      order:photo.utc??(local===undefined?Infinity:local-timezone*minute),estimated:useGPS||correction!==0||photo.wall===undefined};
  }).sort((a,b)=>a.date.localeCompare(b.date)||a.order-b.order||a.file.name.localeCompare(b.file.name,undefined,{numeric:true}));
  const byDay=new Map<string,PhotoGroup[]>();
  for(const photo of sorted){
    const groups=byDay.get(photo.date)??[];
    byDay.set(photo.date,groups);
    // ponytail: fixed 500 m around the first photo; use reverse geocoding if place names become a requirement.
    const group=photo.point?groups.find(item=>item.point&&distance(item.point,photo.point!)<=500):groups.find(item=>!item.point);
    if(group)group.photos.push(photo);
    else groups.push({date:photo.date,point:photo.point,name:photo.point?'plek-'+(groups.filter(item=>item.point).length+1):'zonder-gps',photos:[photo]});
  }
  return [...byDay.values()].flat();
}

export async function zipPhotos(groups:PhotoGroup[]){
  const zip=new ZipWriter(new BlobWriter('application/zip'),{zip64:true});
  try{
    for(const group of groups){
      for(const [index,{file}] of group.photos.entries()){
        const name=file.name.replace(/[<>:"/\\|?*\p{Cc}]/gu,'_').replace(/[ .]+$/u,'').slice(-160)||'foto';
        await zip.add(`${group.date}/${group.name}/${String(index+1).padStart(4,'0')}-${name}`,new BlobReader(file),{level:0});
      }
    }
    return await zip.close();
  }catch(error){
    await zip.close().catch(()=>{});
    throw error;
  }
}
