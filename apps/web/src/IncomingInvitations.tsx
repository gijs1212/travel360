import {useEffect,useState} from 'react';
import {api} from './api.ts';
type Invitation={id:string;tripId:string;expires:string};
export function IncomingInvitations({accepted}:{accepted:()=>void}){
  const [items,setItems]=useState<Invitation[]>([]);
  const [error,setError]=useState('');
  useEffect(()=>{void api<Invitation[]>('/invitations').then(setItems).catch(error=>setError(error.message));},[]);
  return <section className="surface"><h2>Reisuitnodigingen</h2>
    {!items.length&&<p>Je hebt geen openstaande uitnodigingen.</p>}
    {items.map(item=><div className="person" key={item.id}><span>Reisuitnodiging · geldig tot {new Date(item.expires).toLocaleDateString('nl-NL')}</span>
      {(['accept','decline'] as const).map(decision=><button key={decision} className="button outline small" onClick={()=>void api('/invitations/'+item.id+'/respond','POST',{decision}).then(()=>{
        setItems(items=>items.filter(invite=>invite.id!==item.id));if(decision==='accept')accepted();
      }).catch(error=>setError(error.message))}>{decision==='accept'?'Accepteren':'Weigeren'}</button>)}
    </div>)}
    {error&&<p className="error" role="alert">{error}</p>}
  </section>;
}
