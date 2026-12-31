import {useEffect,useState} from 'react';
import {api} from './api.ts';

type User={id:string;name:string;enabled:boolean|null;verified:boolean|null;admin:boolean|null};
type Upload={id:string;state:string;tripId:string;mime:string;bytes:number;updatedAt:string};
type Audit={id:string;action:string;actor:string;target:string;at:string;reason?:string};
type Exports={building:number;cached:number;bytes:number;retentionHours:number;jobs?:{id:string;state:string;completed:number;total:number;updatedAt:string;error?:string}[]};
type Films={rendering:boolean;jobs:{id:string;state:string;completed:number;total:number;phase:string;error?:string}[]};
type PublicTrip={id:string;title:string;location:string;creator:string;updatedAt:string;revision:number;linkSlug?:string};
const size=(bytes:number)=>new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1}).format(bytes/1024**2)+' MiB';
const label:Record<string,string>={receiving:'Upload bezig',queued:'Klaargezet',processing:'Verwerken',preparing:'Voorbereiden',cancelled:'Geannuleerd',adaptive:'Streaming voorbereiden',failed:'Mislukt',ready:'Gereed','disable-user':'Account uitgeschakeld','enable-user':'Account geactiveerd','retry-upload':'Verwerking herstart','hide-comment':'Reactie verborgen','unpublish-trip':'Openbare reis offline gehaald','cancel-export':'Archiefvoorbereiding geannuleerd','cancel-film':'Filmvoorbereiding geannuleerd',resolve:'Verzoek afgehandeld'};

export function AdminOperations({tab}:{tab:'users'|'tasks'|'trips'|'audit'}){
  const [users,setUsers]=useState<User[]>([]);
  const [canManage,setCanManage]=useState(false);
  const [query,setQuery]=useState('');
  const [next,setNext]=useState<string>();
  const [uploads,setUploads]=useState<Upload[]>([]);
  const [exports,setExports]=useState<Exports>();
  const [films,setFilms]=useState<Films>();
  const [trips,setTrips]=useState<PublicTrip[]>([]);
  const [tripQuery,setTripQuery]=useState('');
  const [pendingTrip,setPendingTrip]=useState<PublicTrip>();
  const [pendingTask,setPendingTask]=useState<{id:string;kind:'exports'|'films'}>();
  const [audit,setAudit]=useState<Audit[]>([]);
  const [pending,setPending]=useState<User>();
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  async function load(cursor?:string,search=tab==='trips'?tripQuery:query){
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
      }else if(tab==='trips'){
        params.set('q',search);
        const page=await api<{trips:PublicTrip[];next?:string}>('/admin/trips?'+params);
        setTrips(current=>cursor?[...current,...page.trips]:page.trips);setNext(page.next);
      }else{
        const [items,info,movies]=await Promise.all([api<Upload[]>('/admin/uploads'),api<Exports>('/admin/exports'),api<Films>('/admin/films')]);
        setUploads(items);setExports(info);setFilms(movies);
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
  return <section aria-label={{users:'Gebruikersbeheer',tasks:'Mediataken en exports',trips:'Openbare reizen beheren',audit:'Beheerlogboek'}[tab]}>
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
      {exports?.jobs?.length?<><h3>Reisarchieven</h3>{exports.jobs.map(job=><div className="person" key={job.id}><span>{label[job.state]??job.state} · {job.completed} van {job.total} bestanden · <time dateTime={job.updatedAt}>{new Date(job.updatedAt).toLocaleString('nl-NL')}</time>{job.error&&<small>{job.error}</small>}</span>{job.state==='preparing'&&<button className="button outline small" onClick={()=>setPendingTask(current=>current?.id===job.id?undefined:{id:job.id,kind:'exports'})}>Annuleren</button>}</div>)}</>:null}
      {films&&<><h3>Reisfilms voor tv</h3><p>{films.rendering?'Er wordt nu een film samengesteld.':'Er wordt nu geen film samengesteld.'}</p>{films.jobs.map(job=><div className="person" key={job.id}><span>{label[job.state]??job.state} · {job.completed} van {job.total} onderdelen · {job.phase}{job.error&&<small>{job.error}</small>}</span>{job.state==='preparing'&&<button className="button outline small" onClick={()=>setPendingTask(current=>current?.id===job.id?undefined:{id:job.id,kind:'films'})}>Annuleren</button>}</div>)}</>}
      {pendingTask&&<form className="surface" onSubmit={event=>{event.preventDefault();const reason=new FormData(event.currentTarget).get('reason');void request<{ok:true}>('/admin/'+pendingTask.kind+'/'+pendingTask.id+'/cancel','POST',{reason}).then(result=>{if(result){setPendingTask(undefined);void load();}});}}><h3>{pendingTask.kind==='films'?'Film':'Reisarchief'} annuleren</h3><label>Reden<textarea name="reason" maxLength={600} required/></label><div className="inline"><button className="button primary" disabled={busy}>Voorbereiding stoppen</button><button type="button" className="button outline" onClick={()=>setPendingTask(undefined)}>Terug</button></div></form>}
      <h3>Recente mediaverwerking</h3>
      {uploads.map(upload=><div className="person" key={upload.id}><span>{label[upload.state]} · {upload.mime} · {size(upload.bytes)} · <time dateTime={upload.updatedAt}>{new Date(upload.updatedAt).toLocaleString('nl-NL')}</time><br/><small>Reis {upload.tripId}</small></span>
        {upload.state==='failed'&&<button className="button outline small" disabled={busy} onClick={()=>void request<{ok:true}>('/admin/uploads/'+upload.id+'/retry','POST',{}).then(result=>{if(result)void load();})}>Verwerking opnieuw starten</button>}</div>)}
    </>}
    {tab==='trips'&&<>
      <p>Alleen gepubliceerde openbare reizen verschijnen hier. Privéreizen en concepten blijven afgeschermd.</p>
      <form className="inline" onSubmit={event=>{event.preventDefault();setNext(undefined);void load(undefined,tripQuery);}}><label>Openbare reis zoeken<input value={tripQuery} onChange={event=>setTripQuery(event.target.value)} maxLength={160} placeholder="Reisnaam, plaats of maker"/></label><button className="button outline" disabled={busy}>Zoeken</button></form>
      {trips.length?trips.map(trip=><article className="person admin-trip" key={trip.id}><div><strong>{trip.title}</strong><p>{trip.location}{trip.creator?' · '+trip.creator:''} · bijgewerkt {new Date(trip.updatedAt).toLocaleDateString('nl-NL')}</p></div><div className="inline"><a className="button outline small" href={'/reis/'+(trip.linkSlug??trip.id)}>Openbare reis bekijken</a><button className="button outline small" aria-expanded={pendingTrip?.id===trip.id} onClick={()=>setPendingTrip(current=>current?.id===trip.id?undefined:trip)}>Offline halen</button></div></article>):!busy&&<p>Geen openbare reizen gevonden.</p>}
      {pendingTrip&&<form className="surface" onSubmit={event=>{
        event.preventDefault();const reason=new FormData(event.currentTarget).get('reason');
        void request<{id:string}>('/admin/trips/'+pendingTrip.id+'/unpublish','POST',{revision:pendingTrip.revision,reason}).then(result=>{if(result){setPendingTrip(undefined);void load(undefined,tripQuery);}});
      }}><h3>‘{pendingTrip.title}’ offline halen</h3><p>De reis verdwijnt uit de openbare weergave. De eigenaar kan later opnieuw publiceren.</p><label>Reden<textarea name="reason" maxLength={600} required/></label><div className="inline"><button className="button primary" disabled={busy}>Reis offline halen</button><button type="button" className="button outline" onClick={()=>setPendingTrip(undefined)}>Annuleren</button></div></form>}
    </>}
    {tab==='audit'&&audit.map(item=><div className="person" key={item.id}><span>{label[item.action]??item.action} · <time dateTime={item.at}>{new Date(item.at).toLocaleString('nl-NL')}</time><br/><small>{item.actor} → {item.target}</small>{item.reason&&<p>{item.reason}</p>}</span></div>)}
    {next&&<button className="button outline small" disabled={busy} onClick={()=>void load(next)}>Meer laden</button>}
    {busy&&<p role="status">Laden…</p>}
  </section>;
}
