import {useEffect,useState} from 'react';
import {api} from './api.ts';

type Session={id:string;current:boolean;client:string;device:string;os:string;createdAt:string;expiresAt:string};
export function Sessions({signedOut}:{signedOut:()=>void}){
  const [sessions,setSessions]=useState<Session[]>([]);
  const [loading,setLoading]=useState(true);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  useEffect(()=>{
    let active=true;
    void api<Session[]>('/account/sessions').then(result=>{if(active)setSessions(result);})
      .catch(error=>{if(active)setError(error.message);}).finally(()=>{if(active)setLoading(false);});
    return ()=>{active=false;};
  },[]);
  async function revoke(id?:string){
    setBusy(id??'all');setError('');
    try{
      const result=await api<{current:boolean}>('/account/sessions'+(id?'/'+id:''),'DELETE');
      if(result.current){signedOut();return;}
      setSessions(current=>current.filter(item=>item.id!==id));
    }catch(error){setError((error as Error).message);}
    finally{setBusy('');}
  }
  return <section className="surface sessions"><h2>Ingelogde apparaten</h2>
    {loading&&<p role="status">Apparaten ophalen…</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    <ul>{sessions.map(session=><li key={session.id}><div>
      <strong>{[session.client,session.os].filter(Boolean).join(' · ')||'Browser of app'}{session.current?' · Dit apparaat':''}</strong>
      <p>{session.device||'Apparaat'} · Ingelogd op {new Date(session.createdAt).toLocaleDateString('nl-NL')}</p>
    </div><button className="button outline small" disabled={!!busy} onClick={()=>void revoke(session.id)}>{busy===session.id?'Uitloggen…':'Uitloggen'}</button></li>)}</ul>
    {sessions.length>1&&<button className="button outline small" disabled={!!busy} onClick={()=>{if(window.confirm('Op alle apparaten uitloggen, inclusief dit apparaat?'))void revoke();}}>Overal uitloggen</button>}
  </section>;
}
