import {requestSignal} from './request-signal.ts';
export type UploadStatus={name:string;sent:number;total:number;paused:boolean;batch?:{sent:number;total:number;index:number;count:number}};

export class UploadControl {
  private paused=false;
  private resume: (()=>void)|undefined;
  readonly signal=new AbortController();
  private report:(status:UploadStatus)=>void;
  private stillAllowed?:()=>Promise<boolean>;
  private batch?:{sent:number;total:number;index:number;count:number};
  constructor(report:(status:UploadStatus)=>void,stillAllowed?:()=>Promise<boolean>){this.report=report;this.stillAllowed=stillAllowed;}
  status:UploadStatus={name:'',sent:0,total:0,paused:false};
  beginFile(sent:number,total:number,index:number,count:number){this.batch={sent,total,index,count};}
  update(value:Omit<UploadStatus,'paused'|'batch'>){
    this.status={...value,paused:this.paused,batch:this.batch?{...this.batch,sent:Math.min(this.batch.total,this.batch.sent+value.sent)}:undefined};
    this.report(this.status);
  }
  toggle(){
    this.paused=!this.paused;
    this.status={...this.status,paused:this.paused};
    this.report(this.status);
    if(!this.paused){this.resume?.();this.resume=undefined;}
  }
  cancel(){
    this.signal.abort();
    this.resume?.();
    this.resume=undefined;
  }
  async checkpoint(){
    if(this.paused&&!this.signal.signal.aborted)await new Promise<void>(resolve=>{this.resume=resolve;});
    if(this.stillAllowed&&!await this.stillAllowed())this.cancel();
    this.signal.signal.throwIfAborted();
  }
}

function temporaryStatus(status:number){return status===408||status===409||status===425||status===429||status>=500;}
async function uploadError(response:Response){
  const data=await response.json().catch(()=>undefined);
  const message=response.status===413?'Het bestand of uploaddeel is te groot voor de server.':response.status===401?'Log opnieuw in om je upload te hervatten.':typeof data?.error==='string'?data.error:'Upload mislukt (HTTP '+response.status+').';
  if(temporaryStatus(response.status))return new TypeError(message);
  return new Error(message);
}
function delay(ms:number,signal:AbortSignal){
  return new Promise<void>((resolve,reject)=>{
    const abort=()=>{clearTimeout(timer);reject(signal.reason);};
    const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);
    signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();
  });
}
export async function uploadFile(tripId:string,id:string,file:File,control:UploadControl){
  const path='/api/v1/trips/'+tripId+'/uploads/'+id;
  const size=5*1024*1024;
  let failures=0;
  let received:number|undefined;
  function validOffset(offset:unknown){
    if(typeof offset!=='number'||!Number.isSafeInteger(offset)||offset<0||offset>file.size||(offset<file.size&&offset%size!==0))throw new Error('De opgeslagen upload is ongeldig.');
    return offset;
  }
  while(true){
    await control.checkpoint();
    try{
      if(received===undefined){
        const state=await fetch(path,{cache:'no-store',signal:requestSignal(30000,control.signal.signal)});
        if(!state.ok&&state.status!==404)throw await uploadError(state);
        received=state.ok?validOffset((await state.json()).received):0;
      }
      control.update({name:file.name,sent:received,total:file.size});
      if(received===file.size)return;
      const part=file.slice(received,received+size);
      const response=await fetch(path,{method:'PUT',body:part,signal:requestSignal(180000,control.signal.signal),headers:{
        'Content-Type':file.type,'Content-Range':'bytes '+received+'-'+(received+part.size-1)+'/'+file.size,
      }});
      if(!response.ok)throw await uploadError(response);
      const confirmed=validOffset((await response.json()).received);
      if(confirmed<received+part.size)throw new TypeError('Het uploaddeel is nog niet bevestigd.');
      received=confirmed;
      failures=0;
    }catch(error){
      control.signal.signal.throwIfAborted();
      const transient=error instanceof TypeError||(error instanceof DOMException&&error.name==='TimeoutError')||error instanceof SyntaxError;
      if(!transient)throw error;
      received=undefined;
      if(++failures>4)throw new TypeError('De verbinding is onderbroken. Je bestanden blijven opgeslagen en worden opnieuw geprobeerd.');
      await delay(Math.min(8000,500*2**(failures-1)),control.signal.signal);
    }
  }
}
