import {Select} from './Select.tsx';
import {lazy,Suspense,useEffect,useState} from 'react';
import type {Route,Trip} from '../../../packages/domain.ts';
import {gpsSettings,type GPSRouteEdit,type GPSRoutePart,type GPSSettings as Settings} from '../../../packages/gps.ts';
import {api} from './api.ts';
import {nl} from './nl.ts';

type Track={id:string;name:string;mode:Route['mode'];count:number};
type State=Settings&{tracks:Track[]};
type Preview={routes:Route[];parts:GPSRoutePart[];hiddenPoints:number;hiddenLegs:number;staleEdits:number};
const RouteView=lazy(()=>import('./RouteView.tsx').then(module=>({default:module.RouteView})));
const modes=Object.entries(nl.modes).map(([key,name])=><option key={key} value={key}>{name}</option>);

export function GPSSettings({tripId,dayId,saved}:{tripId:string;dayId:string;saved:(trip:Trip)=>void}){
  const [settings,setSettings]=useState<State>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const [preview,setPreview]=useState<{data:Preview;settings:State}>();
  const endpoint='/trips/'+tripId+'/gps/'+dayId;
  useEffect(()=>{
    let active=true;
    void api<State>(endpoint).then(data=>{if(active)setSettings(data);}).catch(error=>{if(active)setError(error.message);});
    return ()=>{active=false;};
  },[endpoint]);
  function updateZone(index:number,zone:Settings['zones'][number]){
    setSettings(current=>current&&({...current,zones:current.zones.map((item,position)=>index===position?zone:item)}));
  }
  function editRoute(edit:GPSRouteEdit){
    setSettings(current=>current&&({...current,routeEdits:[...(current.routeEdits??[]).filter(item=>item.segment!==edit.segment),edit]}));
  }
  async function submit(action:'preview'|'save'){
    if(!settings)return;
    setError('');setBusy(true);
    try{
      const input=gpsSettings.safeParse(settings);
      if(!input.success)throw new Error('Gebruik geldige coördinaten en een straal van 25 tot 5.000 meter.');
      if(action==='preview')setPreview({data:await api<Preview>(endpoint+'?preview=1','POST',input.data),settings});
      else saved(await api<Trip>(endpoint,'PUT',input.data));
    }catch(error){setError((error as Error).message);}
    finally{setBusy(false);}
  }
  return <section className="surface gps-settings" aria-label="Gezamenlijke GPS-route">
    <h3>Gezamenlijke GPS-route</h3>
    <p>Het hoofdspoor wordt gevolgd waar deelnemers samen reizen. Afwijkende stukken blijven aparte trajecten. Na het opslaan verwerkt Travel360 nieuwe gedeelde GPS-punten automatisch.</p>
    {!settings&&!error&&<p role="status">GPS-sporen laden…</p>}
    {settings&&<fieldset disabled={busy}>
      {settings.tracks.length>0?<label>Hoofdspoor<Select value={settings.primary??''} onChange={event=>setSettings({...settings,primary:event.target.value||undefined})}>
        <option value="">Automatisch kiezen</option>
        {settings.tracks.map(track=><option key={track.id} value={track.id}>{track.name} · {nl.modes[track.mode]} · {track.count} punten</option>)}
      </Select></label>:<p>Voor deze dag zijn nog geen gedeelde GPS-sporen beschikbaar.</p>}
      <h4>Privacyzones voor GPS-sporen</h4>
      <p>De route krijgt een onderbreking rond deze locaties. De zone zelf verschijnt niet op de bezoekerskaart.</p>
      {settings.zones.map((zone,index)=><div className="gps-zone" key={index}>
        <label>Breedtegraad<input type="number" step="any" min={-90} max={90} value={Number.isFinite(zone.center[1])?zone.center[1]:''}
          onChange={event=>updateZone(index,{...zone,center:[zone.center[0],event.target.valueAsNumber]})}/></label>
        <label>Lengtegraad<input type="number" step="any" min={-180} max={180} value={Number.isFinite(zone.center[0])?zone.center[0]:''}
          onChange={event=>updateZone(index,{...zone,center:[event.target.valueAsNumber,zone.center[1]]})}/></label>
        <label>Straal (m)<input type="number" min={25} max={5000} value={Number.isFinite(zone.radius)?zone.radius:''}
          onChange={event=>updateZone(index,{...zone,radius:event.target.valueAsNumber})}/></label>
        <button type="button" className="button flat small" onClick={()=>setSettings({...settings,zones:settings.zones.filter((_,position)=>position!==index)})}>Zone verwijderen</button>
      </div>)}
      <label>Publicatievertraging (minuten)<input type="number" min={0} max={1440} step={1}
        value={Number.isFinite(settings.delayMinutes)?settings.delayMinutes:''}
        onChange={event=>setSettings({...settings,delayMinutes:event.target.valueAsNumber})}/></label>
      <p>Bij 0 minuten verschijnt het GPS-spoor direct. Met vertraging wordt ieder punt pas na die tijd zichtbaar.</p>
      <div className="inline">
        <button type="button" className="button outline small" disabled={settings.zones.length>=10} onClick={()=>setSettings({...settings,zones:[...settings.zones,{center:[NaN,NaN],radius:150}]})}>Zone toevoegen</button>
        <button type="button" className="button outline small" aria-expanded={!!preview} onClick={()=>{if(preview)setPreview(undefined);else void submit('preview');}}>{preview?'GPS-preview sluiten':'GPS-preview openen'}</button>
        <button type="button" className="button primary small" onClick={()=>void submit('save')}>Instellingen opslaan</button>
      </div>
      {busy&&<p role="status">GPS-route berekenen…</p>}
      {preview&&<section aria-label="GPS-preview">
        <h4>GPS-route voor bezoekers</h4>
        {preview.settings!==settings&&<p role="status">Open de preview opnieuw om je laatste wijzigingen op de kaart te zien.</p>}
        <p>Privacyzones schermen {preview.data.hiddenPoints} GPS-punten en {preview.data.hiddenLegs} verbindingen tussen punten af. Op de kaart staat de zichtbare route.</p>
        {preview.data.staleEdits>0&&<p>Voor {preview.data.staleEdits} eerdere correcties is het GPS-spoor veranderd. Kies de vervoerswijze opnieuw bij het actuele segment.</p>}
        {preview.data.routes.length?<div className="timeline-map"><Suspense fallback={<p>Routekaart laden…</p>}><RouteView routes={preview.data.routes}/></Suspense></div>:<p>Er is geen route zichtbaar met deze instellingen.</p>}
        {preview.data.parts.map((part,index)=>{
          const edit=settings.routeEdits?.find(item=>item.segment===part.segment)??{segment:part.segment,mode:part.mode,cuts:[]};
          const split=Array.from({length:part.count-2},(_,position)=>position+1).find(at=>!edit.cuts.some(cut=>cut.at===at));
          return <div key={part.segment} className="media-edit"><h4>GPS-segment {index+1}{part.excursion?' · Omweg':''}</h4>
            <label>Vervoer<Select value={edit.mode} onChange={event=>editRoute({...edit,mode:event.target.value as Route['mode']})}>{modes}</Select></label>
            {edit.cuts.map((cut,cutIndex)=><div className="inline" key={cutIndex}>
              <label>Splits bij GPS-punt<input type="number" min={2} max={part.count-1} value={cut.at+1} onChange={event=>{
                const at=event.target.valueAsNumber-1;
                if(Number.isInteger(at)&&at>0&&at<part.count-1&&!edit.cuts.some((item,index)=>index!==cutIndex&&item.at===at))editRoute({...edit,cuts:edit.cuts.map((item,index)=>index===cutIndex?{...item,at}:item)});
              }}/></label>
              <label>Vervoer na splitsing<Select value={cut.mode} onChange={event=>editRoute({...edit,cuts:edit.cuts.map((item,index)=>index===cutIndex?{...item,mode:event.target.value as Route['mode']}:item)})}>{modes}</Select></label>
              <button type="button" className="button flat small" onClick={()=>editRoute({...edit,cuts:edit.cuts.filter((_,index)=>index!==cutIndex)})}>Splitsing verwijderen</button>
            </div>)}
            {split!==undefined&&edit.cuts.length<12&&<button type="button" className="button outline small" onClick={()=>{
              const midpoint=Math.floor((part.count-1)/2);
              const at=edit.cuts.some(cut=>cut.at===midpoint)?split:midpoint;
              editRoute({...edit,cuts:[...edit.cuts,{at,mode:edit.mode}]});
            }}>GPS-segment splitsen</button>}
          </div>;
        })}
      </section>}
    </fieldset>}
    {error&&<p className="error" role="alert">{error}</p>}
  </section>;
}
