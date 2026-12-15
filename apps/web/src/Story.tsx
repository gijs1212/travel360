import {lazy,Suspense,useCallback,useEffect,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import {ArrowLeft,ChevronLeft,ChevronRight,Clock3,List,LoaderCircle,Maximize,Pause,Play,Volume2,VolumeX,X} from 'lucide-react';
import {defaultRotationSpeed,defaultVideoPrefetchMiB,duration,maxRotationSpeed,prefetchWindow,type Settings,type Slide} from '../../../packages/story.ts';
import {connection} from './network.ts';
import {bufferedLoader,videoMaster,warmVideo,type BufferedSegment} from './video-prefetch.ts';
const RouteView=lazy(()=>import('./RouteView.tsx').then(module=>({default:module.RouteView})));
const Sphere=lazy(()=>import('./Sphere.tsx').then(module=>({default:module.Sphere})));

type MediaSource = (tripId:string,id:string)=>Promise<string|undefined>;
type Props={slides:Slide[];source:MediaSource;mapStyle?:string;online?:boolean;settings:Settings;change:(value:Settings)=>void;close:()=>void;complete:(slide:Slide)=>void;position:(slide:Slide)=>void;start?:number;prefetch?:boolean};
const videoOptions=['video','video360'];
const mediaId=(item:Slide)=>item.kind==='asset'?item.asset.id:item.kind==='cover'?item.image:undefined;
const mediaKey=(item:Slide,id:string)=>item.tripId+'/'+id;
function imageLoaded(url:string){
  const image=new Image();
  image.src=url;
  return image.decode();
}

export function Story({slides,source,mapStyle,online,settings,change,close,complete,position,start=0,prefetch=true}:Props){
  const [index,setIndex]=useState(Math.max(0,Math.min(start,slides.length-1)));
  const [url,setURL]=useState<string>();
  const [pending,setPending]=useState<number|null>(index);
  const [paused,setPaused]=useState(false);
  const [interacting,setInteracting]=useState(false);
  const [visible,setVisible]=useState(!document.hidden);
  const [menu,setMenu]=useState<'time'|'chapters'>();
  const [videoBuffer,setVideoBuffer]=useState(false);
  const [muted,setMuted]=useState(true);
  const [videoElement,setVideoElement]=useState<HTMLVideoElement|null>(null);
  const [fraction,setFraction]=useState(0);
  const [error,setError]=useState('');
  const [videoRetry,setVideoRetry]=useState(0);
  const [finished,setFinished]=useState(false);
  const [active,setActive]=useState(false);
  const [zoom,setZoom]=useState(false);
  const [idle,setIdle]=useState(false);
  const idleTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  const watch=useRef(0);
  const rotation=useRef(0);
  const panel=useRef<HTMLDivElement>(null);
  const tap=useRef<number|null>(null);
  const transition=useRef<ViewTransition|undefined>(undefined);
  const cache=useRef(new globalThis.Map<string,Promise<string|undefined>>());
  const warm=useRef({received:0,attempted:new Set<string>(),segments:new Map<string,BufferedSegment>()});
  const slide=slides[index];
  const isVideo=slide.kind==='asset'&&videoOptions.includes(slide.asset.type);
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
        watch.current=0;rotation.current=0;setFraction(0);setURL(location);setIndex(pending);setActive(true);setPending(null);setZoom(false);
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
    const master=videoMaster('/api/v1/trips/'+upcoming.tripId+'/assets/'+upcoming.asset.id)!;
    const budget=videoLimit*1024*1024-data.received;
    if(budget<16384||data.attempted.has(master))return;
    data.attempted.add(master);
    data.received+=budget;
    const controller=new AbortController();
    void warmVideo(master,budget,AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]))
      .then(result=>{
        data.received-=budget-result.used;
        if(!controller.signal.aborted&&result.data&&result.url)data.segments.set(result.url,{data:result.data,elapsed:result.elapsed});
      }).catch(()=>{});
    return ()=>controller.abort();
  },[active,index,online,slides,videoLimit]);
  useEffect(()=>{
    if(error||(pending===null&&!videoBuffer))return;
    const timeout=setTimeout(()=>setError(pending===null?
      'De video laadt te langzaam.':'Deze dia laadt te langzaam.'),18000);
    return ()=>clearTimeout(timeout);
  },[pending,videoBuffer,error,videoRetry]);
  const go=useCallback((next:number,mark=false)=>{
    if(mark) complete(slide);
    if(next>=slides.length){setFinished(true);return;}
    if(next>=0) {setPending(next);setMenu(undefined);}
  },[complete,slide,slides.length]);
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
  const running=active&&!paused&&!interacting&&!menu&&!zoom&&visible&&pending===null&&!finished;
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
    const ms=duration(slide,settings);
    if(!ms||!running) return;
    let frame:number;
    let last=performance.now();
    const tick=(now:number)=>{
      const elapsed=Math.max(0,now-last);
      watch.current+=elapsed;last=now;
      if(slide.kind==='asset'&&slide.asset.type==='photo360'&&!reduce)
        rotation.current=(rotation.current+elapsed*rotationSpeed/360000)%1;
      const next=Math.min(1,watch.current/ms);
      setFraction(next);
      if(next===1) go(index+1,true);
      else frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(frame);
  },[go,index,running,settings,slide,reduce,rotationSpeed]);
  useEffect(()=>{
    if(!videoElement) return;
    if(running&&settings.autoplay) void videoElement.play().catch(()=>{});
    else videoElement.pause();
  },[running,settings.autoplay,videoElement]);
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
    void fetch(master,{signal:AbortSignal.any([request.signal,AbortSignal.timeout(6000)]),cache:'no-store'}).then(async response=>{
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
    else void panel.current?.requestFullscreen().catch(()=>{});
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
  return <div className={'story'+(hideControls?' quiet-controls':'')} role="dialog" aria-modal="true" aria-label="Verhaalspeler" ref={panel} tabIndex={-1}
    onPointerMove={wake} onPointerDown={wake} onFocusCapture={wake}
    onKeyDown={event=>{
      wake();
      if(event.key==='Escape'){
        event.preventDefault();
        if(zoom)setZoom(false);
        else if(menu){focusMenuTrigger(menu);setMenu(undefined);}
        else close();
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
      if((event.target as HTMLElement).closest('button,input,select,video')||menu) return;
      if(event.key==='ArrowRight') go(index+1,true);
      if(event.key==='ArrowLeft') go(index-1);
      if(event.code==='Space'){event.preventDefault();setPaused(value=>!value);}
    }}>
    <div className="story-bar">
      <button className="icon-btn inverse" onClick={close} aria-label="Verhaal sluiten"><X aria-hidden="true" /></button>
      <div className="story-progress" role="progressbar" aria-label="Verhaalvoortgang" aria-valuenow={index+1} aria-valuemax={slides.length}><i style={{width:100*(index+1)/slides.length+'%'}}/></div>
      <button className="icon-btn inverse" onClick={()=>setMenu(menu==='chapters'?undefined:'chapters')} aria-label="Hoofdstukken" aria-expanded={menu==='chapters'}><List aria-hidden="true"/></button>
      <button className="icon-btn inverse" onClick={()=>setMenu(menu==='time'?undefined:'time')} aria-label="Timer" aria-expanded={menu==='time'}><Clock3 aria-hidden="true"/></button>
      <button className="icon-btn inverse fullscreen" onClick={fullscreen} aria-label="Volledig scherm"><Maximize aria-hidden="true"/></button>
    </div>
    <span className="visually-hidden" role="status">{active&&!finished?`Dia ${index+1} van ${slides.length}. ${slide.kind==='asset'?slide.asset.caption||slide.title:slide.title}`:''}</span>
    {menu==='time'&&<div className="story-menu">
      <label className="switch"><input type="checkbox" checked={settings.autoplay} onChange={event=>change({...settings,autoplay:event.target.checked})}/> Automatisch afspelen</label>
      <label>Fotoduur (seconden)<input type="number" min={2} max={60} value={settings.photoSeconds} onChange={event=>change({...settings,photoSeconds:Math.max(2,Math.min(60,Number(event.target.value)||2))})}/></label>
      <label>Draaisnelheid 360°-foto’s <select value={rotationSpeed}
        onChange={event=>change({...settings,rotationDegreesPerSecond:Number(event.target.value)})}>
        {[...new Set([0,3,6,12,24,36,maxRotationSpeed,rotationSpeed])].sort((a,b)=>a-b).map(speed=>
          <option value={speed} key={speed}>{speed===0?'Uit':speed+'° per seconde'}</option>)}
      </select></label>
      <label>Video vooruitladen per verhaal <select value={videoLimit}
        onChange={event=>change({...settings,videoPrefetchMiB:Number(event.target.value)})}>
        {[...new Set([0,1,2,4,8,videoLimit])].sort((a,b)=>a-b).map(mib=>
          <option value={mib} key={mib}>{mib===0?'Uit':mib+' MB extra'}</option>)}
      </select></label>
      <label>Leessnelheid<select value={settings.reading} onChange={event=>change({...settings,reading:event.target.value as Settings['reading']})}><option value="slow">Langzaam</option><option value="normal">Normaal</option><option value="fast">Snel</option><option value="manual">Handmatig</option></select></label>
    </div>}
    {menu==='chapters'&&<div className="story-menu chapters">{slides.map((item,itemIndex)=>item.kind==='cover'&&<button key={item.tripId+item.id} onClick={()=>{focusMenuTrigger('chapters');go(itemIndex);}}>{item.title} <small>{item.subtitle}</small></button>)}</div>}
    {finished?<div className="story-end"><h1>Je bent helemaal bij.</h1><button className="button light" onClick={close}><ArrowLeft aria-hidden="true" size={17}/> Terug naar reizen</button></div>:
      <div className="slide" key={slide.tripId+'/'+slide.id} onTouchStart={event=>{if(!(event.target as Element).closest('.sphere,.route-frame,video,button'))tap.current=event.touches[0].clientX;}}
        onTouchEnd={event=>{if(tap.current===null)return;const dx=event.changedTouches[0].clientX-tap.current;tap.current=null;if(Math.abs(dx)>60)go(index+(dx<0?1:-1),dx<0);}}>
        {active&&slide.kind==='cover'&&<div className="slide-cover" style={url?{backgroundImage:'linear-gradient(0deg,#101614cf,#10161414),url("'+url+'")'}:{}}><h1>{slide.title}</h1><p>{slide.subtitle}</p></div>}
        {active&&slide.kind==='text'&&<article className="slide-copy"><h2>{slide.title}</h2><p>{slide.text}</p></article>}
        {active&&slide.kind==='route'&&<Suspense fallback={null}><RouteView key={slide.id} routes={slide.routes} styleURL={mapStyle} online={online} fraction={reduce||!settings.autoplay?1:fraction}/></Suspense>}
        {active&&slide.kind==='asset'&&url&&<div className={'slide-media'+(zoom?' zoom':'')} key={slide.id}>
          {isVideo&&<video key={videoRetry} ref={setVideoElement} aria-label={slide.asset.caption||slide.title} className={slide.asset.type==='video360'?'sphere-video':'regular-video'} controls={slide.asset.type==='video'} playsInline muted={muted} onCanPlay={event=>{setVideoBuffer(false);if(running&&settings.autoplay)void event.currentTarget.play().catch(()=>{});}} onWaiting={()=>setVideoBuffer(true)} onEnded={()=>{complete(slide);if(settings.autoplay)go(index+1);}} onError={()=>setError('Deze video kan niet worden afgespeeld.')}/>}
          {slide.asset.type==='photo'&&<button className="photo-zoom" type="button" aria-label={zoom?'Foto verkleinen':'Foto vergroten'} onClick={()=>setZoom(!zoom)}><img src={url} alt={slide.asset.caption||slide.title}/></button>}
          {slide.asset.type==='photo360'&&<Suspense fallback={null}><Sphere url={url} video={false} phase={reduce?0:rotation.current} interaction={setInteracting}/></Suspense>}
          {slide.asset.type==='video360'&&videoElement&&<><Suspense fallback={null}><Sphere url={url} video phase={0} element={videoElement} interaction={()=>{}}/></Suspense><div className="video-tools">
            <button className="icon-btn inverse" aria-label="Video starten of pauzeren" onClick={()=>videoElement.paused?void videoElement.play().catch(()=>{}):videoElement.pause()}><Play aria-hidden="true" size={17}/></button>
            <button className="icon-btn inverse" aria-label="Geluid aan of uit" onClick={()=>setMuted(!muted)}>{muted?<VolumeX aria-hidden="true" size={17}/>:<Volume2 aria-hidden="true" size={17}/>}</button>
            <button className="icon-btn inverse" aria-label="Tien seconden vooruit" onClick={()=>{videoElement.currentTime=Math.min(videoElement.duration||0,videoElement.currentTime+10);}}>+10</button>
          </div></>}
          {slide.asset.caption&&<p>{slide.asset.caption}</p>}
        </div>}
        {(pending!==null||videoBuffer)&&!error&&<span className="quiet-load" aria-label="Laden"><LoaderCircle aria-hidden="true" size={20}/></span>}
        {error&&<div className="story-error" role="alert"><p>{error}</p><button className="button light" onClick={retry}>Opnieuw proberen</button><button className="button ghost" onClick={close}>Terug</button></div>}
      </div>}
    {!finished&&<footer className="story-footer"><button className="icon-btn inverse" disabled={index===0} onClick={()=>go(index-1)} aria-label="Vorige dia"><ChevronLeft aria-hidden="true"/></button>
      <button className="icon-btn inverse" onClick={()=>setPaused(!paused)} aria-label={paused?'Hervatten':'Pauzeren'}>{paused?<Play aria-hidden="true" size={20}/>:<Pause aria-hidden="true" size={20}/>}</button>
      <button className="icon-btn inverse" onClick={()=>go(index+1,true)} aria-label="Volgende dia"><ChevronRight aria-hidden="true"/></button></footer>}
  </div>;
}

