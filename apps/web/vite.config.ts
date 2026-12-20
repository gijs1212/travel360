import {defineConfig,type UserConfig} from 'vite';
import {fileURLToPath} from 'node:url';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {build} from 'esbuild';
const out=new URL('../../dist/web/',import.meta.url);
export default defineConfig(async ({isPreview}):Promise<UserConfig>=>{
  const cert=process.env.TRAVEL360_PREVIEW_CERT;
  const key=process.env.TRAVEL360_PREVIEW_KEY;
  if(isPreview&&!!cert!==!!key)throw new Error('Gebruik zowel TRAVEL360_PREVIEW_CERT als TRAVEL360_PREVIEW_KEY.');
  const https=isPreview&&cert&&key?{cert:await readFile(cert),key:await readFile(key)}:undefined;
  return {
    root:fileURLToPath(new URL('.',import.meta.url)),
    server:{fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]},proxy:{'/api':{target:'http://127.0.0.1:8787'}}},
    preview:{https,proxy:https?{}:undefined},
    build:{outDir:'../../dist/web',emptyOutDir:true},
    plugins:[{name:'travel360-offline-shell',apply:'build',async closeBundle(){
      const assets=(await readdir(new URL('assets/',out))).map(name=>'/assets/'+name);
      const worker=await build({entryPoints:[fileURLToPath(new URL('./src/outbox-worker.ts',import.meta.url))],bundle:true,format:'iife',target:'es2022',write:false});
      const workerName='outbox-'+createHash('sha256').update(worker.outputFiles[0].contents).digest('hex').slice(0,12)+'.js';
      await writeFile(new URL('assets/'+workerName,out),worker.outputFiles[0].contents);
      const serviceWorker=new URL('sw.js',out);
      const source=await readFile(serviceWorker,'utf8');
      const version=createHash('sha256').update(assets.join('\n')).update(workerName).update(source).digest('hex').slice(0,12);
      await writeFile(serviceWorker,`importScripts('/assets/${workerName}');\n`+source.replace('travel360-shell-v2','travel360-shell-'+version)
        .replace("['/','/icon.svg','/manifest.webmanifest']",JSON.stringify(['/','/icon.svg','/icon-192.png','/icon-512.png','/manifest.webmanifest',...assets,'/assets/'+workerName])));
    }}],
  };
});

