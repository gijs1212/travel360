import {Select} from './Select.tsx';
import {lazy,Suspense,useState} from 'react';
import type {Route,Trip} from '../../../packages/domain.ts';
import {prepareRoute} from '../../../packages/route.ts';
import {nl} from './nl.ts';

const WorldMap=lazy(()=>import('./WorldMap.tsx').then(module=>({default:module.WorldMap})));
const km=new Intl.NumberFormat('nl-NL',{maximumFractionDigits:1});

export function ProfileStats({trips,styleURL,open}:{trips:Trip[];styleURL?:string;open:(trip:Trip)=>void}){
  const [year,setYear]=useState('');
  const years=[...new Set(trips.flatMap(trip=>trip.days.map(day=>day.date.slice(0,4))))].sort().reverse();
  const summaries=trips.map(trip=>{
    const days=trip.days.filter(day=>!year||day.date.startsWith(year+'-'));
    const uniqueRoutes=new Set<string>();
    const segments=days.flatMap(day=>day.routes).filter(route=>{
      const key=route.mode+JSON.stringify(route.points);
      if(uniqueRoutes.has(key))return false;
      uniqueRoutes.add(key);return !route.excursion;
    });
    const transport=new Map<Route['mode'],number>();
    for(const segment of segments)transport.set(segment.mode,(transport.get(segment.mode)??0)+prepareRoute(segment).total);
    const media=days.flatMap(day=>day.activities.flatMap(activity=>activity.media)).filter(asset=>asset.status==='ready');
    const coordinates=days.flatMap(day=>day.activities).find(activity=>activity.location?.coordinates)?.location?.coordinates??segments[0]?.points[0];
    return {trip,days,media,transport,distance:[...transport.values()].reduce((sum,length)=>sum+length,0),coordinates};
  }).filter(summary=>summary.days.length>0);
  const distanceByMode=new Map<Route['mode'],number>();
  for(const summary of summaries)for(const [mode,meters] of summary.transport)distanceByMode.set(mode,(distanceByMode.get(mode)??0)+meters);
  const media=summaries.flatMap(summary=>summary.media);
  return <section className="surface" aria-label="Reisstatistieken"><h2>Reisstatistieken</h2>
    <label>Reisjaar<Select value={year} onChange={event=>setYear(event.target.value)}><option value="">Alle jaren</option>{years.map(year=><option key={year}>{year}</option>)}</Select></label>
    <dl className="travel-numbers">
      <div><dt>Reizen</dt><dd>{summaries.length}</dd></div>
      <div><dt>Reisdagen</dt><dd>{summaries.reduce((sum,summary)=>sum+summary.days.length,0)}</dd></div>
      <div><dt>Afstand hoofdroute</dt><dd>{km.format([...distanceByMode.values()].reduce((sum,length)=>sum+length,0)/1000)} km</dd></div>
      {Object.entries(nl.media).map(([type,title])=><div key={type}><dt>{title}</dt><dd>{media.filter(item=>item.type===type).length}</dd></div>)}
    </dl>
    {!!distanceByMode.size&&<ul>{[...distanceByMode].map(([mode,distance])=><li key={mode}>{nl.modes[mode]} · {km.format(distance/1000)} km</li>)}</ul>}
    {summaries.some(summary=>summary.coordinates)&&<Suspense fallback={<p>Wereldkaart laden…</p>}><WorldMap items={summaries.flatMap(summary=>summary.coordinates?[{trip:summary.trip,coordinates:summary.coordinates}]:[])} styleURL={styleURL} open={open}/></Suspense>}
    {summaries.length>0&&<div className="table-scroll"><table><caption>Reizen vergelijken</caption><thead><tr><th>Reis</th><th>Dagen</th><th>Afstand</th><th>Media</th></tr></thead><tbody>
      {summaries.map(summary=><tr key={summary.trip.id}><th scope="row"><button className="button flat small" onClick={()=>open(summary.trip)}>{summary.trip.title}</button></th><td>{summary.days.length}</td><td>{km.format(summary.distance/1000)} km</td><td>{summary.media.length}</td></tr>)}
    </tbody></table></div>}
  </section>;
}
