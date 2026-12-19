import {Select} from './Select.tsx';
import {useEffect,useRef,useState,type FormEvent} from 'react';
import {api,type Comment} from './api.ts';

type Page={comments:Comment[];next?:string};
type Form={mode:'reply'|'edit'|'report';item:Comment};

export function Comments({tripId,target,uid,moderate,signIn,members=[]}:{tripId:string;target?:string;uid?:string;moderate?:boolean;signIn:()=>void;members?:{uid:string;name:string}[]}){
  const [comments,setComments]=useState<Comment[]>([]);
  const [next,setNext]=useState<string>();
  const [form,setForm]=useState<Form>();
  const [input,setInput]=useState('');
  const [mention,setMention]=useState('');
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const [busy,setBusy]=useState(false);
  const expanded=useRef(false);
  const textarea=useRef<HTMLTextAreaElement>(null);
  const base='/trips/'+tripId+'/comments';
  function read(cursor?:string){
    const params=new URLSearchParams({paged:'1'});
    if(target)params.set('target',target);
    if(cursor)params.set('cursor',cursor);
    return api<Page>(base+'?'+params);
  }
  function replace(page:Page){setComments(page.comments);setNext(page.next);}
  useEffect(()=>{
    let active=true;
    const refresh=()=>{
      if(expanded.current){setNotice('Er zijn nieuwe wijzigingen.');return;}
      void read().then(page=>{if(active)replace(page);}).catch(error=>{if(active)setError(error.message);});
    };
    refresh();
    const events=uid?new EventSource('/api/v1/events?trip='+encodeURIComponent(tripId)):undefined;
    events?.addEventListener('comments',refresh);
    events?.addEventListener('revoked',()=>{setComments([]);setError('Je toegang tot deze reis is gewijzigd.');events.close();});
    return ()=>{active=false;events?.close();};
  },[tripId,target,uid]);
  function action(mode:Form['mode'],item:Comment){
    setForm({mode,item});setInput(mode==='edit'?item.body:'');textarea.current?.focus();
  }
  async function mutate(path:string,method:string,data?:unknown){
    setBusy(true);setError('');setNotice('');
    try{
      await api(path,method,data);
      expanded.current=false;replace(await read());
      return true;
    }catch(error){setError((error as Error).message);return false;}
    finally{setBusy(false);}
  }
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    const path=form?base+'/'+form.item.id:base;
    const done=form?.mode==='edit'?await mutate(path,'PATCH',{body:input}):form?.mode==='report'?await mutate(path+'/report','POST',{reason:input}):
      await mutate(base,'POST',{body:input,parentId:form?.item.id,target,mentions:mention?[mention]:[]});
    if(done){if(form?.mode==='report')setNotice('Reactie gemeld.');setInput('');setMention('');setForm(undefined);}
  }
  const byID=new Map(comments.map(comment=>[comment.id,comment]));
  return <div className="comments-panel">
    {!comments.length&&!error&&<p>Er zijn nog geen reacties in dit overzicht.</p>}
    {comments.map(item=><article className={'comment'+(item.parentId?' reply':'')} key={item.id}>
      <strong>{item.author}</strong> <time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString('nl-NL')}</time>{item.editedAt&&<small> · Bewerkt</small>}
      {item.parentId&&<small> · Antwoord aan {byID.get(item.parentId)?.author??'een reiziger'}</small>}
      <p>{item.body}</p>
      {uid&&!item.removed&&<div className="inline">
        <button className="button flat small" disabled={busy} onClick={()=>action('reply',item)}>Antwoorden</button>
        <button className="button flat small" disabled={busy} aria-pressed={item.liked} onClick={()=>void mutate(base+'/'+item.id+'/like',item.liked?'DELETE':'PUT')}>Vind ik leuk · {item.likes}</button>
        {item.authorId===uid?<button className="button flat small" disabled={busy} onClick={()=>action('edit',item)}>Bewerken</button>:<button className="button flat small" disabled={busy} onClick={()=>action('report',item)}>Melden</button>}
        {(item.authorId===uid||moderate)&&<button className="button flat small" disabled={busy} onClick={()=>{if(window.confirm('Deze reactie verwijderen?'))void mutate(base+'/'+item.id,'DELETE');}}>Verwijderen</button>}
      </div>}
    </article>)}
    {next&&<button className="button outline small" onClick={()=>{
      expanded.current=true;
      void read(next).then(page=>{setComments(items=>[...new Map([...items,...page.comments].map(item=>[item.id,item])).values()]);setNext(page.next);}).catch(error=>setError(error.message));
    }}>Meer reacties laden</button>}
    {notice&&<p role="status">{notice} {expanded.current&&<button className="button flat small" onClick={()=>{expanded.current=false;setNotice('');void read().then(replace).catch(error=>setError(error.message));}}>Vernieuwen</button>}</p>}
    {error&&<p className="error" role="alert">{error}</p>}
    {uid?<form className="reply-form" onSubmit={event=>void submit(event)}>
      <label>{form?.mode==='reply'?'Antwoord aan '+form.item.author:form?.mode==='edit'?'Reactie bewerken':form?.mode==='report'?'Reden voor melding':'Schrijf een reactie'}<textarea ref={textarea} value={input} onChange={event=>setInput(event.target.value)} rows={2} maxLength={form?.mode==='report'?600:2000} required/></label>
      {(!form||form.mode==='reply')&&members.some(member=>member.uid!==uid)&&<label>Reisgenoot noemen<Select value={mention} onChange={event=>setMention(event.target.value)}><option value="">Niemand</option>{members.filter(member=>member.uid!==uid).map(member=><option key={member.uid} value={member.uid}>{member.name}</option>)}</Select></label>}
      <button className="button primary small" disabled={busy}>{form?.mode==='report'?'Versturen':form?.mode==='edit'?'Opslaan':'Plaatsen'}</button>
      {form&&<button className="button flat small" type="button" onClick={()=>{setForm(undefined);setInput('');}}>Annuleren</button>}
    </form>:<button className="button outline small" onClick={signIn}>Inloggen om te reageren</button>}
  </div>;
}
