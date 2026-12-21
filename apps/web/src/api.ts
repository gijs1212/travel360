import {requestSignal} from './request-signal.ts';
import type {Trip} from '../../../packages/domain.ts';
import type {Progress} from '../../../packages/story.ts';
export type Account={id:string;name:string;email:string;verified:boolean;admin?:boolean};
export type Comment={id:string;authorId:string;author:string;body:string;parentId?:string;createdAt:string;editedAt?:string;removed?:boolean;likes:number;liked:boolean};
export type Feed={trips:Trip[];progress:Progress;mapStyle?:string;configured?:boolean};
export class ApiError extends Error{
  status:number;
  constructor(status:number,message:string){super(message);this.status=status;}
}

export async function api<T>(path:string,method='GET',body?:unknown):Promise<T>{
  if(typeof navigator!=='undefined'&&navigator.onLine===false)throw new ApiError(503,'Je bent offline.');
  const timedRead=(path.startsWith('/tv/')&&!(path==='/tv/movie'&&method==='POST'))||path.startsWith('/watch/')||method==='GET'&&(path==='/feed'||path==='/trips/mine'||path.endsWith('/live-map')||path.endsWith('/gps-recorder')||path==='/account'||path==='/account/profile'||path.startsWith('/profiles/')||path.startsWith('/notifications'));
  let response:Response,data;
  try{
    response=await fetch('/api/v1'+path,{method,headers:body===undefined?undefined:{'Content-Type':'application/json'},
      body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal:timedRead?requestSignal(12000):undefined});
    if(!response.headers.get('content-type')?.includes('application/json')){
      const message=response.status===404||response.ok?'De website bereikt de Travel360-API op dit adres niet.':'De Travel360-server is tijdelijk niet bereikbaar.';
      throw new ApiError(502,message);
    }
    data=await response.json();
  }catch(error){
    if(error instanceof ApiError)throw error;
    throw new ApiError(503,'De Travel360-server is tijdelijk niet bereikbaar.');
  }
  if(!response.ok){
    if(response.status===401&&typeof window!=='undefined')window.dispatchEvent(new Event('travel360-session-expired'));
    throw new ApiError(response.status,typeof data?.error==='string'?data.error:'De aanvraag is niet gelukt.');
  }
  return data as T;
}
export const assetURL=(tripId:string,assetId:string)=>'/api/v1/trips/'+tripId+'/assets/'+assetId;

