import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {trip as tripSchema,type Trip} from '../packages/domain.ts';
import {gpsReplayFixture,roadFixture} from './gps-replay-fixture.ts';

const originInput=process.env.TRAVEL360_SEED_ORIGIN;
if(!originInput||!/^https:\/\/[^/]+$/.test(originInput))throw new Error('Zet TRAVEL360_SEED_ORIGIN op het HTTPS-adres van de website.');
const origin:string=originInput;
const tripId='gps-school-av-flakkee-2027';
const previousTripId='gps-proefrit-meetfouten-2026';
const dayId='gps-school-dag';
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
    id:tripId,ownerId:owner.id,title:'Lopend naar RGO, rijdend naar AV Flakkee',
    description:'Gesimuleerde GPS-test: vanaf Christiaan de Vrieslaan 23 lopen we naar RGO College en rijden daarna naar AV Flakkee. De referentieroute volgt wegen en paden uit OpenStreetMap. De metingen bevatten gewone GPS-ruis, een grove fout en een ontvangstgat. Dit is geen werkelijk afgelegde reis.',
    location:'Middelharnis (simulatie)',timeZone:'Europe/Amsterdam',status:'complete',privacy:'public',published:false,
    gpsMode:'android',startDate:'2026-12-23',endDate:'2026-12-23',revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:owner.id,name:owner.name,role:'owner'}],days:[],
  })));
}

const {tracks}=gpsReplayFixture();
for(const track of tracks)await data(await request(path+'/gps','POST',{
  batchId:'gps-school-'+track.mode+'-v1',trackId:track.id,mode:track.mode,share:true,
  points:track.points.map((point,index)=>({...point,id:'gps-school-'+track.mode+'-'+index,zone:'Europe/Amsterdam'})),
}));
if(!trip.days.some(day=>day.id===dayId)){
  const college=roadFixture.places.college,athletics=roadFixture.places.athletics;
  trip=await data<Trip>(await request(path,'PUT',{
    ...trip,days:[...trip.days,{
      id:dayId,date:'2026-12-23',title:'Van huis naar RGO en AV Flakkee',
      description:'Eerst lopen we over paden en straten naar RGO College. Vanaf school rijden we via de wegen naar AV Flakkee. De GPS-punten zijn gesimuleerd; kleine meetfouten worden gladgestreken en het ontvangstgat blijft zichtbaar.',
      gpsMode:'android',published:true,revision:1,routes:[],activities:[
        {id:'gps-school-college',title:'RGO College',description:'Hier eindigt het wandeltraject en begint de autorit.',authorId:owner.id,
          location:{name:'RGO College, Koningin Julianaweg 54',coordinates:[college.lon,college.lat]},time:'11:10',media:[]},
        {id:'gps-school-athletics',title:'AV Flakkee',description:'Eindpunt bij het sportcomplex aan de Oostplaatseweg.',authorId:owner.id,
          location:{name:'AV Flakkee, Oostplaatseweg 1',coordinates:[athletics.lon,athletics.lat]},time:'11:30',media:[]},
      ],
    }],
  }));
}
trip=await data<Trip>(await request(path));
const settings=await data<{revision:number;primary?:string;zones:unknown[];delayMinutes:number;routeEdits:unknown[]}>(await request(path+'/gps/'+dayId));
trip=await data<Trip>(await request(path+'/gps/'+dayId,'PUT',{
  revision:settings.revision,primary:settings.primary,zones:settings.zones,
  delayMinutes:settings.delayMinutes,routeEdits:settings.routeEdits,
}));
if(!trip.published)trip=await data<Trip>(await request(path,'PUT',{...trip,published:true}));
const publicTrip=await data<Trip>(await request(path,'GET',undefined,false));
const routes=publicTrip.days.find(day=>day.id===dayId)?.routes??[];
if(routes.length<4||!routes.some(route=>route.mode==='walk')||!routes.some(route=>route.mode==='car'))
  throw new Error('De openbare wandel- en autoroute ontbreken.');
const old=await request('/trips/'+previousTripId);
let previousRemoved=false;
if(old.ok){
  const previous=await data<Trip>(old);
  if(previous.ownerId!==owner.id||previous.title!=='GPS-proefrit met meetfouten')throw new Error('De vorige GPS-testreis is niet van dit testaccount.');
  await writeFile(new URL('../work/gps-replay-previous-backup.json',import.meta.url),JSON.stringify(previous,null,2));
  await data(await request('/trips/'+previousTripId,'DELETE'));
  previousRemoved=true;
}else if(old.status!==404)await data(old);
const trash=await data<Trip[]>(await request('/trash'));
const previousInTrash=trash.find(item=>item.id===previousTripId);
if(previousInTrash){
  if(previousInTrash.ownerId!==owner.id||previousInTrash.title!=='GPS-proefrit met meetfouten')throw new Error('De vorige GPS-testreis in de prullenbak hoort niet bij dit testaccount.');
  await data(await request('/trash/'+previousTripId,'DELETE',{confirmation:previousInTrash.title}));
  previousRemoved=true;
}
console.log(JSON.stringify({url:origin+'/reis/'+(publicTrip.linkSlug??publicTrip.id),routes:routes.length,points:tracks.reduce((sum,track)=>sum+track.points.length,0),owner:owner.name,previousRemoved}));
