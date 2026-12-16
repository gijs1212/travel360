import {useEffect,useState} from 'react';
import {Copy,QrCode} from 'lucide-react';
import {api} from './api.ts';
import {QRCode} from './QRCode.tsx';
import {profilePath} from './navigation.ts';
import type {UserProfile} from '../../../packages/profile.ts';
import type {Trip} from '../../../packages/domain.ts';
import {ProfileStats} from './ProfileStats.tsx';
export function ProfileView({uid,viewer,open,styleURL}:{uid:string;viewer?:string;open:(trip:Trip)=>void;styleURL?:string}){
  const [data,setData]=useState<{profile:UserProfile;trips:Trip[]}>();
  const [people,setPeople]=useState<UserProfile[]>([]);
  const [tab,setTab]=useState<'trips'|'followers'|'following'|'friends'>('trips');
  const [error,setError]=useState('');
  const [qr,setQR]=useState(false);
  const [copied,setCopied]=useState(false);
  const [reported,setReported]=useState(false);
  const [stats,setStats]=useState(false);
  const url=location.origin+profilePath(uid);
  useEffect(()=>{setError('');void api<typeof data>('/profiles/'+uid).then(setData).catch(error=>setError(error.message));},[uid]);
  useEffect(()=>{
    setPeople([]);setError('');
    if(tab!=='trips')void api<UserProfile[]>('/profiles/'+uid+'/'+tab).then(setPeople).catch(error=>setError(error.message));
  },[uid,tab]);
  return <section className="profile-page"><h1>{data?.profile.name??'Profiel'}</h1>
    {data?.profile.avatarId&&<img className="profile-photo" src={'/api/v1/profiles/'+uid+'/avatar'} alt="Profielfoto"/>}
    {data?.profile.bio&&<p>{data.profile.bio}</p>}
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
    {error&&<p className="error" role="alert">{error}</p>}
    {tab==='trips'?data?.trips.map(trip=><button key={trip.id} className="button flat" onClick={()=>open(trip)}>{trip.title}</button>):people.map(person=><p key={person.uid}>{person.name}</p>)}
  </section>;
}
