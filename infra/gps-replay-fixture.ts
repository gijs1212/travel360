import type {GPSTrack} from '../packages/gps.ts';
import type {Coordinate} from '../packages/route.ts';

// A repeatable 30-second car trace with ordinary GPS drift, one coarse fix,
// and a seven-minute reception gap. This is simulated, not measured travel.
export function gpsReplayFixture(){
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
  return {track,truth};
}
