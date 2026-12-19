import {api,ApiError} from './api.ts';
import {backgroundAllowed,queued,runJob} from './outbox.ts';
import {UploadControl} from './uploads.ts';

type SyncEvent=Event&{tag:string;waitUntil:(work:Promise<void>)=>void};
const worker=globalThis as typeof globalThis&{clients:{matchAll:()=>Promise<{postMessage:(message:unknown)=>void}[]>}};

async function publishStatus(message:unknown){
  for(const client of await worker.clients.matchAll())client.postMessage(message);
}

async function syncUploads(){
  const account=await api<{id:string}>('/account').catch(error=>{
    if(error instanceof ApiError&&error.status===401)return undefined;
    throw error;
  });
  if(!account||!navigator.locks||!await backgroundAllowed(account.id))return;
  await navigator.locks.request('travel360-upload-outbox',{ifAvailable:true},async lock=>{
    if(!lock)throw new Error('Een ander venster verwerkt de uploadwachtrij.');
    try{
      const jobs=(await queued(account.id)).filter(item=>item.state==='waiting'&&(!item.retryAt||item.retryAt<=Date.now()));
      if(!jobs.length&&(await queued(account.id)).some(item=>item.state==='waiting'))throw new Error('De upload wacht op een volgende poging.');
      for(const job of jobs){
        const allowed=async()=>await backgroundAllowed(account.id)&&(await queued(account.id)).some(item=>item.id===job.id&&item.state==='waiting');
        if(!await allowed())continue;
        await publishStatus({type:'travel360-upload-progress',uid:account.id,jobId:job.id});
        let reporting=Promise.resolve();
        const control=new UploadControl(progress=>{reporting=reporting.then(()=>publishStatus({type:'travel360-upload-progress',uid:account.id,jobId:job.id,progress})).catch(()=>{});},allowed);
        const timeout=setTimeout(()=>control.cancel(),55000);
        try{await runJob(job,control);}
        finally{
          clearTimeout(timeout);
          await reporting;
          const completed=!(await queued(account.id)).some(item=>item.id===job.id);
          await publishStatus({type:'travel360-upload-finished',uid:account.id,jobId:job.id,completed:completed?job:undefined});
        }
        if(await allowed())throw new Error('De upload staat klaar om opnieuw te proberen.');
      }
    }finally{
      for(const client of await worker.clients.matchAll())client.postMessage({type:'travel360-outbox'});
    }
  });
}

globalThis.addEventListener('sync',event=>{
  const sync=event as SyncEvent;
  if(sync.tag==='travel360-uploads')sync.waitUntil(syncUploads());
});
