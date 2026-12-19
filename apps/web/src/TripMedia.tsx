import {Select} from './Select.tsx';
import {useState,type ReactNode} from 'react';
import {Film,Image,Play} from 'lucide-react';
import type {Activity,Asset,Trip} from '../../../packages/domain.ts';
import {nl} from './nl.ts';

export function TripMedia({trip,show,thumbnail,selection}:{
  trip:Trip;
  show?:(asset:Asset)=>void;
  thumbnail?:(asset:Asset)=>ReactNode;
  selection?:{ids:string[];canEdit:(activity:Activity)=>boolean;toggle:(id:string,checked:boolean)=>void};
}){
  const [dayId,setDayId]=useState('');
  const [type,setType]=useState('');
  const items=trip.days.filter(day=>!dayId||day.id===dayId).flatMap(day=>day.activities.flatMap(activity=>
    activity.media.filter(asset=>!type||asset.type===type).map(asset=>({day,activity,asset})),
  ));
  return <section className="trip-media" aria-label="Mediaoverzicht">
    <div className="inline media-filters">
      <label>Reisdag<Select value={dayId} onChange={event=>setDayId(event.target.value)}><option value="">Alle dagen</option>{trip.days.map(day=><option key={day.id} value={day.id}>{day.title||day.date}</option>)}</Select></label>
      <label>Mediatype<Select value={type} onChange={event=>setType(event.target.value)}><option value="">Alle typen</option>{Object.entries(nl.media).map(([key,title])=><option key={key} value={key}>{title}</option>)}</Select></label>
    </div>
    {!items.length&&<p>Geen media voor deze selectie.</p>}
    <ul className="trip-media-list">{items.map(({day,activity,asset},index)=>{
      const label=asset.caption||nl.media[asset.type]+' '+(index+1);
      const Icon=asset.type.startsWith('video')?Film:Image;
      return <li key={asset.id} className="media-edit">
        {thumbnail&&<div className="media-thumbnail">{asset.status==='ready'&&asset.type.startsWith('photo')?thumbnail(asset):<Icon aria-hidden="true"/>}</div>}
        <strong>{label}</strong><small>{day.title||day.date} · {activity.title} · {nl.media[asset.type]}</small>
        {show&&asset.status==='ready'&&<button type="button" className="button outline small" aria-label={'Bekijk '+label} onClick={()=>show(asset)}><Play size={14}/> Bekijk</button>}
        {show&&asset.status!=='ready'&&<span>{asset.status==='failed'?'Verwerking mislukt':'Wordt verwerkt'}</span>}
        {selection?.canEdit(activity)&&<label className="media-select"><input type="checkbox" aria-label={'Selecteer '+label} checked={selection.ids.includes(asset.id)} onChange={event=>selection.toggle(asset.id,event.target.checked)}/> Selecteren</label>}
      </li>;
    })}</ul>
  </section>;
}
