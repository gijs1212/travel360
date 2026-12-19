export type UploadPolicy='wifi'|'all';
type Connection=EventTarget&{type?:string;saveData?:boolean;effectiveType?:string};
export const connection=()=> (navigator as Navigator&{connection?:Connection}).connection;
export function mayUpload(policy:UploadPolicy,type:string|undefined,online:boolean){
  return online&&(policy==='all'||type==='wifi'||type==='ethernet'||!type||type==='unknown');
}
export function uploadAllowed(policy:UploadPolicy){
  return mayUpload(policy,connection()?.type,navigator.onLine);
}
