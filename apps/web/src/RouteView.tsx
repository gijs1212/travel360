import {cinematicMapStyle,defaultMapStyle} from '../../../packages/maps.ts';
import {useEffect,useMemo,useRef,useState} from 'react';
import {Map,Marker,type GeoJSONSource,type StyleSpecification} from 'maplibre-gl';
import {MapPin,MoveUpRight} from 'lucide-react';
import type {Route} from '../../../packages/domain.ts';
import {type manualWaypoints,nearLongitude,prepareRoute,routeDuration,routePlayback,waypointIndex} from '../../../packages/route.ts';
import {nl} from './nl.ts';
import 'maplibre-gl/dist/maplibre-gl.css';

const paths:Record<Route['mode'],string>={
  walk:'M10 15l-2 6m5-9 2 4 4 4M7 14l3-4 3-1 3 3h4m-7-8a1 1 0 1 0 .01 0',
  bike:'M6 17a3 3 0 1 0 0 .01M18 17a3 3 0 1 0 0 .01M6 17l5-8 4 8h-3l-3-5m6-4h3',
  car:'M5 18v2m14-2v2M4 13l2-5h12l2 5v4H4zm0 0h16M8 15h1m6 0h1',
  train:'M6 16V6l2-2h8l2 2v10H6zm2 0-3 4m11-4 3 4M6 11h12M9 14h1m4 0h1',
  plane:'M3 11l8 1 1-7h2l1 7 6-1v2l-6 2-1 5h-2l-1-5-8-2z',
  boat:'M4 14l3 5h10l3-5H4zm8-1V5l6 8M7 13l3-5',
  other:'M12 5l7 7-7 7-7-7z',
};
export const developmentMap:StyleSpecification={
  version:8,
  sources:{osm:{type:'raster',tiles:['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],tileSize:256,maxzoom:19,
    attribution:'© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'}},
  layers:[{id:'osm',type:'raster',source:'osm'}],
};
type Stop={id:string;title:string;point:[number,number]};
export function RouteView({routes,styleURL,online=false,fraction,stops,openStop,waypoints}:{routes:Route[];waypoints?:ReturnType<typeof manualWaypoints>;styleURL?:string;online?:boolean;fraction?:number;stops?:Stop[];openStop?:(id:string)=>void}){
  const element=useRef<HTMLDivElement>(null);
  const map=useRef<Map|null>(null);
  const [ready,setReady]=useState(false);
  const [failed,setFailed]=useState(false);
  const [routeProgress,setRouteProgress]=useState(0);
  const [backup,setBackup]=useState(false);
  const mapStyle=backup?developmentMap:styleURL&&styleURL!==defaultMapStyle?styleURL:online?cinematicMapStyle:undefined;
  const showMap=!!mapStyle&&!failed;
  const reducedMotion=matchMedia('(prefers-reduced-motion: reduce)').matches;
  useEffect(()=>{
    if(!ready||!map.current||!stops?.length)return;
    const markers=stops.map(stop=>{
      const marker=openStop?document.createElement('button'):document.createElement('span');
      if(marker instanceof HTMLButtonElement){marker.type='button';marker.addEventListener('click',()=>openStop?.(stop.id));}
      marker.className='map-stop';marker.setAttribute('aria-label',stop.title);marker.title=stop.title;
      return new Marker({element:marker}).setLngLat(stop.point).addTo(map.current!);
    });
    return ()=>markers.forEach(marker=>marker.remove());
  },[ready,stops,openStop]);
  useEffect(()=>{
    if(fraction!==undefined||reducedMotion||(showMap&&!ready))return;
    const start=performance.now();
    const duration=routeDuration(routes,waypoints?.length);
    let frame:number;
    const tick=(now:number)=>{
      const progress=Math.min(1,(now-start)/duration);
      setRouteProgress(progress);
      if(progress<1)frame=requestAnimationFrame(tick);
    };
    frame=requestAnimationFrame(tick);
    return ()=>cancelAnimationFrame(frame);
  },[fraction,reducedMotion,showMap,ready,routes,waypoints]);
  const prepared=useMemo(()=>{
    let last:number|undefined;
    return routes.map(route=>{
      const current=prepareRoute(route);
      const points=current.points.map(([longitude,latitude])=>{
        const adjusted=nearLongitude(longitude,last??longitude);
        last=adjusted;
        return [adjusted,latitude] as [number,number];
      });
      return {...current,points};
    });
  },[routes]);
  const totalDistance=prepared.reduce((sum,route)=>sum+route.total,0);
  const manualPoints=useMemo(()=>waypoints?.map(({point})=>[nearLongitude(point[0],prepared[0]?.points[0][0]??waypoints[0].point[0]),point[1]] as [number,number]),[waypoints,prepared]);
  const project=useMemo(()=>{
    let west=Infinity,east=-Infinity,south=Infinity,north=-Infinity;
    for(const points of [...prepared.map(route=>route.points),manualPoints??[]])for(const [longitude,latitude] of points){
      west=Math.min(west,longitude);east=Math.max(east,longitude);
      south=Math.min(south,latitude);north=Math.max(north,latitude);
    }
    const latitudeCenter=(south+north)/2;
    const longitudeCenter=(west+east)/2;
    const longitudeScale=Math.max(.01,Math.cos(latitudeCenter*Math.PI/180));
    const scale=Math.min(920/Math.max(.001,(east-west)*longitudeScale),480/Math.max(.001,north-south));
    return ([longitude,latitude]:[number,number])=>[
      500+(longitude-longitudeCenter)*longitudeScale*scale,
      280-(latitude-latitudeCenter)*scale,
    ];
  },[prepared,manualPoints]);
  useEffect(()=>{
    if(!showMap||!mapStyle||!element.current) return;
    let instance:Map;
    try{instance=new Map({container:element.current,style:mapStyle,center:manualPoints?.[0]??prepared[0].points[0],zoom:manualPoints?.length?12:Math.min(14,prepared[0].zoom),pitch:manualPoints?.length||reducedMotion?0:48,
      interactive:false,attributionControl:{compact:false},cancelPendingTileRequestsWhileZooming:false});}
    catch{if(online&&!backup)setBackup(true);else setFailed(true);return;}
    map.current=instance;
    const timeout=setTimeout(()=>{if(online&&!backup)setBackup(true);else setFailed(true);},15000);
    instance.once('load',()=>{
      clearTimeout(timeout);
      if(totalDistance>750000||routes.some(route=>route.mode==='plane'))instance.setProjection({type:'globe'});
      instance.addSource('travel-route-full',{type:'geojson',data:{type:'FeatureCollection',features:prepared.map((route,index)=>({type:'Feature',properties:{source:routes[index].source},geometry:{type:'LineString',coordinates:route.points}}))}});
      instance.addLayer({id:'travel-route-future',type:'line',source:'travel-route-full',filter:['!=',['get','source'],'estimated'],paint:{'line-color':'#fff','line-width':4,'line-opacity':.25},layout:{'line-join':'round','line-cap':'round'}});
      instance.addSource('travel-route',{type:'geojson',data:{type:'FeatureCollection',features:[]}});
      instance.addLayer({id:'travel-route-estimated',type:'line',source:'travel-route',filter:['==',['get','source'],'estimated'],paint:{'line-color':'#777','line-width':4,'line-dasharray':[2,2]},layout:{'line-join':'round','line-cap':'round'}});
      instance.addLayer({id:'travel-route-glow',type:'line',source:'travel-route',filter:['!=',['get','source'],'estimated'],paint:{'line-color':'#49c9ff','line-width':13,'line-blur':8,'line-opacity':.8},layout:{'line-join':'round','line-cap':'round'}});
      instance.addLayer({id:'travel-route',type:'line',source:'travel-route',filter:['!=',['get','source'],'estimated'],paint:{'line-color':'#b2eeff','line-width':5},layout:{'line-join':'round','line-cap':'round'}});
      setReady(true);
    });
    return ()=>{clearTimeout(timeout);setReady(false);instance.remove();map.current=null;};
  },[prepared,manualPoints,mapStyle,showMap,online,backup,reducedMotion,routes,totalDistance]);
  const progress=fraction??(reducedMotion?1:routeProgress);
  const stopIndex=manualPoints?.length?waypointIndex(manualPoints.length,progress):undefined;
  const frame=useMemo(()=>stopIndex!==undefined?{segment:0,center:manualPoints![stopIndex],zoom:12,inGap:false,points:prepared[0]?.points??[],travelled:0,heading:0}:routePlayback(prepared,progress),[prepared,progress,manualPoints,stopIndex]);
  const {segment,center,zoom,inGap}=frame;
  const displayed=useMemo(()=>manualPoints?.length?prepared.map(route=>route.points):[...prepared.slice(0,segment).map(route=>route.points),frame.points],[prepared,segment,frame.points,manualPoints]);
  useEffect(()=>{
    if(!ready||!map.current) return;
    const instance=map.current;
    const source=instance.getSource<GeoJSONSource>('travel-route');
    source?.setData({type:'FeatureCollection',features:displayed.map((points,index)=>({type:'Feature',properties:{source:routes[index]?.source},geometry:{type:'LineString',coordinates:points}}))});
    const targetBearing=manualPoints||reducedMotion?0:frame.heading;
    const previousBearing=instance.getBearing();
    const delta=((targetBearing-previousBearing+540)%360)-180;
    instance.jumpTo({center,zoom:manualPoints?zoom:Math.min(14,Math.max(3,zoom+(routes[segment]?.mode==='plane'?-1:.5))),bearing:manualPoints||reducedMotion?0:previousBearing+delta*.22,pitch:manualPoints||reducedMotion?0:routes[segment]?.mode==='plane'?30:48});
  },[ready,displayed,center,zoom,routes,manualPoints,reducedMotion,frame.heading,segment]);
  const current=routes[segment];
  const a=current?.points[0]??center;
  const b=current?.points.at(-1)??a;
  const [x,y]=project(center);
  return <div className="route-frame">
    {showMap&&<div ref={element} className="route-map" />}
    <div className="route-hud"><strong>{stopIndex!==undefined?'Locaties':'Reisroute'}</strong><span>{stopIndex!==undefined?`${stopIndex+1} / ${manualPoints?.length}`:`${new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(frame.travelled/1000)} / ${new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(totalDistance/1000)} km`}</span><div className="route-hud-progress"><i style={{width:`${Math.round(progress*100)}%`}}/></div></div>
    {showMap&&ready&&stopIndex!==undefined&&<span className="vehicle-marker" role="img" aria-label={waypoints![stopIndex].title}><MapPin size={21}/></span>}
    {showMap&&ready&&stopIndex===undefined&&current&&
      <span className="vehicle-marker" role="img" aria-label={nl.modes[current.mode]}>
        <svg key={current.mode} viewBox="0 0 24 24" width="21" height="21" aria-hidden="true"><path d={paths[current.mode]} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"/></svg>
      </span>
    }
    {(!showMap||!ready)&&<div className="route-fallback">
      <svg viewBox="0 0 1000 560" role="img" aria-label="Route zonder kaarttegels">
        {displayed.map((points,index)=><polyline key={index} points={points.map(project).join(' ')} fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray={routes[index]?.source==='estimated'?'10 10':undefined} strokeLinecap="round" strokeLinejoin="round"/>)}
        {manualPoints?.map(([lon,lat],index)=>{const [cx,cy]=project([lon,lat]);return <circle key={index} cx={cx} cy={cy} r="6" fill="currentColor" stroke="white" strokeWidth="2"/>;})}
        {!openStop&&stops?.map(stop=>{const [cx,cy]=project([nearLongitude(stop.point[0],prepared[0]?.points[0][0]??center[0]),stop.point[1]]);return <circle key={stop.id} cx={cx} cy={cy} r="6" fill="currentColor" stroke="white" strokeWidth="2"><title>{stop.title}</title></circle>;})}
        <circle cx={x} cy={y} r="11" fill="currentColor"/>
      </svg>
      <MapPin size={20}/><strong>{showMap?'Kaart laden…':'Route zonder kaarttegels'}</strong>
      <span>{a[1].toFixed(3)}, {a[0].toFixed(3)} <MoveUpRight size={14}/> {b[1].toFixed(3)}, {b[0].toFixed(3)}</span>
    </div>}
    <span className="route-label">{stopIndex!==undefined?waypoints![stopIndex].title:inGap?'GPS ontbreekt · volgend meetpunt':nl.modes[current.mode]+' · '+(current.source==='estimated'?'Geschat, weg onbekend':current.excursion?'Apart GPS-traject':'Opgenomen')}</span>
  </div>;
}

