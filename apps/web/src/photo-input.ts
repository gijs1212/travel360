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
