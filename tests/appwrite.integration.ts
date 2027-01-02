import {deepEqual,equal,ok} from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {after,test} from 'node:test';
import {BlobReader,BlobWriter,configure,ZipReader} from '@zip.js/zip.js';
import {trip as tripSchema,type Trip,type Route} from '../packages/domain.ts';
import type {GPSRoutePart} from '../packages/gps.ts';

configure({useWebWorkers:false});
const endpoint=process.env.TRAVEL360_TEST_API;
const allowed=endpoint&&/^http:\/\/(127\.0\.0\.1|localhost):[0-9]+\/api\/v1$/u.test(endpoint);
const nameSuffix=Date.now().toString(36)+Math.random().toString(36).slice(2,7);
const origin=process.env.WEB_ORIGIN||'http://localhost:5173';
const idle=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
type StandIn={id:string;cookie:string;email?:string;password?:string};
const fixtures=new Map<string,StandIn>();
const createdTrips=new Set<string>();

async function send(path:string,method='GET',data?:unknown,user?:StandIn,extra?:Record<string,string>){
  return fetch(endpoint+path,{
    method,
    headers:{Origin:origin,...(user?{Cookie:user.cookie}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{}),...extra},
    body:data instanceof Uint8Array?Uint8Array.from(data).buffer:data!==undefined?JSON.stringify(data):undefined,
  });
}
async function result<T>(path:string,method='GET',data?:unknown,user?:StandIn,status=200){
  const res=await send(path,method,data,user);
  const payload=await res.json();
  equal(res.status,status,[method,path,payload?.error??''].join(' '));
  if(path==='/trips'&&method==='POST'&&status===201)createdTrips.add(payload.id);
  return payload as T;
}
async function register(who:string):Promise<StandIn>{
  const email='travel360-'+who+'-'+nameSuffix+'@example.test';
  const password='Test-'+crypto.randomUUID();
  const response=await send('/account/register','POST',{name:'Dezelfde reiziger',email,password,language:'nl'});
  const data=await response.json();
  equal(response.status,200,'Account aanmaken '+(data.error??''));
  const cookie=response.headers.getSetCookie().find(value=>value.startsWith('travel360_session='));
  ok(cookie);
  ok(cookie.includes('Max-Age=31536000'),'De browsersessie blijft een jaar bewaard.');
  const account={id:data.id,cookie:cookie.split(';')[0],email,password};
  const resumed=await send('/account','GET',undefined,account);
  equal(resumed.status,200);
  ok(resumed.headers.getSetCookie().some(value=>value.includes('Max-Age=31536000')),'Een bestaande sessie krijgt bij herladen een nieuwe cookie.');
  fixtures.set(account.id,account);
  return account;
}
after(async()=>{
  if(!allowed||!createdTrips.size||process.env.TRAVEL360_KEEP_TEST_DATA==='1')return;
  const {isolatedDevelopment,row}=await import('../backend/appwrite.ts');
  equal(isolatedDevelopment,true);
  async function erase(path:string,data:unknown,owner:StandIn){
    for(let attempt=0;attempt<24;attempt++){
      const response=await send(path,'DELETE',data,owner);
      if(response.status!==429){equal(response.status,200,'Ruim testreis op '+path);return;}
      await idle(3000);
    }
    throw new Error('Verzoeklimiet bij opruimen van testreis '+path);
  }
  for(const id of createdTrips){
    const entry=await row<Trip>('trips',id);
    if(!entry)continue;
    const owner=fixtures.get(entry.value.ownerId);
    ok(owner,'Ruim alleen reizen van accounts uit deze testuitvoering op.');
    if(entry.state!=='deleted')await erase('/trips/'+id,undefined,owner);
    await erase('/trash/'+id,{confirmation:entry.value.title},owner);
  }
});
async function upload(trip:Trip,owner:StandIn,mime:string,path:string){
  const data=Uint8Array.from(await readFile(path));
  const mediaId=crypto.randomUUID();
  const response=await send('/trips/'+trip.id+'/uploads/'+mediaId,'PUT',data,owner,
    {'Content-Type':mime,'Content-Range':'bytes 0-'+(data.length-1)+'/'+data.length});
  const payload=await response.json();
  equal(response.status,200,'Mediabestand uploaden '+(payload.error??''));
  equal(payload.received,data.length);
  return mediaId;
}

test('revisies en historie veranderen alleen door een toegestane echte bewerking', {skip:!allowed,timeout:65000},async()=>{
  const ready=await result<{isolatedDevelopment:boolean}>('/health');equal(ready.isolatedDevelopment,true);
  const owner=await register('revision-owner'),companion=await register('revision-companion');
  let trip=await result<Trip>('/trips','POST',{id:crypto.randomUUID(),title:'Revisieproef '+nameSuffix,description:'',location:'',ownerId:owner.id,timeZone:'Europe/Amsterdam',status:'active',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid:owner.id,name:'Dezelfde reiziger',role:'owner'}],days:[]},owner,201);
  const path='/trips/'+trip.id;
  const lookup=path+'/invitations/lookup';
  await result(lookup,'POST',{email:companion.email},undefined,401);
  await result(lookup,'POST',{email:companion.email},companion,404);
  await result(lookup,'POST',{email:'revision-companion'},owner,400);
  const found=await result<{people:{uid:string;name:string}[]}>(lookup,'POST',{email:companion.email!.toUpperCase()},owner);
  equal(found.people.length,1);equal(found.people[0].uid,companion.id);equal('email' in found.people[0],false);
  const invitation=await result<{code:string}>(path+'/invitations','POST',{targetUid:found.people[0].uid},owner,201);
  await result('/invitations/'+invitation.code+'/accept','POST',{},companion);
  deepEqual(await result(lookup,'POST',{email:companion.email},owner),{people:[]});
  trip=await result<Trip>(path,'GET',undefined,owner);
  const history=await result<unknown[]>(path+'/history','GET',undefined,owner);
  equal((await send(path,'PUT',{...trip,title:'Verboden'},companion)).status,403);
  equal((await result<Trip>(path,'GET',undefined,owner)).revision,trip.revision);
  equal((await result<Trip>(path,'PUT',trip,owner)).revision,trip.revision);
  equal((await result<Trip>(path,'PUT',trip,companion)).revision,trip.revision);
  deepEqual(await result<unknown[]>(path+'/history','GET',undefined,owner),history);
  const responses=await Promise.all([send(path,'PUT',{...trip,description:'Eerste'},owner),send(path,'PUT',{...trip,description:'Tweede'},owner)]);
  deepEqual(responses.map(response=>response.status).sort(),[200,409]);
  const conflict=await responses.find(response=>response.status===409)!.json();
  equal(conflict.revision,trip.revision+1);
  const current=await result<Trip>(path,'GET',undefined,owner);
  equal(current.revision,trip.revision+1);
  equal((await result<unknown[]>(path+'/history','GET',undefined,owner)).length,history.length+1);
});
test('toekomstige dagen blijven verborgen tot hun reisdatum en fotogps is geen nieuwe optie', {skip:!allowed,timeout:45000},async()=>{
  const owner=await register('planned-owner'),viewer=await register('planned-viewer');
  const shell={id:crypto.randomUUID(),title:'Toekomstige reis '+nameSuffix,ownerId:owner.id,description:'',location:'',
    timeZone:'Europe/Amsterdam',status:'planned' as const,gpsMode:'none' as const,startDate:'2070-06-01',endDate:'2070-06-03',privacy:'public' as const,published:false,
    revision:1,updatedAt:new Date().toISOString(),members:[{uid:owner.id,name:'Reiziger',role:'owner'}],days:[]};
  equal((await send('/trips','POST',{...shell,gpsMode:'photos'},owner)).status,400);
  let trip=await result<Trip>('/trips','POST',shell,owner,201);
  const path='/trips/'+trip.id;
  const day={id:crypto.randomUUID(),title:'Dag',date:shell.startDate,published:true,description:'',revision:1,routes:[],activities:[]};
  equal((await send(path,'PUT',{...trip,days:[{...day,date:'2070-05-31'}]},owner)).status,400);
  equal((await send(path,'PUT',{...trip,days:[{...day,date:'2070-06-04'}]},owner)).status,400);
  trip=await result<Trip>(path,'PUT',{...trip,published:true,days:[day]},owner);
  equal(trip.days[0].published,false);
  equal(trip.days[0].scheduledAt,'2070-05-31T22:00:00.000Z');
  const visible=await result<Trip>(path,'GET',undefined,viewer);
  equal(visible.days.length,0);
});

test('alleen volgers met reistoegang krijgen een melding bij directe en geplande publicatie', {skip:!allowed,timeout:65000},async()=>{
  const ready=await result<{isolatedDevelopment:boolean}>('/health');
  equal(ready.isolatedDevelopment,true);
  const owner=await register('day-owner'),reader=await register('day-reader'),blocked=await register('day-blocked'),quiet=await register('day-quiet');
  for(const viewer of [reader,blocked,quiet])await result('/relationships/'+owner.id+'/follow','PUT',undefined,viewer);
  await result('/relationships/'+blocked.id+'/block','PUT',undefined,owner);
  const preferences='/notifications/preferences';
  equal((await result<{dayEmail:boolean}>(preferences,'GET',undefined,reader)).dayEmail,true);
  equal((await result<{dayEmail:boolean}>(preferences,'PUT',{dayEmail:false},reader)).dayEmail,false);
  equal((await result<{dayEmail:boolean}>(preferences,'PUT',{reply:false},reader)).dayEmail,false);
  await result(preferences,'PUT',{day:false},quiet);
  const newDay=(name:string)=>({id:crypto.randomUUID(),title:name,date:'2026-03-20',published:false,description:'Een testdag.',revision:1,routes:[],activities:[]});
  const [privateDay,directDay,scheduledDay]=['Privé','Direct','Gepland'].map(newDay);
  let trip=await result<Trip>('/trips','POST',tripSchema.parse({
    id:crypto.randomUUID(),title:'Meldingen '+nameSuffix,ownerId:owner.id,description:'',location:'',timeZone:'Europe/Amsterdam',
    status:'active',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:owner.id,name:'Dezelfde reiziger',role:'owner'}],days:[],
  }),owner,201);
  const path='/trips/'+trip.id;
  const notices=async(viewer:StandIn)=>(await result<{tripId?:string}[]>('/notifications','GET',undefined,viewer)).filter(item=>item.tripId===trip.id);
  const {keyFor,row}=await import('../backend/appwrite.ts');
  async function waitForPublication(revision:number){
    for(let i=0;i<36;i++){
      if((await row('settings',keyFor('day-publication',trip.id,String(revision))))?.state==='day-done')return;
      await idle(500);
    }
    throw new Error('Publicatiemelding is niet verwerkt.');
  }
  trip=await result<Trip>(path,'PUT',{...trip,published:true,days:[{...privateDay,published:true},directDay,scheduledDay]},owner);
  await waitForPublication(trip.revision);
  equal((await notices(reader)).length,0);
  trip=await result<Trip>(path,'PUT',{...trip,privacy:'public',days:[trip.days[0],{...directDay,published:true},scheduledDay]},owner);
  await waitForPublication(trip.revision);
  equal((await notices(reader)).length,1);
  equal((await notices(blocked)).length,0);
  equal((await notices(quiet)).length,0);
  trip=await result<Trip>(path,'PUT',{...trip,days:[...trip.days.slice(0,2),{...scheduledDay,scheduledAt:new Date(Date.now()+2200).toISOString()}]},owner);
  await waitForPublication(trip.revision+1);
  equal((await notices(reader)).length,2);
  trip=await result<Trip>(path,'GET',undefined,owner);
  trip=await result<Trip>(path,'PUT',{...trip,days:trip.days.map(day=>day.id===directDay.id?{...day,published:false}:day)},owner);
  equal((await notices(reader)).length,1);
  trip=await result<Trip>(path,'PUT',{...trip,days:trip.days.map(day=>day.id===directDay.id?{...day,published:true}:day)},owner);
  await waitForPublication(trip.revision);
  equal((await notices(reader)).length,2);
});

test('geïsoleerde Appwrite-website bewaakt rechten en levert media, stream en archief', {skip:!allowed,timeout:140000},async()=>{
  const ready=await result<{appwriteConfigured:boolean;isolatedDevelopment:boolean}>('/health');
  equal(ready.appwriteConfigured,true);
  equal(ready.isolatedDevelopment,true);
  const owner=await register('host'),viewer=await register('viewer');
  ok(owner.id!==viewer.id);
  equal((await send('/admin/summary','GET',undefined,owner)).status,403);
  equal((await send('/admin/reports','GET',undefined,owner)).status,403);
  equal((await send('/account/sessions')).status,401);
  const settings={autoplay:false,photoSeconds:13,reading:'slow'};
  await result('/account/preferences','PUT',settings,owner);
  deepEqual(await result('/account/preferences','GET',undefined,owner),settings);
  equal(await result('/account/preferences','GET',undefined,viewer),null);
  await result('/account/preferences','PUT',{...settings,photoSeconds:61},owner,400);
  const login=await send('/account/login','POST',{email:owner.email,password:owner.password});
  equal(login.status,200);
  const secondCookie=login.headers.getSetCookie().find(value=>value.startsWith('travel360_session='))!.split(';')[0];
  const second={id:owner.id,cookie:secondCookie};
  const sessions=await result<{id:string;current:boolean}[]>('/account/sessions','GET',undefined,owner);
  equal(sessions.length,2);
  equal(sessions.filter(item=>item.current).length,1);
  const otherSession=sessions.find(item=>!item.current)!;
  await result('/account/sessions/'+otherSession.id,'DELETE',undefined,viewer,404);
  await result('/account/sessions/'+otherSession.id,'DELETE',undefined,owner);
  equal((await send('/account','GET',undefined,second)).status,401);
  equal((await send('/account','GET',undefined,owner)).status,200);
  const shell=tripSchema.parse({id:crypto.randomUUID(),title:'Kustdag '+nameSuffix,ownerId:owner.id,description:'Een testreis in een eigen omgeving.',
    location:'Texel',timeZone:'Europe/Amsterdam',status:'active',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:owner.id,name:'Dezelfde reiziger',role:'owner'}],days:[]});
  equal((await send('/trips','POST',shell)).status,401,'Bezoekers mogen geen reis aanmaken.');
  const trip=await result<Trip>('/trips','POST',shell,owner,201);
  equal(trip.linkSlug,`kustdag-${nameSuffix}_dezelfde-reiziger`);
  const collision=await result<Trip>('/trips','POST',{...shell,id:crypto.randomUUID()},owner,201);
  ok(collision.linkSlug!==trip.linkSlug&&collision.linkSlug?.endsWith('_dezelfde-reiziger'));
  equal((await send('/trip-links/'+trip.linkSlug)).status,404);
  const photoId=await upload(trip,owner,'image/png','apps/web/public/icon-192.png');
  const videoId=await upload(trip,owner,'video/mp4','tests/fixtures/story.mp4');
  const dayId=crypto.randomUUID();
  const next=await result<Trip>('/trips/'+trip.id,'PUT',{...trip,published:true,days:[{
    id:dayId,title:'Aan zee',date:'2026-03-20',published:true,description:'Een testdag.',revision:1,routes:[],
    activities:[{id:crypto.randomUUID(),authorId:owner.id,title:'Aankomst',description:'',media:[
      {id:photoId,type:'photo360',mime:'image/png',status:'ready',caption:'Panorama'},
      {id:videoId,type:'video',mime:'video/mp4',status:'ready',caption:'Onderweg'},
    ]}],
  }]},owner);
  equal(next.revision,2);
  const attempts=await Promise.all([send('/trips/'+trip.id,'PUT',{...next,title:'Versie A '+nameSuffix},owner),send('/trips/'+trip.id,'PUT',{...next,title:'Versie B '+nameSuffix},owner)]);
  deepEqual(attempts.map(res=>res.status).sort(),[200,409]);
  const privateTrip=await result<Trip>('/trips/'+trip.id,'GET',undefined,owner);
  equal(privateTrip.revision,3);
  ok(privateTrip.linkSlug!==trip.linkSlug);
  equal((await result<Trip>('/trip-links/'+trip.linkSlug,'GET',undefined,owner)).id,trip.id);
  const tripPath='/trips/'+trip.id;
  const imagePath=tripPath+'/assets/'+photoId;
  const streamPath=tripPath+'/hls/'+videoId+'/index.m3u8';
  equal((await send(tripPath,'GET',undefined,viewer)).status,404);
  equal((await send(imagePath)).status,404);
  equal((await send(streamPath)).status,404);
  const friends=await result<Trip>(tripPath,'PUT',{...privateTrip,privacy:'friends'},owner);
  await result('/relationships/'+owner.id+'/follow','PUT',undefined,viewer);
  equal((await send(tripPath,'GET',undefined,viewer)).status,404);
  await result('/relationships/'+viewer.id+'/follow','PUT',undefined,owner);
  equal((await send(tripPath,'GET',undefined,viewer)).status,200);

  const commentPath=tripPath+'/comments';
  const comment=await result<{id:string}>(commentPath,'POST',{body:'Prachtig onderweg.'},viewer,201);
  const reply=await result<{id:string}>(commentPath,'POST',{body:'Bedankt!',parentId:comment.id},owner,201);
  await result(commentPath,'POST',{body:'Graag gedaan.',parentId:reply.id},viewer,201);
  await Promise.all([result(commentPath+'/'+comment.id+'/like','PUT',undefined,owner),result(commentPath+'/'+comment.id+'/like','PUT',undefined,owner)]);
  const comments=await result<{id:string;likes:number}[]>(commentPath,'GET',undefined,owner);
  equal(comments.find(item=>item.id===comment.id)?.likes,1);
  const inbox=await result<{id:string;tripId?:string;unread:boolean}[]>('/notifications','GET',undefined,owner);
  const replyNotice=inbox.find(item=>item.tripId===trip.id);
  ok(replyNotice?.unread);
  await result('/notifications/'+replyNotice.id,'PATCH',{},owner);
  await result('/relationships/'+viewer.id+'/block','PUT',undefined,owner);
  equal((await send(imagePath,'GET',undefined,viewer)).status,404);
  equal((await send(streamPath,'GET',undefined,viewer)).status,404);
  const companion=await register('companion');
  const revoked=await result<{code:string}>(tripPath+'/invitations','POST',{},owner,201);
  const pending=await result<{id:string}[]>(tripPath+'/invitations','GET',undefined,owner);
  equal(pending.length,1);
  await result(tripPath+'/invitations/'+pending[0].id,'DELETE',undefined,owner);
  await result('/invitations/'+revoked.code+'/accept','POST',{},companion,404);
  const {available,isolatedDevelopment,keyFor,row,update}=await import('../backend/appwrite.ts');
  if(available&&isolatedDevelopment){
    const expired=await result<{code:string}>(tripPath+'/invitations','POST',{validHours:1},owner,201);
    const invitation=await row<{expires:string}>('invitations',keyFor(expired.code));
    ok(invitation);
    await update('invitations',invitation.$id,{...invitation.value,expires:new Date(0).toISOString()},{scope:trip.id,actor:owner.id,state:'pending'});
    deepEqual(await result(tripPath+'/invitations','GET',undefined,owner),[]);
    await result('/invitations/'+expired.code+'/accept','POST',{},companion,404);
  }
  const invite=await result<{code:string}>(tripPath+'/invitations','POST',{targetUid:companion.id},owner,201);
  const accountInvites=await result<{kind:string;targetName:string}[]>(tripPath+'/invitations','GET',undefined,owner);
  equal(accountInvites[0].kind,'account');
  equal(accountInvites[0].targetName,'Dezelfde reiziger');
  await result('/invitations/'+invite.code+'/accept','POST',{},viewer,404);
  const received=await result<{id:string}[]>('/invitations','GET',undefined,companion);
  equal(received.length,1);
  await result('/relationships/'+companion.id+'/block','PUT',undefined,owner);
  deepEqual(await result('/invitations','GET',undefined,companion),[]);
  await result('/invitations/'+received[0].id+'/respond','POST',{decision:'accept'},companion,403);
  await result('/relationships/'+companion.id+'/block','DELETE',undefined,owner);
  await result('/invitations/'+received[0].id+'/respond','POST',{decision:'accept'},companion);
  deepEqual(await result('/invitations','GET',undefined,companion),[]);
  const editable=await result<Trip>(tripPath,'GET',undefined,companion);
  editable.days[0].activities.push({id:crypto.randomUUID(),authorId:companion.id,title:'Eigen omweg',description:'Een bijdrage van een reisgenoot.',media:[]});
  equal((await send(tripPath,'PUT',{...editable,title:'Onbevoegde wijziging',privacy:'public'},companion)).status,403);
  equal((await result<Trip>(tripPath,'GET',undefined,owner)).revision,editable.revision);
  const contributed=await result<Trip>(tripPath,'PUT',editable,companion);
  equal(contributed.title,editable.title);
  equal(contributed.privacy,'friends');
  equal(contributed.days[0].activities.at(-1)?.authorId,companion.id);
  const limited=await result<Trip>(tripPath+'/members/'+companion.id,'PUT',{role:'companion',permissions:{contribute:false,route:true,publish:true}},owner);
  const routeProposal=structuredClone(limited);
  routeProposal.days[0].routes.push({id:crypto.randomUUID(),mode:'walk',source:'estimated',points:[[4.7,52.4],[4.8,52.5]]});
  routeProposal.days[0].activities.at(-1)!.title='Mag niet wijzigen';
  routeProposal.days[0].published=false;
  equal((await send(tripPath,'PUT',routeProposal,companion)).status,403);
  equal((await result<Trip>(tripPath,'GET',undefined,owner)).revision,limited.revision);
  routeProposal.days[0].activities.at(-1)!.title='Eigen omweg';
  const routeEdit=await result<Trip>(tripPath,'PUT',routeProposal,companion);
  equal(routeEdit.days[0].routes.length,1);
  equal(routeEdit.days[0].activities.at(-1)?.title,'Eigen omweg');
  equal(routeEdit.days[0].published,false);
  await result(tripPath+'/members/'+companion.id,'PUT',{role:'companion',permissions:{contribute:true}},owner);
  const republish=await result<Trip>(tripPath,'GET',undefined,owner);
  await result(tripPath,'PUT',{...republish,days:republish.days.map(day=>({...day,published:true}))},owner);
  const realtime=await fetch(endpoint+'/events?trip='+trip.id,{headers:{Origin:origin,Cookie:companion.cookie},signal:AbortSignal.timeout(10000)});
  equal(realtime.status,200);
  const events=realtime.body!.getReader();
  try{
    await result(tripPath+'/members/'+companion.id,'DELETE',undefined,owner);
    let received='';
    while(!received.includes('event: revoked')){
      const {done,value}=await events.read();
      if(done)break;
      received+=new TextDecoder().decode(value);
    }
    ok(received.includes('event: revoked'),'Een verwijderde reisgenoot ontvangt een intrekking.');
  }finally{await events.cancel().catch(()=>{});}
  equal((await send(tripPath,'GET',undefined,companion)).status,404);
  equal((await send(imagePath,'GET',undefined,companion)).status,404);
  equal((await send(streamPath,'GET',undefined,companion)).status,404);
  equal((await send(tripPath+'/export','GET',undefined,companion,{Range:'bytes=0-63'})).status,404);
  const current=await result<Trip>(tripPath,'GET',undefined,owner);
  const publicTrip=await result<Trip>(tripPath,'PUT',{...current,privacy:'public'},owner);
  ok(publicTrip.revision>friends.revision);
  equal((await send(tripPath)).status,200);
  equal((await send(tripPath+'/export','GET',undefined,viewer)).status,403);

  let image:Response|undefined;
  let master:Response|undefined;
  for(let attempt=0;attempt<48;attempt++){
    [image,master]=await Promise.all([send(imagePath),send(streamPath)]);
    if(image.ok&&master.ok)break;
    await idle(1400);
  }
  equal(image?.status,200,'Foto wordt afspeelbaar');
  equal(master?.status,200,'HLS-lijst wordt afspeelbaar');
  const playlist=await master!.text();
  const rendition=playlist.split('\n').find(line=>line.endsWith('.m3u8'));
  ok(rendition);
  const variant=await send(streamPath.replace('index.m3u8',rendition));
  equal(variant.status,200);
  const segment=(await variant.text()).split('\n').find(line=>line.endsWith('.ts'));
  ok(segment);
  const segmentResponse=await send(streamPath.replace('index.m3u8',segment));
  equal(segmentResponse.status,200);
  ok((await segmentResponse.arrayBuffer()).byteLength>0);
  const partial=await send(tripPath+'/assets/'+videoId,'GET',undefined,owner,{Range:'bytes=0-63'});
  equal(partial.status,206);
  equal((await partial.arrayBuffer()).byteLength,64);
  const exports=await Promise.all([send(tripPath+'/export','GET',undefined,owner),send(tripPath+'/export','GET',undefined,owner)]);
  deepEqual(exports.map(response=>response.status).sort(),[200,429]);
  const archive=exports.find(response=>response.ok)!;
  const zip=new ZipReader(new BlobReader(await archive.blob()),{useWebWorkers:false});
  try{
    const files=await zip.getEntries();
    equal(files.filter(item=>item.filename.startsWith('originals/')).length,2);
    equal(files.filter(item=>item.filename.startsWith('media/')).length,2);
    const header=files.find(item=>item.filename==='manifest.json');
    ok(header&&!header.directory);
    const manifest=JSON.parse(await (await header.getData(new BlobWriter())).text());
    equal(manifest.schemaVersion,1);
    equal(manifest.trip.id,trip.id);
  }finally{await zip.close();}
  const previewSource=await result<Trip>(tripPath,'GET',undefined,owner);
  const draftDay={id:crypto.randomUUID(),title:'Verborgen dag',date:'2026-03-21',published:false,description:'Nog niet openbaar',revision:1,routes:[],activities:[]};
  const withDraft=await result<Trip>(tripPath,'PUT',{...previewSource,days:[...previewSource.days,draftDay]},owner);
  const preview=await result<Trip>(tripPath+'?preview=visitor','GET',undefined,owner);
  equal(preview.revision,withDraft.revision);
  deepEqual(preview.days.map(day=>day.id),[dayId]);
  equal((await send(tripPath+'?preview=visitor','GET',undefined,viewer)).status,403);
  equal((await send(tripPath+'?preview=visitor')).status,403);
  await result<Trip>(tripPath,'PUT',{...withDraft,privacy:'private'},owner);
  const revokedPaths=[tripPath,imagePath,streamPath,streamPath.replace('index.m3u8',segment)];
  const revokedResponses=await Promise.all(revokedPaths.map(path=>send(path)));
  deepEqual(revokedResponses.map(response=>response.status),[404,404,404,404]);
  const search=await result<{trips:Trip[]}>('/search?q='+encodeURIComponent(withDraft.title));
  ok(!search.trips.some(item=>item.id===trip.id));
  const transferInvite=await result<{code:string}>(tripPath+'/invitations','POST',{},owner,201);
  await result('/invitations/'+transferInvite.code+'/accept','POST',{},companion);
  const transferred=await result<Trip>(tripPath+'/members/'+companion.id,'PUT',{role:'owner'},owner);
  equal(transferred.ownerId,companion.id);
  equal(transferred.members.find(member=>member.uid===owner.id)?.role,'host');
  await result(tripPath+'/members/'+owner.id,'PUT',{role:'owner'},owner,403);
  const withoutPhoto=await result<Trip>(tripPath,'PUT',{...transferred,days:transferred.days.map(day=>({...day,activities:day.activities.map(activity=>({
    ...activity,media:activity.media.filter(asset=>asset.id!==photoId),
  }))}))},companion);
  equal((await send(imagePath,'GET',undefined,companion)).status,404);
  await result(tripPath,'PUT',{...transferred,revision:withoutPhoto.revision},companion);
  equal((await send(imagePath,'GET',undefined,companion)).status,200);
  await result('/account/sessions','DELETE',undefined,viewer);
  equal((await send('/account','GET',undefined,viewer)).status,401);
});

test('hervat een grote upload en herstart een afgebroken archiefdownload', {skip:!allowed,timeout:240000},async()=>{
  const owner=await register('large-transfer');
  const trip=await result<Trip>('/trips','POST',tripSchema.parse({
    id:crypto.randomUUID(),title:'Grote overdracht '+nameSuffix,ownerId:owner.id,description:'',location:'',
    timeZone:'Europe/Amsterdam',status:'active',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:owner.id,name:'Reiziger',role:'owner'}],days:[],
  }),owner,201);
  const movie=await readFile('tests/fixtures/story.mp4');
  // A valid MP4 free atom makes the original cross two upload boundaries.
  const extra=Buffer.alloc(12*1024*1024);
  extra.writeUInt32BE(extra.length);
  extra.write('free',4);
  const loadTest=process.env.TRAVEL360_LOAD_TEST==='1';
  const file=loadTest?await readFile('work/core-load.mp4'):Buffer.concat([movie,extra]);
  const mediaId=crypto.randomUUID();
  const path='/trips/'+trip.id;
  const chunkSize=5*1024*1024;
  const uploadPath=path+'/uploads/'+mediaId;
  const part=(start:number)=>{
    const bytes=file.subarray(start,start+chunkSize);
    return send(uploadPath,'PUT',bytes,owner,{
      'Content-Type':'video/mp4','Content-Range':`bytes ${start}-${start+bytes.length-1}/${file.length}`,
    });
  };
  const first=await part(0);
  equal(first.status,200,await first.clone().text());
  equal((await first.json()).received,chunkSize);
  equal((await part(2*chunkSize)).status,409);
  equal((await result<{received:number}>(uploadPath,'GET',undefined,owner)).received,chunkSize);
  equal((await (await part(0)).json()).received,chunkSize);
  for(let offset=chunkSize;offset<file.length;offset+=chunkSize){
    const res=await part(offset);
    equal(res.status,200,await res.clone().text());
    equal((await res.json()).received,Math.min(offset+chunkSize,file.length));
  }
  const media=[{id:mediaId,type:'video',mime:'video/mp4',status:'ready',caption:'Lange testvideo'}];
  if(loadTest){
    for(const [type,mime,filename] of [
      ['photo','image/jpeg','harbour.jpg'],['photo360','image/jpeg','beach360.jpg'],['video360','video/mp4','beach360.mp4'],
    ] as const){
      media.push({id:await upload(trip,owner,mime,'tests/fixtures/texel/'+filename),type,mime,status:'ready',caption:filename});
    }
  }
  await result(path,'PUT',{...trip,days:[{
    id:crypto.randomUUID(),date:'2026-07-04',title:'Grote overdracht',description:'',published:false,revision:1,routes:[],
    activities:[{id:crypto.randomUUID(),authorId:owner.id,title:'Testopnamen',description:'',media}],
  }]},owner);
  let ready=false;
  for(let attempt=0;attempt<(loadTest?260:80);attempt++){
    const statuses=await Promise.all(media.map(item=>result<{state:string}>(path+'/uploads/'+item.id,'GET',undefined,owner)));
    if(statuses.every(item=>item.state==='ready')){ready=true;break;}
    if(statuses.some(item=>item.state==='failed'))throw new Error('Een mediabestand werd niet verwerkt.');
    await idle(500);
  }
  ok(ready,'Alle afspeelvarianten zijn verwerkt.');
  const {revision}=await result<Trip>(path,'GET',undefined,owner);
  const exportPath=path+'/export?revision='+revision;
  const controller=new AbortController();
  const interrupted=await fetch(endpoint+exportPath,{headers:{Origin:origin,Cookie:owner.cookie},signal:controller.signal});
  equal(interrupted.status,200);
  const reader=interrupted.body!.getReader();
  const prefix=(await reader.read()).value;
  ok(prefix?.length);
  const etag=interrupted.headers.get('etag');
  ok(etag);
  equal(interrupted.headers.get('accept-ranges'),'bytes');
  controller.abort();
  await reader.cancel().catch(()=>{});
  reader.releaseLock();

  let downloaded:Response|undefined;
  for(let attempt=0;attempt<20;attempt++){
    downloaded=await send(exportPath,'GET',undefined,owner,{Range:`bytes=${prefix.length}-`,'If-Range':etag});
    if(downloaded.status!==429)break;
    await downloaded.body?.cancel();
    await idle(200);
  }
  equal(downloaded?.status,206);
  equal(downloaded?.headers.get('etag'),etag);
  ok(downloaded?.headers.get('content-range')?.startsWith(`bytes ${prefix.length}-`));
  const head=await send(exportPath,'HEAD',undefined,owner);
  equal(head.status,200);
  equal(head.headers.get('etag'),etag);
  const blob=new Blob([Uint8Array.from(prefix).buffer,await downloaded!.blob()]);
  equal(Number(head.headers.get('content-length')),blob.size);
  const outside=await send(exportPath,'GET',undefined,owner,{Range:`bytes=${blob.size}-`});
  equal(outside.status,416);
  const zip=new ZipReader(new BlobReader(blob),{useWebWorkers:false});
  try{
    const entries=await zip.getEntries();
    const original=entries.find(entry=>entry.filename===`originals/${mediaId}.mp4`);
    ok(original&&!original.directory);
    equal(original.uncompressedSize,file.length);
    const content=await original.getData(new BlobWriter(),{checkSignature:true});
    ok(Buffer.from(await content.arrayBuffer()).equals(file),'Het opnieuw gedownloade origineel is ongewijzigd.');
    equal(entries.filter(entry=>entry.filename.startsWith('media/')).length,media.length);
  }finally{await zip.close();}
  if(loadTest){
    await writeFile('work/core-load.travel360',Buffer.from(await blob.arrayBuffer()));
    console.log(`Proefvideo: ${file.length} bytes. Reisarchief: ${blob.size} bytes.`);
  }
  const snapshot=await result<Trip>(path,'GET',undefined,owner);
  await result(path,'PUT',{...snapshot,description:'Gewijzigd na download.'},owner);
  equal((await send(exportPath,'GET',undefined,owner,{Range:'bytes=100-','If-Range':etag})).status,409);
});

test('gezamenlijke GPS-route publiceert losse veilige trajecten zonder privacyzones of ruwe punten', {skip:!allowed,timeout:30000},async()=>{
  const owner=await register('gps-host'),companion=await register('gps-companion');
  const shell=tripSchema.parse({id:crypto.randomUUID(),title:'GPS privacy '+nameSuffix,ownerId:owner.id,description:'',location:'',
    timeZone:'Europe/Amsterdam',status:'active',privacy:'public',published:false,revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:owner.id,name:'Reiziger',role:'owner'}],days:[]});
  const path='/trips/'+shell.id;
  await result('/trips','POST',shell,owner,201);
  const invite=await result<{code:string}>(path+'/invitations','POST',{},owner,201);
  await result('/invitations/'+invite.code+'/accept','POST',{},companion);
  const dayId=crypto.randomUUID();
  const draftId=crypto.randomUUID();
  const trip=await result<Trip>(path,'GET',undefined,owner);
  const published=await result<Trip>(path,'PUT',{...trip,published:true,days:[{
    id:dayId,date:'2026-07-04',title:'GPS-dag',description:'',published:true,revision:1,routes:[],activities:[],
  },{
    id:draftId,date:'2026-07-05',title:'GPS-concept',description:'',published:false,revision:1,routes:[],activities:[],
  }]},owner);
  const recorderPath=path+'/gps-recorder';
  const stranger=await register('gps-stranger');
  await result(recorderPath,'GET',undefined,undefined,401);
  await result(recorderPath,'GET',undefined,stranger,403);
  equal((await result<{uid:string}>(recorderPath,'GET',undefined,companion)).uid,owner.id);
  await result(recorderPath,'PUT',{uid:companion.id},companion,403);
  await result(recorderPath,'PUT',{uid:stranger.id},owner,400);
  const uploadGPS=async(user:StandIn,trackId:string,coordinates:number[][],status=200,intervalMinutes=5)=>
    result(path+'/gps','POST',{batchId:trackId,trackId,mode:'walk',share:true,intervalMinutes,points:coordinates.map((coordinates,index)=>({
      id:'point-'+index,coordinates,time:new Date(Date.UTC(2026,6,4,10,0,index*30)).toISOString(),zone:'Europe/Amsterdam',
    }))},user,status);
  await uploadGPS(owner,'main',[[-.003,0],[-.002,0],[.002,0],[.003,0]]);
  const wifi=await result<{uid:string;lastUploadAt:number;nextUploadAt:number}>(recorderPath,'GET',undefined,companion);
  equal(wifi.nextUploadAt-wifi.lastUploadAt,300000);
  await uploadGPS(companion,'not-selected',[[1,1],[1.01,1]],403);
  equal((await result<{uid:string}>(recorderPath,'PUT',{uid:companion.id},owner)).uid,companion.id);
  await uploadGPS(owner,'no-longer-selected',[[1,1],[1.01,1]],403);
  await uploadGPS(companion,'excursion',[[-.003,.0001],[-.002,.0001],[.002,.003],[.003,.003]],200,15);
  const mobile=await result<{uid:string;lastUploadAt:number;nextUploadAt:number}>(recorderPath,'GET',undefined,owner);
  equal(mobile.nextUploadAt-mobile.lastUploadAt,900000);
  await result(recorderPath,'PUT',{uid:owner.id},owner);
  await uploadGPS(companion,'not-selected-again',[[1,1],[1.01,1]],403);
  const settingsPath=path+'/gps/'+dayId;
  await result(settingsPath,'GET',undefined,undefined,401);
  await result(settingsPath,'GET',undefined,companion,403);
  const settings=await result<{tracks:{id:string;count:number}[];primary:string}>(settingsPath,'GET',undefined,owner);
  deepEqual(settings.tracks.map(track=>track.count),[4,4]);
  // Select the longest track by adding a fifth sample to the owner's GPS stream.
  await result(path+'/gps','POST',{batchId:'extra',trackId:'main',mode:'walk',share:true,points:[{
    id:'end',coordinates:[.0035,0],time:'2026-07-04T10:02:00Z',zone:'Europe/Amsterdam',
  }]},owner);
  const gpsInput={revision:(await result<Trip>(path,'GET',undefined,owner)).revision,zones:[{center:[0,0],radius:50}]};
  const previewPath=settingsPath+'?preview=1';
  await result(previewPath,'POST',gpsInput,companion,403);
  const beforePreview=await result<Trip>(path);
  const preview=await result<{routes:Route[];parts:GPSRoutePart[];hiddenLegs:number}>(previewPath,'POST',gpsInput,owner);
  ok(preview.hiddenLegs>0);
  equal((await result<Trip>(path)).revision,beforePreview.revision);
  deepEqual((await result<Trip>(path)).days[0].routes,beforePreview.days[0].routes);
  const segment=preview.parts.find(item=>item.count>=3);
  ok(segment);
  const editedInput={...gpsInput,routeEdits:[{segment:segment.segment,mode:'walk',cuts:[{at:1,mode:'bike'}]}]};
  const edited=await result<{routes:Route[]}>(previewPath,'POST',editedInput,owner);
  equal(edited.routes.length,preview.routes.length+1);
  ok(edited.routes.some(route=>route.mode==='bike'));
  const updated=await result<Trip>(settingsPath,'PUT',editedInput,owner);
  const visitor=await result<Trip>(path);
  deepEqual(visitor.days[0].routes,edited.routes);
  ok(visitor.days[0].routes.every(route=>route.points.every(([longitude,latitude])=>Math.abs(longitude)>=.002||Math.abs(latitude)>=.002)));
  equal('zones' in visitor,false);
  deepEqual((await result<Trip>(path+'?preview=visitor','GET',undefined,owner)).days,visitor.days);
  await result(settingsPath,'PUT',{revision:updated.revision,zones:[{center:[0,0],radius:500}]},owner);
  equal((await result<Trip>(path)).days[0].routes.length,0);
  const history=await result<{trip:Trip}>(path+'/history/'+updated.revision,'GET',undefined,owner);
  equal(history.trip.days[0].routes.length,0);
  const extraBatch={batchId:'later',trackId:'main',mode:'walk',share:true,points:[
    {id:'later-a',coordinates:[.008,0],time:'2026-07-04T10:08:00Z',zone:'Europe/Amsterdam'},
    {id:'later-b',coordinates:[.009,0],time:'2026-07-04T10:08:30Z',zone:'Europe/Amsterdam'},
  ]};
  await result(path+'/gps','POST',extraBatch,owner);
  const automatic=await result<Trip>(path);
  deepEqual(automatic.days[0].routes.map(route=>route.points),[[[.008,0],[.009,0]]]);
  await result(path+'/gps','POST',extraBatch,owner);
  equal((await result<Trip>(path)).revision,automatic.revision);
  await result(path+'/gps','POST',{...extraBatch,batchId:'draft',points:extraBatch.points.map((point,index)=>({
    ...point,id:'draft-'+index,time:point.time.replace('07-04','07-05'),
  }))},owner);
  equal((await result<Trip>(path,'GET',undefined,owner)).days.find(day=>day.id===draftId)?.routes.length,1);
  deepEqual((await result<Trip>(path)).days.map(day=>day.id),[dayId]);
  const {elements}=JSON.parse(await readFile('data/texel-roads.osm.json','utf8')) as {
    elements:{id:number;geometry:{lon:number;lat:number}[]}[];
  };
  const texel=elements.find(way=>way.id===6639269)!;
  const current=await result<Trip>(path,'GET',undefined,owner);
  const gpxId=crypto.randomUUID();
  current.days[0].routes.push({id:gpxId,mode:'walk',source:'estimated',
    points:texel.geometry.map(({lon,lat},i)=>[lon+.00002*Math.sin(i),lat+.00002*Math.cos(i)])});
  const saved=await result<Trip>(path,'PUT',current,owner);
  equal(saved.days[0].routes.find(route=>route.id===gpxId)?.networkMatch,'full');
});

test('GPS-batches maken geen reisdagen en worden later op datum gekoppeld', {skip:!allowed,timeout:30000},async()=>{
  const owner=await register('raw-gps');
  const date='2026-07-04';
  const trip=await result<Trip>('/trips','POST',tripSchema.parse({id:crypto.randomUUID(),title:'GPS datum '+nameSuffix,ownerId:owner.id,description:'',location:'',timeZone:'Europe/Amsterdam',status:'complete',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid:owner.id,name:'Reiziger',role:'owner'}],gpsMode:'android',startDate:date,endDate:'2026-07-05',days:[]}),owner,201);
  const path='/trips/'+trip.id;
  const batch={batchId:'stored-gps',mode:'walk',share:true,points:[{id:'p1',coordinates:[.001,0],time:date+'T12:00:00Z',zone:'Europe/Amsterdam'},{id:'p2',coordinates:[.002,0],time:date+'T12:02:00Z',zone:'Europe/Amsterdam'}]};
  await result(path+'/gps','POST',batch,owner);
  const empty=await result<Trip>(path,'GET',undefined,owner);
  equal(empty.days.length,0);equal(empty.revision,trip.revision);
  const day={id:crypto.randomUUID(),date,title:'Handmatig aangemaakt',description:'',published:false,revision:1,gpsMode:'android' as const,routes:[],activities:[]};
  const created=await result<Trip>(path,'PUT',{...empty,days:[day]},owner);
  ok(created.days[0].routes.length>0);
  const changed=await result<Trip>(path,'PUT',{...created,days:[{...created.days[0],date:'2026-07-05'}]},owner);
  equal(changed.days[0].routes.length,0);
  const restored=await result<Trip>(path,'PUT',{...changed,days:[{...changed.days[0],date}]},owner);
  ok(restored.days[0].routes.length>0);
});

test('GPS-publicatie wacht op de ingestelde vertraging en blijft privacyzones toepassen', {skip:!allowed,timeout:40000},async()=>{
  const owner=await register('delayed-gps');
  const shell=tripSchema.parse({id:crypto.randomUUID(),title:'GPS-vertraging '+nameSuffix,ownerId:owner.id,description:'',location:'',
    timeZone:'UTC',status:'active',privacy:'public',published:false,revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:owner.id,name:'Reiziger',role:'owner'}],days:[]});
  const trip=await result<Trip>('/trips','POST',shell,owner,201);
  const path='/trips/'+trip.id;
  const dayId=crypto.randomUUID();
  const now=Date.now();
  const points=[.008,.009,.01,.011].map((longitude,index)=>({
    id:'delayed-'+index,coordinates:[longitude,0],time:new Date(now-50000+index*100).toISOString(),zone:'UTC',
  }));
  const day={id:dayId,date:points[0].time.slice(0,10),title:'Live route',description:'',published:true,revision:1,routes:[],activities:[]};
  const published=await result<Trip>(path,'PUT',{...trip,published:true,days:[day]},owner);
  await result(path+'/gps/'+dayId,'PUT',{revision:published.revision,delayMinutes:1,zones:[{center:[.008,0],radius:25}]},owner);
  await result(path+'/gps','POST',{batchId:'delayed',mode:'walk',share:true,points},owner);
  equal((await result<Trip>(path)).days[0].routes.length,0);
  let visible:Trip|undefined;
  for(let attempt=0;attempt<36;attempt++){
    visible=await result<Trip>(path);
    if(visible.days[0].routes.length)break;
    await idle(500);
  }
  ok(visible);
  deepEqual(visible.days[0].routes.flatMap(route=>route.points),[[.009,0],[.01,0],[.011,0]]);
  equal('delayMinutes' in visible.days[0],false);
});

test('account, profiel, versiegeschiedenis en prullenbak blijven afgeschermd', {skip:!allowed,timeout:60000},async()=>{
  const owner=await register('profile'),stranger=await register('stranger');
  const saved=await result<{uid:string;bio:string;visibility:string}>('/account/profile','PUT',{
    name:'Profielreiziger',bio:'Reisdagboek voor vrienden',language:'nl',visibility:'private',showStats:false,
  },owner);
  equal(saved.uid,owner.id);
  equal(saved.bio,'Reisdagboek voor vrienden');
  equal((await send('/profiles/'+owner.id,'GET',undefined,stranger)).status,404);
  equal((await send('/profiles/'+owner.id)).status,404);
  await result('/relationships/'+owner.id+'/follow','PUT',undefined,stranger);
  const following=await result<{uid:string;name:string;available:boolean}[]>('/profiles/'+stranger.id+'/following','GET',undefined,stranger);
  equal(following.length,1);
  equal(following[0].name,'Afgeschermd profiel');
  equal(following[0].available,false);
  ok(following[0].uid!==owner.id);
  const followers=await result<{uid:string}[]>('/profiles/'+owner.id+'/followers','GET',undefined,owner);
  deepEqual(followers.map(person=>person.uid),[stranger.id]);
  await result('/profiles/'+owner.id+'/followers','GET',undefined,stranger,404);
  const photo=Uint8Array.from(await readFile('apps/web/public/icon-192.png'));
  const uploaded=await send('/account/avatar','PUT',photo,owner,{'Content-Type':'image/png'});
  equal(uploaded.status,200,'Profielfoto opslaan '+(await uploaded.text()));
  equal((await send('/profiles/'+owner.id+'/avatar','GET',undefined,stranger)).status,404);
  equal((await send('/profiles/'+owner.id+'/avatar','GET',undefined,owner)).status,200);
  const exported=await result<{profiles:unknown[];trips:unknown[]}>('/account/export','GET',undefined,owner);
  ok(exported.profiles.length>=1);
  equal(exported.trips.length,0);
  const shell=tripSchema.parse({id:crypto.randomUUID(),title:'Tijdelijke reis '+nameSuffix,ownerId:owner.id,description:'',
    location:'',timeZone:'Europe/Amsterdam',status:'planned',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:owner.id,name:'Profielreiziger',role:'owner'}],days:[]});
  const created=await result<Trip>('/trips','POST',shell,owner,201);
  const updated=await result<Trip>('/trips/'+created.id,'PUT',{...created,description:'Een wijziging',privacy:'public',scheduledAt:new Date(Date.now()+1500).toISOString()},owner);
  equal((await send('/trips/'+created.id)).status,404);
  let published=false;
  for(let attempt=0;attempt<12;attempt++){
    published=(await result<Trip>('/trips/'+created.id,'GET',undefined,owner)).published;
    if(published)break;
    await idle(1000);
  }
  equal(published,true,'De geplande publicatie moet automatisch zichtbaar worden.');
  equal((await send('/trips/'+created.id)).status,200);
  const history=await result<{revision:number}[]>('/trips/'+created.id+'/history','GET',undefined,owner);
  ok(history.some(item=>item.revision===1));
  equal((await send('/trips/'+created.id+'/history','GET',undefined,stranger)).status,403);
  if(process.env.TRAVEL360_KEEP_TEST_DATA==='1')return;
  await result('/trips/'+created.id,'DELETE',undefined,owner);
  const trash=await result<Trip[]>('/trash','GET',undefined,owner);
  ok(trash.some(item=>item.id===created.id));
  equal((await send('/trash','GET',undefined,stranger)).status,200);
  equal((await send('/trips/'+created.id,'GET',undefined,stranger)).status,404);
  const restored=await result<Trip>('/trash/'+created.id,'POST',{},owner);
  equal(restored.published,false);
  await result('/trips/'+created.id,'DELETE',undefined,owner);
  await result('/trash/'+created.id,'DELETE',{confirmation:created.title},owner);
  equal((await send('/trips/'+created.id,'GET',undefined,owner)).status,404);
  const deleted=await result<{status:string}>('/account/delete','POST',{password:owner.password,confirmation:'VERWIJDER MIJN ACCOUNT'},owner,202);
  equal(deleted.status,'processing');
  for(let attempt=0;attempt<12;attempt++){
    if((await send('/account','GET',undefined,owner)).status===401)break;
    await idle(1000);
  }
  equal((await send('/account','GET',undefined,owner)).status,401);
});

test('verificatie en wachtwoordherstel leveren een werkende mailretourlink', {skip:!allowed,timeout:45000},async()=>{
  const account=await register('mail');
  async function mailLink(action:'verify'|'reset'){
    for(let attempt=0;attempt<24;attempt++){
      const inbox=await fetch('http://127.0.0.1:8026/api/v1/messages').then(response=>response.json()) as {messages:{ID:string;To:unknown}[]};
      for(const message of inbox.messages??[]){
        if(!JSON.stringify(message.To).includes(account.email!))continue;
        const detail=await fetch('http://127.0.0.1:8026/api/v1/message/'+message.ID).then(response=>response.json()) as {Text?:string;HTML?:string};
        const content=((detail.Text??'')+'\n'+(detail.HTML??'')).replaceAll('&amp;','&');
        const link=content.match(/https?:\/\/[^\s"'<>]+/gu)?.map(value=>value.replace(/[.)]+$/u,''))
          .find(value=>value.includes('action='+action));
        if(link)return new URL(link);
      }
      await idle(500);
    }
    throw new Error('Retourlink niet ontvangen in de lokale mailvanger.');
  }
  await result('/account/verify','POST',{},account);
  const verify=await mailLink('verify');
  await result('/account/verify/confirm','POST',{userId:verify.searchParams.get('userId'),secret:verify.searchParams.get('secret')},account);
  const verified=await result<{verified:boolean}>('/account','GET',undefined,account);
  equal(verified.verified,true);
  await result('/account/recovery','POST',{email:account.email});
  const reset=await mailLink('reset');
  const password='Nieuw-'+crypto.randomUUID();
  await result('/account/recovery/confirm','POST',{userId:reset.searchParams.get('userId'),secret:reset.searchParams.get('secret'),password});
  const login=await send('/account/login','POST',{email:account.email,password});
  equal(login.status,200);
});

test('beheerder handelt privacyverzoeken en meldingen af', {skip:!allowed||!process.env.APPWRITE_API_KEY,timeout:45000},async()=>{
  const member=await register('privacy'),admin=await register('admin-check');
  const labelled=await fetch(process.env.APPWRITE_ENDPOINT+'/users/'+admin.id+'/labels',{method:'PUT',
    headers:{'X-Appwrite-Project':process.env.APPWRITE_PROJECT_ID!,'X-Appwrite-Key':process.env.APPWRITE_API_KEY!,'Content-Type':'application/json'},
    body:JSON.stringify({labels:['travel360admin']})});
  equal(labelled.status,200,'Adminlabel instellen in het geïsoleerde project.');
  equal((await result<{admin:boolean}>('/account','GET',undefined,admin)).admin,true);
  equal((await send('/admin/users','GET',undefined,member)).status,403);
  equal((await send('/admin/trips','GET',undefined,member)).status,403);
  equal((await send('/admin/films','GET',undefined,member)).status,403);
  equal((await send('/admin/exports','GET',undefined,member)).status,403);
  await result<{rendering:boolean}>('/admin/films','GET',undefined,admin);
  await result<{building:number}>('/admin/exports','GET',undefined,admin);
  equal((await send('/admin/films/'+crypto.randomUUID()+'/cancel','POST',{reason:'Proef'},admin)).status,409);
  equal((await send('/admin/exports/'+crypto.randomUUID()+'/cancel','POST',{reason:'Proef'},admin)).status,409);
  const users=await result<{manage:boolean;users:{id:string;enabled:boolean|null;email?:string}[]}>('/admin/users?q='+encodeURIComponent(member.id), 'GET',undefined,admin);
  ok(users.users.some(user=>user.id===member.id&&user.enabled!==false&&user.email===undefined));
  await result('/admin/users/'+admin.id,'PATCH',{enabled:false,reason:'Zelftest'},admin,403);
  await result('/profiles/'+member.id+'/report','POST',{reason:'Proefmelding profiel'},admin);
  const request=await result<{id:string}>('/account/privacy-request','POST',{type:'export',message:'Graag hulp bij export.'},member,201);
  equal((await send('/admin/reports','GET',undefined,member)).status,403);
  equal((await send('/admin/reports/'+request.id+'/resolve','POST',{resolution:'Afgehandeld.'},member)).status,403);
  const reports=await result<{id:string;kind:string;status:string}[]>('/admin/reports','GET',undefined,admin);
  ok(reports.some(report=>report.id===request.id&&report.kind==='privacy'&&report.status==='privacy'));
  ok(reports.some(report=>report.kind==='profile'));
  await result('/admin/reports/'+request.id+'/resolve','POST',{resolution:'Export uitgelegd.'},admin);
  equal((await send('/admin/reports/'+request.id+'/resolve','POST',{resolution:'Tweede keer.'},admin)).status,409);
  const requests=await result<{id:string;status:string;resolution:string}[]>('/account/privacy-requests','GET',undefined,member);
  ok(requests.some(item=>item.id===request.id&&item.status==='resolved'&&item.resolution==='Export uitgelegd.'));

  const shell=tripSchema.parse({id:crypto.randomUUID(),title:'Melding '+nameSuffix,ownerId:member.id,description:'',
    location:'',timeZone:'Europe/Amsterdam',status:'active',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:member.id,name:'Dezelfde reiziger',role:'owner'}],days:[]});
  const created=await result<Trip>('/trips','POST',shell,member,201);
  await result('/trips/'+created.id,'PUT',{...created,privacy:'public',published:true},member);
  const comment=await result<{id:string}>('/trips/'+created.id+'/comments','POST',{body:'Te verbergen testreactie'},member,201);
  await result('/trips/'+created.id+'/comments/'+comment.id+'/report','POST',{reason:'Proefmelding'},admin);
  const reported=await result<{id:string;commentId?:string}[]>('/admin/reports','GET',undefined,admin);
  const item=reported.find(report=>report.commentId===comment.id);
  ok(item);
  await result('/admin/reports/'+item.id+'/resolve','POST',{resolution:'Reactie verborgen.',hideComment:true},admin);
  const comments=await result<{body:string}[]>('/trips/'+created.id+'/comments','GET',undefined,member);
  equal(comments.find(item=>item.body==='Reactie verwijderd.')?.body,'Reactie verwijderd.');
  const tripPath='/trips/'+created.id;
  const current=await result<Trip>(tripPath,'GET',undefined,member);
  const dayId=crypto.randomUUID();
  await result(tripPath,'PUT',{...current,tags:['Texel'],days:[{id:dayId,title:'Verborgen datum',date:'2026-07-04',description:'',published:false,revision:1,routes:[],activities:[]}]},member);
  equal((await send(tripPath+'/comments?paged=1&target='+dayId)).status,404);
  const scoped=await result<{id:string}>(tripPath+'/comments','POST',{body:'Conceptreactie',target:dayId},member,201);
  await result(tripPath+'/comments/'+scoped.id,'PATCH',{body:'Aangepaste conceptreactie'},member);
  const byDay=await result<{comments:{body:string;editedAt:string}[]}>(tripPath+'/comments?paged=1&target='+dayId,'GET',undefined,member);
  equal(byDay.comments[0].body,'Aangepaste conceptreactie');
  ok(byDay.comments[0].editedAt);
  const publicSearch=await result<{trips:Trip[]}>('/search?tag=Texel&date=2026-07-04');
  ok(!publicSearch.trips.some(trip=>trip.id===created.id));
  await result('/saved/'+created.id,'PUT',undefined,admin);
  ok((await result<{favorites:Trip[]}>('/saved','GET',undefined,admin)).favorites.some(trip=>trip.id===created.id));
  const moderation=await result<{trips:{id:string;title:string;description?:string;days?:unknown[]}[]}>('/admin/trips?q='+encodeURIComponent(created.title),'GET',undefined,admin);
  const publicRow=moderation.trips.find(trip=>trip.id===created.id);
  ok(publicRow&&publicRow.description===undefined&&publicRow.days===undefined,'Beheerzoekresultaten bevatten alleen openbare samenvattingen.');
  const review=await result<Trip>(tripPath,'GET',undefined,member);
  equal((await send('/admin/trips/'+created.id+'/unpublish','POST',{revision:review.revision,reason:'Testmoderatie'},member)).status,403);
  equal((await send('/admin/trips/'+created.id+'/unpublish','POST',{revision:review.revision-1,reason:'Testmoderatie'},admin)).status,409);
  await result('/admin/trips/'+created.id+'/unpublish','POST',{revision:review.revision,reason:'Testmoderatie'},admin);
  equal((await send(tripPath,'GET')).status,404);
  equal((await result<Trip>(tripPath,'GET',undefined,member)).published,false);
  ok((await result<{entries:{action:string;target:string}[]}>('/admin/audit','GET',undefined,admin)).entries.some(item=>item.action==='unpublish-trip'&&item.target===created.id));
  const latest=await result<Trip>(tripPath,'GET',undefined,member);
  await result(tripPath,'PUT',{...latest,privacy:'private'},member);
  equal((await result<{favorites:Trip[]}>('/saved','GET',undefined,admin)).favorites.some(trip=>trip.id===created.id),false);
  if(users.manage){
    const disabled=await result<{enabled:boolean}>('/admin/users/'+member.id,'PATCH',{enabled:false,reason:'Tijdelijk uitschakelen in de geïsoleerde proef.'},admin);
    equal(disabled.enabled,false);
    equal((await send('/account','GET',undefined,member)).status,401);
    await result('/admin/users/'+member.id,'PATCH',{enabled:true,reason:'Proef afgerond.'},admin);
  }else await result('/admin/users/'+member.id,'PATCH',{enabled:false,reason:'Tijdelijk uitschakelen in de geïsoleerde proef.'},admin,503);

  const retiring=await register('delete-check');
  equal((await send('/profiles/'+retiring.id)).status,200);
  await result('/account/delete','POST',{password:retiring.password,confirmation:'VERWIJDER MIJN ACCOUNT'},retiring,202);
  let removed=false;
  for(let attempt=0;attempt<15;attempt++){
    removed=(await send('/profiles/'+retiring.id)).status===404;
    if(removed)break;
    await idle(1000);
  }
  equal(removed,true,'Het profiel moet na accountverwijdering uit de database verdwijnen.');
});

