import {useId,useState} from 'react';
import {MapPin,Search} from 'lucide-react';
import {api} from './api.ts';
export type Place={name:string;coordinates:[number,number]};
export function LocationPicker({label,value='',change}:{label:string;value?:string;change:(place:Place|undefined)=>void}){
  const id=useId();
  const [query,setQuery]=useState(value),[results,setResults]=useState<Place[]>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function search(){
    if(query.trim().length<2||busy)return;
    if(results){setResults(undefined);return;}
    setBusy(true);setError('');setResults(undefined);
    try{setResults(await api<Place[]>('/locations?q='+encodeURIComponent(query.trim())));}
    catch(error){setError((error as Error).message);}finally{setBusy(false);}
  }
  return <div className="location-picker"><label htmlFor={id}>{label}</label><div className="inline"><input id={id} value={query} maxLength={160} placeholder="Zoek een plaats" onChange={event=>{setQuery(event.target.value);setResults(undefined);if(!event.target.value)change(undefined);}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();void search();}}}/><button type="button" className="icon-btn" aria-label="Locatie zoeken" aria-expanded={!!results} disabled={busy||query.trim().length<2} onClick={()=>void search()}><Search size={18}/></button></div>
    {busy&&<small role="status">Locaties zoeken…</small>}{error&&<small role="alert">{error}</small>}{results&&<div className="location-results">{results.length?results.map((place,index)=><button type="button" key={index} onClick={()=>{change(place);setQuery(place.name);setResults(undefined);}}><MapPin size={16}/>{place.name}</button>):<small>Geen locaties gevonden.</small>}<small>© OpenStreetMap</small></div>}
    {value&&<small>Gekozen: {value}</small>}
  </div>;
}
