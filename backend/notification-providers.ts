import {sign} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {z} from 'zod';

const request=async(url:string,headers:Record<string,string>,body:Record<string,unknown>|URLSearchParams)=>{
  const form=body instanceof URLSearchParams;
  return fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{
    ...headers,'Content-Type':form?'application/x-www-form-urlencoded':'application/json',
  },body:form?body:JSON.stringify(body)});
};

export async function emailDay(apiKey:string,to:string,deliveryId:string,tripId:string){
  const web=new URL(process.env.WEB_ORIGIN??'http://localhost:5173');
  const trip=new URL('/reis/'+encodeURIComponent(tripId),web);
  const settings=new URL('/instellingen',web);
  const response=await request('https://api.resend.com/emails',{
    Authorization:'Bearer '+apiKey,'Idempotency-Key':'travel360-day/'+deliveryId,
  },{
    from:process.env.RESEND_FROM??'Travel360 <meldingen@mail.travel360.gijsoverweel.nl>',
    to:[to],subject:'Een nieuwe reisdag op Travel360',
    text:`Iemand die je volgt heeft een nieuwe reisdag gepubliceerd.\n\nBekijk de reis: ${trip}\n\nPas je e-mailvoorkeur aan bij Meldingen: ${settings}`,
  });
  if(!response.ok)throw new Error('Resend HTTP '+response.status);
}

const credentials=z.object({project_id:z.string().regex(/^[a-z0-9-]+$/u),client_email:z.email(),private_key:z.string()});
const googleToken=z.object({access_token:z.string(),expires_in:z.number()});
const tokenURL='https://oauth2.googleapis.com/token';
let cached:{path:string;project:string;token:string;expires:number}|undefined;
async function authorize(path:string){
  if(cached?.path===path&&cached.expires>Date.now()+60000)return cached;
  const account=credentials.parse(JSON.parse(await readFile(path,'utf8')));
  const now=Math.floor(Date.now()/1000);
  const base64=(value:object)=>Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims=base64({alg:'RS256',typ:'JWT'})+'.'+base64({iss:account.client_email,
    scope:'https://www.googleapis.com/auth/firebase.messaging',aud:tokenURL,iat:now,exp:now+3600});
  const assertion=claims+'.'+sign('RSA-SHA256',Buffer.from(claims),account.private_key).toString('base64url');
  const response=await request(tokenURL,{},new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion}));
  if(!response.ok)throw new Error('Firebase-autorisatie HTTP '+response.status);
  const token=googleToken.parse(await response.json());
  return cached={path,project:account.project_id,token:token.access_token,expires:Date.now()+token.expires_in*1000};
}

export async function pushDay(path:string,token:string,uid:string,deliveryId:string){
  const auth=await authorize(path);
  const response=await request('https://fcm.googleapis.com/v1/projects/'+auth.project+'/messages:send',{Authorization:'Bearer '+auth.token},
    {message:{token,data:{kind:'day',uid,deliveryId},android:{priority:'HIGH',ttl:'600s'}}});
  if(response.ok)return true;
  const data=await response.json().catch(()=>undefined);
  if(data?.error?.details?.some((detail:{errorCode?:string})=>detail.errorCode==='UNREGISTERED'))return false;
  if(response.status===401)cached=undefined;
  throw new Error('Firebase HTTP '+response.status);
}
