import type {Profile,Upload} from './access.ts';
import {atomic,call,create,HttpError,keyFor,list,listAll,need,row,update,database,type Table} from './appwrite.ts';
import type {Trip} from '../packages/domain.ts';
import {mutate} from './trips.ts';

type User={$id:string;name:string;status:boolean;emailVerification:boolean;labels?:string[]};
const formatUser=(user:User)=>({id:user.$id,name:user.name,enabled:user.status,verified:user.emailVerification,admin:user.labels?.includes('travel360admin')??false});
const adminAuth=()=>({key:process.env.APPWRITE_ADMIN_KEY||true});

export async function adminUsers(query:string,cursor?:string){
  const params=new URLSearchParams();
  if(query)params.set('search',query);
  params.append('queries[]',JSON.stringify({method:'limit',values:[26]}));
  params.append('queries[]',JSON.stringify({method:'orderDesc',attribute:'$createdAt'}));
  if(cursor)params.append('queries[]',JSON.stringify({method:'cursorAfter',values:[cursor]}));
  try{
    if(/^[a-z0-9][a-z0-9_-]{33,35}$/iu.test(query)){
      const users=await call<User>('/users/'+query,'GET',undefined,adminAuth()).then(user=>[formatUser(user)]).catch(error=>{
        if(error instanceof HttpError&&error.status===404)return [];
        throw error;
      });
      return {users,manage:true};
    }
    const {users}=await call<{users:User[]}>('/users?'+params,'GET',undefined,adminAuth());
    return {users:users.slice(0,25).map(formatUser),next:users.length>25?users[24].$id:undefined,manage:true};
  }catch(error){
    if(!(error instanceof HttpError)||![401,403].includes(error.status))throw error;
    const rows=query?(await listAll<Profile>('profiles',{state:'active'})).filter(item=>[item.value.name,item.$id].some(value=>value.toLowerCase().includes(query.toLowerCase()))).slice(0,25):
      await list<Profile>('profiles',{state:'active'},26,cursor,'newest');
    return {users:rows.slice(0,25).map(item=>({id:item.$id,name:item.value.name,enabled:null,verified:null,admin:null})),next:rows.length>25?rows[24].$id:undefined,manage:false};
  }
}

export async function changeUserStatus(userId:string,enabled:boolean,actor:string,reason:string){
  need(userId!==actor,403,'Je kunt je eigen account hier niet uitschakelen.');
  const user=await call<User>('/users/'+userId,'GET',undefined,adminAuth()).catch(error=>{
    if(error instanceof HttpError&&[401,403].includes(error.status))throw new HttpError(503,'Accountstatus wijzigen vereist een Appwrite-beheersleutel met gebruikersrechten.');
    throw error;
  });
  need(!formatUser(user).admin,403,'Beheeraccounts worden via de Appwrite Console beheerd.');
  const changed=await call<User>('/users/'+userId+'/status','PATCH',{status:enabled},adminAuth());
  if(!enabled)await call('/users/'+userId+'/sessions','DELETE',undefined,adminAuth());
  await create('audit',crypto.randomUUID(),{action:enabled?'enable-user':'disable-user',reason,at:new Date().toISOString()},
    {scope:userId,actor,state:'admin-action'});
  return formatUser(changed);
}

export async function adminUploads(){
  const states=['failed','processing','adaptive','queued','receiving','ready'] as const;
  const groups=await Promise.all(states.map(async state=>{
    const records=await list<Upload>('uploads',{state},15,undefined,'newest');
    return records.map(item=>({id:item.$id,state,tripId:item.value.tripId,mime:item.value.mime,bytes:item.value.total,updatedAt:item.value.updatedAt}));
  }));
  return groups.flat();
}

export async function retryUpload(id:string,actor:string){
  await atomic(async tx=>{
    const prior=await row<Upload>('uploads',id,tx);
    need(prior?.state==='failed'&&prior.value.received===prior.value.total,409,'Alleen een volledige upload met mislukte verwerking kan opnieuw worden verwerkt.');
    await update('uploads',id,{...prior.value,state:'queued',processingAttempts:undefined,processingRetryAt:undefined,updatedAt:new Date().toISOString()},{scope:prior.scope,actor:prior.actor,state:'queued'},tx);
    await create('audit',crypto.randomUUID(),{action:'retry-upload',at:new Date().toISOString()},{scope:id,actor,state:'admin-action'},tx);
  });
}

export async function adminAudit(cursor?:string){
  const entries=await list<{action:string;at:string;reason?:string}>('audit',{state:'admin-action'},26,cursor,'newest');
  return {entries:entries.slice(0,25).map(item=>({id:item.$id,actor:item.actor,target:item.scope,...item.value})),next:entries.length>25?entries[24].$id:undefined};
}

export async function adminSummary(){
  async function count(table:Table,state?:string){
    const query=new URLSearchParams();
    query.append('queries[]',JSON.stringify({method:'limit',values:[1]}));
    if(state)query.append('queries[]',JSON.stringify({method:'equal',attribute:'state',values:[state]}));
    const result=await call<{total:number}>('/tablesdb/'+database+'/tables/'+table+'/rows?'+query);
    return result.total;
  }
  const pendingReports=await count('reports','open'),privacyRequests=await count('reports','privacy');
  const users=await count('profiles','active'),publicTrips=await count('trips','public'),privateTrips=await count('trips','private'),friendsTrips=await count('trips','friends'),draftTrips=await count('trips','draft');
  const waiting=await count('uploads','receiving'),queued=await count('uploads','queued'),processing=await count('uploads','processing'),failed=await count('uploads','failed'),ready=await count('uploads','ready'),adaptive=await count('uploads','adaptive');
  const heartbeat=await row<{at:string}>('settings',keyFor('worker-heartbeat'));
  return {pendingReports,privacyRequests,users,publicTrips,privateTrips,friendsTrips,draftTrips,waiting,queued,processing,failed,ready,adaptive,
    workerLastSeenAt:heartbeat?.value.at,workerOnline:!!heartbeat&&Date.now()-Date.parse(heartbeat.value.at)<120000,
    uptimeSeconds:Math.floor(process.uptime()),memoryBytes:process.memoryUsage().rss,checkedAt:new Date().toISOString()};
}

export async function adminPublicTrips(query:string,cursor?:string){
  const found:{id:string;title:string;location:string;creator:string;updatedAt:string;revision:number;linkSlug?:string}[]=[];
  const term=query.trim().toLocaleLowerCase('nl-NL');
  let after=cursor,hasMore=false;
  for(let pageNumber=0;pageNumber<10&&found.length<25;pageNumber++){
    const page=await list<Trip>('trips',{state:'public'},50,after,'newest');
    let stoppedEarly=false;
    for(const [index,entry] of page.entries()){
      after=entry.$id;
      const trip=entry.value;
      if(!trip.published||trip.privacy!=='public')continue;
      if(term&&![trip.title,trip.location,trip.creatorName??'',trip.ownerId].some(value=>value.toLocaleLowerCase('nl-NL').includes(term)))continue;
      found.push({id:trip.id,title:trip.title,location:trip.location,creator:trip.creatorName??'',updatedAt:trip.updatedAt,revision:trip.revision,linkSlug:trip.linkSlug});
      if(found.length===25){stoppedEarly=index<page.length-1;break;}
    }
    hasMore=stoppedEarly||page.length===50;
    if(!hasMore)break;
  }
  return {trips:found,next:hasMore?after:undefined};
}

export async function unpublishPublicTrip(id:string,revision:number,actor:string,reason:string){
  const record=await row<Trip>('trips',id);
  need(record?.state==='public'&&record.value.published&&record.value.privacy==='public',404,'Deze openbare reis is niet beschikbaar.');
  const previous=record.value;
  need(previous.revision===revision,409,'De reis is intussen gewijzigd. Vernieuw het overzicht.');
  const next={...previous,published:false,scheduledAt:undefined,revision:revision+1,updatedAt:new Date().toISOString()};
  await mutate(previous,next,tx=>create('audit',crypto.randomUUID(),{action:'unpublish-trip',reason,at:new Date().toISOString()},
    {scope:id,actor,state:'admin-action'},tx).then(()=>{}),actor);
  return {id,revision:next.revision,published:false};
}
