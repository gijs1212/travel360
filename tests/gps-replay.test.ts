import {equal,ok} from 'node:assert/strict';
import {test} from 'node:test';
import {estimatedSegments,sharedSegments,type GPSTrack} from '../packages/gps.ts';
import {distance,type Coordinate} from '../packages/route.ts';

// Reproducible Android-like GPS fixes: 30-second samples at roughly 33 km/h,
// metre-scale noise, occasional 15-25 m drift, one coarse fix and a 7-minute outage.
test('realistische GPS-rit houdt kleine meetfouten en gaten herkenbaar',()=>{
  const start=Date.UTC(2026,11,23,10);
  const truth:Coordinate[]=[];
  const track:GPSTrack={id:'android-replay',uid:'owner',mode:'car',points:[]};
  for(let index=0;index<60;index++){
    const accurate:Coordinate=[4.2+index*.004,51.7+index*.00025];
    truth.push(accurate);
    const drift=index%9===4?22:index%7===2?14:4;
    const heading=index%2===0?1:-1;
    const coordinates:Coordinate=[
      accurate[0]+heading*drift/69000,
      accurate[1]-heading*drift/111000,
    ];
    const coarse=index===25;
    track.points.push({
      coordinates:coarse?[coordinates[0]+.001,coordinates[1]+.0007]:coordinates,
      time:new Date(start+index*30000+(index>=40?420000:0)).toISOString(),
      accuracy:coarse?140:index%9===4?28:8,
      speed:9.2,provider:'gps',
    });
  }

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
