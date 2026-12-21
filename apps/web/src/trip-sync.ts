import {tripAssets,type Trip} from '../../../packages/domain.ts';
import {api,assetURL} from './api.ts';
import {getLocal,listLocal,removeLocal,saveLocal,stageLocalBlob,type Entry} from './library.ts';

// A server snapshot stays separate from the outbox. Pending edits retain their original revision.
export async function syncOwnTrips(uid:string,signal:AbortSignal,changed:()=>void){
  const active=()=>signal.throwIfAborted();
  const trips=await api<Trip[]>('/trips/mine');
  active();
  const owned=new Set(trips.filter(trip=>trip.ownerId===uid).map(trip=>trip.id));
  for(const entry of await listLocal()){
    active();
    if(entry.origin==='sync'&&entry.uid===uid&&!owned.has(entry.trip.id))await removeLocal(entry.key);
  }
  changed();
  const errors:unknown[]=[];
  for(const trip of trips){
    active();
    if(trip.ownerId!==uid)continue;
    const previous=await getLocal(trip.id);
    const old=previous?.origin==='sync'&&previous.uid===uid?previous:undefined;
    if(old&&old.trip.revision>trip.revision)continue;
    const entry:Entry={key:trip.id,origin:'sync',uid,trip,savedAt:new Date().toISOString(),cachedAssets:old?.cachedAssets??[],complete:false,journey:old?.journey};
    try{
      if(trip.gpsMode==='android'||old?.journey?.length){
        entry.journey=(await api<{journey:NonNullable<Entry['journey']>}>('/trips/'+trip.id+'/live-map')).journey;
      }
      active();
      // Cache playback files incrementally. Media IDs are immutable; the worker creates the ready variant once.
      const cached=new Set(entry.cachedAssets);
      const unchanged=old?.complete&&JSON.stringify(old.trip)===JSON.stringify(trip)&&JSON.stringify(old.journey)===JSON.stringify(entry.journey);
      if(unchanged)continue;
      await saveLocal(entry);changed();
      for(const asset of tripAssets(trip)){
        active();
        if(asset.status!=='ready')continue;
        if(cached.has(asset.id))continue;
        const response=await fetch(assetURL(trip.id,asset.id),{cache:'no-store',signal});
        if(!response.ok)throw new Error('Media downloaden mislukt.');
        const blob=await response.blob();
        if(!blob.size||!(/^(image|video)\//.test(blob.type)))throw new Error('Ongeldig mediabestand.');
        active();
        await stageLocalBlob(entry.key,asset.id,blob);
        cached.add(asset.id);
        entry.cachedAssets=[...cached];
        await saveLocal(entry);
      }
      entry.complete=tripAssets(trip).every(asset=>asset.status==='ready'&&cached.has(asset.id));
      await saveLocal(entry);changed();
    }catch(error){active();changed();errors.push(error);}
  }
  if(errors.length)throw errors[0];
  return trips.filter(trip=>owned.has(trip.id));
}
