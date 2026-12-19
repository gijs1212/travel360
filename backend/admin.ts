import type {Profile,Upload} from './access.ts';
import {atomic,call,create,HttpError,list,listAll,need,row,update,database,type Table} from './appwrite.ts';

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
  const states=['receiving','queued','processing','adaptive','failed','ready'] as const;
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
  return {pendingReports,privacyRequests,users,publicTrips,privateTrips,friendsTrips,draftTrips,waiting,queued,processing,failed,ready,adaptive,uptimeSeconds:Math.floor(process.uptime()),memoryBytes:process.memoryUsage().rss,checkedAt:new Date().toISOString()};
}
