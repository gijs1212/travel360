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
