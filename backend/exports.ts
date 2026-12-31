import {createReadStream,createWriteStream} from 'node:fs';
import {mkdir,readdir,rename,rm,stat,statfs} from 'node:fs/promises';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {join,resolve} from 'node:path';
import {Writable} from 'node:stream';
import {finished,pipeline} from 'node:stream/promises';
import {TextReader,ZipWriter} from '@zip.js/zip.js';
import {manifest,type Manifest} from '../packages/archive.ts';
import {permitted,tripAssets,type Trip} from '../packages/domain.ts';
import {decorate,loadTrip,type Account,type Upload} from './access.ts';
import {create,HttpError,keyFor,listAll,need} from './appwrite.ts';
import {fileExt,originalBucket,playbackBucket,serveLogical} from './media.ts';

const directory=resolve(process.env.TRAVEL360_EXPORT_DIR||'work/exports');
const retention=24*60*60*1000;
const building=new Set<string>();
const active=new Set<string>();
type Job={owner:string;controller:AbortController;state:'preparing'|'ready'|'cancelled'|'failed';completed:number;total:number;updated:number;error?:string};
const jobs=new Map<string,Job>();
const pathFor=(trip:Trip)=>join(directory,keyFor(trip.id,String(trip.revision))+'.travel360');
let lastPrune=0;

export async function exportOverview(){
  const files=await readdir(directory).catch((error:NodeJS.ErrnoException)=>{
    if(error.code==='ENOENT')return [];
    throw error;
  });
  const cached=await Promise.all(files.filter(name=>/^[a-f0-9]{36}\.travel360$/u.test(name)).map(name=>stat(join(directory,name)).catch(()=>undefined)));
  const current=cached.filter(item=>item&&Date.now()-item.mtimeMs<retention);
  return {building:building.size/2,cached:current.length,bytes:current.reduce((sum,item)=>sum+(item?.size??0),0),retentionHours:retention/3600000,
    jobs:[...jobs].sort((a,b)=>b[1].updated-a[1].updated).slice(0,20).map(([path,job])=>({id:path.split(/[\\/]/u).at(-1)?.slice(0,36),state:job.state,completed:job.completed,total:job.total,updatedAt:new Date(job.updated).toISOString(),error:job.error}))};
}

export async function cancelAdminExport(id:string,actor:string,reason:string){
  const task=[...jobs].find(([path])=>path.endsWith(id+'.travel360'))?.[1];
  need(task?.state==='preparing',409,'Deze archiefvoorbereiding loopt niet meer.');
  task.controller.abort();task.updated=Date.now();
  await create('audit',crypto.randomUUID(),{action:'cancel-export',reason,at:new Date().toISOString()},
    {scope:id,actor,state:'admin-action'});
}

export async function pruneExports(){
  if(Date.now()-lastPrune<60000)return;
  lastPrune=Date.now();
  for(const [path,job] of jobs)if(job.state!=='preparing'&&Date.now()-job.updated>retention)jobs.delete(path);
  const names=await readdir(directory).catch((error:NodeJS.ErrnoException)=>{
    if(error.code==='ENOENT')return [];
    throw error;
  });
  for(const name of names){
    if(!/^[a-f0-9]{36}\.(?:travel360|part)$/.test(name))continue;
    const path=join(directory,name);
    if(active.has(path))continue;
    const info=await stat(path).catch(()=>undefined);
    if(info&&Date.now()-info.mtimeMs>=retention)await rm(path,{force:true}).catch(()=>{});
  }
}

async function authorized(trip:Trip,account:Account){
  const latest=await loadTrip(trip.id);
  need(permitted(latest,account.id,'export'),403,'Toegang tot de reis is ingetrokken.');
  need(latest.revision===trip.revision,409,'De reis is gewijzigd. Start een nieuwe download.');
}

async function prepareArchive(path:string,trip:Trip,account:Account,job?:Job){
  const cleaned=await decorate(trip);
  const items=tripAssets(cleaned);
  need(items.every(asset=>asset.status==='ready'),409,'Wacht totdat alle bestanden klaar zijn met verwerken.');
  const uploads=new Map((await listAll<Upload>('uploads',{scope:trip.id})).map(row=>[row.value.mediaId,row.value]));
  const data:Manifest={schemaVersion:1,trip:cleaned,files:[],originals:[]};
  const entries=items.map(asset=>{
    const upload=uploads.get(asset.id);
    need(upload?.variantId&&upload.variantSha&&upload.variantBytes&&upload.sourceSha,409,'Een afspeelbestand of origineel ontbreekt.');
    const media={id:asset.id,path:'media/'+asset.id+'.'+fileExt[asset.mime],sha256:upload.variantSha,bytes:upload.variantBytes};
    const original={id:asset.id,path:'originals/'+asset.id+'.'+fileExt[upload.mime],sha256:upload.sourceSha,bytes:upload.total};
    data.files.push(media);data.originals!.push(original);
    return {variant:upload.variantId,source:upload.originalId,media,original,originalSplit:upload.originalSplit,variantSplit:upload.variantSplit};
  });
  const header=JSON.stringify(manifest.parse(data));
  const expected=entries.reduce((bytes,entry)=>bytes+entry.media.bytes+entry.original.bytes,Buffer.byteLength(header));
  if(job)job.total=entries.length*2;
  const disk=await statfs(directory);
  need(expected+32*1024*1024<disk.bavail*disk.bsize,503,'Er is tijdelijk te weinig ruimte voor dit reisarchief.');
  const part=path.replace(/\.travel360$/u,'.part');
  active.add(part);
  const stream=createWriteStream(part,{mode:0o600});
  const zip=new ZipWriter(Writable.toWeb(stream),{zip64:true});
  const timeout=AbortSignal.timeout(20*60*1000);
  const signal=job?AbortSignal.any([timeout,job.controller.signal]):timeout;
  try{
    const lastModDate=new Date(trip.updatedAt);
    for(const entry of entries){
      for(const [bucket,id,item,split] of [[playbackBucket,entry.variant,entry.media,entry.variantSplit],[originalBucket,entry.source,entry.original,entry.originalSplit]] as const){
        signal.throwIfAborted();
        await authorized(trip,account);
        const file=await serveLogical(bucket,id,item.bytes,split,undefined,signal);
        need(file.body,502,'Een mediabestand ontbreekt.');
        await zip.add(item.path,file.body,{level:0,lastModDate,signal});
        if(job)job.completed++;
      }
    }
    signal.throwIfAborted();
    await authorized(trip,account);
    await zip.add('manifest.json',new TextReader(header),{lastModDate,signal});
    await zip.close();
    await finished(stream,{cleanup:true});
    signal.throwIfAborted();
    await rename(part,path);
  }finally{
    stream.destroy();
    active.delete(part);
    if(!stream.closed)await new Promise<void>(done=>stream.once('close',done));
    await rm(part,{force:true});
  }
}

export async function exportPreparation(method:string,trip:Trip,account:Account,revision:string|null){
  need(revision===String(trip.revision),409,'De reis is gewijzigd. Start een nieuwe voorbereiding.');
  await authorized(trip,account);
  await mkdir(directory,{recursive:true,mode:0o700});
  await pruneExports();
  const path=pathFor(trip);
  const cached=await stat(path).catch(()=>undefined);
  if(cached&&Date.now()-cached.mtimeMs<retention)return {state:'ready',completed:0,total:0};
  let job=jobs.get(path);
  if(method==='POST'&&job?.state!=='preparing'){
    need(!building.has(account.id)&&!building.has(path)&&building.size<8,429,'Er wordt al een reisarchief gemaakt.');
    const task:Job={owner:account.id,controller:new AbortController(),state:'preparing',completed:0,total:0,updated:Date.now()};
    jobs.set(path,task);job=task;
    building.add(account.id);building.add(path);
    void (async()=>{
      try{
        if(cached)await rm(path,{force:true});
        await prepareArchive(path,trip,account,task);
        task.state='ready';
      }catch(error){
        task.state=task.controller.signal.aborted?'cancelled':'failed';
        task.error=task.state==='cancelled'?undefined:error instanceof HttpError?error.message:'Het archief kon niet worden gemaakt.';
      }finally{
        task.updated=Date.now();building.delete(account.id);building.delete(path);
      }
    })();
  }
  if(method==='DELETE'&&job?.state==='preparing'){
    need(job.owner===account.id,403,'Alleen degene die het archief heeft aangevraagd kan de voorbereiding stoppen.');
    job.controller.abort();
  }
  return {state:job?.state==='ready'?'idle':job?.state??'idle',completed:job?.completed??0,total:job?.total??0,error:job?.error,cancellable:job?.state==='preparing'&&job.owner===account.id};
}

function byteRange(header:string|undefined,size:number){
  if(!header)return undefined;
  const match=header.match(/^bytes=(\d*)-(\d*)$/u);
  if(!match||(!match[1]&&!match[2]))return null;
  const start=match[1]?Number(match[1]):Math.max(0,size-Number(match[2]));
  const end=match[1]&&match[2]?Math.min(size-1,Number(match[2])):size-1;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start>=size||start>end)return null;
  return {start,end};
}

export async function streamExport(req:IncomingMessage,res:ServerResponse,trip:Trip,account:Account,revision:string|null){
  if(revision!==null)need(revision===String(trip.revision),409,'De reis is gewijzigd. Start een nieuwe download.');
  await mkdir(directory,{recursive:true,mode:0o700});
  await pruneExports();
  const path=pathFor(trip);
  let info=await stat(path).catch(()=>undefined);
  if(!info||Date.now()-info.mtimeMs>=retention){
    need(!building.has(account.id)&&!building.has(path)&&building.size<8,429,'Er wordt al een reisarchief gemaakt. Probeer het zo opnieuw.');
    building.add(account.id);building.add(path);
    try{
      if(info)await rm(path,{force:true});
      await prepareArchive(path,trip,account);
      info=await stat(path);
    }finally{building.delete(account.id);building.delete(path);}
  }
  await authorized(trip,account);
  if(res.destroyed)return;
  const etag='"'+keyFor(trip.id,String(trip.revision),String(info.mtimeMs),String(info.size))+'"';
  const range=byteRange(!req.headers['if-range']||req.headers['if-range']===etag?req.headers.range:undefined,info.size);
  res.setHeader('Accept-Ranges','bytes');
  res.setHeader('ETag',etag);
  if(range===null){
    res.setHeader('Content-Range','bytes */'+info.size);
    throw new HttpError(416,'Dit downloadbereik is ongeldig.');
  }
  const filename=trip.title.replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'')||'Travel360';
  const headers:Record<string,string|number>={
    'Content-Type':'application/zip','Content-Disposition':`attachment; filename="${filename}.travel360"`,
    'Content-Length':range?range.end-range.start+1:info.size,
  };
  if(range)headers['Content-Range']=`bytes ${range.start}-${range.end}/${info.size}`;
  res.writeHead(range?206:200,headers);
  if(req.method==='HEAD'){res.end();return;}
  await pipeline(createReadStream(path,range??{}),res);
}
