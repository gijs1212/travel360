import type {Activity,Day} from './domain.ts';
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
