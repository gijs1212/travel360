import {Select} from './Select.tsx';
import {useEffect,useState} from 'react';
import {api} from './api.ts';
import {heicAsJpeg} from './photo-input.ts';
import type {UserProfile} from '../../../packages/profile.ts';
type PrivacyRequest={id:string;type:'export'|'delete';status:string;createdAt:string;resolution?:string};
export function ProfileSettings({updated,signedOut}:{updated:(name:string)=>void;signedOut:()=>void}){
  const [profile,setProfile]=useState<UserProfile>();
  const [requests,setRequests]=useState<PrivacyRequest[]>([]);
  const [error,setError]=useState('');
  const [message,setMessage]=useState('');
  const [privacyError,setPrivacyError]=useState('');
  const [busy,setBusy]=useState(false);
  const refreshRequests=()=>api<PrivacyRequest[]>('/account/privacy-requests').then(value=>{setRequests(value);setPrivacyError('');}).catch(error=>setPrivacyError(error.message));
  const [loading,setLoading]=useState(true);
  async function loadProfile(){setLoading(true);setError('');try{setProfile(await api<UserProfile>('/account/profile'));}catch(error){setError((error as Error).message);}finally{setLoading(false);}}
  useEffect(()=>{void loadProfile();void refreshRequests();},[]);
  async function photo(file?:File){
    if(!file)return;
    setBusy(true);setError('');
    try{
      file=await heicAsJpeg(file,1024);
      if(file.size>5*1024*1024)throw new Error('Gebruik een afbeelding van maximaal 5 MB.');
      const response=await fetch('/api/v1/account/avatar',{method:'PUT',body:file,headers:{'Content-Type':file.type}});
      const result=await response.json();
      if(!response.ok)throw new Error(result.error??'Profielfoto opslaan mislukt.');
      setProfile(result);setMessage('Profielfoto opgeslagen.');
    }catch(error){setError((error as Error).message);}finally{setBusy(false);}
  }
  return <section className="surface profile-settings"><h2>Account bewerken</h2>{loading&&<p role="status">Profiel laden…</p>}{!loading&&!profile&&<button className="button outline" onClick={()=>void loadProfile()}>Profiel opnieuw laden</button>}
    {profile&&<form onSubmit={event=>{
      event.preventDefault();setBusy(true);setError('');
      void api<UserProfile>('/account/profile','PUT',profile).then(saved=>{setProfile(saved);updated(saved.name);setMessage('Profiel opgeslagen.');})
        .catch(error=>setError(error.message)).finally(()=>setBusy(false));
    }}>
      {profile.avatarId&&<img className="profile-photo" src={'/api/v1/profiles/'+profile.uid+'/avatar?v='+profile.avatarId} alt="Mijn profielfoto"/>}
      <label className="button outline upload-label">Profielfoto kiezen<input disabled={busy} type="file" accept="image/*,.heic,.heif" onChange={event=>void photo(event.target.files?.[0])}/></label>
      <label>Weergavenaam<input required maxLength={128} value={profile.name} onChange={event=>setProfile({...profile,name:event.target.value})}/></label>
      <label>Over mij<textarea maxLength={1200} rows={3} value={profile.bio} onChange={event=>setProfile({...profile,bio:event.target.value})}/></label>
      <label>Voorkeurstaal<Select value={profile.language} onChange={event=>setProfile({...profile,language:event.target.value as 'nl'|'en'})}><option value="nl">Nederlands</option><option value="en">English</option></Select></label>
      <label>Profiel zichtbaar voor<Select value={profile.visibility} onChange={event=>setProfile({...profile,visibility:event.target.value as UserProfile['visibility']})}><option value="public">Iedereen</option><option value="friends">Vrienden</option><option value="private">Alleen mijzelf</option></Select></label>
      <label className="switch"><input type="checkbox" checked={profile.showStats} onChange={event=>setProfile({...profile,showStats:event.target.checked})}/> Reisstatistieken op mijn profiel toestaan</label>
      <button className="button outline" disabled={busy}>Profiel opslaan</button>
    </form>}
    <form onSubmit={event=>{
      event.preventDefault(); const form=event.currentTarget; const data=Object.fromEntries(new FormData(form));
      if(data.password!==data.confirmation){setError('De nieuwe wachtwoorden komen niet overeen.');return;}
      setBusy(true);setError('');setMessage('');
      void api('/account/password','PATCH',{oldPassword:data.oldPassword,password:data.password}).then(()=>{form.reset();setMessage('Wachtwoord gewijzigd.');}).catch(error=>setError(error.message)).finally(()=>setBusy(false));
    }}><h3>Wachtwoord wijzigen</h3><label>Huidig wachtwoord<input name="oldPassword" type="password" autoComplete="current-password" required/></label><label>Nieuw wachtwoord<input name="password" type="password" minLength={8} autoComplete="new-password" required/></label><label>Herhaal nieuw wachtwoord<input name="confirmation" type="password" minLength={8} autoComplete="new-password" required/></label><button className="button outline" disabled={busy}>Wachtwoord wijzigen</button></form>
    {error&&<p className="error" role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    <details className="privacy-options"><summary>Mijn gegevens en privacy</summary>{privacyError&&<p className="error" role="alert">{privacyError}</p>}
      <p>Download je accountgegevens. De download bevat verwijzingen naar je toegestane reisarchieven en eigen originele media.</p>
      <a className="button outline" href="/api/v1/account/export" download>Accountgegevens downloaden</a>
      <form onSubmit={event=>{
        event.preventDefault();setError('');
        const data=Object.fromEntries(new FormData(event.currentTarget));
        void api('/account/privacy-request','POST',data).then(()=>{setMessage('Je privacyverzoek is geregistreerd.');return refreshRequests();}).catch(error=>setError(error.message));
      }}><label>Privacyverzoek<Select name="type"><option value="export">Hulp bij gegevensexport</option><option value="delete">Hulp bij gegevens verwijderen</option></Select></label>
        <label>Toelichting<textarea name="message" rows={2} maxLength={2000}/></label><button className="button outline">Verzoek registreren</button>
      </form>
      {requests.length>0&&<div><h3>Mijn verzoeken</h3>{requests.map(request=><p key={request.id}>{request.type==='export'?'Export':'Verwijdering'} · {request.status==='resolved'?'Afgehandeld':'Ontvangen'} · {new Date(request.createdAt).toLocaleDateString('nl-NL')}{request.resolution?' · '+request.resolution:''}</p>)}</div>}
      <details><summary>Account verwijderen</summary><p>Draag je reizen eerst over of verwijder ze definitief via de prullenbak. Je eigen media en persoonsgegevens worden verwijderd. Bijdragen in gezamenlijke reizen worden geanonimiseerd.</p>
        <form onSubmit={event=>{
          event.preventDefault();setBusy(true);setError('');
          const data=Object.fromEntries(new FormData(event.currentTarget));
          void api('/account/delete','POST',data).then(signedOut).catch(error=>setError(error.message)).finally(()=>setBusy(false));
        }}><label>Huidig wachtwoord<input name="password" type="password" autoComplete="current-password" required/></label>
          <label>Typ VERWIJDER MIJN ACCOUNT<input required name="confirmation" pattern="VERWIJDER MIJN ACCOUNT"/></label>
          <button className="button outline" disabled={busy}>Account definitief verwijderen</button>
        </form>
      </details>
    </details>
  </section>;
}
