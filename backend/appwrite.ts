import {createHash} from 'node:crypto';

export const database=process.env.APPWRITE_DATABASE_ID||'travel360';
export const endpoint=process.env.APPWRITE_ENDPOINT?.replace(/\/+$/,'');
const project=process.env.APPWRITE_PROJECT_ID;
export const available=!!(endpoint&&project&&process.env.APPWRITE_API_KEY);
export const isolatedDevelopment=!!endpoint&&/^http:\/\/(localhost|127\.0\.0\.1):\d+\/v1$/u.test(endpoint)&&project!=='6b1f0f530004e3c1b4c9';
export const tableNames=['trips','guards','profiles','relationships','invitations','comments','likes','progress','uploads','gps','reports','notifications','settings','favorites','audit','exports'] as const;
export type Table=typeof tableNames[number];
export type Row<T>={$id:string;scope:string;actor:string;state:string;value:T;$createdAt:string;$updatedAt:string};
type RawRow=Omit<Row<unknown>,'value'>&{data:string};
export class HttpError extends Error{
  status:number;
  constructor(status:number,message:string){super(message);this.status=status;}
}
type Auth={key?:boolean|string;session?:string};
export function keyFor(...parts:string[]){
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0,36);
}
export function need(value:unknown,status:number,message:string):asserts value {
  if(!value) throw new HttpError(status,message);
}
export async function upstream(path:string,options:RequestInit={},auth:Auth={key:true}){
  if(!endpoint||!project)throw new HttpError(503,'De Appwrite-verbinding is niet ingesteld.');
  const headers=new Headers(options.headers);
  headers.set('X-Appwrite-Project',project);
  if(auth.session)headers.set('X-Appwrite-Session',auth.session);
  if(auth.key){
    const secret=auth.key===true?process.env.APPWRITE_API_KEY:auth.key;
    if(!secret)throw new HttpError(503,'De Appwrite-serverconfiguratie ontbreekt.');
    headers.set('X-Appwrite-Key',secret);
  }
  let response:Response;
  try{response=await fetch((process.env.APPWRITE_INTERNAL_ENDPOINT?.replace(/\/+$/,'')||endpoint)+path,{...options,headers,signal:options.signal??AbortSignal.timeout(20000),redirect:'error'});}
  catch{throw new HttpError(503,'Appwrite is tijdelijk niet bereikbaar.');}
  if(!response.ok){
    let detail='';
    try{const data=await response.json();detail=typeof data.type==='string'?data.type:'';}catch{/* Appwrite may return proxy errors. */}
    throw new HttpError(response.status,({400:'De gegevens zijn ongeldig.',401:'Log in om verder te gaan.',403:'Je hebt geen toegang.',404:'Dit onderdeel bestaat niet.',409:'Dit onderdeel is al gewijzigd.',429:'Te veel verzoeken. Probeer het later.'} as Record<number,string>)[response.status]??'De Appwrite-bewerking is mislukt.'+(detail?' ('+detail+')':''));
  }
  return response;
}
export async function call<T>(path:string,method='GET',body?:unknown,auth:Auth={key:true}):Promise<T>{
  const response=await upstream(path,{method,headers:body===undefined?undefined:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body)},auth);
  return response.status===204?undefined as T:await response.json() as T;
}
const rowPath=(table:Table)=>'/tablesdb/'+database+'/tables/'+table+'/rows';
const parsed=<T>(row:RawRow):Row<T>=>({...row,value:JSON.parse(row.data) as T});
export async function row<T>(table:Table,id:string,transactionId?:string):Promise<Row<T>|undefined>{
  try{return parsed<T>(await call(rowPath(table)+'/'+id+(transactionId?'?transactionId='+transactionId:'')));}
  catch(error){if(error instanceof HttpError&&error.status===404)return;throw error;}
}
export async function list<T>(table:Table,fields:Partial<Pick<Row<T>,'scope'|'actor'|'state'>>={},limit=100,cursor?:string,sort?:'newest'|'oldest'|'updated'){
  const params=new URLSearchParams();
  for(const [attribute,value] of Object.entries(fields))params.append('queries[]',JSON.stringify({method:'equal',attribute,values:[value]}));
  if(sort)params.append('queries[]',JSON.stringify({method:sort==='oldest'?'orderAsc':'orderDesc',attribute:sort==='updated'?'$updatedAt':'$createdAt'}));
  params.append('queries[]',JSON.stringify({method:'limit',values:[limit]}));
  if(cursor)params.append('queries[]',JSON.stringify({method:'cursorAfter',values:[cursor]}));
  const result=await call<{rows:RawRow[]}>(rowPath(table)+'?'+params);
  return result.rows.map(item=>parsed<T>(item));
}
type Fields={scope:string;actor:string;state:string};
export async function listAll<T>(table:Table,fields:Partial<Pick<Row<T>,'scope'|'actor'|'state'>>){
  const rows:Row<T>[]=[];
  let cursor:string|undefined;
  while(true){
    const page=await list<T>(table,fields,100,cursor,'oldest');
    rows.push(...page);
    if(page.length<100)return rows;
    need(rows.length<50000,413,'Dit onderdeel bevat te veel gegevens om in één keer te verwerken.');
    cursor=page.at(-1)?.$id;
  }
}
const fields=(value:unknown,keys:Fields)=>({...keys,data:JSON.stringify(value)});
export const create=<T>(table:Table,id:string,value:T,keys:Fields,transactionId?:string)=>
  call<RawRow>(rowPath(table),'POST',{rowId:id,data:fields(value,keys),permissions:[],transactionId}).then(parsed<T>);
export const put=<T>(table:Table,id:string,value:T,keys:Fields,transactionId?:string)=>
  call<RawRow>(rowPath(table)+'/'+id,'PUT',{data:fields(value,keys),permissions:[],transactionId}).then(parsed<T>);
export const update=<T>(table:Table,id:string,value:T,keys:Fields,transactionId?:string)=>
  call<RawRow>(rowPath(table)+'/'+id,'PATCH',{data:fields(value,keys),transactionId}).then(parsed<T>);
export async function remove(table:Table,id:string,transactionId?:string){
  try{await call(rowPath(table)+'/'+id,'DELETE',transactionId?{transactionId}:undefined);}
  catch(error){if(!(error instanceof HttpError)||error.status!==404)throw error;}
}
export async function atomic<T>(fn:(id:string)=>Promise<T>){
  const tx=await call<{$id:string}>('/tablesdb/transactions','POST',{ttl:60});
  try{const result=await fn(tx.$id);await call('/tablesdb/transactions/'+tx.$id,'PATCH',{commit:true});return result;}
  catch(error){await call('/tablesdb/transactions/'+tx.$id,'PATCH',{rollback:true}).catch(()=>{});throw error;}
}

