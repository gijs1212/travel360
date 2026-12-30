import {randomBytes} from 'node:crypto';
import {execFile} from 'node:child_process';
import {createReadStream,createWriteStream} from 'node:fs';
import {copyFile,mkdtemp,rm,stat,writeFile} from 'node:fs/promises';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import type {ReadableStream as NodeReadableStream} from 'node:stream/web';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {canManage,forViewer,permitted,type Trip} from '../packages/domain.ts';
import {decorate,loadTrip,type Account,type Upload} from './access.ts';
import {HttpError,listAll,need} from './appwrite.ts';
import {fileExt,playbackBucket,rangeForParts,serveLogical} from './media.ts';

const run=promisify(execFile);
const common=['-hide_banner','-v','error','-nostdin','-protocol_whitelist','file,pipe','-filter_threads','2'];
let running=false;
const escapeMetadata=(text:string)=>text.replace(/[\r\n]/gu,' ').replace(/[\\#;=]/gu,'\\$&');

type FilmProgress={completed:number;total:number;phase:'rendering'|'finalizing'};
type MovieOptions={days?:Set<string>;photoSeconds?:number;portrait?:boolean;photos?:boolean;videos?:boolean};
async function renderMovie(trip:Trip,account:Account,yaw:number|undefined,ready:(movie:string)=>Promise<void>,publishedOnly=false,cancelled?:AbortSignal,progress?:(value:FilmProgress)=>void,options:MovieOptions={}){
  need(!running,429,'Er wordt al een MP4 gemaakt. Probeer het daarna opnieuw.');
  running=true;
  const signal=AbortSignal.any([...(cancelled?[cancelled]:[]),AbortSignal.timeout(10*60*1000)]);
  let directory:string|undefined;
  async function check(){
    signal.throwIfAborted();
    const current=await loadTrip(trip.id);
    need(permitted(current,account.id,'export'),403,'De exporttoegang is gewijzigd.');
    need(current.revision===trip.revision,409,'De reis is gewijzigd tijdens de export.');
    if(publishedOnly)need(current.published&&canManage(current,account.id),403,'De tv-toegang is gewijzigd.');
  }
  try{
    await check();
    const decorated=await decorate(trip);
    const source=publishedOnly?forViewer(decorated):decorated;
    const items=source.days.filter(day=>!options.days||options.days.has(day.id)).flatMap((day,index)=>day.activities.flatMap(activity=>activity.media.filter(asset=>asset.type.startsWith('video')?options.videos!==false:options.photos!==false).map(asset=>({asset,chapter:index,chapterTitle:day.title}))));
    const assets=items.map(item=>item.asset);
    progress?.({completed:0,total:assets.length,phase:'rendering'});
    need(assets.length>0&&assets.length<=80,400,'Een MP4-export bevat 1 tot 80 media-items.');
    need(assets.every(asset=>asset.status==='ready'),409,'Wacht totdat de media klaar zijn met verwerken.');
    const variants=new Map((await listAll<Upload>('uploads',{scope:trip.id})).map(item=>[item.value.mediaId,item.value]));
    const bytes=assets.reduce((total,asset)=>total+(variants.get(asset.id)?.variantBytes??Infinity),0);
    need(bytes<=512*1024*1024,413,'Gebruik voor deze reis de .travel360-export. De MP4-export ondersteunt maximaal 512 MiB aan bronmedia.');
    directory=await mkdtemp(join(tmpdir(),'travel360-film-'));
    const clips:string[]=[];
    const chapters:{start:number;title:string;index:number}[]=[];
    let timeline=0;
    let totalSeconds=0;
    for(const [index,{asset,chapter,chapterTitle}] of items.entries()){
      await check();
      const variant=variants.get(asset.id);
      need(variant?.variantId,409,'Een afspeelbestand ontbreekt.');
      const input=join(directory,'asset.'+fileExt[asset.mime]);
      const response=await serveLogical(playbackBucket,variant.variantId,variant.variantBytes??0,variant.variantSplit,undefined,signal);
      need(response.body,502,'Een afspeelbestand ontbreekt.');
      await pipeline(Readable.fromWeb(response.body as NodeReadableStream<Uint8Array>),createWriteStream(input,{flags:'wx'}),{signal});
      const video=asset.type.startsWith('video');
      let seconds=options.photoSeconds??4,hasAudio=false,start=0;
      if(video){
        const {stdout}=await run(process.env.FFPROBE||'ffprobe',['-v','error','-protocol_whitelist','file,pipe','-show_entries','format=duration:stream=codec_type','-of','json',input],{signal,timeout:15000});
        const probe=JSON.parse(stdout) as {format?:{duration?:string};streams?:{codec_type:string}[]};
        const duration=Number(probe.format?.duration);
        need(duration>0&&Number.isFinite(duration),409,'De speelduur van een video ontbreekt.');
        start=asset.clip?.start&&asset.clip.start<duration?asset.clip.start:0;
        const end=Math.min(duration,asset.clip?.end??duration);
        seconds=Math.max(.08,end-start);
        hasAudio=probe.streams?.some(stream=>stream.codec_type==='audio')??false;
      }
      totalSeconds+=seconds;
      need(totalSeconds<=720,413,'De MP4-export ondersteunt maximaal twaalf minuten.');
      const clipsName='clip-'+index+'.mp4';
      const turn=asset.clip?.rotation;
      const rotation=turn===90?'transpose=clock,':turn===270?'transpose=cclock,':turn===180?'hflip,vflip,':'';
      const [width,height]=options.portrait?[720,1280]:[1280,720];
      const initial=asset.type.endsWith('360')?`v360=input=equirect:output=flat:yaw=${yaw??asset.view?.yaw??0}:h_fov=95:w=${width}:h=${height},`:rotation;
      const filter=initial+`scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=25`;
      const clipPath=join(directory,clipsName);
      await run(process.env.FFMPEG||'ffmpeg',[...common,...(video?['-ss',String(start)]:['-loop','1','-framerate','25']),'-i',input,
        ...(hasAudio?[]:['-f','lavfi','-i','anullsrc=r=48000:cl=stereo']),'-map','0:v:0','-map',hasAudio?'0:a:0':'1:a:0','-vf',filter,
        '-t',String(seconds),'-c:v','libx264','-preset','veryfast','-crf','25','-threads','2','-pix_fmt','yuv420p','-af','apad','-ar','48000','-ac','2','-c:a','aac','-map_metadata','-1','-map_chapters','-1',clipPath],{signal});
      if(chapters.at(-1)?.index!==chapter)chapters.push({start:timeline,title:chapterTitle,index:chapter});
      const measured=await run(process.env.FFPROBE||'ffprobe',['-v','error','-protocol_whitelist','file,pipe','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',clipPath],{signal,timeout:15000});
      const encoded=Number(measured.stdout.trim());
      need(Number.isFinite(encoded)&&encoded>0,503,'De speelduur van de export kon niet worden vastgesteld.');
      timeline+=Math.round(encoded*1000000);
      clips.push(clipsName);
      progress?.({completed:clips.length,total:assets.length,phase:'rendering'});
      await rm(input,{force:true});
    }
    progress?.({completed:clips.length,total:assets.length,phase:'finalizing'});
    const playlist=join(directory,'clips.txt');
    await writeFile(playlist,clips.map(name=>`file '${name}'`).join('\n'));
    const metadata=join(directory,'chapters.txt');
    await writeFile(metadata,';FFMETADATA1\n'+chapters.map((chapter,index)=>
      `[CHAPTER]\nTIMEBASE=1/1000000\nSTART=${chapter.start}\nEND=${chapters[index+1]?.start??timeline}\ntitle=${escapeMetadata(chapter.title)}\n`).join(''));
    const movie=join(directory,'reis.mp4');
    await run(process.env.FFMPEG||'ffmpeg',[...common,'-f','concat','-safe','1','-i',playlist,'-f','ffmetadata','-i',metadata,
      '-map','0:v:0','-map','0:a:0','-map_metadata:g','-1','-map_chapters','1','-c','copy','-movflags','+faststart',movie],{signal});
    await check();
    await ready(movie);
  }catch(error){
    if(error instanceof HttpError)throw error;
    throw new HttpError(503,'De MP4 kon niet worden samengesteld. Probeer een kortere reis of gebruik het reisarchief.');
  }finally{
    running=false;
    if(directory)await rm(directory,{force:true,recursive:true}).catch(()=>{});
  }
}

async function withResponse<T>(res:ServerResponse,run:(signal:AbortSignal)=>Promise<T>){
  const controller=new AbortController();const close=()=>controller.abort();res.once('close',close);
  try{return await run(controller.signal);}catch(error){if(!res.destroyed)throw error;}finally{res.off('close',close);}
}
export async function exportMovie(res:ServerResponse,trip:Trip,account:Account,yaw?:number,options:MovieOptions={}){
  return withResponse(res,signal=>renderMovie(trip,account,yaw,async movie=>{
    const name=trip.title.replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'')||'Travel360';
    res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':(await stat(movie)).size,'Content-Disposition':`attachment; filename="${name}.mp4"`});
    await pipeline(createReadStream(movie),res);
  },false,signal,undefined,options));
}

type CastMovie={directory:string;path:string;tripId:string;uid:string;revision:number;expiresAt:number};
const castMovies=new Map<string,CastMovie>();
async function discardMovie(token:string){
  const entry=castMovies.get(token);
  if(!entry)return;
  castMovies.delete(token);
  await rm(entry.directory,{recursive:true,force:true}).catch(()=>{});
}
const reap=setInterval(()=>{for(const [token,entry] of castMovies)if(entry.expiresAt<=Date.now())void discardMovie(token);},60000);
reap.unref();
type FilmResult={token:string;expiresAt:number;url:string};
async function retainMovie(movie:string,trip:Trip,account:Account):Promise<FilmResult>{
  const directory=await mkdtemp(join(tmpdir(),'travel360-cast-'));
  const path=join(directory,'reis.mp4');
  try{
    await copyFile(movie,path);
    const token=randomBytes(32).toString('base64url');
    const expiresAt=Date.now()+60*60*1000;
    castMovies.set(token,{directory,path,tripId:trip.id,uid:account.id,revision:trip.revision,expiresAt});
    return {token,expiresAt,url:'/api/v1/tv/movie/'+token+'.mp4'};
  }catch(error){await rm(directory,{force:true,recursive:true});throw error;}
}
function canPrepare(trip:Trip,account:Account){
  need(trip.published&&canManage(trip,account.id),403,'Alleen een host kan een gepubliceerde reis casten.');
  need(castMovies.size<3,429,'Er worden al drie reisfilms afgespeeld. Probeer later opnieuw.');
  need(!running,429,'Er wordt al een MP4 gemaakt. Probeer het daarna opnieuw.');
}
export async function prepareCastMovie(res:ServerResponse,trip:Trip,account:Account){
  canPrepare(trip,account);
  return withResponse(res,signal=>renderMovie(trip,account,undefined,async movie=>{
    const result=await retainMovie(movie,trip,account);
    res.writeHead(201,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(result));
  },true,signal));
}
type MovieJob={uid:string;tripId:string;revision:number;expiresAt:number;controller:AbortController;progress:FilmProgress;state:'preparing'|'ready'|'failed';film?:FilmResult;error?:string};
const movieJobs=new Map<string,MovieJob>();
const reapJobs=setInterval(()=>{for(const [id,job] of movieJobs)if(job.expiresAt<=Date.now()){job.controller.abort();movieJobs.delete(id);}},60000);reapJobs.unref();
export function startMovieJob(trip:Trip,account:Account){
  canPrepare(trip,account);
  const id=randomBytes(24).toString('base64url');
  const job:MovieJob={uid:account.id,tripId:trip.id,revision:trip.revision,expiresAt:Date.now()+15*60*1000,controller:new AbortController(),progress:{completed:0,total:0,phase:'rendering'},state:'preparing'};
  movieJobs.set(id,job);
  void renderMovie(trip,account,undefined,async movie=>{
    job.film=await retainMovie(movie,trip,account);
    if(job.controller.signal.aborted){await discardMovie(job.film.token);return;}
    job.state='ready';job.expiresAt=job.film.expiresAt;
  },true,job.controller.signal,value=>{job.progress=value;}).catch(error=>{job.state='failed';job.error=error instanceof HttpError?error.message:'De reisfilm kon niet worden gemaakt.';});
  return {id};
}
export async function movieJobStatus(id:string,account:Account){
  const job=movieJobs.get(id);need(job&&job.uid===account.id&&job.expiresAt>Date.now(),404,'Deze filmtaak is niet beschikbaar.');
  const current=await loadTrip(job.tripId);need(current.published&&current.revision===job.revision&&canManage(current,account.id),409,'De reis of toegang is gewijzigd. Maak de film opnieuw.');
  return {state:job.state,...job.progress,film:job.film,error:job.error};
}
export async function cancelMovieJob(id:string,account:Account){
  const job=movieJobs.get(id);if(job?.uid!==account.id)return;
  movieJobs.delete(id);job.controller.abort();if(job.film)await discardMovie(job.film.token);
}
export async function stopCastMovie(token:string,uid:string){
  const entry=castMovies.get(token);
  if(entry&&entry.uid===uid)await discardMovie(token);
}
export async function streamCastMovie(req:IncomingMessage,res:ServerResponse,token:string){
  res.setHeader('Access-Control-Allow-Origin','*');
  res.setHeader('Access-Control-Allow-Methods','GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers','Range');
  res.setHeader('Access-Control-Expose-Headers','Content-Range, Content-Length, Accept-Ranges');
  res.setHeader('Cross-Origin-Resource-Policy','cross-origin');
  if(req.method==='OPTIONS'){res.writeHead(204);res.end();return;}
  const entry=castMovies.get(token);
  need(entry&&entry.expiresAt>Date.now(),404,'Deze reisfilm is verlopen.');
  const trip=await loadTrip(entry.tripId);
  need(trip.published&&trip.revision===entry.revision&&canManage(trip,entry.uid),404,'Deze reisfilm is niet meer beschikbaar.');
  const size=(await stat(entry.path)).size;
  let range;
  try{range=rangeForParts(req.headers.range,size);}
  catch{res.writeHead(416,{'Content-Range':'bytes */'+size});res.end();return;}
  const {start,end}=range;
  res.writeHead(req.headers.range?206:200,{'Content-Type':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes',...(req.headers.range?{'Content-Range':`bytes ${start}-${end}/${size}`}:{})});
  if(req.method==='HEAD'){res.end();return;}
  await pipeline(createReadStream(entry.path,{start,end}),res);
}
