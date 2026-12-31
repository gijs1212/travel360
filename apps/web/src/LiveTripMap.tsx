import {useEffect,useRef,useState} from 'react';
import {Map,Marker,NavigationControl,LngLatBounds,type GeoJSONSource} from 'maplibre-gl';
import {defaultMapStyle} from '../../../packages/maps.ts';
import {api,ApiError} from './api.ts';
import type {Route,Trip} from '../../../packages/domain.ts';
import 'maplibre-gl/dist/maplibre-gl.css';
type LiveMap={positions:Position[];routes:[number,number][][];journey?:Route[]};
type Position={uid:string;name:string;coordinates:[number,number];time:string};
export function LiveTripMap({trip,styleURL}:{trip:Trip;styleURL?:string}){
  const [positions,setPositions]=useState<Position[]>([]),[loaded,setLoaded]=useState(false),[mapReady,setMapReady]=useState(false),[mapFailed,setMapFailed]=useState(false);
  const element=useRef<HTMLDivElement>(null),map=useRef<Map|null>(null),markers=useRef<Marker[]>([]),fitted=useRef(false);
  const [snapshot,setSnapshot]=useState<LiveMap>();
  const journey=snapshot?.journey?.length?snapshot.journey:snapshot?.routes?.length?snapshot.routes.map((points,index):Route=>({id:'live-route-'+index,mode:'other',source:'recorded',points})):trip.days.flatMap(day=>day.routes);
  const routes=journey.map(route=>route.points);
  const geometry={type:'FeatureCollection' as const,features:journey.map(route=>({type:'Feature' as const,properties:{source:route.source},geometry:{type:'LineString' as const,coordinates:route.points}}))};
  const first=routes.find(points=>points.length)?.[0];
  const last=[...routes].reverse().find(points=>points.length)?.at(-1);
  useEffect(()=>{
    let active=true;
    async function refresh(){if(!navigator.onLine)return;try{const next=await api<LiveMap>('/trips/'+trip.id+'/live-map');if(active){setSnapshot(next);setPositions(next.positions);setLoaded(true);}}catch(error){if(active){setLoaded(true);if(error instanceof ApiError&&[401,403,404].includes(error.status)){setSnapshot({routes:[],journey:[],positions:[]});setPositions([]);}}}}
    void refresh();const timer=setInterval(()=>{if(!document.hidden)void refresh();},15000);window.addEventListener('online',refresh);return()=>{active=false;clearInterval(timer);window.removeEventListener('online',refresh);};
  },[trip.id]);
  useEffect(()=>{
    if(!element.current)return;
    let instance:Map;
    try{instance=new Map({container:element.current,style:styleURL||defaultMapStyle,center:[0,20],zoom:1,attributionControl:{compact:true}});}catch{setMapFailed(true);return;}map.current=instance;
    instance.addControl(new NavigationControl(),'top-right');
    instance.on('load',()=>{instance.addSource('journey',{type:'geojson',data:{type:'FeatureCollection',features:[]}});instance.addLayer({id:'journey-estimated',type:'line',source:'journey',filter:['==',['get','source'],'estimated'],paint:{'line-color':'#777','line-width':3,'line-dasharray':[2,2]},layout:{'line-cap':'round','line-join':'round'}});instance.addLayer({id:'journey',type:'line',source:'journey',filter:['!=',['get','source'],'estimated'],paint:{'line-color':'#426e58','line-width':4},layout:{'line-cap':'round','line-join':'round'}});setMapReady(true);});
    return()=>{instance.remove();map.current=null;fitted.current=false;};
  },[trip.id,styleURL]);
  useEffect(()=>{
    const instance=map.current;if(!instance||!instance.getSource('journey'))return;
    (instance.getSource('journey') as GeoJSONSource|undefined)?.setData(geometry);
    markers.current.forEach(marker=>marker.remove());markers.current=positions.map(position=>{
      const marker=document.createElement('span');marker.className='live-map-marker';marker.textContent=position.name.slice(0,1).toUpperCase();marker.title=position.name+' · '+new Date(position.time).toLocaleString('nl-NL');
      return new Marker({element:marker}).setLngLat(position.coordinates).addTo(instance);
    });
    for(const [point,label] of [[first,'Start'],[last,'Laatst opgenomen punt']] as const){
      if(!point)continue;
      const marker=document.createElement('span');marker.className='live-route-endpoint';marker.title=label;marker.setAttribute('aria-label',label);
      markers.current.push(new Marker({element:marker}).setLngLat(point).addTo(instance));
    }
    const coordinates=[...routes.flat(),...positions.map(position=>position.coordinates)];
    if(!fitted.current&&coordinates.length){const bounds=new LngLatBounds();coordinates.forEach(point=>bounds.extend(point));instance.fitBounds(bounds,{padding:48,maxZoom:12,duration:0});fitted.current=true;}
  },[mapReady,loaded,positions,trip.days,snapshot]);
  return <section className="surface live-trip-map"><h2>Route en laatste locaties</h2>{mapFailed?<p>Kaart niet beschikbaar op dit apparaat.</p>:<div ref={element} className="live-map"/>}{routes.length>0&&<p className="muted">Opgenomen GPS-trajecten: {journey.filter(route=>route.source==='recorded').length}. Geschatte verbindingen: {journey.filter(route=>route.source==='estimated').length} (grijs gestippeld). Bij ontbrekende metingen is de gevolgde weg onbekend.</p>}{positions.length?<div className="inline">{positions.map(position=><button type="button" className="button outline small" key={position.uid} onClick={()=>map.current?.jumpTo({center:position.coordinates,zoom:12})}>{position.name} · {new Date(position.time).toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit'})}</button>)}</div>:<p className="muted">Er zijn nog geen gedeelde locaties.</p>}</section>;
}
