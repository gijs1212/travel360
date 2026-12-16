import {useEffect,useState} from 'react';
import {api} from './api.ts';
import {AdminOperations} from './AdminOperations.tsx';

type Report={id:string;kind:'privacy'|'comment'|'profile';status:string;reporterId:string;tripId?:string;profileId?:string;type?:'export'|'delete';message?:string;reason?:string;commentId?:string;createdAt?:string;resolution?:string};

export function AdminPanel(){
  const [reports,setReports]=useState<Report[]>([]);
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [all,setAll]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [tab,setTab]=useState<'reports'|'users'|'tasks'|'audit'>('reports');
  const refresh=()=>api<Report[]>('/admin/reports').then(setReports).catch(issue=>setError(issue.message));
  useEffect(()=>{void refresh();},[]);
  async function resolve(report:Report,hideComment=false){
    setBusy(report.id);setError('');
    try{
      await api('/admin/reports/'+report.id+'/resolve','POST',{resolution:notes[report.id],hideComment});
      await refresh();
    }catch(issue){setError((issue as Error).message);}
    finally{setBusy('');}
  }
  const visible=reports.filter(report=>all||report.status!=='resolved');
  return <section className="surface admin-panel"><div className="section-line"><h2>Beheer</h2><button className="button outline small" onClick={()=>void refresh()}>Vernieuwen</button></div>
    <div className="inline" aria-label="Beheeronderdelen">{Object.entries({reports:'Meldingen',users:'Gebruikers',tasks:'Taken',audit:'Logboek'} as const).map(([key,title])=><button type="button" className="button outline small" key={key} aria-pressed={tab===key} onClick={()=>setTab(key as typeof tab)}>{title}</button>)}</div>
    {tab!=='reports'?<AdminOperations key={tab} tab={tab}/>:<>
    <p>{reports.filter(report=>report.status!=='resolved').length} openstaande meldingen en privacyverzoeken.</p>
    <label className="switch"><input type="checkbox" checked={all} onChange={event=>setAll(event.target.checked)}/> Afgehandelde verzoeken tonen</label>
    {error&&<p className="error" role="alert">{error}</p>}
    {visible.length===0?<p>Geen verzoeken om te beoordelen.</p>:visible.map(report=><article className="admin-report" key={report.id}>
      <h3>{report.kind==='privacy'?(report.type==='delete'?'Verwijderverzoek':'Exportverzoek'):report.kind==='profile'?'Profiel gemeld':'Reactie gemeld'}</h3>
      <p>{report.message||report.reason||'Geen toelichting.'}</p>
      <small>Van {report.reporterId}{report.createdAt?' · '+new Date(report.createdAt).toLocaleString('nl-NL'):''}{report.tripId?' · Reis '+report.tripId:''}{report.profileId?' · Profiel '+report.profileId:''}</small>
      {report.status==='resolved'?<p>Afgehandeld: {report.resolution}</p>:<div className="preferences">
        <label>Afhandeling<textarea rows={2} maxLength={1000} value={notes[report.id]??''} onChange={event=>setNotes(current=>({...current,[report.id]:event.target.value}))}/></label>
        <div className="inline"><button className="button outline small" disabled={busy===report.id||!(notes[report.id]??'').trim()} onClick={()=>void resolve(report)}>Afhandelen</button>
          {report.kind==='comment'&&<button className="button outline small" disabled={busy===report.id||!(notes[report.id]??'').trim()} onClick={()=>void resolve(report,true)}>Reactie verbergen en afhandelen</button>}</div>
      </div>}
    </article>)}
    </>}
  </section>;
}
