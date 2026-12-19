import {Blob as NodeBlob} from 'node:buffer';
import {createHash} from 'node:crypto';
import type {IncomingMessage} from 'node:http';
import {keyFor,HttpError,need,put,row,upstream} from './appwrite.ts';
import type {Upload} from './access.ts';
export const maxChunk=5*1024*1024;
const defaultMaxUpload=256*1024*1024;
const configuredMaxUpload=Number(process.env.TRAVEL360_MAX_UPLOAD_BYTES);
// APPWRITE's limit applies to physical files; a logical Travel360 file may span several.
export const storageMaxUpload=Number.isSafeInteger(configuredMaxUpload)&&configuredMaxUpload>=maxChunk?Math.min(configuredMaxUpload,defaultMaxUpload):30_000_000;
export const maxUpload=defaultMaxUpload;
export const needsSplit=(size:number)=>size>storageMaxUpload;
export function partId(id:string,index:number){return keyFor(id,'storage-part-v1',String(index));}
export function physicalIds(id:string,total:number,split?:boolean){
  return split?Array.from({length:Math.ceil(total/maxChunk)},(_,index)=>partId(id,index)):[id];
}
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
// Each split part is an independent Storage object, so retries never append duplicate data.
export async function writeLogicalChunk(bucket:string,id:string,mime:string,data:Uint8Array<ArrayBuffer>,start:number,total:number,split?:boolean){
  const physical=split?partId(id,Math.floor(start/maxChunk)):id;
  const offset=split?0:start, length=split?data.length:total;
  try{await writeChunk(bucket,physical,mime,data,offset,length);}
  catch(error){
    const response=await upstream('/storage/buckets/'+bucket+'/files/'+physical,{signal:AbortSignal.timeout(10000)}).catch(()=>undefined);
    if(!response)throw error;
    const stored=await response.json() as {chunksUploaded:number;sizeOriginal:number};
    if(stored.sizeOriginal!==length||stored.chunksUploaded<Math.ceil((offset+data.length)/maxChunk))throw error;
  }
}
export async function deleteLogical(bucket:string,id:string,total:number,split?:boolean){
  for(const physical of physicalIds(id,total,split))await upstream('/storage/buckets/'+bucket+'/files/'+physical,{method:'DELETE'}).catch(error=>{if(!(error instanceof HttpError)||error.status!==404)throw error;});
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
export function rangeForParts(range:string|undefined,total:number){
  if(!range)return {start:0,end:total-1};
  const match=range.match(/^bytes=(\d*)-(\d*)$/u);
  need(match&&(match[1]||match[2]),416,'Dit downloadbereik is ongeldig.');
  const start=match[1]?Number(match[1]):Math.max(0,total-Number(match[2]));
  const end=match[1]&&match[2]?Math.min(total-1,Number(match[2])):total-1;
  need(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&start<=end&&start<total,416,'Dit downloadbereik is ongeldig.');
  return {start,end};
}
export async function serveLogical(bucket:string,id:string,total:number,split?:boolean,range?:string,cancel?:AbortSignal){
  if(!split)return serve(bucket,id,range,cancel);
  const {start,end}=rangeForParts(range,total);
  const controller=new AbortController();
  const signal=cancel?AbortSignal.any([cancel,controller.signal]):controller.signal;
  let position=start;
  let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
  let remaining=0;
  async function nextPart(){
    const index=Math.floor(position/maxChunk),offset=position%maxChunk;
    const size=Math.min(maxChunk,total-index*maxChunk);
    const last=Math.min(size-1,end-index*maxChunk);
    const partial=offset!==0||last!==size-1;
    const response=await serve(bucket,partId(id,index),partial?`bytes=${offset}-${last}`:undefined,signal);
    remaining=last-offset+1;
    need(response.body&&(!partial||response.status===206),502,'Een deel van het mediabestand ontbreekt.');
    reader=response.body.getReader();
  }
  await nextPart();
  const stream=new ReadableStream<Uint8Array>({
    async pull(output){
      try{
        signal.throwIfAborted();
        while(true){
          if(!reader){if(position>end){output.close();return;}await nextPart();}
          const result=await reader!.read();
          if(result.done){need(remaining===0,502,'Een deel van het mediabestand is onvolledig.');reader!.releaseLock();reader=undefined;continue;}
          need(result.value.length<=remaining,502,'Een deel van het mediabestand heeft een ongeldige grootte.');
          remaining-=result.value.length;position+=result.value.length;output.enqueue(result.value);return;
        }
      }catch(error){controller.abort();await reader?.cancel().catch(()=>{});output.error(error);}
    },
    async cancel(){controller.abort();await reader?.cancel().catch(()=>{});},
  });
  const headers=new Headers({'Content-Length':String(end-start+1),'Accept-Ranges':'bytes'});
  if(range)headers.set('Content-Range',`bytes ${start}-${end}/${total}`);
  return new Response(stream as ReadableStream<Uint8Array<ArrayBuffer>>,{status:range?206:200,headers});
}

const staged=new Set<string>();
export async function receive(request:IncomingMessage,tripId:string,mediaId:string,uid:string){
  const mime=request.headers['content-type']??'';
  need(validMimes.some(type=>type===mime),415,'Dit mediatype wordt niet ondersteund.');
  const match=String(request.headers['content-range']??'').match(/^bytes (\d+)-(\d+)\/(\d+)$/u);
  need(match,400,'Ongeldig bestandsbereik.');
  const start=Number(match[1]),end=Number(match[2]),total=Number(match[3]);
  need(total<=maxUpload,413,'Een bestand mag maximaal 256 MB zijn.');
  need(Number.isSafeInteger(total)&&Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start<=end&&end<total&&start%maxChunk===0&&end-start+1===Math.min(maxChunk,total-start),413,'Dit deel heeft een ongeldige grootte.');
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
    const base:Upload=previous??{tripId,mediaId,owner:uid,mime,total,received:0,state:'receiving',originalId:id,originalSplit:needsSplit(total),updatedAt:new Date().toISOString()};
    if(!previous)await put('uploads',id,base,{scope:tripId,actor:uid,state:base.state});
    await writeLogicalChunk(originalBucket,base.originalId,mime,data,start,total,base.originalSplit);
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

