import {readFile} from 'node:fs/promises';
import {roadNetwork,type Way} from '../packages/road-matching.ts';

export {roadNetwork};

let network:Promise<ReturnType<typeof roadNetwork>|undefined>|undefined;
export function getRoadNetwork(){
  const file=process.env.GPS_NETWORK_FILE||new URL('../data/texel-roads.osm.json',import.meta.url);
  return network??=readFile(file,'utf8').then(json=>roadNetwork((JSON.parse(json) as {elements:Way[]}).elements)).catch(()=>{
    console.error('GPS-wegennet kon niet worden geladen.');
    return undefined;
  });
}
