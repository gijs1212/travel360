import type {Trip} from './domain.ts';

export function localTripDate(timeZone:string,now=Date.now()){
  return new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
}
export function dateTimeInZone(value:string,timeZone:string){
  const target=Date.parse(value+'Z');
  if(!Number.isFinite(target))throw new Error('Kies een geldige datum en tijd.');
  const formatter=new Intl.DateTimeFormat('sv-SE',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
  let timestamp=target;
  for(let i=0;i<3;i++)timestamp+=target-Date.parse(formatter.format(timestamp).replace(' ','T')+'Z');
  if(Date.parse(formatter.format(timestamp).replace(' ','T')+'Z')!==target)throw new Error('Deze lokale tijd bestaat niet. Kies een andere tijd.');
  return new Date(timestamp).toISOString();
}
export function daysUntilStart(trip:Trip,now=Date.now()){
  return trip.status==='planned'&&trip.startDate?Math.max(0,Math.round((Date.parse(trip.startDate)-Date.parse(localTripDate(trip.timeZone,now)))/86400000)):0;
}
export function dateInTrip(trip:Trip,date:string){
  return (!trip.startDate||date>=trip.startDate)&&(!trip.endDate||date<=trip.endDate);
}
export function newDayDate(trip:Trip,now=Date.now()){
  const today=localTripDate(trip.timeZone,now);
  const preferred=trip.status==='complete'?trip.days.at(-1)?.date??trip.startDate??today:
    [today,trip.startDate??today,trip.days.at(-1)?.date??today].sort().at(-1)!;
  if(trip.startDate&&preferred<trip.startDate)return trip.startDate;
  if(trip.endDate&&preferred>trip.endDate)return trip.endDate;
  return preferred;
}
export function publication(trip:Trip,now=Date.now()):Trip{
  const scheduled=trip.scheduledAt&&Date.parse(trip.scheduledAt)>now;
  const publish=trip.published||!!trip.scheduledAt&&!scheduled;
  const today=localTripDate(trip.timeZone,now);
  return {...trip,published:scheduled?false:publish,scheduledAt:scheduled?trip.scheduledAt:undefined,
    days:trip.days.map(day=>{
      if(trip.status!=='planned')return day;
      if(day.date>today)return {...day,published:false,scheduledAt:dateTimeInZone(day.date+'T00:00',trip.timeZone)};
      return {...day,published:true,scheduledAt:undefined};
    })};
}
