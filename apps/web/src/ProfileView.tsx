import {Avatar} from './Avatar.tsx';
import {useEffect,useState,type ReactNode} from 'react';
import {Copy,QrCode,Pencil} from 'lucide-react';
import {api} from './api.ts';
import {QRCode} from './QRCode.tsx';
import {profilePath} from './navigation.ts';
import type {UserProfile} from '../../../packages/profile.ts';
import type {Trip} from '../../../packages/domain.ts';
import {ProfileStats} from './ProfileStats.tsx';
export function ProfileView({uid,viewer,open,styleURL,renderTrip,edit}:{uid:string;viewer?:string;open:(trip:Trip)=>void;styleURL?:string;renderTrip:(trip:Trip)=>ReactNode;edit?:()=>void}){
  const [data,setData]=useState<{profile:UserProfile;trips:Trip[]}>();
  const [people,setPeople]=useState<UserProfile[]>([]);
  const [tab,setTab]=useState<'trips'|'followers'|'following'|'friends'>('trips');
  const [error,setError]=useState('');
  const [qr,setQR]=useState(false);
  const [copied,setCopied]=useState(false);
  const [reported,setReported]=useState(false);
  const [stats,setStats]=useState(false);
  const url=location.origin+profilePath(uid);
  const [retry,setRetry]=useState(0);
  useEffect(()=>{
    let current=true;setError('');setData(undefined);
    void api<{profile:UserProfile;trips:Trip[]}>('/profiles/'+uid).then(value=>{if(current)setData(value);}).catch(error=>{if(current)setError(error.message);});
    return()=>{current=false;};
  },[uid,viewer,retry]);
  useEffect(()=>{
    setPeople([]);setError('');
    if(tab!=='trips')void api<UserProfile[]>('/profiles/'+uid+'/'+tab).then(setPeople).catch(error=>setError(error.message));
  },[uid,tab,viewer]);
  return <section className="profile-page"><header className="profile-header">
    {data&&<Avatar uid={uid} name={data.profile.name} avatarId={data.profile.avatarId}/>}
    <div><h1>{data?.profile.name??'Profiel'}</h1>{data?.profile.bio&&<p>{data.profile.bio}</p>}</div>
    {uid===viewer&&edit&&<button className="button outline small" onClick={edit}><Pencil size={16}/> Profiel bewerken</button>}
    </header>
    {!data&&!error&&<div className="loading-cards" role="status" aria-label="Profiel laden"><span/></div>}
    {data&&viewer&&uid!==viewer&&<details><summary>Profiel melden</summary><form onSubmit={event=>{
      event.preventDefault();const form=event.currentTarget;const reason=new FormData(form).get('reason');
      void api('/profiles/'+uid+'/report','POST',{reason}).then(()=>{form.reset();setReported(true);}).catch(error=>setError(error.message));
    }}><label>Reden<textarea name="reason" required maxLength={600}/></label><button className="button outline small">Melding versturen</button></form>{reported&&<p role="status">Profielmelding verstuurd.</p>}</details>}
    {data&&uid===viewer&&<div className="surface profile-share">
      <div className="inline">
        <button className="button outline small" onClick={()=>setQR(value=>!value)} aria-expanded={qr}><QrCode size={17}/> {qr?'QR-code sluiten':'QR-code maken'}</button>
        <button className="button flat small" onClick={()=>void navigator.clipboard.writeText(url).then(()=>setCopied(true)).catch(()=>setError('Kopiëren is niet beschikbaar.'))}><Copy size={16}/> Profielkoppeling kopiëren</button>
      </div>
      <a href={url}>{url}</a>
      {qr&&<QRCode value={url} label="QR-code van je profiel"/>}
      {copied&&<p role="status">Profielkoppeling gekopieerd.</p>}
    </div>}
    {data&&viewer&&<div className="filters">{(['trips','followers','following','friends'] as const).map(key=><button key={key} className={tab===key?'selected':''} onClick={()=>setTab(key)}>{{trips:'Reizen',followers:'Volgers',following:'Volgt',friends:'Vrienden'}[key]}</button>)}</div>}
    {data&&(viewer===uid||data.profile.showStats)&&<><button className="button outline small" aria-expanded={stats} onClick={()=>setStats(value=>!value)}>Wereldkaart en statistieken</button>{stats&&<ProfileStats trips={data.trips} styleURL={styleURL} open={open}/>}</>}
    {error&&<div className="inline"><p className="error" role="alert">{error}</p><button className="button outline small" onClick={()=>setRetry(value=>value+1)}>Opnieuw proberen</button></div>}
    {tab==='trips'?<div className="cards">{data?.trips.map(renderTrip)}</div>:<div className="surface">{people.map(person=><p className="person" key={person.uid}>{person.name}</p>)}</div>}
  </section>;
}
