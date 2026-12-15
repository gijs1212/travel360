import {BlobReader,BlobWriter,TextReader,ZipReader,ZipWriter} from '@zip.js/zip.js';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {manifest,type Manifest} from '../../../packages/archive.ts';
import {getAsset} from '../../../packages/domain.ts';

import {checkSignature,extension,getBlob,removeLocal,saveLocal,stageLocalBlob,type Entry} from './library.ts';

const maxEntry=256*1024*1024;
const maxArchive=1024*1024*1024;
const mimeFor=new Map(Object.entries(extension).map(([mime,suffix])=>[suffix,mime]));
const utf8=new TextDecoder('utf-8',{fatal:true});

async function checksum(blob:Blob){
  const hash=sha256.create();
  const reader=blob.stream().getReader();
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done) return bytesToHex(hash.digest());
      hash.update(value);
    }
  }finally{reader.releaseLock();}
}
export async function importArchive(file:File,options:{signal?:AbortSignal;progress?:(percent:number)=>void}={}):Promise<Entry>{
  const {signal,progress}=options;
  if(file.size>maxArchive) throw new Error('Dit archief is groter dan 1 GB.');
  const zip=new ZipReader(new BlobReader(file),{useWebWorkers:false});
  const storageKey=crypto.randomUUID();
  let staged=false;
  try{
    const files=new Map<string,Awaited<ReturnType<typeof zip.getEntries>>[number]>();
    let total=0;
    for await(const entry of zip.getEntriesGenerator()){
      signal?.throwIfAborted();
      if(entry.directory || entry.encrypted || !/^(?:manifest\.json|(?:media|originals)\/[\w-]{1,36}\.(?:jpg|png|webp|mp4))$/.test(entry.filename)
        || files.has(entry.filename) || entry.uncompressedSize>maxEntry || files.size>=4001)
        throw new Error('Onveilige of ongeldige archiefstructuur.');
      total+=entry.uncompressedSize;
      if(total>maxArchive) throw new Error('Het uitgepakte archief is te groot.');
      files.set(entry.filename,entry);
    }
    const header=files.get('manifest.json');
    if(!header || header.uncompressedSize>2*1024*1024) throw new Error('Het reismanifest ontbreekt of is te groot.');
    let extracted=0;
    let lastPercent=-1;
    async function read(name:string,mime:string,expected:number){
      signal?.throwIfAborted();
      const entry=files.get(name);
      if(!entry || entry.directory || entry.uncompressedSize!==expected) throw new Error('Bestandslengte klopt niet.');
      const chunks:BlobPart[]=[];
      const digest=sha256.create();
      let bytes=0;
      const writer=new WritableStream<Uint8Array>({write(chunk){
        signal?.throwIfAborted();
        bytes+=chunk.byteLength;
        if(bytes>expected) throw new Error('Bestand overschrijdt de opgegeven lengte.');
        digest.update(chunk);
        chunks.push(chunk.slice().buffer);
        extracted+=chunk.byteLength;
        const percent=Math.min(99,Math.floor(extracted/total*100));
        if(percent!==lastPercent){lastPercent=percent;progress?.(percent);}
      }});
      await entry.getData(writer,{checkSignature:true,signal});
      if(bytes!==expected) throw new Error('Onvolledig bestand.');
      return {blob:new Blob(chunks,{type:mime}),sha256:bytesToHex(digest.digest())};
    }
    const {blob:headerBlob}=await read('manifest.json','application/json',header.uncompressedSize);
    const data=manifest.parse(JSON.parse(utf8.decode(await headerBlob.arrayBuffer())));
    if(data.files.length+(data.originals?.length??0)+1!==files.size) throw new Error('Het archief bevat onverwachte bestanden.');
    const referenced=data.trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media));
    if(referenced.length!==data.files.length || referenced.some(asset=>asset.status!=='ready'))
      throw new Error('Het archief bevat onvolledige media.');
    const estimate=await navigator.storage?.estimate();
    if(estimate?.quota!==undefined && estimate.usage!==undefined && total>estimate.quota-estimate.usage)
      throw new Error('Er is onvoldoende vrije opslagruimte.');
    const stagedIDs=new Set<string>();
    for(const item of data.files){
      const asset=getAsset(data.trip,item.id);
      if(!asset||stagedIDs.has(item.id)||item.path!=='media/'+item.id+'.'+extension[asset.mime])
        throw new Error('Onjuiste verwijzing naar media.');
      const {blob,sha256}=await read(item.path,asset.mime,item.bytes);
      await checkSignature(blob,asset.mime);
      if(sha256!==item.sha256) throw new Error('Een mediabestand is beschadigd.');
      signal?.throwIfAborted();
      staged=true;
      await stageLocalBlob(storageKey,item.id,blob);
      stagedIDs.add(item.id);
    }
    for(const item of data.originals??[]){
      const suffix=item.path.split('.').at(-1)??'';
      const mime=mimeFor.get(suffix);
      const key='original-'+item.id;
      if(!mime||!stagedIDs.has(item.id)||stagedIDs.has(key)||item.path!=='originals/'+item.id+'.'+suffix)
        throw new Error('Onjuiste verwijzing naar een origineel mediabestand.');
      const {blob,sha256}=await read(item.path,mime,item.bytes);
      await checkSignature(blob,mime);
      if(sha256!==item.sha256)throw new Error('Een origineel mediabestand is beschadigd.');
      signal?.throwIfAborted();
      staged=true;
      await stageLocalBlob(storageKey,key,blob);
      stagedIDs.add(key);
    }
    const entry:Entry={key:storageKey,origin:'archive',trip:data.trip,savedAt:new Date().toISOString(),size:file.size};
    signal?.throwIfAborted();
    staged=true;
    await saveLocal(entry);
    signal?.throwIfAborted();
    progress?.(100);
    return entry;
  }catch(error){
    if(staged)await removeLocal(storageKey).catch(()=>{});
    throw error;
  }finally{await zip.close();}
}
export async function exportLocal(entry:Entry):Promise<Blob>{
  const data:Manifest={schemaVersion:1,trip:entry.trip,files:[],originals:[]};
  const zip=new ZipWriter(new BlobWriter('application/zip'),{zip64:true,useWebWorkers:false});
  let total=0;
  try{
    for(const asset of entry.trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media))){
      const blob=await getBlob(entry.key,asset.id);
      if(!blob || blob.size>maxEntry || (total+=blob.size)>maxArchive) throw new Error('Media ontbreekt of overschrijdt de archieflimiet.');
      const path='media/'+asset.id+'.'+extension[asset.mime];
      data.files.push({id:asset.id,path,sha256:await checksum(blob),bytes:blob.size});
      await zip.add(path,new BlobReader(blob),{level:0});
      const original=await getBlob(entry.key,'original-'+asset.id);
      if(original){
        const suffix=extension[original.type as keyof typeof extension];
        if(!suffix||original.size>maxEntry||(total+=original.size)>maxArchive)throw new Error('Het origineel overschrijdt de archieflimiet.');
        const originalPath='originals/'+asset.id+'.'+suffix;
        data.originals!.push({id:asset.id,path:originalPath,sha256:await checksum(original),bytes:original.size});
        await zip.add(originalPath,new BlobReader(original),{level:0});
      }
    }
    await zip.add('manifest.json',new TextReader(JSON.stringify(manifest.parse(data))));
    return await zip.close();
  }catch(error){await zip.close().catch(()=>{});throw error;}
}
