import {equal,ok} from 'node:assert/strict';
import {test} from 'node:test';
import {estimatedSegments,sharedSegments} from '../packages/gps.ts';
import {distance} from '../packages/route.ts';
import {gpsReplayFixture} from '../infra/gps-replay-fixture.ts';

// Reproducible Android-like GPS fixes: 30-second samples at roughly 33 km/h,
// metre-scale noise, occasional 15-25 m drift, one coarse fix and a 7-minute outage.
test('realistische GPS-rit houdt kleine meetfouten en gaten herkenbaar',()=>{
  const {track,truth}=gpsReplayFixture();

  const sections=sharedSegments([track],track.id,[]);
  equal(track.points.length,60,'ruwe metingen blijven behouden');
  equal(sections.length,3,'grove meting en ontvangstgat splitsen de route');
  equal(sections.reduce((sum,section)=>sum+section.points.length,0),59);
  equal(estimatedSegments([track],[]).length,0,'een ontvangstgat wordt geen verzonnen weg');
  const visible=sections.flatMap(section=>section.points);
  const deviations=visible.map(point=>Math.min(...truth.map(expected=>distance(point,expected))));
  ok(Math.max(...deviations)<36,'kleine meetfouten blijven binnen de routeband');
  for(const section of sections)for(let index=1;index<section.points.length;index++){
    ok(distance(section.points[index-1],section.points[index])<330,'geen getekende sprong tussen metingen');
  }
});
