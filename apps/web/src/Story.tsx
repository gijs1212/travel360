import {requestSignal} from './request-signal.ts';
import {Select} from './Select.tsx';
import {lazy,Suspense,useCallback,useEffect,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import {ArrowLeft,Bookmark,Cast,Captions,ChevronLeft,ChevronRight,Clock3,List,LoaderCircle,Maximize,MessageSquare,Monitor,Pause,Play,Volume2,VolumeX,X} from 'lucide-react';
import {defaultRotationSpeed,defaultVideoPrefetchMiB,duration,prefetchWindow,rotationSpeeds,watchFraction,type Settings,type Slide,type WatchState} from '../../../packages/story.ts';
import {api,ApiError} from './api.ts';
import {connection} from './network.ts';
import type {SphereControls,SphereView} from './Sphere.tsx';
import {bufferedLoader,videoMaster,warmVideo,type BufferedSegment} from './video-prefetch.ts';
const RouteView=lazy(()=>import('./RouteView.tsx').then(module=>({default:module.RouteView})));
const PhotoPlaces=lazy(()=>import('./PhotoPlaces.tsx').then(module=>({default:module.PhotoPlaces})));
const Sphere=lazy(()=>import('./Sphere.tsx').then(module=>({default:module.Sphere})));

type MediaSource = (tripId:string,id:string)=>Promise<string|undefined>;
type Watch={id:string;leader:boolean;paused:boolean;receiver?:boolean};
type Props={slides:Slide[];source:MediaSource;mapStyle?:string;online?:boolean;settings:Settings;change:(value:Settings)=>void;close:()=>void;complete:(slide:Slide)=>void;position:(slide:Slide)=>void;start?:number;prefetch?:boolean;tv?:boolean;tvPair?:(slide:Slide,done:()=>void)=>import('react').ReactNode;comments?:(slide:Slide)=>import('react').ReactNode;moments?:{toggle:(slide:Slide)=>Promise<void>;contains:(slide:Slide)=>boolean};watch?:Watch};
const videoOptions=['video','video360'];
const mediaId=(item:Slide)=>item.kind==='asset'?item.asset.id:item.kind==='cover'?item.image:undefined;
const mediaKey=(item:Slide,id:string)=>item.tripId+'/'+id;
function imageLoaded(url:string){
  const image=new Image();
  image.src=url;
  return image.decode();
}

export function Story({slides,source,mapStyle,online,settings,change,close,complete,position,start=0,prefetch=true,tv=false,tvPair,comments,moments,watch}:Props){
  const [index,setIndex]=useState(Math.max(0,Math.min(start,slides.length-1)));
  const [presenting,setPresenting]=useState(tv);
  const [pairTV,setPairTV]=useState(false);
  const [savingMoment,setSavingMoment]=useState(false);
  const [discuss,setDiscuss]=useState(false);
  const [watchNotice,setWatchNotice]=useState('');
  const commentButton=useRef<HTMLButtonElement>(null);
  const clipEnded=useRef(false);
  const [videoEnded,setVideoEnded]=useState(false);
  const [url,setURL]=useState<string>();
  const [pending,setPending]=useState<number|null>(index);
  const [paused,setPaused]=useState(watch?.paused??false);
  const [interacting,setInteracting]=useState(false);
  const [sphereReady,setSphereReady]=useState(false);
  const [visible,setVisible]=useState(!document.hidden);
  const [menu,setMenu]=useState<'time'|'chapters'>();
  const [videoBuffer,setVideoBuffer]=useState(false);
  const [muted,setMuted]=useState(true);
  const [videoElement,setVideoElement]=useState<HTMLVideoElement|null>(null);
  const [captionsEnabled,setCaptionsEnabled]=useState(true);
  const [captionLine,setCaptionLine]=useState('');
  const [poster,setPoster]=useState<{key:string;url:string}>();
  const [fraction,setFraction]=useState(0);
  const [error,setError]=useState('');
  const [videoRetry,setVideoRetry]=useState(0);
  const [finished,setFinished]=useState(false);
  const [active,setActive]=useState(false);
  const [idle,setIdle]=useState(false);
  const idleTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const elapsedSlide=useRef(0);
  const rotation=useRef(0);
  const sphere=useRef<SphereControls>(null);
  const camera=useRef<SphereView|null>(null);
  const [remoteCamera,setRemoteCamera]=useState<{slideId:string;view:SphereView|null}>();
  const nativeApp=!!(window as Window&{ReactNativeWebView?:unknown}).ReactNativeWebView||navigator.userAgent.includes('Travel360TV');
  const panel=useRef<HTMLDivElement>(null);
  const tap=useRef<number|null>(null);
  const transition=useRef<ViewTransition|undefined>(undefined);
  const cache=useRef(new globalThis.Map<string,Promise<string|undefined>>());
  const warm=useRef({received:0,attempted:new Set<string>(),segments:new Map<string,BufferedSegment>()});
  const slide=slides[index];
  const spherePhoto=slide.kind==='asset'&&slide.asset.type==='photo360';
  const isVideo=slide.kind==='asset'&&videoOptions.includes(slide.asset.type);
  const captionsVtt=isVideo&&slide.kind==='asset'?slide.asset.captionsVtt:undefined;
  const posterId=slide.kind==='asset'&&slide.asset.type==='video'?slide.asset.posterId:undefined;
  const posterKey=posterId?mediaKey(slide,posterId):undefined;
  const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const rotationSpeed=settings.rotationDegreesPerSecond??defaultRotationSpeed;
  const videoLimit=settings.videoPrefetchMiB??defaultVideoPrefetchMiB;
  const resolve=useCallback((item:Slide)=>{
    const id=mediaId(item);
    if(!id) return Promise.resolve(undefined);
    const key=mediaKey(item,id);
    const hit=cache.current.get(key);
    if(hit) return hit;
    const load=source(item.tripId,id).then(async location=>{
      if(!location) throw new Error('Bestand ontbreekt.');
      if(item.kind==='cover'||(item.kind==='asset'&&!videoOptions.includes(item.asset.type))) await imageLoaded(location);
      return location;
    }).catch(error=>{if(cache.current.get(key)===load)cache.current.delete(key);throw error;});
    cache.current.set(key,load);
    return load;
  },[source]);
  useEffect(()=>{
    if(pending===null) return;
    let current=true;
    const target=slides[pending];
    setError('');
    resolve(target).then(location=>{
      if(!current) return;
      const showSlide=()=>{
        clipEnded.current=false;setVideoEnded(false);camera.current=null;
        elapsedSlide.current=0;rotation.current=0;setFraction(0);setURL(location);setIndex(pending);setActive(true);setPending(null);
        setSphereReady(false);setInteracting(false);
        setVideoBuffer(target.kind==='asset'&&videoOptions.includes(target.asset.type));
        position(target);
      };
      if(active&&pending!==index&&!reduce&&document.startViewTransition){
        transition.current?.skipTransition();
        const next=document.startViewTransition(()=>{
          if(current)flushSync(showSlide);
        });
        transition.current=next;
        void next.ready.catch(()=>{});
        void next.finished.catch(()=>{}).then(()=>{if(transition.current===next)transition.current=undefined;});
      }else showSlide();
    }).catch(()=>{if(current) setError('Dit onderdeel kon niet worden geladen.');});
    return ()=>{current=false;};
  },[pending,resolve,slides,position,active,index,reduce]);
  useEffect(()=>()=>transition.current?.skipTransition(),[]);
  useEffect(()=>{
    const info=connection();
    if(!prefetch||!active||info?.saveData||info?.effectiveType?.endsWith('2g'))return;
    let stopped=false;
    const candidates=prefetchWindow(slides,index,settings);
    (async()=>{
      for(const item of candidates){
        if(stopped) break;
        await resolve(item).catch(()=>{});
      }
    })();
    return ()=>{stopped=true;};
  },[active,index,prefetch,resolve,settings,slides]);
  useEffect(()=>{
    const data=warm.current;
    if(!videoLimit){data.segments.clear();return;}
    const info=connection();
    if(!online||!active||info?.saveData||!navigator.onLine||!('MediaSource' in window))return;
    const upcoming=slides.slice(index+1,index+5).find(item=>item.kind==='asset'&&videoOptions.includes(item.asset.type));
    if(!upcoming||upcoming.kind!=='asset')return;
    const master=videoMaster('/api/v1/'+(watch?.receiver?'tv/':'')+'trips/'+upcoming.tripId+'/assets/'+upcoming.asset.id)!;
    const budget=videoLimit*1024*1024-data.received;
    if(budget<16384||data.attempted.has(master))return;
    data.attempted.add(master);
    data.received+=budget;
    const controller=new AbortController();
    void warmVideo(master,budget,requestSignal(12000,controller.signal))
      .then(result=>{
        data.received-=budget-result.used;
        if(!controller.signal.aborted&&result.data&&result.url)data.segments.set(result.url,{data:result.data,elapsed:result.elapsed});
      }).catch(()=>{});
    return ()=>controller.abort();
  },[active,index,online,slides,videoLimit,watch?.receiver]);
  useEffect(()=>{
    if(error||(pending===null&&!videoBuffer))return;
    const timeout=setTimeout(()=>setError(pending===null?
      'De video laadt te langzaam.':'Deze dia laadt te langzaam.'),18000);
    return ()=>clearTimeout(timeout);
  },[pending,videoBuffer,error,videoRetry]);
  const go=useCallback((next:number,mark=false)=>{
    if(watch&&!watch.leader)return;
    if(mark) complete(slide);
    if(next>=slides.length){setFinished(true);return;}
    if(next>=0) {setPending(next);setMenu(undefined);}
  },[complete,slide,slides.length,watch]);
  useEffect(()=>{
    const onVisibility=()=>setVisible(!document.hidden);
    document.addEventListener('visibilitychange',onVisibility);
    return ()=>document.removeEventListener('visibilitychange',onVisibility);
  },[]);
  useEffect(()=>{
    const element=panel.current;
    const previous=document.activeElement instanceof HTMLElement?document.activeElement:undefined;
    const siblings=[...element?.closest('.app')?.children??[]].filter((node):node is HTMLElement=>node instanceof HTMLElement&&!node.contains(element));
    const original=siblings.map(node=>node.inert);
    siblings.forEach(node=>{node.inert=true;});
    element?.focus({preventScroll:true});
    return ()=>{
      siblings.forEach((node,index)=>{node.inert=original[index];});
      previous?.focus({preventScroll:true});
    };
  },[]);
  useEffect(()=>{
    if(menu)panel.current?.querySelector<HTMLElement>('.story-menu input, .story-menu button')?.focus();
  },[menu]);
  function focusMenuTrigger(current:'time'|'chapters'){
    panel.current?.querySelector<HTMLElement>(current==='time'?'[aria-label="Timer"]':'[aria-label="Hoofdstukken"]')?.focus();
  }
  const clip=slide.kind==='asset'?slide.asset.clip:undefined;
  function startClip(video:HTMLVideoElement){
    if(clip?.start&&clip.start<video.duration&&video.currentTime<clip.start)video.currentTime=clip.start;
    if(clipEnded.current&&video.currentTime<Math.min(clip?.end??Infinity,video.duration)-0.05){clipEnded.current=false;setVideoEnded(false);}
  }
  function endVideo(){
    if(clipEnded.current)return;
    clipEnded.current=true;
    complete(slide);
    setVideoEnded(true);
  }
  function watchClip(video:HTMLVideoElement){
    if(!clip?.end||clip.end>=video.duration)return;
    if(video.currentTime<clip.end){clipEnded.current=false;setVideoEnded(false);return;}
    if(clipEnded.current)return;
    video.pause();endVideo();
  }
  const running=active&&!paused&&!interacting&&!menu&&!discuss&&!pairTV&&visible&&pending===null&&!finished;
  const following=!!watch&&!watch.leader;
  useEffect(()=>{
    if(!videoEnded||!settings.autoplay||!running||following)return;
    const timeout=setTimeout(()=>go(index+1),1000);
    return ()=>clearTimeout(timeout);
  },[videoEnded,settings.autoplay,running,following,index,go]);
  useEffect(()=>{
    if(finished&&watch?.leader)void api('/watch/'+watch.id,'DELETE').catch(()=>{});
  },[finished,watch]);
  const watchClock=useRef<WatchState|undefined>(undefined);
  const syncPosition=useRef({slideId:slide.id,paused,video:videoElement,pending,index,active,fraction,durationMs:0 as number|null});
  syncPosition.current={slideId:slide.id,paused:!running,video:isVideo?videoElement:null,pending,index,active,
    fraction:slide.kind==='route'&&(reduce||!settings.autoplay)?1:fraction,
    durationMs:duration(slide,settings,reduce)??null};
  useEffect(()=>{
    if(!watch)return;
    let active=true;
    let sending=false;
    function pauseReceiver(){
      if(watchClock.current)watchClock.current={...watchClock.current,fraction:watchFraction(watchClock.current),paused:true};
      setPaused(true);
    }
    async function sync(){
      if(!active||sending||!watch)return;
      if(!navigator.onLine){setWatchNotice('Verbinding met de kijksessie herstellen…');if(!watch.leader)pauseReceiver();return;}
      sending=true;
      const current=syncPosition.current;
      try{
        if(watch.leader){
          if(!current.active)return;
          await api('/watch/'+watch.id,'PATCH',{slideId:current.slideId,paused:current.paused||(current.video?.paused??false),seconds:current.video?.currentTime??0,fraction:current.fraction,durationMs:current.durationMs,camera:camera.current});
        }else{
          const remote=await api<WatchState>(watch.receiver?'/tv/watch':'/watch/'+watch.id);
          if(!active)return;
          const target=slides.findIndex(item=>item.id===remote.slideId);
          if(target<0){setWatchNotice('De reis is gewijzigd. Open de kijksessie opnieuw.');setPaused(true);return;}
          const stale=!remote.paused&&Date.now()-Date.parse(remote.updatedAt)>10000;
          watchClock.current={...remote,paused:remote.paused||stale};
          if(watch.receiver)setRemoteCamera({slideId:remote.slideId,view:remote.camera??null});
          setPaused(remote.paused||stale);
          if(stale){setWatchNotice('Wachten op de host…');return;}
          if(target!==current.index||current.pending!==null&&current.pending!==target){
            if(current.pending!==target)setPending(target);
          }else if(current.video&&current.video.readyState>=1&&Number.isFinite(current.video.duration)){
            const elapsed=remote.paused?0:Math.min(3,Math.max(0,(Date.now()-Date.parse(remote.updatedAt))/1000));
            const seconds=Math.max(0,Math.min(current.video.duration,remote.seconds+elapsed));
            if(Math.abs(current.video.currentTime-seconds)>(remote.paused ? 0.25 : 1.5))current.video.currentTime=seconds;
          }
        }
        if(active)setWatchNotice('');
      }catch(error){
        if(!active)return;
        if(error instanceof ApiError&&[401,403,404].includes(error.status)){
          setWatchNotice('Deze kijksessie is gestopt.');pauseReceiver();active=false;clearInterval(timer);if(watch.receiver)close();
        }else{setWatchNotice('Verbinding met de kijksessie herstellen…');if(!watch.leader)pauseReceiver();}
      }finally{sending=false;}
    }
    const timer=setInterval(()=>void sync(),1600);
    void sync();
    const reconnect=()=>void sync();
    window.addEventListener('online',reconnect);
    return ()=>{active=false;clearInterval(timer);window.removeEventListener('online',reconnect);};
  },[watch,slides,close]);
  const hideControls=running&&settings.autoplay&&!reduce&&!error&&idle;
  const wake=useCallback(()=>{
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current=setTimeout(()=>setIdle(true),2600);
  },[]);
  useEffect(()=>{
    wake();
    return ()=>clearTimeout(idleTimer.current);
  },[wake,index,running]);
  useEffect(()=>{
    if(following){
      if(!active||pending!==null||(!spherePhoto&&slide.kind!=='route'))return;
      let frame:number;
      const tick=()=>{
        const clock=watchClock.current;
        if(clock?.slideId===slide.id){
          const next=watchFraction(paused?{...clock,paused:true}:clock);
          rotation.current=next;setFraction(next);
        }
        frame=requestAnimationFrame(tick);
      };
      frame=requestAnimationFrame(tick);
      return ()=>cancelAnimationFrame(frame);
    }
    const ms=duration(slide,settings,reduce);
    if(!ms||!running||(spherePhoto&&!sphereReady)) return;
    const turning=spherePhoto&&!reduce;
    let frame:number;
    let last=performance.now();
    const tick=(now:number)=>{
      const elapsed=Math.max(0,now-last);
      elapsedSlide.current+=elapsed;last=now;
      if(turning)rotation.current=Math.min(1,rotation.current+elapsed/ms);
      const next=turning?rotation.current:Math.min(1,elapsedSlide.current/ms);
      setFraction(next);
      if(next===1){
        if(turning)frame=requestAnimationFrame(()=>go(index+1,true));
        else go(index+1,true);
      }
      else frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(frame);
  },[go,index,running,settings,slide,reduce,spherePhoto,sphereReady,following,active,pending,paused]);
  useEffect(()=>{
    if(!videoElement) return;
    if(running&&!clipEnded.current) void videoElement.play().catch(()=>{});
    else videoElement.pause();
  },[running,videoElement]);
  useEffect(()=>{
    if(!posterKey||!posterId)return;
    let active=true;
    void source(slide.tripId,posterId).then(url=>{if(active&&url)setPoster({key:posterKey,url});}).catch(()=>{});
    return ()=>{active=false;};
  },[posterKey,posterId,slide.tripId,source]);
  useEffect(()=>{
    setCaptionLine('');
    if(!videoElement||!captionsVtt||!captionsEnabled)return;
    const source=URL.createObjectURL(new Blob([captionsVtt],{type:'text/vtt'}));
    const track=document.createElement('track');
    track.kind='captions';
    track.label='Ondertiteling';
    track.src=source;
    const text=track.track;
    const update=()=>setCaptionLine(Array.from(text.activeCues??[],cue=>
      typeof VTTCue!=='undefined'&&cue instanceof VTTCue?cue.getCueAsHTML().textContent??'':'').join('\n'));
    text.addEventListener('cuechange',update);
    track.addEventListener('load',update);
    videoElement.append(track);
    text.mode='hidden';
    return ()=>{
      text.removeEventListener('cuechange',update);
      track.removeEventListener('load',update);
      track.remove();
      URL.revokeObjectURL(source);
    };
  },[videoElement,captionsVtt,captionsEnabled]);
  useEffect(()=>{
    if(!isVideo||!videoElement||!url)return;
    let active=true;
    let controller:{destroy:()=>void}|undefined;
    const request=new AbortController();
    let resumeAt=0;
    const restorePosition=()=>{
      if(resumeAt>0&&Number.isFinite(videoElement.duration))videoElement.currentTime=Math.min(resumeAt,videoElement.duration);
    };
    const start=(from=0)=>{
      if(!active)return;
      resumeAt=from;
      if(resumeAt>0)videoElement.addEventListener('loadedmetadata',restorePosition,{once:true});
      videoElement.src=url;
      videoElement.load();
    };
    const master=videoMaster(url);
    if(!master){start();return;}
    void fetch(master,{signal:requestSignal(6000,request.signal),cache:'no-store'}).then(async response=>{
      if(!active)return;
      if(!response.ok){start();return;}
      await response.body?.cancel();
      const native=videoElement.canPlayType('application/vnd.apple.mpegurl');
      const startNative=()=>{videoElement.src=master;videoElement.load();};
      const prefix=new URL('.',new URL(master,location.origin)).href;
      const segments=warm.current.segments;
      const warmed=[...segments.keys()].some(url=>url.startsWith(prefix));
      if(native&&!warmed){startNative();return;}
      const {default:Hls}=await import('hls.js');
      if(!active)return;
      if(!Hls.isSupported()){if(native)startNative();else start();return;}
      const info=connection();
      const low=warmed||!!info?.saveData||!!info?.effectiveType?.match(/^[23]g$/)||info?.effectiveType==='slow-2g';
      const hls=new Hls({maxBufferLength:38,maxMaxBufferLength:60,backBufferLength:12,
        startLevel:low?0:-1,fLoader:bufferedLoader(Hls,segments)});
      controller=hls;
      hls.on(Hls.Events.ERROR,(_event,data)=>{
        if(!data.fatal)return;
        const from=videoElement.currentTime;
        hls.destroy();controller=undefined;start(from);
      });
      hls.attachMedia(videoElement);
      hls.loadSource(master);
    }).catch(()=>start());
    return ()=>{active=false;request.abort();controller?.destroy();videoElement.removeEventListener('loadedmetadata',restorePosition);};
  },[isVideo,videoElement,url]);
  function fullscreen(){
    if(document.fullscreenElement) void document.exitFullscreen();
    else void panel.current?.requestFullscreen?.().catch(()=>{});
  }
  function closePlayer(){
    if(watch?.leader&&!finished)void api('/watch/'+watch.id,'DELETE').catch(()=>{});
    close();
  }
  function retry(){
    setError('');
    if(pending!==null){
      const target=slides[pending];
      const id=mediaId(target);
      if(id)cache.current.delete(mediaKey(target,id));
      setPending(null);
      setTimeout(()=>setPending(pending),0);
    }else if(isVideo){
      setVideoBuffer(true);
      setVideoRetry(retry=>retry+1);
    }
  }
  return <div className={'story'+(hideControls&&!presenting?' quiet-controls':'')+(presenting?' presenting':'')} role="dialog" aria-modal="true" aria-label="Verhaalspeler" ref={panel} tabIndex={-1}
    onPointerMove={wake} onPointerDown={wake} onFocusCapture={wake}
    onKeyDown={event=>{
      wake();
      if(event.key==='Escape'){
        event.preventDefault();
        if(pairTV){setPairTV(false);}
        else if(discuss){setDiscuss(false);commentButton.current?.focus();}
        else if(menu){focusMenuTrigger(menu);setMenu(undefined);}
        else closePlayer();
        return;
      }
      if(event.key==='Tab'&&panel.current){
        const controls=[...panel.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], video[controls], [tabindex="0"]')]
          .filter(control=>control.getClientRects().length>0);
        const first=controls[0],last=controls.at(-1);
        if(event.shiftKey&&(document.activeElement===first||document.activeElement===panel.current)){event.preventDefault();last?.focus();}
        else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus();}
        return;
      }
      if(pairTV)return;
      if(nativeApp&&sphere.current&&!menu&&!discuss&&!((event.target as HTMLElement).closest('input,select,textarea'))){
        const step=Math.PI/18;
        const turns:Record<string,[number,number]>={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,step],ArrowDown:[0,-step]};
        const turn=turns[event.key];
        if(turn){event.preventDefault();sphere.current.turn(...turn);return;}
      }
      if(presenting&&!menu&&!discuss&&!((event.target as HTMLElement).closest('input,select,textarea'))){
        if(event.key==='ArrowRight'||event.key==='ArrowLeft'){event.preventDefault();go(index+(event.key==='ArrowRight'?1:-1),event.key==='ArrowRight');return;}
        if(event.key==='ArrowUp'||event.key==='ArrowDown'){
          event.preventDefault();const controls=[...panel.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]].filter(control=>control.getClientRects().length>0);
          const current=controls.indexOf(document.activeElement as HTMLButtonElement);
          controls[Math.max(0,Math.min(controls.length-1,current+(event.key==='ArrowDown'?1:-1)))]?.focus();return;
        }
        if(event.key==='Enter'&&event.target===panel.current&&!following){event.preventDefault();setPaused(value=>!value);return;}
      }
      if((event.target as HTMLElement).closest('button,input,select,video,textarea')||menu||discuss) return;
      if(event.key==='ArrowRight') go(index+1,true);
      if(event.key==='ArrowLeft') go(index-1);
      if(event.code==='Space'&&!following){event.preventDefault();setPaused(value=>!value);}
    }}>
    <div className="story-bar">
      <button className="icon-btn inverse" onClick={closePlayer} aria-label="Verhaal sluiten"><X aria-hidden="true" /></button>
      <div className="story-progress" role="progressbar" aria-label="Verhaalvoortgang" aria-valuenow={index+1} aria-valuemax={slides.length}><i style={{width:100*(index+1)/slides.length+'%'}}/></div>
      <button className="icon-btn inverse" disabled={following} onClick={()=>setMenu(current=>current==='chapters'?undefined:'chapters')} aria-label="Hoofdstukken" aria-expanded={menu==='chapters'}><List aria-hidden="true"/></button>
      <button className="icon-btn inverse" disabled={following} onClick={()=>setMenu(current=>current==='time'?undefined:'time')} aria-label="Timer" aria-expanded={menu==='time'}><Clock3 aria-hidden="true"/></button>
      {captionsVtt&&!finished&&<button className="icon-btn inverse" aria-pressed={captionsEnabled} aria-label="Ondertiteling" onClick={()=>setCaptionsEnabled(value=>!value)}><Captions aria-hidden="true"/></button>}
      <button className="icon-btn inverse fullscreen" onClick={fullscreen} aria-label="Volledig scherm"><Maximize aria-hidden="true"/></button>
      {comments&&!finished&&<button className="icon-btn inverse" aria-label="Reacties" ref={commentButton} aria-expanded={discuss} onClick={()=>{setMenu(undefined);setDiscuss(value=>!value);}}><MessageSquare aria-hidden="true"/></button>}
    </div>
    {watchNotice&&<p className="watch-status" role="status">{watchNotice}</p>}
    <span className="visually-hidden" role="status">{active&&!finished?`Dia ${index+1} van ${slides.length}. ${slide.kind==='asset'?slide.asset.caption||slide.title:slide.title}`:''}</span>
    {menu==='time'&&<div className="story-menu">
      <label className="switch"><input type="checkbox" checked={settings.autoplay} onChange={event=>change({...settings,autoplay:event.target.checked})}/> Automatisch afspelen</label>
      <label>Fotoduur (seconden)<input type="number" min={2} max={60} value={settings.photoSeconds} onChange={event=>change({...settings,photoSeconds:Math.max(2,Math.min(60,Number(event.target.value)||2))})}/></label>
      <label>Draaisnelheid 360°-foto’s <Select value={rotationSpeed}
        onChange={event=>change({...settings,rotationDegreesPerSecond:Number(event.target.value)})}>
        {[...new Set([...rotationSpeeds,rotationSpeed])].sort((a,b)=>a-b).map(speed=>
          <option value={speed} key={speed}>{speed===0?'Handmatig':speed+'° per seconde · '+Math.round(360/speed)+' s per ronde'}</option>)}
      </Select></label>
      <label>Video vooruitladen per verhaal <Select value={videoLimit}
        onChange={event=>change({...settings,videoPrefetchMiB:Number(event.target.value)})}>
        {[...new Set([0,1,2,4,8,videoLimit])].sort((a,b)=>a-b).map(mib=>
          <option value={mib} key={mib}>{mib===0?'Uit':mib+' MB extra'}</option>)}
      </Select></label>
      <label>Leessnelheid<Select value={settings.reading} onChange={event=>change({...settings,reading:event.target.value as Settings['reading']})}><option value="slow">Langzaam</option><option value="normal">Normaal</option><option value="fast">Snel</option><option value="manual">Handmatig</option></Select></label>
    </div>}
    {menu==='chapters'&&<div className="story-menu chapters">{slides.map((item,itemIndex)=>{
      const previous=slides[itemIndex-1];
      const activityStart=!!item.activityId&&(item.activityId!==previous?.activityId||item.tripId!==previous?.tripId);
      if(item.kind!=='cover'&&!activityStart)return null;
      return <button className={activityStart?'chapter-activity':undefined} key={item.tripId+item.id} onClick={()=>{focusMenuTrigger('chapters');go(itemIndex);}}>{item.title} {item.kind==='cover'&&<small>{item.subtitle}</small>}</button>;
    })}</div>}
    {finished?<div className="story-end"><h1>Je bent helemaal bij.</h1><button className="button light" onClick={close}><ArrowLeft aria-hidden="true" size={17}/> Terug naar reizen</button></div>:
      <div className="slide" key={slide.tripId+'/'+slide.id} onTouchStart={event=>{if(!(event.target as Element).closest('.sphere,.route-frame,video,button'))tap.current=event.touches[0].clientX;}}
        onTouchEnd={event=>{if(tap.current===null)return;const dx=event.changedTouches[0].clientX-tap.current;tap.current=null;if(Math.abs(dx)>60)go(index+(dx<0?1:-1),dx<0);}}>
        {active&&slide.kind==='cover'&&<div className="slide-cover" style={url?{backgroundImage:'linear-gradient(0deg,#101614cf,#10161414),url("'+url+'")',backgroundPosition:slide.position}:{}}><h1>{slide.title}</h1><p>{slide.subtitle}</p></div>}
        {active&&slide.kind==='text'&&<article className="slide-copy"><h2>{slide.title}</h2><p>{slide.text}</p></article>}
        {active&&slide.kind==='route'&&<Suspense fallback={null}><RouteView key={slide.id} routes={slide.routes} waypoints={slide.waypoints} styleURL={mapStyle} online={online} fraction={reduce||!following&&!settings.autoplay?1:fraction}/></Suspense>}
        {active&&slide.kind==='places'&&<Suspense fallback={null}><PhotoPlaces key={slide.id} places={slide.places} styleURL={mapStyle} online={online}/></Suspense>}
        {active&&slide.kind==='asset'&&url&&<div className="slide-media" key={slide.id}>
          {isVideo&&<video key={videoRetry} ref={setVideoElement} aria-label={slide.asset.alt||slide.asset.caption||slide.title} className={(slide.asset.type==='video360'?'sphere-video':'regular-video')+(clip?.rotation===90||clip?.rotation===270?' quarter-turn':'')} style={slide.asset.type==='video'&&clip?.rotation?{transform:`rotate(${clip.rotation}deg)`}:undefined} poster={poster&&poster.key===posterKey?poster.url:undefined} controls={slide.asset.type==='video'&&!following} playsInline muted={muted} onLoadedMetadata={event=>startClip(event.currentTarget)} onSeeking={event=>startClip(event.currentTarget)} onTimeUpdate={event=>watchClip(event.currentTarget)} onCanPlay={event=>{setVideoBuffer(false);if(running&&!clipEnded.current)void event.currentTarget.play().catch(()=>{});}} onWaiting={()=>setVideoBuffer(true)} onEnded={endVideo} onError={()=>setError('Deze video kan niet worden afgespeeld.')}/>}
          {slide.asset.type==='photo'&&<div className="story-photo"><img src={url} alt={slide.asset.alt||slide.asset.caption||slide.title}/></div>}
          {slide.asset.type==='photo360'&&<Suspense fallback={null}><Sphere ref={sphere} view={remoteCamera?.slideId===slide.id?remoteCamera.view:undefined} onView={view=>{camera.current=view;}} url={url} video={false} phase={reduce?0:rotation.current} yaw={slide.asset.view?.yaw} interaction={setInteracting} onReady={setSphereReady}/></Suspense>}
          {slide.asset.type==='video360'&&videoElement&&<><Suspense fallback={null}><Sphere ref={sphere} view={remoteCamera?.slideId===slide.id?remoteCamera.view:undefined} onView={view=>{camera.current=view;}} url={url} video phase={0} yaw={slide.asset.view?.yaw} element={videoElement}/></Suspense><div className="video-tools">
            <button className="icon-btn inverse" aria-label="Video starten of pauzeren" disabled={following} onClick={()=>videoElement.paused?void videoElement.play().catch(()=>{}):videoElement.pause()}><Play aria-hidden="true" size={17}/></button>
            <button className="icon-btn inverse" aria-label="Geluid aan of uit" onClick={()=>setMuted(!muted)}>{muted?<VolumeX aria-hidden="true" size={17}/>:<Volume2 aria-hidden="true" size={17}/>}</button>
            <button className="icon-btn inverse" aria-label="Tien seconden vooruit" disabled={following} onClick={()=>{videoElement.currentTime=Math.min(videoElement.duration||0,videoElement.currentTime+10);}}>+10</button>
          </div></>}
          {following&&slide.asset.type==='video'&&<div className="video-tools"><button className="icon-btn inverse" aria-label="Geluid aan of uit" onClick={()=>setMuted(!muted)}>{muted?<VolumeX aria-hidden="true" size={17}/>:<Volume2 aria-hidden="true" size={17}/>}</button></div>}
          {captionsVtt&&captionsEnabled&&captionLine&&<span className="video-captions">{captionLine}</span>}
          {slide.asset.caption&&<p>{slide.asset.caption}</p>}
        </div>}
        {(pending!==null||videoBuffer)&&!error&&<span className="quiet-load" aria-label="Laden"><LoaderCircle aria-hidden="true" size={20}/></span>}
        {error&&<div className="story-error" role="alert"><p>{error}</p><button className="button light" onClick={retry}>Opnieuw proberen</button><button className="button ghost" onClick={closePlayer}>Terug</button></div>}
      </div>}
    {discuss&&comments&&<section className="story-discussion" aria-label="Reacties bij deze dia"><h2>Reacties</h2>{comments(slide)}</section>}
    {pairTV&&tvPair&&<div className="story-menu tv-pair-panel"><button className="icon-btn inverse" aria-label="Tv-koppeling sluiten" onClick={()=>setPairTV(false)}><X size={18}/></button>{tvPair(slide,()=>setPairTV(false))}</div>}
    {!finished&&!discuss&&<footer className="story-footer">{tvPair&&<button className="icon-btn inverse" aria-label="Op televisie bekijken" aria-expanded={pairTV} title="Televisie verbinden" onClick={()=>setPairTV(value=>!value)}><Cast aria-hidden="true"/></button>}<button className="icon-btn inverse" aria-label="Presentatiemodus" aria-pressed={presenting} onClick={()=>{if(presenting&&document.fullscreenElement||!presenting&&!document.fullscreenElement)fullscreen();setPresenting(!presenting);}}><Monitor aria-hidden="true"/></button><button className="icon-btn inverse" disabled={index===0||following} onClick={()=>go(index-1)} aria-label="Vorige dia"><ChevronLeft aria-hidden="true"/></button>
      <button className="icon-btn inverse" disabled={following} onClick={()=>setPaused(!paused)} aria-label={paused?'Hervatten':'Pauzeren'}>{paused?<Play aria-hidden="true" size={20}/>:<Pause aria-hidden="true" size={20}/>}</button>
      <button className="icon-btn inverse" disabled={following} onClick={()=>go(index+1,true)} aria-label="Volgende dia"><ChevronRight aria-hidden="true"/></button>
      {watch?.leader&&<button type="button" className="button ghost small" onClick={()=>void api('/watch/'+watch.id,'DELETE').then(close).catch(()=>setWatchNotice('De kijksessie kon niet worden beëindigd.'))}>Sessie stoppen</button>}
      {moments&&slide.kind==='asset'&&<button className="icon-btn inverse" aria-label="Moment bewaren" aria-pressed={moments.contains(slide)} disabled={savingMoment} onClick={()=>{
        setSavingMoment(true);void moments.toggle(slide).finally(()=>setSavingMoment(false));
      }}><Bookmark aria-hidden="true" fill={moments.contains(slide)?'currentColor':'none'}/></button>}</footer>}
  </div>;
}

