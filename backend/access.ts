import {canRead,forViewer,type Trip,type Asset} from '../packages/domain.ts';
import {getProfile} from './profiles.ts';
import {HttpError,keyFor,listAll,need,row} from './appwrite.ts';

export type Account={id:string;name:string;email:string;verified:boolean;admin:boolean};
export type Relationship='follow'|'block';
export type Rendition={name:string;bandwidth:number;playlist:string;segments:string[]};
export type Upload={tripId:string;mediaId:string;owner:string;mime:string;total:number;received:number;state:'receiving'|'queued'|'processing'|'ready'|'failed';originalId:string;originalSplit?:boolean;variantId?:string;variantSplit?:boolean;variantMime?:string;sourceSha?:string;variantSha?:string;variantBytes?:number;updatedAt:string;processingAttempts?:number;processingRetryAt?:number;detected360?:boolean;durationSeconds?:number;renditions?:Rendition[]};
export type Profile={uid:string;name:string;bio?:string;language?:'nl'|'en';visibility?:'private'|'friends'|'public';showStats?:boolean;avatarId?:string};

export async function link(a:string,b:string,type:Relationship){
  return !!await row('relationships',keyFor(a,b,type));
}
export async function blocked(a:string,b:string){
  if(a===b)return false;
  const values=await Promise.all([link(a,b,'block'),link(b,a,'block')]);
  return values.some(Boolean);
}
export async function canSee(trip:Trip,uid?:string){
  if(canRead(trip,uid))return true;
  if(!uid||trip.privacy!=='friends'||!trip.published)return false;
  const [following,followed,isBlocked]=await Promise.all([link(uid,trip.ownerId,'follow'),link(trip.ownerId,uid,'follow'),blocked(uid,trip.ownerId)]);
  return canRead(trip,uid,following&&followed,isBlocked);
}
export async function loadTrip(id:string){
  const result=await row<Trip>('trips',id);
  need(result&&result.state!=='deleted',404,'Deze reis is niet beschikbaar.');
  return result.value;
}
export async function readable(id:string,uid?:string){
  const trip=await loadTrip(id);
  if(!await canSee(trip,uid))throw new HttpError(404,'Deze reis is niet beschikbaar.');
  return forViewer(await decorate(trip,uid),uid);
}
export async function decorate(trip:Trip,viewer?:string):Promise<Trip>{
  const uploads=await listAll<Upload>('uploads',{scope:trip.id});
  const variants=new Map(uploads.map(item=>[item.value.mediaId,item.value]));
  const decorateAsset=(asset:Asset):Asset=>{
    const upload=variants.get(asset.id);
    if(!upload)return {...asset,status:'failed' as const};
    return {...asset,status:upload.state==='ready'?'ready' as const:upload.state==='failed'?'failed' as const:'processing' as const,
      mime:(upload.variantMime??asset.mime) as typeof asset.mime,durationSeconds:upload.durationSeconds,
      type:upload.detected360&&asset.type==='photo'?'photo360' as const:upload.detected360&&asset.type==='video'?'video360' as const:asset.type};
  };
  const displayed=trip.members.filter(member=>trip.members.some(item=>item.uid===viewer)||member.role!=='companion').slice(0,3);
  const members=await Promise.all(trip.members.map(async member=>{
    const {avatarId:_,...stored}=member;
    const person=displayed.includes(member)?await getProfile(member.uid,viewer).catch(()=>undefined):undefined;
    return {...stored,avatarId:person?.avatarId};
  }));
  return {...trip,members,coverAsset:trip.coverAsset?decorateAsset(trip.coverAsset):undefined,days:trip.days.map(day=>({...day,activities:day.activities.map(activity=>({...activity,media:activity.media.map(decorateAsset)}))}))};
}

