import {ApiError} from './api.ts';

// One outstanding request, bounded retry delay, and no work while offline.
export function pollNotifications<T>(load:()=>Promise<T>,received:(value:T)=>void,failed:(error:Error)=>void,interval?:number){
  let active=true,running=false,timer:number|undefined,delay=2000;
  const clear=()=>{window.clearTimeout(timer);timer=undefined;};
  const schedule=(ms:number)=>{clear();if(active&&navigator.onLine)timer=window.setTimeout(refresh,ms);};
  async function refresh(){
    clear();
    if(!active||running||!navigator.onLine||document.hidden)return;
    running=true;
    try{
      const data=await load();
      if(!active)return;
      received(data);delay=2000;
      if(interval)schedule(interval);
    }catch(error){
      if(!active||!navigator.onLine)return;
      failed(error as Error);
      if(!(error instanceof ApiError)||error.status===429||error.status>=500){
        if(error instanceof ApiError&&error.status===429)delay=60000;
        schedule(delay);delay=Math.min(delay*2,60000);
      }
    }finally{running=false;}
  }
  const foreground=()=>{if(!document.hidden&&!timer)void refresh();};
  window.addEventListener('online',refresh);
  window.addEventListener('offline',clear);
  document.addEventListener('visibilitychange',foreground);
  void refresh();
  return ()=>{active=false;clear();window.removeEventListener('online',refresh);window.removeEventListener('offline',clear);document.removeEventListener('visibilitychange',foreground);};
}
