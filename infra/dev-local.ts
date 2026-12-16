import {spawn} from 'node:child_process';
import {available,isolatedDevelopment} from '../backend/appwrite.ts';

if(!available||!isolatedDevelopment)throw new Error('Gebruik de lokale Appwrite-configuratie in work/appwrite-dev/travel360.env.');

const webEnv={...process.env};
for(const name of ['APPWRITE_API_KEY','APPWRITE_SETUP_KEY','APPWRITE_ADMIN_KEY','APPWRITE_NOTIFICATION_KEY','RESEND_API_KEY','FIREBASE_SERVICE_ACCOUNT_FILE'])delete webEnv[name];
const processes=[
  spawn(process.execPath,['--watch','--experimental-strip-types','backend/server.ts'],{stdio:'inherit'}),
  spawn(process.execPath,['node_modules/vite/bin/vite.js','--config','apps/web/vite.config.ts','--host','localhost','--strictPort'],{stdio:'inherit',env:webEnv}),
];
let stopping=false;
let worker:ReturnType<typeof spawn>|undefined;
let retry:ReturnType<typeof setTimeout>|undefined;
function startWorker(){
  worker=spawn(process.execPath,['--experimental-strip-types','backend/worker.ts'],{stdio:'inherit',env:{...webEnv,APPWRITE_API_KEY:process.env.APPWRITE_API_KEY}});
  const restart=()=>{
    if(stopping||retry)return;
    console.error('De lokale mediaworker wordt opnieuw gestart.');
    retry=setTimeout(()=>{retry=undefined;startWorker();},2500);
  };
  worker.once('exit',restart);
  worker.once('error',restart);
}
function stop(code:number){
  if(stopping)return;
  stopping=true;
  process.exitCode=code;
  clearTimeout(retry);
  worker?.kill();
  for(const child of processes)child.kill();
}
for(const child of processes){
  child.on('error',error=>{console.error(error.message);stop(1);});
  child.on('exit',code=>stop(code??1));
}
process.on('SIGINT',()=>stop(0));
process.on('SIGTERM',()=>stop(0));
startWorker();
