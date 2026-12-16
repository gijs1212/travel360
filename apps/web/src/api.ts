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
  const response=await fetch('/api/v1'+path,{method,headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store'});
  if(!response.headers.get('content-type')?.includes('application/json')) throw new ApiError(502,'De Travel360-server is niet bereikbaar.');
  const data=await response.json();
  if(!response.ok){
    if(response.status===401&&typeof window!=='undefined')window.dispatchEvent(new Event('travel360-session-expired'));
    throw new ApiError(response.status,data.error??'De aanvraag is niet gelukt.');
  }
  return data as T;
}
export const assetURL=(tripId:string,assetId:string)=>'/api/v1/trips/'+tripId+'/assets/'+assetId;

