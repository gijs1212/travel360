import {useState,type FormEvent} from 'react';
import {X} from 'lucide-react';
import {api,type Account as User} from './api.ts';
type Mode='login'|'register'|'recovery'|'reset';
export function Account({close,loggedIn,reset}:{close:()=>void;loggedIn:(user:User)=>void;reset?:{userId:string;secret:string}}){
  const [mode,setMode]=useState<Mode>(reset?'reset':'login');
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();setMessage('');setError('');setBusy(true);
    const data=Object.fromEntries(new FormData(event.currentTarget));
    try{
      if(mode==='recovery'){await api('/account/recovery','POST',data);setMessage('Als het account bestaat, ontvang je een herstellink.');}
      if(mode==='reset'){await api('/account/recovery/confirm','POST',{...data,...reset});setMode('login');setMessage('Je wachtwoord is aangepast.');}
      if(mode==='login'||mode==='register') loggedIn(await api('/account/'+mode,'POST',data));
    }catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  return <form onSubmit={submit} className="account-form">
    <div className="dialog-heading"><h2>{{login:'Inloggen',register:'Account maken',recovery:'Wachtwoord vergeten',reset:'Nieuw wachtwoord'}[mode]}</h2><button className="icon-btn" type="button" aria-label="Sluiten" onClick={close}><X/></button></div>
    {mode==='register'&&<label>Naam<input autoComplete="nickname" name="name" required maxLength={160}/></label>}
    {mode==='register'&&<label>Taal<select name="language" defaultValue="" required><option value="" disabled>Kies je taal</option><option value="nl">Nederlands</option><option value="en">English</option></select></label>}
    {mode!=='reset'&&<label>E-mailadres<input autoComplete="email" name="email" type="email" required/></label>}
    {mode!=='recovery'&&<label>Wachtwoord<input name="password" type="password" autoComplete={mode==='login'?'current-password':'new-password'} minLength={8} required/></label>}
    {error&&<p className="error" role="alert">{error}</p>}{message&&<p role="status">{message}</p>}
    <button className="button primary wide" disabled={busy}>{busy?'Even geduld…':mode==='login'?'Inloggen':mode==='register'?'Registreren':'Versturen'}</button>
    <div className="account-links">{mode!=='login'&&<button type="button" onClick={()=>setMode('login')}>Naar inloggen</button>}{mode==='login'&&<><button type="button" onClick={()=>setMode('register')}>Account maken</button><button type="button" onClick={()=>setMode('recovery')}>Wachtwoord vergeten?</button></>}</div>
  </form>;
}

