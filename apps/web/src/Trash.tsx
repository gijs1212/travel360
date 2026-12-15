import {useEffect,useState} from 'react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';
export function Trash({changed}:{changed:()=>void}){
  const [trips,setTrips]=useState<Trip[]>([]);
  const [error,setError]=useState('');
  useEffect(()=>{void api<Trip[]>('/trash').then(setTrips).catch(error=>setError(error.message));},[]);
  return <section className="surface"><h2>Prullenbak</h2>
    {!trips.length&&<p>Je prullenbak is leeg.</p>}
    {trips.map(trip=><div className="person" key={trip.id}><span>{trip.title}</span>
      <button className="button outline small" onClick={()=>void api('/trash/'+trip.id,'POST',{}).then(()=>{setTrips(items=>items.filter(item=>item.id!==trip.id));changed();}).catch(error=>setError(error.message))}>Als concept herstellen</button>
      <button className="button flat small" onClick={()=>{
        const confirmation=window.prompt('Typ de reisnaam om ‘'+trip.title+'’ en de bijbehorende media definitief te verwijderen.');
        if(confirmation!==trip.title)return;
        void api('/trash/'+trip.id,'DELETE',{confirmation}).then(()=>setTrips(items=>items.filter(item=>item.id!==trip.id))).catch(error=>setError(error.message));
      }}>Definitief verwijderen</button>
    </div>)}
    {error&&<p className="error" role="alert">{error}</p>}
  </section>;
}
