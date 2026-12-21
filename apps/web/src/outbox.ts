import {upsertDay} from '../../../packages/editor.ts';
import {api,ApiError} from './api.ts';
import {uploadFile,UploadControl} from './uploads.ts';
import {tripAssets,type Day,type Trip} from '../../../packages/domain.ts';
import {mergeTrip} from '../../../packages/merge.ts';
import {getLocal,saveLocal,rejectsBlobStorage} from './library.ts';

export type UploadJob={
  id:string;uid:string;trip:Trip;existing:boolean;fileIDs:string[];createdAt:string;
  base?:Trip;dayIDs?:string[];fileSizes?:Record<string,number>;
  state:'waiting'|'paused'|'error'|'conflict';error?:string;retryAt?:number;attempts?:number;
};
type QueuedFile=File|{bytes:ArrayBuffer;name:string;type:string;lastModified:number};
function asFile(stored:QueuedFile|undefined){
  if(!stored)throw new Error('Een klaargezet bestand ontbreekt. Selecteer de bestanden opnieuw.');
  return stored instanceof File?stored:new File([stored.bytes],stored.name,{type:stored.type,lastModified:stored.lastModified});
}
async function database(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('travel360-outbox',2);
    request.onupgradeneeded=()=>{
      const {result}=request;
      if(!result.objectStoreNames.contains('jobs'))result.createObjectStore('jobs',{keyPath:'id'});
      if(!result.objectStoreNames.contains('files'))result.createObjectStore('files');
      if(!result.objectStoreNames.contains('background'))result.createObjectStore('background');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function transact<T>(stores:string[],mode:IDBTransactionMode,run:(tx:IDBTransaction)=>T|(()=>T)){
  const db=await database();
  try{return await new Promise<T>((resolve,reject)=>{
    const tx=db.transaction(stores,mode);
    let result:T|(()=>T);
    try{result=run(tx);}
    catch(error){tx.abort();reject(error);return;}
    tx.oncomplete=()=>{
      try{resolve(typeof result==='function'?(result as ()=>T)():result as T);}
      catch(error){reject(error);}
    };
    tx.onabort=()=>reject(tx.error??new Error('De uploadwachtrij kon niet worden opgeslagen.'));
    tx.onerror=event=>reject((event.target as IDBRequest|IDBTransaction).error??tx.error??new Error('De uploadwachtrij kon niet worden opgeslagen.'));
  });}finally{db.close();}
}
export async function queued(uid:string){
  return transact<UploadJob[]>(['jobs'],'readonly',tx=>{
    const request=tx.objectStore('jobs').getAll();
    return ()=> (request.result as UploadJob[]).filter(job=>job.uid===uid).sort((a,b)=>a.createdAt.localeCompare(b.createdAt));
  });
}
const syncTag='travel360-uploads';
type SyncRegistration=ServiceWorkerRegistration&{sync?:{register:(tag:string)=>Promise<void>}};
export async function registerUploadSync(uid:string){
  if(typeof window==='undefined'||!navigator.serviceWorker||!await backgroundAllowed(uid))return;
  const registration=await navigator.serviceWorker.getRegistration() as SyncRegistration|undefined;
  await registration?.sync?.register(syncTag);
}
export async function setBackgroundUpload(uid:string,enabled:boolean){
  await transact(['background'],'readwrite',tx=>{tx.objectStore('background').put(enabled,uid);});
  if(enabled)await registerUploadSync(uid);
}
export function backgroundAllowed(uid:string){
  return transact(['background'],'readonly',tx=>{
    const request=tx.objectStore('background').get(uid);
    return ()=>request.result===true;
  });
}
function changed(uid?:string){
  if(typeof window==='undefined')return;
  window.dispatchEvent(new Event('travel360-outbox'));
  if(uid)void registerUploadSync(uid).catch(()=>{});
}
export async function storeJob(job:UploadJob){
  await transact(['jobs'],'readwrite',tx=>{tx.objectStore('jobs').put(job);});
  changed(job.state==='waiting'?job.uid:undefined);
}
export async function stagedFiles(job:UploadJob){
  return transact<Map<string,File>>(['files'],'readonly',tx=>{
    const requests=job.fileIDs.map(id=>({id,request:tx.objectStore('files').get(job.id+'/'+id)}));
    return ()=>new Map(requests.map(({id,request})=>[id,asFile(request.result)]));
  });
}
export async function stageTrip(uid:string,trip:Trip,files:Map<string,File>,existing:boolean,replaceID?:string,base?:Trip,state:'waiting'|'paused'='waiting'){
  const jobs=await queued(uid);
  const replaced=jobs.find(job=>job.id===replaceID);
  if(jobs.some(job=>job.trip.id===trip.id&&job.id!==replaceID))throw new Error('Voor deze reis staat al een upload klaar. Rond die eerst af of verwijder hem uit Instellingen.');
  if(replaceID&&replaced?.state!=='paused')throw new Error('Pauzeer de klaargezette upload voordat je hem bewerkt.');
  const selected=new Set(tripAssets(trip).map(media=>media.id));
  const kept=[...files].filter(([id])=>selected.has(id));
  const job:UploadJob={id:replaceID??crypto.randomUUID(),uid,trip,base,existing,fileIDs:kept.map(([id])=>id),fileSizes:Object.fromEntries(kept.map(([id,file])=>[id,file.size])),createdAt:new Date().toISOString(),state,
    dayIDs:replaced?.dayIDs?.filter(id=>trip.days.some(day=>day.id===id))};
  await writeJobFiles(job,kept,!!replaceID);
  changed(state==='waiting'?uid:undefined);
  return job;
}

// Update the same pending trip under the upload lock, keeping its original merge base and files.
export async function stageSyncedTrip(uid:string,base:Trip,trip:Trip,files:Map<string,File>,editedFrom=base,dayId?:string){
  const write=async()=>{
    const existing=(await queued(uid)).find(job=>job.trip.id===trip.id);
    if(existing&&existing.state!=='waiting')throw new Error('Los eerst de klaargezette wijziging op in Instellingen.');
    if(existing&&JSON.stringify(editedFrom)!==JSON.stringify(existing.trip)){
      const merged=mergeTrip(editedFrom,trip,existing.trip);
      if(merged.conflicts.length)throw new Error('Deze reis is inmiddels op dit apparaat gewijzigd. Open de reis opnieuw.');
      trip=merged.trip;
    }
    const selected=new Set(tripAssets(trip).map(asset=>asset.id));
    const kept=[...files].filter(([id])=>selected.has(id));
    const fileIDs=[...new Set([...(existing?.fileIDs??[]),...kept.map(([id])=>id)])].filter(id=>selected.has(id));
    const job:UploadJob={id:existing?.id??crypto.randomUUID(),uid,trip,base:existing?existing.base:base,existing:existing?.existing??true,
      dayIDs:[...new Set([...(existing?.dayIDs??[]),...(dayId?[dayId]:[])])].filter(id=>trip.days.some(day=>day.id===id)),
      fileIDs,fileSizes:{...existing?.fileSizes,...Object.fromEntries(kept.map(([id,file])=>[id,file.size]))},createdAt:existing?.createdAt??new Date().toISOString(),state:'waiting'};
    await writeJobFiles(job,kept,false);changed(uid);
    return job;
  };
  return navigator.locks?navigator.locks.request('travel360-upload-outbox',{ifAvailable:true},lock=>{
    if(!lock)throw new Error('De reis synchroniseert. Probeer het over enkele ogenblikken opnieuw.');
    return write();
  }):write();
}

export async function stageDay(uid:string,trip:Trip,day:Day,files:Map<string,File>,highlights?:string[]){
  async function append(){
    const pending=(await queued(uid)).find(job=>job.trip.id===trip.id);
    if(pending&&pending.state!=='waiting')throw new Error('Los eerst de gepauzeerde upload of wijziging op bij Klaargezette uploads.');
    const target=pending?.trip??trip;
    if(pending?.dayIDs?.includes(day.id))throw new Error('Er staat al een wijziging voor deze dag klaar.');
    if(!target.days.some(item=>item.id===day.id)&&target.days.length>=365)throw new Error('Een reis kan maximaal 365 dagen bevatten.');
    const selected=new Set(day.activities.flatMap(activity=>activity.media.map(media=>media.id)));
    const kept=[...files].filter(([id])=>selected.has(id));
    const job:UploadJob={...pending,id:pending?.id??crypto.randomUUID(),uid,trip:upsertDay(target,day,highlights),
      base:pending?pending.base:trip,existing:pending?.existing??true,state:'waiting',error:undefined,
      dayIDs:[...(pending?.dayIDs??[]),day.id],fileIDs:[...(pending?.fileIDs??[]),...kept.map(([id])=>id)],fileSizes:{...pending?.fileSizes,...Object.fromEntries(kept.map(([id,file])=>[id,file.size]))},
      createdAt:pending?.createdAt??new Date().toISOString()};
    await writeJobFiles(job,kept,false);
    changed(uid);
  }
  if(navigator.locks)await navigator.locks.request('travel360-upload-outbox',append);
  else await append();
}

async function writeJobFiles(job:UploadJob,kept:[string,File][],replace:boolean){
  const write=(entries:[string,QueuedFile][])=>transact(['jobs','files'],'readwrite',tx=>{
    tx.objectStore('jobs').put(job);
    if(replace)tx.objectStore('files').delete(IDBKeyRange.bound(job.id+'/',job.id+'/\uffff'));
    for(const [id,file] of entries)tx.objectStore('files').put(file,job.id+'/'+id);
  });
  // WebKit can leave the IndexedDB transaction pending when storing a picker File.
  if(navigator.vendor!=='Apple Computer, Inc.'){
    try{await write(kept);return;}
    catch(error){if(!kept.length||!rejectsBlobStorage(error))throw error;}
  }
  const bytes:[string,QueuedFile][]=[];
  for(const [id,file] of kept)bytes.push([id,{bytes:await file.arrayBuffer(),name:file.name,type:file.type,lastModified:file.lastModified}]);
  await write(bytes);
}
export async function removeJob(id:string){
  await transact(['jobs','files'],'readwrite',tx=>{
    tx.objectStore('jobs').delete(id);
    tx.objectStore('files').delete(IDBKeyRange.bound(id+'/',id+'/\uffff'));
  });
  changed();
}
export async function runJob(job:UploadJob,control:UploadControl){
  try{
    await control.checkpoint();
    const account=await api<{id:string}>('/account');
    if(account.id!==job.uid)throw new Error('Log in met het account waarvoor de upload is klaargezet.');
    if(!job.existing){
      let created:Trip;
      try{created=await api<Trip>('/trips','POST',{...job.trip,days:[],coverId:undefined,coverAsset:undefined,published:false,scheduledAt:undefined});}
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
    const referenced=new Set(tripAssets(job.trip).map(media=>media.id));
    const ids=job.fileIDs.filter(id=>referenced.has(id));
    const readFile=(id:string)=>transact<File>(['files'],'readonly',tx=>{
      const request=tx.objectStore('files').get(job.id+'/'+id);
      return ()=>asFile(request.result);
    });
    let total=0;
    for(const id of ids){
      await control.checkpoint();
      total+=job.fileSizes?.[id]??(await readFile(id)).size;
    }
    let sent=0;
    for(const [index,id] of ids.entries()){
      await control.checkpoint();
      const file=await readFile(id);
      control.beginFile(sent,total,index+1,ids.length);
      control.update({name:file.name,sent:0,total:file.size});
      await uploadFile(job.trip.id,id,file,control);
      sent+=file.size;
    }
    control.beginFile(sent,total,ids.length,ids.length);
    control.update({name:'Reis synchroniseren',sent:0,total:0});
    await control.checkpoint();
    const saved=await api<Trip>('/trips/'+job.trip.id,'PUT',job.trip);
    if(saved?.ownerId===job.uid)try{
      const cached=await getLocal(job.trip.id);
      if(cached?.origin==='sync'&&cached.uid===job.uid&&cached.trip.revision<=saved.revision){
        await saveLocal({...cached,trip:saved,complete:false,savedAt:new Date().toISOString()});
      }
    }catch{/* The server has saved the change; the next sync repairs the local snapshot. */}
    await removeJob(job.id);
  }catch(error){
    if(control.signal.signal.aborted)return;
    const conflict=error instanceof ApiError&&error.status===409;
    const temporary=error instanceof TypeError||(error instanceof ApiError&&(error.status>=500||error.status===429||error.status===408));
    const attempts=(job.attempts??0)+1;
    await storeJob({...job,state:conflict?'conflict':temporary?'waiting':'error',attempts:temporary?attempts:undefined,retryAt:temporary?Date.now()+Math.min(120000,5000*2**Math.min(attempts-1,5)):undefined,
      error:conflict?'De reis is op een ander apparaat gewijzigd. Je klaargezette bestanden blijven bewaard.':(error as Error).message});
  }
}
