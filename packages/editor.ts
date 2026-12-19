import type {Activity,Day,Trip} from './domain.ts';
export function copyActivity(activity:Activity,uid:string):Activity{
  const media=activity.media.map(media=>({...media,id:crypto.randomUUID(),sourceId:media.sourceId??media.id}));
  return {...structuredClone(activity),id:crypto.randomUUID(),authorId:uid,
    title:activity.title+' (kopie)',media,coverId:media[activity.media.findIndex(asset=>asset.id===activity.coverId)]?.id};
}
export function copyDay(day:Day,uid:string):Day{
  const activities=day.activities.map(activity=>copyActivity(activity,uid));
  const originals=day.activities.flatMap(activity=>activity.media);
  const copies=activities.flatMap(activity=>activity.media);
  return {...structuredClone(day),id:crypto.randomUUID(),title:day.title+' (kopie)',revision:1,published:false,scheduledAt:undefined,
    coverId:copies[originals.findIndex(media=>media.id===day.coverId)]?.id,
    routes:day.routes.map(route=>({...structuredClone(route),id:crypto.randomUUID()})),activities};
}

export function upsertDay(trip:Trip,day:Day,highlights?:string[]):Trip{
  const previous=trip.days.find(item=>item.id===day.id);
  const oldMedia=new Set(previous?.activities.flatMap(activity=>activity.media.map(asset=>asset.id)));
  const newMedia=new Set(day.activities.flatMap(activity=>activity.media.map(asset=>asset.id)));
  const selected=(highlights??trip.highlights??[]).filter(id=>newMedia.has(id));
  const savedDay={...day,coverId:day.coverId&&newMedia.has(day.coverId)?day.coverId:undefined};
  const nextHighlights=[...(trip.highlights??[]).filter(id=>!oldMedia.has(id)&&!newMedia.has(id)),...selected];
  return {...trip,days:previous?trip.days.map(item=>item.id===day.id?savedDay:item):[...trip.days,savedDay],
    coverId:trip.coverId&&oldMedia.has(trip.coverId)&&!newMedia.has(trip.coverId)?undefined:trip.coverId,
    highlights:nextHighlights.length?nextHighlights:undefined};
}
