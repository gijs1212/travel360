import {equal,ok} from 'node:assert/strict';
import {test} from 'node:test';
import {estimatedSegments,sharedSegments} from '../packages/gps.ts';
import {distance,prepareRoute} from '../packages/route.ts';
import {gpsReplayFixture,roadFixture} from '../infra/gps-replay-fixture.ts';

test('lopen en rijden volgen wegpunten terwijl kleine GPS-fouten gladder worden',()=>{
  const {tracks,truth}=gpsReplayFixture();
  const raw=tracks.flatMap(track=>track.points);
  const sections=sharedSegments(tracks,tracks[0].id,[]);
  equal(raw.length,60,'ruwe metingen blijven behouden');
  equal(roadFixture.legs[0].mode,'walk');
  equal(roadFixture.legs[1].mode,'car');
  equal(roadFixture.legs[0].from,'home');
  equal(roadFixture.legs[0].to,'college');
  equal(roadFixture.legs[1].to,'athletics');
  for(const leg of roadFixture.legs){
    const length=prepareRoute({id:'road-check',mode:leg.mode,source:'estimated',points:leg.points}).total;
    ok(Math.abs(length-leg.lengthKm*1000)<leg.lengthKm*100,'de vastgelegde wegroute houdt zijn afstand');
  }
  equal(sections.length,4,'lopen, grove fix en ontvangstgat blijven aparte routestukken');
  equal(sections[0].mode,'walk');
  ok(sections.slice(1).every(section=>section.mode==='car'));
  equal(estimatedSegments(tracks,[]).length,0,'een ontvangstgat wordt geen verzonnen weg');

  const visible=sections.flatMap(section=>section.points);
  const accepted=raw.map((point,index)=>({point,index})).filter(({point})=>(point.accuracy??0)<=80);
  equal(visible.length,accepted.length);
  const average=(values:number[])=>values.reduce((sum,value)=>sum+value,0)/values.length;
  const before=accepted.map(({point,index})=>distance(point.coordinates,truth[index]));
  const after=visible.map((point,position)=>distance(point,truth[accepted[position].index]));
  ok(average(after)<average(before)*.8,'normale GPS-ruis wordt merkbaar gladgestreken');
  ok(Math.max(...after)<35,'de zichtbare route blijft vlak bij de wegen');
  for(const section of sections)for(let index=1;index<section.points.length;index++){
    ok(distance(section.points[index-1],section.points[index])<100,'geen getekende sprong door de uitval');
  }
});
