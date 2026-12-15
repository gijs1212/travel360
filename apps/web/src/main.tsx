import {lazy,Suspense,useCallback,useEffect,useRef,useState,type ChangeEvent,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Archive,ArrowDownToLine,ArrowLeft,ArrowRight,Bell,BookOpen,Check,Compass,FolderOpen,House,MapPin,MoreHorizontal,Play,Plus,Search,Settings,Share2,UserRound,X} from 'lucide-react';
import {canManage,permitted,type Asset,type Trip} from '../../../packages/domain.ts';
import {mergeTrip} from '../../../packages/merge.ts';
import {conflictLabel,conflictValue} from './conflict-copy.ts';
import {defaults,progressKey,story,unseenStory,type Progress,type Settings as PlaybackSettings,type Slide} from '../../../packages/story.ts';
import {api,ApiError,assetURL,type Account as AccountData,type Feed,type Comment} from './api.ts';
import {Account} from './Account.tsx';
import {Sessions} from './Sessions.tsx';
import {Invitations} from './Invitations.tsx';
import {UploadQueue} from './UploadQueue.tsx';
import {ProfileSettings} from './ProfileSettings.tsx';
import {ProfileView} from './ProfileView.tsx';
import {History} from './History.tsx';
import {Trash} from './Trash.tsx';
import {QRCode} from './QRCode.tsx';
import {IncomingInvitations} from './IncomingInvitations.tsx';
import {AdminPanel} from './AdminPanel.tsx';
import type {UploadPolicy} from './network.ts';
import {stageTrip,storeJob,type UploadJob} from './outbox.ts';
import {playbackSettings} from '../../../packages/preferences.ts';
import {GPSSettings} from './GPSSettings.tsx';
import type {UploadControl} from './uploads.ts';
import {Editor,makeTrip} from './Editor.tsx';
import {TripMedia} from './TripMedia.tsx';
import {getBlob,getLocal,listLocal,removeLocal,saveLocal,type Entry} from './library.ts';
import {cloudTripPath,pagePaths,profilePath,readLocation,tripDetailsEndpoint,type Page} from './navigation.ts';
import {nl} from './nl.ts';
import './style.css';

type Item={key:string;trip:Trip;local?:Entry};
type Playing={slides:Slide[];lookup:Map<string,Item>;start:number;local:boolean;preview?:boolean};
type Preferences={theme:'system'|'light'|'dark';prefetch:boolean;playback:PlaybackSettings;uploadPolicy:UploadPolicy};
type Notice={id:string;message:string;time:string;tripId?:string;unread:boolean};
const connectionLabels={following:'Volgend',followers:'Volgers'} as const;
type ConnectionKind=keyof typeof connectionLabels;
type Connection={uid:string;name:string;available?:boolean};
const personalDefault:Preferences={theme:'light',prefetch:true,playback:defaults,uploadPolicy:'wifi'};
const noProgress:Progress={};
const args=new URLSearchParams(location.search);
const importHelp='Een lokaal reisbestand blijft op dit apparaat.';
const StoryMount=lazy(()=>import('./Story.tsx').then(module=>({default:module.Story})));
const TimelineMap=lazy(()=>import('./RouteView.tsx').then(module=>({default:module.RouteView})));
function stored<T>(key:string,fallback:T):T{
  try{return JSON.parse(localStorage.getItem('travel360:'+key)??'null')??fallback;}catch{return fallback;}
}
function persist<T>(key:string,data:T){try{localStorage.setItem('travel360:'+key,JSON.stringify(data));}catch{/* Browser storage may be disabled. */}}
function usePhoto(item:Item,cover?:Asset){
  const [url,setURL]=useState<string>();
  useEffect(()=>{
    if(!cover||!item.local)return;
    let active=true;
    let created:string|undefined;
    void getBlob(item.key,cover.id).then(blob=>{if(blob&&active){created=URL.createObjectURL(blob);setURL(created);}}).catch(()=>{});
    return ()=>{active=false;if(created)URL.revokeObjectURL(created);};
  },[cover?.id,item.key,item.local]);
  return cover&&(item.local?url:assetURL(item.trip.id,cover.id));
}
function photosFor(item:Item){
  return item.trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media)).filter(asset=>asset.type==='photo'&&asset.status==='ready');
}
function MediaThumbnail({item,asset}:{item:Item;asset:Asset}){
  const url=usePhoto(item,asset);
  return url?<img src={url} alt="" loading="lazy"/>:null;
}
const memberRights=[
  ['contribute','Eigen bijdragen bewerken'],['editOthers','Bijdragen van anderen bewerken'],['publish','Publiceren'],
  ['invite','Uitnodigen'],['export','Exporteren'],['route','Routes bewerken'],
] as const;
function TripCover({item}:{item:Item}){
  const photos=photosFor(item);
  const cover=photos.find(asset=>asset.id===item.trip.coverId)??photos[0];
  const image=usePhoto(item,cover);
  return <div className="card-cover">{image?<img loading="lazy" src={image} alt={cover.caption}/>:<Compass size={32} strokeWidth={1.2}/>}</div>;
}
function DayPhoto({item,photo}:{item:Item;photo:Asset}){
  const image=usePhoto(item,photo);
  return image?<img src={image} loading="lazy" alt={photo.caption}/>:<span className="photo-placeholder"/>;
}
function TripCard({item,open}:{item:Item;open:()=>void}){
  const {trip}=item;
  return <button className="trip-card" onClick={open}>
    <TripCover item={item}/><div className="card-body"><div className="inline spread"><h3>{trip.title}</h3><ArrowRight size={17}/></div>
    <p>{!trip.published?'Concept · ':''}{trip.location||nl.status[trip.status]} · {trip.days.length} {trip.days.length===1?'dag':'dagen'}</p></div>
  </button>;
}
function Modal({children,close,wide=false,label}:{children:ReactNode;close:()=>void;wide?:boolean;label?:string}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const dialog=ref.current;dialog?.showModal();return ()=>dialog?.close();},[]);
  return <dialog ref={ref} aria-label={label} className={wide?'modal wide-modal':'modal'} onCancel={event=>{event.preventDefault();close();}}>{children}</dialog>;
}
function Empty({type,action}:{type:'trips'|'local'|'search';action?:()=>void}){
  const content={
    trips:['Nog geen reizen','Je reisdagboeken verschijnen hier zodra je een reis aanmaakt.','Maak een reis'],
    local:['Je bibliotheek is leeg','Open een .travel360-bestand om de reis op dit apparaat te bekijken.','Reisbestand openen'],
    search:['Geen resultaten','Probeer een andere reisnaam of bestemming.',''],
  }[type];
  const Icon=type==='local'?Archive:type==='search'?Search:BookOpen;
  return <div className="empty"><span className="empty-icon"><Icon size={21} strokeWidth={1.6}/></span><div><h3>{content[0]}</h3><p>{content[1]}</p></div>{action&&<button className="button flat small" onClick={action}>{content[2]} <ArrowRight size={15}/></button>}</div>;
}

function App(){
  const [page,setPage]=useState<Page>(()=>readLocation().page);
  const [library,setLibrary]=useState<Entry[]>([]);
  const [feed,setFeed]=useState<Feed>({trips:[],progress:{}});
  const [account,setAccount]=useState<AccountData>();
  const [offline,setOffline]=useState(!navigator.onLine);
  const [draftOwner,setDraftOwner]=useState(()=>stored<string|null>('draft-owner',null));
  const queueUID=account?.id??(offline?draftOwner:undefined);
  const [connections,setConnections]=useState<{uid:string;followers:Connection[];following:Connection[]}>();
  const [connectionKind,setConnectionKind]=useState<ConnectionKind>();
  const [connectionError,setConnectionError]=useState('');
  const [online,setOnline]=useState(true);
  const [active,setActive]=useState<Item>();
  const [editing,setEditing]=useState<{trip:Trip;local:boolean;item?:Item;queued?:UploadJob;files?:Map<string,File>}>();
  const [auth,setAuth]=useState(args.get('action')==='reset');
  const [query,setQuery]=useState('');
  const [remoteSearch,setRemoteSearch]=useState<Trip[]>([]);
  const [people,setPeople]=useState<{uid:string;name:string;following:boolean;blocked:boolean}[]>([]);
  const [filter,setFilter]=useState<'all'|Trip['status']>('all');
  const [prefs,setPrefs]=useState(()=>({...personalDefault,...stored('preferences',personalDefault)}));
  const [localProgress,setLocalProgress]=useState<Progress>(()=>stored('local-progress',noProgress));
  const [playing,setPlaying]=useState<Playing>();
  const [position,setPosition]=useState('');
  const [notice,setNotice]=useState('');
  const [problem,setProblem]=useState('');
  const [busy,setBusy]=useState('');
  const [confirmDelete,setConfirmDelete]=useState<Entry>();
  const [showNew,setShowNew]=useState(false);
  const [inboxOpen,setInboxOpen]=useState(false);
  const [inbox,setInbox]=useState<Notice[]>([]);
  const [inboxProblem,setInboxProblem]=useState('');
  const [comments,setComments]=useState<Comment[]>([]);
  const [showComments,setShowComments]=useState(false);
  const [showMedia,setShowMedia]=useState(false);
  const [routeDay,setRouteDay]=useState('');
  const [gpsDay,setGPSDay]=useState('');
  const [reply,setReply]=useState<Comment>();
  const [members,setMembers]=useState(false);
  const [invite,setInvite]=useState('');
  const [invitationVersion,refreshInvitations]=useState(0);
  const [inviteHours,setInviteHours]=useState(24);
  const [profileUID,setProfileUID]=useState<string>();
  const [historyOpen,setHistoryOpen]=useState(false);
  const [preview,setPreview]=useState<Trip>();
  const [conflict,setConflict]=useState<{base:Trip;mine:Trip;theirs:Trip;files:Map<string,File>;queued?:UploadJob;choices:Record<string,'mine'|'theirs'>}>();
  const [resolving,setResolving]=useState(false);
  const file=useRef<HTMLInputElement>(null);
  const [archiveImport,setArchiveImport]=useState<AbortController>();
  const navigation=useRef(0);
  const objectURLs=useRef(new Map<string,string>());
  const preferenceWrites=useRef(Promise.resolve());
  const currentUID=useRef(account?.id);
  currentUID.current=account?.id;
  const refreshLocal=useCallback(async()=>setLibrary((await listLocal()).sort((a,b)=>b.savedAt.localeCompare(a.savedAt))),[]);
  const refreshCloud=useCallback(async()=>{
    try{const response=await api<Feed>('/feed');setFeed(response);setOnline(response.configured!==false);}catch{setOnline(false);}
  },[]);
  useEffect(()=>{
    void refreshLocal().catch(()=>setProblem('Lokale opslag is niet beschikbaar.'));
    void refreshCloud();
    void api<AccountData>('/account').then(setAccount).catch(()=>{});
    const action=args.get('action'), userId=args.get('userId'), secret=args.get('secret');
    if(action&&userId&&secret)history.replaceState(history.state,'',location.pathname);
    if(action==='verify'&&userId&&secret) void api('/account/verify/confirm','POST',{userId,secret}).then(()=>{setNotice('E-mailadres bevestigd.');return api<AccountData>('/account');}).then(setAccount).catch(error=>setProblem(error.message));
  },[refreshCloud,refreshLocal]);
  useEffect(()=>{
    if(!account)return;
    setDraftOwner(account.id);persist('draft-owner',account.id);
  },[account?.id]);
  useEffect(()=>{
    const disconnected=()=>setOffline(true);
    const connected=()=>{
      setOffline(false);
      void api<AccountData>('/account').then(setAccount).catch(()=>{});
      void refreshCloud();
    };
    window.addEventListener('offline',disconnected);
    window.addEventListener('online',connected);
    return ()=>{window.removeEventListener('offline',disconnected);window.removeEventListener('online',connected);};
  },[refreshCloud]);
  useEffect(()=>{document.documentElement.dataset.theme=prefs.theme;persist('preferences',prefs);},[prefs]);
  useEffect(()=>{
    const uid=account?.id;
    if(!uid||page!=='home'||active||profileUID)return;
    let current=true;
    const refresh=async()=>{
      if(current)setConnectionError('');
      try{
        const [followers,following]=await Promise.all([
          api<Connection[]>('/profiles/'+uid+'/followers'),
          api<Connection[]>('/profiles/'+uid+'/following'),
        ]);
        if(current&&Array.isArray(followers)&&Array.isArray(following))setConnections({uid,followers,following});
      }catch{if(current)setConnectionError('De lijst kon niet worden geladen. Probeer het opnieuw.');}
    };
    void refresh();
    window.addEventListener('focus',refresh);
    return ()=>{current=false;window.removeEventListener('focus',refresh);};
  },[account?.id,page,active?.key,connectionKind,profileUID]);
  useEffect(()=>{
    if(!account)return;
    let active=true;
    void api<unknown>('/account/preferences').then(value=>{
      const parsed=playbackSettings.safeParse(value);
      if(active&&parsed.success)setPrefs(current=>({...current,playback:parsed.data}));
    }).catch(()=>{});
    return ()=>{active=false;};
  },[account?.id]);
  useEffect(()=>{
    if(page!=='search'||query.trim().length<2){setRemoteSearch([]);setPeople([]);return;}
    let current=true;
    const timeout=setTimeout(()=>{
      void api<{trips:Trip[];people:{uid:string;name:string;following:boolean;blocked:boolean}[]}>('/search?q='+encodeURIComponent(query)).then(result=>{if(current){setRemoteSearch(result.trips);setPeople(result.people);}}).catch(()=>{});
    },220);
    return ()=>{current=false;clearTimeout(timeout);};
  },[page,query]);
  useEffect(()=>{if(!notice)return;const timeout=setTimeout(()=>setNotice(''),5000);return ()=>clearTimeout(timeout);},[notice]);
  useEffect(()=>{
    if(!active||active.local||!showComments) return;
    let ignore=false;
    void api<Comment[]>('/trips/'+active.trip.id+'/comments').then(data=>{if(!ignore)setComments(data);}).catch(error=>setProblem(error.message));
    return ()=>{ignore=true;};
  },[active,showComments]);
  useEffect(()=>{
    if(!inboxOpen||!account)return;
    let active=true;
    setInboxProblem('');
    void api<Notice[]>('/notifications').then(items=>{if(active)setInbox(items);}).catch(error=>{if(active)setInboxProblem(error.message);});
    return ()=>{active=false;};
  },[inboxOpen,account]);

  const items:Item[]=[...feed.trips.map(trip=>({key:trip.id,trip})),...library.map(local=>({key:local.key,trip:local.trip,local}))];
  const cloudItems=items.filter(item=>!item.local);
  const myTrips=items.filter(item=>item.local||item.trip.members.some(member=>member.uid===account?.id));
  const newSlides=unseenStory(cloudItems.map(item=>item.trip),feed.progress);
  const freshDays=new Set(newSlides.filter(slide=>slide.dayId).map(slide=>slide.tripId+'/'+slide.dayId)).size;
  const filtered=myTrips.filter(item=>(filter==='all'||item.trip.status===filter));
  const resetDetail=useCallback(()=>{
    setActive(undefined);setShowComments(false);setShowMedia(false);setMembers(false);setRouteDay('');setGPSDay('');
    setInvite('');setProblem('');setHistoryOpen(false);setConnectionKind(undefined);setProfileUID(undefined);
  },[]);
  const navigate=useCallback((next:Page,replace=false)=>{
    navigation.current++;
    const path=pagePaths[next];
    if(location.pathname+location.search!==path){
      history[replace?'replaceState':'pushState'](null,'',path);
      window.scrollTo(0,0);
    }
    resetDetail();setPage(next);
  },[resetDetail]);
  function open(item:Item){
    navigation.current++;
    const path=item.local?'/bibliotheek/'+item.key:cloudTripPath(item.trip);
    if(location.pathname!==path){
      history.pushState({travel360From:readLocation().page},'',path);
      window.scrollTo(0,0);
    }
    resetDetail();setActive(item);
  }
  function openProfile(uid:string){
    navigation.current++;
    const path=profilePath(uid);
    if(location.pathname!==path){
      history.pushState({travel360From:readLocation().page},'',path);
      window.scrollTo(0,0);
    }
    resetDetail();setProfileUID(uid);
  }
  function backToPage(){
    if(history.state?.travel360From)history.back();
    else navigate(page,true);
  }
  function newTrip(local:boolean){
    setShowNew(false);
    if(!account){setAuth(true);return;}
    setEditing({trip:makeTrip(account.id,account.name),local});
  }
  async function save(trip:Trip,files:Map<string,File>,control:UploadControl,mode:'save'|'draft'|'queue'|'offline'='save'){
    if(!editing)return;
    if(mode==='draft')trip={...trip,published:false};
    if(editing.local){
      const adjusted={...trip,revision:editing.item?trip.revision+1:trip.revision,updatedAt:new Date().toISOString()};
      const key=editing.item?.key??crypto.randomUUID();
      const entry:Entry={key,trip:adjusted,origin:'draft',savedAt:new Date().toISOString()};
      const kept=new Set(trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media.map(media=>media.id))));
      await saveLocal(entry,new Map([...files].filter(([id])=>kept.has(id))));
      await refreshLocal();open({key,local:entry,trip:entry.trip});setEditing(undefined);setNotice('Reis lokaal opgeslagen.');
      return;
    }
    const uid=account?.id??(offline&&editing.queued?.uid===queueUID?queueUID:undefined);
    if(!uid)throw new Error('Log in om een reis te uploaden.');
    if(editing.queued||mode==='queue'||mode==='offline'||!navigator.onLine||files.size>0){
      await stageTrip(uid,trip,files,editing.queued?.existing??!!editing.item,editing.queued?.id,
        editing.queued?.base??editing.item?.trip,mode==='offline'?'paused':'waiting');
      setEditing(undefined);navigate('settings');
      setNotice(mode==='offline'?'Offline concept bewaard. Open het bij je klaargezette uploads.':'Reis en bestanden klaargezet op dit apparaat.');
      return;
    }
    const base='/trips/'+trip.id;
    let revision=trip.revision;
    if(!editing.item){
      const created=await api<Trip>('/trips','POST',{...trip,days:[],coverId:undefined,published:false});
      const item={key:created.id,trip:created};
      setEditing({...editing,item});revision=created.revision;
    }
    await control.checkpoint();
    let saved:Trip;
    try{saved=await api<Trip>(base,'PUT',{...trip,revision});}
    catch(error){
      if(error instanceof ApiError&&error.status===409){
        const theirs=await api<Trip>(base);
        setConflict({base:editing.item?.trip??editing.trip,mine:trip,theirs,files,choices:{}});
      }
      throw error;
    }
    await refreshCloud();open({key:saved.id,trip:saved});setEditing(undefined);setNotice('Reis opgeslagen.');
  }
  async function compareDraft(job:UploadJob,files:Map<string,File>){
    if(!account||job.uid!==account.id||!job.base)throw new Error('Log in en ga online om wijzigingen te vergelijken.');
    const theirs=await api<Trip>('/trips/'+job.trip.id);
    setConflict({base:job.base,mine:job.trip,theirs,files,queued:job,choices:{}});
  }
  async function resolveConflict(){
    if(!conflict||resolving)return;
    const {trip,conflicts}=mergeTrip(conflict.base,conflict.mine,conflict.theirs,conflict.choices);
    if(conflicts.length)return;
    if(!conflict.queued){
      setEditing({trip,local:false,item:{key:trip.id,trip:conflict.theirs},files:conflict.files});
      setConflict(undefined);
      return;
    }
    if(conflict.queued.uid!==currentUID.current)return;
    setResolving(true);
    try{
      await storeJob({...conflict.queued,trip,base:conflict.theirs,state:'waiting',error:undefined});
      setConflict(undefined);
      setNotice('Samengevoegde versie klaar voor synchronisatie.');
    }catch(error){setProblem((error as Error).message);}
    finally{setResolving(false);}
  }
  function launch(lookup:Item[],slides:Slide[],start=0,preview=false){
    if(!slides.length)return;
    setPlaying({slides,lookup:new Map(lookup.map(item=>[item.trip.id,item])),start,local:lookup.every(item=>!!item.local),preview});
  }
  function playTrip(item:Item,dayId?:string){
    const budget=window.innerWidth<500?220:430;
    const queue=story(item.trip,budget,dayId?new Set([dayId]):undefined);
    const progress=item.local?localProgress:feed.progress;
    let resume=0;
    for(const day of item.trip.days){
      const value=progress[progressKey(item.trip.id,day.id)];
      const target=queue.findIndex(slide=>slide.dayId===day.id&&slide.id===value?.last&&!value.completed.includes(slide.id));
      if(target>=0){resume=target;break;}
    }
    launch([item],queue,dayId?0:resume);
  }
  const source=useCallback(async(tripId:string,id:string)=>{
    const item=playing?.lookup.get(tripId);
    if(!item) return;
    if(!item.local) return assetURL(tripId,id);
    const key=item.key+':'+id;
    const url=objectURLs.current.get(key);
    if(url) return url;
    const blob=await getBlob(item.key,id);
    if(!blob) return;
    const created=URL.createObjectURL(blob);
    objectURLs.current.set(key,created);
    return created;
  },[playing]);
  const closeStory=useCallback(()=>{
    setPlaying(undefined);
    for(const url of objectURLs.current.values())URL.revokeObjectURL(url);
    objectURLs.current.clear();
  },[]);
  useEffect(()=>{
    const load=async()=>{
      const request=++navigation.current;
      const {page,detail,profile}=readLocation();
      resetDetail();setPage(page);
      if(profile){setProfileUID(profile);return;}
      if(!detail)return;
      try{
        if(detail.local){
          const entry=await getLocal(detail.id);
          if(!entry)throw new Error('Deze lokale reis staat niet op dit apparaat.');
          if(request===navigation.current)setActive({key:entry.key,trip:entry.trip,local:entry});
        }else{
          const trip=await api<Trip>(tripDetailsEndpoint(detail.id));
          if(request===navigation.current){
            const canonical=cloudTripPath(trip);
            if(location.pathname!==canonical)history.replaceState(history.state,'',canonical+location.search+location.hash);
            setActive({key:trip.id,trip});
          }
        }
      }catch(error){if(request===navigation.current)setProblem((error as Error).message);}
    };
    const onBack=()=>{
      closeStory();setEditing(undefined);setProfileUID(undefined);setPreview(undefined);
      void load();
    };
    void load();
    window.addEventListener('popstate',onBack);
    return ()=>{navigation.current++;window.removeEventListener('popstate',onBack);};
  },[closeStory,resetDetail]);
  const updateProgress=useCallback((slide:Slide,complete:boolean)=>{
    if(!playing||playing.preview||!slide.dayId)return;
    const item=playing.lookup.get(slide.tripId);
    const day=item?.trip.days.find(day=>day.id===slide.dayId);
    if(!item||!day)return;
    const key=progressKey(slide.tripId,day.id);
    function merge(current:Progress){
      const prior=current[key];
      const completed=new Set(prior?.completed??[]);
      if(complete) completed.add(slide.id);
      return {...current,[key]:{completed:[...completed],last:slide.id,revision:day!.revision}};
    }
    if(item.local){
      setLocalProgress(old=>{const next=merge(old);persist('local-progress',next);return next;});
    }else{
      setFeed(old=>({...old,progress:merge(old.progress)}));
      if(account)void api('/progress','POST',{tripId:slide.tripId,dayId:day.id,slideId:slide.id,complete}).catch(()=>{});
    }
  },[playing,account]);
  const mark=useCallback((slide:Slide)=>updateProgress(slide,true),[updateProgress]);
  const locate=useCallback((slide:Slide)=>{setPosition(slide.id);updateProgress(slide,false);},[updateProgress]);
  async function importFile(event:ChangeEvent<HTMLInputElement>){
    const selected=event.target.files?.[0];event.target.value='';
    if(!selected||archiveImport)return;
    const controller=new AbortController();
    setArchiveImport(controller);
    setBusy('Reisbestand controleren…');setProblem('');
    try{
      const {importArchive}=await import('./archive-io.ts');
      const item=await importArchive(selected,{signal:controller.signal,progress:percent=>setBusy(`Reisbestand openen… ${percent}%`)});
      await refreshLocal();navigate('local');open({key:item.key,local:item,trip:item.trip});setNotice('Reis lokaal geopend.');
    }catch(error){
      if(controller.signal.aborted)setNotice('Import geannuleerd.');
      else setProblem('Openen mislukt. '+(error instanceof Error?error.message:''));
    }finally{setArchiveImport(undefined);setBusy('');}
  }
  async function download(item:Item){
    if(!item.local){
      try{
        const latest=await api<Trip>('/trips/'+item.trip.id);
        if(latest.days.some(day=>day.activities.some(activity=>activity.media.some(media=>media.status!=='ready'))))
          throw new Error('Wacht tot alle mediabestanden klaar zijn met verwerken.');
        setNotice('Een gedownloade lokale kopie blijft beschikbaar, ook als je cloudtoegang later vervalt.');
        window.location.assign('/api/v1/trips/'+item.trip.id+'/export?revision='+latest.revision);
      }catch(error){setProblem((error as Error).message);}
      return;
    }
    setBusy('Reisarchief samenstellen…');setProblem('');
    try{
      const {exportLocal}=await import('./archive-io.ts');
      const data=await exportLocal(item.local);
      const url=URL.createObjectURL(data);
      const link=document.createElement('a');link.href=url;link.download=item.trip.title.replace(/[^\p{L}\p{N}\s-]/gu,'')+'.travel360';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),2000);
      setNotice('Reisarchief gedownload.');
    }catch(error){setProblem((error as Error).message);}
    finally{setBusy('');}
  }
  async function refreshComments(tripId:string){setComments(await api('/trips/'+tripId+'/comments'));}
  const searchResults=[...new Map([...items,...remoteSearch.map(trip=>({key:trip.id,trip}))].filter(item=>[item.trip.title,item.trip.location,item.trip.description].join(' ').toLowerCase().includes(query.trim().toLowerCase())).map(item=>[item.key,item])).values()];
  const links=[['home','Overzicht',House],['trips','Mijn reizen',BookOpen],['local','Bibliotheek',Archive]] as const;
  const openNew=()=>account?setShowNew(true):setAuth(true);
  function signedOut(){
    closeStory();const current=readLocation();if(current.detail||current.profile)navigate(current.page,true);setActive(undefined);setEditing(undefined);setAccount(undefined);setConnectionKind(undefined);
    setFeed({trips:[],progress:{}});setComments([]);setInbox([]);setInboxOpen(false);
    setDraftOwner(null);persist('draft-owner',null);setConflict(undefined);
    setNotice('Uitgelogd.');void refreshCloud();
  }
  function changePlayback(playback:PlaybackSettings){
    setPrefs(current=>({...current,playback}));
    const uid=account?.id;
    if(uid)preferenceWrites.current=preferenceWrites.current.then(async()=>{
      if(currentUID.current!==uid)return;
      try{await api('/account/preferences','PUT',playback);}
      catch{if(currentUID.current===uid)setProblem('Je afspeelvoorkeuren zijn lokaal opgeslagen. Synchroniseren is nog niet gelukt.');}
    });
  }
  useEffect(()=>{
    if(!account)return;
    const expired=()=>signedOut();
    window.addEventListener('travel360-session-expired',expired);
    return ()=>window.removeEventListener('travel360-session-expired',expired);
  },[account?.id,closeStory,refreshCloud]);
  useEffect(()=>{
    if(!playing||playing.local)return;
    let active=true;
    let running=false;
    const validate=async()=>{
      if(running||document.hidden)return;
      running=true;
      try{
        for(const item of playing.lookup.values()){
          if(item.local)continue;
          const current=await api<Trip>('/trips/'+item.trip.id+(playing.preview?'?preview=visitor':''));
          if(!active)return;
          const routes=new Map(current.days.map(day=>[day.id,day.routes]));
          if(playing.slides.some(slide=>slide.tripId===current.id&&slide.kind==='route'&&
            JSON.stringify(slide.routes)!==JSON.stringify(routes.get(slide.dayId??'')))){
            closeStory();setNotice('De route is bijgewerkt. Open het verhaal opnieuw.');
            return;
          }
        }
      }catch(error){
        if(active&&error instanceof ApiError&&[401,403,404].includes(error.status)){
          closeStory();if(readLocation().detail)navigate(readLocation().page,true);
          setProblem('Toegang tot deze reis is gewijzigd. Het overzicht wordt bijgewerkt.');
          void refreshCloud();
        }
      }finally{running=false;}
    };
    const interval=setInterval(()=>void validate(),15000);
    const focus=()=>void validate();
    window.addEventListener('focus',focus);
    document.addEventListener('visibilitychange',focus);
    return ()=>{
      active=false;clearInterval(interval);
      window.removeEventListener('focus',focus);
      document.removeEventListener('visibilitychange',focus);
    };
  },[playing,closeStory,navigate,refreshCloud]);
  useEffect(()=>{
    if(!account||!active||active.local)return;
    const events=new EventSource('/api/v1/events?trip='+active.trip.id);
    const refresh=()=>{
      if(editing)return;
      void api<Trip>('/trips/'+active.trip.id).then(trip=>{setActive(current=>current?.trip.id===trip.id?{...current,trip}:current);void refreshCloud();}).catch(()=>{});
    };
    const revoked=()=>{events.close();closeStory();navigate(readLocation().page,true);void refreshCloud();setProblem('Je toegang tot deze reis is gewijzigd.');};
    events.addEventListener('change',refresh);events.addEventListener('revoked',revoked);
    return ()=>events.close();
  },[account?.id,active?.key,editing,closeStory,navigate,refreshCloud]);
  return <div className="app">
    <input className="visually-hidden" type="file" accept=".travel360,.travel,application/zip" ref={file} onChange={event=>{void importFile(event);}} aria-label="Lokaal reisbestand"/>
    <a className="skip-link" href="#inhoud">Direct naar inhoud</a>
    <header className="masthead">
      <div className="topbar">
        <button className="brand" onClick={()=>navigate('home')} aria-label="Travel360, overzicht">Travel360</button>
        <nav className="main-nav" aria-label="Hoofdnavigatie">
          {links.map(([name,label,Icon])=><button key={name} onClick={()=>navigate(name)} aria-label={label} aria-current={page===name&&!active?'page':undefined}><Icon size={21} strokeWidth={1.65}/><span>{label}</span></button>)}
          <button className="mobile-nav-only" onClick={()=>navigate('search')} aria-label="Zoeken" aria-current={page==='search'?'page':undefined}><Search size={21} strokeWidth={1.65}/><span>Zoeken</span></button>
          <button className="mobile-nav-only" onClick={()=>navigate('settings')} aria-label="Instellingen" aria-current={page==='settings'?'page':undefined}><Settings size={21} strokeWidth={1.65}/><span>Instellingen</span></button>
        </nav>
        <div className="inline top-actions">
          <button className="icon-btn desktop-action" onClick={()=>navigate('search')} aria-label="Zoeken" title="Zoeken"><Search size={19}/></button>
          <button className="icon-btn desktop-action" onClick={()=>navigate('settings')} aria-label="Instellingen" title="Instellingen"><Settings size={18}/></button>
          {account&&<button className="icon-btn inbox-trigger" onClick={()=>setInboxOpen(true)} aria-label="Meldingen" title="Meldingen"><Bell size={18}/></button>}
          {account?<button className="avatar" onClick={()=>navigate('settings')} aria-label="Mijn account" title={account.name}>{account.name.slice(0,1).toUpperCase()}</button>:<button className="button flat login-action" onClick={()=>setAuth(true)}>Inloggen</button>}
          <button className="button primary new-trip-action" aria-label="Nieuwe reis" onClick={openNew}><Plus size={17} aria-hidden="true"/> <span>Nieuwe reis</span></button>
        </div>
      </div>
    </header>
    <main className="main" id="inhoud" tabIndex={-1}>
      <div className="content" key={profileUID??active?.key??page}>
        {problem&&<div className="banner error" role="alert">{problem}<button className="icon-btn" onClick={()=>setProblem('')} aria-label="Melding sluiten"><X size={15}/></button></div>}
        {busy&&<div className="banner"><span role="status">{busy}</span>{archiveImport&&
          <button className="button outline small" onClick={()=>archiveImport.abort()}>Import annuleren</button>}</div>}
        {profileUID?<><button className="button flat small back" onClick={backToPage}><ArrowLeft size={17}/> Terug</button>
          <ProfileView key={profileUID} uid={profileUID} viewer={account?.id} open={trip=>open({key:trip.id,trip})}/>
        </>:active?<section>
          <button className="button flat small back" onClick={backToPage}><ArrowLeft size={17}/> Terug</button>
          <div className={'detail-head'+(photosFor(active).length?' has-cover':'')}>
            <div className="detail-intro"><div className="detail-meta">{active.trip.location&&<span><MapPin size={15}/> {active.trip.location}</span>}<span>{active.local?active.local.origin==='archive'?'Lokaal archief':'Lokaal concept':nl.privacy[active.trip.privacy]}</span></div>
              <h1>{active.trip.title}</h1>{active.trip.description&&<p>{active.trip.description}</p>}
              <div className="host-line"><UserRound size={17}/><span>{active.trip.members.filter(member=>member.role!=='companion').map(member=>member.name).join(' · ')}</span></div>
            </div>
            {photosFor(active).length>0&&<TripCover item={active}/>}
          </div>
          <div className="inline detail-actions">
            <button className="button primary" onClick={()=>active&&playTrip(active)}><Play size={16}/> Verhaal afspelen</button>
            <button className="button outline" aria-expanded={showMedia} onClick={()=>setShowMedia(!showMedia)}>Mediaoverzicht</button>
            {(active.local?.origin==='draft'||(!active.local&&(['contribute','editOthers','publish','route'] as const).some(permission=>permitted(active.trip,account?.id,permission))))&&<button className="button outline" onClick={()=>setEditing({trip:active.trip,item:active,local:!!active.local})}>{active.trip.members.some(member=>member.uid===account?.id&&member.role==='companion')?'Bijdrage bijwerken':'Reis bewerken'}</button>}
            {!active.local&&<button className="button flat" onClick={()=>setShowComments(!showComments)} aria-expanded={showComments}>Reacties</button>}
            <details className="trip-actions"><summary className="button flat"><MoreHorizontal size={20}/> Meer</summary><div>
              {(active.local||permitted(active.trip,account?.id,'export'))&&<button onClick={()=>void download(active)}><ArrowDownToLine size={17}/> Downloaden</button>}
              {!active.local&&canManage(active.trip,account?.id)&&<>
                <button onClick={()=>void api<Trip>('/trips/'+active.trip.id+'?preview=visitor').then(setPreview).catch(error=>setProblem(error.message))}>Bezoekerspreview</button>
                <button onClick={()=>setHistoryOpen(!historyOpen)}>Geschiedenis en herstel</button>
              </>}
              {!active.local&&active.trip.ownerId===account?.id&&<button onClick={()=>{if(window.confirm('Verplaats deze reis naar de prullenbak?'))void api('/trips/'+active.trip.id,'DELETE').then(()=>{navigate(page,true);void refreshCloud();setNotice('Reis naar de prullenbak verplaatst.');}).catch(error=>setProblem(error.message));}}>Reis verwijderen</button>}
              {active.local?<button onClick={()=>setConfirmDelete(active.local)}>Verwijderen</button>:<>
                <button onClick={()=>void navigator.clipboard.writeText(location.origin+cloudTripPath(active.trip)).then(()=>setNotice('Reislink gekopieerd.')).catch(()=>setProblem('Kopiëren is niet beschikbaar.'))}><Share2 size={16}/> Deel reislink</button>
                {permitted(active.trip,account?.id,'invite')&&<button onClick={()=>setMembers(!members)} aria-expanded={members}><UserRound size={17}/> Reisgenoten</button>}
              </>}
            </div></details>
          </div>
          {showMedia&&<TripMedia key={active.key} trip={active.trip} thumbnail={asset=><MediaThumbnail item={active} asset={asset}/>} show={asset=>{
            const slides=story(active.trip,window.innerWidth<500?220:430);
            const start=slides.findIndex(slide=>slide.kind==='asset'&&slide.asset.id===asset.id);
            if(start>=0)launch([active],slides,start);
          }}/>}
          {historyOpen&&!active.local&&canManage(active.trip,account?.id)&&<History trip={active.trip} restored={trip=>{setActive({...active,trip});void refreshCloud();}}/>}
          {members&&permitted(active.trip,account?.id,'invite')&&<section className="surface members-panel"><h2>Reisgenoten</h2>{active.trip.members.map(member=><div className="person" key={member.uid}><UserRound size={17}/><span><strong>{member.name}</strong> · {{owner:'Eigenaar',host:'Host',companion:'Reisgenoot'}[member.role]}<br/><small>{member.role==='owner'?'Alle beheerrechten, inclusief eigendom en rollen':member.role==='host'?'Beheren, publiceren, uitnodigen, modereren en exporteren':memberRights.filter(([right])=>permitted(active.trip,member.uid,right)).map(([,label])=>label).join(' · ')||'Meekijken'}</small></span>
            {active.trip.ownerId===account?.id&&member.uid!==account.id&&<><label className="role-picker"><span className="visually-hidden">Rol van {member.name}</span><select value={member.role} onChange={event=>void api<Trip>('/trips/'+active.trip.id+'/members/'+member.uid,'PUT',{role:event.target.value}).then(trip=>{setActive({...active,trip});return refreshCloud();}).catch(error=>setProblem(error.message))}><option value="companion">Reisgenoot</option><option value="host">Host</option></select></label>
              {member.role==='companion'&&<details className="member-permissions"><summary>Bijdragerechten</summary>{memberRights.map(([key,label])=><label className="switch" key={key}><input type="checkbox" checked={permitted(active.trip,member.uid,key)} onChange={event=>void api<Trip>('/trips/'+active.trip.id+'/members/'+member.uid,'PUT',{role:'companion',permissions:{[key]:event.target.checked}}).then(trip=>{setActive({...active,trip});return refreshCloud();}).catch(error=>setProblem(error.message))}/>{label}</label>)}</details>}
              <button className="button flat small" onClick={()=>{if(window.confirm('Verwijder '+member.name+' uit deze reis?'))void api<Trip>('/trips/'+active.trip.id+'/members/'+member.uid,'DELETE').then(trip=>{setActive({...active,trip});return refreshCloud();}).catch(error=>setProblem(error.message));}}>Verwijderen</button>
              <button className="button flat small" onClick={()=>{if(window.confirm('Draag het eigendom van deze reis over aan '+member.name+'? Je wordt zelf host.'))void api<Trip>('/trips/'+active.trip.id+'/members/'+member.uid,'PUT',{role:'owner'}).then(trip=>{setActive({...active,trip});setNotice('Eigendom overgedragen.');return refreshCloud();}).catch(error=>setProblem(error.message));}}>Eigenaar maken</button></>}
          </div>)}
            <label>Uitnodiging geldig<select value={inviteHours} onChange={event=>setInviteHours(Number(event.target.value))}><option value={1}>1 uur</option><option value={24}>24 uur</option><option value={168}>7 dagen</option></select></label>
            <button className="button outline small" onClick={()=>void api<{code:string}>('/trips/'+active.trip.id+'/invitations','POST',{validHours:inviteHours}).then(value=>{setInvite(value.code);refreshInvitations(version=>version+1);setNotice('Uitnodigingslink gemaakt.');}).catch(error=>setProblem(error.message))}>Uitnodigingslink maken</button>
            <form className="inline" onSubmit={event=>{
              event.preventDefault();const form=event.currentTarget;const targetUid=new FormData(form).get('uid');
              void api('/trips/'+active.trip.id+'/invitations','POST',{targetUid,validHours:inviteHours}).then(()=>{form.reset();refreshInvitations(version=>version+1);setNotice('Account uitgenodigd.');}).catch(error=>setProblem(error.message));
            }}><label>Uitnodigen met gebruikers-ID<input name="uid" required maxLength={36}/></label><button className="button outline small">Uitnodigen</button></form>
            {invite&&<><label>Uitnodigingslink<input readOnly value={location.origin+'/?invite='+invite}/></label><button className="button flat small" onClick={()=>void navigator.clipboard.writeText(location.origin+'/?invite='+invite).then(()=>setNotice('Uitnodigingslink gekopieerd.')).catch(()=>setProblem('Kopiëren is niet beschikbaar.'))}>Link kopiëren</button><QRCode value={location.origin+'/?invite='+invite}/></>}
            <Invitations tripId={active.trip.id} refresh={String(invitationVersion)}/>
          </section>}
          {showComments&&<section className="surface"><h2>Reacties</h2>
            {!comments.length&&<p>Er zijn nog geen reacties.</p>}
            {comments.map(comment=><article className={'comment'+(comment.parentId?' reply':'')} key={comment.id}><strong>{comment.author}</strong><p>{comment.body}</p><div className="inline">{account&&<><button className="button flat small" onClick={()=>setReply(comment)}>Antwoorden</button><button className="button flat small" onClick={()=>void api('/trips/'+active.trip.id+'/comments/'+comment.id+'/like',comment.liked?'DELETE':'PUT').then(()=>refreshComments(active.trip.id)).catch(error=>setProblem(error.message))}>{comment.liked?'Vind ik niet meer leuk':'Vind ik leuk'} · {comment.likes}</button>{(comment.authorId===account.id||canManage(active.trip,account.id))&&<button className="button flat small" onClick={()=>{if(window.confirm('Deze reactie verwijderen?'))void api('/trips/'+active.trip.id+'/comments/'+comment.id,'DELETE').then(()=>refreshComments(active.trip.id)).catch(error=>setProblem(error.message));}}>Verwijderen</button>}</>}</div></article>)}
            {account?<form className="reply-form" onSubmit={event=>{event.preventDefault();const form=event.currentTarget;const body=new FormData(form).get('body');void api('/trips/'+active.trip.id+'/comments','POST',{body,parentId:reply?.id}).then(()=>{form.reset();setReply(undefined);return refreshComments(active.trip.id);}).catch(error=>setProblem(error.message));}}>
              <label>{reply?'Antwoord aan '+reply.author:'Schrijf een reactie'}<textarea rows={2} name="body" maxLength={2000} required/></label><button className="button primary small">Plaatsen</button>{reply&&<button className="button flat small" type="button" onClick={()=>setReply(undefined)}>Antwoord annuleren</button>}
            </form>:<button className="button outline small" onClick={()=>setAuth(true)}>Inloggen om te reageren</button>}
          </section>}
          <div className="section-line detail-title"><h2>Tijdlijn</h2><span className="muted">{active.trip.days.length} reisdagen</span></div>
          {!active.trip.days.length&&<p className="muted">Deze reis heeft nog geen dagen.</p>}
          <div className="timeline">{active.trip.days.map((day,index)=>{
            const photos=day.activities.flatMap(activity=>activity.media).filter(asset=>asset.type==='photo'&&asset.status==='ready').slice(0,3);
            return <article key={day.id}><div className="day-date"><strong>Dag {index+1}</strong><time dateTime={day.date}>{new Date(day.date+'T12:00:00').toLocaleDateString('nl-NL',{day:'numeric',month:'long',year:'numeric'})}</time></div>
              <div className="day-body"><h3>{day.title}</h3>{day.description&&<p>{day.description}</p>}
                {photos.length>0&&<div className={'day-photos photos-'+photos.length}>{photos.map(photo=><DayPhoto key={photo.id} item={active} photo={photo}/>)}</div>}
                {day.activities.map(activity=><div className="day-activity" key={activity.id}><h4>{activity.title}</h4>
                  <small>{[activity.time,activity.location?.name,'Door '+(active.trip.members.find(member=>member.uid===activity.authorId)?.name??'Voormalige reisgenoot')].filter(Boolean).join(' · ')}</small>
                  {activity.description&&<p>{activity.description}</p>}</div>)}
                <div className="inline"><button className="button flat small" onClick={()=>playTrip(active,day.id)}><Play size={14}/> Bekijk deze dag</button>
                  {day.routes.length>0&&<button className="button flat small" aria-expanded={routeDay===day.id} onClick={()=>setRouteDay(routeDay===day.id?'':day.id)}><MapPin size={15}/> Route</button>}
                  {!active.local&&canManage(active.trip,account?.id)&&<button className="button flat small" aria-expanded={gpsDay===day.id} onClick={()=>setGPSDay(gpsDay===day.id?'':day.id)}>GPS beheren</button>}
                </div>
                {routeDay===day.id&&day.routes.length>0&&<div className="timeline-map"><Suspense fallback={null}><TimelineMap routes={day.routes} online={!active.local} styleURL={active.local?undefined:feed.mapStyle}/></Suspense></div>}
                {gpsDay===day.id&&<GPSSettings key={active.trip.id+day.id} tripId={active.trip.id} dayId={day.id} saved={trip=>{setActive({...active,trip});setGPSDay('');setRouteDay(day.id);void refreshCloud();}}/>}
              </div></article>;
          })}</div>
        </section>:<>
          {page==='home'&&<>
            <section className="welcome page-intro"><div><h1>Reisoverzicht</h1>{account&&<>
              <p>Welkom, {account.name.split(' ')[0]}.</p>
              <div className="home-connections" aria-label="Volgrelaties">{(['following','followers'] as const).map(kind=>
                <button className="button outline small" key={kind} onClick={()=>setConnectionKind(kind)}>
                  <strong>{connections?.uid===account.id?connections[kind].length:'–'}</strong> {connectionLabels[kind]}
                </button>)}</div>
            </>}</div><button className="button flat local-action" onClick={()=>file.current?.click()}><FolderOpen size={18}/> Open reisbestand</button></section>
            <section className="story-feature" aria-labelledby="nieuw">
              <div className="feature-copy">
                <h2 id="nieuw">Nieuwe reisdagen</h2>
                <p>{freshDays>0?(freshDays===1?'Er staat één nieuwe dag klaar.':'Er staan '+freshDays+' nieuwe dagen klaar.'):'Er staan geen nieuwe reisdagen klaar.'}</p>
                {freshDays>0?<button className="button primary" onClick={()=>launch(cloudItems,newSlides)}><Play size={15}/> Bekijk alle nieuwe dagen</button>:<button className="button flat feature-link" onClick={()=>navigate('trips')}>Naar mijn reizen <ArrowRight size={16}/></button>}
              </div>
            </section>
            <div className="section-line overview-title"><h2>Mijn reizen</h2><button className="button flat small" onClick={()=>navigate('trips')}>Alle reizen <ArrowRight size={16}/></button></div>
            {myTrips.length?<div className="cards">{myTrips.slice(0,6).map(item=><TripCard key={item.key} item={item} open={()=>open(item)}/>)}</div>:<Empty type="trips" action={openNew}/>}
            {cloudItems.some(item=>!myTrips.includes(item))&&<><div className="section-line overview-title"><h2>Van de mensen die je volgt</h2></div><div className="cards">{cloudItems.filter(item=>!myTrips.includes(item)).map(item=><TripCard key={item.key} item={item} open={()=>open(item)}/>)}</div></>}
          </>}
          {page==='trips'&&<><section className="welcome"><div><h1>Mijn reizen</h1><p>Van eerste plannen tot afgeronde reisdagboeken.</p></div></section>
            <div className="filters">{Object.entries({all:'Alles',...nl.status}).map(([key,name])=><button key={key} className={filter===key?'selected':''} onClick={()=>setFilter(key as typeof filter)}>{name}</button>)}</div>
            {filtered.length?<div className="cards">{filtered.map(item=><TripCard key={item.key} item={item} open={()=>open(item)}/>)}</div>:<Empty type="trips" action={openNew}/>}
          </>}
          {page==='local'&&<><section className="welcome"><div><h1>Lokale bibliotheek</h1><p>{importHelp}</p></div><button className="button outline" onClick={()=>file.current?.click()}><FolderOpen size={17}/> Reisbestand openen</button></section>
            {library.length?<div className="cards">{items.filter(item=>item.local).map(item=><TripCard key={item.key} item={item} open={()=>open(item)}/>)}</div>:<Empty type="local" action={()=>file.current?.click()}/>}
          </>}
          {page==='search'&&<><section className="welcome"><div><h1>Zoeken</h1><p>Vind een reis, bestemming of reiziger.</p></div></section>
            <label className="search-field"><Search size={21}/><input aria-label="Zoekwoord" autoFocus placeholder="Zoek op reis, bestemming of naam…" value={query} onChange={event=>setQuery(event.target.value)}/></label>
            {!!query.trim()&&(searchResults.length?<div className="cards">{searchResults.map(item=><TripCard key={item.key} item={item} open={()=>open(item)}/>)}</div>:<Empty type="search"/>)}
            {!!people.length&&<div className="surface"><h2>Reizigers</h2>{people.map(person=><div className="person" key={person.uid}><UserRound size={19}/><button className="button flat" onClick={()=>openProfile(person.uid)}>{person.name}</button><small>{person.uid}</small>{account&&person.uid!==account.id&&<><button className="button outline small" onClick={()=>void api('/relationships/'+person.uid+'/follow',person.following?'DELETE':'PUT').then(()=>{setPeople(old=>old.map(item=>item.uid===person.uid?{...item,following:!item.following}:item));void refreshCloud();}).catch(error=>setProblem(error.message))}>{person.following?'Ontvolgen':'Volgen'}</button><button className="button flat small" onClick={()=>void api('/relationships/'+person.uid+'/block',person.blocked?'DELETE':'PUT').then(()=>{setPeople(old=>old.map(item=>item.uid===person.uid?{...item,blocked:!item.blocked}:item));void refreshCloud();}).catch(error=>setProblem(error.message))}>{person.blocked?'Deblokkeren':'Blokkeren'}</button></>}</div>)}</div>}
          </>}
          {page==='settings'&&<><section className="welcome"><div><h1>Instellingen</h1><p>Beheer je account en voorkeuren op dit apparaat.</p></div></section>
            <div className="surface preferences"><h2>Weergave</h2><label>Thema<select value={prefs.theme} onChange={event=>setPrefs({...prefs,theme:event.target.value as Preferences['theme']})}><option value="system">Systeem</option><option value="light">Licht</option><option value="dark">Donker</option></select></label>
              <label className="switch"><input type="checkbox" checked={prefs.prefetch} onChange={event=>setPrefs({...prefs,prefetch:event.target.checked})}/> Foto’s in het verhaal vooruit laden</label>
            </div>
            <section className="surface preferences"><h2>Uploaden</h2>
              <label>Toegestane verbinding<select value={prefs.uploadPolicy} onChange={event=>setPrefs({...prefs,uploadPolicy:event.target.value as UploadPolicy})}>
                <option value="wifi">Alleen wifi</option><option value="all">Wifi en mobiele data</option>
              </select></label>
              <p>Bij alleen wifi worden ook vaste netwerkverbindingen gebruikt. Als je browser het verbindingstype niet herkent, kun je een klaargezette upload zelf starten.</p>
            </section>
            <div className="surface preferences"><h2>Account</h2>
              {!online&&<p>De cloudverbinding is niet beschikbaar. Je lokale bibliotheek werkt op dit apparaat.</p>}
              {account?<><p>{account.email}</p>{account.admin&&<small>Beheerder</small>}
                <button className="button outline small" onClick={()=>openProfile(account.id)}>Mijn profiel bekijken</button>
                {!account.verified&&<button className="button outline small" onClick={()=>void api('/account/verify','POST',{}).then(()=>setNotice('Verificatiemail verstuurd.')).catch(error=>setProblem(error.message))}>Verificatiemail versturen</button>}
                <button className="button outline small" onClick={()=>void api('/account','DELETE').then(signedOut).catch(error=>setProblem(error.message))}>Uitloggen</button></>:<button className="button outline small" onClick={()=>setAuth(true)}>Inloggen of registreren</button>}
            </div>
            {account&&<><ProfileSettings updated={name=>setAccount({...account,name})} signedOut={signedOut}/><IncomingInvitations accepted={refreshCloud}/><Trash changed={refreshCloud}/></>}
            {account?.admin&&<AdminPanel/>}
            {account&&<Sessions signedOut={signedOut}/>}
          </>}
        </>}
      </div>
    </main>
    {queueUID&&<div className={page==='settings'&&!active&&!profileUID?'queue-container':'queue-hidden'}><UploadQueue uid={queueUID} policy={prefs.uploadPolicy} completed={refreshCloud} visible={page==='settings'&&!active&&!profileUID} edit={(job,files)=>setEditing({trip:job.trip,local:false,queued:job,files})} compare={compareDraft}/></div>}
    {notice&&<div className="toast" role="status"><Check size={18}/>{notice}<button className="icon-btn inverse" onClick={()=>setNotice('')} aria-label="Melding sluiten"><X size={16}/></button></div>}
    {showNew&&account&&<Modal close={()=>setShowNew(false)}><div className="account-form"><div className="dialog-heading"><h2>Nieuwe reis</h2><button className="icon-btn" onClick={()=>setShowNew(false)} aria-label="Sluiten"><X/></button></div><button className="button primary" onClick={()=>newTrip(false)}>Gedeelde reis maken</button><button className="button outline" onClick={()=>newTrip(true)}>Lokaal concept maken</button></div></Modal>}
    {editing&&<Modal close={()=>setEditing(undefined)} wide><Editor key={editing.trip.id+'-'+editing.trip.revision} initial={editing.trip} initialFiles={editing.files} loadMedia={editing.item?.local?(id=>getBlob(editing.item!.key,id)):undefined} local={editing.local} contributor={editing.trip.members.find(member=>member.uid===account?.id&&member.role==='companion')?.uid} close={()=>setEditing(undefined)} save={save}/></Modal>}
    {connectionKind&&account&&page==='home'&&!active&&<Modal label={connectionLabels[connectionKind]} close={()=>setConnectionKind(undefined)}>
      <div className="account-form">
        <header className="dialog-heading"><h2>{connectionLabels[connectionKind]}</h2><button className="icon-btn" onClick={()=>setConnectionKind(undefined)} aria-label="Lijst sluiten"><X/></button></header>
        {connectionError&&<p className="error" role="alert">{connectionError}</p>}
        {connections?.uid!==account.id?!connectionError&&<p role="status">Laden…</p>:
          connections[connectionKind].length?<ul className="connection-list">
            {[...connections[connectionKind]].sort((a,b)=>a.name.localeCompare(b.name,'nl')).map(person=>
              <li key={person.uid}><UserRound size={17} aria-hidden="true"/>{person.available===false?<span>{person.name}</span>:
                <button className="button flat" onClick={()=>openProfile(person.uid)}>{person.name}</button>}</li>)}
          </ul>:<p>{connectionKind==='followers'?'Je hebt nog geen volgers.':'Je volgt nog niemand.'}</p>}
      </div>
    </Modal>}
    {preview&&<Modal close={()=>setPreview(undefined)} wide><div className="account-form"><header className="dialog-heading"><h2>Bezoekerspreview</h2><button className="icon-btn" onClick={()=>setPreview(undefined)} aria-label="Preview sluiten"><X/></button></header>
      <p>{!preview.published?'Deze reis is nog een concept. Bezoekers zien hem pas na publicatie.':preview.privacy==='public'?'Zo ziet de openbare reis eruit.':'Zo ziet de reis eruit voor iemand met toegang.'}</p>
      {preview.published&&<><h3>{preview.title}</h3>{photosFor({key:preview.id,trip:preview}).length>0&&<TripCover item={{key:preview.id,trip:preview}}/>}
        {preview.description&&<p>{preview.description}</p>}
        <button className="button primary" onClick={()=>{const item={key:preview.id,trip:preview};setPreview(undefined);launch([item],story(preview,window.innerWidth<500?220:430),0,true);}}><Play size={16}/> Preview afspelen</button>
        {preview.days.map(day=><article className="surface" key={day.id}><h3>{day.title}</h3><p>{day.date}</p>{day.description&&<p>{day.description}</p>}
          {day.activities.map(activity=><div className="day-activity" key={activity.id}><strong>{activity.title}</strong>{activity.description&&<p>{activity.description}</p>}
            {activity.media.filter(media=>media.type.startsWith('photo')).map(photo=><DayPhoto key={photo.id} item={{key:preview.id,trip:preview}} photo={photo}/>)}
            {activity.media.some(media=>media.type.startsWith('video'))&&<p>{activity.media.filter(media=>media.type.startsWith('video')).length} video-item(s) in de verhaalspeler</p>}
          </div>)}</article>)}
        {!preview.days.length&&<p>Er zijn nog geen gepubliceerde dagen zichtbaar.</p>}</>}
    </div></Modal>}
    {conflict&&<Modal label="Wijzigingen vergelijken" close={()=>{if(!resolving)setConflict(undefined);}} wide><div className="account-form"><h2>Wijzigingen vergelijken</h2><p>Kies bij overlappende wijzigingen welke inhoud je wilt behouden. Wijzigingen die elkaar niet overlappen worden samengevoegd.</p>
      {[...new Map([...mergeTrip(conflict.base,conflict.mine,conflict.theirs).conflicts,...mergeTrip(conflict.base,conflict.mine,conflict.theirs,conflict.choices).conflicts].map(item=>[item.path,item])).values()].map(item=><fieldset className="conflict-choice" key={item.path} disabled={resolving}><legend>{conflictLabel(item.path,conflict.base,conflict.mine,conflict.theirs)}</legend>
        <label><input type="radio" name={item.path} checked={conflict.choices[item.path]==='mine'} onChange={()=>setConflict({...conflict,choices:{...conflict.choices,[item.path]:'mine'}})}/> Mijn versie <span>{conflictValue(item.mine).slice(0,1600)}</span></label>
        <label><input type="radio" name={item.path} checked={conflict.choices[item.path]==='theirs'} onChange={()=>setConflict({...conflict,choices:{...conflict.choices,[item.path]:'theirs'}})}/> Online versie <span>{conflictValue(item.theirs).slice(0,1600)}</span></label>
      </fieldset>)}
      <button className="button primary" disabled={resolving||mergeTrip(conflict.base,conflict.mine,conflict.theirs,conflict.choices).conflicts.length>0}
        onClick={()=>void resolveConflict()}>{conflict.queued?'Samenvoegen en synchroniseren':'Samengevoegde versie bewerken'}</button>
    </div></Modal>}
    {inboxOpen&&account&&<Modal close={()=>setInboxOpen(false)}><div className="account-form inbox">
      <header className="dialog-heading"><h2>Meldingen</h2><button className="icon-btn" onClick={()=>setInboxOpen(false)} aria-label="Meldingen sluiten"><X/></button></header>
      {inboxProblem?<p className="error" role="alert">{inboxProblem}</p>:inbox.length===0?<p>Je hebt nog geen meldingen.</p>:
        <ul>{inbox.map(item=><li key={item.id}><button className={item.unread?'unread':''} onClick={()=>void (async()=>{
          try{if(item.unread){await api('/notifications/'+item.id,'PATCH',{});setInbox(current=>current.map(notice=>notice.id===item.id?{...notice,unread:false}:notice));}
            if(item.tripId){const trip=await api<Trip>('/trips/'+item.tripId);open({key:trip.id,trip});setInboxOpen(false);}
          }catch(error){setInboxProblem((error as Error).message);}
        })()}><span>{item.message}</span><time dateTime={item.time}>{new Date(item.time).toLocaleDateString('nl-NL',{day:'numeric',month:'short'})}</time></button></li>)}</ul>}
    </div></Modal>}
    {auth&&<Modal close={()=>setAuth(false)}><Account close={()=>setAuth(false)} reset={args.get('action')==='reset'&&args.get('userId')&&args.get('secret')?{userId:args.get('userId')!,secret:args.get('secret')!}:undefined} loggedIn={user=>{setAccount(user);setAuth(false);void refreshCloud();if(args.get('invite'))void api('/invitations/'+encodeURIComponent(args.get('invite')!)+'/accept','POST',{}).then(()=>{setNotice('Uitnodiging geaccepteerd.');history.replaceState(history.state,'',location.pathname);return refreshCloud();}).catch(error=>setProblem(error.message));}}/></Modal>}
    {args.get('invite')&&!account&&!auth&&<div className="toast"><span>Je hebt een reisuitnodiging.</span><button className="button light small" onClick={()=>setAuth(true)}>Inloggen</button></div>}
    {args.get('invite')&&account&&!auth&&location.search.includes('invite=')&&<div className="toast"><span>Je hebt een reisuitnodiging.</span><button className="button light small" onClick={()=>void api('/invitations/'+encodeURIComponent(args.get('invite')!)+'/accept','POST',{}).then(()=>{history.replaceState(history.state,'',location.pathname);setNotice('Uitnodiging geaccepteerd.');return refreshCloud();}).catch(error=>setProblem(error.message))}>Accepteren</button></div>}
    {confirmDelete&&<Modal close={()=>setConfirmDelete(undefined)}><div className="account-form"><h2>Lokale reis verwijderen?</h2><p>De lokale kopie van ‘{confirmDelete.trip.title}’ wordt van dit apparaat verwijderd.</p><div className="dialog-actions"><button className="button outline" onClick={()=>setConfirmDelete(undefined)}>Annuleren</button><button className="button primary" onClick={()=>void removeLocal(confirmDelete.key).then(()=>{setConfirmDelete(undefined);navigate(page,true);return refreshLocal();}).catch(error=>setProblem(error.message))}>Verwijderen</button></div></div></Modal>}
    {playing&&<Suspense fallback={<div className="story"><button className="icon-btn inverse" onClick={closeStory} aria-label="Verhaal sluiten"><X/></button></div>}><div data-position={position}><StoryMount slides={playing.slides} source={source} mapStyle={playing.local?undefined:feed.mapStyle} online={!playing.local} settings={prefs.playback} change={changePlayback} close={closeStory} complete={mark} position={locate} start={playing.start} prefetch={prefs.prefetch}/></div></Suspense>}
  </div>;
}
createRoot(document.getElementById('root')!).render(<App/>);
if(import.meta.env.PROD&&'serviceWorker' in navigator){
  const shell=()=>[...document.querySelectorAll<HTMLScriptElement|HTMLLinkElement>('script[src],link[rel="stylesheet"]')].map(node=>new URL(node instanceof HTMLScriptElement?node.src:node.href).pathname);
  void navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then(registration=>registration.active?.postMessage({type:'cache-shell',assets:shell()})).catch(()=>{});
}

