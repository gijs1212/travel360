import {useEffect,useRef,useState} from 'react';
import {Clock,MapPin} from 'lucide-react';
import type {Trip} from '../../../packages/domain.ts';
import {api} from './api.ts';
import {Select} from './Select.tsx';

export type NativeTracking={trip?:string;paused:boolean;networkType?:string;nextUploadAt?:number;lastUploadAt?:number;awaitingFirst?:boolean};
type Recorder={uid:string;lastUploadAt?:number;nextUploadAt?:number};

export function GPSRecorder({trip,uid,online,native,tracking,action,canStart}:{trip:Trip;uid:string;online:boolean;native:boolean;tracking?:NativeTracking;action:(type:string,trip?:string)=>unknown;canStart:boolean}){
  const [recorder,setRecorder]=useState<Recorder>();
  const [now,setNow]=useState(Date.now);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const request=useRef(0);
  const changing=useRef(false);
  const endpoint='/trips/'+trip.id+'/gps-recorder';
  useEffect(()=>{
    if(!online)return;
    let active=true;
    async function refresh(){
      if(changing.current)return;
      const version=++request.current;
      try{const value=await api<Recorder>(endpoint);if(active&&version===request.current&&value.uid){setRecorder(value);setError('');}}
      catch(error){if(active&&version===request.current)setError((error as Error).message);}
    }
    void refresh();const timer=setInterval(()=>{if(!document.hidden)void refresh();},15000);
    return ()=>{active=false;clearInterval(timer);};
  },[endpoint,online,trip.members]);
  useEffect(()=>{const timer=setInterval(()=>setNow(Date.now()),1000);return ()=>clearInterval(timer);},[]);
  const recording=tracking?.trip===trip.id;
  const selected=recorder?.uid??(recording?uid:undefined);
  useEffect(()=>{if(online&&selected&&selected!==uid&&recording)action('gps-stop');},[selected,uid,online,recording,action]);
  const local=recording&&selected===uid;
  const due=local?tracking?.nextUploadAt:recorder?.nextUploadAt;
  const seconds=due?Math.max(0,Math.ceil((due-now)/1000)):undefined;
  const countdown=seconds===undefined?undefined:Math.floor(seconds/60).toString().padStart(2,'0')+':'+(seconds%60).toString().padStart(2,'0');
  async function change(next:string){
    changing.current=true;++request.current;setBusy(true);setError('');
    try{setRecorder(await api<Recorder>(endpoint,'PUT',{uid:next}));}
    catch(error){setError((error as Error).message);}
    finally{changing.current=false;setBusy(false);}
  }
  return <section className="surface gps-recorder" aria-label="GPS-opname van de reis">
    <div className="section-line"><h2><MapPin size={18}/> GPS-opname</h2>{native&&recording&&<strong role="status">{tracking?.paused?'GPS gepauzeerd':'GPS actief'}</strong>}</div>
    {trip.ownerId===uid&&trip.members.length>1&&<label>GPS-reiziger<Select value={selected??''} disabled={!online||busy||!recorder} onChange={event=>void change(event.target.value)}><option value="" disabled>Kies een reisgenoot</option>{trip.members.map(member=><option key={member.uid} value={member.uid}>{member.name}{member.uid===uid?' (jij)':''}</option>)}</Select></label>}
    {selected&&<p><strong>{trip.members.find(member=>member.uid===selected)?.name??'Reisgenoot'}</strong> stuurt de GPS-route via de Android-app.</p>}
    {local&&tracking?.paused?<p>GPS-opname gepauzeerd.</p>:local&&tracking?.networkType==='none'?<p>Geen internet. GPS-punten blijven lokaal bewaard.</p>:local&&tracking?.awaitingFirst?<p>Eerste locatie ophalen en direct uploaden…</p>:countdown&&seconds!>0?<p className="inline"><Clock size={17}/> Volgende GPS-upload over <strong>{countdown}</strong></p>:<p>{selected?'Wacht op de volgende GPS-upload.':'GPS-uploadstatus laden…'}</p>}
    {recorder?.lastUploadAt&&<small>Laatste upload {new Date(recorder.lastUploadAt).toLocaleTimeString('nl-NL',{hour:'2-digit',minute:'2-digit',second:'2-digit'})}</small>}
    {native&&<div className="inline">{recording?<><button className="button outline" onClick={()=>action(tracking?.paused?'gps-resume':'gps-pause')}>{tracking?.paused?'Hervatten':'Pauzeren'}</button><button className="button outline" onClick={()=>action('gps-stop')}>GPS stoppen</button></>:selected===uid&&canStart?<button className="button primary" onClick={()=>action('gps-start',trip.id)}>GPS starten en locatie delen</button>:null}</div>}
    {error&&online&&<small className="error" role="status">{error}</small>}
  </section>;
}
