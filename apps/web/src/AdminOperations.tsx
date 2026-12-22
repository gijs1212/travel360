import {useEffect,useState} from 'react';
import {api} from './api.ts';

type User={id:string;name:string;enabled:boolean|null;verified:boolean|null;admin:boolean|null};
type Upload={id:string;state:string;tripId:string;mime:string;bytes:number;updatedAt:string};
type Audit={id:string;action:string;actor:string;target:string;at:string;reason?:string};
type Exports={building:number;cached:number;bytes:number;retentionHours:number};
const size=(bytes:number)=>new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(bytes/1024**2)+' MiB';
const label:Record<string,string>={receiving:'Upload bezig',queued:'Klaargezet',processing:'Verwerken',adaptive:'Streaming voorbereiden',failed:'Mislukt',ready:'Gereed','disable-user':'Account uitgeschakeld','enable-user':'Account geactiveerd','retry-upload':'Verwerking herstart','hide-comment':'Reactie verborgen',resolve:'Verzoek afgehandeld'};

export function AdminOperations({tab}:{tab:'users'|'tasks'|'audit'}){
  const [users,setUsers]=useState<User[]>([]);
  const [canManage,setCanManage]=useState(false);
  const [query,setQuery]=useState('');
  const [next,setNext]=useState<string>();
  const [uploads,setUploads]=useState<Upload[]>([]);
  const [exports,setExports]=useState<Exports>();
  const [audit,setAudit]=useState<Audit[]>([]);
  const [pending,setPending]=useState<User>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function load(cursor?:string,search=query){
    setBusy(true);setError('');
    try{
      const params=new URLSearchParams(cursor?{cursor}:{});
      if(tab==='users'){
        params.set('q',search);
        const page=await api<{users:User[];next?:string;manage:boolean}>('/admin/users?'+params);
        setUsers(current=>cursor?[...current,...page.users]:page.users);setNext(page.next);setCanManage(page.manage);
      }else if(tab==='audit'){
        const page=await api<{entries:Audit[];next?:string}>('/admin/audit?'+params);
        setAudit(current=>cursor?[...current,...page.entries]:page.entries);setNext(page.next);
      }else{
        const [items,info]=await Promise.all([api<Upload[]>('/admin/uploads'),api<Exports>('/admin/exports')]);
        setUploads(items);setExports(info);
      }
    }catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  async function request<T>(path:string,method:'PATCH'|'POST',data:unknown):Promise<T|undefined>{
    setBusy(true);setError('');
    try{return await api<T>(path,method,data);}
    catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  useEffect(()=>{void load();},[]);
  return <section aria-label={{users:'Gebruikersbeheer',tasks:'Mediataken en exports',audit:'Beheerlogboek'}[tab]}>
    {error&&<p role="alert" className="error">{error}</p>}
    {tab==='users'&&<>
      <form className="inline" onSubmit={event=>{event.preventDefault();void load();}}><label>Gebruiker zoeken<input value={query} onChange={event=>setQuery(event.target.value)} maxLength={128}/></label><button className="button outline" disabled={busy}>Zoeken</button></form>
      {!canManage&&!busy&&<p>Voor het wijzigen van accounts moet de beheerverbinding met Appwrite zijn ingesteld.</p>}
      {users.map(user=><div className="person" key={user.id}><span>{user.name}{canManage&&' · '+(user.admin?'Beheerder':user.enabled?'Actief':'Uitgeschakeld')+' · '+(user.verified?'Geverifieerd':'Verificatie open')}</span>
        {canManage&&!user.admin&&<button className="button outline small" aria-expanded={pending?.id===user.id} onClick={()=>setPending(current=>current?.id===user.id?undefined:user)} disabled={busy}>{user.enabled?'Uitschakelen':'Activeren'}</button>}</div>)}
      {pending&&<form className="surface" onSubmit={event=>{
        event.preventDefault();const reason=new FormData(event.currentTarget).get('reason');
        void request<User>('/admin/users/'+pending.id,'PATCH',{reason,enabled:!pending.enabled}).then(user=>{if(user){setUsers(current=>current.map(item=>item.id===user.id?user:item));setPending(undefined);}});
      }}><h3>{pending.name} {pending.enabled?'uitschakelen':'activeren'}</h3><label>Reden<textarea name="reason" maxLength={600} required/></label><div className="inline"><button className="button primary" disabled={busy}>Bevestigen</button><button type="button" className="button outline" onClick={()=>setPending(undefined)}>Annuleren</button></div></form>}
    </>}
    {tab==='tasks'&&<>
      <button className="button outline small" onClick={()=>void load()} disabled={busy}>Taken vernieuwen</button>
      {exports&&<p>{exports.building} exports in voorbereiding · {exports.cached} tijdelijke archieven · {size(exports.bytes)} · {exports.retentionHours} uur bewaartermijn</p>}
      <h3>Recente mediaverwerking</h3>
      {uploads.map(upload=><div className="person" key={upload.id}><span>{label[upload.state]} · {upload.mime} · {size(upload.bytes)} · <time dateTime={upload.updatedAt}>{new Date(upload.updatedAt).toLocaleString('nl-NL')}</time><br/><small>Reis {upload.tripId}</small></span>
        {upload.state==='failed'&&<button className="button outline small" disabled={busy} onClick={()=>void request<{ok:true}>('/admin/uploads/'+upload.id+'/retry','POST',{}).then(result=>{if(result)void load();})}>Verwerking opnieuw starten</button>}</div>)}
    </>}
    {tab==='audit'&&audit.map(item=><div className="person" key={item.id}><span>{label[item.action]??item.action} · <time dateTime={item.at}>{new Date(item.at).toLocaleString('nl-NL')}</time><br/><small>{item.actor} → {item.target}</small>{item.reason&&<p>{item.reason}</p>}</span></div>)}
    {next&&<button className="button outline small" disabled={busy} onClick={()=>void load(next)}>Meer laden</button>}
    {busy&&<p role="status">Laden…</p>}
  </section>;
}
