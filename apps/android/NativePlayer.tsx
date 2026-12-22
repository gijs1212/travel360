import React,{useEffect,useRef,useState} from 'react';
import {AccessibilityInfo,AppState,Image,Modal,Pressable,requireNativeComponent,StyleSheet,Text,View,type ViewProps} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Camera,GeoJSONSource,Layer,Map as MapView} from '@maplibre/maplibre-react-native';
import {defaultRotationSpeed,duration,rotationSpeeds,type Settings,type Slide} from '../../packages/story';
import {defaultMapStyle} from '../../packages/maps';
import type {Asset,Route} from '../../packages/domain';

type MediaProps=ViewProps&{
  mediaUrl:string;mediaType:Asset['type'];sessionToken?:string;playing:boolean;phase:number;
  onTravelMediaReady?:()=>void;onTravelMediaError?:()=>void;onTravelMediaEnded?:()=>void;
  onTravelMediaTouchStart?:()=>void;onTravelMediaTouchEnd?:()=>void;
};
const Media=requireNativeComponent<MediaProps>('TravelMedia');
const isMovie=(slide:Slide)=>slide.kind==='asset'&&slide.asset.type.startsWith('video');
const now=()=>((globalThis as typeof globalThis&{performance?:{now:()=>number}}).performance?.now()??Date.now());

function RouteMap({routes,mapStyle,fraction}:{routes:Route[];mapStyle?:string;fraction:number}){
  const [failed,setFailed]=useState(false);
  const index=Math.max(0,Math.min(routes.length-1,Math.floor(fraction*routes.length)));
  const current=routes[index];
  const local=Math.min(1,fraction*routes.length-index);
  const points=current.points;
  const cursor=local*(points.length-1);
  const step=Math.min(points.length-2,Math.floor(cursor));
  const [a,b]=points.slice(step,step+2);
  const distance=b[0]-a[0];
  const delta=distance>180?distance-360:distance< -180?distance+360:distance;
  const longitude=((a[0]+delta*(cursor-step)+540)%360)-180;
  const latitude=a[1]+(b[1]-a[1])*(cursor-step);
  const end=points.at(-1)??points[0];
  const span=Math.max(Math.min(Math.abs(end[0]-points[0][0]),360-Math.abs(end[0]-points[0][0])),Math.abs(end[1]-points[0][1]),.01);
  const zoom=Math.min(14,Math.max(2,Math.log2(250/span)));
  const name={walk:'Wandelen',bike:'Fietsen',car:'Auto',train:'Trein',plane:'Vliegtuig',boat:'Boot',other:'Overig'}[current.mode];
  return <View style={styles.route}>
    {!failed?<MapView style={StyleSheet.absoluteFill} mapStyle={mapStyle||defaultMapStyle} onDidFailLoadingMap={()=>setFailed(true)}>
      <Camera center={[longitude,latitude]} zoom={zoom}/>
      <GeoJSONSource id="trail" data={{type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[...points.slice(0,step+1),[longitude,latitude]]}}}>
        <Layer id="trail-line" type="line" paint={{'line-color':'#265f52','line-width':4}}/>
      </GeoJSONSource>
      <GeoJSONSource id="vehicle" data={{type:'Feature',properties:{},geometry:{type:'Point',coordinates:[longitude,latitude]}}}>
        <Layer id="vehicle-dot" type="circle" paint={{'circle-color':'#dceab7','circle-radius':9,'circle-stroke-width':2,'circle-stroke-color':'#27483c'}}/>
      </GeoJSONSource>
    </MapView>:<><Text style={styles.text}>Route zonder kaarttegels</Text><Text style={styles.secondary}>{a[1].toFixed(3)}, {a[0].toFixed(3)} → {end[1].toFixed(3)}, {end[0].toFixed(3)}</Text></>}
    <Text style={styles.source}>{name} · {current.source==='estimated'?'Geschat':'Opgenomen'}</Text>
  </View>;
}

export function NativePlayer({slides,resolve,token,mapStyle,settings,change,close,progress,initial=0}:{
  slides:Slide[];resolve:(tripId:string,id:string)=>string|undefined;token?:string;mapStyle?:string;settings:Settings;change:(next:Settings)=>void;
  close:()=>void;progress:(slide:Slide,done:boolean)=>void;initial?:number;
}){
  const insets=useSafeAreaInsets();
  const [index,setIndex]=useState(initial);
  const [ready,setReady]=useState(false);
  const [videoEnded,setVideoEnded]=useState(false);
  const [error,setError]=useState(false);
  const [paused,setPaused]=useState(false);
  const [interacting,setInteracting]=useState(false);
  const [menu,setMenu]=useState(false);
  const [chapters,setChapters]=useState(false);
  const [awake,setAwake]=useState(true);
  const [reduce,setReduce]=useState(false);
  const [fraction,setFraction]=useState(0);
  const elapsed=useRef(0);
  const rotation=useRef(0);
  const finished=index>=slides.length;
  const slide=slides[Math.min(index,slides.length-1)];
  const assetUrl=slide?.kind==='asset'?resolve(slide.tripId,slide.asset.id):undefined;
  const coverUrl=slide?.kind==='cover'&&slide.image?resolve(slide.tripId,slide.image):undefined;
  const moving=awake&&!paused&&!interacting&&!menu&&!chapters&&!error;
  const timer=slide&&duration(slide,settings,reduce);
  const turning=slide?.kind==='asset'&&slide.asset.type==='photo360'&&!reduce;
  const speed=settings.rotationDegreesPerSecond??defaultRotationSpeed;
  const slower=rotationSpeeds.filter(value=>value<speed).at(-1);
  const faster=rotationSpeeds.find(value=>value>speed);
  const video=slide&&isMovie(slide);
  function go(next:number,mark=false){
    if(mark&&slide)progress(slide,true);
    elapsed.current=0;rotation.current=0;setFraction(0);setVideoEnded(false);setReady(false);setError(false);setInteracting(false);setMenu(false);setChapters(false);
    setIndex(value=>next>=0?next:value);
  }
  useEffect(()=>{
    if(!finished&&slide)progress(slide,false);
    if(!finished&&(slide.kind==='route'||slide.kind==='places'||slide.kind==='text'||(slide.kind==='cover'&&!coverUrl)))setReady(true);
  },[index]);
  useEffect(()=>{
    const subscription=AppState.addEventListener('change',state=>setAwake(state==='active'));
    const accessibility=AccessibilityInfo.addEventListener('reduceMotionChanged',setReduce);
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduce);
    return ()=>{subscription.remove();accessibility.remove();};
  },[]);
  useEffect(()=>{
    if(!timer||!moving||!ready||finished)return;
    let last=now();
    const interval=setInterval(()=>{
      const current=now();
      if(turning&&rotation.current===1){clearInterval(interval);go(index+1,true);return;}
      const step=Math.max(0,current-last);last=current;
      elapsed.current+=step;
      if(turning)rotation.current=Math.min(1,rotation.current+step/timer);
      const next=turning?rotation.current:Math.min(1,elapsed.current/timer);
      setFraction(next);
      if(next===1&&!turning){clearInterval(interval);go(index+1,true);}
    },turning?30:60);
    return ()=>clearInterval(interval);
  },[timer,moving,ready,finished,index,turning]);
  useEffect(()=>{
    if(!videoEnded||!moving||!settings.autoplay||finished)return;
    const timeout=setTimeout(()=>go(index+1),1000);
    return ()=>clearTimeout(timeout);
  },[videoEnded,moving,settings.autoplay,finished,index]);
  const headers=token&&!((assetUrl??coverUrl)?.startsWith('file:'))?{Authorization:'Bearer '+token,'X-Travel360-Native':'1'}:undefined;

  return <Modal visible animationType="fade" onRequestClose={close} statusBarTranslucent={false}><View style={styles.shell}>
    <View style={styles.toolbar}><Key label="Sluiten" value="×" onPress={close}/><View accessibilityRole="progressbar" accessibilityLabel="Verhaalvoortgang" style={styles.progress}><View style={[styles.fill,{width:`${Math.min(100,(index+1)/slides.length*100)}%`}]}/></View>
      <Key label="Hoofdstukken" value="☷" onPress={()=>{setChapters(value=>!value);setMenu(false);}}/><Key label="Timer" value="◷" onPress={()=>{setMenu(value=>!value);setChapters(false);}}/></View>
    {menu&&<View style={styles.options}><Option label={'Automatisch afspelen: '+(settings.autoplay?'aan':'uit')} onPress={()=>change({...settings,autoplay:!settings.autoplay})}/>
      <View style={styles.toolbar}><Key label="Kortere fotoduur" value="−" onPress={()=>change({...settings,photoSeconds:Math.max(2,settings.photoSeconds-1)})}/><Text style={styles.text}>{settings.photoSeconds} seconden</Text><Key label="Langere fotoduur" value="+" onPress={()=>change({...settings,photoSeconds:Math.min(60,settings.photoSeconds+1)})}/></View>
      <Text style={styles.text}>Draaisnelheid 360°-foto’s</Text>
      <View style={styles.toolbar}>
        <Key label="Langzamer draaien" value="−" disabled={slower===undefined} onPress={()=>change({...settings,rotationDegreesPerSecond:slower})}/>
        <Text style={styles.secondary}>{speed?`${speed}°/s · ${Math.round(360/speed)} s per ronde`:'Handmatig'}</Text>
        <Key label="Sneller draaien" value="+" disabled={faster===undefined} onPress={()=>change({...settings,rotationDegreesPerSecond:faster})}/>
      </View>
      <View style={styles.toolbar}>{(['slow','normal','fast','manual'] as const).map(mode=><Option selected={mode===settings.reading} key={mode} label={{slow:'Langzaam',normal:'Normaal',fast:'Snel',manual:'Handmatig'}[mode]} onPress={()=>change({...settings,reading:mode})}/>)}</View>
    </View>}
    {chapters&&<View style={styles.options}>{slides.flatMap((item,i)=>item.kind==='cover'?[<Option key={item.tripId+item.id} label={item.title+' · '+item.subtitle} onPress={()=>go(i)}/>]:[])}</View>}
    <View style={styles.viewer} key={slide?.id}>
      {finished?<><Text style={styles.coverTitle}>Je bent helemaal bij.</Text><Option label="Terug naar reizen" onPress={close}/></>:
        <>
          {slide.kind==='cover'&&<>{coverUrl&&<Image source={{uri:coverUrl,headers}} resizeMode="cover" style={styles.cover} onLoad={()=>setReady(true)} onError={()=>setReady(true)}/>}
            <Text style={styles.coverTitle}>{slide.title}</Text><Text style={styles.secondary}>{slide.subtitle}</Text></>}
          {slide.kind==='text'&&<View style={styles.textCard}><Text style={styles.title}>{slide.title}</Text><Text style={styles.text}>{slide.text}</Text></View>}
          {slide.kind==='places'&&<View style={styles.textCard}><Text style={styles.title}>{slide.title}</Text><Text style={styles.text}>{slide.places.length} op de webkaart</Text></View>}
          {slide.kind==='route'&&<RouteMap routes={slide.routes} mapStyle={mapStyle} fraction={reduce||!settings.autoplay?1:fraction}/>}
          {slide.kind==='asset'&&assetUrl&&<>{slide.asset.type==='photo'?<Image accessibilityLabel={slide.asset.caption||slide.title} source={{uri:assetUrl,headers}} resizeMode="contain" style={styles.image} onLoad={()=>setReady(true)} onError={()=>setError(true)}/>:
            <Media mediaUrl={assetUrl} mediaType={slide.asset.type} sessionToken={headers?token:undefined} style={styles.image}
              playing={!!video&&!videoEnded&&moving&&settings.autoplay} phase={turning?rotation.current:0} onTravelMediaReady={()=>setReady(true)} onTravelMediaError={()=>setError(true)}
              onTravelMediaEnded={()=>{progress(slide,true);setVideoEnded(true);}}
              onTravelMediaTouchStart={()=>setInteracting(true)} onTravelMediaTouchEnd={()=>setInteracting(false)}/>}
            {!!slide.asset.caption&&<Text style={styles.caption}>{slide.asset.caption}</Text>}</>}
          {error&&<View style={styles.options}><Text style={styles.text}>Dit onderdeel kon niet worden geladen.</Text><Option label="Terug" onPress={close}/></View>}
          {!error&&!ready&&<Text accessibilityLabel="Laden" style={styles.loading}>•</Text>}
        </>}
    </View>
    {!finished&&<View style={[styles.controls,{paddingBottom:Math.max(28,insets.bottom+18)}]}>
      <Key label="Vorige dia" value="‹" onPress={()=>index>0&&go(index-1)}/>
      <Key label={paused?'Hervatten':'Pauzeren'} value={paused?'▶':'Ⅱ'} onPress={()=>setPaused(!paused)}/>
      <Key label="Volgende dia" value="›" onPress={()=>go(index+1,true)}/>
    </View>}
  </View></Modal>;
}
function Key({label,value,onPress,disabled=false}:{label:string;value:string;onPress:()=>void;disabled?:boolean}){
  return <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}} disabled={disabled} onPress={onPress} style={styles.key}><Text style={[styles.keyText,disabled&&{opacity:.35}]}>{value}</Text></Pressable>;
}
function Option({label,onPress,selected}:{label:string;onPress:()=>void;selected?:boolean}){
  return <Pressable accessibilityRole="button" accessibilityState={{selected:!!selected}} style={[styles.option,selected&&styles.selected]} onPress={onPress}><Text style={styles.secondary}>{label}</Text></Pressable>;
}
const styles=StyleSheet.create({
  shell:{flex:1,backgroundColor:'#141f19',paddingHorizontal:14,paddingTop:14},
  toolbar:{flexDirection:'row',alignItems:'center',justifyContent:'center',gap:6},
  progress:{height:3,flex:1,backgroundColor:'#486155',borderRadius:3},
  fill:{height:3,backgroundColor:'#e0ebc3',borderRadius:3},
  key:{minWidth:48,minHeight:48,alignItems:'center',justifyContent:'center'},
  keyText:{color:'#fff',fontSize:25},
  options:{padding:10,borderRadius:12,backgroundColor:'#293b31',gap:6},
  option:{alignSelf:'flex-start',paddingHorizontal:7,paddingVertical:7,borderRadius:6},
  selected:{backgroundColor:'#506b5b'},
  viewer:{overflow:'hidden',borderRadius:14,flex:1,alignItems:'center',justifyContent:'center',marginVertical:8,backgroundColor:'#22342b'},
  cover:{...StyleSheet.absoluteFill,width:'100%',height:'100%',opacity:.50},
  image:{width:'100%',height:'94%'},
  coverTitle:{fontSize:45,fontWeight:'700',letterSpacing:-2,lineHeight:52,color:'#fff',textAlign:'center',paddingHorizontal:12},
  title:{fontSize:28,fontWeight:'700',color:'#fff',marginBottom:11,textAlign:'center'},
  textCard:{padding:22,alignItems:'center'},
  text:{color:'#f5f7f0',fontSize:19,textAlign:'center'},
  secondary:{color:'#e4eee0',fontSize:14,textAlign:'center'},
  caption:{paddingTop:5,color:'#f3f5ef',fontSize:13},
  controls:{flexDirection:'row',justifyContent:'center',paddingBottom:10,gap:10},
  route:{width:'100%',height:'100%',justifyContent:'center'},
  source:{position:'absolute',bottom:12,left:12,color:'#fff',borderRadius:8,backgroundColor:'#223b30',padding:7},
  loading:{position:'absolute',bottom:7,right:9,color:'#e6efd9',fontSize:19},
});

