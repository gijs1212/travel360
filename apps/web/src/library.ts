import type {Asset,Trip} from '../../../packages/domain.ts';

export type Entry = {key:string,trip:Trip,origin:'draft'|'archive'; savedAt:string; size?:number};
export const extension:Record<Asset['mime'],string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4'};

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
    txn.objectStore('trips').put(entry);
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
  const text=new TextDecoder().decode(bytes);
  const known= mime==='image/jpeg'?bytes[0]===255&&bytes[1]===216&&bytes[2]===255
    :mime==='image/png'?bytes[0]===137&&text.slice(1,4)==='PNG'
    :mime==='image/webp'?text.startsWith('RIFF')&&text.slice(8,12)==='WEBP'
    :mime==='video/mp4'?text.slice(4,8)==='ftyp':false;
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
