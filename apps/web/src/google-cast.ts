type MediaSession={
  playerState:string;
  media?:{duration?:number};
  getEstimatedTime():number;
  play(request:unknown,success:()=>void,error:()=>void):void;
  pause(request:unknown,success:()=>void,error:()=>void):void;
  seek(request:unknown,success:()=>void,error:()=>void):void;
};
type Session={
  loadMedia(request:unknown):Promise<void>;
  getMediaSession():MediaSession|null;
};
export type CastContext={
  setOptions(options:{receiverApplicationId:string;autoJoinPolicy:string}):void;
  requestSession():Promise<void>;
  getCurrentSession():Session|null;
  endCurrentSession(stopCasting:boolean):void;
};
const sdk=window as Window&{
  __onGCastApiAvailable?:(available:boolean)=>void;
  cast?:{framework:{CastContext:{getInstance():CastContext}}};
  chrome?:{cast:{media:{
    DEFAULT_MEDIA_RECEIVER_APP_ID:string;
    MediaInfo:new(url:string,mime:string)=>unknown;
    LoadRequest:new(media:unknown)=>{autoplay:boolean};
    PlayRequest:new()=>unknown;
    PauseRequest:new()=>unknown;
    SeekRequest:new()=>{currentTime:number};
  }}};
};
let sender:Promise<CastContext>|undefined;
export function loadCastSender(){
  if(!sender)sender=new Promise<CastContext>((resolve,reject)=>{
    const timer=setTimeout(()=>reject(new Error('Google Cast is niet beschikbaar in deze browser.')),12000);
    sdk.__onGCastApiAvailable=available=>{
      clearTimeout(timer);
      const context=sdk.cast?.framework.CastContext.getInstance();
      const receiver=sdk.chrome?.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID;
      if(!available||!context||!receiver){reject(new Error('Google Cast is niet beschikbaar in deze browser.'));return;}
      context.setOptions({receiverApplicationId:receiver,autoJoinPolicy:'origin_scoped'});
      resolve(context);
    };
    const element=document.createElement('script');
    element.src='https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1';
    element.onerror=()=>{clearTimeout(timer);reject(new Error('Google Cast kon niet worden geladen.'));};
    document.head.appendChild(element);
  });
  return sender;
}
export async function connectCast(context:CastContext){
  if(!context.getCurrentSession())await context.requestSession();
  const session=context.getCurrentSession();
  if(!session)throw new Error('Geen televisie verbonden.');
  return session;
}
export async function loadCastMovie(session:Session,url:string){
  const media=sdk.chrome?.cast.media;
  if(!media)throw new Error('Google Cast is niet beschikbaar.');
  const request=new media.LoadRequest(new media.MediaInfo(new URL(url,location.origin).href,'video/mp4'));
  request.autoplay=true;
  await session.loadMedia(request);
}
export function castPosition(context:CastContext){
  const media=context.getCurrentSession()?.getMediaSession();
  if(!media)return;
  return {paused:media.playerState==='PAUSED',seconds:media.getEstimatedTime(),duration:media.media?.duration??0};
}
export function controlCast(context:CastContext,action:'play'|'pause'|'seek',seconds=0){
  const media=context.getCurrentSession()?.getMediaSession();
  const commands=sdk.chrome?.cast.media;
  if(!media||!commands)return Promise.reject(new Error('Geen reisfilm verbonden.'));
  return new Promise<void>((resolve,reject)=>{
    const fail=()=>reject(new Error('De televisie reageert niet.'));
    if(action==='seek'){
      const request=new commands.SeekRequest();request.currentTime=seconds;
      media.seek(request,resolve,fail);
    }else if(action==='play')media.play(new commands.PlayRequest(),resolve,fail);
    else media.pause(new commands.PauseRequest(),resolve,fail);
  });
}

export const androidCastBridge=()=>window as Window&{travel360NativeCast?:boolean;ReactNativeWebView?:{postMessage:(message:string)=>void}};
export type CastPosition=NonNullable<ReturnType<typeof castPosition>>;
export function nativeCast<T=void>(action:string,value=''):Promise<T>{
  const bridge=androidCastBridge().ReactNativeWebView;
  if(!bridge)return Promise.reject(new Error('Google Cast is niet beschikbaar.'));
  return new Promise((resolve,reject)=>{
    const id=crypto.randomUUID();
    const timeout=setTimeout(()=>{window.removeEventListener('travel360-cast',receive);reject(new Error('De tv reageert niet.'));},action==='connect'?65000:15000);
    function receive(event:Event){
      const response=(event as CustomEvent<{id:string;result:T;error?:string}>).detail;
      if(response.id!==id)return;
      clearTimeout(timeout);window.removeEventListener('travel360-cast',receive);
      if(response.error)reject(new Error(response.error));else resolve(response.result);
    }
    window.addEventListener('travel360-cast',receive);
    bridge.postMessage(JSON.stringify({type:'cast',id,action,value}));
  });
}
