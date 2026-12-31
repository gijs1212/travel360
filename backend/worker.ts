import {spawn} from 'node:child_process';
import {createReadStream,createWriteStream,openAsBlob} from 'node:fs';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Readable} from 'node:stream';
import type {ReadableStream as NodeReadableStream} from 'node:stream/web';
import {pipeline} from 'node:stream/promises';
import {available,HttpError,keyFor,list,put,upstream,type Row} from './appwrite.ts';
import type {Rendition,Upload} from './access.ts';
import {fileExt,originalBucket,playbackBucket,serveLogical,sha,writeLogicalChunk,deleteLogical,needsSplit,maxChunk} from './media.ts';

const tools={ffmpeg:process.env.FFMPEG||'ffmpeg',ffprobe:process.env.FFPROBE||'ffprobe'};
let stopping=false;
process.on('SIGINT',()=>{stopping=true;});
process.on('SIGTERM',()=>{stopping=true;});
const size=maxChunk;
const heartbeatMs=10000;
const interruptedAfterMs=45000;

function command(executable:string,args:string[],timeout:number){
  return new Promise<string>((resolve,reject)=>{
    const task=spawn(executable,args,{windowsHide:true,stdio:['ignore','pipe','ignore'],signal:AbortSignal.timeout(timeout)});
    let output='';
    task.stdout.setEncoding('utf8');
    task.stdout.on('data',data=>{if(output.length<512*1024)output+=data;});
    task.on('error',reject);
    task.on('close',code=>code===0?resolve(output):reject(new Error('Mediaverwerking is mislukt.')));
  });
}
async function set(item:Row<Upload>,value:Upload,state:string=value.state){
  await put('uploads',item.$id,value,{scope:item.scope,actor:item.actor,state});
}
async function upload(id:string,mime:string,path:string,split=false,replace=true){
  const blob=await openAsBlob(path);
  const integrity=await sha(blob.stream());
  if(replace)await deleteLogical(playbackBucket,id,blob.size,split);
  try{
    for(let offset=0;offset<blob.size;offset+=size){
      const data=new Uint8Array(await blob.slice(offset,offset+size).arrayBuffer());
      await writeLogicalChunk(playbackBucket,id,mime,data,offset,blob.size,split);
    }
  }catch(error){await deleteLogical(playbackBucket,id,blob.size,split).catch(()=>{});throw error;}
  return integrity;
}
async function adaptiveVideo(id:string,input:string,dir:string):Promise<Rendition[]>{
  const profiles=[{name:'low',width:640,bitrate:720},{name:'high',width:1280,bitrate:2200}];
  const renditions:Rendition[]=[];
  for(const profile of profiles){
    const playlist=join(dir,profile.name+'.m3u8');
    await command(tools.ffmpeg,['-hide_banner','-v','error','-nostdin','-protocol_whitelist','file,pipe',
      '-threads','2','-i',input,'-map','0:v:0','-map','0:a:0?','-map_metadata','-1',
      '-vf',"scale='min("+profile.width+",iw)':-2",'-c:v','libx264','-preset','veryfast','-threads','2','-b:v',profile.bitrate+'k',
      '-maxrate',Math.round(profile.bitrate*1.15)+'k','-bufsize',profile.bitrate*2+'k','-pix_fmt','yuv420p',
      '-c:a','aac','-b:a','96k','-force_key_frames','expr:gte(t,n_forced*6)','-f','hls','-hls_time','6',
      '-hls_playlist_type','vod','-hls_flags','independent_segments','-hls_segment_filename',join(dir,profile.name+'-%05d.ts'),playlist],6*60*1000);
    const raw=await readFile(playlist,'utf8');
    const segments=raw.split(/\r?\n/).filter(line=>line.length&&!line.startsWith('#'));
    if(!segments.length||segments.length>110||segments.some(name=>!new RegExp('^'+profile.name+'-[0-9]{5}\\.ts$').test(name)))
      throw new Error('Ongeldige afspeellijst.');
    for(const segment of segments)await upload(keyFor(id,segment),'video/mp2t',join(dir,segment));
    renditions.push({name:profile.name,bandwidth:Math.ceil((profile.bitrate*1.15+96)*1000),segments,playlist:raw});
  }
  return renditions;
}
async function finishAdaptive(item:Row<Upload>,current:Upload,input:string,dir:string){
  let renditions:Rendition[]|undefined;
  try{renditions=await adaptiveVideo(item.$id,input,dir);}
  catch{console.error('Adaptieve variant niet beschikbaar: '+item.$id);}
  await set(item,{...current,renditions,updatedAt:new Date().toISOString()});
}
async function resumeAdaptive(item:Row<Upload>){
  const dir=await mkdtemp(join(tmpdir(),'travel360-hls-'));
  try{
    const variantId=item.value.variantId;
    if(!variantId)throw new Error('Geen afspeelvariant.');
    const input=join(dir,'ready.mp4');
    const source=await serveLogical(playbackBucket,variantId,item.value.variantBytes??0,item.value.variantSplit);
    if(!source.body)throw new Error('Geen afspeelbestand.');
    await pipeline(Readable.fromWeb(source.body as NodeReadableStream<Uint8Array>),createWriteStream(input,{flags:'wx'}));
    await finishAdaptive(item,item.value,input,dir);
  }finally{await rm(dir,{recursive:true,force:true});}
}
async function processMedia(item:Row<Upload>){
  let current:Upload={...item.value,state:'processing',updatedAt:new Date().toISOString()};
  await set(item,current);
  let heartbeat:Promise<void>|undefined;
  const timer=setInterval(()=>{
    if(heartbeat)return;
    heartbeat=set(item,{...current,updatedAt:new Date().toISOString()})
      .catch(()=>{}).finally(()=>{heartbeat=undefined;});
  },heartbeatMs);
  async function stopHeartbeat(){clearInterval(timer);await heartbeat;}
  let dir:string|undefined;
  try{
    dir=await mkdtemp(join(tmpdir(),'travel360-media-'));
    const input=join(dir,'input.'+fileExt[current.mime]);
    const original=await serveLogical(originalBucket,current.originalId,current.total,current.originalSplit);
    if(!original.body)throw new Error('Geen origineel.');
    await pipeline(Readable.fromWeb(original.body as NodeReadableStream<Uint8Array>),createWriteStream(input,{flags:'wx'}));
    const integrity=await sha(Readable.toWeb(createReadStream(input)) as ReadableStream<Uint8Array>);
    if(integrity.size!==current.total)throw new Error('Origineel onvolledig.');
    const probe=JSON.parse(await command(tools.ffprobe,['-v','error','-protocol_whitelist','file,pipe','-show_format','-show_streams','-of','json',input],30000)) as {streams:{codec_type:string;width?:number;height?:number;side_data_list?:unknown[]}[];format:{duration?:string};};
    const stream=probe.streams.find(candidate=>candidate.codec_type==='video');
    if(!stream?.width||!stream.height||stream.width*stream.height>100_000_000)throw new Error('Ongeldige media-afmetingen.');
    const video=current.mime.startsWith('video/');
    if(video&&Number(probe.format.duration??Infinity)>3*60*60)throw new Error('Video is te lang.');
    const mime=video?'video/mp4':'image/webp';
    const output=join(dir,'ready.'+fileExt[mime]);
    const options=video
      ?['-vf',"scale='min(3840,iw)':-2",'-c:v','libx264','-preset','veryfast','-crf','22','-pix_fmt','yuv420p','-map','0:a:0?','-c:a','aac','-movflags','+faststart']
      :['-vf',"scale='min(4096,iw)':-2",'-frames:v','1','-c:v','libwebp','-quality','88'];
    await command(tools.ffmpeg,['-hide_banner','-v','error','-nostdin','-protocol_whitelist','file,pipe','-threads','2','-i',input,'-map_metadata','-1','-map_chapters','-1','-map','0:v:0',...options,'-threads','2',output],15*60*1000);
    const variantId=keyFor(item.$id,'playback-v1');
    const variantBytes=(await openAsBlob(output)).size;
    const variantSplit=needsSplit(variantBytes);
    // Record the physical layout before writing so cleanup can recover from a process interruption.
    if(current.variantId&&current.variantBytes)await deleteLogical(playbackBucket,current.variantId,current.variantBytes,current.variantSplit);
    current={...current,variantId,variantBytes,variantSplit,updatedAt:new Date().toISOString()};
    await set(item,current);
    const variant=await upload(variantId,mime,output,variantSplit,false);
    const detected360=/equirectangular|spherical/i.test(JSON.stringify(probe));
    const needsHLS=video&&Number(probe.format.duration??Infinity)<=600;
    await stopHeartbeat();
    const rawDuration=Number(probe.format.duration);
    const durationSeconds=video&&Number.isFinite(rawDuration)&&rawDuration>0?rawDuration:undefined;
    current={...current,state:'ready',processingAttempts:undefined,processingRetryAt:undefined,updatedAt:new Date().toISOString(),variantId,variantMime:mime,variantSha:variant.sha256,variantBytes:variant.size,sourceSha:integrity.sha256,detected360,durationSeconds};
    await set(item,current,needsHLS?'adaptive':'ready');
    if(needsHLS)await finishAdaptive(item,current,output,dir);
  }catch(error){
    await stopHeartbeat();
    if(current.state!=='ready'){
      const attempts=(current.processingAttempts??0)+1;
      const retry=error instanceof HttpError&&(error.status===429||error.status>=500)&&attempts<=5;
      await set(item,{...current,state:retry?'queued':'failed',processingAttempts:attempts,
        processingRetryAt:retry?Date.now()+Math.min(120000,5000*2**(attempts-1)):undefined,updatedAt:new Date().toISOString()});
    }
    console.error('Mediataak mislukt: '+item.$id);
  }finally{if(dir)await rm(dir,{recursive:true,force:true});}
}

if(!available)throw new Error('Configureer een geïsoleerd Appwrite-project voor de worker.');
console.log('Travel360-mediaworker is gestart. Gebruik één worker per ontwikkelproject.');
const reportHealth=()=>void put('settings',keyFor('worker-heartbeat'),{at:new Date().toISOString()},
  {scope:'system',actor:'worker',state:'heartbeat'}).catch(()=>{});
reportHealth();
const healthTimer=setInterval(reportHealth,30000);healthTimer.unref();
while(!stopping){
  try{
    const interrupted=await list<Upload>('uploads',{state:'processing'},10,undefined,'oldest');
    const queued=await list<Upload>('uploads',{state:'queued'},10,undefined,'oldest');
    const task=interrupted.find(item=>Date.now()-Date.parse(item.value.updatedAt)>interruptedAfterMs)??
      queued.find(item=>!item.value.processingRetryAt||item.value.processingRetryAt<=Date.now())??
      (await list<Upload>('uploads',{state:'adaptive'},1,undefined,'oldest'))[0];
    if(task){
      if(task.state==='adaptive')await resumeAdaptive(task);
      else await processMedia(task);
      continue;
    }
  }catch{console.error('Verwerking tijdelijk niet beschikbaar.');}
  await new Promise(resolve=>setTimeout(resolve,5000));
}

