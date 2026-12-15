import {api,ApiError} from './api.ts';
import {uploadFile,UploadControl} from './uploads.ts';
import type {Trip} from '../../../packages/domain.ts';
import {mergeTrip} from '../../../packages/merge.ts';

export type UploadJob={
  id:string;uid:string;trip:Trip;existing:boolean;fileIDs:string[];createdAt:string;
  base?:Trip;
  state:'waiting'|'paused'|'error'|'conflict';error?:string;
};
async function database(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('travel360-outbox',1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('jobs',{keyPath:'id'});
      request.result.createObjectStore('files');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function transact<T>(stores:string[],mode:IDBTransactionMode,run:(tx:IDBTransaction)=>T|(()=>T)){
  const db=await database();
  try{return await new Promise<T>((resolve,reject)=>{
    const tx=db.transaction(stores,mode);
    const result=run(tx);
    tx.oncomplete=()=>{
      try{resolve(typeof result==='function'?(result as ()=>T)():result as T);}
      catch(error){reject(error);}
    };
    tx.onabort=()=>reject(tx.error??new Error('De uploadwachtrij kon niet worden opgeslagen.'));
    tx.onerror=()=>reject(tx.error);
  });}finally{db.close();}
}
export async function queued(uid:string){
  return transact<UploadJob[]>(['jobs'],'readonly',tx=>{
    const request=tx.objectStore('jobs').getAll();
    return ()=> (request.result as UploadJob[]).filter(job=>job.uid===uid).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  });
}
export async function storeJob(job:UploadJob){
  await transact(['jobs'],'readwrite',tx=>{tx.objectStore('jobs').put(job);});
  window.dispatchEvent(new Event('travel360-outbox'));
}
export async function stagedFiles(job:UploadJob){
  return transact<Map<string,File>>(['files'],'readonly',tx=>{
    const requests=job.fileIDs.map(id=>({id,request:tx.objectStore('files').get(job.id+'/'+id)}));
    return ()=>new Map(requests.map(({id,request})=>{
      if(!request.result)throw new Error('Een klaargezet bestand ontbreekt.');
      return [id,request.result as File];
    }));
  });
}
export async function stageTrip(uid:string,trip:Trip,files:Map<string,File>,existing:boolean,replaceID?:string,base?:Trip,state:'waiting'|'paused'='waiting'){
  const jobs=await queued(uid);
  if(jobs.some(job=>job.trip.id===trip.id&&job.id!==replaceID))throw new Error('Voor deze reis staat al een upload klaar. Rond die eerst af of verwijder hem uit Instellingen.');
  if(replaceID&&!jobs.some(job=>job.id===replaceID&&job.state==='paused'))throw new Error('Pauzeer de klaargezette upload voordat je hem bewerkt.');
  const selected=new Set(trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.map(media=>media.id))));
  const kept=[...files].filter(([id])=>selected.has(id));
  const job:UploadJob={id:replaceID??crypto.randomUUID(),uid,trip,base,existing,fileIDs:kept.map(([id])=>id),createdAt:new Date().toISOString(),state};
  await transact(['jobs','files'],'readwrite',tx=>{
    tx.objectStore('jobs').put(job);
    if(replaceID)tx.objectStore('files').delete(IDBKeyRange.bound(job.id+'/',job.id+'/\uffff'));
    for(const [id,file] of kept)tx.objectStore('files').put(file,job.id+'/'+id);
  });
  window.dispatchEvent(new Event('travel360-outbox'));
  return job;
}
export async function removeJob(id:string){
  await transact(['jobs','files'],'readwrite',tx=>{
    tx.objectStore('jobs').delete(id);
    tx.objectStore('files').delete(IDBKeyRange.bound(id+'/',id+'/\uffff'));
  });
  window.dispatchEvent(new Event('travel360-outbox'));
}
export async function runJob(job:UploadJob,control:UploadControl){
  try{
    await control.checkpoint();
    const account=await api<{id:string}>('/account');
    if(account.id!==job.uid)throw new Error('Log in met het account waarvoor de upload is klaargezet.');
    if(!job.existing){
      let created:Trip;
      try{created=await api<Trip>('/trips','POST',{...job.trip,days:[],coverId:undefined,published:false});}
      catch(error){
        if(!(error instanceof ApiError)||error.status!==409)throw error;
        created=await api<Trip>('/trips/'+job.trip.id);
        if(created.ownerId!==job.uid||created.revision!==1||created.days.length||created.title!==job.trip.title)
          throw new ApiError(409,'De reis is intussen gewijzigd.');
      }
      await control.checkpoint();
      job={...job,existing:true,base:created,trip:{...job.trip,revision:created.revision}};
      await storeJob(job);
    }else{
      const current=await api<Trip>('/trips/'+job.trip.id);
      if(current.revision!==job.trip.revision){
        if(!job.base)throw new ApiError(409,'De oorspronkelijke reisversie ontbreekt.');
        const merged=mergeTrip(job.base,job.trip,current);
        if(merged.conflicts.length)throw new ApiError(409,'De reis heeft overlappende wijzigingen.');
        await control.checkpoint();
        job={...job,base:current,trip:merged.trip};
        await storeJob(job);
      }
    }
    const referenced=new Set(job.trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.map(media=>media.id))));
    for(const id of job.fileIDs){
      if(!referenced.has(id))continue;
      await control.checkpoint();
      const file=await transact<File|undefined>(['files'],'readonly',tx=>{
        const request=tx.objectStore('files').get(job.id+'/'+id);
        return ()=>request.result as File|undefined;
      });
      if(!file)throw new Error('Een klaargezet bestand ontbreekt. Selecteer de bestanden opnieuw.');
      await uploadFile(job.trip.id,id,file,control);
    }
    await control.checkpoint();
    await api('/trips/'+job.trip.id,'PUT',job.trip);
    await removeJob(job.id);
  }catch(error){
    if(control.signal.signal.aborted)return;
    const conflict=error instanceof ApiError&&error.status===409;
    const temporary=error instanceof TypeError||(error instanceof ApiError&&(error.status>=500||error.status===429));
    await storeJob({...job,state:conflict?'conflict':temporary?'waiting':'error',
      error:conflict?'De reis is op een ander apparaat gewijzigd. Je klaargezette bestanden blijven bewaard.':(error as Error).message});
  }
}
