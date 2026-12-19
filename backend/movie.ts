import {execFile} from 'node:child_process';
import {createReadStream,createWriteStream} from 'node:fs';
import {mkdtemp,rm,stat,writeFile} from 'node:fs/promises';
import type {ServerResponse} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import type {ReadableStream as NodeReadableStream} from 'node:stream/web';
import {pipeline} from 'node:stream/promises';
import {promisify} from 'node:util';
import {permitted,type Trip} from '../packages/domain.ts';
import {decorate,loadTrip,type Account,type Upload} from './access.ts';
import {HttpError,listAll,need} from './appwrite.ts';
import {fileExt,playbackBucket,serveLogical} from './media.ts';

const run=promisify(execFile);
const common=['-hide_banner','-v','error','-nostdin','-protocol_whitelist','file,pipe','-filter_threads','2'];
let running=false;
const escapeMetadata=(text:string)=>text.replace(/[\r\n]/gu,' ').replace(/[\\#;=]/gu,'\\$&');

export async function exportMovie(res:ServerResponse,trip:Trip,account:Account,yaw?:number){
  need(!running,429,'Er wordt al een MP4 gemaakt. Probeer het daarna opnieuw.');
  running=true;
  const cancelled=new AbortController();
  const onClose=()=>cancelled.abort();
  res.once('close',onClose);
  const signal=AbortSignal.any([cancelled.signal,AbortSignal.timeout(10*60*1000)]);
  let directory:string|undefined;
  async function check(){
    signal.throwIfAborted();
    const current=await loadTrip(trip.id);
    need(permitted(current,account.id,'export'),403,'De exporttoegang is gewijzigd.');
    need(current.revision===trip.revision,409,'De reis is gewijzigd tijdens de export.');
  }
  try{
    await check();
    const source=await decorate(trip);
    const items=source.days.flatMap((day,index)=>day.activities.flatMap(activity=>activity.media.map(asset=>({asset,chapter:index,chapterTitle:day.title}))));
    const assets=items.map(item=>item.asset);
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
      let seconds=4,hasAudio=false,start=0;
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
      const initial=asset.type.endsWith('360')?`v360=input=equirect:output=flat:yaw=${yaw??asset.view?.yaw??0}:h_fov=95:w=1280:h=720,`:rotation;
      const filter=initial+'scale=1280:720:force_original_aspect_ratio=decrease:force_divisible_by=2,pad=1280:720:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=25';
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
      await rm(input,{force:true});
    }
    const playlist=join(directory,'clips.txt');
    await writeFile(playlist,clips.map(name=>`file '${name}'`).join('\n'));
    const metadata=join(directory,'chapters.txt');
    await writeFile(metadata,';FFMETADATA1\n'+chapters.map((chapter,index)=>
      `[CHAPTER]\nTIMEBASE=1/1000000\nSTART=${chapter.start}\nEND=${chapters[index+1]?.start??timeline}\ntitle=${escapeMetadata(chapter.title)}\n`).join(''));
    const movie=join(directory,'reis.mp4');
    await run(process.env.FFMPEG||'ffmpeg',[...common,'-f','concat','-safe','1','-i',playlist,'-f','ffmetadata','-i',metadata,
      '-map','0:v:0','-map','0:a:0','-map_metadata:g','-1','-map_chapters','1','-c','copy','-movflags','+faststart',movie],{signal});
    await check();
    const name=trip.title.replace(/[^a-zA-Z0-9_-]+/g,'-').replace(/^-+|-+$/g,'')||'Travel360';
    res.writeHead(200,{'Content-Type':'video/mp4','Content-Length':(await stat(movie)).size,'Content-Disposition':`attachment; filename="${name}.mp4"`});
    await pipeline(createReadStream(movie),res);
  }catch(error){
    if(res.destroyed)return;
    if(error instanceof HttpError)throw error;
    throw new HttpError(503,'De MP4 kon niet worden samengesteld. Probeer een kortere reis of gebruik het reisarchief.');
  }finally{
    running=false;
    res.off('close',onClose);
    if(directory)await rm(directory,{force:true,recursive:true}).catch(()=>{});
  }
}
