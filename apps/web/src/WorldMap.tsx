import {useEffect,useRef,useState} from 'react';
import {Map,Marker} from 'maplibre-gl';
import {developmentMap} from './RouteView.tsx';
import type {Trip} from '../../../packages/domain.ts';

type Item={trip:Trip;coordinates:[number,number]};
export function WorldMap({items,styleURL,open}:{items:Item[];styleURL?:string;open:(trip:Trip)=>void}){
  const ref=useRef<HTMLDivElement>(null);
  const latest=useRef(open);
  const [failed,setFailed]=useState(false);
  latest.current=open;
  const style=styleURL||(import.meta.env.DEV?developmentMap:undefined);
  useEffect(()=>{
    if(!ref.current||!style)return;
    let map:Map;
    try{
      map=new Map({container:ref.current,style,center:items[0].coordinates,zoom:items.length===1?6:1,attributionControl:{compact:true}});
    }catch{setFailed(true);return;}
    const fail=()=>setFailed(true);
    map.on('error',fail);
    for(const item of items){
      const marker=document.createElement('button');marker.type='button';marker.className='map-stop';marker.setAttribute('aria-label',item.trip.title);marker.title=item.trip.title;
      marker.addEventListener('click',()=>latest.current(item.trip));
      new Marker({element:marker}).setLngLat(item.coordinates).addTo(map);
    }
    return ()=>map.remove();
  },[items,style]);
  return <section aria-label="Wereldkaart reizen"><h3>Wereldkaart</h3>
    {style&&!failed?<div ref={ref} className="profile-map"/>:<p>Kaarttegels zijn momenteel niet beschikbaar.</p>}
    <ul className="inline map-destinations">{items.map(item=><li key={item.trip.id}><button className="button outline small" onClick={()=>open(item.trip)}>{item.trip.location||item.trip.title}</button></li>)}</ul>
  </section>;
}
