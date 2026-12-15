import type {Trip} from '../../../packages/domain.ts';
import {nl} from './nl.ts';

const fields:Record<string,string>={title:'Naam',description:'Tekst',caption:'Bijschrift',date:'Datum',location:'Bestemming',locatie:'Plaats van media',published:'Publicatie',volgorde:'Volgorde',days:'Reisdagen',activities:'Activiteiten',media:'Media'};

export function conflictLabel(path:string,...trips:Trip[]){
  const parts=path.split('.');
  const field=parts.at(-1)!;
  const context:string[]=[];
  const days=trips.flatMap(trip=>trip.days);
  const activities=days.flatMap(day=>day.activities);
  const media=activities.flatMap(activity=>activity.media);
  for(const part of parts){
    const match=/^(days|activities|media)\[([\w-]+)\]$/u.exec(part);
    if(!match)continue;
    const [,kind,id]=match;
    if(kind==='days')context.push(days.find(day=>day.id===id)?.title||'Reisdag');
    if(kind==='activities')context.push(activities.find(activity=>activity.id===id)?.title||'Activiteit');
    if(kind==='media'){
      const asset=media.find(asset=>asset.id===id);
      context.push(asset?.caption||(asset?nl.media[asset.type]:'Media-item'));
    }
  }
  if(fields[field])context.push(fields[field]);
  return context.join(' · ')||'Wijziging in de reis';
}

export function conflictValue(value:unknown):string{
  if(value===undefined||value===null)return 'Verwijderd';
  if(Array.isArray(value))return value.map(conflictValue).join('\n')||'Geen items';
  if(typeof value==='boolean')return value?'Ja':'Nee';
  if(typeof value!=='object')return String(value)||'Leeg';
  const item=value as Record<string,unknown>;
  if('activiteit' in item)return [item.dag,item.activiteit,item.bijschrift].filter(Boolean).join(' · ');
  if(typeof item.title==='string')return [item.title,item.date,item.description].filter(Boolean).join(' · ');
  if(typeof item.type==='string'&&item.type in nl.media)return [nl.media[item.type as keyof typeof nl.media],item.caption].filter(Boolean).join(' · ');
  if(typeof item.name==='string')return item.name;
  return Object.values(item).map(conflictValue).join(' · ');
}
