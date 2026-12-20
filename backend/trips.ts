import {EventEmitter} from 'node:events';
import {tripContent,trip as schema,type Trip} from '../packages/domain.ts';
import {isGPSRoute} from '../packages/gps.ts';
import {tripLinkName} from '../packages/links.ts';
import {atomic,create,HttpError,keyFor,listAll,row,update} from './appwrite.ts';
import {queuePublishedDays} from './day-notifications.ts';
export const tripEvents=new EventEmitter();
tripEvents.setMaxListeners(0);
export const asKeys=(trip:Trip)=>({scope:trip.id,actor:trip.ownerId,state:trip.published?trip.privacy:'draft'});
export type History={trip:Trip;at:string;by:string};
export const withoutGPS=(trip:Trip):Trip=>({...trip,days:trip.days.map(day=>({...day,routes:day.routes.filter(route=>!isGPSRoute(route))}))});
export const tripLinkKey=(slug:string)=>keyFor('trip-link',slug);

async function bindTripLink(trip:Trip,tx:string,creatorName:string,forceSuffix=false){
  let linkSlug=tripLinkName(trip.title,creatorName);
  let record=await row<{tripId:string}>('guards',tripLinkKey(linkSlug),tx);
  if(forceSuffix||(record&&record.value.tripId!==trip.id)){
    linkSlug=tripLinkName(trip.title,creatorName,keyFor(trip.id).slice(0,12));
    record=await row<{tripId:string}>('guards',tripLinkKey(linkSlug),tx);
  }
  if(record&&record.value.tripId!==trip.id)throw new HttpError(409,'Deze reislink is in gebruik.');
  if(!record)await create('guards',tripLinkKey(linkSlug),{tripId:trip.id},{scope:trip.id,actor:trip.ownerId,state:'trip-link'},tx);
  return {...trip,linkSlug,creatorName};
}

export async function createLinkedTrip(trip:Trip,creator:string){
  for(let attempt=0;;attempt++){
    try{return await atomic(async tx=>{
      const linked=await bindTripLink(trip,tx,creator,attempt>0);
      await create('trips',linked.id,linked,asKeys(linked),tx);
      return linked;
    });}
    catch(error){if(attempt||!(error instanceof HttpError)||error.status!==409||await row('trips',trip.id))throw error;}
  }
}

export async function mutate(previous:Trip,next:Trip,extra?:(transactionId:string)=>Promise<void>,by=next.ownerId,state?:string){
  if(!state&&!extra&&tripContent(previous)===tripContent(next)){Object.assign(next,previous);return;}
  try{
    const linked=await atomic(async tx=>{
      const creatorName=previous.creatorName??previous.members.find(member=>member.uid===previous.ownerId)?.name??'Reiziger';
      const updated=previous.linkSlug&&previous.title===next.title?
        {...next,creatorName,linkSlug:previous.linkSlug}:await bindTripLink(next,tx,creatorName);
      await create('guards',keyFor(previous.id,String(previous.revision)),{revision:previous.revision},{scope:previous.id,actor:previous.ownerId,state:'committed'},tx);
      await create<History>('audit',keyFor(previous.id,'revision',String(previous.revision)),{trip:withoutGPS(previous),at:new Date().toISOString(),by},
        {scope:previous.id,actor:by,state:'history'},tx);
      await update('trips',previous.id,updated,{...asKeys(updated),...(state?{state}:{})},tx);
      await queuePublishedDays(previous,updated,tx);
      await extra?.(tx);
      return updated;
    });
    Object.assign(next,linked);
    tripEvents.emit('change',next.id);
  }catch(error){
    if(error instanceof HttpError&&error.status===409){
      const current=await row<Trip>('trips',previous.id);
      throw Object.assign(new HttpError(409,'De reis is intussen gewijzigd. Vergelijk je wijzigingen met de laatste versie.'),{revision:current?.value.revision});
    }
    throw error;
  }
}
let running=false;
export async function publishDue(){
  if(running)return;
  running=true;
  try{
    const records=await listAll<Trip>('trips',{});
    const now=Date.now();
    for(const entry of records){
      if(entry.state==='deleted')continue;
      const trip=schema.parse(entry.value);
      const due=(value?:string)=>!!value&&Date.parse(value)<=now;
      if(!due(trip.scheduledAt)&&!trip.days.some(day=>due(day.scheduledAt)))continue;
      const next=schema.parse({...trip,published:due(trip.scheduledAt)||trip.published,scheduledAt:due(trip.scheduledAt)?undefined:trip.scheduledAt,
        days:trip.days.map(day=>due(day.scheduledAt)?{...day,published:true,scheduledAt:undefined,revision:day.revision+1}:day),
        revision:trip.revision+1,updatedAt:new Date().toISOString()});
      await mutate(trip,next,undefined,'scheduler').catch(error=>{if(!(error instanceof HttpError)||error.status!==409)throw error;});
    }
  }finally{running=false;}
}
