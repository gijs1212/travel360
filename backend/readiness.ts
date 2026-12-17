import {available,database,HttpError,upstream} from './appwrite.ts';

type Readiness='ready'|'unconfigured'|'unreachable'|'invalid';
let cached:{status:Readiness;until:number}|undefined;
let checking:Promise<Readiness>|undefined;

async function probe():Promise<Readiness>{
  const query=new URLSearchParams({'queries[]':JSON.stringify({method:'limit',values:[1]})});
  try{
    const response=await upstream('/tablesdb/'+encodeURIComponent(database)+'/tables/trips/rows?'+query,
      {signal:AbortSignal.timeout(4500)});
    const result=await response.json();
    return Array.isArray(result?.rows)?'ready':'invalid';
  }catch(error){
    return error instanceof HttpError&&[400,401,403,404].includes(error.status)?'invalid':'unreachable';
  }
}

export async function readiness():Promise<Readiness>{
  if(!available)return 'unconfigured';
  if(cached&&cached.until>Date.now())return cached.status;
  return checking??=probe().then(status=>{
    cached={status,until:Date.now()+5000};
    return status;
  }).finally(()=>{checking=undefined;});
}
