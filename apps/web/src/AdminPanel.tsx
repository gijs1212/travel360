import {useEffect,useState} from 'react';
import {api} from './api.ts';
import {AdminOperations} from './AdminOperations.tsx';

type Summary={users:number;publicTrips:number;friendsTrips:number;privateTrips:number;draftTrips:number;waiting:number;queued:number;processing:number;adaptive:number;failed:number;ready:number;pendingReports:number;privacyRequests:number;workerOnline?:boolean;workerLastSeenAt?:string;uptimeSeconds:number;memoryBytes:number;checkedAt:string};
type Report={id:string;kind:'privacy'|'comment'|'profile';status:string;reporterId:string;tripId?:string;profileId?:string;type?:'export'|'delete';message?:string;reason?:string;commentId?:string;createdAt?:string;resolution?:string};
type Tab='overview'|'reports'|'users'|'trips'|'tasks'|'social'|'audit';
const tabs:Record<Tab,string>={overview:'Overzicht',reports:'Meldingen',users:'Gebruikers',trips:'Openbare reizen',tasks:'Taken en exports',social:'Sociale media',audit:'Logboek'};
const initialTab=():Tab=>{const value=new URLSearchParams(location.search).get('onderdeel');return value&&Object.hasOwn(tabs,value)?value as Tab:'overview';};

export function AdminPanel(){
  const [reports,setReports]=useState<Report[]>([]);
  const [notes,setNotes]=useState<Record<string,string>>({});
  const [all,setAll]=useState(false);
  const [busy,setBusy]=useState('');
  const [error,setError]=useState('');
  const [tab,setTab]=useState<Tab>(initialTab);
  const [version,setVersion]=useState(0);
  const [summary,setSummary]=useState<Summary>();
  const [health,setHealth]=useState('controleren');
  const [loadingSummary,setLoadingSummary]=useState(false);
  async function loadSummary(){
    setLoadingSummary(true);setError('');
    const [stats,check]=await Promise.allSettled([api<Summary>('/admin/summary'),api<{state:string}>('/health/ready')]);
    if(stats.status==='fulfilled')setSummary(stats.value);else setError(stats.reason instanceof Error?stats.reason.message:'Beheergegevens laden mislukt.');
    setHealth(check.status==='fulfilled'?check.value.state:'niet bereikbaar');setLoadingSummary(false);
  }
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
  function chooseTab(next:Tab){
    setTab(next);history.replaceState(history.state,'','/beheer'+(next==='overview'?'':'?onderdeel='+next));
  }
  return <section className="admin-panel" aria-labelledby="admin-heading"><div className="section-line"><div><h1 id="admin-heading">Beheer</h1><p>Overzicht en beheer van Travel360.</p></div><button className="button outline small" onClick={()=>void (tab==='overview'?loadSummary():tab==='reports'?refresh():setVersion(value=>value+1))}>Vernieuwen</button></div>
    <nav className="admin-tabs" aria-label="Beheeronderdelen">{Object.entries(tabs).map(([key,title])=><button type="button" className="button outline small" key={key} aria-pressed={tab===key} onClick={()=>chooseTab(key as Tab)}>{title}</button>)}</nav>
    {tab==='overview'?<div className="surface">{loadingSummary&&<p role="status">Beheergegevens laden…</p>}{error&&<p className="error" role="alert">{error}</p>}{summary&&<><div className="admin-metrics">{[['Gebruikers',summary.users,'users'],['Openbare reizen',summary.publicTrips,'trips'],['Privéreizen',summary.privateTrips,'overview'],['Vriendenreizen',summary.friendsTrips,'overview'],['Concepten',summary.draftTrips,'overview'],['Wachtende uploads',summary.waiting+summary.queued,'tasks'],['In verwerking',summary.processing+summary.adaptive,'tasks'],['Mislukt',summary.failed,'tasks'],['Verwerkt',summary.ready,'tasks'],['Meldingen',summary.pendingReports+summary.privacyRequests,'reports']].map(([label,count,target])=><button type="button" className="surface" key={label} onClick={()=>chooseTab(target as Tab)}><strong>{count}</strong><span>{label}</span></button>)}</div><p>API: {health} · mediaworker: {summary.workerOnline?'actief':'geen recente status'}{summary.workerLastSeenAt?' (laatst gezien '+new Date(summary.workerLastSeenAt).toLocaleTimeString('nl-NL')+')':''} · actief sinds {Math.floor(summary.uptimeSeconds/60)} minuten · geheugengebruik {Math.round(summary.memoryBytes/1024**2)} MB · bijgewerkt {new Date(summary.checkedAt).toLocaleTimeString('nl-NL')}</p><p>Opslag en archiefvoortgang staan onder Taken en exports.</p></>}</div>:tab==='social'?<section className="surface"><h2>Sociale media</h2><p>Er is nog geen Meta Developers-app gekoppeld. Publiceren op de vaste Travel360-accounts is daarom nog niet beschikbaar.</p><p>Na de koppeling komen hier de Facebook-pagina, het professionele Instagram-account, toestemmingsverzoeken en de publicatiestatus per kanaal.</p></section>:tab!=='reports'?<div className="surface"><AdminOperations key={tab+'-'+version} tab={tab}/></div>:<div className="surface">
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
    </div>}
  </section>;
}
