import {mediaMimes,validSignature,type MediaMime} from '../../../packages/media.ts';
export async function recognizeMedia(file:File){
  const extension=file.name.split('.').at(-1)?.toLowerCase();
  const types:Record<string,MediaMime>={mov:'video/quicktime',webm:'video/webm',mkv:'video/x-matroska',avi:'video/x-msvideo',mpg:'video/mpeg',mpeg:'video/mpeg',mp4:'video/mp4',m4v:'video/mp4',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp'};
  const mime=extension?types[extension]:undefined;
  if(mediaMimes.includes(file.type as MediaMime))return file;
  if(mime&&validSignature(new Uint8Array(await file.slice(0,16).arrayBuffer()),mime))return new File([file],file.name,{type:mime,lastModified:file.lastModified});
  return file;
}
export function isHeic(file:File){
  return /^image\/he(?:ic|if)(?:-sequence)?$/iu.test(file.type)||
    ((!file.type||file.type==='application/octet-stream')&&/\.(?:heic|heif)$/iu.test(file.name));
}

export function needsPhotoConversion(file:File){
  return isHeic(file)||(/^image\//i.test(file.type)&&!['image/jpeg','image/png','image/webp','image/svg+xml'].includes(file.type))||/\.(avif|bmp|gif|tiff?|heic|heif|dng|cr2|nef|arw|raf|orf|rw2)$/i.test(file.name);
}
export function isLivePhotoVideo(file:File,files:File[]){
  return /\.mov$/i.test(file.name)&&files.some(photo=>/\.(jpeg|jpg|heic|heif)$/i.test(photo.name)&&photo.name.replace(/\.[^.]+$/,'').toLowerCase()===file.name.replace(/\.[^.]+$/,'').toLowerCase());
}
export async function heicAsJpeg(file:File,maxSize=4096){
  const image=new Image();
  const source=URL.createObjectURL(file.type.startsWith('image/')?file:file.slice(0,file.size,'image/heic'));
  try{
    image.src=source;
    try{await image.decode();}
    catch(error){
      if(isHeic(file)){
        const {heicTo}=await import('heic-to');
        const jpeg=await heicTo({blob:file,type:'image/jpeg',quality:.92});
        return heicAsJpeg(new File([jpeg],file.name.replace(/\.[^.]+$/u,'')+'.jpg',{type:'image/jpeg',lastModified:file.lastModified}),maxSize);
      }
      if(/\.(tiff?)$/i.test(file.name)||file.type==='image/tiff'){
        const {default:UTIF}=await import('utif');
        const {decode,decodeImage,toRGBA8}=UTIF;
        const buffer=await file.arrayBuffer();
        const images=decode(buffer).filter(image=>Array.isArray(image.t256)&&Array.isArray(image.t257));
        const dimensions=(image:typeof images[number])=>Number((image.t256 as number[])[0])*Number((image.t257 as number[])[0]);
        const frame=images.sort((a,b)=>dimensions(b)-dimensions(a))[0];
        if(!frame||dimensions(frame)>40_000_000)throw new Error('TIFF-afbeelding is te groot of beschadigd.');
        decodeImage(buffer,frame);
        const canvas=document.createElement('canvas');canvas.width=frame.width;canvas.height=frame.height;
        try{
          canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(toRGBA8(frame)),frame.width,frame.height),0,0);
          const jpeg=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));
          if(!jpeg)throw new Error('TIFF omzetten mislukt.');
          return heicAsJpeg(new File([jpeg],file.name.replace(/\.[^.]+$/u,'')+'.jpg',{type:'image/jpeg',lastModified:file.lastModified}),maxSize);
        }finally{canvas.width=0;canvas.height=0;}
      }
      if(/\.(dng|cr2|nef|arw|raf|orf|rw2)$/i.test(file.name)){
        const {thumbnail}=await import('exifr');
        const preview=await thumbnail(file);
        if(preview&&validSignature(preview,'image/jpeg'))return heicAsJpeg(new File([new Uint8Array(preview)],file.name.replace(/\.[^.]+$/u,'')+'.jpg',{type:'image/jpeg',lastModified:file.lastModified}),maxSize);
        throw new Error('RAW-bestand bevat geen leesbare JPEG-voorvertoning.');
      }
      throw error;
    }
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,maxSize/Math.max(image.naturalWidth,image.naturalHeight));
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const context=canvas.getContext('2d',{alpha:false});
    if(!context)throw new Error('Afbeelding verwerken mislukt.');
    try{
      context.drawImage(image,0,0,canvas.width,canvas.height);
      const jpeg=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/jpeg',.92));
      if(!jpeg||jpeg.type!=='image/jpeg')throw new Error('JPEG maken mislukt.');
      return new File([jpeg],file.name.replace(/\.[^.]+$/u,'')+'.jpg',{type:jpeg.type,lastModified:file.lastModified});
    }finally{canvas.width=0;canvas.height=0;}
  }catch(error){
    if(/\.(dng|cr2|nef|arw|raf|orf|rw2)$/i.test(file.name))throw new Error('Dit RAW-bestand bevat geen bruikbare JPEG-voorvertoning. Exporteer het als JPEG.');
    throw new Error('Deze foto kan niet worden omgezet. Kies JPEG, PNG of WebP.');
  }finally{URL.revokeObjectURL(source);}
}

export async function detectMedia(file:File):Promise<'photo'|'photo360'|'video'|'video360'>{
  const video=file.type.startsWith('video/');
  const sample=await Promise.all([file.slice(0,512*1024).text(),file.slice(-512*1024).text()]);
  if(sample.some(text=>/equirectangular|GPano:ProjectionType|sv3d/i.test(text)))return video?'video360':'photo360';
  const url=URL.createObjectURL(file);
  try{
    const dimensions=await new Promise<[number,number]>(resolve=>{
      const element=video?document.createElement('video'):new Image();
      const done=(value:[number,number])=>{clearTimeout(timer);resolve(value);};
      const timer=setTimeout(()=>done([0,0]),3000);
      element.onerror=()=>done([0,0]);
      if(element instanceof HTMLVideoElement){
        element.preload='metadata';element.onloadedmetadata=()=>done([element.videoWidth,element.videoHeight]);
      }else element.onload=()=>done([element.naturalWidth,element.naturalHeight]);
      element.src=url;
    });
    const spherical=dimensions[1]>0&&Math.abs(dimensions[0]/dimensions[1]-2)<0.015;
    return video?(spherical?'video360':'video'):(spherical?'photo360':'photo');
  }finally{URL.revokeObjectURL(url);}
}
