import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {trip as tripSchema,type Trip} from '../packages/domain.ts';
import {gpsReplayFixture} from './gps-replay-fixture.ts';

const originInput=process.env.TRAVEL360_SEED_ORIGIN;
if(!originInput||!/^https:\/\/[^/]+$/.test(originInput))throw new Error('Zet TRAVEL360_SEED_ORIGIN op het HTTPS-adres van de website.');
const origin:string=originInput;
const tripId='gps-proefrit-meetfouten-2026';
const dayId='gps-proefrit-dag';
const credentialsFile=new URL('../work/gps-replay-account.json',import.meta.url);
let cookie='';

async function request(path:string,method='GET',body?:unknown,authenticated=true){
  return fetch(origin+'/api/v1'+path,{
    method,
    headers:{Origin:origin,...(authenticated&&cookie?{Cookie:cookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body),
  });
}
async function data<T>(response:Response):Promise<T>{
  if(!response.ok){
    const body=await response.json().catch(()=>({}));
    throw new Error(`${response.status} ${response.url}: ${String(body.message??body.error??'aanvraag mislukt')}`);
  }
  return response.json() as Promise<T>;
}
const ready=await data<{state:string}>(await request('/health/ready'));
if(ready.state!=='ready')throw new Error('De API is niet gereed.');
await mkdir(new URL('../work/',import.meta.url),{recursive:true});
const credentials=await readFile(credentialsFile,'utf8').then(value=>JSON.parse(value) as {email:string;password:string}).catch(error=>{
  if(error.code!=='ENOENT')throw error;
  return undefined;
})??{email:`gps-proef-${crypto.randomUUID().slice(0,8)}@example.test`,password:crypto.randomUUID()+'Aa1!'};
await writeFile(credentialsFile,JSON.stringify(credentials,null,2),{mode:0o600});
let session=await request('/account/login','POST',credentials,false);
if(session.status===401)session=await request('/account/register','POST',{...credentials,name:'Travel360 GPS Testteam',language:'nl'},false);
const owner=await data<{id:string;name:string}>(session);
cookie=session.headers.getSetCookie().find(value=>value.startsWith('travel360_session='))?.split(';')[0]??'';
if(!cookie)throw new Error('De testsessie ontbreekt.');

const path='/trips/'+tripId;
const existing=await request(path);
let trip:Trip;
if(existing.ok){
  trip=await data<Trip>(existing);
  if(trip.ownerId!==owner.id)throw new Error('De testreis-ID hoort bij een andere eigenaar.');
}else{
  if(existing.status!==404)await data(existing);
  trip=await data<Trip>(await request('/trips','POST',tripSchema.parse({
    id:tripId,ownerId:owner.id,title:'GPS-proefrit met meetfouten',
    description:'Gesimuleerde autorit om te zien hoe Travel360 omgaat met normale GPS-ruis, een onnauwkeurige meting en een korte onderbreking. Dit is geen werkelijk afgelegde route.',
    location:'Zuid-Holland (simulatie)',timeZone:'Europe/Amsterdam',status:'complete',privacy:'public',published:false,
    gpsMode:'android',startDate:'2026-12-23',endDate:'2026-12-23',revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:owner.id,name:owner.name,role:'owner'}],days:[],
  })));
}

if(!trip.days.some(day=>day.id===dayId)){
  trip=await data<Trip>(await request(path,'PUT',{
    ...trip,days:[...trip.days,{
      id:dayId,date:'2026-12-23',title:'De gesimuleerde proefrit',
      description:'Eén GPS-punt per 30 seconden. Kleine afwijkingen zijn zichtbaar; de onnauwkeurige meting en het ontvangstgat worden als onderbreking behandeld. De getekende route is een simulatie en is niet aan wegen gekoppeld.',
      gpsMode:'android',published:true,revision:1,routes:[],activities:[],
    }],
  }));
}
const {track}=gpsReplayFixture();
await data(await request(path+'/gps','POST',{
  batchId:'gps-proefrit-batch-v1',trackId:track.id,mode:'car',share:true,
  points:track.points.map((point,index)=>({...point,id:'gps-proefrit-fix-'+index,zone:'Europe/Amsterdam'})),
}));
trip=await data<Trip>(await request(path));
const settings=await data<{revision:number;primary?:string;zones:unknown[];delayMinutes:number;routeEdits:unknown[]}>(await request(path+'/gps/'+dayId));
trip=await data<Trip>(await request(path+'/gps/'+dayId,'PUT',{
  revision:settings.revision,primary:settings.primary,zones:settings.zones,
  delayMinutes:settings.delayMinutes,routeEdits:settings.routeEdits,
}));
if(!trip.published)trip=await data<Trip>(await request(path,'PUT',{...trip,published:true}));
const publicTrip=await data<Trip>(await request(path,'GET',undefined,false));
const routes=publicTrip.days.find(day=>day.id===dayId)?.routes??[];
if(routes.length<2)throw new Error('De openbare GPS-route heeft minder dan twee stukken.');
console.log(JSON.stringify({url:origin+'/reis/'+(publicTrip.linkSlug??publicTrip.id),routes:routes.length,points:track.points.length,owner:owner.name}));
