import {defaultMapStyle} from '../packages/maps.ts';
import {dateInTrip,publication} from '../packages/publication.ts';
import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {isIP} from 'node:net';
import {randomBytes} from 'node:crypto';
import {Readable} from 'node:stream';
import type {ReadableStream as NodeReadableStream} from 'node:stream/web';
import {pipeline} from 'node:stream/promises';
import {configure} from '@zip.js/zip.js';
import {z} from 'zod';
import {changeGPSMode,dayGPSMode,recordsGPSOnDate,canManage,companionChangesAllowed,companionEdits,tripContent,date,forViewer,getAsset,id,memberPermissions,permitted,title,trip as tripSchema,tripRole,type Trip} from '../packages/domain.ts';
import {gpsSettings,isGPSRoute} from '../packages/gps.ts';
import {approvePairing,claimPairing,createPairing,hostPairing,receiverConnection,tvCookie,tvMediaTrip} from './tv.ts';
import {progressKey,type Progress} from '../packages/story.ts';
import {notificationSettings,playbackSettings} from '../packages/preferences.ts';
import {drainDayNotifications,noticeSettings,notify,updatePushDevice,type Notice} from './day-notifications.ts';
import {atomic,available,call,create,HttpError,isolatedDevelopment,keyFor,list,listAll,need,put,remove,row,update} from './appwrite.ts';
import {blocked,canSee,decorate,link,loadTrip,readable,type Account,type Profile,type Relationship,type Upload} from './access.ts';
import {bytes,originalBucket,playbackBucket,receive,serve,serveLogical} from './media.ts';
import {cancelAdminExport,exportOverview,exportPreparation,pruneExports,streamExport} from './exports.ts';
import {adminAudit,adminUploads,adminUsers,adminSummary,adminPublicTrips,unpublishPublicTrip,changeUserStatus,retryUpload} from './admin.ts';
import {exportMovie,prepareCastMovie,stopCastMovie,streamCastMovie,startMovieJob,movieJobStatus,cancelMovieJob,movieOverview,cancelAdminMovie} from './movie.ts';
import {accountExport,avatar,configureAccountCleanup,deleteAccount,getProfile,privacyRequest,purgeAccount,relations,saveProfile} from './profiles.ts';
import {makeAvatar} from './avatar.ts';
import {createLinkedTrip,mutate,publishDue,tripEvents,tripLinkKey,withoutGPS,type History} from './trips.ts';
import {tripSlug} from '../packages/links.ts';
import {batchDates,batchInput,dayGPSSettings,dayTracks,livePositions,planGPS,publishDelayedGPS,saveGPS,tripBatches,journeyRoutes,gpsRecorder,assignGPSRecorder,gpsUploadStatus,recordGPSUpload,type Batch} from './gps.ts';
import {estimateDayRoute,searchPlaces} from './location-routing.ts';
import {readiness} from './readiness.ts';

configure({useWebWorkers:false});
const origin=new URL(process.env.WEB_ORIGIN||'http://localhost:5173').origin;
const mobileHeader='x-travel360-native';
const cookie='travel360_session';
const safeId=(value:string|undefined)=>id.parse(value);
const email=z.email().max(254);
const password=z.string().min(8).max(256);
const body=async <T>(req:IncomingMessage,schema:z.ZodType<T>)=>{
  try{return schema.parse(JSON.parse(new TextDecoder().decode(await bytes(req,2*1024*1024))));}
  catch(error){if(error instanceof HttpError)throw error;throw new HttpError(400,'Controleer de ingevulde gegevens.');}
};
type AppwriteUser={$id:string;name:string;email:string;emailVerification:boolean;labels?:string[]};
function user(data:AppwriteUser):Account{return {id:data.$id,name:data.name,email:data.email,verified:data.emailVerification,admin:data.labels?.includes('travel360admin')??false};}
const actor=(account?:Account)=>{need(account,401,'Log in om verder te gaan.');return account;};
function json(res:ServerResponse,data:unknown,status=200){
  res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});
  res.end(JSON.stringify(data));
}
function secret(req:IncomingMessage){
  if(!req.headers.origin&&req.headers[mobileHeader]==='1'&&req.headers.authorization?.startsWith('Bearer '))
    return req.headers.authorization.slice(7,520);
  return req.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith(cookie+'='))?.slice(cookie.length+1,520);
}
function setCookie(res:ServerResponse,value:string){
  const attributes='; Path=/api; HttpOnly; SameSite=Lax'+(origin.startsWith('https:')?'; Secure':'');
  res.setHeader('Set-Cookie',cookie+'='+value+attributes+(value?'; Max-Age=31536000':'; Max-Age=0'));
}
const localRequests=new Map<string,{count:number;until:number}>();
function rate(req:IncomingMessage){
  const now=Date.now();
  const peer=req.socket.remoteAddress??'none';
  const forwarded=req.headers['x-travel360-client-ip'];
  const localProxy=process.env.TRAVEL360_TRUST_LOCAL_PROXY==='1'&&['127.0.0.1','::1','::ffff:127.0.0.1'].includes(peer);
  const address=localProxy&&typeof forwarded==='string'&&isIP(forwarded)?forwarded:peer;
  const recent=localRequests.get(address);
  if(recent&&recent.until>now){recent.count++;need(recent.count<=360,429,'Te veel verzoeken. Probeer het over een minuut.');}
  else{
    if(localRequests.size>2000)for(const [key,value] of localRequests)if(value.until<=now)localRequests.delete(key);
    localRequests.set(address,{count:1,until:now+60000});
  }
}
function browserWrite(req:IncomingMessage,session?:string){
  if(['GET','HEAD'].includes(req.method??''))return;
  if(req.headers.origin) need(req.headers.origin===origin,403,'Deze herkomst is niet toegestaan.');
  else if(session&&req.headers[mobileHeader]!=='1')throw new HttpError(403,'Deze aanvraag mist de webherkomst.');
  if(req.headers['sec-fetch-site']==='cross-site')throw new HttpError(403,'Deze herkomst is niet toegestaan.');
}
type Comment={id:string;authorId:string;author:string;body:string;parentId?:string;target?:string;createdAt:string;editedAt?:string};
type Report={type?:'export'|'delete';uid?:string;profileId?:string;message?:string;reason?:string;commentId?:string;createdAt?:string;resolution?:string;resolvedAt?:string;resolvedBy?:string};
type Invitation={tripId:string;by:string;expires:string;acceptedBy?:string;targetUid?:string};
type Event={tripId:string;dayId:string;slideId:string;revision:number;complete:boolean;slides?:string[]};
configureAccountCleanup(async(before,next)=>{
  const current=await row<Trip>('trips',before.id);
  return mutate(before,tripSchema.parse(next),undefined,'deleted-user',current?.state==='deleted'?'deleted':undefined);
});
async function progress(uid:string,trips:Trip[]){
  const allowed=new Map(trips.map(trip=>[trip.id,trip]));
  const values:Progress={};
  let cursor:string|undefined;
  for(let page=0;page<20;page++){
    const current=await list<Event>('progress',{actor:uid},100,cursor,'newest');
    for(const entry of current){
      const {tripId,dayId,slideId,revision,complete}=entry.value;
      if(!allowed.get(tripId)?.days.some(day=>day.id===dayId))continue;
      const key=progressKey(tripId,dayId);
      const item=values[key]??{revision,completed:[]};
      item.revision=Math.max(item.revision,revision);
      if(entry.state==='seen'){
        item.seenRevision=Math.max(item.seenRevision??0,revision);
        item.completed=[...new Set([...item.completed,...(entry.value.slides??[])])];
        values[key]=item;
        continue;
      }
      if(complete&&!item.completed.includes(slideId))item.completed.push(slideId);
      if(!complete&&!item.last)item.last=slideId;
      values[key]=item;
    }
    if(current.length<100)break;
    cursor=current.at(-1)?.$id;
  }
  return values;
}
type Search={term:string;on?:string;tag?:string};
async function discover(account?:Account,search?:Search){
  if(!account&&!search)return [];
  const found:Trip[]=[];
  let cursor:string|undefined;
  for(let page=0;page<10&&found.length<100;page++){
    const records=await list<Trip>('trips',{},50,cursor,'newest');
    for(const record of records){
      const trip=record.value;
      if(record.state==='deleted')continue;
      if(!search&&account&&!tripRole(trip,account.id)&&(!await link(account.id,trip.ownerId,'follow')||await blocked(account.id,trip.ownerId)))continue;
      if(!await canSee(trip,account?.id))continue;
      const visible=forViewer(trip,account?.id);
      if(search){
        const words=[visible.title,visible.location,visible.description,...(visible.tags??[]),...visible.days.map(day=>day.date)];
        if(search.term&&!words.join(' ').toLowerCase().includes(search.term))continue;
        if(search.tag&&!visible.tags?.some(tag=>tag.toLowerCase()===search.tag))continue;
        if(search.on&&!visible.days.some(day=>day.date===search.on))continue;
      }
      found.push(await readable(trip.id,account?.id));
      if(found.length>=100)break;
    }
    if(records.length<50)break;
    cursor=records.at(-1)?.$id;
  }
  return found;
}
function commentTarget(trip:Trip,target?:string){
  return !target||trip.days.some(day=>day.id===target||day.activities.some(activity=>activity.id===target||activity.media.some(asset=>asset.id===target)));
}
async function commentList(trip:Trip,uid?:string,target?:string,cursor?:string,paged=false){
  const limit=paged?24:100;
  const rows=await list<Comment>('comments',{scope:trip.id},limit,cursor,'oldest');
  const filtered=rows.filter(({value})=>value.target===target&&commentTarget(trip,value.target));
  const comments=await Promise.all(filtered.map(async ({state,value:comment})=>{
    if(uid&&await blocked(uid,comment.authorId))return {...comment,authorId:'',author:'Verborgen',body:'Reactie verborgen',removed:true,likes:0,liked:false};
    if(state==='removed')return {...comment,removed:true,likes:0,liked:false};
    const likes=await listAll('likes',{scope:comment.id});
    return {...comment,likes:likes.length,liked:!!uid&&likes.some(like=>like.actor===uid)};
  }));
  return paged?{comments,next:rows.length===limit?rows.at(-1)?.$id:undefined}:comments;
}
async function handle(req:IncomingMessage,res:ServerResponse){
  const url=new URL(req.url??'/','http://localhost');
  const tvMedia=url.pathname.startsWith('/api/v1/tv/trips/');
  const path=tvMedia?url.pathname.replace('/api/v1/tv/trips/','/api/v1/trips/'):url.pathname;
  const [,api,version,group,second,action,resource,tail]=path.split('/');
  if(tvMedia)need(req.method==='GET'&&(action==='assets'||action==='hls'),404,'Deze pagina bestaat niet.');
  need(api==='api'&&version==='v1',404,'Deze pagina bestaat niet.');
  const method=req.method;
  if(group==='health'&&method==='GET'){
    if(second==='ready'){
      const state=await readiness();
      return json(res,{ok:state==='ready',state,isolatedDevelopment},state==='ready'?200:503);
    }
    if(!second)return json(res,{ok:true,appwriteConfigured:available,isolatedDevelopment});
  }
  if(group==='feed'&&!available&&method==='GET')return json(res,{trips:[],progress:{},configured:false});
  need(available,503,'Er is nog geen geïsoleerd Appwrite-project aangesloten.');
  rate(req);
  if(group==='tv'&&second==='movie'&&action&&/^[A-Za-z0-9_-]{43}\.mp4$/u.test(action)&&['GET','HEAD','OPTIONS'].includes(method??'')){
    return streamCastMovie(req,res,action.slice(0,-4));
  }
  const session=secret(req);
  browserWrite(req,session);
  const account=session?await call<AppwriteUser>('/account','GET',undefined,{session}).then(user).catch(error=>{
    if(error instanceof HttpError&&[401,403].includes(error.status)){setCookie(res,'');return undefined;}
    throw error;
  }):undefined;
  if(group==='admin'){
    const admin=actor(account);
    need(admin.admin,403,'Alleen een beheerder kan dit onderdeel openen.');
    const cursor=url.searchParams.get('cursor')||undefined;
    if(cursor)safeId(cursor);
    if(second==='users'&&!action&&method==='GET')return json(res,await adminUsers((url.searchParams.get('q')??'').trim().slice(0,128),cursor));
    if(second==='users'&&action&&!resource&&method==='PATCH'){
      const input=await body(req,z.object({enabled:z.boolean(),reason:z.string().trim().min(1).max(600)}));
      return json(res,await changeUserStatus(safeId(action),input.enabled,admin.id,input.reason));
    }
    if(second==='uploads'&&!action&&method==='GET')return json(res,await adminUploads());
    if(second==='uploads'&&action&&resource==='retry'&&method==='POST'){
      await retryUpload(safeId(action),admin.id);
      return json(res,{ok:true});
    }
    if(second==='audit'&&!action&&method==='GET')return json(res,await adminAudit(cursor));
    if(second==='exports'&&!action&&method==='GET')return json(res,await exportOverview());
    if(second==='exports'&&action&&resource==='cancel'&&method==='POST'){
      const {reason}=await body(req,z.object({reason:z.string().trim().min(1).max(600)}));
      await cancelAdminExport(safeId(action),admin.id,reason);return json(res,{ok:true});
    }
    if(second==='films'&&!action&&method==='GET')return json(res,movieOverview());
    if(second==='films'&&action&&resource==='cancel'&&method==='POST'){
      const {reason}=await body(req,z.object({reason:z.string().trim().min(1).max(600)}));
      cancelAdminMovie(safeId(action));
      await create('audit',crypto.randomUUID(),{action:'cancel-film',reason,at:new Date().toISOString()},
        {scope:action,actor:admin.id,state:'admin-action'});
      return json(res,{ok:true});
    }
    if(second==='summary'&&method==='GET')return json(res,await adminSummary());
    if(second==='trips'&&!action&&method==='GET')return json(res,await adminPublicTrips((url.searchParams.get('q')??'').slice(0,160),cursor));
    if(second==='trips'&&action&&resource==='unpublish'&&method==='POST'){
      const input=await body(req,z.object({revision:z.number().int().positive(),reason:z.string().trim().min(1).max(600)}));
      return json(res,await unpublishPublicTrip(safeId(action),input.revision,admin.id,input.reason));
    }
    if(second==='reports'&&!action&&method==='GET'){
      const reports=await listAll<Report>('reports',{});
      return json(res,reports.filter(report=>['open','privacy','resolved'].includes(report.state)).map(report=>({
        id:report.$id,kind:report.value.profileId?'profile':report.state==='privacy'||report.value.type?'privacy':'comment',status:report.state,
        reporterId:report.actor,tripId:report.state==='privacy'||report.value.type||report.value.profileId?undefined:report.scope,
        ...report.value,
      })).sort((a,b)=>(b.createdAt??'').localeCompare(a.createdAt??'')));
    }
    if(second==='reports'&&action&&resource==='resolve'&&method==='POST'){
      const reportId=safeId(action);
      const {resolution,hideComment}=await body(req,z.object({resolution:z.string().trim().min(1).max(1000),hideComment:z.boolean().default(false)}));
      await atomic(async tx=>{
        const report=await row<Report>('reports',reportId,tx);
        need(report&&['open','privacy'].includes(report.state),409,'Dit verzoek is al afgehandeld.');
        need(!hideComment||report.state==='open'&&!!report.value.commentId,400,'Alleen een gerapporteerde reactie kan worden verborgen.');
        if(hideComment){
          const comment=await row<Comment>('comments',report.value.commentId!,tx);
          need(comment?.scope===report.scope,404,'Deze reactie bestaat niet meer.');
          await update('comments',comment.$id,{...comment.value,body:'Reactie verwijderd.'},{scope:comment.scope,actor:comment.actor,state:'removed'},tx);
        }
        await update('reports',reportId,{...report.value,resolution,resolvedAt:new Date().toISOString(),resolvedBy:admin.id},
          {scope:report.scope,actor:report.actor,state:'resolved'},tx);
        await create('audit',crypto.randomUUID(),{reportId,action:hideComment?'hide-comment':'resolve',by:admin.id,at:new Date().toISOString()},
          {scope:reportId,actor:admin.id,state:'admin-action'},tx);
      });
      return json(res,{ok:true});
    }
  }
  if(group==='profiles'&&second&&action==='report'&&method==='POST'){
    const signedIn=actor(account);
    const profileId=safeId(second);
    need(profileId!==signedIn.id,400,'Je kunt je eigen profiel niet melden.');
    await getProfile(profileId,signedIn.id);
    const {reason}=await body(req,z.object({reason:z.string().trim().min(1).max(600)}));
    await put<Report>('reports',keyFor('profile',profileId,signedIn.id),{reason,profileId,createdAt:new Date().toISOString()},{scope:profileId,actor:signedIn.id,state:'open'});
    return json(res,{ok:true});
  }
  if(group==='profiles'&&second&&method==='GET'){
    const uid=safeId(second);
    if(action==='avatar'){
      const photo=await avatar(uid,account?.id);
      need(photo.body,404,'Er is geen profielfoto.');
      res.writeHead(200,{'Content-Type':'image/webp'});
      await pipeline(Readable.fromWeb(photo.body as NodeReadableStream<Uint8Array>),res);return;
    }
    if(action&&['followers','following','friends'].includes(action))return json(res,await relations(uid,action as 'followers'|'following'|'friends',actor(account).id));
    const person=await getProfile(uid,account?.id,account?.name);
    const trips=(await listAll<Trip>('trips',{actor:uid})).filter(entry=>entry.state!=='deleted');
    const visible=[];
    for(const entry of trips)if(await canSee(entry.value,account?.id))visible.push(await readable(entry.$id,account?.id));
    return json(res,{profile:person,trips:visible});
  }
  if(group==='events'&&method==='GET'){
    const uid=actor(account).id,tripId=safeId(url.searchParams.get('trip')??undefined);
    await readable(tripId,uid);
    res.writeHead(200,{'Content-Type':'text/event-stream','Connection':'keep-alive','X-Accel-Buffering':'no'});
    res.write(': connected\n\n');
    let checking=false,last=0;
    const check=async()=>{
      if(checking||res.destroyed)return;
      checking=true;
      try{
        await call('/account','GET',undefined,{session});
        const trip=await readable(tripId,uid);
        if(trip.revision!==last){last=trip.revision;res.write('event: change\ndata: '+JSON.stringify({revision:last})+'\n\n');}
      }catch(error){
        if(error instanceof HttpError&&[401,403,404].includes(error.status)){
          res.write('event: revoked\ndata: {}\n\n');res.end();
        }
      }finally{checking=false;}
    };
    const changed=(id:string)=>{if(id===tripId)void check();};
    const commentsChanged=(id:string)=>{
      if(id!==tripId||res.destroyed)return;
      void readable(tripId,uid).then(()=>{if(!res.destroyed)res.write('event: comments\ndata: {}\n\n');}).catch(()=>void check());
    };
    tripEvents.on('change',changed);
    tripEvents.on('comments',commentsChanged);
    const interval=setInterval(()=>{res.write(': heartbeat\n\n');void check();},5000);
    res.on('close',()=>{clearInterval(interval);tripEvents.off('change',changed);tripEvents.off('comments',commentsChanged);});
    void check();return;
  }
  if(group==='trash'){
    const signedIn=actor(account);
    if(!second&&method==='GET')return json(res,(await listAll<Trip>('trips',{actor:signedIn.id,state:'deleted'})).map(entry=>entry.value));
    if(second&&method==='POST'){
      const entry=await row<Trip>('trips',safeId(second));
      need(entry?.state==='deleted'&&entry.value.ownerId===signedIn.id,404,'Deze reis staat niet in je prullenbak.');
      const next={...entry.value,published:false,scheduledAt:undefined,revision:entry.value.revision+1,updatedAt:new Date().toISOString()};
      await mutate(entry.value,next,undefined,signedIn.id,'draft');return json(res,next);
    }
    if(second&&method==='DELETE'){
      const entry=await row<Trip>('trips',safeId(second));
      need(entry?.state==='deleted'&&entry.value.ownerId===signedIn.id,404,'Deze reis staat niet in je prullenbak.');
      const {confirmation}=await body(req,z.object({confirmation:z.string()}));
      need(confirmation===entry.value.title,400,'Typ de reisnaam om definitief te verwijderen.');
      const {eraseMedia}=await import('./profiles.ts');
      for(const file of await listAll<Upload>('uploads',{scope:entry.$id})){await eraseMedia(file.value);await remove('uploads',file.$id);}
      for(const table of ['audit','guards','comments','gps','progress','invitations','notifications','reports','exports','favorites','settings'] as const)
        for(const row of await listAll(table,{scope:entry.$id}))await remove(table,row.$id);
      await remove('trips',entry.$id);return json(res,{ok:true});
    }
  }

  if(group==='account'){
    if(second==='profile'){
      const signedIn=actor(account);
      if(method==='GET')return json(res,await getProfile(signedIn.id,signedIn.id,signedIn.name));
      if(method==='PUT')return json(res,await saveProfile(signedIn,await body(req,z.object({
        name:title.max(128),bio:z.string().max(1200),language:z.enum(['nl','en']),visibility:z.enum(['public','friends','private']),showStats:z.boolean(),
      })),session!));
    }
    if(second==='avatar'&&method==='PUT'){
      const signedIn=actor(account);
      const avatarId=await makeAvatar(signedIn.id,await bytes(req,5*1024*1024),String(req.headers['content-type']));
      const saved=await saveProfile(signedIn,{avatarId},session!);
      return json(res,saved);
    }
    if(second==='export'&&method==='GET'){
      res.setHeader('Content-Disposition','attachment; filename="Travel360-account.json"');
      return json(res,await accountExport(actor(account)));
    }
    if(second==='privacy-request'&&method==='POST'){
      const input=await body(req,z.object({type:z.enum(['export','delete']),message:z.string().max(2000)}));
      return json(res,await privacyRequest(actor(account).id,input.type,input.message),201);
    }
    if(second==='privacy-requests'&&method==='GET'){
      const uid=actor(account).id;
      const requests=await listAll<Report>('reports',{actor:uid});
      return json(res,requests.filter(request=>!!request.value.type).map(request=>({id:request.$id,type:request.value.type,
        message:request.value.message,status:request.state,createdAt:request.value.createdAt,
        resolution:request.value.resolution,resolvedAt:request.value.resolvedAt})).sort((a,b)=>(b.createdAt??'').localeCompare(a.createdAt??'')));
    }
    if(second==='delete'&&method==='POST'){
      const input=await body(req,z.object({password,confirmation:z.literal('VERWIJDER MIJN ACCOUNT')}));
      await deleteAccount(actor(account),input.password,session!);
      setCookie(res,'');return json(res,{ok:true,status:'processing'},202);
    }
    if(second==='media'&&action&&method==='GET'){
      const entry=await row<Upload>('uploads',safeId(action));
      need(entry?.actor===actor(account).id,404,'Dit bestand bestaat niet.');
      const media=await serveLogical(originalBucket,entry.value.originalId,entry.value.total,entry.value.originalSplit,req.headers.range);
      need(media.body,502,'Dit bestand kon niet worden geladen.');
      for(const field of ['content-length','content-range','accept-ranges']){const value=media.headers.get(field);if(value)res.setHeader(field,value);}
      res.writeHead(media.status,{'Content-Type':entry.value.mime,'Content-Disposition':'attachment'});
      await pipeline(Readable.fromWeb(media.body as NodeReadableStream<Uint8Array>),res);return;
    }
    if(second==='preferences'){
      const uid=actor(account).id;
      if(method==='GET'){
        const stored=await row('settings',uid);
        const parsed=playbackSettings.safeParse(stored?.value);
        return json(res,parsed.success?parsed.data:null);
      }
      if(method==='PUT'){
        const preferences=await body(req,playbackSettings);
        await put('settings',uid,preferences,{scope:uid,actor:uid,state:'active'});
        return json(res,preferences);
      }
    }
    if(second==='sessions'){
      actor(account);
      if(!action&&method==='GET'){
        type Session={$id:string;current:boolean;clientName:string;deviceName:string;osName:string;$createdAt:string;expire:string};
        const result=await call<{sessions:Session[]}>('/account/sessions','GET',undefined,{session});
        return json(res,result.sessions.map(item=>({
          id:item.$id,current:item.current,client:item.clientName,device:item.deviceName,
          os:item.osName,createdAt:item.$createdAt,expiresAt:item.expire,
        })));
      }
      if(method==='DELETE'){
        if(action){
          const target=safeId(action);
          const current=await call<{$id:string}>('/account/sessions/current','GET',undefined,{session});
          await call('/account/sessions/'+target,'DELETE',undefined,{session});
          if(target===current.$id)setCookie(res,'');
          return json(res,{ok:true,current:target===current.$id});
        }
        await call('/account/sessions','DELETE',undefined,{session});
        setCookie(res,'');
        return json(res,{ok:true,current:true});
      }
    }
    if(second==='password'&&method==='PATCH'){actor(account);const input=await body(req,z.object({oldPassword:z.string().min(1).max(256),password}));await call('/account/password','PATCH',input,{session});return json(res,{ok:true});}
    if(!second&&method==='GET'){
      const signedIn=actor(account);
      if(req.headers[mobileHeader]!=='1')setCookie(res,session!);
      return json(res,signedIn);
    }
    if(!second&&method==='PATCH'){
      const signedIn=actor(account);
      const input=await body(req,z.object({name:title}));
      const saved=user(await call<AppwriteUser>('/account/name','PATCH',input,{session}));
      await saveProfile(signedIn,{name:saved.name},session!);
      return json(res,saved);
    }
    if(!second&&method==='DELETE'){
      if(session&&account)await call('/account/sessions/current','DELETE',undefined,{session});
      setCookie(res,'');return json(res,{ok:true});
    }
    if((second==='login'||second==='register')&&method==='POST'){
      const input=await body(req,z.object({email,password,name:title.optional(),language:z.enum(['nl','en']).optional()}));
      if(second==='register'){
        const name=title.parse(input.name);
        need(input.language,400,'Kies een taal voor je account.');
        await call('/account','POST',{userId:'unique()',email:input.email,password:input.password,name},{});
      }
      const result=await call<{secret:string}>('/account/sessions/email','POST',{email:input.email,password:input.password});
      need(result.secret,502,'Appwrite retourneerde geen server-side sessie.');
      const signedIn=user(await call<AppwriteUser>('/account','GET',undefined,{session:result.secret}));
      try{
        const previous=(await row<Profile>('profiles',signedIn.id))?.value;
        await put<Profile>('profiles',signedIn.id,{...previous,uid:signedIn.id,name:signedIn.name,...(second==='register'?{language:input.language}:{})},{scope:'profiles',actor:signedIn.id,state:'active'});
      }
      catch(error){await call('/account/sessions/current','DELETE',undefined,{session:result.secret}).catch(()=>{});throw error;}
      const native=!req.headers.origin&&req.headers[mobileHeader]==='1';
      if(!native)setCookie(res,result.secret);
      return json(res,native?{...signedIn,session:result.secret}:signedIn);
    }
    if(second==='recovery'&&!action&&method==='POST'){
      const input=await body(req,z.object({email}));
      await call('/account/recovery','POST',{email:input.email,url:origin+'/?action=reset'},{}).catch(error=>{
        if(!(error instanceof HttpError)||error.status!==404)throw error;
      });
      return json(res,{ok:true});
    }
    if(second==='recovery'&&action==='confirm'&&method==='POST'){
      const input=await body(req,z.object({userId:id,secret:z.string().max(500),password}));
      await call('/account/recovery','PUT',input,{});return json(res,{ok:true});
    }
    if(second==='verify'&&!action&&method==='POST'){
      actor(account);await call('/account/verification','POST',{url:origin+'/?action=verify'},{session});return json(res,{ok:true});
    }
    if(second==='verify'&&action==='confirm'&&method==='POST'){
      const input=await body(req,z.object({userId:id,secret:z.string().max(500)}));
      await call('/account/verification','PUT',input,{session});return json(res,{ok:true});
    }
  }

  if(group==='locations'&&method==='GET'){
    actor(account);const query=(url.searchParams.get('q')??'').trim();need(query.length>=2&&query.length<=160,400,'Typ minstens twee tekens.');
    return json(res,await searchPlaces(query));
  }
  if(group==='feed'&&method==='GET'){
    if(!account&&await readiness()!=='ready')throw new HttpError(503,'De Travel360-database is tijdelijk niet beschikbaar.');
    const trips=await discover(account);
    const mapStyle=process.env.MAP_STYLE_URL;
    return json(res,{trips,progress:account?await progress(account.id,trips):{},mapStyle:mapStyle?.startsWith('https://')?mapStyle:defaultMapStyle,configured:true});
  }
  if(group==='search'&&method==='GET'){
    const query=(url.searchParams.get('q')??'').trim().toLowerCase().slice(0,160);
    const tag=url.searchParams.get('tag')?.trim().toLowerCase().slice(0,30);
    const on=url.searchParams.get('date')||undefined;
    if(on)need(date.safeParse(on).success,400,'Kies een geldige reisdatum.');
    if(query.length<2&&!tag&&!on)return json(res,{trips:[],people:[]});
    const [trips,profiles]=await Promise.all([discover(account,{term:query.length>=2?query:'',tag,on}),query.length>=2&&!tag&&!on?list<Profile>('profiles',{state:'active'},100):[]]);
    const people=await Promise.all(profiles.map(item=>item.value).filter(person=>person.name.toLowerCase().includes(query)).map(async person=>{
      const visible=await getProfile(person.uid,account?.id).catch(()=>undefined);
      return visible?{uid:person.uid,name:person.name,avatarId:person.avatarId,following:account?await link(account.id,person.uid,'follow'):false,blocked:account?await link(account.id,person.uid,'block'):false}:undefined;
    }));
    return json(res,{trips,people:people.filter(Boolean)});
  }
  if(group==='saved'){
    const uid=actor(account).id;
    if(!second&&method==='GET'){
      const [saved,watched,moments]=await Promise.all([list('favorites',{actor:uid,state:'trip'},100,undefined,'newest'),list('progress',{actor:uid},100,undefined,'updated'),list<{assetId:string}>('favorites',{actor:uid,state:'moment'},100,undefined,'oldest')]);
      async function visible(items:{scope:string}[]){
        const trips=await Promise.all([...new Set(items.map(item=>item.scope))].slice(0,18).map(tripId=>readable(tripId,uid).catch(error=>{
          if(error instanceof HttpError&&[403,404].includes(error.status))return undefined;
          throw error;
        })));
        return trips.filter(item=>item!==undefined);
      }
      const [favorites,recent,savedTrips]=await Promise.all([visible(saved),visible(watched),visible(moments)]);
      const available=new Map(savedTrips.map(trip=>[trip.id,trip]));
      return json(res,{favorites,recent,savedTrips,moments:moments.flatMap(item=>{
        const trip=available.get(item.scope);
        return trip&&getAsset(trip,item.value.assetId)?.status==='ready'?[{tripId:item.scope,assetId:item.value.assetId}]:[];
      })});
    }
    if(second&&['PUT','DELETE'].includes(method??'')){
      const tripId=safeId(second);
      const assetId=action==='moment'?safeId(url.searchParams.get('asset')??undefined):undefined;
      const key=assetId?keyFor('moment',uid,tripId,assetId):keyFor('favorite',uid,tripId);
      if(method==='DELETE')await remove('favorites',key);
      else{
        const trip=await readable(tripId,uid);
        if(assetId)need(getAsset(trip,assetId)?.status==='ready',404,'Dit moment is niet beschikbaar.');
        await put('favorites',key,{tripId,assetId},{scope:tripId,actor:uid,state:assetId?'moment':'trip'});
      }
      return json(res,{ok:true});
    }
  }
  if(group==='tv'){
    if(second==='movie-jobs'&&!action&&method==='POST'){
      const signedIn=actor(account);const {tripId}=await body(req,z.object({tripId:id}));
      return json(res,startMovieJob(await loadTrip(tripId),signedIn),202);
    }
    if(second==='movie-jobs'&&action&&method==='GET')return json(res,await movieJobStatus(action,actor(account)));
    if(second==='movie-jobs'&&action&&method==='DELETE'){await cancelMovieJob(action,actor(account));return json(res,{ok:true});}
    if(second==='movie'&&method==='POST'){
      const signedIn=actor(account);
      const {tripId}=await body(req,z.object({tripId:id}));
      return prepareCastMovie(res,await loadTrip(tripId),signedIn);
    }
    if(second==='movie'&&action&&method==='DELETE'){
      await stopCastMovie(action,actor(account).id);return json(res,{ok:true});
    }
    if(second==='pair'&&method==='POST'){
      const {code}=await body(req,z.object({code:z.string().regex(/^\d{6}$/u)}));
      const token=await claimPairing(req,code);
      tvCookie(res,token);
      return json(res,{status:'paired'});
    }
    if(second==='session'&&method==='DELETE'){tvCookie(res,'');return json(res,{ok:true});}
    if((second==='state'||second==='watch')&&method==='GET'){
      let connection;
      try{connection=await receiverConnection(req);}
      catch(error){
        if(second==='state'&&error instanceof HttpError&&[401,403,404].includes(error.status))return json(res,{status:'unpaired'});
        throw error;
      }
      if(!connection.pairing.approved){
        need(second==='state',403,'De host moet de tv nog bevestigen.');
        return json(res,{status:'paired'});
      }
      if(second==='watch')return json(res,connection.watch);
      const trip=forViewer(await decorate(connection.trip));
      const mapStyle=process.env.MAP_STYLE_URL;
      return json(res,{status:'connected',watch:connection.watch,trip,journey:await journeyRoutes(connection.trip,trip),mapStyle:mapStyle?.startsWith('https://')?mapStyle:defaultMapStyle});
    }
  }
  if(group==='watch'){
    const viewer=actor(account);
    const {story,togetherTextBudget}=await import('../packages/story.ts');
    const visibleStory=(trip:Trip)=>story(forViewer(trip),togetherTextBudget);
    if(!second&&method==='POST'){
      const {tripId,slideId}=await body(req,z.object({tripId:id,slideId:z.string().max(100).optional()}));
      const trip=await readable(tripId,viewer.id);
      need(canManage(trip,viewer.id)&&trip.published,403,'Een host kan voor een gepubliceerde reis een kijksessie starten.');
      const slides=story(forViewer(trip),togetherTextBudget,undefined,undefined,await journeyRoutes(trip,forViewer(trip)));
      need(slides.some(slide=>slide.dayId),409,'Publiceer minstens één reisdag voordat je samen kijkt.');
      const roomId='w'+randomBytes(18).toString('base64url');
      const value={id:roomId,tripId,leader:viewer.id,slideId:slides.find(slide=>slide.id===slideId)?.id??slides[0].id,paused:true,seconds:0,fraction:0,durationMs:null,updatedAt:new Date().toISOString(),expiresAt:new Date(Date.now()+7200000).toISOString()};
      await create('settings',roomId,value,{scope:tripId,actor:viewer.id,state:'watch'});
      return json(res,value,201);
    }
    if(second&&(['GET','PATCH','DELETE'].includes(method??'')||action==='tv'&&method==='POST')){
      type Watch=import('../packages/story.ts').WatchState;
      const entry=await row<Watch>('settings',safeId(second));
      need(entry?.state==='watch'&&Date.parse(entry.value.expiresAt)>Date.now(),404,'Deze kijksessie is verlopen of gestopt.');
      const trip=await readable(entry.value.tripId,viewer.id);
      need(trip.published&&canManage(trip,entry.value.leader),404,'Deze kijksessie is gestopt.');
      if(action==='tv'){
        need(entry.actor===viewer.id&&canManage(trip,viewer.id),403,'Alleen de host kan een tv verbinden.');
        if(method==='GET')return json(res,await hostPairing(entry.value));
        if(method==='POST')return json(res,await createPairing(entry.value),201);
        if(method==='PATCH')return json(res,await approvePairing(entry.value));
        throw new HttpError(405,'Deze actie is niet beschikbaar.');
      }
      if(method==='GET')return json(res,entry.value);
      need(entry.actor===viewer.id&&canManage(trip,viewer.id),403,'Alleen de host bedient deze kijksessie.');
      if(method==='DELETE'){
        await remove('settings',entry.$id);
        return json(res,{ok:true});
      }
      const input=await body(req,z.object({slideId:z.string().max(100),paused:z.boolean(),seconds:z.number().min(0).max(10800),fraction:z.number().min(0).max(1).optional(),durationMs:z.number().min(1).max(600000).nullable().optional(),camera:z.object({yaw:z.number().min(-2*Math.PI).max(2*Math.PI),pitch:z.number().min(-1.48).max(1.48)}).nullable().optional()}));
      need(visibleStory(trip).some(slide=>slide.id===input.slideId)||(input.slideId===trip.id+':journey-route'&&(await journeyRoutes(trip,forViewer(trip))).length>0),404,'Deze dia is niet meer beschikbaar.');
      const updated={...entry.value,...input,updatedAt:new Date().toISOString()};
      await update('settings',entry.$id,updated,{scope:trip.id,actor:viewer.id,state:'watch'});
      return json(res,updated);
    }
  }
  if(group==='notifications'){
    const uid=actor(account).id;
    if(second==='device'&&!action&&method==='PUT'){
      need(!req.headers.origin&&req.headers[mobileHeader]==='1'&&req.headers.authorization?.startsWith('Bearer ')&&session,403,'Meld je aan via de Android-app.');
      const {token,enabled}=await body(req,z.object({token:z.string().regex(/^[A-Za-z0-9:_-]{16,512}$/u),enabled:z.boolean()}));
      const current=await call<{$id:string;expire:string}>('/account/sessions/current','GET',undefined,{session});
      return json(res,await updatePushDevice(uid,current,token,enabled));
    }
    if(second==='preferences'&&method==='GET')return json(res,await noticeSettings(uid));
    if(second==='preferences'&&method==='PUT'){
      const input=await body(req,notificationSettings.extend({dayEmail:z.boolean().optional()}));
      const settings={...input,dayEmail:input.dayEmail??(await noticeSettings(uid)).dayEmail};
      await put('settings',keyFor(uid,'notifications'),settings,{scope:uid,actor:uid,state:'notice-preferences'});
      return json(res,settings);
    }
    if(!second&&method==='GET'){
      const entries=await list<Notice>('notifications',{actor:uid},50,undefined,'newest');
      const settings=await noticeSettings(uid);
      const visible=await Promise.all(entries.map(async entry=>{
        const notice=entry.value;
        if(!settings[notice.kind])return;
        if(await blocked(uid,notice.sender))return;
        const trip=notice.tripId?await readable(notice.tripId,uid).catch(()=>undefined):undefined;
        if(notice.tripId&&!trip)return;
        if(notice.dayId&&!trip?.days.some(day=>day.id===notice.dayId&&day.published))return;
        const profile=(await row<Profile>('profiles',notice.sender))?.value;
        const name=profile?.name??'Een reiziger';
        const message={
          day:'Een nieuwe dag in '+(trip?.title??'je reis'),
          reply:name+' heeft gereageerd op je bericht in '+(trip?.title??'een reis'),
          joined:name+' reist mee met '+(trip?.title??'je reis'),
          follow:name+' volgt je',
          mention:name+' heeft je genoemd in '+(trip?.title??'een reis'),
          like:name+' vindt je reactie leuk',
        }[notice.kind];
        return {id:entry.$id,message,tripId:notice.tripId,time:notice.time,unread:entry.state==='new'};
      }));
      return json(res,visible.filter(Boolean));
    }
    if(second&&method==='PATCH'){
      const entry=await row<Notice>('notifications',safeId(second));
      need(entry?.actor===uid,404,'Deze melding is niet beschikbaar.');
      await update('notifications',entry.$id,entry.value,{scope:entry.scope,actor:uid,state:'read'});
      return json(res,{ok:true});
    }
  }
  if(group==='relationships'&&['PUT','DELETE'].includes(method??'')&&(action==='follow'||action==='block')){
    const accountId=actor(account).id,other=safeId(second);
    need(other!==accountId&&await row('profiles',other),404,'Deze reiziger is niet beschikbaar.');
    const type:Relationship=action;
    const key=keyFor(accountId,other,type);
    if(method==='DELETE')await remove('relationships',key);
    else{
      if(type==='follow')need(!await blocked(accountId,other),403,'Volgen is voor dit account niet beschikbaar.');
      await put('relationships',key,{other,type},{scope:other,actor:accountId,state:type});
      if(type==='follow')await notify(other,'follow-'+accountId,{kind:'follow',sender:accountId}).catch(()=>{});
      if(type==='block')await Promise.all([remove('relationships',keyFor(accountId,other,'follow')),remove('relationships',keyFor(other,accountId,'follow'))]);
    }
    return json(res,{ok:true});
  }
  if(group==='progress'&&method==='POST'){
    const accountId=actor(account).id;
    if(second==='seen'){
      const {tripId,dayId}=await body(req,z.object({tripId:id,dayId:id}));
      const trip=await readable(tripId,accountId);
      const day=trip.days.find(item=>item.id===dayId);
      need(day,404,'Deze dag is niet beschikbaar.');
      const {story}=await import('../packages/story.ts');
      const idSet=new Set([220,300,430].flatMap(budget=>story(trip,budget,new Set([dayId])).filter(slide=>slide.dayId===dayId).map(slide=>slide.id)));
      const event:Event={tripId,dayId,slideId:dayId+':seen',revision:day.revision,complete:true,slides:[...idSet]};
      await put('progress',keyFor(accountId,trip.id,day.id,'seen'),event,{scope:trip.id,actor:accountId,state:'seen'});
      return json(res,{revision:day.revision,slides:event.slides});
    }
    const input=await body(req,z.object({tripId:id,dayId:id,slideId:z.string().max(100).regex(/^[\w:-]+$/u),complete:z.boolean()}));
    const trip=await readable(input.tripId,accountId);
    const day=trip.days.find(day=>day.id===input.dayId);
    need(day,404,'Deze dag is niet beschikbaar.');
    const prefix=input.slideId.split(':')[0];
    need(prefix===day.id||day.activities.some(activity=>activity.id===prefix||activity.media.some(asset=>asset.id===prefix)),400,'Deze dia hoort niet bij de dag.');
    const status=input.complete?'done':'position';
    const key=input.complete?keyFor(accountId,input.tripId,day.id,input.slideId,status):keyFor(accountId,input.tripId,day.id,status);
    await put<Event>('progress',key,{...input,revision:day.revision},{scope:trip.id,actor:accountId,state:status});
    return json(res,{ok:true});
  }
  if(group==='invitations'&&!second&&method==='GET'){
    const uid=actor(account).id;
    const invites=await listAll<Invitation>('invitations',{state:'pending'});
    const pending=invites.filter(entry=>entry.value.targetUid===uid&&Date.parse(entry.value.expires)>Date.now());
    const available=await Promise.all(pending.map(async entry=>{
      const trip=await loadTrip(entry.value.tripId).catch(error=>{
        if(error instanceof HttpError&&error.status===404)return undefined;
        throw error;
      });
      if(!trip||tripRole(trip,uid)||!permitted(trip,entry.value.by,'invite')||await blocked(trip.ownerId,uid))return;
      return {id:entry.$id,tripId:entry.scope,expires:entry.value.expires};
    }));
    return json(res,available.filter(entry=>entry!==undefined));
  }
  if(group==='invitations'&&(action==='accept'||action==='respond')&&method==='POST'){
    const signedIn=actor(account);
    const code=action==='respond'?safeId(second):z.string().regex(/^[A-Za-z0-9_-]{32}$/).parse(second);
    const invitation=await row<Invitation>('invitations',action==='respond'?code:keyFor(code));
    need(invitation?.state==='pending'&&Date.parse(invitation.value.expires)>Date.now()&&!invitation.value.acceptedBy,404,'Deze uitnodiging is verlopen of al gebruikt.');
    need(!invitation.value.targetUid||invitation.value.targetUid===signedIn.id,404,'Deze uitnodiging is niet beschikbaar.');
    if(action==='respond'){
      const input=await body(req,z.object({decision:z.enum(['accept','decline'])}));
      need(invitation.value.targetUid===signedIn.id,404,'Deze uitnodiging is niet beschikbaar.');
      if(input.decision==='decline'){
        await atomic(async tx=>{
          const current=await row<Invitation>('invitations',invitation.$id,tx);
          need(current?.state==='pending',409,'Deze uitnodiging is gewijzigd.');
          await update('invitations',invitation.$id,current.value,{scope:invitation.scope,actor:current.actor,state:'declined'},tx);
        });return json(res,{ok:true});
      }
    }
    const before=await loadTrip(invitation.value.tripId);
    need(permitted(before,invitation.value.by,'invite')&&!await blocked(before.ownerId,signedIn.id),403,'Deze uitnodiging is niet beschikbaar.');
    if(tripRole(before,signedIn.id))return json(res,{ok:true});
    const next=tripSchema.parse({...before,members:[...before.members,{uid:signedIn.id,name:signedIn.name,role:'companion'}],revision:before.revision+1,updatedAt:new Date().toISOString()});
    await mutate(before,next,async tx=>{
      const current=await row<Invitation>('invitations',invitation.$id,tx);
      need(current?.state==='pending'&&Date.parse(current.value.expires)>Date.now(),409,'Deze uitnodiging is intussen gewijzigd.');
      await update('invitations',invitation.$id,{...current.value,acceptedBy:signedIn.id},{scope:before.id,actor:current.actor,state:'accepted'},tx);
    });
    await notify(invitation.value.by,'joined-'+before.id+'-'+signedIn.id,{kind:'joined',tripId:before.id,sender:signedIn.id}).catch(()=>{});
    return json(res,{ok:true});
  }
  if(group==='trips'&&second==='mine'&&!action&&method==='GET'){
    const uid=actor(account).id;
    const rows=await listAll<Trip>('trips',{actor:uid});
    const trips=rows.filter(entry=>entry.state!=='deleted'&&entry.value.ownerId===uid);
    return json(res,await Promise.all(trips.map(entry=>readable(entry.value.id,uid))));
  }
  if(group==='trips'&&!second&&method==='POST'){
    const signedIn=actor(account);
    const input=await body(req,tripSchema);
    need(input.gpsMode!=='photos',400,'Kies een andere GPS-methode.');
    if(input.gpsMode){
      need(!!input.startDate,400,'Kies een startdatum.');
      need(input.status==='planned'||!!input.endDate,400,'Kies een einddatum.');
    }
    need(!input.coverAsset,400,'Upload de cover nadat de reis is aangemaakt.');
    need(input.days.length===0,400,'Sla eerst de reis op en voeg daarna reisdagen toe.');
    const trip:Trip={...input,ownerId:signedIn.id,members:[{uid:signedIn.id,name:signedIn.name,role:'owner'}],published:false,revision:1,updatedAt:new Date().toISOString()};
    return json(res,await createLinkedTrip(trip,signedIn.name),201);
  }
  if(group==='trip-links'&&second&&!action&&method==='GET'){
    const slug=tripSlug.parse(second);
    const entry=await row<{tripId:string}>('guards',tripLinkKey(slug));
    const tripId=entry?.value.tripId??id.safeParse(slug).data;
    need(tripId,404,'Deze reis is niet beschikbaar.');
    return json(res,await readable(tripId,account?.id));
  }
  if(group==='trips'&&second){
    const tripId=safeId(second);
    if(!action&&method==='GET'){
      const current=await readable(tripId,account?.id);
      if(url.searchParams.get('preview')==='visitor'){
        need(canManage(current,account?.id),403,'Je mag deze preview niet openen.');
        const {forViewer}=await import('../packages/domain.ts');
        return json(res,forViewer(current));
      }
      return json(res,current);
    }
    if((action==='live-locations'||action==='live-map')&&method==='GET'){
      const visible=await readable(tripId,account?.id);
      const full=await loadTrip(tripId);
      const positions=await livePositions(full);
      const allowed=[];
      for(const position of positions)if(!account||position.uid===account.id||!await blocked(account.id,position.uid))allowed.push(position);
      if(action==='live-map'){
        const members=new Set<string>();for(const member of full.members)if(!account||member.uid===account.id||!await blocked(account.id,member.uid))members.add(member.uid);
        const journey=await journeyRoutes(full,url.searchParams.get('preview')==='visitor'?forViewer(full):visible,members);
        return json(res,{positions:allowed,routes:journey.map(route=>route.points),journey});
      }
      return json(res,allowed);
    }
    if(action==='assets'&&resource&&method==='GET'){
      const trip=tvMedia?await tvMediaTrip(req,tripId):await readable(tripId,account?.id);
      const asset=getAsset(trip,safeId(resource));
      need(asset&&asset.status==='ready',404,'Dit bestand is niet beschikbaar.');
      const file=(await row<Upload>('uploads',keyFor(tripId,asset.id)))?.value;
      need(file?.variantId,404,'Dit bestand is niet beschikbaar.');
      const upstream=await serveLogical(playbackBucket,file.variantId,file.variantBytes??0,file.variantSplit,req.headers.range);
      need(upstream.body,502,'Dit bestand kon niet worden geladen.');
      for(const field of ['content-length','content-range','accept-ranges']){
        const value=upstream.headers.get(field);if(value)res.setHeader(field,value);
      }
      res.setHeader('Content-Type',file.variantMime??asset.mime);
      res.writeHead(upstream.status);
      await pipeline(Readable.fromWeb(upstream.body as NodeReadableStream<Uint8Array>),res);
      return;
    }
    if(action==='hls'&&resource&&tail&&method==='GET'){
      const trip=tvMedia?await tvMediaTrip(req,tripId):await readable(tripId,account?.id);
      const asset=getAsset(trip,safeId(resource));
      need(asset?.status==='ready'&&asset.type.startsWith('video'),404,'Deze video is niet beschikbaar.');
      const uploadId=keyFor(tripId,asset.id);
      const stored=(await row<Upload>('uploads',uploadId))?.value;
      const renditions=stored?.renditions;
      need(renditions?.length,404,'Er is nog geen adaptieve variant.');
      if(tail==='index.m3u8'){
        res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'});
        res.end('#EXTM3U\n#EXT-X-VERSION:3\n'+renditions.map(variant=>'#EXT-X-STREAM-INF:BANDWIDTH='+variant.bandwidth+'\n'+variant.name+'.m3u8').join('\n')+'\n');
        return;
      }
      const rendition=renditions.find(variant=>tail===variant.name+'.m3u8');
      if(rendition){
        res.writeHead(200,{'Content-Type':'application/vnd.apple.mpegurl'});
        res.end(rendition.playlist);return;
      }
      need(renditions.some(variant=>variant.segments.includes(tail)),404,'Dit videodeel bestaat niet.');
      const segment=await serve(playbackBucket,keyFor(uploadId,tail),req.headers.range);
      need(segment.body,502,'Dit videodeel kon niet worden geladen.');
      res.setHeader('Content-Type','video/mp2t');
      for(const field of ['content-length','content-range']){
        const value=segment.headers.get(field);if(value)res.setHeader(field,value);
      }
      res.writeHead(segment.status);
      await pipeline(Readable.fromWeb(segment.body as NodeReadableStream<Uint8Array>),res);
      return;
    }
    if(action==='comments'){
      const visible=await readable(tripId,account?.id);
      if(!resource&&method==='GET'){
        const target=url.searchParams.get('target')||undefined;
        const cursor=url.searchParams.get('cursor')||undefined;
        if(cursor)safeId(cursor);
        need(commentTarget(visible,target),404,'Dit onderdeel van de reis is niet beschikbaar.');
        return json(res,await commentList(visible,account?.id,target,cursor,url.searchParams.get('paged')==='1'));
      }
      const signedIn=actor(account);
      const before=await loadTrip(tripId);
      need(!await blocked(before.ownerId,signedIn.id),403,'Reageren op deze reis is niet beschikbaar.');
      if(!resource&&method==='POST'){
        const {mentions,...input}=await body(req,z.object({body:z.string().trim().min(1).max(2000),parentId:id.optional(),target:id.optional(),mentions:z.array(id).max(3).default([])}));
        need(commentTarget(visible,input.target),404,'Dit onderdeel van de reis is niet beschikbaar.');
        let recipient:string|undefined;
        if(input.parentId){
          const parent=await row<Comment>('comments',input.parentId);
          need(parent?.scope===tripId&&parent.value.target===input.target&&parent.state!=='removed'&&!await blocked(parent.actor,signedIn.id),404,'Deze reactie is niet beschikbaar.');
          recipient=parent.actor;
        }
        const comment:Comment={...input,id:crypto.randomUUID(),authorId:signedIn.id,author:signedIn.name,createdAt:new Date().toISOString()};
        await create('comments',comment.id,comment,{scope:tripId,actor:signedIn.id,state:'visible'});
        tripEvents.emit('comments',tripId);
        if(recipient)await notify(recipient,'reply-'+comment.id,{kind:'reply',tripId,sender:signedIn.id}).catch(()=>{});
        for(const uid of new Set(mentions))if(uid!==recipient&&tripRole(before,uid)&&!await blocked(uid,signedIn.id)){
          await notify(uid,'mention-'+comment.id,{kind:'mention',tripId,sender:signedIn.id}).catch(()=>{});
        }
        return json(res,comment,201);
      }
      if(resource){
        const comment=await row<Comment>('comments',safeId(resource));
        need(comment?.scope===tripId&&comment.state!=='removed'&&commentTarget(visible,comment.value.target)&&!await blocked(comment.actor,signedIn.id),404,'Deze reactie is niet beschikbaar.');
        if(tail==='like'&&['PUT','DELETE'].includes(method??'')){
          const key=keyFor(comment.$id,signedIn.id);
          if(method==='DELETE')await remove('likes',key);
          else{
            await put('likes',key,{tripId,commentId:comment.$id},{scope:comment.$id,actor:signedIn.id,state:'liked'});
            await notify(comment.actor,'like-'+key,{kind:'like',tripId,sender:signedIn.id}).catch(()=>{});
          }
          tripEvents.emit('comments',tripId);
          return json(res,{ok:true});
        }
        if(!tail&&method==='PATCH'){
          need(comment.actor===signedIn.id,403,'Je kunt alleen je eigen reactie bewerken.');
          const input=await body(req,z.object({body:z.string().trim().min(1).max(2000)}));
          await atomic(async tx=>{
            const current=await row<Comment>('comments',comment.$id,tx);
            need(current?.state==='visible',409,'Deze reactie is intussen verwijderd.');
            await update('comments',comment.$id,{...current.value,body:input.body,editedAt:new Date().toISOString()},{scope:tripId,actor:comment.actor,state:'visible'},tx);
          });
          tripEvents.emit('comments',tripId);
          return json(res,{ok:true});
        }
        if(!tail&&method==='DELETE'){
          need(comment.actor===signedIn.id||canManage(before,signedIn.id),403,'Je mag deze reactie niet verwijderen.');
          await update('comments',comment.$id,{...comment.value,body:'Reactie verwijderd.'},{scope:tripId,actor:comment.actor,state:'removed'});
          tripEvents.emit('comments',tripId);
          return json(res,{ok:true});
        }
        if(tail==='report'&&method==='POST'){
          const {reason}=await body(req,z.object({reason:z.string().trim().min(1).max(600)}));
          await put('reports',keyFor(comment.$id,signedIn.id),{reason,commentId:comment.$id,createdAt:new Date().toISOString()},{scope:tripId,actor:signedIn.id,state:'open'});
          return json(res,{ok:true});
        }
      }
    }
    const signedIn=actor(account);
    const before=await loadTrip(tripId);
    need(await canSee(before,signedIn.id),404,'Deze reis is niet beschikbaar.');
    if(action==='gps-recorder'&&!resource&&['GET','PUT'].includes(method??'')){
      need(tripRole(before,signedIn.id),403,'Alleen reisleden kunnen de GPS-uploadstatus bekijken.');
      if(method==='PUT'){
        need(before.ownerId===signedIn.id,403,'Alleen de eigenaar kan de GPS-reiziger kiezen.');
        const {uid}=await body(req,z.object({uid:id}));
        need(tripRole(before,uid),400,'Kies een geaccepteerde reisgenoot.');
        if(await gpsRecorder(before)!==uid)await assignGPSRecorder(before,uid);
      }
      return json(res,await gpsUploadStatus(before));
    }
    if(action==='gps'&&!resource&&method==='POST'){
      need(tripRole(before,signedIn.id),403,'Je bent geen lid van deze reis.');
      need(await gpsRecorder(before)===signedIn.id,403,'GPS-opname is aan een andere reiziger toegewezen.');
      const {batchId,...input}=await body(req,batchInput);
      input.points=input.points.filter(point=>{
        const date=[...batchDates(before,[point])][0];
        return recordsGPSOnDate(before,date)&&(!before.startDate||date>=before.startDate)&&(!before.endDate||date<=before.endDate);
      });
      if(!input.points.length)return json(res,{ok:true});
      const key=keyFor(tripId,signedIn.id,batchId);
      if(!await row('gps',key))await create<Batch>('gps',key,input,{scope:tripId,actor:signedIn.id,state:'raw'}).catch(error=>{if(!(error instanceof HttpError)||error.status!==409)throw error;});
      const batch=(await row<Batch>('gps',key))?.value;
      if(batch?.share){
        // The raw batch survives conflicts, and retrying the same batch refreshes the route again.
        for(let attempt=0;;attempt++){
          const current=await loadTrip(tripId);
          const dates=batchDates(current,batch.points);
          const affected=current.days.filter(day=>dates.has(day.date)&&dayGPSMode(current,day)==='android');
          const enabled=await Promise.all(affected.map(async day=>{
            const settings=await dayGPSSettings(tripId,day.id);
            return {day,settings,prepareDraft:!settings&&(!current.published||!day.published)};
          }));
          if(!enabled.some(item=>item.settings||item.prepareDraft))break;
          const batches=await tripBatches(tripId);
          const updates=new Map<string,Trip['days'][number]>();
          const settingsUpdates=new Map<string,Awaited<ReturnType<typeof planGPS>>['saved']>();
          const defaults={revision:current.revision,zones:[]};
          for(const {day,settings,prepareDraft} of enabled){
            if(!settings&&!prepareDraft)continue;
            const {routes,saved}=await planGPS(day,await dayTracks(current,day,batches),settings??defaults,current.gpsDelayMinutes);
            if(JSON.stringify(routes)!==JSON.stringify(day.routes))updates.set(day.id,{...day,routes,revision:day.revision+1});
            if((prepareDraft&&updates.has(day.id))||saved.nextAt!==settings?.nextAt)settingsUpdates.set(day.id,saved);
          }
          if(!updates.size&&!settingsUpdates.size)break;
          const next=tripSchema.parse({...current,days:current.days.map(day=>updates.get(day.id)??day),
            revision:current.revision+1,updatedAt:updates.size?new Date().toISOString():current.updatedAt});
          try{
            await mutate(current,next,async tx=>{
              for(const [dayId,saved] of settingsUpdates)await saveGPS(current,dayId,saved,tx);
            },signedIn.id);
            break;
          }
          catch(error){if(!(error instanceof HttpError)||error.status!==409||attempt>=2)throw error;}
        }
      }
      await recordGPSUpload(before,signedIn.id,input.intervalMinutes);
      return json(res,{ok:true});
    }
    const host=canManage(before,signedIn.id);
    if(action==='gps'&&resource&&(['GET','PUT'].includes(method??'')||(method==='POST'&&url.searchParams.get('preview')==='1'))){
      need(host,403,'Alleen hosts en de eigenaar beheren gezamenlijke GPS-routes.');
      const day=before.days.find(day=>day.id===safeId(resource));
      need(day,404,'Deze reisdag bestaat niet.');
      need(dayGPSMode(before,day)==='android',409,'Deze reisdag gebruikt geen gezamenlijke GPS-route.');
      const tracks=await dayTracks(before,day);
      const saved=await dayGPSSettings(tripId,day.id);
      if(method==='GET')return json(res,{
        revision:before.revision,primary:saved?.primary??tracks[0]?.id,zones:saved?.zones??[],delayMinutes:saved?.delayMinutes??0,routeEdits:saved?.routeEdits??[],
        tracks:tracks.map(track=>({id:track.id,name:before.members.find(member=>member.uid===track.uid)?.name,mode:track.mode,count:track.points.length})),
      });
      const input=await body(req,gpsSettings);
      if(input.revision!==before.revision)return json(res,{error:'De reis is intussen gewijzigd. Open GPS-beheer opnieuw.',revision:before.revision},409);
      need(!input.primary||tracks.some(track=>track.id===input.primary),400,'Kies een beschikbaar hoofdspoor.');
      const {routes,parts,tooMany,saved:settings}=await planGPS(day,tracks,input,before.gpsDelayMinutes);
      need(!tooMany,400,'Een reisdag kan maximaal 90 routesegmenten bevatten.');
      if(method==='POST'){
        const baseline=input.zones.length?(await planGPS(day,tracks,{...input,zones:[],routeEdits:[]},before.gpsDelayMinutes)).parts:parts;
        const count=(segments:typeof parts,legs=false)=>segments.reduce((total,segment)=>total+segment.count-Number(legs),0);
        return json(res,{routes,parts,hiddenPoints:Math.max(0,count(baseline)-count(parts)),hiddenLegs:Math.max(0,count(baseline,true)-count(parts,true)),staleEdits:input.routeEdits?.filter(edit=>!parts.some(part=>part.segment===edit.segment)).length??0});
      }
      const settingsContent=(value:typeof settings)=>JSON.stringify({primary:value.primary??tracks[0]?.id,zones:value.zones,delayMinutes:value.delayMinutes??0,routeEdits:value.routeEdits??[],nextAt:value.nextAt});
      if(saved&&settingsContent(saved)===settingsContent(settings)&&JSON.stringify(routes)===JSON.stringify(day.routes))return json(res,await decorate(before,signedIn.id));
      const next=tripSchema.parse({...before,days:before.days.map(item=>item.id===day.id?{...day,routes,revision:day.revision+1}:item),
        revision:before.revision+1,updatedAt:new Date().toISOString()});
      await mutate(before,next,async tx=>{
        await saveGPS(before,day.id,settings,tx);
      },signedIn.id);
      return json(res,await decorate(next,signedIn.id));
    }
    const companion=tripRole(before,signedIn.id)==='companion';
    const contributing=companion&&permitted(before,signedIn.id,'contribute');
    const editing=companion&&!action&&method==='PUT'&&(['contribute','editOthers','publish','route'] as const).some(permission=>permitted(before,signedIn.id,permission));
    const special=(action==='export'&&permitted(before,signedIn.id,'export'))||(action==='invitations'&&permitted(before,signedIn.id,'invite'));
    need(host||(contributing&&action==='uploads')||editing||special,403,'Je mag deze reis niet beheren.');
    if(!action&&method==='DELETE'){
      need(before.ownerId===signedIn.id,403,'Alleen de eigenaar kan de reis verwijderen.');
      await mutate(before,{...before,published:false,scheduledAt:undefined,revision:before.revision+1,updatedAt:new Date().toISOString()},undefined,signedIn.id,'deleted');
      return json(res,{ok:true});
    }
    if(action==='history'&&method==='GET'){
      const history=await listAll<History>('audit',{scope:tripId,state:'history'});
      if(resource){
        const entry=history.find(entry=>String(entry.value.trip.revision)===resource);
        need(entry,404,'Deze versie bestaat niet.');
        return json(res,{...entry.value,trip:withoutGPS(entry.value.trip)});
      }
      return json(res,history.map(entry=>({revision:entry.value.trip.revision,at:entry.value.at,by:entry.value.by})).sort((a,b)=>b.revision-a.revision));
    }
    if(action==='history'&&resource&&method==='POST'){
      const input=await body(req,z.object({revision:z.number().int().positive(),target:z.enum(['trip','day','activity']),id:id.optional(),dayId:id.optional()}));
      if(input.revision!==before.revision)return json(res,{error:'De reis is intussen gewijzigd.',revision:before.revision},409);
      const entry=await row<History>('audit',keyFor(tripId,'revision',resource));
      need(entry?.scope===tripId,404,'Deze versie bestaat niet.');
      let restored=withoutGPS(entry.value.trip);
      const currentItems=new Set(before.days.flatMap(day=>[day.id,...day.routes.map(route=>route.id),...day.activities.flatMap(activity=>[activity.id,...activity.media.map(asset=>asset.id)])]));
      const withoutMovedMedia=(activity:Trip['days'][number]['activities'][number])=>({...activity,media:activity.media.filter(asset=>!currentItems.has(asset.id))});
      if(input.target==='day'){
        const day=restored.days.find(day=>day.id===input.id);
        need(day&&!before.days.some(item=>item.id===day.id),409,'Deze dag bestaat al of ontbreekt in de versie.');
        const draft={...day,published:false,scheduledAt:undefined,routes:day.routes.filter(route=>!currentItems.has(route.id)),activities:day.activities.filter(activity=>!currentItems.has(activity.id)).map(withoutMovedMedia)};
        restored={...before,days:[...before.days,draft].sort((a,b)=>a.date.localeCompare(b.date))};
      }
      if(input.target==='activity'){
        const activity=restored.days.flatMap(day=>day.activities).find(activity=>activity.id===input.id);
        need(activity&&before.days.some(day=>day.id===input.dayId)&&!before.days.some(day=>day.activities.some(item=>item.id===activity.id)),409,'Kies een bestaande doeldag en een verwijderde activiteit.');
        restored={...before,days:before.days.map(day=>day.id===input.dayId?{...day,revision:day.revision+1,activities:[...day.activities,{...withoutMovedMedia(activity),published:false}]}:day)};
      }
      const next=tripSchema.parse({...restored,id:before.id,ownerId:before.ownerId,members:before.members,published:input.target==='trip'?false:before.published,scheduledAt:input.target==='trip'?undefined:before.scheduledAt,
        revision:before.revision+1,updatedAt:new Date().toISOString()});
      await mutate(before,next,undefined,signedIn.id);return json(res,await decorate(next,signedIn.id));
    }
    if(!action&&method==='PUT'){
      const draft=await body(req,tripSchema);
      if(draft.revision!==before.revision)return json(res,{error:'De reis is intussen gewijzigd. Open de reis opnieuw.',revision:before.revision},409);
      need((!draft.linkSlug||draft.linkSlug===before.linkSlug)&&(!draft.creatorName||draft.creatorName===before.creatorName),403,'De reislink wordt door de server beheerd.');
      const visibleBefore=await decorate(before,signedIn.id);
      if(companion)need(companionChangesAllowed(visibleBefore,draft,signedIn.id)||companionChangesAllowed(before,draft,signedIn.id),403,'Je mag een of meer van deze velden niet wijzigen.');
      else{
        const members=(trip:Trip)=>JSON.stringify(tripSchema.parse(trip).members.map(({avatarId,...member})=>member));
        need(draft.id===before.id&&draft.ownerId===before.ownerId&&members(draft)===members(before),403,'Wijzig leden en eigendom via ledenbeheer.');
      }
      if(tripContent(visibleBefore)===tripContent(draft)||tripContent(before)===tripContent(draft))return json(res,visibleBefore);
      const proposed=companion?companionEdits(before,draft,signedIn.id):draft;
      need(proposed.days.every(day=>dateInTrip(proposed,day.date)),400,'Kies een reisdag tussen de start- en einddatum.');
      const input=publication(proposed);
      need(input.gpsMode!=='photos'||before.gpsMode==='photos',400,'Kies een andere GPS-methode.');
      const previous=new Map(before.days.map(day=>[day.id,day]));
      const modes=new Map(changeGPSMode(before,input.gpsMode).days.map(day=>[day.id,dayGPSMode(before,day)]));
      const authors=new Map(before.days.flatMap(day=>day.activities.map(activity=>[activity.id,activity.authorId] as const)));
      const contributorMedia=new Set(before.days.flatMap(day=>day.activities.filter(activity=>activity.authorId===signedIn.id).flatMap(activity=>activity.media.map(asset=>asset.id))));
      const known=new Map((await listAll<Upload>('uploads',{scope:tripId})).map(item=>[item.value.mediaId,item.value]));
      const restoreCandidates=new Set(host?input.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.filter(asset=>{
        const upload=known.get(asset.id);
        return upload&&upload.owner!==signedIn.id&&!getAsset(before,asset.id);
      }).map(asset=>asset.id))):[]);
      const history=restoreCandidates.size?await listAll<History>('audit',{scope:tripId,state:'history'}):[];
      const restorable=new Set([...restoreCandidates].filter(id=>history.some(entry=>getAsset(entry.value.trip,id))));
      const awaitAlias:{id:string;value:Upload}[]=[];
      const dateChanged=(day:Trip['days'][number])=>!previous.has(day.id)||previous.get(day.id)?.date!==day.date||before.timeZone!==input.timeZone;
      const delayChanged=(before.gpsDelayMinutes??0)!==(input.gpsDelayMinutes??0);
      const hasNewGPS=input.days.some(day=>(dateChanged(day)||delayChanged)&&(modes.get(day.id)??dayGPSMode(input,day))==='android');
      const draftBatches=hasNewGPS?await tripBatches(tripId):[];
      const autoGPS=new Map<string,Awaited<ReturnType<typeof planGPS>>['saved']>();
      const defaultGPS={revision:before.revision,zones:[]};
      const days=await Promise.all(input.days.map(async day=>{
        const old=previous.get(day.id);
        const mode=modes.get(day.id)??dayGPSMode(input,day);
        const activities=day.activities.map(activity=>({...activity,authorId:authors.get(activity.id)??signedIn.id,media:activity.media.map(asset=>{
          let upload=known.get(asset.id);
          if(!upload&&asset.sourceId){
            const source=getAsset(before,asset.sourceId);
            const sourceUpload=source&&known.get(source.id);
            need(source&&sourceUpload&&(host||sourceUpload.owner===signedIn.id||permitted(before,signedIn.id,'editOthers')),403,'Je mag dit bestand niet kopiëren.');
            upload={...sourceUpload,mediaId:asset.id,owner:signedIn.id};
            awaitAlias.push({id:keyFor(tripId,asset.id),value:upload});
          }
          need(upload&&upload.state!=='receiving',400,'Rond de upload van ieder gekoppeld bestand af.');
          const isVideo=upload.mime.startsWith('video/');
          need(isVideo===asset.type.startsWith('video'),400,'De projectie past niet bij het bestandstype.');
          const previousAsset=getAsset(before,asset.id);
          need(previousAsset||upload.owner===signedIn.id||restorable.has(asset.id),403,'Je mag deze upload niet toevoegen.');
          if(contributing&&(authors.get(activity.id)??signedIn.id)===signedIn.id)
            need(upload.owner===signedIn.id||contributorMedia.has(asset.id),403,'Je mag dit bestand niet verplaatsen.');
          const {sourceId,...stored}=asset;
          return {...stored,mime:upload.mime as typeof asset.mime,status:'ready' as const};
        })}));
        const recorded=new Map(old?.routes.filter(route=>route.source==='recorded').map(route=>[route.id,route]));
        const routes=day.routes.flatMap(route=>isGPSRoute(route)?[]:route.source==='estimated'?[route]:recorded.has(route.id)?[recorded.get(route.id)!]:
          before.days.some(day=>day.routes.some(source=>!isGPSRoute(source)&&source.source==='recorded'&&source.mode===route.mode&&JSON.stringify(source.points)===JSON.stringify(route.points)))?[route]:[]);
        if(mode==='manual'){
          const generated=day.manualRoute&&JSON.stringify(day.manualRoute)===JSON.stringify(old?.manualRoute)&&old?.routes.length?old.routes:await estimateDayRoute(day);
          routes.splice(0,routes.length,...generated);
        }
        routes.push(...old?.routes.filter(isGPSRoute)??[]);
        const item={...day,gpsMode:old&&old.gpsMode===undefined&&input.gpsMode===before.gpsMode?undefined:mode,activities,routes};
        need((mode==='android'||mode==='manual')||(!routes.length&&!day.manualRoute?.places.length),400,'Deze reisdag gebruikt geen GPS-route.');
        if(mode==='android'&&(dateChanged(day)||delayChanged)){
          const settings=(old?await dayGPSSettings(tripId,day.id):undefined)??defaultGPS;
          const {routes:generated,saved}=await planGPS(item,await dayTracks({...before,timeZone:input.timeZone},day,draftBatches),settings,input.gpsDelayMinutes);
          item.routes=generated;
          autoGPS.set(day.id,saved);
        }
        return {...item,revision:old?(JSON.stringify({...old,revision:0})===JSON.stringify({...item,revision:0})?old.revision:old.revision+1):1};
      }));
      const coverAsset=input.coverAsset;
      if(coverAsset){
        const upload=known.get(coverAsset.id);
        need(upload&&upload.state!=='receiving'&&upload.mime.startsWith('image/')&&coverAsset.type==='photo',400,'Rond de upload van de reiscover af.');
        need(getAsset(before,coverAsset.id)||upload.owner===signedIn.id,403,'Je mag deze cover niet gebruiken.');
        coverAsset.mime=upload.mime as typeof coverAsset.mime;
      }
      const next=tripSchema.parse({...input,id:tripId,ownerId:before.ownerId,members:before.members,days,revision:before.revision+1,updatedAt:new Date().toISOString()});
      if(tripContent(before)===tripContent(next)&&!awaitAlias.length&&!autoGPS.size)return json(res,visibleBefore);
      await mutate(before,next,async tx=>{
        for(const alias of awaitAlias)await create('uploads',alias.id,alias.value,{scope:tripId,actor:alias.value.owner,state:alias.value.state},tx);
        for(const [dayId,settings] of autoGPS)await saveGPS(before,dayId,settings,tx);
      },signedIn.id);
      return json(res,await decorate(next,signedIn.id));
    }
    if(action==='uploads'&&resource&&method==='PUT')return json(res,await receive(req,tripId,safeId(resource),signedIn.id));
    if(action==='uploads'&&resource&&method==='GET'){
      const upload=(await row<Upload>('uploads',keyFor(tripId,safeId(resource))))?.value;
      need(upload&&upload.owner===signedIn.id,404,'Deze upload is niet beschikbaar.');
      return json(res,{received:upload.received,state:upload.state});
    }
    if(action==='invitations'&&resource==='lookup'&&method==='POST'){
      const input=await body(req,z.object({email:z.string().trim().pipe(email).transform(value=>value.toLowerCase())}));
      const params=new URLSearchParams();
      params.append('queries[]',JSON.stringify({method:'equal',attribute:'email',values:[input.email]}));
      params.append('queries[]',JSON.stringify({method:'limit',values:[1]}));
      const {users}=await call<{users:{$id:string;email:string;status:boolean}[]}>('/users?'+params,'GET',undefined,{key:process.env.APPWRITE_ADMIN_KEY||true});
      const user=users.find(item=>item.status&&item.email.toLowerCase()===input.email);
      if(!user||tripRole(before,user.$id)||await blocked(signedIn.id,user.$id)||await blocked(before.ownerId,user.$id))return json(res,{people:[]});
      if(!(await row<Profile>('profiles',user.$id)))return json(res,{people:[]});
      const profile=await getProfile(user.$id,signedIn.id).catch(error=>{
        if(error instanceof HttpError&&error.status===404)return undefined;
        throw error;
      });
      return json(res,{people:[{uid:user.$id,name:profile?.name??'Afgeschermd profiel'}]});
    }
    if(action==='invitations'&&!resource&&method==='POST'){

      const input=await body(req,z.object({targetUid:id.optional(),validHours:z.number().int().min(1).max(168).default(24)}));
      if(input.targetUid)need(await row('profiles',input.targetUid)&&!await blocked(signedIn.id,input.targetUid),404,'Deze reiziger is niet beschikbaar.');
      need(!input.targetUid||!tripRole(before,input.targetUid),409,'Deze reiziger is al lid van de reis.');
      const code=randomBytes(24).toString('base64url');
      await create<Invitation>('invitations',keyFor(code),{tripId,by:signedIn.id,expires:new Date(Date.now()+input.validHours*60*60*1000).toISOString(),targetUid:input.targetUid},{scope:tripId,actor:signedIn.id,state:'pending'});
      return json(res,{code},201);
    }
    if(action==='invitations'&&!resource&&method==='GET'){
      const entries=await listAll<Invitation>('invitations',{scope:tripId,state:'pending'});
      return json(res,await Promise.all(entries.filter(entry=>Date.parse(entry.value.expires)>Date.now()&&permitted(before,entry.value.by,'invite')).map(async entry=>{
        const targetUid=entry.value.targetUid;
        const profile=targetUid?await getProfile(targetUid,signedIn.id).catch(()=>undefined):undefined;
        return {id:entry.$id,expiresAt:entry.value.expires,kind:targetUid?'account':'link',targetName:profile?.name,byName:before.members.find(member=>member.uid===entry.value.by)?.name};
      })));
    }
    if(action==='invitations'&&resource&&method==='DELETE'){
      const entry=await row<Invitation>('invitations',safeId(resource));
      need(entry?.scope===tripId,404,'Deze uitnodiging bestaat niet.');
      await atomic(async tx=>{
        const current=await row<Invitation>('invitations',entry.$id,tx);
        need(current?.state==='pending',409,'Deze uitnodiging is intussen gewijzigd.');
        await update('invitations',entry.$id,current.value,{scope:tripId,actor:current.actor,state:'revoked'},tx);
      });
      return json(res,{ok:true});
    }
    if(action==='members'&&resource&&['PUT','DELETE'].includes(method??'')){
      need(before.ownerId===signedIn.id,403,'Alleen de eigenaar kan deze rol wijzigen.');
      const memberId=safeId(resource);
      const target=before.members.find(member=>member.uid===memberId);
      need(target&&memberId!==signedIn.id,404,'Dit lid is niet beschikbaar.');
      const input=method==='PUT'?await body(req,z.object({role:z.enum(['owner','host','companion']),permissions:memberPermissions.optional()})):undefined;
      const ownerId=input?.role==='owner'?memberId:before.ownerId;
      const members=before.members.flatMap(member=>member.uid===memberId?(input?[{...member,role:input.role,permissions:input.permissions?{...member.permissions,...input.permissions}:member.permissions}]:[]):[{...member,role:input?.role==='owner'&&member.role==='owner'?'host' as const:member.role}]);
      const next=tripSchema.parse({...before,ownerId,members,revision:before.revision+1,updatedAt:new Date().toISOString()});
      await mutate(before,next);return json(res,next);
    }
    if(action==='export'&&resource==='prepare'&&method&&['GET','POST','DELETE'].includes(method))return json(res,await exportPreparation(method,before,signedIn,url.searchParams.get('revision')));
    if(action==='export'&&resource==='movie'&&method==='GET'){
      const requestedRevision=url.searchParams.get('revision');
      need(requestedRevision===null||Number(requestedRevision)===before.revision,409,'De reis is gewijzigd. Open de export opnieuw.');
      const raw=url.searchParams.get('yaw');
      const yaw=raw===null?undefined:Number(raw);
      need(yaw===undefined||Number.isFinite(yaw)&&yaw>=-180&&yaw<=180,400,'Kies een kijkrichting tussen -180 en 180 graden.');
      const days=url.searchParams.getAll('day');
      need(days.every(day=>before.days.some(item=>item.id===day)),400,'Een gekozen dag bestaat niet in deze reis.');
      const photoSeconds=Number(url.searchParams.get('photoSeconds')??4);
      need(Number.isInteger(photoSeconds)&&photoSeconds>=2&&photoSeconds<=60,400,'Kies een fotoduur van 2 tot 60 seconden.');
      const mode=url.searchParams.get('mode')??'full';
      need(mode==='full'||mode==='no-gps'||mode==='no-descriptions'||mode==='photos',400,'Kies een geldige filmmodus.');
      const photos=url.searchParams.get('photos')!=='0',videos=url.searchParams.get('videos')!=='0';
      const covers=url.searchParams.get('covers')!=='0',descriptions=url.searchParams.get('descriptions')!=='0';
      const tripTitle=url.searchParams.get('tripTitle')!=='0',dayTitles=url.searchParams.get('dayTitles')!=='0';
      const activityTitles=url.searchParams.get('activityTitles')!=='0'&&url.searchParams.get('activities')!=='0';
      const activityDescriptions=url.searchParams.get('activities')!=='0';
      const gps=url.searchParams.get('gps')!=='0';
      const sceneStart=Number(url.searchParams.get('sceneStart')??0);
      const sceneEnd=Number(url.searchParams.get('sceneEnd')??10000);
      need(Number.isInteger(sceneStart)&&Number.isInteger(sceneEnd)&&sceneStart>=0&&sceneEnd>sceneStart&&sceneEnd<=10000,400,'Kies een geldige filmselectie.');
      need(mode==='photos'||photos||videos||covers||descriptions||tripTitle||dayTitles||activityTitles||gps,400,'Kies ten minste één onderdeel voor de film.');
      return exportMovie(res,before,signedIn,yaw,{mode,days:days.length?new Set(days):undefined,photoSeconds,portrait:true,photos,videos,covers,descriptions,tripTitle,dayTitles,activityTitles,activityDescriptions,gps,sceneStart,sceneEnd});
    }
    if(action==='export'&&!resource&&(method==='GET'||method==='HEAD'))return streamExport(req,res,before,signedIn,url.searchParams.get('revision'));
  }
  throw new HttpError(404,'Deze functie is niet beschikbaar.');
}

const server=createServer((req,res)=>{
  res.setHeader('Cache-Control','private, no-store');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');
  void handle(req,res).catch(error=>{
    if(res.destroyed)return;
    if(res.headersSent){res.destroy();return;}
    const issue=error instanceof HttpError?error:error instanceof z.ZodError?new HttpError(400,'Een waarde is ongeldig.'):new HttpError(500,'De aanvraag is niet gelukt.');
    const status=issue.status>=500&&issue.status!==503?500:issue.status;
    json(res,{error:issue.message,...('revision' in issue?{revision:issue.revision}:{})},status);
  });
});
server.requestTimeout=120000;
server.headersTimeout=15000;
server.listen(Number(process.env.API_PORT??8787),process.env.API_HOST??'127.0.0.1',()=>console.log('Travel360 API is gestart. Appwrite-configuratie: '+(available?'aanwezig':'ontbreekt')+'.'));
let maintenanceRunning=false;
const maintenance=setInterval(()=>void (async()=>{
  if(!available||maintenanceRunning)return;
  maintenanceRunning=true;
  try{
    await publishDue();
    await publishDelayedGPS();
    await pruneExports();
    for(const entry of await listAll<{uid:string}>('audit',{state:'delete-account'}))await purgeAccount(entry.value.uid);
  }catch{console.error('Gepland onderhoud wordt later opnieuw geprobeerd.');}
  finally{maintenanceRunning=false;}
})(),5000);
maintenance.unref();
let delivering=false;
const dayDelivery=setInterval(()=>void (async()=>{
  if(!available||delivering)return;
  delivering=true;
  try{await drainDayNotifications();}
  catch{console.error('Reisdagmeldingen worden later opnieuw verwerkt.');}
  finally{delivering=false;}
})(),5000);
dayDelivery.unref();

