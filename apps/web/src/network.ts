export type UploadPolicy='wifi'|'all';
type Connection=EventTarget&{type?:string;saveData?:boolean;effectiveType?:string};
export const connection=()=> (navigator as Navigator&{connection?:Connection}).connection;
export function mayUpload(policy:UploadPolicy,type:string|undefined,online:boolean){
  return online&&(policy==='all'||type==='wifi'||type==='ethernet'||!type||type==='unknown');
}
export function uploadAllowed(policy:UploadPolicy){
  const native=typeof window!=='undefined'?(window as Window&{travel360NetworkType?:string}).travel360NetworkType:undefined;
  return mayUpload(policy,native??connection()?.type,navigator.onLine&&native!=='none');
}
