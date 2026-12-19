import {useEffect,useState} from 'react';
import {api} from './api.ts';
import {AdminOperations} from './AdminOperations.tsx';

type Summary={users:number;publicTrips:number;friendsTrips:number;privateTrips:number;draftTrips:number;waiting:number;queued:number;processing:number;adaptive:number;failed:number;ready:number;pendingReports:number;privacyRequests:number;uptimeSeconds:number;memoryBytes:number;checkedAt:string};
type Report={id:string;kind:'privacy'|'comment'|'profile';status:string;reporterId:string;tripId?:string;profileId?:string;type?:'export'|'delete';message?:string;reason?:string;commentId?:string;createdAt?:string;resolution?:string};

export function AdminPanel(){
  const [reports,setReports]=useState<Report[]>([]);
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [all,setAll]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [tab,setTab]=useState<'overview'|'reports'|'users'|'tasks'|'audit'>('overview');
  const [summary,setSummary]=useState<Summary>();
  const [loadingSummary,setLoadingSummary]=useState(false);
  async function loadSummary(){setLoadingSummary(true);setError('');try{setSummary(await api<Summary>('/admin/summary'));}catch(issue){setError((issue as Error).message);}finally{setLoadingSummary(false);}}
  useEffect(()=>{if(tab==='overview')void loadSummary();},[tab]);
  const refresh=()=>api<Report[]>('/admin/reports').then(setReports).catch(issue=>setError(issue.message));
  useEffect(()=>{if(tab==='reports')void refresh();},[tab]);
  async function resolve(report:Report,hideComment=false){
    setBusy(report.id);setError('');
    try{
      await api('/admin/reports/'+report.id+'/resolve','POST',{resolution:notes[report.id],hideComment});
      await refresh();
    }catch(issue){setError((issue as Error).message);}
    finally{setBusy('');}
  }
  const visible=reports.filter(report=>all||report.status!=='resolved');
  return <section className="surface admin-panel"><div className="section-line"><h2>Beheer</h2><button className="button outline small" onClick={()=>void (tab==='overview'?loadSummary():refresh())}>Vernieuwen</button></div>
    <div className="inline" aria-label="Beheeronderdelen">{Object.entries({overview:'Overzicht',reports:'Meldingen',users:'Gebruikers',tasks:'Taken',audit:'Logboek'} as const).map(([key,title])=><button type="button" className="button outline small" key={key} aria-pressed={tab===key} onClick={()=>setTab(key as typeof tab)}>{title}</button>)}</div>
    {tab==='overview'?<>{loadingSummary&&<p role="status">Beheergegevens laden…</p>}{error&&<p className="error" role="alert">{error}</p>}{summary&&<><div className="admin-metrics">{[['Gebruikers',summary.users],['Openbare reizen',summary.publicTrips],['Privéreizen',summary.privateTrips],['Vriendenreizen',summary.friendsTrips],['Concepten',summary.draftTrips],['Wachtende uploads',summary.waiting+summary.queued],['In verwerking',summary.processing+summary.adaptive],['Mislukt',summary.failed],['Verwerkt',summary.ready],['Meldingen',summary.pendingReports+summary.privacyRequests]].map(([label,count])=><div className="surface" key={label}><strong>{count}</strong><span>{label}</span></div>)}</div><p>API actief sinds {Math.floor(summary.uptimeSeconds/60)} minuten · geheugengebruik {Math.round(summary.memoryBytes/1024**2)} MB · bijgewerkt {new Date(summary.checkedAt).toLocaleTimeString('nl-NL')}</p></>}</>:tab!=='reports'?<AdminOperations key={tab} tab={tab}/>:<>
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
