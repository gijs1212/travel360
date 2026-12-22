import {useEffect,useState} from 'react';
import {api} from './api.ts';

type Invitation={id:string;expiresAt:string;kind:'account'|'link';targetName?:string;byName?:string};
export function Invitations({tripId,refresh}:{tripId:string;refresh:string}){
  const [items,setItems]=useState<Invitation[]>([]);
  const [error,setError]=useState('');
  const [busy,setBusy]=useState('');
  useEffect(()=>{
    let active=true;
    void api<Invitation[]>('/trips/'+tripId+'/invitations').then(items=>{if(active)setItems(items);})
      .catch(error=>{if(active)setError(error.message);});
    return ()=>{active=false;};
  },[tripId,refresh]);
  return <div className="pending-invitations">
    <h3>Openstaande uitnodigingen</h3>
    {!items.length&&!error&&<p>Er staan geen uitnodigingen open.</p>}
    {items.map(item=><div className="person" key={item.id}><span><strong>{item.kind==='link'?'Uitnodigingslink':item.targetName??'Accountuitnodiging'}</strong>{item.byName&&' · door '+item.byName} · geldig tot <time dateTime={item.expiresAt}>{new Date(item.expiresAt).toLocaleString('nl-NL',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</time></span>
      <button className="button flat small" disabled={!!busy} onClick={()=>void (async()=>{
        setBusy(item.id);setError('');
        try{await api('/trips/'+tripId+'/invitations/'+item.id,'DELETE');setItems(items=>items.filter(invite=>invite.id!==item.id));}
        catch(error){setError((error as Error).message);}
        finally{setBusy('');}
      })()}>Intrekken</button></div>)}
    {error&&<p className="error" role="alert">{error}</p>}
  </div>;
}


export function InviteTraveler({tripId,memberIds,validHours,invited}:{tripId:string;memberIds:string[];validHours:number;invited:()=>void}){
  const [query,setQuery]=useState('');
  const [people,setPeople]=useState<{uid:string;name:string;blocked?:boolean}[]>([]);
  const [error,setError]=useState('');
  const [searched,setSearched]=useState(false);
  const [busy,setBusy]=useState(false);
  async function search(){
    if(!query.trim())return;
    if(searched){setPeople([]);setSearched(false);return;}
    setBusy(true);setError('');setPeople([]);setSearched(false);
    try{const result=await api<{people:typeof people}>('/trips/'+tripId+'/invitations/lookup','POST',{email:query.trim()});setPeople(result.people.filter(person=>!person.blocked&&!memberIds.includes(person.uid)));setSearched(true);}
    catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  async function invite(uid:string){
    setBusy(true);setError('');
    try{await api('/trips/'+tripId+'/invitations','POST',{targetUid:uid,validHours});setPeople(current=>current.filter(person=>person.uid!==uid));setSearched(false);invited();}
    catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  return <div className="invite-traveler"><form className="inline" onSubmit={event=>{event.preventDefault();void search();}}><label>E-mailadres medereiziger<input type="email" autoComplete="off" required disabled={busy} value={query} onChange={event=>{setQuery(event.target.value);setPeople([]);setSearched(false);setError('');}} placeholder="naam@voorbeeld.nl"/></label><button className="button outline small" aria-expanded={searched} disabled={busy||!query.trim()}>Zoeken</button></form>{people.map(person=><div className="person" key={person.uid}><strong>{person.name}</strong><button className="button outline small" disabled={busy} onClick={()=>void invite(person.uid)}>Uitnodigen</button></div>)}{searched&&!people.length&&<p role="status">Geen beschikbare medereiziger gevonden.</p>}{error&&<p className="error" role="alert">{error}</p>}</div>;
}
