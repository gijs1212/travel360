import {notificationSettings} from '../packages/preferences.ts';
import type {Trip} from '../packages/domain.ts';
import {blocked,canSee,link} from './access.ts';
import {call,create,HttpError,keyFor,listAll,need,put,remove,row,update} from './appwrite.ts';
import {emailDay,pushDay} from './notification-providers.ts';

export type Notice={kind:'day'|'reply'|'joined'|'follow'|'mention'|'like';tripId?:string;dayId?:string;sender:string;time:string};
type Publication={dayIds:string[];time:number;retryAt?:number;attempt?:number};
type Device={token:string;sessionId:string;expires:number};
const maxAge=20*60*60*1000;
const userKey=()=>process.env.APPWRITE_NOTIFICATION_KEY||process.env.APPWRITE_ADMIN_KEY;

export async function noticeSettings(uid:string){
  return notificationSettings.parse((await row('settings',keyFor(uid,'notifications')))?.value??{});
}
export async function notify(uid:string,dedupe:string,notice:Omit<Notice,'time'>){
  if(uid===notice.sender||!(await noticeSettings(uid))[notice.kind])return;
  await create<Notice>('notifications',keyFor(uid,dedupe),{...notice,time:new Date().toISOString()},
    {scope:notice.tripId??notice.sender,actor:uid,state:'new'}).catch(error=>{
    if(!(error instanceof HttpError)||error.status!==409)throw error;
  });
}

export function newPublicDays(previous:Trip,next:Trip){
  if(!next.published)return [];
  const previousDays=new Set(previous.published?previous.days.filter(day=>day.published).map(day=>day.id):[]);
  return next.days.filter(day=>day.published&&!previousDays.has(day.id));
}
export async function queuePublishedDays(previous:Trip,next:Trip,tx:string){
  const dayIds=newPublicDays(previous,next).map(day=>day.id);
  if(!dayIds.length)return;
  const id=keyFor('day-publication',next.id,String(next.revision));
  await create<Publication>('settings',id,{dayIds,time:Date.now()},{scope:next.id,actor:next.ownerId,state:'day-queued'},tx);
}

export async function updatePushDevice(uid:string,session:{$id:string;expire:string},token:string,enabled:boolean){
  const id=keyFor(uid,'android-push',token);
  if(!enabled){
    await remove('settings',id);
    return {enabled:false};
  }
  need(process.env.FIREBASE_SERVICE_ACCOUNT_FILE&&userKey(),503,'Android-push is nog niet ingesteld op de server.');
  const expires=Date.parse(session.expire);
  need(Number.isFinite(expires)&&expires>Date.now(),401,'Log opnieuw in om meldingen aan te zetten.');
  await put<Device>('settings',id,{token,sessionId:session.$id,expires},{scope:uid,actor:uid,state:'android-push'});
  return {enabled:true};
}

async function deliver(uid:string,tripId:string,dayId:string,author:string){
  if(uid===author)return;
  const record=await row<Trip>('trips',tripId);
  if(!record||record.state==='deleted'||!record.value.published||
      !record.value.days.some(day=>day.id===dayId&&day.published))return;
  const trip=record.value;
  const id=keyFor(uid,'day-delivery',trip.id,dayId);
  const settings=await noticeSettings(uid);
  if(!settings.day||await row('settings',id))return;
  if(!await link(uid,trip.ownerId,'follow')||await blocked(uid,trip.ownerId)||!await canSee(trip,uid))return;
  const notice:Omit<Notice,'time'>={kind:'day',tripId:trip.id,dayId,sender:trip.ownerId};
  await notify(uid,'day-'+trip.id+'-'+dayId,notice);
  const resend=process.env.RESEND_API_KEY;
  const firebase=process.env.FIREBASE_SERVICE_ACCOUNT_FILE;
  const key=userKey();
  if(key&&(firebase||(resend&&settings.dayEmail))){
    const account=await call<{email:string;emailVerification:boolean;status:boolean}>('/users/'+uid,'GET',undefined,{key}).catch(error=>{
      if(error instanceof HttpError&&error.status===404)return undefined;
      throw error;
    });
    if(account?.status){
      let pushed=false;
      if(firebase){
        const devices=await listAll<Device>('settings',{actor:uid,state:'android-push'});
        if(devices.length){
          const current=await call<{sessions:{$id:string;expire:string}[]}>('/users/'+uid+'/sessions','GET',undefined,{key});
          for(const device of devices){
            const active=device.value.expires>Date.now()&&current.sessions.some(session=>session.$id===device.value.sessionId&&Date.parse(session.expire)>Date.now());
            if(active&&await pushDay(firebase,device.value.token,uid,id))pushed=true;
            else await remove('settings',device.$id);
          }
        }
      }
      if(!pushed&&resend&&settings.dayEmail&&account.emailVerification)await emailDay(resend,account.email,id,trip.id);
    }
  }
  await put('settings',id,{},{scope:trip.id,actor:uid,state:'day-delivered'});
}

export async function drainDayNotifications(){
  const jobs=await listAll<Publication>('settings',{state:'day-queued'});
  for(const job of jobs.filter(job=>(job.value.retryAt??0)<=Date.now()).slice(0,16)){
    const keys={scope:job.scope,actor:job.actor};
    try{
      const current=await row<Trip>('trips',job.scope);
      if(Date.now()-job.value.time<maxAge&&current&&current.state!=='deleted'&&current.value.published){
        const trip=current.value;
        const followers=await listAll('relationships',{scope:trip.ownerId,state:'follow'});
        // ponytail: serialize deliveries to respect provider rate limits.
        let failure:unknown;
        const recipients=followers.filter(follower=>Date.parse(follower.$createdAt)<=job.value.time);
        for(const dayId of job.value.dayIds)for(const follower of recipients){
          if(Date.now()-job.value.time>=maxAge)break;
          try{await deliver(follower.actor,trip.id,dayId,trip.ownerId);}
          catch(error){failure??=error;}
        }
        if(failure)throw failure;
      }
      await update('settings',job.$id,job.value,{...keys,state:'day-done'});
    }catch(error){
      const attempt=(job.value.attempt??0)+1;
      const retryAt=Date.now()+Math.min(300000,5000*2**Math.min(attempt,6));
      const provider=error instanceof Error&&/^(Resend|Firebase).*HTTP \d{3}$/u.test(error.message)?error.message:'Provider of opslag';
      console.error('Reisdagmelding opnieuw ingepland. '+provider+'.');
      await update('settings',job.$id,{...job.value,attempt,retryAt},{...keys,state:'day-queued'});
    }
  }
}
