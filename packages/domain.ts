import {mediaMimes} from './media.ts';
import {localTripDate} from './publication.ts';
import {z} from 'zod';
import {tripSlug} from './links.ts';

export const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,35}$/);
export const title = z.string().trim().min(1).max(160);
export const tags=z.array(z.string().trim().min(1).max(30)).max(12).optional();
const description = z.string().max(12000);
export const privacy = z.enum(['private', 'friends', 'public']);
export const role = z.enum(['owner','host','companion']);
export const memberPermissions=z.object({
  contribute:z.boolean().optional(),editOthers:z.boolean().optional(),publish:z.boolean().optional(),
  invite:z.boolean().optional(),export:z.boolean().optional(),route:z.boolean().optional(),
});
export const mediaType = z.enum(['photo','video','photo360','video360']);
export const coverPosition=z.enum(['left top','center top','right top','left center','center center','right center','left bottom','center bottom','right bottom']);
export const date = z.iso.date();
const timeZone = z.string().min(1).max(80).refine(value => {
  try { Intl.DateTimeFormat('nl', {timeZone:value}); return true; } catch { return false; }
});
export const point = z.tuple([z.number().gte(-180).lte(180),z.number().gte(-90).lte(90)]);
export const route = z.object({
  id, mode:z.enum(['walk','bike','car','train','plane','boat','other']),
  source:z.enum(['recorded','estimated']), points:z.array(point).min(2).max(20000), excursion:z.boolean().optional(),
  networkMatch:z.enum(['full','partial']).optional(),
});
export const asset = z.object({
  id,sourceId:id.optional(), type:mediaType, caption:z.string().max(800), mime:z.enum(mediaMimes),
  alt:z.string().trim().max(250).optional(),tags,
  photoLocation:point.optional(),
  coverPosition:coverPosition.optional(),
  posterId:id.optional(),
  captionsVtt:z.string().max(16000).regex(/^WEBVTT(?:[ \t][^\r\n]*)?\r?\n/u).optional(),
  durationSeconds:z.number().positive().max(10800).optional(),
  view:z.object({yaw:z.number().min(-180).max(180)}).optional(),
  clip:z.object({start:z.number().min(0).max(10800),end:z.number().positive().max(10800).optional(),rotation:z.union([z.literal(0),z.literal(90),z.literal(180),z.literal(270)]).optional()}).refine(value=>value.end===undefined||value.end>value.start).optional(),
  status:z.enum(['processing','ready','failed']).default('ready'),
});
export const activity = z.object({id,title,description,authorId:id,
  published:z.boolean().optional(),dayMedia:z.boolean().optional(),coverId:id.optional(),
  location:z.object({name:z.string().max(160),coordinates:point.optional()}).optional(),
  time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),media:z.array(asset).max(100)});
const gpsMode=z.enum(['none','photos','android','manual']);
export const day = z.object({
  gpsMode:gpsMode.optional(),
  id,date,title,description,location:z.string().max(160).optional(),published:z.boolean(),revision:z.number().int().positive(),
  manualRoute:z.object({places:z.array(z.string().max(160)).max(12),coordinates:z.array(point).max(12).optional(),mode:route.shape.mode}).optional(),scheduledAt:z.iso.datetime().optional(),coverId:id.optional(),routes:z.array(route).max(90),activities:z.array(activity).max(100)
});
export const trip = z.object({
  id,ownerId:id,title,description,location:z.string().max(160),timeZone,
  tags,
  highlights:z.array(id).max(100).optional(),
  linkSlug:tripSlug.optional(),creatorName:title.optional(),
  status:z.enum(['planned','active','complete']),privacy,published:z.boolean(),
  startDate:date.optional(),endDate:date.optional(),gpsMode:gpsMode.optional(),gpsDelayMinutes:z.number().int().min(0).max(1440).optional(),
  revision:z.number().int().positive(),updatedAt:z.iso.datetime(),
  scheduledAt:z.iso.datetime().optional(),members:z.array(z.object({uid:id,name:title,role,avatarId:id.optional(),permissions:memberPermissions.optional()})).max(100),coverId:id.optional(),
  coverAsset:asset.optional(),days:z.array(day).max(365),
}).superRefine((trip,ctx)=>{
  if(trip.gpsMode&&trip.status!=='complete'&&!trip.startDate)
    ctx.addIssue({code:'custom',path:['startDate'],message:'Kies een startdatum.'});
  if(trip.startDate&&trip.endDate&&trip.endDate<trip.startDate)
    ctx.addIssue({code:'custom',path:['endDate'],message:'De einddatum valt vóór de startdatum.'});
  if(trip.days.some(day=>(day.routes.length||day.manualRoute?.places.length)&&['none','photos'].includes(dayGPSMode(trip,day))))
    ctx.addIssue({code:'custom',path:['days'],message:'Deze reis gebruikt geen GPS-route.'});
  if(trip.days.some(day=>day.activities.some(activity=>activity.media.some(asset=>asset.photoLocation&&
    (dayGPSMode(trip,day)!=='photos'||!asset.type.startsWith('photo'))))))
    ctx.addIssue({code:'custom',path:['days'],message:'Fotolocaties horen bij foto’s in een reis met GPS uit foto’s.'});
  const ids = new Set<string>();
  const check = (key:string)=>{if(ids.has(key)) ctx.addIssue({code:'custom',message:'Dubbel reisitem-ID'}); ids.add(key);};
  if(trip.coverAsset)check(trip.coverAsset.id);
  for(const day of trip.days){check(day.id); for(const route of day.routes) check(route.id);
    for(const activity of day.activities){check(activity.id); for(const media of activity.media) check(media.id);}
  }
  if(trip.members.filter(member=>member.role==='owner' && member.uid===trip.ownerId).length!==1
    || new Set(trip.members.map(member=>member.uid)).size!==trip.members.length
    || trip.members.some(member=>member.role==='owner' && member.uid!==trip.ownerId))
    ctx.addIssue({code:'custom',message:'Ongeldig reislidmaatschap'});
});
export type Trip = z.infer<typeof trip>;
export function photoPlaces(day:Day){
  const places=new Map<string,{id:string;title:string;point:z.infer<typeof point>}>();
  for(const activity of day.activities)for(const asset of activity.media){
    if(asset.photoLocation&&asset.status==='ready'){
      const location=asset.photoLocation.join(',');
      if(!places.has(location))places.set(location,{id:asset.id,title:asset.caption||activity.title,point:asset.photoLocation});
    }
  }
  return [...places.values()];
}
export type Day = z.infer<typeof day>;
export type Route = z.infer<typeof route>;
export type Asset = z.infer<typeof asset>;
export type Activity = z.infer<typeof activity>;
export type TripRole = z.infer<typeof role>;

export function dayGPSMode(trip:Pick<Trip,'gpsMode'>,day:Pick<Day,'gpsMode'>):NonNullable<Trip['gpsMode']>{
  return day.gpsMode??trip.gpsMode??'android';
}

export function changeGPSMode(trip:Trip,mode:Trip['gpsMode']):Trip{
  if(trip.gpsMode===mode)return trip;
  return {...trip,gpsMode:mode,days:trip.days.map(day=>{
    const previous=dayGPSMode(trip,day);
    return {...day,gpsMode:previous==='none'&&mode&&mode!=='photos'?mode:previous};
  })};
}


export function recordsGPSOnDate(trip:Trip,date:string){
  if(trip.gpsMode==='android')return true;
  const days=trip.days.filter(day=>day.date===date);
  return days.length?days.some(day=>dayGPSMode(trip,day)==='android'):dayGPSMode(trip,{})==='android';
}

export function tripRole(trip: Trip, uid?:string) {
  return trip.members.find(member=>member.uid===uid)?.role;
}
export function canManage(trip:Trip,uid?:string){
  const member = tripRole(trip,uid);
  return member==='owner' || member==='host';
}
export function permitted(trip:Trip,uid:string|undefined,permission:keyof z.infer<typeof memberPermissions>){
  if(canManage(trip,uid))return true;
  const member=trip.members.find(member=>member.uid===uid);
  return !!member&&(member.permissions?.[permission]??permission==='contribute');
}
export function canRead(trip:Trip, uid?:string, mutual = false, blocked = false) {
  if(tripRole(trip,uid)) return true;
  return trip.published && (trip.privacy==='public' || (trip.privacy==='friends' && !!uid && mutual && !blocked));
}
export function forViewer(trip:Trip, uid?:string):Trip {
  if(tripRole(trip,uid)) return trip;
  const today=trip.status==='planned'?localTripDate(trip.timeZone):undefined;
  const days = trip.days.filter(day=>trip.published&&day.published&&(!today||day.date<=today)).map(day=>({...day,activities:day.activities.filter(activity=>activity.published!==false).map(activity=>
    ({...activity,media:activity.media.filter(media=>media.status==='ready')}))}));
  const assets = new Set(days.flatMap(day=>day.activities.flatMap(activity=>activity.media.map(media=>media.id))));
  return {...trip,coverAsset:trip.published&&trip.coverAsset?.status==='ready'?trip.coverAsset:undefined,members:trip.members.filter(member=>member.role!=='companion'),days:days.map(day=>({
    ...day,coverId:day.activities.some(activity=>activity.media.some(media=>media.id===day.coverId))?day.coverId:undefined,
  })),coverId:trip.coverId && assets.has(trip.coverId)?trip.coverId:undefined,highlights:trip.highlights?.filter(id=>assets.has(id))};
}
export function tripAssets(trip:Trip):Asset[]{
  return [...(trip.coverAsset?[trip.coverAsset]:[]),...trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media))];
}
export function getAsset(trip:Trip,assetId:string) {
  return tripAssets(trip).find(asset=>asset.id===assetId);
}
export function companionEdits(before:Trip,input:Trip,uid:string):Trip {
  const publish=permitted(before,uid,'publish'),editOthers=permitted(before,uid,'editOthers');
  const contribute=permitted(before,uid,'contribute');
  const known=new Set(before.days.flatMap(day=>day.activities.map(activity=>activity.id)));
  const authors=new Map(before.days.flatMap(day=>day.activities.map(activity=>[activity.id,activity.authorId])));
  const publication=new Map(before.days.flatMap(day=>day.activities.map(activity=>[activity.id,activity.published])));
  const drafts=new Map(input.days.map(day=>[day.id,day]));
  const days=before.days.map(day=>{
    const proposed=drafts.get(day.id);
    if(!proposed)return day;
    const candidates=new Map(proposed.activities.map(activity=>[activity.id,activity]));
    const activities=day.activities.flatMap(activity=>{
      if(!(activity.authorId===uid?contribute:editOthers))return [activity];
      const updated=candidates.get(activity.id);
      return updated?[publish?{...updated,authorId:activity.authorId}:{...updated,authorId:activity.authorId,published:activity.published}]:[];
    });
    const additions=proposed.activities.filter(activity=>(contribute&&!known.has(activity.id))||
      (known.has(activity.id)&&!day.activities.some(item=>item.id===activity.id)&&
        ((contribute&&authors.get(activity.id)===uid)||(editOthers&&authors.get(activity.id)!==uid))))
      .map(activity=>({...activity,authorId:authors.get(activity.id)??uid,published:publish?activity.published:known.has(activity.id)?publication.get(activity.id):false}));
    return {...day,activities:[...activities,...additions],
      ...(publish?{published:proposed.published,scheduledAt:proposed.scheduledAt}:{}),
      ...(permitted(before,uid,'route')?{routes:proposed.routes,manualRoute:proposed.manualRoute}:{})};
  });
  return clearRemovedCovers(before,{...before,days,...(publish?{published:input.published,scheduledAt:input.scheduledAt}:{})});
}


// Metadata generated by the server, media worker and profile lookup is not a user edit.
export function tripContent(value:Trip){
  const {linkSlug,creatorName,...parsed}=trip.parse(value);
  const assetContent=(asset:Asset)=>{const {status,mime,durationSeconds,...content}=asset;return content;};
  return JSON.stringify({...parsed,revision:0,updatedAt:'',members:parsed.members.map(({avatarId,...member})=>member),
    coverAsset:parsed.coverAsset?assetContent(parsed.coverAsset):undefined,
    days:parsed.days.map(day=>({...day,revision:0,activities:day.activities.map(activity=>({...activity,media:activity.media.map(assetContent)}))}))});
}

export function companionChangesAllowed(before:Trip,input:Trip,uid:string){
  const known=new Set(before.days.flatMap(day=>day.activities.map(activity=>activity.id)));
  const normalized={...input,days:input.days.map(day=>({...day,activities:day.activities.map(activity=>
    !known.has(activity.id)&&!permitted(before,uid,'publish')&&activity.published===undefined?{...activity,published:false}:activity)}))};
  const proposed=companionEdits(before,normalized,uid);
  return tripContent(proposed)===tripContent(clearRemovedCovers(before,normalized));
}

function clearRemovedCovers(before:Trip,value:Trip):Trip{
  const remaining=new Set(tripAssets(value).map(asset=>asset.id));
  const removed=new Set(tripAssets(before).filter(asset=>!remaining.has(asset.id)).map(asset=>asset.id));
  const highlights=value.highlights?.filter(id=>!removed.has(id));
  return {...value,coverId:value.coverId&&removed.has(value.coverId)?undefined:value.coverId,
    highlights:highlights?.length?highlights:undefined,
    days:value.days.map(day=>{
      const old=before.days.find(item=>item.id===day.id);
      const lost=day.coverId===old?.coverId&&day.coverId&&old?.activities.some(activity=>activity.media.some(asset=>asset.id===day.coverId))&&!day.activities.some(activity=>activity.media.some(asset=>asset.id===day.coverId));
      return {...day,coverId:lost?undefined:day.coverId};
    })};
}
