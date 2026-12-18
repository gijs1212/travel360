import {useEffect,useRef,useState} from 'react';
import {LngLatBounds,Map,Marker} from 'maplibre-gl';
import {nearLongitude,type Coordinate} from '../../../packages/route.ts';
import {developmentMap} from './RouteView.tsx';

type Place={id:string;title:string;point:Coordinate};

export function PhotoPlaces({places,styleURL,online=false}:{places:Place[];styleURL?:string;online?:boolean}){
  const element=useRef<HTMLDivElement>(null);
  const [unavailable,setUnavailable]=useState(false);
  const style=styleURL||(online&&import.meta.env.DEV?developmentMap:undefined);
  const anchor=places[0].point[0];
  const coordinates=places.map(({point:[lon,lat]})=>[nearLongitude(lon,anchor),lat] as Coordinate);
  const lons=coordinates.map(([lon])=>lon),lats=coordinates.map(([,lat])=>lat);
  const west=Math.min(...lons),east=Math.max(...lons),south=Math.min(...lats),north=Math.max(...lats);
  const longitudeScale=Math.max(.01,Math.cos((south+north)*Math.PI/360));
  const scale=Math.min(560/Math.max(.001,(east-west)*longitudeScale),245/Math.max(.001,north-south));
  useEffect(()=>{
    if(!style||!element.current)return;
    let map:Map;
    try{
      map=new Map({container:element.current,style,center:[anchor,places[0].point[1]],zoom:13,interactive:false,attributionControl:{compact:true}});
      const bounds=new LngLatBounds();
      for(const {point:[lon,lat],title} of places){
        const point:Coordinate=[nearLongitude(lon,anchor),lat];
        bounds.extend(point);
        const marker=document.createElement('span');marker.className='map-stop';marker.title=title;
        new Marker({element:marker}).setLngLat(point).addTo(map);
      }
      if(places.length>1)map.fitBounds(bounds,{animate:false,padding:36,maxZoom:15});
      map.on('error',()=>{if(!map.isStyleLoaded())setUnavailable(true);});
    }catch{setUnavailable(true);return;}
    return ()=>map.remove();
  },[places,style,anchor]);

  return <section className="photo-places" aria-label="Fotoplekken op de kaart">
    {style&&!unavailable?<div ref={element} className="profile-map"/>:
      <svg viewBox="0 0 640 320" role="img" aria-label="Fotoplekken zonder kaarttegels">
        {coordinates.map(([lon,lat],index)=><circle key={places[index].id} cx={320+(lon-(east+west)/2)*longitudeScale*scale}
          cy={160-(lat-(south+north)/2)*scale} r="8" fill="currentColor" stroke="white" strokeWidth="2"><title>{places[index].title}</title></circle>)}
      </svg>}
    <p>{places.length} {places.length===1?'fotoplek':'fotoplekken'}</p>
  </section>;
}
