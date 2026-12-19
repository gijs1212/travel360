import {Select} from './Select.tsx';
import {useEffect,useState} from 'react';
import {api} from './api.ts';
import type {Trip} from '../../../packages/domain.ts';
export function History({trip,restored}:{trip:Trip;restored:(trip:Trip)=>void}){
  const [entries,setEntries]=useState<{revision:number;at:string;by:string}[]>([]);
  const [snapshot,setSnapshot]=useState<Trip>();
  const [error,setError]=useState('');
  useEffect(()=>{void api<typeof entries>('/trips/'+trip.id+'/history').then(setEntries).catch(error=>setError(error.message));},[trip.id,trip.revision]);
  async function restore(target:'trip'|'day'|'activity',id?:string,dayId?:string){
    if(!snapshot)return;
    if(!window.confirm('Herstel dit onderdeel als concept?'))return;
    try{restored(await api<Trip>('/trips/'+trip.id+'/history/'+snapshot.revision,'POST',{revision:trip.revision,target,id,dayId}));setSnapshot(undefined);}
    catch(error){setError((error as Error).message);}
  }
  return <section className="surface"><h2>Geschiedenis en herstel</h2>
    <label>Opgeslagen versie<Select value={snapshot?.revision??''} onChange={event=>{
      if(!event.target.value){setSnapshot(undefined);return;}
      void api<{trip:Trip}>('/trips/'+trip.id+'/history/'+event.target.value).then(data=>setSnapshot(data.trip)).catch(error=>setError(error.message));
    }}><option value="">Kies een versie</option>{entries.map(entry=><option key={entry.revision} value={entry.revision}>Versie {entry.revision} · {new Date(entry.at).toLocaleString('nl-NL')}</option>)}</Select></label>
    {!entries.length&&<p>Er zijn nog geen eerdere versies.</p>}
    {snapshot&&<><h3>{snapshot.title}</h3><p>{snapshot.description}</p><button className="button outline" onClick={()=>void restore('trip')}>Hele versie als concept herstellen</button>
      {snapshot.days.map(day=><div className="surface" key={day.id}><strong>{day.title}</strong>
        {!trip.days.some(item=>item.id===day.id)&&<button className="button outline small" onClick={()=>void restore('day',day.id)}>Dag herstellen</button>}
        {day.activities.filter(activity=>!trip.days.some(day=>day.activities.some(item=>item.id===activity.id))).map(activity=><label key={activity.id}>Herstel ‘{activity.title}’ naar
          <Select value="" onChange={event=>{if(event.target.value)void restore('activity',activity.id,event.target.value);}}><option value="">Kies een dag</option>{trip.days.map(day=><option key={day.id} value={day.id}>{day.title}</option>)}</Select>
        </label>)}
      </div>)}
    </>}
    {error&&<p className="error" role="alert">{error}</p>}
  </section>;
}
