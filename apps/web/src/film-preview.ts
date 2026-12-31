import type {Trip} from '../../../packages/domain.ts';
import type {FilmScene} from '../../../packages/film.ts';
import {drawImage,drawRoute,frame,lines,media} from './export-jpg.ts';
import {panoramaFrame} from './panorama-frame.ts';

export async function filmPreview(trip:Trip,scene:FilmScene,localKey?:string){
  const canvas=document.createElement('canvas');canvas.width=720;canvas.height=1280;
  const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Voorbeeld wordt op dit apparaat niet ondersteund.');
  ctx.fillStyle='#000';ctx.fillRect(0,0,720,1280);
  if(scene.asset){
    const blob=await media(trip,scene.asset.id,localKey);
    const source=await frame(blob,scene.asset.type.startsWith('video'));
    try{
      if(scene.asset.type.endsWith('360')){
        const panorama=panoramaFrame(source.image,scene.asset.view?.yaw);
        try{drawImage(ctx,panorama.render());}finally{panorama.close();}
      }else drawImage(ctx,source.image);
    }finally{source.release();}
  }else if(scene.routes?.length)drawRoute(ctx,scene.routes);
  if(scene.card){
    ctx.fillStyle='#fff';ctx.font=scene.asset?'bold 30px sans-serif':'bold 38px sans-serif';
    lines(ctx,scene.card,48,scene.asset?1160:245,624,52);
  }
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(new Error('Voorbeeld maken is mislukt.')),'image/jpeg',.9));
}
