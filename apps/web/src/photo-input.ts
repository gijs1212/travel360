export function isHeic(file:File){
  return /^image\/he(?:ic|if)(?:-sequence)?$/iu.test(file.type)||
    ((!file.type||file.type==='application/octet-stream')&&/\.(?:heic|heif)$/iu.test(file.name));
}

export async function heicAsJpeg(file:File){
  const image=new Image();
  const source=URL.createObjectURL(file.type.startsWith('image/')?file:file.slice(0,file.size,'image/heic'));
  try{
    image.src=source;
    await image.decode();
    const canvas=document.createElement('canvas');
    const scale=Math.min(1,4096/Math.max(image.naturalWidth,image.naturalHeight));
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
  }catch{
    throw new Error('Deze browser kan deze HEIC-foto niet openen. Kies een JPEG-bestand of probeer Safari.');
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
