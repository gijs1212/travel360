import {z} from 'zod';
import {id,point,route,type Day,type Trip} from '../packages/domain.ts';
import {dueGPS,estimatedSegments,isGPSRoute,privateLeg,sharedSegments,transport,type GPSRoutePart,type GPSSettings,type GPSTrack} from '../packages/gps.ts';
import {HttpError,keyFor,listAll,put,row} from './appwrite.ts';
import {mutate} from './trips.ts';

const gpsPoint=z.object({
  id,coordinates:point,time:z.iso.datetime(),zone:z.string().max(80),
  accuracy:z.number().min(0).optional(),altitude:z.number().optional(),speed:z.number().min(0).optional(),
  provider:z.enum(['gps','network','passive','fused']).optional(),
});
export const batchInput=z.object({
  batchId:id,trackId:id.optional(),mode:transport.optional(),share:z.boolean(),intervalMinutes:z.union([z.literal(5),z.literal(15)]).optional(),points:z.array(gpsPoint).min(1).max(100),
});
export type Batch=Omit<z.infer<typeof batchInput>,'batchId'>;
// The owner assigns one account to send new GPS batches. Historical tracks stay intact.
const recorderKey=(tripId:string)=>keyFor(tripId,'gps-recorder');
const uploadStatusKey=(tripId:string,uid:string)=>keyFor(tripId,uid,'gps-upload-status');
export async function gpsRecorder(trip:Trip){
  const saved=(await row<{uid:string}>('settings',recorderKey(trip.id)))?.value.uid;
  return trip.members.some(member=>member.uid===saved)?saved!:trip.ownerId;
}
export async function assignGPSRecorder(trip:Trip,uid:string){
  await put('settings',recorderKey(trip.id),{uid},{scope:trip.id,actor:trip.ownerId,state:'gps-recorder'});
}
export async function gpsUploadStatus(trip:Trip){
  const uid=await gpsRecorder(trip);
  const status=(await row<{lastUploadAt:number;nextUploadAt?:number}>('settings',uploadStatusKey(trip.id,uid)))?.value;
  return {uid,...status};
}
export async function recordGPSUpload(trip:Trip,uid:string,intervalMinutes?:number){
  const lastUploadAt=Date.now();
  await put('settings',uploadStatusKey(trip.id,uid),{lastUploadAt,nextUploadAt:intervalMinutes?lastUploadAt+intervalMinutes*60000:undefined},{scope:trip.id,actor:uid,state:'gps-upload-status'});
}
export const gpsSettingsKey=(tripId:string,dayId:string)=>keyFor(tripId,dayId,'gps-settings');
type SavedGPS=GPSSettings&{dayId?:string;nextAt?:string};
const tripDateFormat=(trip:Trip)=>new Intl.DateTimeFormat('sv-SE',{
  timeZone:trip.timeZone,year:'numeric',month:'2-digit',day:'2-digit',
});
export function batchDates(trip:Trip,points:Batch['points']){
  const format=tripDateFormat(trip);
  return new Set(points.map(point=>format.format(new Date(point.time))));
}

export const tripBatches=(tripId:string)=>listAll<Batch>('gps',{scope:tripId,state:'raw'});
export async function dayTracks(trip:Trip,day:Pick<Day,'date'>,batches?:Awaited<ReturnType<typeof tripBatches>>){
  const rows=batches??await tripBatches(trip.id);
  const format=tripDateFormat(trip);
  const memberIds=new Set(trip.members.map(member=>member.uid));
  const tracks=new Map<string,GPSTrack>();
  const seen=new Set<string>();
  for(const {actor,value} of rows){
    if(!value.share||!memberIds.has(actor))continue;
    const mode=value.mode??'other';
    const trackId=keyFor(actor,value.trackId??mode,mode);
    for(const point of value.points){
      const key=actor+'/'+point.id;
      if(seen.has(key)||format.format(new Date(point.time))!==day.date)continue;
      seen.add(key);
      if(!tracks.has(trackId))tracks.set(trackId,{id:trackId,uid:actor,mode,points:[]});
      tracks.get(trackId)!.points.push(point);
    }
  }
  return [...tracks.values()].filter(track=>track.points.length>=2).map(track=>({
    ...track,points:track.points.sort((a,b)=>Date.parse(a.time)-Date.parse(b.time)),
  })).sort((a,b)=>b.points.length-a.points.length||a.id.localeCompare(b.id));
}

export async function dayGPSSettings(tripId:string,dayId:string){
  return (await row<SavedGPS>('gps',gpsSettingsKey(tripId,dayId)))?.value;
}

export async function sharedDayRoutes(day:Day,tracks:GPSTrack[],settings:GPSSettings):Promise<Day['routes']>{
  return (await composeRoutes(day,tracks,settings)).routes;
}

async function composeRoutes(day:Day,tracks:GPSTrack[],settings:GPSSettings){
  const manual=day.routes.filter(route=>!isGPSRoute(route));
  const segments=sharedSegments(tracks,settings.primary,settings.zones).slice(0,90-manual.length);
  const edits=new Map(settings.routeEdits?.map(edit=>[edit.segment,edit]));
  const parts:GPSRoutePart[]=[];
  const generated:{time:string;value:Day['routes'][number]}[]=[];
  for(const [index,{mode,points,excursion,time}] of segments.entries()){
    const segment=keyFor(day.id,mode,time,String(excursion),JSON.stringify(points));
    parts.push({segment,mode,count:points.length,excursion});
    const edit=edits.get(segment);
    const cuts=edit?.cuts.filter(cut=>cut.at<points.length-1).sort((a,b)=>a.at-b.at)??[];
    const splits=[{at:0,mode:edit?.mode??mode},...new Map(cuts.map(cut=>[cut.at,cut])).values()];
    for(const [part,split] of splits.entries()){
      const section=points.slice(split.at,(splits[part+1]?.at??points.length-1)+1);
      const key=part?keyFor(day.id,String(index),String(part)):keyFor(day.id,String(index));
      generated.push({time,value:route.parse({id:'gps-'+key.slice(0,30),mode:split.mode,points:section,excursion,source:'recorded'})});
    }
  }
  for(const segment of estimatedSegments(tracks,settings.zones)){
    generated.push({time:segment.time,value:route.parse({id:'gps-est-'+keyFor(day.id,segment.time).slice(0,28),mode:segment.mode,points:segment.points,excursion:segment.excursion,source:'estimated'})});
  }
  generated.sort((a,b)=>a.time.localeCompare(b.time));
  return {routes:[...manual,...generated.slice(0,90-manual.length).map(item=>item.value)],parts,tooMany:manual.length+generated.length>90};
}

export async function planGPS(day:Day,tracks:GPSTrack[],settings:GPSSettings,tripDelay=0){
  const due=dueGPS(tracks,Math.max(tripDelay,settings.delayMinutes??0));
  const plan=await composeRoutes(day,due.tracks,settings);
  const saved:SavedGPS={...settings,dayId:day.id,nextAt:due.nextAt};
  return {...plan,saved};
}

export function saveGPS(trip:Trip,dayId:string,settings:SavedGPS,tx:string){
  return put('gps',gpsSettingsKey(trip.id,dayId),settings,{
    scope:trip.id,actor:trip.ownerId,state:settings.nextAt?'delayed-settings':'settings',
  },tx);
}

export async function publishDelayedGPS(){
  const pending=await listAll<SavedGPS>('gps',{state:'delayed-settings'});
  const now=Date.now();
  for(const entry of pending){
    if(!entry.value.dayId||!entry.value.nextAt||Date.parse(entry.value.nextAt)>now)continue;
    const stored=await row<Trip>('trips',entry.scope);
    if(!stored||stored.state==='deleted')continue;
    const trip=stored.value;
    const day=trip.days.find(day=>day.id===entry.value.dayId);
    if(!day)continue;
    const settings=await dayGPSSettings(trip.id,day.id);
    if(!settings?.nextAt||Date.parse(settings.nextAt)>now)continue;
    const {routes,saved}=await planGPS(day,await dayTracks(trip,day),settings,trip.gpsDelayMinutes);
    const changed=JSON.stringify(routes)!==JSON.stringify(day.routes);
    const next={...trip,days:changed?trip.days.map(item=>item.id===day.id?{...day,routes,revision:day.revision+1}:item):trip.days,
      revision:trip.revision+1,updatedAt:changed?new Date().toISOString():trip.updatedAt};
    try{await mutate(trip,next,async tx=>{await saveGPS(trip,day.id,saved,tx);});}
    catch(error){if(!(error instanceof HttpError)||error.status!==409)throw error;}
  }
}

export async function livePositions(trip:Trip,now=Date.now()){
  const batches=await tripBatches(trip.id);
  const format=tripDateFormat(trip);
  const positions:{uid:string;name:string;coordinates:[number,number];time:string}[]=[];
  for(const member of trip.members){
    const samples=batches.filter(batch=>batch.actor===member.uid).flatMap(batch=>batch.value.points.filter(point=>(point.accuracy??0)<=80).map(point=>({...point,share:batch.value.share}))).sort((a,b)=>Date.parse(b.time)-Date.parse(a.time));
    if(!samples[0]?.share)continue;
    const date=format.format(new Date(samples[0].time));
    const daySettings=await Promise.all(trip.days.filter(day=>day.date===date).map(day=>dayGPSSettings(trip.id,day.id)));
    const zones=daySettings.flatMap(settings=>settings?.zones??[]);
    const delay=Math.max(trip.gpsDelayMinutes??0,...daySettings.map(settings=>settings?.delayMinutes??0));
    if(privateLeg(samples[0].coordinates,samples[0].coordinates,zones,samples[0].accuracy??0))continue;
    const point=samples.find(sample=>sample.share&&format.format(new Date(sample.time))===date&&Date.parse(sample.time)<=now-delay*60000);
    if(!point||privateLeg(point.coordinates,point.coordinates,zones,point.accuracy??0))continue;
    positions.push({uid:member.uid,name:member.name,coordinates:point.coordinates,time:point.time});
  }
  return positions;
}

// The trip route is independent of the existence or publication of journal days.
// Share only authorised participant tracks and apply all date-specific privacy restrictions.
export async function journeyRoutes(trip:Trip,visible:Trip,allowed?:Set<string>,now=Date.now()):Promise<Day['routes']>{
  const allBatches=(await tripBatches(trip.id)).filter(batch=>batch.value.share);
  const batches=allBatches.filter(batch=>!allowed||allowed.has(batch.actor));
  const dates=new Set([...visible.days.map(day=>day.date),...batches.flatMap(batch=>[...batchDates(trip,batch.value.points)])]);
  const result:Day['routes']=[];
  for(const date of [...dates].sort()){
    const settings=await Promise.all(trip.days.filter(day=>day.date===date).map(day=>dayGPSSettings(trip.id,day.id)));
    const zones=settings.flatMap(value=>value?.zones??[]);
    const delay=Math.max(trip.gpsDelayMinutes??0,...settings.map(value=>value?.delayMinutes??0));
    const tracks=await dayTracks(trip,{date},batches);
    const due=dueGPS(tracks,delay,now);
    const segments=[...sharedSegments(due.tracks,undefined,zones).map(segment=>({...segment,source:'recorded' as const})),
      ...estimatedSegments(due.tracks,zones).map(segment=>({...segment,source:'estimated' as const}))].sort((a,b)=>a.time.localeCompare(b.time)).slice(0,90);
    const existing=visible.days.filter(day=>day.date===date).flatMap(day=>day.routes);
    if(!tracks.length){result.push(...existing.filter(value=>!isGPSRoute(value)||!allBatches.some(batch=>batchDates(trip,batch.value.points).has(date))));continue;}
    result.push(...existing.filter(value=>!isGPSRoute(value)));
    for(const [index,segment] of segments.entries())result.push(route.parse({id:'gps-'+keyFor(trip.id,date,String(index)).slice(0,30),mode:segment.mode,points:segment.points,excursion:segment.excursion,source:segment.source}));
  }
  return result;
}
