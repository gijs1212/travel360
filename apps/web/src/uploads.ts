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

export async function uploadFile(tripId:string,id:string,file:File,control:UploadControl){
  const path='/api/v1/trips/'+tripId+'/uploads/'+id;
  const size=5*1024*1024;
  let failures=0;
  while(true){
    await control.checkpoint();
    const state=await fetch(path,{cache:'no-store',signal:control.signal.signal});
    if(!state.ok&&state.status!==404){
      const message='De uploadstatus kon niet worden opgehaald.';
      if(state.status===429||state.status>=500)throw new TypeError(message);
      throw new Error(message);
    }
    const received=state.ok?(await state.json()).received:0;
    if(!Number.isSafeInteger(received)||received<0||received>file.size||
      (received<file.size&&received%size!==0))throw new Error('De opgeslagen upload is ongeldig.');
    control.update({name:file.name,sent:received,total:file.size});
    if(received===file.size)return;
    const part=file.slice(received,received+size);
    try{
      const response=await fetch(path,{method:'PUT',body:part,signal:control.signal.signal,headers:{
        'Content-Type':file.type,
        'Content-Range':'bytes '+received+'-'+(received+part.size-1)+'/'+file.size,
      }});
      if(!response.ok){
        if(response.status===409||response.status===429||response.status>=500)throw new TypeError('De upload is tijdelijk onderbroken.');
        throw Object.assign(new Error((await response.json()).error??'Upload mislukt.'),{permanent:true});
      }
      failures=0;
    }catch(error){
      control.signal.signal.throwIfAborted();
      if((error as {permanent?:boolean}).permanent||++failures>3)throw error;
      await new Promise<void>(resolve=>setTimeout(resolve,250*2**failures));
    }
  }
}
