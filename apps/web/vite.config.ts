import {defineConfig} from 'vite';
import {fileURLToPath} from 'node:url';
import {readFile,readdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const out=new URL('../../dist/web/',import.meta.url);
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  server:{fs:{allow:[fileURLToPath(new URL('../..',import.meta.url))]},proxy:{'/api':{target:'http://127.0.0.1:8787'}}},
  build:{outDir:'../../dist/web',emptyOutDir:true},
  plugins:[{name:'travel360-offline-shell',apply:'build',async closeBundle(){
    const assets=(await readdir(new URL('assets/',out))).map(name=>'/assets/'+name);
    const version=createHash('sha256').update(assets.join('\n')).digest('hex').slice(0,12);
    const serviceWorker=new URL('sw.js',out);
    const source=await readFile(serviceWorker,'utf8');
    await writeFile(serviceWorker,source.replace('travel360-shell-v2','travel360-shell-'+version)
      .replace("['/','/icon.svg','/manifest.webmanifest']",JSON.stringify(['/','/icon.svg','/icon-192.png','/icon-512.png','/manifest.webmanifest',...assets])));
  }}],
});

