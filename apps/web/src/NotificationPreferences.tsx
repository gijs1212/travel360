import {useEffect,useState} from 'react';
import {type NotificationSettings} from '../../../packages/preferences.ts';
import {api} from './api.ts';

const options=[['day','Nieuwe reisdagen'],['reply','Antwoorden'],['mention','Vermeldingen'],['joined','Nieuwe reisgenoten'],['follow','Nieuwe volgers'],['like','Likes op reacties']] as const;

export function NotificationPreferences({settings,offline,changed}:{settings:NotificationSettings;offline:boolean;changed:(value:NotificationSettings)=>void}){
  const [value,setValue]=useState(settings);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>setValue(settings),[settings]);
  return <form className="surface preferences" aria-label="Meldingsvoorkeuren" onSubmit={event=>{
    event.preventDefault();if(offline||!navigator.onLine)return;setBusy(true);setMessage('');
    void api<NotificationSettings>('/notifications/preferences','PUT',value).then(settings=>{changed(settings);setMessage('Meldingsvoorkeuren opgeslagen.');}).catch(error=>setMessage(error.message)).finally(()=>setBusy(false));
  }}>
    <h2>Meldingen</h2>
    {options.map(([kind,caption])=><label key={kind} className="switch"><input type="checkbox" checked={value[kind]} onChange={event=>setValue({...value,[kind]:event.target.checked})}/>{caption}</label>)}
    <label className="switch"><input type="checkbox" checked={value.dayEmail} onChange={event=>setValue({...value,dayEmail:event.target.checked})}/> E-mail bij een nieuwe reisdag van iemand die ik volg</label>
    <p className="muted">Met actieve pushmeldingen in de Android-app ontvang je een pushmelding voor die dag.</p>
    <label className="switch"><input type="checkbox" checked={value.quiet} onChange={event=>setValue({...value,quiet:event.target.checked})}/> Stille uren voor de meldingsindicator</label>
    {value.quiet&&<div className="inline"><label>Vanaf<input type="time" required value={value.quietStart} onChange={event=>setValue({...value,quietStart:event.target.value})}/></label><label>Tot<input type="time" required value={value.quietEnd} onChange={event=>setValue({...value,quietEnd:event.target.value})}/></label></div>}
    <button className="button outline small" disabled={busy||offline}>Meldingen opslaan</button>
    {message&&<p role="status">{message}</p>}
  </form>;
}
