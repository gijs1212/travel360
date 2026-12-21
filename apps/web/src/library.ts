import {mediaExtension,validSignature} from '../../../packages/media.ts';
import type {Asset,Trip} from '../../../packages/domain.ts';

export type Entry = {key:string,trip:Trip,origin:'draft'|'archive'|'sync'; savedAt:string; size?:number; uid?:string; cachedAssets?:string[]; complete?:boolean; journey?:Trip['days'][number]['routes']};
export const extension=mediaExtension;

async function database():Promise<IDBDatabase>{
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('travel360-library',1);
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('trips',{keyPath:'key'});
      request.result.createObjectStore('assets');
    };
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function request<T>(storeName:string, operation:(store:IDBObjectStore)=>IDBRequest<T>):Promise<T>{
  const db=await database();
  try{return await new Promise<T>((resolve,reject)=>{
    const txn=db.transaction(storeName);
    const result=operation(txn.objectStore(storeName));
    txn.oncomplete=()=>resolve(result.result);
    txn.onerror=()=>reject(txn.error);
    txn.onabort=()=>reject(txn.error);
  });}finally{db.close();}
}
export const listLocal=()=>request<Entry[]>('trips',store=>store.getAll());
export const getLocal=(key:string)=>request<Entry|undefined>('trips',store=>store.get(key));
type StoredAsset=Blob|{bytes:ArrayBuffer;mime:string};
export const rejectsBlobStorage=(error:unknown)=>error instanceof DOMException&&['UnknownError','DataCloneError'].includes(error.name);
export async function getBlob(key:string,id:string){
  const asset=await request<StoredAsset|undefined>('assets',store=>store.get(key+'/'+id));
  return asset&&!(asset instanceof Blob)?new Blob([asset.bytes],{type:asset.mime}):asset;
}
export async function stageLocalBlob(key:string,id:string,blob:Blob){
  const db=await database();
  const write=(asset:StoredAsset)=>new Promise<void>((resolve,reject)=>{
    const txn=db.transaction('assets','readwrite');
    txn.objectStore('assets').put(asset,key+'/'+id);
    txn.oncomplete=()=>resolve();
    txn.onabort=()=>reject(txn.error??new Error('Opslaan afgebroken.'));
  });
  try{
    await write(blob);
  }catch(error){
    // Some WebKit storage contexts reject Blobs even though they can store their bytes.
    if(!rejectsBlobStorage(error))throw error;
    await write({bytes:await blob.arrayBuffer(),mime:blob.type});
  }finally{db.close();}
}
export async function saveLocal(entry:Entry,blobs:Map<string,Blob>=new Map()){
  const db=await database();
  const write=(assets:Map<string,StoredAsset>)=>new Promise<void>((resolve,reject)=>{
    const txn=db.transaction(['trips','assets'],'readwrite');
    const trips=txn.objectStore('trips');
    if(entry.origin==='sync'){
      const existing=trips.get(entry.key);
      existing.onsuccess=()=>{
        const previous=existing.result as Entry|undefined;
        if(previous?.origin==='sync'&&previous.uid===entry.uid&&previous.trip.revision>entry.trip.revision)return;
        trips.put(entry);
      };
    }else trips.put(entry);
    for(const [id,blob] of assets)txn.objectStore('assets').put(blob,entry.key+'/'+id);
    txn.oncomplete=()=>resolve();
    txn.onabort=()=>reject(txn.error??new Error('Opslaan afgebroken.'));
  });
  try{
    if(navigator.vendor!=='Apple Computer, Inc.'){
      try{await write(blobs);return;}catch(error){if(!rejectsBlobStorage(error))throw error;}
    }
    const assets=new Map<string,StoredAsset>();
    for(const [id,blob] of blobs)assets.set(id,{bytes:await blob.arrayBuffer(),mime:blob.type});
    await write(assets);
  }finally{db.close();}
}
export async function removeLocal(key:string){
  const db=await database();
  try{await new Promise<void>((resolve,reject)=>{
    const txn=db.transaction(['trips','assets'],'readwrite');
    txn.objectStore('trips').delete(key);
    txn.objectStore('assets').delete(IDBKeyRange.bound(key+'/',key+'/\uffff'));
    txn.oncomplete=()=>resolve();
    txn.onabort=()=>reject(txn.error);
  });}finally{db.close();}
}

export async function checkSignature(blob:Blob,mime:string){
  const bytes=new Uint8Array(await blob.slice(0,16).arrayBuffer());
  const known=validSignature(bytes,mime);
  if(!known) throw new Error('Bestandsinhoud komt niet overeen met het mediatype.');
}

import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';

export async function checksum(blob:Blob){
  const hash=sha256.create();
  const reader=blob.stream().getReader();
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)return bytesToHex(hash.digest());
      hash.update(value);
    }
  }finally{reader.releaseLock();}
}
