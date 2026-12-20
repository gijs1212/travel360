import {randomBytes,randomInt} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {canManage,forViewer,type Trip} from '../packages/domain.ts';
import type {WatchState} from '../packages/story.ts';
import {decorate,loadTrip} from './access.ts';
import {atomic,create,HttpError,keyFor,need,put,row,update} from './appwrite.ts';

type Pairing={code:string;expiresAt:number;receiverHash?:string;approved?:boolean};
type Code={roomId:string;expiresAt:number};
const pairingKey=(roomId:string)=>keyFor('tv-pairing',roomId);
const codeKey=(code:string)=>keyFor('tv-code',code);
const keys=(room:WatchState,state:string)=>({scope:room.tripId,actor:room.leader,state});
const cookie='travel360_tv';
export function tvCookie(res:ServerResponse,value:string){
  const secure=process.env.WEB_ORIGIN?.startsWith('https:')?'; Secure':'';
  res.setHeader('Set-Cookie',cookie+'='+value+'; Path=/api/v1/tv; HttpOnly; SameSite=Strict'+secure+'; Max-Age='+(value?7200:0));
}
export function pairingStatus(value:Pairing){
  return {code:value.code,expiresAt:value.expiresAt,status:value.approved?'connected':value.expiresAt<=Date.now()?'expired':value.receiverHash?'paired':'waiting'};
}
export async function hostPairing(room:WatchState){
  const entry=await row<Pairing>('settings',pairingKey(room.id));
  need(entry,404,'Maak eerst een tv-code aan.');
  return pairingStatus(entry.value);
}
export async function createPairing(room:WatchState){
  for(let attempt=0;attempt<8;attempt++){
    const code=String(randomInt(100000,1000000));
    const value:Pairing={code,expiresAt:Math.min(Date.now()+300000,Date.parse(room.expiresAt))};
    try{
      await atomic(async tx=>{
        // An existing code is reserved, even after expiry. Collisions are retried.
        await create<Code>('settings',codeKey(code),{roomId:room.id,expiresAt:value.expiresAt},keys(room,'tv-code'),tx);
        await put('settings',pairingKey(room.id),value,keys(room,'tv-pairing'),tx);
      });
      return pairingStatus(value);
    }catch(error){if(!(error instanceof HttpError)||error.status!==409)throw error;}
  }
  throw new HttpError(503,'Er kon geen tv-code worden gemaakt. Probeer opnieuw.');
}
async function liveRoom(roomId:string){
  const entry=await row<WatchState>('settings',roomId);
  need(entry?.state==='watch'&&Date.parse(entry.value.expiresAt)>Date.now(),404,'Deze tv-sessie is gestopt.');
  const trip=await loadTrip(entry.value.tripId);
  need(trip.published&&canManage(trip,entry.value.leader),404,'Deze tv-sessie is gestopt.');
  return {watch:entry.value,trip};
}
const attempts=new Map<string,{count:number;until:number}>();
function limitPairing(req:IncomingMessage){
  const address=req.socket.remoteAddress??'unknown',now=Date.now();
  if(attempts.size>2000)for(const [key,value] of attempts)if(value.until<=now)attempts.delete(key);
  const recent=attempts.get(address);
  if(recent&&recent.until>now){need(recent.count<5,429,'Te veel tv-codes geprobeerd. Wacht een minuut.');recent.count++;}
  else attempts.set(address,{count:1,until:now+60000});
}
export async function claimPairing(req:IncomingMessage,code:string){
  limitPairing(req);
  const record=await row<Code>('settings',codeKey(code));
  need(record?.state==='tv-code'&&record.value.expiresAt>Date.now(),404,'Deze code is ongeldig of verlopen.');
  const {watch}=await liveRoom(record.value.roomId);
  const secret=randomBytes(32).toString('base64url');
  await atomic(async tx=>{
    const current=await row<Pairing>('settings',pairingKey(watch.id),tx);
    need(current&&current.value.code===code&&current.value.expiresAt>Date.now()&&!current.value.receiverHash,409,'Deze code is al gebruikt of verlopen.');
    await create('guards',keyFor('tv-claim',watch.id,code),{roomId:watch.id},keys(watch,'tv-claim'),tx);
    await update('settings',current.$id,{...current.value,receiverHash:keyFor(secret)},keys(watch,'tv-pairing'),tx);
  });
  return watch.id+'.'+secret;
}
export async function approvePairing(room:WatchState){
  return atomic(async tx=>{
    const current=await row<Pairing>('settings',pairingKey(room.id),tx);
    need(current?.value.receiverHash&&current.value.expiresAt>Date.now(),409,'De tv is nog niet verbonden of de code is verlopen.');
    const value={...current.value,approved:true};
    await update('settings',current.$id,value,keys(room,'tv-pairing'),tx);
    return pairingStatus(value);
  });
}
function receiverToken(req:IncomingMessage){
  return req.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith(cookie+'='))?.slice(cookie.length+1);
}
export async function receiverConnection(req:IncomingMessage){
  const token=receiverToken(req);
  const match=token?.match(/^(w[A-Za-z0-9_-]{24})\.([A-Za-z0-9_-]{43})$/u);
  need(match,404,'Koppel de tv eerst met een code.');
  const {watch,trip}=await liveRoom(match[1]);
  const pairing=await row<Pairing>('settings',pairingKey(watch.id));
  need(pairing?.value.receiverHash===keyFor(match[2])&&(pairing.value.approved||pairing.value.expiresAt>Date.now()),404,'Deze tv-code is verlopen.');
  return {watch,trip,pairing:pairing.value};
}
export async function tvMediaTrip(req:IncomingMessage,tripId:string):Promise<Trip>{
  const {watch,trip,pairing}=await receiverConnection(req);
  need(pairing.approved&&watch.tripId===tripId,404,'Dit bestand is niet beschikbaar op deze tv.');
  return forViewer(await decorate(trip));
}
