import {useEffect,useState} from 'react';
import {defaultNotifications,notificationSettings,type NotificationSettings} from '../../../packages/preferences.ts';
import {api} from './api.ts';

const options=[['day','Nieuwe reisdagen'],['reply','Antwoorden'],['mention','Vermeldingen'],['joined','Nieuwe reisgenoten'],['follow','Nieuwe volgers'],['like','Likes op reacties']] as const;

export function NotificationPreferences({changed}:{changed:(value:NotificationSettings)=>void}){
  const [value,setValue]=useState(defaultNotifications);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  useEffect(()=>{
    let active=true;
    void api<unknown>('/notifications/preferences').then(result=>{
      const parsed=notificationSettings.safeParse(result);
      if(active&&parsed.success)setValue(parsed.data);
    }).catch(error=>{if(active)setMessage(error.message);});
    return ()=>{active=false;};
  },[]);
  return <form className="surface preferences" aria-label="Meldingsvoorkeuren" onSubmit={event=>{
    event.preventDefault();setBusy(true);setMessage('');
    void api<NotificationSettings>('/notifications/preferences','PUT',value).then(settings=>{changed(settings);setMessage('Meldingsvoorkeuren opgeslagen.');}).catch(error=>setMessage(error.message)).finally(()=>setBusy(false));
  }}>
    <h2>Meldingen</h2>
    {options.map(([kind,caption])=><label key={kind} className="switch"><input type="checkbox" checked={value[kind]} onChange={event=>setValue({...value,[kind]:event.target.checked})}/>{caption}</label>)}
    <label className="switch"><input type="checkbox" checked={value.dayEmail} onChange={event=>setValue({...value,dayEmail:event.target.checked})}/> E-mail bij een nieuwe reisdag van iemand die ik volg</label>
    <p className="muted">Met actieve pushmeldingen in de Android-app ontvang je een pushmelding voor die dag.</p>
    <label className="switch"><input type="checkbox" checked={value.quiet} onChange={event=>setValue({...value,quiet:event.target.checked})}/> Stille uren voor de meldingsindicator</label>
    {value.quiet&&<div className="inline"><label>Vanaf<input type="time" required value={value.quietStart} onChange={event=>setValue({...value,quietStart:event.target.value})}/></label><label>Tot<input type="time" required value={value.quietEnd} onChange={event=>setValue({...value,quietEnd:event.target.value})}/></label></div>}
    <button className="button outline small" disabled={busy}>Meldingen opslaan</button>
    {message&&<p role="status">{message}</p>}
  </form>;
}
