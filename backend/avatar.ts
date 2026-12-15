import {spawn} from 'node:child_process';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {keyFor,need} from './appwrite.ts';
import {playbackBucket,writeChunk} from './media.ts';
export async function makeAvatar(uid:string,data:Uint8Array,mime:string){
  need(['image/jpeg','image/png','image/webp'].includes(mime),415,'Gebruik JPEG, PNG of WebP.');
  const dir=await mkdtemp(join(tmpdir(),'travel360-avatar-'));
  try{
    const input=join(dir,'input'),output=join(dir,'avatar.webp');
    await writeFile(input,data);
    await new Promise<void>((resolve,reject)=>{
      const task=spawn(process.env.FFMPEG||'ffmpeg',['-hide_banner','-v','error','-nostdin','-protocol_whitelist','file,pipe',
        '-max_alloc','67108864','-threads','1','-i',input,'-map_metadata','-1','-vf','scale=256:256:force_original_aspect_ratio=increase,crop=256:256','-frames:v','1','-c:v','libwebp','-quality','85',output],
        {windowsHide:true,stdio:'ignore',signal:AbortSignal.timeout(20000)});
      task.on('error',reject);task.on('close',code=>code===0?resolve():reject(new Error('Deze afbeelding kan niet worden verwerkt.')));
    });
    const blob=Uint8Array.from(await readFile(output));
    const id=keyFor(uid,'avatar',crypto.randomUUID());
    await writeChunk(playbackBucket,id,'image/webp',blob,0,blob.length);
    return id;
  }finally{await rm(dir,{recursive:true,force:true});}
}
