import {equal,throws} from 'node:assert/strict';
import {test} from 'node:test';
import {dateInTrip,dateTimeInZone,daysUntilStart,newDayDate,publication} from '../packages/publication.ts';
import {forViewer,type Trip} from '../packages/domain.ts';
const trip:Trip={id:'trip',ownerId:'owner',title:'Vakantie',description:'',location:'',timeZone:'Europe/Amsterdam',status:'planned',privacy:'public',published:false,revision:1,updatedAt:'2026-07-01T10:00:00Z',startDate:'2026-07-02',endDate:'2026-07-04',gpsMode:'none',members:[{uid:'owner',name:'Reiziger',role:'owner'}],days:[{id:'day',date:'2026-07-02',title:'Dag',description:'',published:true,revision:1,routes:[],activities:[]}]};
test('geplande dagen volgen lokale reisdatum en publicatie is begrensd',()=>{
  const now=Date.parse('2026-07-01T10:00:00Z');
  equal(daysUntilStart(trip,now),1);
  equal(dateInTrip(trip,'2026-07-01'),false);equal(dateInTrip(trip,'2026-07-05'),false);equal(dateInTrip(trip,'2026-07-02'),true);
  const planned=publication({...trip,published:true,scheduledAt:'2026-07-01T12:00:00Z'},now);
  equal(planned.published,false);equal(planned.days[0].published,false);equal(planned.days[0].scheduledAt,'2026-07-01T22:00:00.000Z');
  const published=publication({...planned,scheduledAt:'2026-07-01T09:00:00Z'},now);
  equal(published.published,true);equal(published.scheduledAt,undefined);equal(published.days[0].published,false);
  const due=publication(published,Date.parse('2026-07-01T22:00:00Z'));
  equal(due.days[0].published,true);equal(due.days[0].scheduledAt,undefined);
});
test('publicatietijd wordt in de reiszone opgeslagen',()=>{
  equal(dateTimeInZone('2026-12-19T15:00','Europe/Amsterdam'),'2026-12-19T14:00:00.000Z');
  equal(dateTimeInZone('2026-07-02T00:00','Europe/Amsterdam'),'2026-07-01T22:00:00.000Z');
  throws(()=>dateTimeInZone('2026-03-29T02:30','Europe/Amsterdam'));
  equal(forViewer({...trip,startDate:'2070-06-01',days:[{...trip.days[0],date:'2070-06-01'}],published:true}).days.length,0);
});

test('alle reisstatussen begrenzen de kalender inclusief beide grensdatums',()=>{
  const now=Date.parse('2026-07-01T10:00:00Z');
  for(const status of ['planned','active','complete'] as const){
    const bounded={...trip,status};
    equal(dateInTrip(bounded,'2026-07-01'),false);
    equal(dateInTrip(bounded,'2026-07-02'),true);
    equal(dateInTrip(bounded,'2026-07-04'),true);
    equal(dateInTrip(bounded,'2026-07-05'),false);
    equal(dateInTrip(bounded,'2026-07-20'),false);
    equal(dateInTrip({...bounded,endDate:undefined},'2026-07-20'),true);
    equal(newDayDate(bounded,now),'2026-07-02');
    equal(dateInTrip(bounded,newDayDate(bounded,Date.parse('2026-07-20T10:00:00Z'))),true);
  }
  equal(newDayDate({...trip,status:'complete',days:[]},Date.parse('2026-07-20T10:00:00Z')),'2026-07-02');
});
