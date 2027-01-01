import {BlobReader,BlobWriter,ZipWriter} from '@zip.js/zip.js';
import {story,type Slide} from '../../../packages/story.ts';
import type {Route,Trip} from '../../../packages/domain.ts';
import {nearLongitude,prepareRoute,routePlayback,unwrap} from '../../../packages/route.ts';
import {assetURL} from './api.ts';
import {getBlob} from './library.ts';
import {panoramaFrame} from './panorama-frame.ts';

const width=720,height=1280;

export async function media(trip:Trip,id:string,localKey?:string):Promise<Blob>{
  if(localKey){
    const blob=await getBlob(localKey,id);
    if(!blob)throw new Error('Een lokaal mediabestand ontbreekt.');
    return blob;
  }
  const response=await fetch(assetURL(trip.id,id),{cache:'no-store'});
  if(!response.ok)throw new Error('Een mediabestand is niet meer beschikbaar.');
  return response.blob();
}

export async function frame(blob:Blob,video:boolean):Promise<{image:CanvasImageSource;release:()=>void}>{
  if(!video){const image=await createImageBitmap(blob);return {image,release:()=>image.close()};}
  const url=URL.createObjectURL(blob);
  const element=document.createElement('video');element.preload='auto';element.muted=true;element.playsInline=true;element.src=url;
  try{
    await new Promise<void>((resolve,reject)=>{element.onloadeddata=()=>resolve();element.onerror=()=>reject(new Error('De video kan niet worden geopend.'));element.load();});
    if(element.duration>.1){element.currentTime=.1;await new Promise<void>((resolve,reject)=>{element.onseeked=()=>resolve();element.onerror=()=>reject(new Error('Het videobeeld kan niet worden gelezen.'));});}
    return {image:element,release:()=>{element.removeAttribute('src');element.load();URL.revokeObjectURL(url);}};
  }catch(error){URL.revokeObjectURL(url);throw error;}
}

export function lines(ctx:CanvasRenderingContext2D,text:string,x:number,y:number,maxWidth:number,lineHeight:number){
  let line='';
  for(const word of text.split(/\s+/u)){
    const next=line?line+' '+word:word;
    if(line&&ctx.measureText(next).width>maxWidth){ctx.fillText(line,x,y);y+=lineHeight;line=word;}else line=next;
  }
  if(line)ctx.fillText(line,x,y);
}

export function drawImage(ctx:CanvasRenderingContext2D,image:CanvasImageSource){
  const source=image as {width?:number;height?:number;videoWidth?:number;videoHeight?:number};
  const iw=source.videoWidth??source.width??1,ih=source.videoHeight??source.height??1;
  const available={x:44,y:150,w:632,h:940};
  const scale=Math.min(available.w/iw,available.h/ih);
  const w=iw*scale,h=ih*scale,x=available.x+(available.w-w)/2,y=available.y+(available.h-h)/2;
  ctx.save();ctx.beginPath();ctx.roundRect(x,y,w,h,22);ctx.clip();ctx.drawImage(image,x,y,w,h);ctx.restore();
}

export function drawRoute(ctx:CanvasRenderingContext2D,values:Route[],progress=1){
  const first=values[0]?.points[0]?.[0]??0;
  const routes=values.map(route=>unwrap(route.points).map(([lon,lat])=>[nearLongitude(lon,first),lat] as [number,number]));
  const points=routes.flat();
  if(!points.length)return;
  const prepared=values.map(prepareRoute),frame=routePlayback(prepared,progress);
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  for(const [lon,lat] of points){minX=Math.min(minX,lon);maxX=Math.max(maxX,lon);minY=Math.min(minY,lat);maxY=Math.max(maxY,lat);}
  const dx=Math.max(maxX-minX,.001),dy=Math.max(maxY-minY,.001);
  ctx.fillStyle='#0b111c';ctx.beginPath();ctx.roundRect(44,150,632,940,22);ctx.fill();
  const project=([lon,lat]:[number,number])=>[90+(lon-minX)/dx*540,1020-(lat-minY)/dy*790] as [number,number];
  const center=project([nearLongitude(frame.center[0],first),frame.center[1]]);
  const moving=progress<1,marker=moving?[360,620] as [number,number]:center;
  ctx.save();ctx.beginPath();ctx.roundRect(44,150,632,940,22);ctx.clip();
  if(moving)ctx.translate(marker[0]-center[0],marker[1]-center[1]);
  ctx.lineCap='round';ctx.lineJoin='round';
  function draw(track:[number,number][],color:string,lineWidth:number,dashed=false){
    ctx.strokeStyle=color;ctx.lineWidth=lineWidth;ctx.setLineDash(dashed?[10,10]:[]);ctx.beginPath();
    track.forEach((point,index)=>{const [x,y]=project(point);if(index)ctx.lineTo(x,y);else ctx.moveTo(x,y);});ctx.stroke();
  }
  routes.forEach((route,index)=>draw(route,'#405267',5,values[index].source==='estimated'));
  const visible=[...routes.slice(0,frame.segment),frame.points.map(([lon,lat])=>[nearLongitude(lon,first),lat] as [number,number])];
  visible.forEach((route,index)=>{if(values[index].source==='estimated'){draw(route,'#9aa7ad',5,true);return;}
    ctx.shadowColor='#69d9ff';ctx.shadowBlur=19;draw(route,'#63d5ff',13);ctx.shadowBlur=0;draw(route,'#b8efff',5);
  });
  ctx.restore();
  ctx.fillStyle='#63d5ff';ctx.beginPath();ctx.arc(marker[0],marker[1],20,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#fff';ctx.beginPath();ctx.arc(marker[0],marker[1],10,0,Math.PI*2);ctx.fill();
  ctx.fillStyle='#fff';ctx.font='bold 22px sans-serif';ctx.fillText(`${new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(frame.travelled/1000)} / ${new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(prepared.reduce((sum,route)=>sum+route.total,0)/1000)} km`,72,190);
}

async function render(trip:Trip,slide:Slide,localKey?:string){
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=height;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('JPG-export wordt niet ondersteund op dit apparaat.');
  ctx.fillStyle='#000';ctx.fillRect(0,0,width,height);
  if(slide.kind==='cover'&&slide.image||slide.kind==='asset'){
    const id=slide.kind==='asset'?slide.asset.id:slide.image!;
    const blob=await media(trip,id,localKey);
    const {image,release}=await frame(blob,slide.kind==='asset'&&slide.asset.type.startsWith('video'));
    try{
      const asset=slide.kind==='asset'?slide.asset:trip.coverAsset?.id===id?trip.coverAsset:trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media)).find(item=>item.id===id);
      if(asset?.type.endsWith('360')){
        const panorama=panoramaFrame(image,asset.view?.yaw);
        try{drawImage(ctx,panorama.render());}finally{panorama.close();}
      }else drawImage(ctx,image);
    }finally{release();}
  }else if(slide.kind==='route')drawRoute(ctx,slide.routes);
  else if(slide.kind==='places'){
    ctx.fillStyle='#24282b';ctx.beginPath();ctx.roundRect(44,150,632,940,22);ctx.fill();
    ctx.fillStyle='#f1eee8';ctx.font='30px sans-serif';
    slide.places.forEach((place,index)=>lines(ctx,`${index+1}. ${place.title}`,78,245+index*72,560,40));
  }
  ctx.fillStyle='#fff';ctx.font='bold 34px sans-serif';lines(ctx,slide.title,44,90,632,42);
  const body=slide.kind==='text'?slide.text:slide.kind==='cover'?slide.subtitle:slide.kind==='asset'?slide.asset.caption:'';
  if(body){ctx.font=slide.kind==='text'?'30px sans-serif':'24px sans-serif';lines(ctx,body,44,slide.kind==='text'?290:1150,632,42);}
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('JPG maken is mislukt.')),'image/jpeg',.9));
}

export async function exportJpg(trip:Trip,days:string[],localKey?:string,progress?:(done:number,total:number)=>void){
  const slides=story(trip,430,days.length?new Set(days):undefined,undefined,undefined,!days.length);
  if(!slides.length)throw new Error('Geen dia’s geselecteerd.');
  if(slides.length>300)throw new Error('Kies maximaal 300 dia’s per JPG-export.');
  const zip=new ZipWriter(new BlobWriter('application/zip'),{zip64:true,useWebWorkers:false});
  try{
    for(const [index,slide] of slides.entries()){
      const jpg=await render(trip,slide,localKey);
      await zip.add(`${String(index+1).padStart(4,'0')}-${slide.kind}.jpg`,new BlobReader(jpg),{level:0});
      progress?.(index+1,slides.length);
    }
    return await zip.close();
  }catch(error){await zip.close().catch(()=>{});throw error;}
}
