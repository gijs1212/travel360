import {profile,type UserProfile} from '../packages/profile.ts';
import {call,create,HttpError,keyFor,listAll,need,put,remove,row,tableNames,upstream} from './appwrite.ts';
import {blocked,link,type Account,type Upload} from './access.ts';
import type {Trip} from '../packages/domain.ts';
import {originalBucket,playbackBucket,serve,deleteLogical} from './media.ts';

export async function getProfile(uid:string,viewer?:string,ownName?:string){
  const record=await row<UserProfile>('profiles',uid);
  if(!record&&uid===viewer&&ownName){
    const restored=profile.parse({uid,name:ownName});
    try{await create('profiles',uid,restored,{scope:'profiles',actor:uid,state:'active'});return restored;}
    catch(error){if(!(error instanceof HttpError)||error.status!==409)throw error;return getProfile(uid,viewer);}
  }
  need(record,404,'Dit profiel bestaat niet.');
  const result=profile.parse(record.value);
  const own=uid===viewer;
  if(own)return result;
  const mutual=result.visibility==='friends'&&!!viewer&&await link(uid,viewer,'follow')&&await link(viewer,uid,'follow')&&!await blocked(uid,viewer);
  need(own||result.visibility==='public'||(result.visibility==='friends'&&mutual),404,'Dit profiel is niet beschikbaar.');
  return {uid:result.uid,name:result.name,bio:result.bio,avatarId:result.avatarId,showStats:result.showStats};
}
export async function relations(uid:string,kind:'followers'|'following'|'friends',viewer:string){
  await getProfile(uid,viewer);
  const rows=await listAll<{other:string;type:string}>('relationships',kind==='following'?{actor:uid,state:'follow'}:{scope:uid,state:'follow'});
  const results=[];
  for(const entry of rows){
    const other=kind==='following'?entry.value.other:entry.actor;
    if(await blocked(viewer,other))continue;
    if(kind==='friends'&&!await link(uid,other,'follow'))continue;
    const person=await getProfile(other,viewer).catch(async error=>{
      if(!(error instanceof HttpError)||error.status!==404)throw error;
      if(uid===viewer&&await row<UserProfile>('profiles',other))return {uid:entry.$id,name:'Afgeschermd profiel',available:false as const};
      return undefined;
    });
    if(person)results.push(person);
  }
  return results;
}
export async function saveProfile(account:Account,input:unknown,session:string){
  const current=(await row('profiles',account.id))?.value??{uid:account.id,name:account.name};
  const next=profile.parse({...current as object,...input as object,uid:account.id});
  if(next.name!==account.name)await call('/account/name','PATCH',{name:next.name},{session});
  await put('profiles',account.id,next,{scope:'profiles',actor:account.id,state:'active'});
  return next;
}
export async function avatar(uid:string,viewer?:string){
  const person=await getProfile(uid,viewer);
  need(person.avatarId,404,'Er is geen profielfoto.');
  return serve(playbackBucket,person.avatarId);
}
export async function accountExport(account:Account){
  const result:Record<string,unknown>={schemaVersion:1,exportedAt:new Date().toISOString(),account};
  for(const table of tableNames){
    if(['guards','trips','uploads','audit'].includes(table))continue;
    result[table]=(await listAll(table,{actor:account.id})).map(row=>row.value);
  }
  const trips=(await listAll<Trip>('trips',{})).filter(row=>row.value.members.some(member=>member.uid===account.id));
  result.trips=trips.map(row=>({trip:row.value,state:row.state,archive:row.value.members.some(member=>member.uid===account.id&&['host','owner'].includes(member.role))?'/api/v1/trips/'+row.$id+'/export':undefined}));
  result.media=(await listAll<Upload>('uploads',{actor:account.id})).map(row=>({...row.value,download:'/api/v1/account/media/'+row.$id}));
  return result;
}
export async function privacyRequest(uid:string,type:'export'|'delete',message:string){
  const id=crypto.randomUUID();
  await create('reports',id,{type,uid,message,createdAt:new Date().toISOString()},{scope:uid,actor:uid,state:'privacy'});
  return {id,status:'received'};
}
export async function deleteAccount(account:Account,password:string,session:string){
  // Re-authenticate before removing any data.
  const verified=await call<{secret:string}>('/account/sessions/email','POST',{email:account.email,password});
  await call('/account/sessions/current','DELETE',undefined,{session:verified.secret});
  const trips=await listAll<Trip>('trips',{});
  need(!trips.some(row=>row.value.ownerId===account.id),409,'Draag je reizen eerst over of verwijder ze definitief via de prullenbak.');
  // Disable access before cleanup. Retrying deletion is handled by the server job.
  await create('audit',keyFor(account.id,'deletion'),{uid:account.id,createdAt:new Date().toISOString()},{scope:account.id,actor:account.id,state:'delete-account'});
  await call('/users/'+account.id+'/status','PATCH',{status:false});
}
export async function purgeAccount(uid:string){
  const person=await row<UserProfile>('profiles',uid);
  const uploads=await listAll<Upload>('uploads',{});
  const originalIDs=new Set(uploads.filter(entry=>entry.actor===uid).map(entry=>entry.value.originalId));
  const files=uploads.filter(entry=>entry.actor===uid||originalIDs.has(entry.value.originalId));
  const trips=await listAll<Trip>('trips',{});
  for(const record of trips){
    const trip=record.value;
    const owned=new Set(files.filter(file=>file.scope===trip.id).map(file=>file.value.mediaId));
    if(!trip.members.some(member=>member.uid===uid)&&!trip.days.some(day=>day.activities.some(activity=>activity.authorId===uid||activity.media.some(media=>owned.has(media.id)))))continue;
    const next={...trip,members:trip.members.filter(member=>member.uid!==uid),days:trip.days.map(day=>({...day,activities:day.activities.map(activity=>({
      ...activity,authorId:activity.authorId===uid?'deleted-user':activity.authorId,media:activity.media.filter(media=>!owned.has(media.id)),
    }))})),revision:trip.revision+1,updatedAt:new Date().toISOString()};
    // Account cleanup uses a transactional trip mutation supplied by the job runner.
    await cleanupTrip(record.value,next);
  }
  for(const table of tableNames){
    if(['trips','uploads','guards','audit'].includes(table))continue;
    const records=await listAll(table,{});
    for(const entry of records){
      if(table==='comments'&&entry.actor===uid){
        await put(table,entry.$id,{...entry.value as object,authorId:'deleted-user',author:'Verwijderde gebruiker',body:'Reactie verwijderd.'},{scope:entry.scope,actor:'deleted-user',state:'removed'});
      }else if(entry.actor===uid||entry.scope===uid)await remove(table,entry.$id);
    }
  }
  for(const file of files){
    await eraseMedia(file.value);
    await remove('uploads',file.$id);
  }
  if(person?.value.avatarId)await upstream('/storage/buckets/'+playbackBucket+'/files/'+person.value.avatarId,{method:'DELETE'}).catch(error=>{if((error as {status:number}).status!==404)throw error;});
  const mediaIDs=new Set(files.map(entry=>entry.value.mediaId));
  for(const entry of await listAll<{trip?:Trip;by?:string}>('audit',{state:'history'})){
    const snapshot=entry.value.trip;
    if(!snapshot)continue;
    if(entry.actor!==uid&&entry.value.by!==uid&&snapshot.ownerId!==uid&&!snapshot.members.some(member=>member.uid===uid)&&
      !snapshot.days.some(day=>day.activities.some(activity=>activity.authorId===uid||activity.media.some(media=>mediaIDs.has(media.id)))))continue;
    const cleaned={...snapshot,members:snapshot.members.filter(member=>member.uid!==uid),days:snapshot.days.map(day=>({...day,activities:day.activities.map(activity=>({
      ...activity,authorId:activity.authorId===uid?'deleted-user':activity.authorId,media:activity.media.filter(media=>!mediaIDs.has(media.id)),
    }))}))};
    // Historical membership is for attribution only. Preserve an owner placeholder in old versions.
    if(cleaned.ownerId===uid){cleaned.ownerId='deleted-user';cleaned.members.push({uid:'deleted-user',name:'Verwijderde gebruiker',role:'owner'});}
    await put('audit',entry.$id,{...entry.value,trip:cleaned,by:entry.value.by===uid?'deleted-user':entry.value.by},
      {scope:entry.scope,actor:entry.actor===uid?'deleted-user':entry.actor,state:'history'});
  }
  await call('/users/'+uid,'DELETE').catch(error=>{if((error as {status:number}).status!==404)throw error;});
  await remove('audit',keyFor(uid,'deletion'));
}
export async function eraseMedia(file:Upload){
  await deleteLogical(originalBucket,file.originalId,file.total,file.originalSplit);
  if(file.variantId)await deleteLogical(playbackBucket,file.variantId,file.variantBytes??0,file.variantSplit);
  const names=[...file.renditions?.flatMap(variant=>variant.segments.map(name=>keyFor(keyFor(file.tripId,file.mediaId),name)))??[]].filter(Boolean) as string[];
  for(const [bucket,id] of names.map(name=>[playbackBucket,name])){
    await upstream('/storage/buckets/'+bucket+'/files/'+id,{method:'DELETE'}).catch(error=>{if((error as {status:number}).status!==404)throw error;});
  }
}
let cleanupTrip:(before:Trip,next:Trip)=>Promise<unknown>=async()=>{throw new Error('Trip cleanup unavailable');};
export function configureAccountCleanup(update:typeof cleanupTrip){cleanupTrip=update;}
