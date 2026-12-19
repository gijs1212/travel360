import React,{useEffect,useRef,useState} from 'react';
import {Alert,BackHandler,Linking,NativeModules,PermissionsAndroid,Platform,Pressable,StyleSheet,Text,View} from 'react-native';
import {SafeAreaProvider,SafeAreaView} from 'react-native-safe-area-context';
import {WebView,type WebViewMessageEvent} from 'react-native-webview';
import {TravelApp} from './TravelApp';

const device=NativeModules.TravelDevice;
function Website(){
  const [origin,setOrigin]=useState(''),[offline,setOffline]=useState(false),[busy,setBusy]=useState(false);
  const web=useRef<WebView<{}>>(null);
  const canGoBack=useRef(false);
  useEffect(()=>{
    const back=BackHandler.addEventListener('hardwareBackPress',()=>{if(offline){setOffline(false);return true;}if(canGoBack.current){web.current?.goBack();return true;}return false;});
    return ()=>back.remove();
  },[offline]);
  useEffect(()=>{void device.apiBase().then((url:string)=>setOrigin(new URL(url).origin));},[]);
  async function message(event:WebViewMessageEvent){
    if(!origin||!event.nativeEvent.url.startsWith(origin+'/')||busy)return;
    try{
      const data=JSON.parse(event.nativeEvent.data);
      if(data.type==='library'){setOffline(true);return;}
      if(data.type==='logout'){await device.controlTracking('stop');await device.storeSession(null);return;}
      if(data.type==='account'){void device.syncWebSession().then((uid:string)=>device.dayPush(uid,true,true)).catch(()=>{});return;}
      if(data.type==='gps-stop'||data.type==='gps-pause'||data.type==='gps-resume'){await device.controlTracking(data.type.slice(4));return;}
      if(data.type!=='download'&&data.type!=='gps-start')return;
      if(typeof data.trip!=='string'||!/^([A-Za-z0-9][A-Za-z0-9_-]{0,35})$/.test(data.trip))return;
      setBusy(true);
      const uid=await device.syncWebSession();
      if(data.type==='download'){
        await device.downloadTrip(data.trip);setOffline(true);
        Alert.alert('Reis opgeslagen','Je kunt deze reis nu offline openen in de app.');
      }else{
        const allowed=await PermissionsAndroid.requestMultiple([PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION]);
        if(allowed[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION]!==PermissionsAndroid.RESULTS.GRANTED)throw new Error('Locatiemachtiging is nodig om GPS op te nemen.');
        if(Number(Platform.Version)>=33&&await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)!==PermissionsAndroid.RESULTS.GRANTED)throw new Error('Sta meldingen toe om de GPS-opname te kunnen stoppen.');
        await device.startTracking(uid,data.trip,true);
        Alert.alert('GPS gestart','Je locatie wordt gedeeld zolang de GPS-opname actief is. Je kunt pauzeren of stoppen via de permanente melding.');
      }
    }catch(error){Alert.alert('Travel360',(error as Error).message);}
    finally{setBusy(false);}
  }
  return <SafeAreaView style={styles.root}>
    <View style={[styles.root,offline&&styles.hidden]}>
      <View style={styles.header}><Text style={styles.title}>Travel360</Text><Pressable onPress={()=>setOffline(true)}><Text style={styles.link}>Offline reizen</Text></Pressable></View>
      {busy&&<Text style={styles.status}>Bezig met voorbereiden…</Text>}
      {!!origin&&<WebView<{}> ref={web} source={{uri:origin+'/'}} onMessage={message} sharedCookiesEnabled domStorageEnabled javaScriptEnabled
        originWhitelist={[origin]} onNavigationStateChange={state=>{canGoBack.current=state.canGoBack;}} onShouldStartLoadWithRequest={request=>{
          try{if(new URL(request.url).origin===origin)return true;}catch{}
          if(request.url.startsWith('https://'))void Linking.openURL(request.url);return false;
        }} renderError={()=> <View style={styles.status}><Text>Website tijdelijk onbereikbaar.</Text><Pressable onPress={()=>web.current?.reload()}><Text style={styles.link}>Opnieuw proberen</Text></Pressable><Pressable onPress={()=>setOffline(true)}><Text style={styles.link}>Offline reizen openen</Text></Pressable></View>}/>}
    </View>
    {offline&&<TravelApp localOnly close={()=>setOffline(false)}/>}
  </SafeAreaView>;
}
function App(){return <SafeAreaProvider>{Platform.OS==='android'&&device?<Website/>:<TravelApp/>}</SafeAreaProvider>;}
const styles=StyleSheet.create({root:{flex:1,backgroundColor:'#fff'},hidden:{display:'none'},header:{flexDirection:'row',justifyContent:'space-between',alignItems:'center',paddingHorizontal:16,paddingVertical:9},title:{fontSize:17,fontWeight:'600',color:'#151515'},link:{color:'#305344',fontWeight:'600',padding:8},status:{padding:16,color:'#262626'}});
export default App;
