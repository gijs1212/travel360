import {readFileSync} from 'node:fs';
import type {GPSTrack} from '../packages/gps.ts';
import {prepareRoute,routePosition,type Coordinate} from '../packages/route.ts';

type RoadLeg={mode:'walk'|'car';from:string;to:string;lengthKm:number;points:Coordinate[]};
type RoadFixture={source:string;sourceUrl:string;geocoding:string;places:Record<string,{name:string;lat:number;lon:number}>;legs:RoadLeg[]};
export const roadFixture=JSON.parse(readFileSync(new URL('../data/gps-middelharnis-route.json',import.meta.url),'utf8')) as RoadFixture;

// Reproducible simulated Android fixes on two real OSM road routes. Keep raw
// jitter and the coarse fix so processing can be checked without a device.
export function gpsReplayFixture(){
  const truth:Coordinate[]=[];
  const tracks:GPSTrack[]=[];
  for(const [legIndex,leg] of roadFixture.legs.entries()){
    const route=prepareRoute({id:'fixture-'+legIndex,mode:leg.mode,source:'estimated',points:leg.points});
    const count=leg.mode==='walk'?14:46;
    const start=Date.UTC(2026,11,23,leg.mode==='walk'?10:10,leg.mode==='walk'?0:11);
    const track:GPSTrack={id:'android-'+leg.mode,uid:'owner',mode:leg.mode,points:[]};
    for(let index=0;index<count;index++){
      const progress=leg.mode==='car'&&index>=30?.78+(index-30)*.22/15:
        leg.mode==='car'?index*.55/29:index/(count-1);
      const accurate=routePosition(route,progress).center;
      truth.push(accurate);
      const drift=index%9===4?22:index%7===2?14:4;
      const sign=index%2===0?1:-1;
      const offset=drift/Math.SQRT2;
      const coordinates:Coordinate=[accurate[0]+sign*offset/69000,accurate[1]-sign*offset/111000];
      const coarse=leg.mode==='car'&&index===13;
      track.points.push({
        coordinates:coarse?[coordinates[0]+.001,coordinates[1]+.0007]:coordinates,
        time:new Date(start+index*(leg.mode==='walk'?30000:15000)+(leg.mode==='car'&&index>=30?420000:0)).toISOString(),
        accuracy:coarse?140:index%9===4?28:8,
        speed:leg.mode==='walk'?1.3:5,provider:'gps',
      });
    }
    tracks.push(track);
  }
  return {tracks,truth};
}
