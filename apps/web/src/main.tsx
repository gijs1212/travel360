import {TvPairing} from './TvPairing.tsx';
import {TvReceiver} from './TvReceiver.tsx';
import {androidAppURL} from './app-download.ts';
import {pollNotifications} from './notification-poll.ts';
import {Avatar} from './Avatar.tsx';
import {PrivacyPage,DeleteAccountPage} from './PrivacyPage.tsx';
import {dateTimeInZone,daysUntilStart,publication,newDayDate,dateInTrip,localTripDate} from '../../../packages/publication.ts';
import {ActionMenu} from './ActionMenu.tsx';
import {Select} from './Select.tsx';
import {lazy,Suspense,useCallback,useEffect,useMemo,useRef,useState,type ChangeEvent,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {Archive,ArrowDownToLine,Bookmark,CalendarDays,Code2,Eye,History as HistoryIcon,LogOut,MessageCircle,Printer,Trash2,Users,ArrowLeft,ArrowRight,Bell,BookOpen,Check,Compass,FolderOpen,House,MapPin,Monitor,MoreHorizontal,Pencil,Play,Plus,Search,Settings,Share2,Upload,UserRound,Wifi,WifiOff,X} from 'lucide-react';
import {dayGPSMode,canManage,forViewer,permitted,photoPlaces,tripAssets,type Asset,type Day,type Trip} from '../../../packages/domain.ts';
import {upsertDay} from '../../../packages/editor.ts';
import {mergeTrip} from '../../../packages/merge.ts';
import {conflictLabel,conflictValue} from './conflict-copy.ts';
import {defaults,estimatedDuration,progressKey,story,togetherTextBudget,unseenStory,type Progress,type Settings as PlaybackSettings,type Slide,type WatchState} from '../../../packages/story.ts';
import {api,ApiError,assetURL,type Account as AccountData,type Feed} from './api.ts';
import {Comments} from './Comments.tsx';
import {Account} from './Account.tsx';
import {Sessions} from './Sessions.tsx';
import {Invitations,InviteTraveler} from './Invitations.tsx';
import {GPSRecorder,type NativeTracking} from './GPSRecorder.tsx';
import {UploadQueue} from './UploadQueue.tsx';
import {ProfileSettings} from './ProfileSettings.tsx';
import {ProfileView} from './ProfileView.tsx';
import {History} from './History.tsx';
import {Trash} from './Trash.tsx';
import {QRCode} from './QRCode.tsx';
import {IncomingInvitations} from './IncomingInvitations.tsx';
import {AdminPanel} from './AdminPanel.tsx';
import {uploadAllowed,type UploadPolicy} from './network.ts';
import {queued,setBackgroundUpload,stageDay,stageTrip,stageSyncedTrip,storeJob,type UploadJob} from './outbox.ts';
import {defaultNotifications,notificationSettings,playbackSettings} from '../../../packages/preferences.ts';
import {NotificationPreferences} from './NotificationPreferences.tsx';
import {GPSSettings} from './GPSSettings.tsx';
import {ExportPreparation} from './ExportPreparation.tsx';
import {WatchTogether} from './WatchTogether.tsx';
import {writeGPX} from './route-files.ts';
import {manualWaypoints,prepareRoute} from '../../../packages/route.ts';
import type {UploadControl} from './uploads.ts';
import {Editor,makeDay,makeTrip} from './Editor.tsx';
import {TripMedia} from './TripMedia.tsx';
import {getBlob,getLocal,listLocal,removeLocal,saveLocal,type Entry} from './library.ts';
import {syncOwnTrips} from './trip-sync.ts';
import {cloudTripPath,pagePaths,profilePath,readLocation,tripDetailsEndpoint,type Page} from './navigation.ts';
import {nl} from './nl.ts';
import './style.css';

type Item={key:string;trip:Trip;local?:Entry;cached?:Entry};
type Playing={slides:Slide[];lookup:Map<string,Item>;start:number;local:boolean;preview?:boolean;tv?:boolean;watch?:{id:string;leader:boolean;paused:boolean}};
type Preferences={theme:'system'|'light'|'dark';prefetch:boolean;playback:PlaybackSettings;uploadPolicy:UploadPolicy;backgroundUploads:boolean;gpsAccuracy?:'high'|'balanced'};
type Notice={id:string;message:string;time:string;tripId?:string;unread:boolean};
type SavedMoment={tripId:string;assetId:string};
type Saved={favorites:Trip[];recent:Trip[];savedTrips?:Trip[];moments?:SavedMoment[]};
const connectionLabels={following:'Volgend',followers:'Volgers'} as const;
type ConnectionKind=keyof typeof connectionLabels;
type Connection={uid:string;name:string;available?:boolean};
const personalDefault:Preferences={theme:'light',prefetch:true,playback:defaults,uploadPolicy:'wifi',backgroundUploads:false};
const noProgress:Progress={};
const args=new URLSearchParams(location.search);
const importHelp='Een lokaal reisbestand blijft op dit apparaat.';
const appleMobile=/iPhone|iPad|iPod/u.test(navigator.userAgent)||
  (navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const homeScreen=()=>matchMedia('(display-mode: standalone)').matches||
  (navigator as Navigator&{standalone?:boolean}).standalone===true;
function nativeAction(type:string,trip?:string){
  const bridge=(window as Window&{ReactNativeWebView?:{postMessage:(message:string)=>void}}).ReactNativeWebView;
  if(!bridge)return false;bridge.postMessage(JSON.stringify({type,trip}));return true;
}
function nativeAvailable(){return !!(window as Window&{ReactNativeWebView?:unknown}).ReactNativeWebView;}
function saveDownload(blob:Blob,name:string){
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');
  link.href=url;link.download=name;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),60_000);
}
function downloadName(value:string){return value.replace(/[^\p{L}\p{N}\s-]/gu,'').trim()||'Travel360';}
const LiveTripMap=lazy(()=>import('./LiveTripMap.tsx').then(module=>({default:module.LiveTripMap})));
const StoryMount=lazy(()=>import('./Story.tsx').then(module=>({default:module.Story})));
const TimelineMap=lazy(()=>import('./RouteView.tsx').then(module=>({default:module.RouteView})));
const PhotoPlaces=lazy(()=>import('./PhotoPlaces.tsx').then(module=>({default:module.PhotoPlaces})));
function stored<T>(key:string,fallback:T):T{
  try{return JSON.parse(localStorage.getItem('travel360:'+key)??'null')??fallback;}catch{return fallback;}
}
function persist<T>(key:string,data:T){try{localStorage.setItem('travel360:'+key,JSON.stringify(data));}catch{/* Browser storage may be disabled. */}}
function usePhoto(item:Item,cover?:Asset){
  const [url,setURL]=useState<string>();
  const [checked,setChecked]=useState(false);
  const cache=item.local??item.cached;
  useEffect(()=>{
    setURL(undefined);setChecked(false);
    if(!cover||!cache)return;
    let active=true;
    let created:string|undefined;
    void getBlob(cache.key,cover.id).then(blob=>{if(blob&&active){created=URL.createObjectURL(blob);setURL(created);}}).catch(()=>{}).finally(()=>{if(active)setChecked(true);});
    return ()=>{active=false;if(created)URL.revokeObjectURL(created);};
  },[cover?.id,cache?.key,cache?.cachedAssets?.includes(cover?.id??''),cache?.savedAt]);
  return cover&&(cache?url??(checked&&(!item.local||item.local.origin==='sync'&&navigator.onLine)?assetURL(item.trip.id,cover.id):undefined):assetURL(item.trip.id,cover.id));
}
function photosFor(item:Item){
  return tripAssets(item.trip).filter(asset=>asset.type==='photo'&&asset.status==='ready');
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
  const cover=photos.find(asset=>asset.id===(item.trip.coverAsset?.id??item.trip.coverId))??photos[0];
  const image=usePhoto(item,cover);
  return <div className="card-cover">{image?<img loading="lazy" src={image} alt={cover.caption} style={{objectPosition:cover.coverPosition}}/>:<Compass size={32} strokeWidth={1.2}/>}</div>;
}
function DayPhoto({item,photo}:{item:Item;photo:Asset}){
  const image=usePhoto(item,photo);
  return image?<img src={image} loading="lazy" alt={photo.caption}/>:<span className="photo-placeholder"/>;
}
function tripPeriod(trip:Trip){
  const format=(date:string)=>new Intl.DateTimeFormat('nl-NL',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'}).format(new Date(date));
  return [trip.startDate,trip.endDate].filter((date):date is string=>!!date).map(format).join(' – ');
}
function MemberAvatars({item}:{item:Item}){
  return <span className="member-avatars" aria-label={item.trip.members.map(member=>member.name).join(', ')}>
    {item.trip.members.slice(0,3).map(member=><Avatar key={member.uid} uid={member.uid} name={member.name} avatarId={item.local?undefined:member.avatarId} className="member-avatar"/>)}
    {item.trip.members.length>3&&<span className="member-avatar">+{item.trip.members.length-3}</span>}
  </span>;
}
function TripCard({item,open,unseen=0}:{item:Item;open:()=>void;unseen?:number}){
  const {trip}=item;
  return <button className="trip-card" onClick={open}>
    <div className="card-image"><TripCover item={item}/>{unseen>0&&<span className="unseen-badge"><span/> {unseen} {unseen===1?'nieuwe dag':'nieuwe dagen'}</span>}</div>
    <div className="card-body"><div className="card-status"><span>{!trip.published?'Concept':nl.status[trip.status]}</span><span>{trip.days.length} {trip.days.length===1?'dag':'dagen'}</span></div>
      <h3>{trip.title}</h3>
      {trip.location&&<p className="card-location"><MapPin size={14}/>{trip.location}</p>}
      {tripPeriod(trip)&&<p className="card-period"><CalendarDays size={14}/>{tripPeriod(trip)}</p>}
      <div className="card-bottom"><MemberAvatars item={item}/><ArrowRight size={17} aria-hidden="true"/></div>
    </div>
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
  const [pageRefresh,setPageRefresh]=useState(0);
  const [library,setLibrary]=useState<Entry[]>([]);
  const [ownedTrips,setOwnedTrips]=useState<Trip[]>([]);
  const [syncStatus,setSyncStatus]=useState('');
  const [feed,setFeed]=useState<Feed>({trips:[],progress:{}});
  const [account,setAccount]=useState<AccountData>();
  const [offline,setOffline]=useState(!navigator.onLine);
  const [offlineReady,setOfflineReady]=useState(()=>!!navigator.serviceWorker?.controller);
  const [draftOwner,setDraftOwner]=useState(()=>stored<string|null>('draft-owner',null));
  const [draftName,setDraftName]=useState(()=>stored('draft-name','Reiziger'));
  const [connections,setConnections]=useState<{uid:string;followers:Connection[];following:Connection[]}>();
  const [connectionKind,setConnectionKind]=useState<ConnectionKind>();
  const [connectionError,setConnectionError]=useState('');
  const [online,setOnline]=useState(true);
  const [cloudIssue,setCloudIssue]=useState<string>();
  const offlinePreparing=offline||!online;
  const queueUID=account?.id??(offlinePreparing?draftOwner??undefined:undefined);
  const [active,setActive]=useState<Item>();
  const [nativeTracking,setNativeTracking]=useState<NativeTracking>();
  useEffect(()=>{
    const update=(event:Event)=>setNativeTracking((event as CustomEvent<NativeTracking>).detail);
    window.addEventListener('travel360-tracking',update);
    return ()=>window.removeEventListener('travel360-tracking',update);
  },[]);
  const locationsByDay=useMemo(()=>new Map(active?.trip.days.filter(day=>dayGPSMode(active.trip,day)==='photos').map(day=>[day.id,photoPlaces(day)])??[]),[active?.trip.days,active?.trip.gpsMode]);
  const [editing,setEditing]=useState<{trip:Trip;local:boolean;item?:Item;queued?:UploadJob;files?:Map<string,File>;dayOnly?:boolean;dayEdit?:boolean}>();
  const [auth,setAuth]=useState(args.get('action')==='reset');
  const [query,setQuery]=useState('');
  const [searchDate,setSearchDate]=useState('');
  const [searchTag,setSearchTag]=useState('');
  const [remoteSearch,setRemoteSearch]=useState<Trip[]>([]);
  const [saved,setSaved]=useState<Saved>({favorites:[],recent:[]});
  const [savingFavorite,setSavingFavorite]=useState(false);
  const [people,setPeople]=useState<{uid:string;name:string;following:boolean;blocked:boolean}[]>([]);
  const [publicationTime,setPublicationTime]=useState('');
  useEffect(()=>setPublicationTime(''),[active?.trip.id]);
  useEffect(()=>{if(account?.id)nativeAction('account');},[account?.id]);
  useEffect(()=>{if(active&&!active.local&&active.trip.gpsMode==='android')nativeAction('gps-ready',active.trip.id);},[active?.trip.id,active?.local,active?.trip.gpsMode]);
  const [filter,setFilter]=useState<'all'|Trip['status']>('all');
  const [prefs,setPrefs]=useState(()=>({...personalDefault,...stored('preferences',personalDefault)}));
  const [localProgress,setLocalProgress]=useState<Progress>(()=>stored('local-progress',noProgress));
  const [playing,setPlaying]=useState<Playing>();
  const [position,setPosition]=useState('');
  const [notice,setNotice]=useState('');
  const [problem,setProblem]=useState('');
  const [busy,setBusy]=useState('');
  const [confirmDelete,setConfirmDelete]=useState<Entry>();
  const [confirmCloudDelete,setConfirmCloudDelete]=useState<Trip>();
  const [pendingJobs,setPendingJobs]=useState<UploadJob[]>([]);
  const [inboxOpen,setInboxOpen]=useState(false);
  const [inbox,setInbox]=useState<Notice[]>([]);
  const [inboxProblem,setInboxProblem]=useState('');
  const [noticeConfig,setNoticeConfig]=useState(defaultNotifications);
  const [thread,setThread]=useState<{target?:string;title:string}>();
  const [showMedia,setShowMedia]=useState(false);
  const [showWatch,setShowWatch]=useState(false);
  const [showTV,setShowTV]=useState(false);
  const [tvReceiver,setTVReceiver]=useState(false);
  const [routeDay,setRouteDay]=useState('');
  const [gpsDay,setGPSDay]=useState('');
  const [members,setMembers]=useState(false);
  const [invite,setInvite]=useState('');
  const [invitationVersion,refreshInvitations]=useState(0);
  const [inviteHours,setInviteHours]=useState(24);
  const [profileUID,setProfileUID]=useState<string>();
  const [profileEditing,setProfileEditing]=useState(false);
  const [historyOpen,setHistoryOpen]=useState(false);
  const [preview,setPreview]=useState<Trip>();
  const [conflict,setConflict]=useState<{base:Trip;mine:Trip;theirs:Trip;files:Map<string,File>;queued?:UploadJob;choices:Record<string,'mine'|'theirs'>}>();
  const [resolving,setResolving]=useState(false);
  const file=useRef<HTMLInputElement>(null);
  const [archiveImport,setArchiveImport]=useState<AbortController>();
  const [cloudExport,setCloudExport]=useState<Trip>();
  const [cloudExportDay,setCloudExportDay]=useState<string>();
  const [localExport,setLocalExport]=useState<{trip:Trip;key:string;dayId?:string}>();
  const navigation=useRef(0);
  const objectURLs=useRef(new Map<string,string>());
  const preferenceWrites=useRef(Promise.resolve());
  const currentUID=useRef(account?.id);
  currentUID.current=account?.id;
  const sessionVersion=useRef(0);
  const connecting=useRef<Promise<void>|undefined>(undefined);
  const feedRequest=useRef(0);
  const [feedLoading,setFeedLoading]=useState(navigator.onLine);
  const refreshLocal=useCallback(async()=>setLibrary((await listLocal()).sort((a,b)=>b.savedAt.localeCompare(a.savedAt))),[]);
  const syncWake=useRef<()=>void>(()=>{});
  useEffect(()=>{
    const uid=account?.id;
    if(!uid){setOwnedTrips([]);return;}
    if(offline)return;
    const controller=new AbortController();
    let running=false;
    let rerun=false;
    const refresh=async()=>{
      if(controller.signal.aborted||!navigator.onLine)return;
      if(running){rerun=true;return;}
      running=true;setSyncStatus('Reizen offline bijwerken�');
      try{
        const download=()=>syncOwnTrips(uid,controller.signal,()=>void refreshLocal());
        const trips=navigator.locks?await navigator.locks.request('travel360-trip-sync-'+uid,{ifAvailable:true},lock=>lock?download():undefined):await download();
        if(!controller.signal.aborted){if(trips){setOwnedTrips(trips);setFeed(current=>({...current,trips:[...current.trips.filter(trip=>trip.ownerId!==uid),...trips]}));}setSyncStatus('');}
      }catch(error){if(!controller.signal.aborted)setSyncStatus('Offline kopie�n bijwerken lukt nog niet. '+(error instanceof Error?error.message:''));}
      finally{running=false;if(rerun&&!controller.signal.aborted){rerun=false;void refresh();}}
    };
    syncWake.current=()=>void refresh();
    void navigator.storage?.persist?.().catch(()=>{});
    void refresh();
    const timer=setInterval(()=>{if(!document.hidden)void refresh();},30000);
    const foreground=()=>{if(!document.hidden)void refresh();};
    document.addEventListener('visibilitychange',foreground);
    window.addEventListener('online',foreground);
    return ()=>{controller.abort();clearInterval(timer);document.removeEventListener('visibilitychange',foreground);window.removeEventListener('online',foreground);syncWake.current=()=>{};};
  },[account?.id,offline,refreshLocal]);
  const refreshCloud=useCallback(async()=>{
    const request=++feedRequest.current;
    try{
      const response=await api<Feed>('/feed');
      if(request!==feedRequest.current)return;
      if(!Array.isArray(response?.trips)||!response.progress)throw new Error('De API gaf een onverwacht antwoord. Probeer de verbinding opnieuw.');
      setFeed(response);setOnline(response.configured!==false);syncWake.current();
      setCloudIssue(response.configured===false?'De API heeft nog geen Appwrite-configuratie.':'');
    }catch(error){
      if(request!==feedRequest.current)return;
      setOnline(false);
      setCloudIssue(error instanceof Error?error.message:'');
    }finally{if(request===feedRequest.current)setFeedLoading(false);}
  },[]);
  const reconnect=useCallback((force=false)=>{
    if(!navigator.onLine)return Promise.resolve();
    const version=sessionVersion.current;
    const request=()=>Promise.allSettled([
      refreshCloud(),api<AccountData>('/account').then(user=>{if(version===sessionVersion.current&&!currentUID.current)setAccount(user);}).catch(error=>{if(error instanceof ApiError&&error.status===401&&version===sessionVersion.current&&!currentUID.current){setDraftOwner(null);persist('draft-owner',null);}}),
    ]).then(()=>{});
    if(force)return request();
    return connecting.current??=request().finally(()=>{connecting.current=undefined;});
  },[refreshCloud]);
  useEffect(()=>{
    void refreshLocal().catch(()=>setProblem('Lokale opslag is niet beschikbaar.'));
    void reconnect();
    const action=args.get('action'), userId=args.get('userId'), secret=args.get('secret');
    if(action&&userId&&secret)history.replaceState(history.state,'',location.pathname);
    if(action==='verify'&&userId&&secret) void api('/account/verify/confirm','POST',{userId,secret}).then(()=>{setNotice('E-mailadres bevestigd.');return api<AccountData>('/account');}).then(setAccount).catch(error=>setProblem(error.message));
  },[reconnect,refreshLocal]);
  useEffect(()=>{
    if(!account)return;
    setDraftOwner(account.id);persist('draft-owner',account.id);
    setDraftName(account.name);persist('draft-name',account.name);
  },[account?.id,account?.name]);
  useEffect(()=>{
    const disconnected=()=>setOffline(true);
    const connected=()=>{setOffline(false);void reconnect();};
    window.addEventListener('offline',disconnected);
    window.addEventListener('online',connected);
    return ()=>{window.removeEventListener('offline',disconnected);window.removeEventListener('online',connected);};
  },[reconnect]);
  useEffect(()=>{
    if(offline||online)return;
    let active=true;
    let delay=2000;
    let timer:number;
    function schedule(){
      timer=window.setTimeout(async()=>{
        if(!document.hidden)await reconnect();
        if(active){delay=Math.min(delay*2,30000);schedule();}
      },delay);
    }
    const foreground=()=>{if(!document.hidden)void reconnect();};
    document.addEventListener('visibilitychange',foreground);
    schedule();
    return ()=>{active=false;window.clearTimeout(timer);document.removeEventListener('visibilitychange',foreground);};
  },[offline,online,reconnect]);
  useEffect(()=>{
    const worker=navigator.serviceWorker;
    if(!worker)return;
    const controlled=()=>setOfflineReady(!!worker.controller);
    worker.addEventListener('controllerchange',controlled);
    controlled();
    return ()=>worker.removeEventListener('controllerchange',controlled);
  },[]);
  useEffect(()=>{document.documentElement.dataset.theme=prefs.theme;persist('preferences',prefs);},[prefs]);
  useEffect(()=>{
    if(!account)return;
    const enabled=prefs.backgroundUploads&&prefs.uploadPolicy==='all';
    void setBackgroundUpload(account.id,enabled).catch(()=>{});
    const changed=(event:MessageEvent)=>{if(event.data?.type==='travel360-outbox'){
      window.dispatchEvent(new Event('travel360-outbox'));void refreshCloud();
    }};
    navigator.serviceWorker?.addEventListener('message',changed);
    return ()=>navigator.serviceWorker?.removeEventListener('message',changed);
  },[account?.id,prefs.backgroundUploads,prefs.uploadPolicy,refreshCloud]);
  useEffect(()=>{
    const uid=account?.id;
    if(!uid||page!=='home'||active||profileUID||offline)return;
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
  },[account?.id,page,active?.key,connectionKind,profileUID,offline,pageRefresh]);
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
    if(page!=='search'||query.trim().length<2&&!searchDate&&!searchTag){setRemoteSearch([]);setPeople([]);return;}
    if(offline)return;
    let current=true;
    const timeout=setTimeout(()=>{
      const filters=new URLSearchParams({q:query});
      if(searchDate)filters.set('date',searchDate);
      if(searchTag)filters.set('tag',searchTag);
      void api<{trips:Trip[];people:{uid:string;name:string;following:boolean;blocked:boolean}[]}>('/search?'+filters).then(result=>{if(current){setRemoteSearch(result.trips);setPeople(result.people);}}).catch(()=>{});
    },220);
    return ()=>{current=false;clearTimeout(timeout);};
  },[page,query,searchDate,searchTag,offline,pageRefresh]);
  useEffect(()=>{
    if(!account){setSaved({favorites:[],recent:[]});return;}
    if(offline||playing||page!=='home'&&!active)return;
    let current=true;
    void api<typeof saved>('/saved').then(value=>{if(current&&Array.isArray(value.favorites)&&Array.isArray(value.recent))setSaved(value);}).catch(()=>{});
    return ()=>{current=false;};
  },[account?.id,page,active?.key,playing,offline,pageRefresh]);
  useEffect(()=>{if(!notice)return;const timeout=setTimeout(()=>setNotice(''),5000);return ()=>clearTimeout(timeout);},[notice]);
  useEffect(()=>{if(offline)setInboxProblem('');},[offline]);
  useEffect(()=>{
    if(!account)return;
    return pollNotifications(()=>api<Notice[]>('/notifications'),items=>{
      if(Array.isArray(items))setInbox(items);
      setInboxProblem('');
    },error=>{if(inboxOpen)setInboxProblem(error.message);},30_000);
  },[inboxOpen,account?.id]);
  useEffect(()=>{
    if(!account)return;
    return pollNotifications(()=>api<unknown>('/notifications/preferences'),result=>{
      const parsed=notificationSettings.safeParse(result);
      if(parsed.success)setNoticeConfig(parsed.data);
    },()=>{});
  },[account?.id]);

  useEffect(()=>{
    let live=true;
    const update=()=>{if(queueUID)void queued(queueUID).then(jobs=>{if(live)setPendingJobs(jobs);}).catch(()=>{});else setPendingJobs([]);};
    update();
    window.addEventListener('travel360-outbox',update);
    return ()=>{live=false;window.removeEventListener('travel360-outbox',update);};
  },[queueUID]);
  const visibleLibrary=library.filter(entry=>entry.origin!=='sync'||entry.uid===queueUID);
  const synced=visibleLibrary.filter(entry=>entry.origin==='sync');
  const cloudByID=new Map<string,Trip>();
  for(const trip of [...ownedTrips,...feed.trips])if((cloudByID.get(trip.id)?.revision??0)<=trip.revision)cloudByID.set(trip.id,trip);
  const cloudTrips=[...cloudByID.values()];
  const offlineDownloadTrips=[...new Map([...synced.map(entry=>entry.trip),...cloudTrips].filter(trip=>trip.ownerId===account?.id).map(trip=>[trip.id,trip])).values()];
  const jobFor=(id:string)=>pendingJobs.find(job=>job.trip.id===id&&job.uid===queueUID);
  const localItem=(local:Entry):Item=>({key:local.key,local,trip:local.origin==='sync'?jobFor(local.trip.id)?.trip??local.trip:local.trip});
  const localPreferred=(id:string)=>synced.find(entry=>entry.trip.id===id&&(offlinePreparing||!!jobFor(id)));
  const items:Item[]=[...cloudTrips.filter(trip=>!localPreferred(trip.id)).map(trip=>({key:trip.id,trip,cached:synced.find(entry=>entry.trip.id===trip.id)})),...visibleLibrary.filter(entry=>entry.origin!=='sync'||offlinePreparing||!!jobFor(entry.trip.id)||!cloudTrips.some(trip=>trip.id===entry.trip.id)).map(localItem)];
  const cloudItems=items.filter(item=>!item.local);
  const myTrips=items.filter(item=>item.local||item.trip.members.some(member=>member.uid===queueUID));
  useEffect(()=>{
    setActive(current=>{
      if(!current||current.local&&current.local.origin!=='sync')return current;
      const cache=synced.find(entry=>entry.trip.id===current.trip.id);
      if(!cache)return current;
      const job=jobFor(current.trip.id);
      if(offlinePreparing||job||current.local){
        const next=job?.trip??cache.trip;
        if(!offlinePreparing&&!job&&current.local&&cloudTrips.some(trip=>trip.id===next.id))return {key:next.id,trip:cloudTrips.find(trip=>trip.id===next.id)!,cached:cache};
        if(current.trip===next&&current.local===cache)return current;
        return {key:cache.key,trip:next,local:cache};
      }
      return current.cached===cache?current:{...current,cached:cache};
    });
  },[library,pendingJobs,offlinePreparing,account?.id,ownedTrips,feed.trips]);
  const newSlides=unseenStory(cloudItems.map(item=>item.trip),feed.progress);
  const freshDays=new Set(newSlides.filter(slide=>slide.dayId).map(slide=>slide.tripId+'/'+slide.dayId)).size;
  const unseenCount=(id:string)=>new Set(newSlides.filter(slide=>slide.tripId===id&&slide.dayId).map(slide=>slide.dayId)).size;
  const filtered=myTrips.filter(item=>(filter==='all'||item.trip.status===filter));
  const resetDetail=useCallback(()=>{
    setActive(undefined);setThread(undefined);setShowMedia(false);setShowWatch(false);setShowTV(false);setTVReceiver(false);setMembers(false);setRouteDay('');setGPSDay('');setCloudExport(undefined);
    setInvite('');setProblem('');setHistoryOpen(false);setInboxOpen(false);setConnectionKind(undefined);setProfileUID(undefined);setProfileEditing(false);
  },[]);
  const navigate=useCallback((next:Page,replace=false)=>{
    navigation.current++;
    const path=pagePaths[next];
    if(location.pathname+location.search===path&&!window.matchMedia("(prefers-reduced-motion: reduce)").matches){
      const content=document.querySelector<HTMLElement>(".app");
      content?.getAnimations().forEach(animation=>animation.cancel());
      content?.animate([
        {opacity:1,transform:"translateY(0)"},
        {opacity:0,transform:"translateY(-12px)",offset:.45},
        {opacity:0,transform:"translateY(12px)",offset:.55},
        {opacity:1,transform:"translateY(0)"},
      ],{duration:360,easing:"ease-in-out"});
    }
    if(location.pathname+location.search!==path){
      history[replace?'replaceState':'pushState'](null,'',path);
      window.scrollTo(0,0);
    }
    resetDetail();setPage(next);
    setPageRefresh(value=>value+1);
    void refreshLocal().catch(()=>setProblem('Lokale opslag is niet beschikbaar.'));
    if(navigator.onLine)void reconnect(true);
  },[resetDetail,refreshLocal,reconnect]);
  useEffect(()=>{const openLibrary=()=>navigate('local');window.addEventListener('travel360-library',openLibrary);return ()=>window.removeEventListener('travel360-library',openLibrary);},[navigate]);
  function open(item:Item){
    navigation.current++;
    const path=item.local&&item.local.origin!=='sync'?'/bibliotheek/'+item.key:cloudTripPath(item.trip);
    if(location.pathname!==path){
      history.pushState({travel360From:readLocation().page},'',path);
      window.scrollTo(0,0);
    }
    resetDetail();setActive(item);
  }
  function openProfile(uid:string,edit=false){
    navigation.current++;
    const path=profilePath(uid)+(edit?'?bewerken=1':'');
    if(location.pathname+location.search!==path){
      history.pushState({travel360From:readLocation().page},'',path);
      window.scrollTo(0,0);
    }
    resetDetail();setProfileUID(uid);setProfileEditing(edit);
  }
  function backToPage(){
    if(history.state?.travel360From)history.back();
    else navigate(page,true);
  }
  function newTrip(local:boolean){
    const owner=account??(queueUID?{id:queueUID,name:draftName}:undefined);
    if(!owner){setAuth(true);return;}
    setEditing({trip:{...makeTrip(owner.id,owner.name),gpsMode:nativeAvailable()?'android':'none'},local});
  }
  function newDay(item:Item){
    if(item.trip.days.length>=365){setProblem('Een reis kan maximaal 365 dagen bevatten.');return;}
    const date=newDayDate(item.trip);
    setEditing({trip:{...item.trip,coverId:undefined,days:[makeDay(item.local?.origin==='draft'||item.trip.published,date,item.trip.gpsMode)]},
      local:!!item.local,item,dayOnly:true});
  }
  function canEditDay(item:Item,day:Day){
    if(item.local&&item.local.origin!=='sync')return item.local.origin==='draft';
    return canManage(item.trip,queueUID)||permitted(item.trip,queueUID,'contribute')||
      permitted(item.trip,queueUID,'route')||permitted(item.trip,queueUID,'publish')||
      (permitted(item.trip,queueUID,'editOthers')&&day.activities.some(activity=>activity.authorId!==queueUID));
  }
  function editDay(item:Item,day:Day){
    if(!canEditDay(item,day))return;
    setEditing({trip:{...item.trip,coverId:undefined,days:[day]},local:!!item.local,item,dayOnly:true,dayEdit:true});
  }
  function queuedNotice(subject:string){
    if(!navigator.onLine)return subject+' staat klaar voor uploaden. Geen internetverbinding.';
    if(!uploadAllowed(prefs.uploadPolicy))return subject+' staat klaar voor uploaden. Wacht op wifi.';
    if(offlinePreparing)return subject+' staat klaar voor uploaden. Wacht op de server.';
    return subject+' opgeslagen. De upload start automatisch.';
  }
  async function save(trip:Trip,files:Map<string,File>,control:UploadControl,mode:'save'|'draft'|'queue'|'offline'='save'){
    if(!editing)return;
    const syncEntry=editing.item?.local?.origin==='sync'?editing.item.local:undefined;
    const draftJob=editing.item?.local?.origin==='draft'?jobFor(editing.item.trip.id):undefined;
    const editedDay=editing.dayOnly?trip.days[0]?.id:undefined;
    const owned=editing.item?.trip.ownerId===queueUID&&editing.item?.local?.origin!=='draft'&&editing.item?.local?.origin!=='archive';
    const startGPS=!editing.item&&!editing.queued&&!editing.dayOnly&&trip.gpsMode==='android'&&trip.status==='active'&&dateInTrip(trip,localTripDate(trip.timeZone));
    if(editing.dayOnly&&editing.item){
      const base=editing.item.trip;
      const day=trip.days[0];
      if(!day)throw new Error('Voeg eerst een reisdag toe.');
      if(!editing.local&&!owned){
        if(!queueUID||(editing.dayEdit?!canEditDay(editing.item,base.days.find(item=>item.id===day.id)??day):!canManage(base,queueUID)))throw new Error('Je hebt geen rechten om deze reisdag op te slaan.');
        if(appleMobile&&homeScreen())void navigator.storage?.persist?.().catch(()=>{});
        await stageDay(queueUID,base,day,files,trip.highlights);
        setEditing(undefined);
        setNotice(queuedNotice('Dag'));
        return;
      }
      trip=upsertDay(base,editing.local&&!owned&&editing.dayEdit?{...day,revision:day.revision+1}:day,trip.highlights);
    }
    if(mode==='draft')trip={...trip,published:false};
    if(owned&&editing.item&&queueUID){
      const base=syncEntry?.trip??editing.item.trip;
      const entry:Entry=syncEntry??(await getLocal(trip.id))??{key:trip.id,origin:'sync',uid:queueUID,trip:base,savedAt:new Date().toISOString(),complete:false};
      await saveLocal(entry,new Map([...files].filter(([id])=>tripAssets(trip).some(asset=>asset.id===id))));
      const job=await stageSyncedTrip(queueUID,base,trip,files,editing.item.trip,editedDay);
      await saveLocal({...entry,trip:job.trip,savedAt:new Date().toISOString()});
      await refreshLocal();setPendingJobs(await queued(queueUID));
      setActive({key:entry.key,trip:job.trip,local:{...entry,trip:job.trip}});setEditing(undefined);setNotice(queuedNotice(editing.dayOnly?'Dag':'Reis'));return;
    }
    if(draftJob&&editing.item?.local&&queueUID){
      const entry:Entry={...editing.item.local,trip:{...trip,revision:draftJob.trip.revision,updatedAt:new Date().toISOString()},savedAt:new Date().toISOString()};
      const job=await stageSyncedTrip(queueUID,draftJob.base??draftJob.trip,entry.trip,files,editing.item.trip,editedDay);
      await saveLocal({...entry,trip:job.trip},new Map([...files].filter(([id])=>tripAssets(job.trip).some(asset=>asset.id===id))));
      await refreshLocal();setPendingJobs(await queued(queueUID));setActive({key:entry.key,trip:job.trip,local:entry});setEditing(undefined);setNotice(queuedNotice('Reis'));return;
    }
    if(editing.local||mode==='offline'||(!editing.item&&!editing.queued)){
      const adjusted={...trip,revision:editing.item?trip.revision+1:trip.revision,updatedAt:new Date().toISOString()};
      const key=editing.item?.key??crypto.randomUUID();
      const entry:Entry={key,trip:adjusted,origin:'draft',savedAt:new Date().toISOString()};
      const kept=new Set(tripAssets(trip).map(media=>media.id));
      await saveLocal(entry,new Map([...files].filter(([id])=>kept.has(id))));
      await refreshLocal();open({key,local:entry,trip:entry.trip});setEditing(undefined);setNotice(!editing.local&&mode==='save'&&queueUID?'Reis lokaal opgeslagen. Upload voorbereiden…':'Reis lokaal opgeslagen.');
      if(!editing.local&&mode==='save'&&queueUID){
        try{await stageTrip(queueUID,adjusted,files,false);setNotice(queuedNotice('Reis'));}
        catch(error){setProblem('De reis is lokaal bewaard. '+(error as Error).message);}
      }
      if(startGPS)nativeAction('gps-start-pending',trip.id);
      return;
    }
    const jobOwner=editing.queued?.uid??(!editing.item?trip.ownerId:undefined);
    const uid=account?.id??(jobOwner===queueUID?queueUID:undefined);
    if(!uid||(jobOwner&&jobOwner!==uid))throw new Error('Log in met het account waarvoor je deze reis klaarmaakt.');
    if(editing.queued||mode==='queue'||offlinePreparing||files.size>0){
      if(appleMobile&&homeScreen())void navigator.storage?.persist?.().catch(()=>{});
      await stageTrip(uid,trip,files,editing.queued?.existing??!!editing.item,editing.queued?.id,
        editing.queued?.base??editing.item?.trip,'waiting');
      setEditing(undefined);
      setNotice(queuedNotice('Reis'));
      return;
    }
    const base='/trips/'+trip.id;
    let revision=trip.revision;
    if(!editing.item){
      const created=await api<Trip>('/trips','POST',{...trip,days:[],coverId:undefined,coverAsset:undefined,published:false,scheduledAt:undefined});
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
  function uploadCompleted(job:UploadJob){
    setNotice('Upload voltooid: '+job.trip.title+'.');syncWake.current();
    if(job.trip.gpsMode==='android')nativeAction('gps-ready',job.trip.id);
    const request=navigation.current;
    void (async()=>{
      await refreshCloud();
      const cached=(await listLocal()).find(entry=>entry.origin==='draft'&&entry.trip.id===job.trip.id&&entry.trip.ownerId===job.uid&&entry.trip.updatedAt===job.trip.updatedAt);
      const trip=await api<Trip>('/trips/'+job.trip.id);
      if(cached){
        // Keep the new trip's local files until the server variants have been cached.
        const existing=await getLocal(trip.id);
        const entry:Entry=existing?.origin==='sync'?existing:{key:trip.id,uid:job.uid,origin:'sync',trip,savedAt:new Date().toISOString(),complete:false};
        const files=new Map<string,Blob>();
        for(const asset of tripAssets(cached.trip)){const blob=await getBlob(cached.key,asset.id);if(blob)files.set(asset.id,blob);}
        await saveLocal(entry,files);await removeLocal(cached.key);await refreshLocal();syncWake.current();
      }
      if(request===navigation.current){
        setActive(current=>current?.trip.id===trip.id&&(!current.local||current.local.origin==='sync'||current.local.key===cached?.key)?{key:trip.id,trip}:current);
        if(location.pathname.startsWith('/bibliotheek/')||location.pathname.startsWith('/reis/'))history.replaceState(history.state,'',cloudTripPath(trip));
      }
    })().catch(()=>{});
  }
  async function publishTrip(item:Item,when?:string){
    if(!queueUID||!canManage(item.trip,queueUID))return;
    try{
      const scheduledAt=when?dateTimeInZone(when,item.trip.timeZone):undefined;
      const trip=publication({...item.trip,published:!scheduledAt,scheduledAt,days:item.trip.days.map(day=>({...day,published:true,scheduledAt:undefined}))});
      if(item.local?.origin==='sync'){
        await stageSyncedTrip(queueUID,item.local.trip,trip,new Map(),item.trip);setNotice(queuedNotice('Reis'));
      }else if(item.local){
        const files=new Map<string,File>();
        for(const asset of tripAssets(trip)){
          const blob=await getBlob(item.key,asset.id);
          if(!blob)throw new Error('Een lokaal mediabestand ontbreekt.');
          files.set(asset.id,new File([blob],asset.id,{type:asset.mime}));
        }
        const existing=feed.trips.find(value=>value.id===trip.id);
        await stageTrip(queueUID,existing?{...trip,revision:existing.revision}:trip,files,!!existing,undefined,existing);
        setNotice(queuedNotice('Reis'));
      }else{
        const saved=await api<Trip>('/trips/'+trip.id,'PUT',trip);
        setActive({key:saved.id,trip:saved});await refreshCloud();setNotice(saved.scheduledAt?'Publicatie gepland.':'Reis staat online.');
      }
    }catch(error){setProblem((error as Error).message);}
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
  function launch(lookup:Item[],slides:Slide[],start=0,preview=false,tv=false){
    if(!slides.length)return;
    setPlaying({slides,lookup:new Map(lookup.map(item=>[item.trip.id,item])),start,local:lookup.every(item=>!!item.local),preview,tv});
  }
  async function playTrip(item:Item,dayId?:string,tv=false){
    const budget=tv?430:window.innerWidth<500?220:430;
    let journey:Trip['days'][number]['routes']|undefined=item.local?.journey;
    if(!dayId&&!item.local&&item.trip.gpsMode==='android'&&navigator.onLine){
      try{journey=(await api<{journey:Trip['days'][number]['routes']}>('/trips/'+item.trip.id+'/live-map')).journey;}catch{}
    }
    const queue=story(item.trip,budget,dayId?new Set([dayId]):undefined,undefined,journey);
    launch([item],queue,0,false,tv);
  }
  async function joinWatch(item:Item,state:WatchState,receiver=false){
    let journey:Trip['days'][number]['routes']|undefined;
    if(item.trip.gpsMode==='android')try{journey=(await api<{journey:Trip['days'][number]['routes']}>('/trips/'+item.trip.id+'/live-map?preview=visitor')).journey;}catch{}
    const slides=story(forViewer(item.trip),togetherTextBudget,undefined,undefined,journey);
    const index=slides.findIndex(slide=>slide.id===state.slideId);
    setPlaying({slides,lookup:new Map([[item.trip.id,item]]),start:Math.max(0,index),local:false,tv:receiver,watch:{id:state.id,leader:!receiver&&account?.id===state.leader,paused:state.paused}});
  }
  const source=useCallback(async(tripId:string,id:string)=>{
    const item=playing?.lookup.get(tripId);
    if(!item) return;
    const cache=item.local??item.cached;
    if(!cache)return assetURL(tripId,id);
    const key=cache.key+':'+id;
    const url=objectURLs.current.get(key);
    if(url) return url;
    const blob=await getBlob(cache.key,id);
    if(!blob)return (!item.local||item.local.origin==='sync')&&navigator.onLine?assetURL(tripId,id):undefined;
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
      if(profile){setProfileUID(profile);setProfileEditing(new URLSearchParams(location.search).has('bewerken'));return;}
      if(!detail)return;
      try{
        if(detail.local){
          const entry=await getLocal(detail.id);
          if(!entry||entry.origin==='sync'&&entry.uid!==stored<string|null>('draft-owner',null))throw new Error('Deze lokale reis staat niet op dit apparaat.');
          if(request===navigation.current)setActive({key:entry.key,trip:entry.trip,local:entry});
        }else{
          let trip:Trip;
          try{trip=await api<Trip>(tripDetailsEndpoint(detail.id));}catch(error){
            if(error instanceof ApiError&&[401,403,404].includes(error.status))throw error;
            const uid=stored<string|null>('draft-owner',null);
            const cached=(await listLocal()).find(entry=>entry.origin==='sync'&&entry.uid===uid&&(entry.trip.id===detail.id||entry.trip.linkSlug===detail.id));
            if(!cached)throw error;
            const job=uid?(await queued(uid)).find(item=>item.trip.id===cached.trip.id):undefined;
            if(request===navigation.current)setActive({key:cached.key,local:cached,trip:job?.trip??cached.trip});return;
          }
          if(request===navigation.current){
            const canonical=cloudTripPath(trip);
            if(location.pathname!==canonical)history.replaceState(history.state,'',canonical+location.search+location.hash);
            const query=new URLSearchParams(location.search);
            setShowWatch(query.has('samen'));setTVReceiver(query.get('tv')==='1');
            setActive({key:trip.id,trip});
          }
        }
      }catch(error){if(request===navigation.current){
        setProblem((error as Error).message);
        if(new URLSearchParams(location.search).get('tv')==='1'&&!currentUID.current)setAuth(true);
      }}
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
    if(!playing||playing.preview||playing.tv&&playing.watch||!slide.dayId)return;
    const item=playing.lookup.get(slide.tripId);
    const day=item?.trip.days.find(day=>day.id===slide.dayId);
    if(!item||!day)return;
    const key=progressKey(slide.tripId,day.id);
    function merge(current:Progress){
      const prior=current[key];
      const completed=new Set(prior?.completed??[]);
      if(complete) completed.add(slide.id);
      return {...current,[key]:{...prior,completed:[...completed],last:slide.id,revision:day!.revision}};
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
  async function markDaySeen(item:Item,day:Trip['days'][number]){
    const key=progressKey(item.trip.id,day.id);
    try{
      const result=item.local?{revision:day.revision,slides:story(item.trip,window.innerWidth<500?220:430,new Set([day.id])).filter(slide=>slide.dayId===day.id).map(slide=>slide.id)}:
        await api<{revision:number;slides:string[]}>('/progress/seen','POST',{tripId:item.trip.id,dayId:day.id});
      function merge(input:Progress){return {...input,[key]:{revision:result.revision,seenRevision:result.revision,completed:[...new Set([...(input[key]?.completed??[]),...result.slides])]}};}
      if(item.local)setLocalProgress(current=>{const next=merge(current);persist('local-progress',next);return next;});
      else setFeed(current=>({...current,progress:merge(current.progress)}));
      setNotice('Dag als gezien gemarkeerd.');
    }catch(error){setProblem((error as Error).message);}
  }
  function chooseArchive(){
    if(appleMobile&&homeScreen())void navigator.storage?.persist?.().catch(()=>{});
    file.current?.click();
  }
  async function importFile(event:ChangeEvent<HTMLInputElement>){
    const selected=event.target.files?.[0];event.target.value='';
    if(!selected||archiveImport)return;
    const controller=new AbortController();
    setArchiveImport(controller);
    setBusy('Reisbestand controleren…');setProblem('');
    try{
      const {importArchive}=await import('./archive-io.ts');
      const item=await importArchive(selected,{signal:controller.signal,progress:percent=>setBusy(`Reisbestand openen… ${percent}%`)});
      await refreshLocal();navigate('local');open({key:item.key,local:item,trip:item.trip});setNotice('Reis opgeslagen voor offline gebruik.');
    }catch(error){
      if(controller.signal.aborted)setNotice('Import geannuleerd.');
      else if(error instanceof DOMException&&error.name==='QuotaExceededError')setProblem('Er is onvoldoende ruimte in de lokale bibliotheek.');
      else setProblem('Openen mislukt. '+(error instanceof Error?error.message:''));
    }finally{setArchiveImport(undefined);setBusy('');}
  }
  async function download(item:Item){
    if(!item.local||item.local.origin==='sync'&&!offlinePreparing){
      if(nativeAction('download',item.trip.id))return;
      try{
        const latest=await api<Trip>('/trips/'+item.trip.id);
        if(latest.days.some(day=>day.activities.some(activity=>activity.media.some(media=>media.status!=='ready'))))
          throw new Error('Wacht tot alle mediabestanden klaar zijn met verwerken.');
        setCloudExport(latest);
      }catch(error){setProblem((error as Error).message);}
      return;
    }
    setBusy('Reisarchief samenstellen…');setProblem('');
    try{
      const {exportLocal}=await import('./archive-io.ts');
      const data=await exportLocal(item.local);
      saveDownload(data,downloadName(item.trip.title)+'.travel360');
      setNotice('Reisarchief gedownload.');
    }catch(error){setProblem((error as Error).message);}
    finally{setBusy('');}
  }
  async function exportBook(item:Item,mode:'html'|'print'){
    setBusy('Reisboek voorbereiden…');setProblem('');
    try{
      const {makeTripBook,printTripBook}=await import('./trip-book.ts');
      const html=await makeTripBook(item.trip,async asset=>{
        if(item.local){
          const blob=await getBlob(item.key,asset.id);
          if(!blob)throw new Error('Een lokaal mediabestand ontbreekt.');
          return blob;
        }
        const response=await fetch(assetURL(item.trip.id,asset.id),{cache:'no-store'});
        if(!response.ok)throw new Error('Een mediabestand is niet meer beschikbaar.');
        return response.blob();
      },mode);
      if(mode==='print')printTripBook(html);
      else saveDownload(new Blob([html],{type:'text/html;charset=utf-8'}),downloadName(item.trip.title)+'.html');
    }catch(error){setProblem((error as Error).message);}
    finally{setBusy('');}
  }
  const queryText=query.trim().toLowerCase();
  const filteredItems=items.filter(({trip})=>{
    const text=[trip.title,trip.location,trip.description,...(trip.tags??[]),...trip.days.map(day=>day.date)].join(' ').toLowerCase();
    return text.includes(queryText)&&(!searchDate||trip.days.some(day=>day.date===searchDate))&&(!searchTag||trip.tags?.some(tag=>tag.toLowerCase()===searchTag.trim().toLowerCase()));
  });
  const searchResults=[...new Map([...filteredItems,...remoteSearch.map(trip=>({key:trip.id,trip}))].map(item=>[item.key,item])).values()];
  const isFavorite=active&&saved.favorites.some(trip=>trip.id===active.trip.id);
  const activeSlides=useMemo(()=>active?story(active.trip,window.innerWidth<500?220:430):[],[active?.trip]);
  const estimate=useMemo(()=>estimatedDuration(activeSlides,prefs.playback),[activeSlides,prefs.playback]);
  const highlights=useMemo(()=>{
    if(!active?.trip.highlights?.length)return [];
    const assets=new Map(activeSlides.flatMap(slide=>slide.kind==='asset'?[[slide.asset.id,slide] as const]:[]));
    return [...new Set(active.trip.highlights)].flatMap(id=>assets.get(id)??[]);
  },[active?.trip,activeSlides]);
  const playlist=useMemo(()=>{
    const trips=new Map((saved.savedTrips??[]).map(trip=>[trip.id,story(trip)]));
    return (saved.moments??[]).flatMap(moment=>trips.get(moment.tripId)?.find(slide=>slide.kind==='asset'&&slide.asset.id===moment.assetId)??[]);
  },[saved.savedTrips,saved.moments]);
  async function rememberMoment(slide:Slide){
    if(!account||slide.kind!=='asset')return;
    const trip=playing?.lookup.get(slide.tripId)?.trip;
    if(!trip)return;
    const assetId=slide.asset.id;
    const exists=saved.moments?.some(item=>item.tripId===slide.tripId&&item.assetId===assetId);
    try{
      await api('/saved/'+slide.tripId+'/moment?asset='+assetId,exists?'DELETE':'PUT');
      if(account.id!==currentUID.current)return;
      setSaved(current=>({...current,moments:exists?current.moments?.filter(item=>item.tripId!==slide.tripId||item.assetId!==assetId):[...(current.moments??[]),{tripId:slide.tripId,assetId}],
        savedTrips:[...(current.savedTrips??[]).filter(item=>item.id!==trip.id),trip]}));
    }catch(error){setProblem((error as Error).message);}
  }
  async function toggleFavorite(trip:Trip){
    if(!account||savingFavorite)return;
    setSavingFavorite(true);
    try{
      await api('/saved/'+trip.id,isFavorite?'DELETE':'PUT');
      if(account.id===currentUID.current)setSaved(current=>({...current,favorites:isFavorite?current.favorites.filter(item=>item.id!==trip.id):[trip,...current.favorites]}));
    }catch(error){setProblem((error as Error).message);}
    finally{setSavingFavorite(false);}
  }
  const links=[['home','Overzicht',House],['trips','Mijn reizen',BookOpen],['local','Bibliotheek',Archive]] as const;
  const openNew=()=>account||queueUID?newTrip(false):setAuth(true);
  const localClock=new Date().toTimeString().slice(0,5);
  const quiet=noticeConfig.quiet&&(noticeConfig.quietStart<noticeConfig.quietEnd?
    localClock>=noticeConfig.quietStart&&localClock<noticeConfig.quietEnd:localClock>=noticeConfig.quietStart||localClock<noticeConfig.quietEnd);
  const unread=inbox.filter(item=>item.unread).length;
  function signedOut(){
    nativeAction('logout');
    sessionVersion.current++;
    if(account)void setBackgroundUpload(account.id,false).catch(()=>{});
    closeStory();const current=readLocation();if(current.detail||current.profile)navigate(current.page,true);setActive(undefined);setEditing(undefined);setAccount(undefined);setConnectionKind(undefined);
    setOwnedTrips([]);setFeed({trips:[],progress:{}});setThread(undefined);setInbox([]);setInboxOpen(false);setNoticeConfig(defaultNotifications);
    setDraftOwner(null);persist('draft-owner',null);setDraftName('Reiziger');persist('draft-name',null);setConflict(undefined);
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
          const waypoints=new Map(current.days.map(day=>[day.id,manualWaypoints(day)]));
          const places=new Map(current.days.map(day=>[day.id,photoPlaces(day)]));
          if(playing.slides.some(slide=>slide.tripId===current.id&&((slide.kind==='route'&&
            (JSON.stringify(slide.routes)!==JSON.stringify(routes.get(slide.dayId??''))||JSON.stringify(slide.waypoints)!==JSON.stringify(waypoints.get(slide.dayId??''))))||(slide.kind==='places'&&
            JSON.stringify(slide.places)!==JSON.stringify(places.get(slide.dayId??'')))))){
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
    <input className="visually-hidden" type="file" accept={appleMobile?undefined:'.travel360,.travel,application/zip'} ref={file} onChange={event=>{void importFile(event);}} aria-label="Lokaal reisbestand"/>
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
          {account&&<button className="icon-btn inbox-trigger" onClick={()=>setInboxOpen(value=>!value)} aria-expanded={inboxOpen} aria-label="Meldingen" title="Meldingen"><Bell size={18}/>{unread>0&&!quiet&&<span className="unread-badge">{unread}</span>}</button>}
          {account?<ActionMenu label="Mijn account" className="avatar" trigger={account.name.slice(0,1).toUpperCase()}>
            <div className="account-menu-name"><strong>{account.name}</strong></div>
            <button type="button" onClick={()=>openProfile(account.id)}><UserRound size={17}/> Mijn profiel</button>
            <button type="button" onClick={()=>openProfile(account.id,true)}><Pencil size={17}/> Profiel bewerken</button><button type="button" onClick={()=>navigate('settings')}><Settings size={17}/> Instellingen</button>
            {account.admin&&<button type="button" onClick={()=>navigate('admin')}>Beheer</button>}
            <div className="menu-group"><button type="button" onClick={()=>void api('/account','DELETE').then(signedOut).catch(error=>setProblem(error.message))}><LogOut size={17}/> Uitloggen</button></div>
          </ActionMenu>:<button className="button flat login-action" onClick={()=>setAuth(true)}>Inloggen</button>}
          <button className="button primary new-trip-action" aria-label="Nieuwe reis" onClick={openNew}><Plus size={17} aria-hidden="true"/> <span>Nieuwe reis</span></button>
        </div>
      </div>
    </header>
    <main className="main" id="inhoud" tabIndex={-1}>
      <div className="content" key={profileUID??active?.key??page}>
        {problem&&<div className="banner error" role="alert">{problem}<button className="icon-btn" onClick={()=>setProblem('')} aria-label="Melding sluiten"><X size={15}/></button></div>}
        {busy&&<div className="banner"><span role="status">{busy}</span>{archiveImport&&
          <button className="button outline small" onClick={()=>archiveImport.abort()}>Import annuleren</button>}</div>}
        {inboxOpen&&account&&<section className="surface inbox" aria-label="Meldingen"><div className="account-form">
          <header className="dialog-heading"><h2>Meldingen</h2><button className="icon-btn" onClick={()=>setInboxOpen(false)} aria-label="Meldingen sluiten"><X/></button></header>
          {inboxProblem?<p className="error" role="alert">{inboxProblem}</p>:inbox.length===0?<p>Je hebt nog geen meldingen.</p>:
            <ul>{inbox.map(item=><li key={item.id}><button className={item.unread?'unread':''} onClick={()=>void (async()=>{
              try{if(item.unread){await api('/notifications/'+item.id,'PATCH',{});setInbox(current=>current.map(notice=>notice.id===item.id?{...notice,unread:false}:notice));}
                if(item.tripId){const trip=await api<Trip>('/trips/'+item.tripId);open({key:trip.id,trip});setInboxOpen(false);}
              }catch(error){setInboxProblem((error as Error).message);}
            })()}><span>{item.message}</span><time dateTime={item.time}>{new Date(item.time).toLocaleDateString('nl-NL',{day:'numeric',month:'short'})}</time></button></li>)}</ul>}
        </div></section>}
        {profileUID?<><button className="button flat small back" onClick={backToPage}><ArrowLeft size={17}/> Terug</button>
          {profileEditing&&account?.id===profileUID?<><button className="button outline small" onClick={()=>openProfile(profileUID)}>Profiel bekijken</button><ProfileSettings updated={name=>setAccount({...account,name})} signedOut={signedOut}/></>:<ProfileView key={profileUID} uid={profileUID} viewer={account?.id} edit={account?.id===profileUID?()=>openProfile(profileUID,true):undefined} styleURL={feed.mapStyle} open={trip=>open({key:trip.id,trip})} renderTrip={trip=><TripCard key={trip.id} item={{key:trip.id,trip}} unseen={unseenCount(trip.id)} open={()=>open({key:trip.id,trip})}/>}/>}
        </>:active?<section>
          <button className="button flat small back" onClick={backToPage}><ArrowLeft size={17}/> Terug</button>
          <div className={'detail-head'+(photosFor(active).length?' has-cover':'')}>
            <div className="detail-intro"><div className="detail-meta">{active.trip.location&&<span><MapPin size={15}/> {active.trip.location}</span>}<span>{active.local?active.local.origin==='archive'?'Lokaal archief':active.local.origin==='sync'?'Offline reis':'Lokaal concept':nl.privacy[active.trip.privacy]}</span></div>
              <h1>{active.trip.title}</h1>{daysUntilStart(active.trip)>0&&<p className="trip-countdown">Nog <strong>{daysUntilStart(active.trip)}</strong> {daysUntilStart(active.trip)===1?'dag':'dagen'} tot vertrek</p>}{active.trip.description&&<p>{active.trip.description}</p>}{active.local?.origin==='sync'&&<p role="status">{jobFor(active.trip.id)?'Wijzigingen lokaal opgeslagen. '+(!uploadAllowed(prefs.uploadPolicy)?'Wacht op wifi of internet.':'Synchronisatie volgt automatisch.'):active.local.complete?'Offline beschikbaar':'Offline kopie wordt bijgewerkt'}</p>}
              {(active.trip.startDate||active.trip.endDate)&&<p>{[active.trip.startDate,active.trip.endDate].filter(Boolean).map(date=>new Intl.DateTimeFormat('nl-NL',{dateStyle:'long',timeZone:'UTC'}).format(new Date(date!))).join(' – ')}</p>}
              <div className="host-line"><MemberAvatars item={active}/><span>{active.trip.members.map(member=>member.name).join(' · ')}</span></div>
              {estimate.seconds>0&&<small>{estimate.incomplete?'Minimaal ongeveer':'Ongeveer'} {estimate.seconds<60?Math.round(estimate.seconds)+' seconden':Math.round(estimate.seconds/60)+' min'}</small>}
            </div>
            {photosFor(active).length>0&&<TripCover item={active}/>}
          </div>
          <div className="inline detail-actions">
            {(active.local?.origin==='draft'||!active.trip.published&&(!active.local||active.local.origin==='sync'))&&canManage(active.trip,queueUID)&&<div className="publication-actions"><button disabled={pendingJobs.some(job=>job.trip.id===active.trip.id)} className="button primary" onClick={()=>void publishTrip(active)}>Direct online zetten</button><label>Publicatiedatum en tijd ({active.trip.timeZone})<input type="datetime-local" value={publicationTime} onChange={event=>setPublicationTime(event.target.value)}/></label><button className="button outline" disabled={!publicationTime||pendingJobs.some(job=>job.trip.id===active.trip.id)} onClick={()=>void publishTrip(active,publicationTime)}>Publicatie plannen</button>{active.trip.scheduledAt&&<small>Gepland: {new Date(active.trip.scheduledAt).toLocaleString('nl-NL',{timeZone:active.trip.timeZone})}</small>}</div>}
            <button className="button primary play-trip-action" onClick={()=>active&&playTrip(active)}><Play size={16}/> Verhaal afspelen</button>
            <button className="button outline" aria-expanded={showTV} onClick={()=>{setShowTV(value=>!value);setShowWatch(false);}}><Monitor size={17}/> Op tv bekijken</button>
            {(active.local?.origin==='draft'||((!active.local||active.local.origin==='sync')&&(['contribute','editOthers','publish','route'] as const).some(permission=>permitted(active.trip,queueUID,permission))))&&<button className="button outline" disabled={!active.local&&pendingJobs.some(job=>job.trip.id===active.trip.id)} onClick={()=>setEditing({trip:active.trip,item:active,local:!!active.local})}>{active.trip.members.some(member=>member.uid===account?.id&&member.role==='companion')?'Bijdrage bijwerken':'Reis bewerken'}</button>}
            {!active.local&&active.trip.published&&<button className="button outline" aria-expanded={showWatch} onClick={()=>{if(account){setShowWatch(value=>!value);setShowTV(false);}else setAuth(true);}}><Users size={17}/> Samen kijken</button>}
            {!active.local&&permitted(active.trip,account?.id,'invite')&&<button className="button outline" onClick={()=>setMembers(value=>!value)} aria-expanded={members}><Users size={17}/> Medereiziger toevoegen</button>}
            <button className="button outline" aria-expanded={showMedia} onClick={()=>setShowMedia(value=>!value)}><Eye size={17}/> Mediaoverzicht</button>
            <ActionMenu label="Meer" trigger={<><MoreHorizontal size={20}/> Meer</>}>
                          {!!highlights.length&&<button onClick={()=>launch([active],highlights,0,true)}><Play size={17}/> Hoogtepunten afspelen</button>}
            {!active.local&&account&&<button aria-pressed={!!isFavorite} disabled={savingFavorite} onClick={()=>void toggleFavorite(active.trip)}><Bookmark size={17}/>{isFavorite?'Favoriet opgeslagen':'Opslaan als favoriet'}</button>}
            {!active.local&&<button onClick={()=>setThread(current=>current&&!current.target?undefined:{title:'Reacties'})} aria-expanded={!!thread&&!thread.target}><MessageCircle size={17}/> Reacties</button>}

              <div className="menu-group"/>

              {(active.local||permitted(active.trip,account?.id,'export'))&&<button onClick={()=>void download(active)}><ArrowDownToLine size={17}/> Downloaden</button>}
              {!active.local&&permitted(active.trip,account?.id,'export')&&<button onClick={()=>{setCloudExportDay(undefined);setCloudExport(active.trip);}}><Play size={17}/> Reis exporteren</button>}
              {active.local&&<button onClick={()=>setLocalExport({trip:active.trip,key:active.key})}><Play size={17}/> JPG exporteren</button>}
              {(active.local||permitted(active.trip,account?.id,'export'))&&<>
                <button disabled={!!busy} onClick={()=>void exportBook(active,'print')}><Printer size={17}/> Reisboek afdrukken of als PDF bewaren</button>
                <button disabled={!!busy} onClick={()=>void exportBook(active,'html')}><Code2 size={17}/> Offline HTML-reisboek downloaden</button>
              </>}
              <div className="menu-group"/>
              {!active.local&&canManage(active.trip,account?.id)&&<>
                <button onClick={()=>void api<Trip>('/trips/'+active.trip.id+'?preview=visitor').then(setPreview).catch(error=>setProblem(error.message))}><Eye size={17}/> Bezoekerspreview</button>
                <button onClick={()=>setHistoryOpen(value=>!value)} aria-expanded={historyOpen}><HistoryIcon size={17}/> Geschiedenis en herstel</button>
              </>}
              {!active.local&&<>
                <button onClick={()=>void navigator.clipboard.writeText(location.origin+cloudTripPath(active.trip)).then(()=>setNotice('Reislink gekopieerd.')).catch(()=>setProblem('Kopiëren is niet beschikbaar.'))}><Share2 size={16}/> Deel reislink</button>
                {permitted(active.trip,account?.id,'invite')&&<button onClick={()=>setMembers(value=>!value)} aria-expanded={members}><UserRound size={17}/> Reisgenoten</button>}
              </>}

              {(active.local||active.trip.ownerId===account?.id)&&<div className="menu-group"/>}
              {!active.local&&active.trip.ownerId===account?.id&&<button className="danger-action" onClick={()=>setConfirmCloudDelete(active.trip)}><Trash2 size={17}/> Reis verwijderen</button>}
              {active.local&&active.local.origin!=='sync'&&<button className="danger-action" onClick={()=>setConfirmDelete(active.local)}><Trash2 size={17}/> Reis verwijderen</button>}
            </ActionMenu>
          </div>
          {showTV&&<section className="surface tv-options" aria-label="Op tv bekijken">
            {!active.local&&active.trip.published&&account&&canManage(active.trip,account.id)?<TvPairing key={active.key+'-tv'} trip={active.trip} join={state=>joinWatch(active,state)}/>:<p>Een host kan een gepubliceerde reis op de tv afspelen. Open <strong>{location.host}/tv</strong> op het televisiescherm.</p>}
          </section>}
          {showWatch&&!active.local&&(account?<WatchTogether key={active.key+'-watch'} trip={active.trip} canHost={canManage(active.trip,account.id)} receiver={tvReceiver} join={(state,receiver)=>joinWatch(active,state,receiver)}/>:<section className="surface" aria-label="Samen kijken"><h2>Samen kijken</h2><button className="button primary" onClick={()=>setAuth(true)}>Inloggen om mee te kijken</button></section>)}
          {showMedia&&<TripMedia key={active.key+'-media'} trip={active.trip} thumbnail={asset=><MediaThumbnail item={active} asset={asset}/>} show={asset=>{
            const slides=story(active.trip,window.innerWidth<500?220:430);
            const start=slides.findIndex(slide=>slide.kind==='asset'&&slide.asset.id===asset.id);
            if(start>=0)launch([active],slides,start);
          }}/>}
          {historyOpen&&!active.local&&canManage(active.trip,account?.id)&&<History trip={active.trip} restored={trip=>{setActive({...active,trip});void refreshCloud();}}/>}
          {members&&permitted(active.trip,account?.id,'invite')&&<section className="surface members-panel"><h2>Reisgenoten</h2>{active.trip.members.map(member=><div className="person" key={member.uid}><UserRound size={17}/><span><strong>{member.name}</strong> · {{owner:'Eigenaar',host:'Host',companion:'Reisgenoot'}[member.role]}<br/><small>{member.role==='owner'?'Alle beheerrechten, inclusief eigendom en rollen':member.role==='host'?'Beheren, publiceren, uitnodigen, modereren en exporteren':memberRights.filter(([right])=>permitted(active.trip,member.uid,right)).map(([,label])=>label).join(' · ')||'Meekijken'}</small></span>
            {active.trip.ownerId===account?.id&&member.uid!==account.id&&<><label className="role-picker"><span className="visually-hidden">Rol van {member.name}</span><Select value={member.role} onChange={event=>void api<Trip>('/trips/'+active.trip.id+'/members/'+member.uid,'PUT',{role:event.target.value}).then(trip=>{setActive({...active,trip});return refreshCloud();}).catch(error=>setProblem(error.message))}><option value="companion">Reisgenoot</option><option value="host">Host</option></Select></label>
              {member.role==='companion'&&<details className="member-permissions"><summary>Bijdragerechten</summary>{memberRights.map(([key,label])=><label className="switch" key={key}><input type="checkbox" checked={permitted(active.trip,member.uid,key)} onChange={event=>void api<Trip>('/trips/'+active.trip.id+'/members/'+member.uid,'PUT',{role:'companion',permissions:{[key]:event.target.checked}}).then(trip=>{setActive({...active,trip});return refreshCloud();}).catch(error=>setProblem(error.message))}/>{label}</label>)}</details>}
              <button className="button flat small" onClick={()=>{if(window.confirm('Verwijder '+member.name+' uit deze reis?'))void api<Trip>('/trips/'+active.trip.id+'/members/'+member.uid,'DELETE').then(trip=>{setActive({...active,trip});return refreshCloud();}).catch(error=>setProblem(error.message));}}>Verwijderen</button>
              <button className="button flat small" onClick={()=>{if(window.confirm('Draag het eigendom van deze reis over aan '+member.name+'? Je wordt zelf host.'))void api<Trip>('/trips/'+active.trip.id+'/members/'+member.uid,'PUT',{role:'owner'}).then(trip=>{setActive({...active,trip});setNotice('Eigendom overgedragen.');return refreshCloud();}).catch(error=>setProblem(error.message));}}>Eigenaar maken</button></>}
          </div>)}
            <InviteTraveler tripId={active.trip.id} memberIds={active.trip.members.map(member=>member.uid)} validHours={inviteHours} invited={()=>{refreshInvitations(version=>version+1);setNotice('Reisgenoot uitgenodigd.');}}/>
            <label>Uitnodiging geldig<Select value={inviteHours} onChange={event=>setInviteHours(Number(event.target.value))}><option value={1}>1 uur</option><option value={24}>24 uur</option><option value={168}>7 dagen</option></Select></label>
            <button className="button outline small" onClick={()=>void api<{code:string}>('/trips/'+active.trip.id+'/invitations','POST',{validHours:inviteHours}).then(value=>{setInvite(value.code);refreshInvitations(version=>version+1);setNotice('Uitnodigingslink gemaakt.');}).catch(error=>setProblem(error.message))}>Uitnodigingslink maken</button>
            <form className="inline" onSubmit={event=>{
              event.preventDefault();const form=event.currentTarget;const targetUid=new FormData(form).get('uid');
              void api('/trips/'+active.trip.id+'/invitations','POST',{targetUid,validHours:inviteHours}).then(()=>{form.reset();refreshInvitations(version=>version+1);setNotice('Account uitgenodigd.');}).catch(error=>setProblem(error.message));
            }}><label>Uitnodigen met gebruikers-ID<input name="uid" required maxLength={36}/></label><button className="button outline small">Uitnodigen</button></form>
            {invite&&<><label>Uitnodigingslink<input readOnly value={location.origin+'/?invite='+invite}/></label><button className="button flat small" onClick={()=>void navigator.clipboard.writeText(location.origin+'/?invite='+invite).then(()=>setNotice('Uitnodigingslink gekopieerd.')).catch(()=>setProblem('Kopiëren is niet beschikbaar.'))}>Link kopiëren</button><QRCode value={location.origin+'/?invite='+invite}/></>}
            <Invitations tripId={active.trip.id} refresh={String(invitationVersion)}/>
          </section>}
          {thread&&!thread.target&&<section className="surface"><h2>Reacties</h2><Comments key={active.trip.id} tripId={active.trip.id} members={active.trip.members} uid={account?.id} moderate={canManage(active.trip,account?.id)} signIn={()=>setAuth(true)}/></section>}
          <div className="section-line detail-title"><h2>Tijdlijn</h2><div className="inline">
            <span className="muted">{active.trip.days.length} reisdagen</span>
            {(active.local?.origin==='draft'||((!active.local||active.local.origin==='sync')&&canManage(active.trip,queueUID)))&&
              <button className="button outline small" onClick={()=>newDay(active)}><Plus size={16}/> Dag toevoegen</button>}
          </div></div>
          {pendingJobs.filter(job=>job.trip.id===active.trip.id).flatMap(job=>job.trip.days.filter(day=>job.dayIDs?.includes(day.id)&&!active.trip.days.some(saved=>saved.id===day.id)).map(day=><div className="surface pending-day" key={day.id}><strong>{day.title}</strong><p>{day.date} · {day.activities.reduce((total,activity)=>total+activity.media.length,0)} media · Lokaal opgeslagen</p><button className="button outline small" onClick={()=>navigate('settings')}>Uploadstatus bekijken</button></div>))}
          {!active.trip.days.length&&<p className="muted">Deze reis heeft nog geen dagen.</p>}
          {active.trip.gpsMode==='android'&&active.trip.status!=='complete'&&queueUID&&active.trip.members.some(member=>member.uid===queueUID)&&(!active.local||active.local.origin==='sync'||nativeTracking?.trip===active.trip.id)&&<GPSRecorder key={active.trip.id+'-gps-recorder'} trip={active.trip} uid={queueUID} online={!offlinePreparing&&!!account&&active.local?.origin!=='draft'} native={nativeAvailable()} tracking={nativeTracking} action={nativeAction} canStart={dateInTrip(active.trip,localTripDate(active.trip.timeZone))}/>}

          {active.local?.origin==='sync'&&!!active.local.journey?.length&&<section className="surface"><h2>Opgeslagen reisroute</h2><Suspense fallback={null}><TimelineMap routes={active.local.journey} online={false}/></Suspense></section>}
          {!active.local&&active.trip.gpsMode==='android'&&<Suspense fallback={<p>Kaart laden…</p>}><LiveTripMap key={active.trip.id} trip={active.trip} styleURL={feed.mapStyle}/></Suspense>}
          <div className="timeline">{active.trip.days.map((day,index)=>{
            const photos=day.activities.flatMap(activity=>activity.media).filter(asset=>asset.type==='photo'&&asset.status==='ready').sort((a,b)=>Number(b.id===day.coverId)-Number(a.id===day.coverId)).slice(0,3);
            const photoLocations=locationsByDay.get(day.id);
            return <article key={day.id}><div className="day-date"><strong>Dag {index+1}</strong><time dateTime={day.date}>{new Date(day.date+'T12:00:00').toLocaleDateString('nl-NL',{day:'numeric',month:'long',year:'numeric'})}</time></div>
              <div className="day-body"><div className="section-line day-heading"><h3>{day.title}</h3>{!day.published&&day.scheduledAt&&<small>Online vanaf {new Date(day.scheduledAt).toLocaleString('nl-NL',{timeZone:active.trip.timeZone})}</small>}{canEditDay(active,day)&&<button className="button outline small" disabled={pendingJobs.some(job=>job.trip.id===active.trip.id)} onClick={()=>editDay(active,day)} aria-label={'Dag bewerken: '+day.title}><Pencil size={15}/> Dag bewerken</button>}</div>
                {pendingJobs.some(job=>job.trip.id===active.trip.id&&job.dayIDs?.includes(day.id))&&<p className="muted" role="status">Wijzigingen lokaal opgeslagen. <button className="button flat small" onClick={()=>navigate('settings')}>Uploadstatus bekijken</button></p>}
                {day.location&&<p className="day-location"><MapPin size={15}/> {day.location}</p>}
                {day.description&&<p>{day.description}</p>}
                {photos.length>0&&<div className={'day-photos photos-'+photos.length}>{photos.map(photo=><DayPhoto key={photo.id} item={active} photo={photo}/>)}</div>}
                {day.activities.map(activity=><div className="day-activity" key={activity.id} id={'activiteit-'+activity.id} tabIndex={-1}><h4>{activity.title}</h4>{activity.coverId&&activity.media.find(asset=>asset.id===activity.coverId&&asset.type==='photo'&&asset.status==='ready')&&<DayPhoto item={active} photo={activity.media.find(asset=>asset.id===activity.coverId)!}/>}
                  <small>{[activity.time,activity.location?.name,'Door '+(active.trip.members.find(member=>member.uid===activity.authorId)?.name??'Voormalige reisgenoot')].filter(Boolean).join(' · ')}</small>
                  {activity.description&&<p>{activity.description}</p>}
                  {!active.local&&<button className="button flat small" aria-expanded={thread?.target===activity.id} onClick={()=>setThread(current=>current?.target===activity.id?undefined:{title:activity.title,target:activity.id})}>Reacties op activiteit</button>}
                  {thread?.target===activity.id&&<Comments key={activity.id} tripId={active.trip.id} target={activity.id} uid={account?.id} moderate={canManage(active.trip,account?.id)} signIn={()=>setAuth(true)}/>}
                </div>)}
                <div className="inline"><button className="button flat small" onClick={()=>playTrip(active,day.id)}><Play size={14}/> Bekijk deze dag</button>
                  {(active.local||permitted(active.trip,account?.id,'export'))&&<button className="button flat small" onClick={()=>{if(active.local)setLocalExport({trip:active.trip,key:active.key,dayId:day.id});else{setCloudExportDay(day.id);setCloudExport(active.trip);}}}>Dag exporteren</button>}
                  {(day.routes.length>0||manualWaypoints(day)?.length)&&<button className="button flat small" aria-expanded={routeDay===day.id} onClick={()=>setRouteDay(current=>current===day.id?'':day.id)}><MapPin size={15}/> Route</button>}
                  {!active.local&&dayGPSMode(active.trip,day)==='android'&&canManage(active.trip,account?.id)&&<button className="button flat small" aria-expanded={gpsDay===day.id} onClick={()=>setGPSDay(current=>current===day.id?'':day.id)}>GPS beheren</button>}
                  {!active.local&&<button className="button flat small" aria-expanded={thread?.target===day.id} onClick={()=>setThread(current=>current?.target===day.id?undefined:{title:day.title,target:day.id})}>Reacties op dag</button>}
                  {(active.local||account)&&<button className="button flat small" onClick={()=>void markDaySeen(active,day)}>Markeer als gezien</button>}
                  {day.routes.length>0&&(active.local||permitted(active.trip,account?.id,'export'))&&<button className="button flat small" onClick={()=>saveDownload(writeGPX(day.title,day.routes),downloadName(day.title)+'.gpx')}>GPX downloaden</button>}
                </div>
                {!!photoLocations?.length&&<div className="timeline-map"><Suspense fallback={null}><PhotoPlaces places={photoLocations} online={!active.local} styleURL={active.local?undefined:feed.mapStyle}/></Suspense></div>}
                {thread?.target===day.id&&<Comments key={day.id} tripId={active.trip.id} target={day.id} uid={account?.id} moderate={canManage(active.trip,account?.id)} signIn={()=>setAuth(true)}/>}
                {routeDay===day.id&&(day.routes.length>0||manualWaypoints(day)?.length)&&<>
                  <div className="timeline-map"><Suspense fallback={null}><TimelineMap routes={day.routes} waypoints={manualWaypoints(day)} online={!active.local} styleURL={active.local?undefined:feed.mapStyle} stops={day.activities.flatMap(activity=>activity.location?.coordinates?[{id:activity.id,title:activity.title,point:activity.location.coordinates}]:[])} openStop={id=>{
                    const element=document.getElementById('activiteit-'+id);element?.focus({preventScroll:true});element?.scrollIntoView({block:'center'});
                  }}/></Suspense></div>
                  <p>{new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(day.routes.reduce((sum,route)=>sum+prepareRoute(route).total,0)/1000)} km · {day.routes.length} segmenten</p>
                </>}
                {gpsDay===day.id&&<GPSSettings key={active.trip.id+day.id} tripId={active.trip.id} dayId={day.id} saved={trip=>{setActive({...active,trip});setGPSDay('');setRouteDay(day.id);void refreshCloud();}}/>}
              </div></article>;
          })}</div>
        </section>:<>
          {page==='home'&&<>
            <section className="welcome page-intro"><div><h1>Reisoverzicht</h1>{account&&<>
              <p>Welkom, {account.name.split(' ')[0]}.</p>
              <div className="home-connections" aria-label="Volgrelaties">{(['following','followers'] as const).map(kind=>
                <button className="button outline small" key={kind} aria-expanded={connectionKind===kind} onClick={()=>setConnectionKind(current=>current===kind?undefined:kind)}>
                  <strong>{connections?.uid===account.id?connections[kind].length:'–'}</strong> {connectionLabels[kind]}
                </button>)}</div>
            </>}</div><button className="button flat local-action" onClick={chooseArchive}><FolderOpen size={18}/> Open reisbestand</button></section>
            {connectionKind&&account&&page==='home'&&!active&&<section className="surface connection-panel" aria-label={connectionLabels[connectionKind]}>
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
            </section>}
            <section className={'story-feature'+(freshDays===0?' no-new-days':'')} aria-labelledby="nieuw">
              <div className="feature-copy">
                <div className="feature-heading"><span className="feature-icon"><Play size={18}/></span><div><h2 id="nieuw">Nieuwe reisdagen</h2>
                <p>{freshDays>0?(freshDays===1?'Er staat één nieuwe dag klaar.':'Er staan '+freshDays+' nieuwe dagen klaar.'):'Er staan geen nieuwe reisdagen klaar.'}</p></div></div>
                {freshDays>0?<button className="button primary" onClick={()=>launch(cloudItems,newSlides)}><Play size={15}/> Bekijk alle nieuwe dagen</button>:null}
              </div>
            </section>
            {account&&playlist.length>0&&<section className="surface"><h2>Mijn afspeellijst</h2><p>{playlist.length} opgeslagen momenten</p><button className="button outline" onClick={()=>launch((saved.savedTrips??[]).map(trip=>({key:trip.id,trip})),playlist,0,true)}>Mijn momenten afspelen</button></section>}
            {account&&([['Favorieten',saved.favorites],['Recent bekeken',saved.recent]] as const).map(([title,trips])=>trips.length>0&&<section key={title}><div className="section-line overview-title"><h2>{title}</h2></div><div className="cards">{trips.slice(0,6).map(trip=><TripCard key={trip.id} item={{key:trip.id,trip}} open={()=>open({key:trip.id,trip})}/>)}</div></section>)}
            <div className="section-line overview-title"><h2>Mijn reizen</h2><button className="button flat small" onClick={()=>navigate('trips')}>Alle reizen <ArrowRight size={16}/></button></div>
            {myTrips.length?<div className="cards">{myTrips.slice(0,6).map(item=><TripCard key={item.key} item={item} unseen={item.local?0:unseenCount(item.trip.id)} open={()=>open(item)}/>)}</div>:feedLoading?<div className="loading-cards" role="status" aria-label="Reizen laden"><span/><span/><span/></div>:<Empty type="trips" action={openNew}/>}
            {cloudItems.some(item=>!myTrips.includes(item))&&<><div className="section-line overview-title"><h2>Van de mensen die je volgt</h2></div><div className="cards">{cloudItems.filter(item=>!myTrips.includes(item)).map(item=><TripCard key={item.key} item={item} unseen={item.local?0:unseenCount(item.trip.id)} open={()=>open(item)}/>)}</div></>}
          </>}
          {page==='trips'&&<><section className="welcome"><div><h1>Mijn reizen</h1><p>Van eerste plannen tot afgeronde reisdagboeken.</p></div></section>
            <div className="filters">{Object.entries({all:'Alles',...nl.status}).map(([key,name])=><button key={key} className={filter===key?'selected':''} onClick={()=>setFilter(key as typeof filter)}>{name}</button>)}</div>
            {filtered.length?<div className="cards">{filtered.map(item=><TripCard key={item.key} item={item} unseen={item.local?0:unseenCount(item.trip.id)} open={()=>open(item)}/>)}</div>:feedLoading?<div className="loading-cards" role="status" aria-label="Reizen laden"><span/><span/><span/></div>:<Empty type="trips" action={openNew}/>}
          </>}
          {page==='local'&&<><section className="welcome"><div><h1>Lokale bibliotheek</h1><p>Bekijk je reizen, download een reisbestand of open je offline kopieën.</p></div><button className="button outline" onClick={nativeAvailable()?()=>nativeAction('library'):chooseArchive}><FolderOpen size={17}/> {nativeAvailable()?'Gedownloade reisbestanden':'Reisbestand openen'}</button></section>
            {appleMobile&&<details className="surface" open={offline||undefined}>
              <summary>Travel360 offline op iPhone of iPad</summary>
              {!homeScreen()&&<p>Open Travel360 in Safari en kies Deel → Zet op beginscherm → Open als webapp. Open daarna Travel360 één keer online vanaf je beginscherm.</p>}
              {homeScreen()&&import.meta.env.PROD&&<p role="status">{offlineReady?'De webapp is klaar voor offline gebruik.':'Laat Travel360 online openstaan tot de webapp klaar is voor offline gebruik.'}</p>}
              <p>Je eigen reizen worden automatisch offline bewaard terwijl Travel360 online is. Je kunt ook het .travel360-bestand bewaren in Bestanden. Je kunt het ook ontvangen via AirDrop. Kies in deze bibliotheek Reisbestand openen, ook zonder internet of account.</p>
            </details>}
            {myTrips.some(item=>!item.local&&!synced.some(entry=>entry.trip.id===item.trip.id))&&<><div className="section-line overview-title"><h2>Mijn reizen</h2></div>
              <div className="cards library-cards">{myTrips.filter(item=>!item.local&&!synced.some(entry=>entry.trip.id===item.trip.id)).map(item=><div className="library-card" key={item.key}>
                <TripCard item={item} unseen={unseenCount(item.trip.id)} open={()=>open(item)}/>
                {permitted(item.trip,account?.id,'export')&&<button className="button outline library-download" disabled={!!busy} onClick={()=>void download(item)} aria-label={'Downloaden: '+item.trip.title}><ArrowDownToLine size={17}/> Downloaden</button>}
              </div>)}</div></>}
            {syncStatus&&<p role="status">{syncStatus}</p>}
            {visibleLibrary.length>0&&<><div className="section-line overview-title"><h2>Op dit apparaat</h2></div><div className="cards library-cards">{visibleLibrary.map(localItem).map(item=><div className="library-card" key={item.key}>
              <TripCard item={item} open={()=>open(item)}/>
              <div className="library-offline"><Check size={15}/> {item.local?.origin==='sync'?(jobFor(item.trip.id)?'Wijzigingen klaar voor synchronisatie':item.local.complete?'Offline beschikbaar':'Offline kopie wordt bijgewerkt'):'Offline beschikbaar'}</div><button className="button outline library-download" disabled={!!busy} onClick={()=>void download(item)} aria-label={'Downloaden: '+item.trip.title}><ArrowDownToLine size={17}/> Downloaden</button>
            </div>)}</div></>}
            {!myTrips.length&&<Empty type="local" action={chooseArchive}/>}
          </>}
          {page==='search'&&<><section className="welcome"><div><h1>Zoeken</h1><p>Vind een reis, bestemming of reiziger.</p></div></section>
            <label className="search-field"><Search size={21}/><input aria-label="Zoekwoord" autoFocus placeholder="Zoek op reis, bestemming of naam…" value={query} onChange={event=>setQuery(event.target.value)}/></label>
            <div className="inline media-filters"><label>Reisdatum<input type="date" value={searchDate} onChange={event=>setSearchDate(event.target.value)}/></label><label>Tag<input value={searchTag} maxLength={30} onChange={event=>setSearchTag(event.target.value)}/></label></div>
            {(!!query.trim()||!!searchDate||!!searchTag)&&(searchResults.length?<div className="cards">{searchResults.map(item=><TripCard key={item.key} item={item} unseen={unseenCount(item.trip.id)} open={()=>open(item)}/>)}</div>:<Empty type="search"/>)}
            {!!people.length&&<div className="surface"><h2>Reizigers</h2>{people.map(person=><div className="person" key={person.uid}><UserRound size={19}/><button className="button flat" onClick={()=>openProfile(person.uid)}>{person.name}</button><small>{person.uid}</small>{account&&person.uid!==account.id&&<><button className="button outline small" onClick={()=>void api('/relationships/'+person.uid+'/follow',person.following?'DELETE':'PUT').then(()=>{setPeople(old=>old.map(item=>item.uid===person.uid?{...item,following:!item.following}:item));void refreshCloud();}).catch(error=>setProblem(error.message))}>{person.following?'Ontvolgen':'Volgen'}</button><button className="button flat small" onClick={()=>void api('/relationships/'+person.uid+'/block',person.blocked?'DELETE':'PUT').then(()=>{setPeople(old=>old.map(item=>item.uid===person.uid?{...item,blocked:!item.blocked}:item));void refreshCloud();}).catch(error=>setProblem(error.message))}>{person.blocked?'Deblokkeren':'Blokkeren'}</button></>}</div>)}</div>}
          </>}
          {page==='admin'&&(account?.admin?<AdminPanel key={pageRefresh}/>:<section className="surface"><h1>Geen toegang tot beheer</h1><p>Log in met een beheeraccount om dit onderdeel te openen.</p></section>)}
          {page==='privacy'&&<PrivacyPage deleteAccount={()=>navigate('deleteAccount')}/>}
          {page==='deleteAccount'&&<DeleteAccountPage account={!!account} signIn={()=>setAuth(true)} signedOut={signedOut}/>}
          {page==='settings'&&<section key={pageRefresh} className="settings-page" aria-labelledby="settings-heading">
            <header className="welcome settings-heading"><div><h1 id="settings-heading">Instellingen</h1></div>
              <span className="settings-connection" data-connected={online&&!offline&&cloudIssue===''} role="status">
                {online&&!offline?<Wifi size={16} aria-hidden="true"/>:<WifiOff size={16} aria-hidden="true"/>}
                {offline?'Offline':cloudIssue===undefined?'Verbinding controleren':online?'Verbonden':'Cloud niet bereikbaar'}
              </span>
            </header>
            <div className="settings-grid">
            <section className="surface preferences"><h2><ArrowDownToLine aria-hidden="true"/> Travel360-app</h2><p>Installeer Travel360 op je Android-telefoon, tablet of Android TV. Eén APK voor alle apparaten.</p>{nativeAvailable()&&(window as Window&{travel360NativeUpdater?:boolean}).travel360NativeUpdater?<button className="button primary" onClick={()=>nativeAction('check-update')}>Controleren op updates</button>:<a className="button primary" href={androidAppURL}>Download Android-app (APK)</a>}</section>
            {nativeAvailable()&&account&&<section className="surface preferences"><h2><ArrowDownToLine aria-hidden="true"/> Offline reizen downloaden</h2>
              {offlineDownloadTrips.length?offlineDownloadTrips.map(trip=>{const entry=library.find(item=>item.origin==='sync'&&item.uid===account.id&&item.trip.id===trip.id);const assets=tripAssets(trip).filter(asset=>asset.status==='ready');const done=assets.filter(asset=>entry?.cachedAssets?.includes(asset.id)).length;const percent=entry?.complete?100:assets.length?Math.round(done/assets.length*100):entry?100:0;return <div key={trip.id} className="upload-progress"><strong>{trip.title}</strong><span role="status">{entry?.complete?'Offline beschikbaar':`${percent}% opgeslagen · ${done} van ${assets.length} mediabestanden`}</span><progress aria-label={'Downloadvoortgang '+trip.title} value={percent} max={100}/></div>;}):<p>Je eigen reizen verschijnen hier zodra ze zijn geladen.</p>}
              {syncStatus&&<p role="status">{syncStatus}</p>}
            </section>}
            <section className="surface preferences"><h2><Monitor aria-hidden="true"/> Weergave</h2><label>Thema<Select variant="theme" value={prefs.theme} onChange={event=>setPrefs({...prefs,theme:event.target.value as Preferences['theme']})}><option value="system">Systeem</option><option value="light">Licht</option><option value="dark">Donker</option></Select></label>
              <label className="switch"><input type="checkbox" checked={prefs.prefetch} onChange={event=>setPrefs({...prefs,prefetch:event.target.checked})}/> Foto’s in het verhaal vooruit laden</label>
            </section>
            <section className="surface preferences"><h2><Upload aria-hidden="true"/> Uploaden</h2>
              <label>Toegestane verbinding<Select variant="upload" value={prefs.uploadPolicy} onChange={event=>setPrefs({...prefs,uploadPolicy:event.target.value as UploadPolicy})}>
                <option value="wifi">Alleen wifi</option><option value="all">Wifi en mobiele data</option>
              </Select></label>
              <p>Bij alleen wifi worden ook vaste netwerkverbindingen gebruikt. Als je browser het verbindingstype niet herkent, start de upload bij een internetverbinding.</p>
              {account&&'SyncManager' in window&&<label className="switch"><input type="checkbox" checked={prefs.backgroundUploads&&prefs.uploadPolicy==='all'} disabled={prefs.uploadPolicy!=='all'} onChange={event=>setPrefs({...prefs,backgroundUploads:event.target.checked})}/> Klaargezette uploads ook met gesloten website proberen</label>}
            </section>
            {nativeAvailable()&&<section className="surface preferences"><h2>GPS-opname</h2><label>Nauwkeurigheid<Select value={prefs.gpsAccuracy??'balanced'} onChange={event=>{const mode=event.target.value as 'high'|'balanced';setPrefs({...prefs,gpsAccuracy:mode});nativeAction('gps-accuracy',mode);}}><option value="high">Hoge nauwkeurigheid (meer batterij)</option><option value="balanced">Energiezuinig (aanbevolen)</option></Select></label><button className="button outline" onClick={()=>nativeAction('gps-background-settings')}>Achtergrondlocatie toestaan</button><p>Kies bij locatie ‘Altijd toestaan’ om de opname na procesherstel te hervatten.</p></section>}
            <section className="surface preferences"><h2><UserRound aria-hidden="true"/> Account</h2>
              {(!online||offline)&&<div className="settings-connection-detail">
                <p>De cloudverbinding is niet beschikbaar. Je lokale bibliotheek werkt op dit apparaat.</p>
                {!offline&&cloudIssue&&<p>{cloudIssue}</p>}
                {!offline&&<button className="button outline small" onClick={()=>void reconnect()}>Verbinding opnieuw proberen</button>}
              </div>}
              {account?<><p>{account.email}</p>{account.admin&&<><small>Beheerder</small><button className="button outline small" onClick={()=>navigate('admin')}>Beheer openen</button></>}
                <button className="button outline small" onClick={()=>openProfile(account.id)}>Mijn profiel bekijken</button><button className="button outline small" onClick={()=>openProfile(account.id,true)}>Profiel bewerken</button>
                {!account.verified&&<button className="button outline small" onClick={()=>void api('/account/verify','POST',{}).then(()=>setNotice('Verificatiemail verstuurd.')).catch(error=>setProblem(error.message))}>Verificatiemail versturen</button>}
                <button className="button outline small" onClick={()=>void api('/account','DELETE').then(signedOut).catch(error=>setProblem(error.message))}>Uitloggen</button></>:<button className="button outline small" onClick={()=>setAuth(true)}>Inloggen of registreren</button>}
            </section>
            {account&&<NotificationPreferences settings={noticeConfig} offline={offline} changed={setNoticeConfig}/>}
            </div>
            {account&&<div className="settings-account-details"><ProfileSettings updated={name=>setAccount({...account,name})} signedOut={signedOut}/><IncomingInvitations accepted={refreshCloud}/><Trash changed={refreshCloud}/><Sessions signedOut={signedOut}/></div>}
            <div className="inline"><button className="button flat small" onClick={()=>navigate('privacy')}>Privacybeleid</button><button className="button flat small" onClick={()=>navigate('deleteAccount')}>Account verwijderen</button></div>
          </section>}
        </>}
      </div>
    </main>
    {queueUID&&<div className={page==='settings'&&!active&&!profileUID?'queue-container':playing?'queue-hidden':'queue-floating'}><UploadQueue uid={queueUID} policy={prefs.uploadPolicy} completed={uploadCompleted} visible={page==='settings'&&!active&&!profileUID} openQueue={()=>navigate('settings')} edit={(job,files)=>setEditing({trip:job.trip,local:false,queued:job,files})} compare={compareDraft}/></div>}
    {notice&&<div className="toast" role="status"><Check size={18}/>{notice}<button className="icon-btn inverse" onClick={()=>setNotice('')} aria-label="Melding sluiten"><X size={16}/></button></div>}
    {editing&&<Modal close={()=>setEditing(undefined)} wide><Editor key={editing.trip.id+'-'+editing.trip.revision} initial={editing.trip} initialFiles={editing.files} loadMedia={editing.item?.local||editing.item?.cached?(id=>getBlob(editing.item!.key,id)):undefined} local={editing.local&&editing.item?.local?.origin!=='sync'} dayOnly={editing.dayOnly} dayEdit={editing.dayEdit} contributor={editing.trip.members.find(member=>member.uid===queueUID&&member.role==='companion')?.uid} close={()=>setEditing(undefined)} save={save}/></Modal>}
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
    {auth&&<Modal close={()=>setAuth(false)}><Account close={()=>setAuth(false)} reset={args.get('action')==='reset'&&args.get('userId')&&args.get('secret')?{userId:args.get('userId')!,secret:args.get('secret')!}:undefined} loggedIn={user=>{setAccount(user);setAuth(false);void refreshCloud();if(!active&&readLocation().detail)window.dispatchEvent(new PopStateEvent('popstate'));if(args.get('invite'))void api('/invitations/'+encodeURIComponent(args.get('invite')!)+'/accept','POST',{}).then(()=>{setNotice('Uitnodiging geaccepteerd.');history.replaceState(history.state,'',location.pathname);return refreshCloud();}).catch(error=>setProblem(error.message));}}/></Modal>}
    {args.get('invite')&&!account&&!auth&&<div className="toast"><span>Je hebt een reisuitnodiging.</span><button className="button light small" onClick={()=>setAuth(true)}>Inloggen</button></div>}
    {args.get('invite')&&account&&!auth&&location.search.includes('invite=')&&<div className="toast"><span>Je hebt een reisuitnodiging.</span><button className="button light small" onClick={()=>void api('/invitations/'+encodeURIComponent(args.get('invite')!)+'/accept','POST',{}).then(()=>{history.replaceState(history.state,'',location.pathname);setNotice('Uitnodiging geaccepteerd.');return refreshCloud();}).catch(error=>setProblem(error.message))}>Accepteren</button></div>}
    {confirmCloudDelete&&<Modal label="Reis verwijderen" close={()=>setConfirmCloudDelete(undefined)}><div className="account-form"><h2>Reis verwijderen?</h2><p>‘{confirmCloudDelete.title}’ wordt naar de prullenbak verplaatst.</p><div className="dialog-actions"><button className="button outline" onClick={()=>setConfirmCloudDelete(undefined)}>Annuleren</button><button className="button destructive" onClick={()=>void api('/trips/'+confirmCloudDelete.id,'DELETE').then(()=>{setConfirmCloudDelete(undefined);navigate(page,true);void refreshCloud();setNotice('Reis naar de prullenbak verplaatst.');}).catch(error=>setProblem(error.message))}><Trash2 size={16}/> Verwijderen</button></div></div></Modal>}
    {confirmDelete&&<Modal close={()=>setConfirmDelete(undefined)}><div className="account-form"><h2>Lokale reis verwijderen?</h2><p>De lokale kopie van ‘{confirmDelete.trip.title}’ wordt van dit apparaat verwijderd.</p><div className="dialog-actions"><button className="button outline" onClick={()=>setConfirmDelete(undefined)}>Annuleren</button><button className="button primary" onClick={()=>void removeLocal(confirmDelete.key).then(()=>{setConfirmDelete(undefined);navigate(page,true);return refreshLocal();}).catch(error=>setProblem(error.message))}>Verwijderen</button></div></div></Modal>}
    {cloudExport&&account&&<Modal label="Reisarchief" close={()=>setCloudExport(undefined)}><div className="account-form"><div className="dialog-heading"><h2>Reisarchief</h2><button className="icon-btn" aria-label="Sluiten" onClick={()=>setCloudExport(undefined)}><X/></button></div><ExportPreparation trip={cloudExport} initialDayId={cloudExportDay} offlineSaved={()=>{void refreshLocal();setCloudExport(undefined);setNotice('Reis offline beschikbaar in je bibliotheek.');}}/></div></Modal>}
    {localExport&&<Modal label="Reis exporteren" close={()=>setLocalExport(undefined)}><div className="account-form"><div className="dialog-heading"><h2>Reis exporteren</h2><button className="icon-btn" aria-label="Sluiten" onClick={()=>setLocalExport(undefined)}><X/></button></div><ExportPreparation trip={localExport.trip} initialDayId={localExport.dayId} localKey={localExport.key}/></div></Modal>}
    {playing&&<Suspense fallback={<div className="story"><button className="icon-btn inverse" onClick={closeStory} aria-label="Verhaal sluiten"><X/></button></div>}><div data-position={position}><StoryMount key={playing.watch?.id??'verhaal'} slides={playing.slides} source={source} mapStyle={playing.local?undefined:feed.mapStyle} online={!playing.local} settings={prefs.playback} change={changePlayback} close={closeStory} complete={mark} position={locate} start={playing.start} tv={playing.tv} tvPair={account&&!playing.local&&!playing.preview&&(!playing.watch||playing.watch.leader)?(slide,done)=>{
      const item=playing.lookup.get(slide.tripId);
      return item&&item.trip.published&&canManage(item.trip,account.id)?<TvPairing trip={item.trip} roomId={playing.watch?.id} slideId={slide.id} join={state=>{done();if(playing.watch?.id!==state.id)joinWatch(item,state);}}/>:<p>Een host kan een gepubliceerde reis streamen.</p>;
    }:undefined} prefetch={prefs.prefetch} comments={playing.local||playing.preview||playing.tv&&playing.watch?undefined:slide=>{
      const item=playing.lookup.get(slide.tripId);
      const target=slide.kind==='asset'?slide.asset.id:slide.activityId??slide.dayId;
      return item&&!item.local?<Comments key={slide.tripId+':'+(target??'trip')} tripId={slide.tripId} target={target} members={item.trip.members} uid={account?.id} moderate={canManage(item.trip,account?.id)} signIn={()=>{closeStory();setAuth(true);}}/>:null;
    }} moments={account&&!playing.local&&!(playing.tv&&playing.watch)?{toggle:rememberMoment,contains:slide=>slide.kind==='asset'&&!!saved.moments?.some(item=>item.tripId===slide.tripId&&item.assetId===slide.asset.id)}:undefined} watch={playing.watch}/></div></Suspense>}
  </div>;
}
createRoot(document.getElementById('root')!).render(location.pathname.replace(/\/$/,'')==='/tv'?<TvReceiver/>:<App/>);
if(import.meta.env.PROD&&'serviceWorker' in navigator){
  const shell=()=>[...document.querySelectorAll<HTMLScriptElement|HTMLLinkElement>('script[src],link[rel="stylesheet"]')].map(node=>new URL(node instanceof HTMLScriptElement?node.src:node.href).pathname);
  void navigator.serviceWorker.register('/sw.js').then(()=>navigator.serviceWorker.ready).then(registration=>registration.active?.postMessage({type:'cache-shell',assets:shell()})).catch(()=>{});
}

