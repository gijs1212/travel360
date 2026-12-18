import {Blob as NodeBlob} from 'node:buffer';
import {createHash} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import {keyFor,HttpError,need,put,row,upstream} from './appwrite.ts';
import type {Upload} from './access.ts';
const maxChunk=5*1024*1024;
const defaultMaxUpload=256*1024*1024;
const configuredMaxUpload=Number(process.env.TRAVEL360_MAX_UPLOAD_BYTES);
export const maxUpload=Number.isSafeInteger(configuredMaxUpload)&&configuredMaxUpload>0?Math.min(configuredMaxUpload,defaultMaxUpload):defaultMaxUpload;
export const validMimes=['image/jpeg','image/png','image/webp','video/mp4'] as const;
export const fileExt:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/mp2t':'ts'};
export const originalBucket='travel360-originals';
export const playbackBucket='travel360-playback';

export async function bytes(request:IncomingMessage,max:number):Promise<Uint8Array<ArrayBuffer>>{
  const chunks:Buffer[]=[];
  let size=0;
  if(Number(request.headers['content-length'])>max)throw new HttpError(413,'Dit bestand is te groot.');
  for await(const part of request){
    size+=part.length;
    need(size<=max,413,'Dit bestand is te groot.');
    chunks.push(part);
  }
  return Uint8Array.from(Buffer.concat(chunks,size));
}
function signature(data:Uint8Array,mime:string){
  const block=Buffer.from(data.subarray(0,16));
  return mime==='image/jpeg'?block[0]===255&&block[1]===216&&block[2]===255
    :mime==='image/png'?block[0]===137&&block.toString('ascii',1,4)==='PNG'
    :mime==='image/webp'?block.toString('ascii',0,4)==='RIFF'&&block.toString('ascii',8,12)==='WEBP'
    :mime==='video/mp4'?block.toString('ascii',4,8)==='ftyp':false;
}
export async function writeChunk(bucket:string,id:string,mime:string,data:Uint8Array<ArrayBuffer>,start:number,total:number){
  const form=new FormData();
  form.set('fileId',id);
  form.append('file',new NodeBlob([data],{type:mime}) as Blob,id+'.'+fileExt[mime]);
  const headers=new Headers({'Content-Range':'bytes '+start+'-'+(start+data.length-1)+'/'+total});
  if(start>0)headers.set('X-Appwrite-ID',id);
  await upstream('/storage/buckets/'+bucket+'/files',{method:'POST',headers,body:form,signal:AbortSignal.timeout(90000)});
}
export async function serve(bucket:string,id:string,range?:string,cancel?:AbortSignal){
  const headers=new Headers();
  if(range){
    need(/^bytes=(?:\d+-\d*|-\d+)$/u.test(range),416,'Dit downloadbereik is ongeldig.');
    headers.set('Range',range);
  }
  const timeout=AbortSignal.timeout(10*60*1000);
  return upstream('/storage/buckets/'+bucket+'/files/'+id+'/view',{headers,signal:cancel?AbortSignal.any([cancel,timeout]):timeout});
}
const staged=new Set<string>();
export async function receive(request:IncomingMessage,tripId:string,mediaId:string,uid:string){
  const mime=request.headers['content-type']??'';
  need(validMimes.some(type=>type===mime),415,'Dit mediatype wordt niet ondersteund.');
  const match=String(request.headers['content-range']??'').match(/^bytes (\d+)-(\d+)\/(\d+)$/u);
  need(match,400,'Ongeldig bestandsbereik.');
  const start=Number(match[1]),end=Number(match[2]),total=Number(match[3]);
  need(total<=maxUpload&&start<=end&&end<total&&start%maxChunk===0&&end-start+1===Math.min(maxChunk,total-start),413,'Dit deel heeft een ongeldige grootte.');
  const id=keyFor(tripId,mediaId);
  need(!staged.has(id),409,'Een ander deel wordt verwerkt.');
  staged.add(id);
  try{
    const previous=(await row<Upload>('uploads',id))?.value;
    if(previous){
      need(previous.owner===uid&&previous.mime===mime&&previous.total===total,409,'Dit bestand hoort bij een andere upload.');
      if(previous.received>end)return {received:previous.received};
      need(previous.received===start&&previous.state==='receiving',409,'Begin bij het laatst bevestigde bestandsoffset.');
    }else need(start===0,409,'Begin bij het eerste uploaddeel.');
    const data=await bytes(request,end-start+1);
    need(data.length===end-start+1,400,'Onvolledig uploaddeel.');
    if(start===0)need(signature(data,mime),415,'Dit bestand komt niet overeen met het opgegeven mediatype.');
    const base:Upload=previous??{tripId,mediaId,owner:uid,mime,total,received:0,state:'receiving',originalId:id,updatedAt:new Date().toISOString()};
    if(!previous)await put('uploads',id,base,{scope:tripId,actor:uid,state:base.state});
    try{await writeChunk(originalBucket,id,mime,data,start,total);}
    catch(error){
      // Storage can accept the chunk even when its confirmation never reaches the API.
      const response=await upstream('/storage/buckets/'+originalBucket+'/files/'+id,{
        signal:AbortSignal.timeout(10000),
      }).catch(()=>undefined);
      if(!response)throw error;
      const stored=await response.json() as {chunksUploaded:number;sizeOriginal:number};
      if(stored.sizeOriginal!==total||stored.chunksUploaded<Math.ceil((end+1)/maxChunk))throw error;
    }
    const value:Upload={...base,received:end+1,state:end+1===total?'queued':'receiving',updatedAt:new Date().toISOString()};
    await put('uploads',id,value,{scope:tripId,actor:uid,state:value.state});
    return {received:value.received};
  }finally{staged.delete(id);}
}
export async function sha(stream:ReadableStream<Uint8Array>){
  const hash=createHash('sha256');
  let size=0;
  const reader=stream.getReader();
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)return {sha256:hash.digest('hex'),size};
      size+=value.length;
      hash.update(value);
    }
  }finally{reader.releaseLock();}
}

