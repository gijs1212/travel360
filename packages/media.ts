export const mediaMimes=['image/jpeg','image/png','image/webp','video/mp4','video/quicktime','video/webm','video/x-matroska','video/x-msvideo','video/mpeg'] as const;
export type MediaMime=typeof mediaMimes[number];
export const mediaExtension:Record<MediaMime,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4','video/quicktime':'mov','video/webm':'webm','video/x-matroska':'mkv','video/x-msvideo':'avi','video/mpeg':'mpg'};
export function validSignature(bytes:Uint8Array,mime:string){
  const text=String.fromCharCode(...bytes.slice(0,16));
  switch(mime){
    case 'image/jpeg':return bytes[0]===255&&bytes[1]===216&&bytes[2]===255;
    case 'image/png':return bytes[0]===137&&text.slice(1,4)==='PNG';
    case 'image/webp':return text.startsWith('RIFF')&&text.slice(8,12)==='WEBP';
    case 'video/mp4':return text.slice(4,8)==='ftyp';
    case 'video/quicktime':return ['ftyp','moov','mdat','wide','free'].includes(text.slice(4,8));
    case 'video/webm':case 'video/x-matroska':return bytes[0]===0x1a&&bytes[1]===0x45&&bytes[2]===0xdf&&bytes[3]===0xa3;
    case 'video/x-msvideo':return text.startsWith('RIFF')&&text.slice(8,12)==='AVI ';
    case 'video/mpeg':return bytes[0]===0&&bytes[1]===0&&bytes[2]===1&&[0xba,0xb3].includes(bytes[3]);
    default:return false;
  }
}
