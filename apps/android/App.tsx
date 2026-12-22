import React,{useEffect,useMemo,useRef,useState} from 'react';
import {Alert,BackHandler,Linking,NativeModules,PermissionsAndroid,Platform,Pressable,StyleSheet,Text,View} from 'react-native';
import {SafeAreaProvider,SafeAreaView,useSafeAreaInsets} from 'react-native-safe-area-context';
import {WebView,type WebViewMessageEvent} from 'react-native-webview';
import {TravelApp} from './TravelApp';

const device=NativeModules.TravelDevice;
function Website(){
  const [origin,setOrigin]=useState(''),[offline,setOffline]=useState(false),[busy,setBusy]=useState(false);
  const web=useRef<WebView<{}>>(null);
  const canGoBack=useRef(false);
  const readyTrips=useRef(new Set<string>());
  const source=useMemo(()=>({uri:origin+'/'}),[origin]);
  const insets=useSafeAreaInsets();
  const insetScript='window.travel360NativeCast=true;window.travel360NativeUpdater=true;window.travel360NetworkType??="unknown-native";document.documentElement.style.setProperty("--native-inset-bottom","'+insets.bottom+'px");true;';
  useEffect(()=>{web.current?.injectJavaScript(insetScript);},[insetScript]);
  useEffect(()=>{
    const back=BackHandler.addEventListener('hardwareBackPress',()=>{if(offline){setOffline(false);return true;}if(canGoBack.current){web.current?.goBack();return true;}return false;});
    return ()=>back.remove();
  },[offline]);
  useEffect(()=>{void device.apiBase().then((url:string)=>setOrigin(new URL(url).origin));},[]);
  useEffect(()=>{
    if(!origin)return;
    let active=true;
    const publish=()=>void device.trackingState().then((state:{trip?:string;paused:boolean;networkType?:string;nextUploadAt?:number;lastUploadAt?:number;awaitingFirst?:boolean})=>{
      if(active)web.current?.injectJavaScript('window.dispatchEvent(new CustomEvent("travel360-tracking",{detail:'+JSON.stringify(state)+'}));var networkType='+JSON.stringify(state.networkType??'unknown-native')+';if(window.travel360NetworkType!==networkType){window.travel360NetworkType=networkType;window.dispatchEvent(new Event("travel360-network"));}true;');
    }).catch(()=>{});
    publish();const timer=setInterval(publish,2500);
    return ()=>{active=false;clearInterval(timer);};
  },[origin]);
  async function message(event:WebViewMessageEvent){
    // Android WebView may report the sender's origin rather than the whole page URL.
    try{if(!origin||new URL(event.nativeEvent.url).origin!==origin)return;}catch{return;}
    let ownsBusy=false;
    try{
      const data=JSON.parse(event.nativeEvent.data);
      if(data.type==='cast'&&typeof data.id==='string'&&typeof data.action==='string'){
        let result:unknown,error:string|undefined;
        try{result=await device.cast(data.action,typeof data.value==='string'?data.value:'');}
        catch(failure){error=(failure as Error).message;}
        web.current?.injectJavaScript('window.dispatchEvent(new CustomEvent("travel360-cast",{detail:'+JSON.stringify({id:data.id,result,error})+'}));true;');
        return;
      }
      if(data.type==='check-update'){device.checkUpdate();return;}
      if(data.type==='export-mp4'&&typeof data.trip==='string'){
        try{await device.syncWebSession();const saved=await device.exportMovie(data.trip,typeof data.title==='string'?data.title:'Travel360',typeof data.yaw==='string'?data.yaw:'');if(saved)Alert.alert('MP4 opgeslagen','De reisfilm staat op de gekozen locatie.');}
        catch(error){Alert.alert('MP4 exporteren',(error as Error).message);}
        return;
      }
      if(data.type==='library'){setOffline(true);return;}
      if(data.type==='logout'){await device.controlTracking('stop');await device.storeSession(null);return;}
      if(data.type==='account'){void device.syncWebSession().then((uid:string)=>device.dayPush(uid,true,true)).catch(()=>{});return;}
      if(data.type==='gps-accuracy'){await device.trackingAccuracy(data.trip);return;}
      if(data.type==='gps-background-settings'){await Linking.openSettings();return;}
      if(data.type==='gps-stop'||data.type==='gps-pause'||data.type==='gps-resume'){await device.controlTracking(data.type.slice(4));return;}
      if(data.type==='gps-ready'){if(typeof data.trip==='string'){readyTrips.current.add(data.trip);await device.readyTracking(data.trip);}return;}
      if(busy||!['download','gps-start','gps-start-pending'].includes(data.type))return;
      if(typeof data.trip!=='string'||!/^([A-Za-z0-9][A-Za-z0-9_-]{0,35})$/.test(data.trip))return;
      ownsBusy=true;setBusy(true);
      const uid=await device.syncWebSession();
      if(data.type==='download'){
        await device.downloadTrip(data.trip);setOffline(true);
        Alert.alert('Reis opgeslagen','Je kunt deze reis nu offline openen in de app.');
      }else{
        const allowed=await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION]);
        if(allowed[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]!==PermissionsAndroid.RESULTS.GRANTED)throw new Error('Locatiemachtiging is nodig om GPS op te nemen.');
        if(Number(Platform.Version)>=33&&await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)!==PermissionsAndroid.RESULTS.GRANTED)throw new Error('Sta meldingen toe om de GPS-opname te kunnen stoppen.');
        if(data.type==='gps-start-pending'&&!readyTrips.current.has(data.trip))await device.startTrackingPending(uid,data.trip,true);
        else await device.startTracking(uid,data.trip,true);
        if(Number(Platform.Version)>=29&&!await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_BACKGROUND_LOCATION)){
          Alert.alert('GPS gestart','Om de route ook na procesherstel te blijven opnemen, kies bij locatiemachtiging ‘Altijd toestaan’.',[
            {text:'Later',style:'cancel'},{text:'Instellingen',onPress:()=>void Linking.openSettings()}]);
        }else Alert.alert('GPS gestart','Je kunt pauzeren of stoppen via de permanente melding.');
      }
    }catch(error){Alert.alert('Travel360',(error as Error).message);}
    finally{if(ownsBusy)setBusy(false);}
  }
  return <SafeAreaView style={styles.root} edges={offline?['top','left','right','bottom']:['top','left','right']}>
    <View style={[styles.root,offline&&styles.hidden]}>
      <View style={styles.header}><Text style={styles.title}>Travel360</Text><Pressable onPress={()=>web.current?.injectJavaScript('window.dispatchEvent(new Event("travel360-library"));true;')}><Text style={styles.link}>Offline reizen</Text></Pressable></View>
      {busy&&<Text style={styles.status}>Bezig met voorbereiden…</Text>}
      {!!origin&&<WebView<{}> ref={web} style={styles.web} containerStyle={styles.web} onLoadEnd={()=>web.current?.injectJavaScript(insetScript)} injectedJavaScriptBeforeContentLoaded={insetScript} source={source} onMessage={message} sharedCookiesEnabled domStorageEnabled javaScriptEnabled mediaPlaybackRequiresUserAction={false}
        originWhitelist={[origin]} onNavigationStateChange={state=>{canGoBack.current=state.canGoBack;}} onShouldStartLoadWithRequest={request=>{
          try{if(new URL(request.url).origin===origin)return true;}catch{}
          if(request.url.startsWith('https://'))void Linking.openURL(request.url);return false;
        }} renderError={()=> <View style={styles.status}><Text>Website tijdelijk onbereikbaar.</Text><Pressable onPress={()=>web.current?.reload()}><Text style={styles.link}>Opnieuw proberen</Text></Pressable><Pressable onPress={()=>setOffline(true)}><Text style={styles.link}>Offline reizen openen</Text></Pressable></View>}/>}
    </View>
    {offline&&<TravelApp localOnly close={()=>setOffline(false)}/>}
  </SafeAreaView>;
}
function App(){return <SafeAreaProvider>{Platform.OS==='android'&&device?<Website/>:<TravelApp/>}</SafeAreaProvider>;}
const styles=StyleSheet.create({root:{flex:1,backgroundColor:'#fff'},web:{flex:1,minHeight:0,backgroundColor:'#fff'},hidden:{display:'none'},header:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',paddingHorizontal:16,paddingVertical:9},title:{fontSize:17,fontWeight:'600',color:'#151515'},link:{color:'#305344',fontWeight:'600',padding:8},status:{padding:16,color:'#262626'}});
export default App;
