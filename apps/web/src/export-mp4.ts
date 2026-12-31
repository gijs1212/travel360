import type {Trip} from '../../../packages/domain.ts';
import {filmSceneSeconds,type FilmScene} from '../../../packages/film.ts';
import {drawImage,drawRoute,lines,media} from './export-jpg.ts';
import {filmPreview} from './film-preview.ts';
import {panoramaFrame} from './panorama-frame.ts';

const wait=(milliseconds:number)=>new Promise(resolve=>setTimeout(resolve,milliseconds));
const compatibleMp4='video/mp4;codecs="avc1.42E01E,mp4a.40.2"';

export async function exportOfflineMp4(trip:Trip,scenes:FilmScene[],localKey:string,photoSeconds:number,progress:(done:number,total:number)=>void,signal:AbortSignal){
  if(!scenes.length||scenes.length>160||scenes.filter(scene=>scene.asset).length>80||scenes.reduce((sum,scene)=>sum+filmSceneSeconds(scene,photoSeconds),0)>720)
    throw new Error('Kies maximaal 160 dia’s, 80 media-items en 12 minuten.');
  if(!window.MediaRecorder?.isTypeSupported(compatibleMp4)||!HTMLCanvasElement.prototype.captureStream)
    throw new Error('Dit apparaat kan geen compatibele MP4 in de browser maken. Gebruik een apparaat met H.264- en AAC-opname.');
  const canvas=document.createElement('canvas');canvas.width=720;canvas.height=1280;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Film maken wordt niet ondersteund op dit apparaat.');
  const audio=new AudioContext(),destination=audio.createMediaStreamDestination();
  const stream=canvas.captureStream(25);
  stream.addTrack(destination.stream.getAudioTracks()[0]);
  const recorder=new MediaRecorder(stream,{mimeType:compatibleMp4,videoBitsPerSecond:2_500_000,audioBitsPerSecond:128_000});
  const chunks:Blob[]=[];
  let failure:Error|undefined;
  const stopped=new Promise<void>((resolve,reject)=>{
    recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
    recorder.onerror=()=>{failure=new Error('De MP4-opname is mislukt.');};
    recorder.onstop=()=>failure?reject(failure):resolve();
  });
  try{
    await audio.resume();
    ctx.fillStyle='#000';ctx.fillRect(0,0,720,1280);recorder.start(1000);
    for(const [index,scene] of scenes.entries()){
      signal.throwIfAborted();
      const duration=filmSceneSeconds(scene,photoSeconds)*1000;
      if(scene.asset?.type.startsWith('video')){
        const blob=await media(trip,scene.asset.id,localKey);
        const url=URL.createObjectURL(blob),video=document.createElement('video');video.playsInline=true;video.preload='auto';video.src=url;
        try{
          await new Promise<void>((resolve,reject)=>{video.onloadedmetadata=()=>resolve();video.onerror=()=>reject(new Error('Een lokale video kan niet worden geopend.'));video.load();});
          const source=audio.createMediaElementSource(video);source.connect(destination);
          const start=scene.asset.clip?.start??0,end=Math.min(video.duration,scene.asset.clip?.end??video.duration);
          if(start>0){video.currentTime=start;await new Promise<void>(resolve=>{video.onseeked=()=>resolve();});}
          await video.play();
          const panorama=scene.asset.type==='video360'?panoramaFrame(video,scene.asset.view?.yaw):undefined;
          try{
          while(video.currentTime<end&&!video.ended){
            signal.throwIfAborted();ctx.fillStyle='#000';ctx.fillRect(0,0,720,1280);drawImage(ctx,panorama?.render()??video);
            if(scene.card){ctx.fillStyle='#fff';ctx.font='bold 30px sans-serif';lines(ctx,scene.card,48,1160,624,45);}
            await wait(40);
          }
          }finally{panorama?.close();}
          video.pause();await wait(1000);
        }finally{video.pause();video.removeAttribute('src');video.load();URL.revokeObjectURL(url);}
      }else if(scene.routes?.length){
        const start=performance.now();
        do{
          signal.throwIfAborted();const fraction=Math.min(1,(performance.now()-start)/duration);
          ctx.fillStyle='#000';ctx.fillRect(0,0,720,1280);drawRoute(ctx,scene.routes,fraction);
          if(scene.card){ctx.fillStyle='#fff';ctx.font='bold 38px sans-serif';lines(ctx,scene.card,48,245,624,52);}
          if(fraction>=1)break;await wait(40);
        }while(true);
      }else{
        const image=await createImageBitmap(await filmPreview(trip,scene,localKey));
        try{ctx.drawImage(image,0,0);const start=performance.now();while(performance.now()-start<duration){signal.throwIfAborted();await wait(80);}}finally{image.close();}
      }
      progress(index+1,scenes.length);
    }
    recorder.stop();await stopped;
    const blob=new Blob(chunks,{type:'video/mp4'});
    const header=new Uint8Array(await blob.slice(4,8).arrayBuffer());
    if(new TextDecoder().decode(header)!=='ftyp')throw new Error('De browser heeft geen geldig MP4-bestand gemaakt.');
    return blob;
  }finally{
    if(recorder.state!=='inactive'){recorder.stop();await stopped.catch(()=>{});}
    stream.getTracks().forEach(track=>track.stop());destination.stream.getTracks().forEach(track=>track.stop());await audio.close();
  }
}
