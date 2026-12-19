import React,{useEffect,useRef,useState} from 'react';
import {Alert,AppState,NativeModules,PermissionsAndroid,Platform,Pressable,ScrollView,StatusBar,StyleSheet,Switch,Text,TextInput,View,useColorScheme} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {canManage,tripAssets,trip as tripSchema,tripRole,type Asset,type Trip} from '../../packages/domain';
import {defaults,story,type Slide} from '../../packages/story';
import {NativePlayer} from './NativePlayer';

type Account={id:string;name:string;session?:string};
type LocalTrip={key:string;trip:Trip;directory:string};
type Tracking={trip?:string;paused:boolean};
type Sample={tripId:string;share:boolean;point:{id:string;coordinates:[number,number];time:string;zone:string;accuracy?:number}};
type Selection={trip:Trip;local?:LocalTrip};
type Device={
  apiBase:()=>Promise<string>;uuid:()=>Promise<string>;session:()=>Promise<string|null>;storeSession:(token:string|null)=>Promise<void>;
  dayPush:(uid:string,enabled:boolean,refresh:boolean)=>Promise<'on'|'off'|'unavailable'>;
  localTrips:()=>Promise<string>;openLocal:()=>Promise<string|null>;deleteLocal:(key:string)=>Promise<void>;downloadTrip:(trip:string)=>Promise<string>;
  startTracking:(uid:string,trip:string,share:boolean)=>Promise<void>;controlTracking:(action:'pause'|'resume'|'stop')=>Promise<void>;trackingState:()=>Promise<Tracking>;
  pendingPoints:(uid:string)=>Promise<string>;confirmPoints:(uid:string,ids:string[])=>Promise<void>;
  selectMedia:()=>Promise<{uri:string;mime:Asset['mime'];name:string}|null>;uploadMedia:(trip:string,asset:string,uri:string)=>Promise<void>;
};
const device=NativeModules.TravelDevice as Device|undefined;
const ext={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','video/mp4':'mp4'};

async function request<T>(base:string,path:string,session?:string|null,method='GET',body?:unknown):Promise<T>{
  const response=await fetch(base+path,{method,headers:{'X-Travel360-Native':'1',...(session?{Authorization:'Bearer '+session}:{}),...(body===undefined?{}:{'Content-Type':'application/json'})},body:body===undefined?undefined:JSON.stringify(body)});
  const value=await response.json();
  if(!response.ok)throw Object.assign(new Error(value.error??'Travel360 is tijdelijk niet bereikbaar.'),{status:response.status});
  return value;
}
function localRecord(raw:string):LocalTrip{
  const data=JSON.parse(raw) as LocalTrip;
  return {...data,trip:tripSchema.parse(data.trip)};
}

export function TravelApp({localOnly=false,close}:{localOnly?:boolean;close?:()=>void}={}){
  const dark=useColorScheme()==='dark',ink=dark?'#f4f4f4':'#171717',paper=dark?'#191919':'#fff',panel=dark?'#292929':'#f3f3f3';
  const [base,setBase]=useState('');
  const [account,setAccount]=useState<Account>();
  const [dayPush,setDayPush]=useState<'on'|'off'|'unavailable'>();
  const session=useRef<string|null>(null);
  const own=useRef<string|undefined>(undefined);
  const syncing=useRef(false);
  const pendingMedia=useRef<{tripId:string;id:string;file:{uri:string;mime:Asset['mime'];name:string}}|undefined>(undefined);
  const [cloud,setCloud]=useState<Trip[]>([]);
  const [locals,setLocals]=useState<LocalTrip[]>([]);
  const [selection,select]=useState<Selection>();
  const [slides,setSlides]=useState<Slide[]>([]);
  const [settings,setSettings]=useState(defaults);
  const [mapStyle,setMapStyle]=useState<string>();
  const [tracking,setTracking]=useState<Tracking>();
  const [pending,setPending]=useState(0);
  const [share,setShare]=useState(false);
  const [register,setRegister]=useState(false);
  const [name,setName]=useState('');
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [title,setTitle]=useState('');
  const [dayTitle,setDayTitle]=useState('');
  const [dayText,setDayText]=useState('');
  const [sphere,setSphere]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const text={color:ink};

  async function perform(task:()=>Promise<void>){
    setBusy(true);setError('');
    try{await task();}catch(issue){setError((issue as Error).message);}
    finally{setBusy(false);}
  }
  async function loadLocal(){
    if(!device)return;
    const records=JSON.parse(await device.localTrips()) as LocalTrip[];
    setLocals(records.flatMap(value=>{const parsed=tripSchema.safeParse(value.trip);return parsed.success?[{...value,trip:parsed.data}]:[];}));
  }
  async function refresh(url=base){
    if(!url)return;
    const current=session.current;
    const feed=await request<{trips:Trip[];mapStyle?:string}>(url,'/feed',current);
    if(session.current===current){setCloud(feed.trips);setMapStyle(feed.mapStyle);}
  }
  useEffect(()=>{
    if(!device)return;
    const native=device;
    void loadLocal().catch(issue=>setError(issue.message));
    if(localOnly)return;
    void (async()=>{
      const url=await native.apiBase();setBase(url);
      const token=await native.session();
      if(!token)return;
      try{
        const signedIn=await request<Account>(url,'/account',token);
        session.current=token;own.current=signedIn.id;setAccount(signedIn);await refresh(url);
      }catch(issue){
        if((issue as {status?:number}).status===401)await native.storeSession(null);
        else setError('De cloudverbinding is niet beschikbaar. Je kunt je lokale reizen openen.');
      }
    })().catch(issue=>setError(issue.message));
  },[]);
  useEffect(()=>{
    if(!device||!account)return;
    const native=device,uid=account.id;
    let active=true;
    function syncNotificationPermission(){
      void native.dayPush(uid,true,true).then(value=>{if(active)setDayPush(value);}).catch(()=>{});
    }
    syncNotificationPermission();
    const listener=AppState.addEventListener('change',state=>{if(state==='active')syncNotificationPermission();});
    return ()=>{active=false;listener.remove();};
  },[account?.id]);
  useEffect(()=>{
    if(!device||!base||!account)return;
    const native=device,uid=account.id;
    async function sync(){
      if(syncing.current||own.current!==uid||!session.current||AppState.currentState!=='active')return;
      syncing.current=true;
      const token=session.current;
      try{
        setTracking(await native.trackingState());
        const samples=JSON.parse(await native.pendingPoints(uid)) as Sample[];
        setPending(samples.length);
        const groups=new Map<string,Sample[]>();
        for(const sample of samples){
          const key=sample.tripId+':'+sample.share;
          const group=groups.get(key)??[];group.push(sample);groups.set(key,group);
        }
        for(const batch of groups.values()){
          if(own.current!==uid||session.current!==token)return;
          const first=batch[0],last=batch[batch.length-1];
          const batchId=first.point.id.slice(0,16)+'-'+last.point.id.slice(-16);
          await request(base,'/trips/'+first.tripId+'/gps',token,'POST',{batchId,trackId:'android',share:first.share,points:batch.map(item=>item.point)});
          await native.confirmPoints(uid,batch.map(item=>item.point.id));
        }
        setPending(0);
      }catch{/* SQLite keeps unconfirmed points for the next attempt. */}
      finally{syncing.current=false;}
    }
    const listener=AppState.addEventListener('change',state=>{if(state==='active')void sync();});
    const timer=setInterval(()=>void sync(),12000);
    void sync();
    return ()=>{listener.remove();clearInterval(timer);};
  },[base,account?.id]);

  async function signIn(){
    if(!device||!base)return;
    const signedIn=await request<Account>(base,'/account/'+(register?'register':'login'),null,'POST',{email:email.trim(),password,...(register?{name:name.trim()}:{})});
    if(!signedIn.session)throw new Error('De Android-sessie ontbreekt.');
    const {session:token,...profile}=signedIn;
    await device.storeSession(token);session.current=token;own.current=profile.id;setAccount(profile);setPassword('');await refresh();
  }
  async function signOut(){
    if(!device)return;
    if(tracking?.trip)await device.controlTracking('stop');
    const token=session.current;
    own.current=undefined;session.current=null;await device.storeSession(null);
    setAccount(undefined);setDayPush(undefined);setTracking(undefined);setCloud([]);select(undefined);setSlides([]);
    if(token)await request(base,'/account',token,'DELETE').catch(()=>{});
  }
  async function toggleDayPush(){
    if(!device||!account)return;
    const enable=dayPush!=='on';
    if(enable&&Platform.OS==='android'&&Number(Platform.Version)>=33){
      const permission=await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if(permission!==PermissionsAndroid.RESULTS.GRANTED)throw new Error('Sta meldingen toe in de Android-instellingen.');
    }
    const updated=await device.dayPush(account.id,enable,false);
    setDayPush(updated);
    if(enable&&updated!=='on')throw new Error('Zet het meldingskanaal Nieuwe reisdagen aan in de Android-instellingen.');
  }
  async function createTrip(){
    if(!device||!account||!title.trim())return;
    const result=await request<Trip>(base,'/trips',session.current,'POST',{id:await device.uuid(),ownerId:account.id,title:title.trim(),description:'',location:'',
      timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',status:'planned',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner'}],days:[]});
    setTitle('');select({trip:result});await refresh();
  }
  async function addDay(withMedia:boolean){
    if(!device||!selection||!account||!dayTitle.trim())return;
    const before=selection.trip;
    const media:Asset[]=[];
    if(withMedia){
      let upload=pendingMedia.current?.tripId===before.id?pendingMedia.current:undefined;
      if(!upload){
        const file=await device.selectMedia();
        if(!file)return;
        upload={tripId:before.id,id:await device.uuid(),file};pendingMedia.current=upload;
      }
      const {id,file}=upload;
      await device.uploadMedia(before.id,id,file.uri);
      const video=file.mime==='video/mp4';
      media.push({id,mime:file.mime,caption:file.name,type:video?(sphere?'video360':'video'):(sphere?'photo360':'photo'),status:'processing'});
    }
    const day={id:await device.uuid(),title:dayTitle.trim(),description:dayText,published:false,revision:1,routes:[],
      date:new Intl.DateTimeFormat('sv-SE',{timeZone:before.timeZone}).format(new Date()),
      activities:media.length?[{id:await device.uuid(),authorId:account.id,title:dayTitle.trim(),description:'',media}]:[]};
    const trip=await request<Trip>(base,'/trips/'+before.id,session.current,'PUT',{...before,days:[...before.days,day]});
    pendingMedia.current=undefined;select({trip});setDayTitle('');setDayText('');await refresh();
  }
  async function publish(dayId?:string){
    if(!selection||!account)return;
    const latest=await request<Trip>(base,'/trips/'+selection.trip.id,session.current);
    const draft=dayId?{...latest,days:latest.days.map(day=>day.id===dayId?{...day,published:!day.published}:day)}:{...latest,published:!latest.published};
    select({trip:await request<Trip>(base,'/trips/'+latest.id,session.current,'PUT',draft)});
    await refresh();
  }
  async function track(){
    if(!device||!account||!selection||Platform.OS!=='android')return;
    const result=await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION]);
    const granted=PermissionsAndroid.RESULTS.GRANTED;
    if(result[PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION]!==granted&&result[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]!==granted)throw new Error('Geef Travel360 locatietoegang om GPS-opname te starten.');
    if(Number(Platform.Version)>=33&&await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)!==granted)throw new Error('Sta meldingen toe om de GPS-opname te kunnen zien en stoppen.');
    await device.startTracking(account.id,selection.trip.id,share);
    setTracking({trip:selection.trip.id,paused:false});
  }
  function resolveMedia(tripId:string,id:string){
    if(selection?.local){
      const asset=tripAssets(selection.trip).find(item=>item.id===id);
      return asset?'file://'+selection.local.directory+'/media/'+id+'.'+ext[asset.mime]:undefined;
    }
    return base+'/trips/'+tripId+'/assets/'+id;
  }
  const button=(label:string,press:()=>void,disabled=busy)=><Pressable accessibilityRole="button" disabled={disabled} onPress={press} style={[styles.button,{backgroundColor:panel,opacity:disabled?.5:1}]}><Text style={text}>{label}</Text></Pressable>;
  const input=(label:string,value:string,set:(next:string)=>void,secure=false)=><TextInput accessibilityLabel={label} placeholder={label} placeholderTextColor={dark?'#aaa':'#555'} value={value} onChangeText={set} secureTextEntry={secure} style={[styles.input,{backgroundColor:panel,color:ink}]}/>;

  return <SafeAreaView style={{flex:1,backgroundColor:paper}}><StatusBar barStyle={dark?'light-content':'dark-content'}/>
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      {close&&button('Terug naar website',close)}
      <Text style={[styles.title,text]}>Travel360</Text>
      {!!error&&<Text accessibilityRole="alert" style={text}>{error}</Text>}
      {busy&&<Text accessibilityLiveRegion="polite" style={text}>Even geduld…</Text>}
      {!device&&<Text style={text}>De native reisbibliotheek en GPS zijn beschikbaar op Android.</Text>}
      {device&&selection?<>
        {button('Terug naar reizen',()=>{select(undefined);setError('');})}
        <Text style={[styles.title,text]}>{selection.trip.title}</Text><Text style={text}>{selection.trip.description}</Text>
        {button('Verhaal afspelen',()=>setSlides(story(selection.trip,260)))}
        {selection.trip.days.map((day,index)=><View key={day.id} style={[styles.card,{backgroundColor:panel}]}><Text style={[styles.heading,text]}>Dag {index+1} · {day.title}</Text><Text style={text}>{day.description}</Text>
          {button('Bekijk deze dag',()=>setSlides(story(selection.trip,260,new Set([day.id]))))}
          {!selection.local&&canManage(selection.trip,account?.id)&&button(day.published?'Dag terug naar concept':'Dag publiceren',()=>void perform(()=>publish(day.id)))}</View>)}
        {selection.local?button('Lokale kopie verwijderen',()=>Alert.alert('Lokale kopie verwijderen?','De reis verdwijnt uit de bibliotheek op dit apparaat.',[
          {text:'Annuleren',style:'cancel'},{text:'Verwijderen',style:'destructive',onPress:()=>void perform(async()=>{await device.deleteLocal(selection.local!.key);select(undefined);await loadLocal();})},
        ])):account&&<>
          {canManage(selection.trip,account.id)&&button(selection.trip.published?'Reis terug naar concept':'Reis publiceren',()=>void perform(()=>publish()))}
          {canManage(selection.trip,account.id)&&button('Download naar bibliotheek',()=>void perform(async()=>{const record=localRecord(await device.downloadTrip(selection.trip.id));await loadLocal();select({trip:record.trip,local:record});}))}
          {tripRole(selection.trip,account.id)&&<>
            <Text style={[styles.heading,text]}>GPS-opname</Text><Text style={text}>{pending?`${pending} punten wachten op synchronisatie`:'GPS-punten worden bij de volgende verbinding gesynchroniseerd.'}</Text>
            {tracking?.trip?tracking.trip===selection.trip.id?<>
              {button(tracking.paused?'Opname hervatten':'Opname pauzeren',()=>void perform(async()=>{await device.controlTracking(tracking.paused?'resume':'pause');setTracking({...tracking,paused:!tracking.paused});}))}
              {button('Opname stoppen',()=>void perform(async()=>{await device.controlTracking('stop');setTracking(undefined);}))}
            </>:<Text style={text}>Er loopt een opname voor een andere reis.</Text>:<>
              <View style={styles.inline}><Switch accessibilityLabel="GPS-spoor delen met reisgenoten" value={share} onValueChange={setShare}/><Text style={text}>GPS-spoor delen met reisgenoten</Text></View>
              {button('GPS-opname starten',()=>void perform(track))}
            </>}
          </>}
          {canManage(selection.trip,account.id)&&<><Text style={[styles.heading,text]}>Conceptdag toevoegen</Text>
            {input('Dagnaam',dayTitle,setDayTitle)}{input('Dagtekst',dayText,setDayText)}
            <View style={styles.inline}><Switch accessibilityLabel="360°-media" value={sphere} onValueChange={setSphere}/><Text style={text}>360°-media</Text></View>
            {button('Bewaar conceptdag',()=>void perform(()=>addDay(false)),busy||!dayTitle.trim())}
            {button('Kies media en bewaar conceptdag',()=>void perform(()=>addDay(true)),busy||!dayTitle.trim())}
          </>}
        </>}
      </>:device&&<>
        {!localOnly&&(account?<>
          <Text style={text}>{account.name}</Text>
          {button('Reizen vernieuwen',()=>void perform(()=>refresh()))}
          {(dayPush==='on'||dayPush==='off')&&button(dayPush==='on'?'Pushmeldingen voor reisdagen uitzetten':'Pushmeldingen voor reisdagen aanzetten',()=>void perform(toggleDayPush),busy)}
          {button('Uitloggen',()=>void perform(signOut))}
          <Text style={[styles.heading,text]}>Nieuwe reis</Text>{input('Reisnaam',title,setTitle)}{button('Privéreis aanmaken',()=>void perform(createTrip),busy||!title.trim())}
          <Text style={[styles.heading,text]}>Gedeelde reizen</Text>
          {cloud.map(trip=><React.Fragment key={trip.id}>{button(trip.title,()=>void perform(async()=>select({trip:await request<Trip>(base,'/trips/'+trip.id,session.current)})))}</React.Fragment>)}
        </>:<>
          <Text style={[styles.heading,text]}>{register?'Account maken':'Inloggen'}</Text>
          {register&&input('Naam',name,setName)}{input('E-mailadres',email,setEmail)}{input('Wachtwoord',password,setPassword,true)}
          {button(register?'Registreren':'Inloggen',()=>void perform(signIn),busy||!base||!email.trim()||!password)}
          {button(register?'Ik heb al een account':'Account maken',()=>setRegister(!register))}
          {button('Link voor wachtwoordherstel aanvragen',()=>void perform(async()=>{await request(base,'/account/recovery',null,'POST',{email:email.trim()});Alert.alert('Wachtwoordherstel','Als het account bestaat, ontvang je een herstellink.');}),busy||!base||!email.trim())}
        </>)}
        <Text style={[styles.heading,text]}>Lokale bibliotheek</Text>
        {button('Lokaal reisbestand openen',()=>void perform(async()=>{const raw=await device.openLocal();if(raw){const record=localRecord(raw);await loadLocal();select({trip:record.trip,local:record});}}))}
        {locals.map(item=><React.Fragment key={item.key}>{button(item.trip.title,()=>select({trip:item.trip,local:item}))}</React.Fragment>)}
      </>}
    </ScrollView>
    {!!slides.length&&<NativePlayer slides={slides} resolve={resolveMedia} token={selection?.local?undefined:session.current??undefined} mapStyle={selection?.local?undefined:mapStyle} settings={settings} change={setSettings} close={()=>setSlides([])} progress={(slide,done)=>{
      if(!selection?.local&&session.current&&slide.dayId)void request(base,'/progress',session.current,'POST',{tripId:slide.tripId,dayId:slide.dayId,slideId:slide.id,complete:done}).catch(()=>{});
    }}/>}
  </SafeAreaView>;
}

const styles=StyleSheet.create({
  content:{padding:22,gap:12},title:{fontSize:32,fontWeight:'700'},heading:{fontSize:20,fontWeight:'600'},
  button:{paddingHorizontal:14,paddingVertical:12,borderRadius:12,minHeight:44,justifyContent:'center',alignSelf:'flex-start'},
  input:{padding:12,borderRadius:10,minHeight:44},card:{padding:14,borderRadius:16,gap:8},inline:{flexDirection:'row',alignItems:'center',gap:10},
});
