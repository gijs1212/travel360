import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {trip as tripSchema,type Asset,type Route,type Trip} from '../packages/domain.ts';
import {interpolate} from '../packages/route.ts';

const root='http://localhost:5173';
const tripId='demo-texel-drie-dagen';
const oldTripId='testreis-texel-gps';
const credentialsFile=new URL('../work/testreis-account.json',import.meta.url);
let cookie='';

async function request(path:string,method='GET',body?:unknown,sessionCookie=cookie){
  return fetch(root+'/api/v1'+path,{
    method,
    headers:{Origin:root,...(sessionCookie?{Cookie:sessionCookie}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},
    body:body===undefined?undefined:JSON.stringify(body),
  });
}
async function data<T>(response:Response):Promise<T>{
  if(!response.ok)throw new Error(`Aanvraag mislukt (${response.status}): ${response.url}`);
  return response.json() as Promise<T>;
}
function sessionCookie(response:Response){
  return response.headers.getSetCookie().find(value=>value.startsWith('travel360_session='))?.split(';')[0]??'';
}
async function seedExamples(path:string,replyCookie=cookie){
  const comments=await data<{id:string;body:string;parentId?:string}[]>(await request(path+'/comments'));
  const message='Welke route zou jij lopen? Bij Oudeschild zie je de onderbreking op de GPS-kaart.';
  const thread=comments.find(comment=>comment.body===message)??await data<{id:string}>(await request(path+'/comments','POST',{body:message}));
  if(!comments.some(comment=>comment.parentId===thread.id)){
    await data(await request(path+'/comments','POST',{parentId:thread.id,body:'De tocht naar de vuurtoren. Daar kun je ook meteen het 360°-strandbeeld openen.'},replyCookie));
  }
  await data(await request(path+'/comments/'+thread.id+'/like','PUT',undefined,replyCookie));
  if(!(await data<unknown[]>(await request(path+'/invitations'))).length)await data(await request(path+'/invitations','POST',{validHours:168}));
}
const fixtures=[
  {file:'harbour.jpg',type:'photo',caption:'De haven van Oudeschild · Rasbak, CC BY-SA 3.0'},
  {file:'harbour.mp4',type:'video',caption:'Een korte animatie van de havenfoto · Rasbak, CC BY-SA 3.0'},
  {file:'lighthouse.jpg',type:'photo',caption:'Vuurtoren Eierland · Bj.schoenmakers, CC0'},
  {file:'beach360.jpg',type:'photo360',caption:'Op het strand rondom kijken · Bert Niehaus, CC BY-SA 4.0'},
  {file:'beach360.mp4',type:'video360',caption:'360°-animatie van de strandfoto · Bert Niehaus, CC BY-SA 4.0'},
  {file:'harbour.jpg',type:'photo',caption:'Nog één blik op de haven van Oudeschild · Rasbak, CC BY-SA 3.0'},
  {file:'beach360.jpg',type:'photo360',caption:'Laatste blik op de Noordzeekust · Bert Niehaus, CC BY-SA 4.0'},
] as const;

function track(id:string,mode:Route['mode'],date:string,waypoints:Route['points']){
  const coordinates=waypoints.slice(1).flatMap((point,index)=>
    Array.from({length:10},(_,step)=>interpolate(waypoints[index],point,step/10)));
  coordinates.push(waypoints.at(-1)!);
  const points=coordinates.map((coordinates,index)=>({
    id:id+'-'+index,coordinates,time:new Date(Date.parse(date)+index*30000).toISOString(),
    zone:'Europe/Amsterdam',accuracy:5,
  }));
  const route:Route={id,mode,source:'estimated',points:points.map(point=>point.coordinates)};
  return {route,points};
}
async function addRoadWalk(path:string){
  const {elements}=JSON.parse(await readFile(new URL('../data/texel-roads.osm.json',import.meta.url),'utf8')) as {
    elements:{id:number;geometry:{lon:number;lat:number}[]}[];
  };
  const way=elements.find(way=>way.id===6639269);
  if(!way)throw new Error('Het OSM-voorbeeldtraject ontbreekt.');
  const points=way.geometry.map(({lon,lat},index)=>({
    id:'texel-wegpunt-'+index,coordinates:[lon+.00002*Math.sin(index),lat+.00002*Math.cos(index)],
    time:new Date(Date.UTC(2026,6,4,10,0,index*18)).toISOString(),zone:'Europe/Amsterdam',accuracy:5,
  }));
  await data(await request(path+'/gps','POST',{batchId:'texel-straat',trackId:'texel-straat',mode:'walk',share:true,points}));
}

const health=await data<{isolatedDevelopment:boolean}>(await request('/health'));
if(!health.isolatedDevelopment)throw new Error('Gebruik uitsluitend de geïsoleerde ontwikkelomgeving.');
const path='/trips/'+tripId;
if((await request(path)).ok){
  if(process.argv.includes('--refresh-routes')||process.argv.includes('--sample-discussion')){
    const credentials=JSON.parse(await readFile(credentialsFile,'utf8'));
    const session=await request('/account/login','POST',credentials);
    await data(session);
    cookie=sessionCookie(session);
    if(process.argv.includes('--sample-discussion'))await seedExamples(path);
    if(process.argv.includes('--refresh-routes')){
      await addRoadWalk(path);
      const demo=await data<Trip>(await request(path));
      for(const day of demo.days.filter(day=>day.published)){
        const endpoint=path+'/gps/'+day.id;
        const {revision,primary,zones,delayMinutes,routeEdits}=await data<{revision:number;primary?:string;zones:unknown[];delayMinutes:number;routeEdits:unknown[]}>(await request(endpoint));
        await data(await request(endpoint,'PUT',{revision,primary,zones,delayMinutes,routeEdits}));
      }
    }
  }
  console.log(root+'/reis/'+tripId);
}else{
  await mkdir(new URL('../work/',import.meta.url),{recursive:true});
  const credentials=await readFile(credentialsFile,'utf8').then(value=>JSON.parse(value) as {email:string;password:string}).catch(error=>{
    if(error.code!=='ENOENT')throw error;
    return undefined;
  })??{email:`testreis-${crypto.randomUUID().slice(0,8)}@example.test`,password:'Lokaal-'+crypto.randomUUID()};
  await writeFile(credentialsFile,JSON.stringify(credentials,null,2));
  let session=await request('/account/login','POST',credentials);
  if(session.status===401)session=await request('/account/register','POST',{...credentials,name:'Travel360 Testteam'});
  const owner=await data<{id:string;name:string}>(session);
  cookie=sessionCookie(session);
  if(!cookie)throw new Error('De testsessie ontbreekt.');

  const previous=await request(path);
  const trip=previous.ok?await data<Trip>(previous):await data<Trip>(await request('/trips','POST',tripSchema.parse({
    id:tripId,title:'Drie dagen op Texel',description:'Wandelen over de Waddendijk, fietsen naar de vuurtoren en terugvaren naar Den Helder. Bekijk foto’s, video’s en 360°-beelden, met gedeelde GPS-sporen van Noor en het Travel360 Testteam.',
    location:'Texel',ownerId:owner.id,timeZone:'Europe/Amsterdam',status:'complete',privacy:'public',published:false,
    revision:1,updatedAt:new Date().toISOString(),members:[{uid:owner.id,name:owner.name,role:'owner'}],days:[],
  })));
  if(trip.ownerId!==owner.id)throw new Error('De testreis heeft een andere eigenaar.');
  const media:Asset[]=[];
  for(const [index,{file,type,caption}] of fixtures.entries()){
    const mime=file.endsWith('.mp4')?'video/mp4':'image/jpeg';
    const id=tripId+'-media-'+index;
    const bytes=await readFile(new URL('../tests/fixtures/texel/'+file,import.meta.url));
    const status=await request(path+'/uploads/'+id);
    if(status.ok&&(await data<{received:number}>(status)).received===bytes.length){
      media.push({id,type,mime,caption,status:'ready'});
      continue;
    }
    const response=await fetch(root+'/api/v1'+path+'/uploads/'+id,{
      method:'PUT',headers:{Origin:root,Cookie:cookie,'Content-Type':mime,'Content-Range':`bytes 0-${bytes.length-1}/${bytes.length}`},
      body:Uint8Array.from(bytes),
    });
    await data(response);
    media.push({id,type,mime,caption,status:'ready'});
  }
  const walk=track('texel-wandeling','walk','2026-07-04T09:30:00Z',[[4.8522,53.0416],[4.855,53.042],[4.86,53.046],[4.858,53.049]]);
  const bike=track('texel-fiets','bike','2026-07-05T07:45:00Z',[[4.872,53.157],[4.865,53.168],[4.859,53.178],[4.855,53.1818]]);
  const beach=track('texel-strand','walk','2026-07-05T10:30:00Z',[[4.8255,53.16],[4.821,53.162],[4.8187,53.161]]);
  const drive=track('texel-rit','car','2026-07-06T08:30:00Z',[[4.8477,53.0381],[4.8073,53.0249],[4.7797,53.0015]]);
  const ferry=track('texel-veer','boat','2026-07-06T09:00:00Z',[[4.7797,53.0015],[4.783,52.985],[4.7747,52.9642]]);
  for(const {route,points} of [walk,bike,beach,drive,ferry]){
    await data(await request(path+'/gps','POST',{batchId:route.id,trackId:route.id,mode:route.mode,share:true,points}));
  }
  await addRoadWalk(path);
  const companionResponse=await request('/account/register','POST',{
    email:'noor-'+crypto.randomUUID().slice(0,8)+'@example.test',password:'Test-'+crypto.randomUUID(),name:'Noor',
  },'');
  await data(companionResponse);
  const noorCookie=sessionCookie(companionResponse);
  if(!noorCookie)throw new Error('De testsessie van Noor ontbreekt.');
  const invite=await data<{code:string}>(await request(path+'/invitations','POST',{}));
  await data(await request('/invitations/'+invite.code+'/accept','POST',{},noorCookie));
  const detour=track('texel-omweg','walk','2026-07-04T09:30:00Z',[[4.8522,53.0416],[4.855,53.042],[4.858,53.043],[4.859,53.0424],[4.857,53.041]]);
  await data(await request(path+'/gps','POST',{batchId:detour.route.id,trackId:detour.route.id,mode:'walk',share:true,points:detour.points},noorCookie));
  const joined=await data<Trip>(await request(path));
  let updated=await data<Trip>(await request(path,'PUT',{...joined,published:false,coverId:media[0].id,days:[
    {id:'testreis-dijk',date:'2026-07-04',title:'De haven en de Waddendijk',description:'We beginnen in Oudeschild. Vanuit de haven lopen we de dijk op, met de Waddenzee aan de ene kant en het eiland aan de andere.',published:true,revision:1,
      coverId:media[0].id,routes:[],
      activities:[{id:'testreis-haven',authorId:owner.id,title:'Langs de boten',time:'11:30',location:{name:'Haven van Oudeschild',coordinates:[4.8522,53.0416]},
        description:'In de haven staat de wind recht op de kade. Vanaf het water zie je de huizen achter de dijk.',media:media.slice(0,2)}]},
    {id:'testreis-panorama',date:'2026-07-05',title:'Naar het noorden',description:'We fietsen naar de vuurtoren van Eierland en lopen later het strand op. De kaart laat beide delen van de dag zien.',published:true,revision:1,
      coverId:media[2].id,routes:[],
      activities:[
        {id:'testreis-toren',authorId:owner.id,title:'Eierland',time:'09:45',location:{name:'Vuurtoren Eierland',coordinates:[4.855,53.1818]},
          description:'De rode toren staat boven de duinen aan de noordpunt van Texel.',media:[media[2]]},
        {id:'testreis-duinen',authorId:owner.id,title:'Op het strand',time:'12:30',location:{name:'Noordzeestrand'},
          description:'Kijk eerst om je heen in het strandpanorama. Daarna zie je dezelfde omgeving in een korte 360°-animatie.',media:media.slice(3,5)},
      ]},
    {id:'testreis-overtocht',date:'2026-07-06',title:'De overtocht naar Den Helder',description:'We verlaten Oudeschild, rijden naar ’t Horntje en stappen op de veerboot. Op de kaart verandert het vervoersicoon zodra de overtocht begint.',published:true,revision:1,coverId:media[5].id,routes:[],activities:[
      {id:'testreis-afscheid',authorId:owner.id,title:'Afscheid van de haven',time:'10:30',location:{name:'Oudeschild'},description:'De boten liggen nog stil wanneer we de haven achter ons laten.',media:[media[5]]},
      {id:'testreis-veerboot',authorId:owner.id,title:'Laatste blik op het eiland',time:'11:00',location:{name:'Veerhaven ’t Horntje'},description:'Texel verdwijnt langzaam aan de horizon. In het panorama kun je nog één keer om je heen kijken op het strand.',media:[media[6]]},
    ]},
  ]}));
  for(const [index,day] of updated.days.entries()){
    const endpoint=path+'/gps/'+day.id;
    const {tracks}=await data<{tracks:{id:string;name:string;mode:string}[]}>(await request(endpoint));
    const primary=tracks.find(track=>track.name===owner.name&&track.mode===(['walk','bike','car'] as const)[index]);
    if(!primary)throw new Error('Het gedeelde hoofdspoor ontbreekt.');
    updated=await data<Trip>(await request(endpoint,'PUT',{
      revision:updated.revision,primary:primary.id,zones:index===0?[{center:[4.8575,53.044],radius:130}]:[],
    }));
  }
  await data(await request(path,'PUT',{...updated,published:true}));
  const published=await data<Trip>(await request(path,'GET',undefined,''));
  if(published.days.length!==3||published.days.some(day=>!day.routes.length))throw new Error('De drie reisdagen en routes zijn nog niet zichtbaar.');
  const oldPath='/trips/'+oldTripId;
  const old=await request(oldPath);
  if(old.ok&&(await data<Trip>(old)).ownerId===owner.id)await data(await request(oldPath,'DELETE'));
  await seedExamples(path,noorCookie);
  console.log(root+'/reis/'+tripId);
}
