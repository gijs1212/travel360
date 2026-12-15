import {readFile} from 'node:fs/promises';
import type {Route} from '../packages/domain.ts';
import {distance,nearLongitude,type Coordinate} from '../packages/route.ts';

type Way={type:string;nodes:number[];tags:Record<string,string>;geometry:{lon:number;lat:number}[]};
type Mode=Route['mode'];
type Edge={a:number;b:number;start:Coordinate;end:Coordinate;meters:number;tags:Way['tags']};
type Snap={edge:Edge;point:Coordinate;offset:number;error:number};
const cell=.002;
const radius=30;
const cellIndex=(value:number)=>Math.floor(value/cell);
const noAccess=(value?:string)=>value==='no'||value==='private';

function allows(tags:Way['tags'],mode:Mode){
  if(tags.area==='yes')return false;
  if(mode==='train')return tags.railway==='rail'||tags.railway==='light_rail'||tags.railway==='subway'||tags.railway==='tram';
  const highway=tags.highway;
  if(!highway||['construction','proposed','raceway','platform'].includes(highway))return false;
  const motorOnly=/^(motorway|trunk)(_link)?$/.test(highway);
  if(mode==='car')return !noAccess(tags.motorcar??tags.motor_vehicle??tags.vehicle??tags.access)&&
    !['footway','path','pedestrian','cycleway','steps','bridleway','corridor'].includes(highway);
  if(mode==='bike')return !noAccess(tags.bicycle??tags.vehicle??tags.access)&&
    (tags.bicycle==='yes'||tags.bicycle==='designated'||(!motorOnly&&!['footway','steps','bridleway'].includes(highway)));
  return !noAccess(tags.foot??tags.access)&&(!motorOnly||tags.foot==='yes');
}

function directions(edge:Edge,mode:Mode){
  const {tags}=edge;
  if(mode==='train')return [true,true];
  const oneWay=mode==='walk'||mode==='other'?tags['oneway:foot']:
    (mode==='bike'?tags['oneway:bicycle']:tags['oneway:motor_vehicle'])??tags.oneway??(tags.junction==='roundabout'?'yes':undefined);
  return [oneWay!=='-1',!['yes','true','1'].includes(oneWay??'')];
}

export function roadNetwork(ways:Way[]){
  const edges=new Map<number,Edge[]>();
  const grid=new Map<string,Edge[]>();
  for(const way of ways){
    if(way.type!=='way'||!way.tags||way.geometry?.length!==way.nodes?.length)continue;
    for(let i=1;i<way.nodes.length;i++){
      const start:Coordinate=[way.geometry[i-1].lon,way.geometry[i-1].lat];
      const end:Coordinate=[nearLongitude(way.geometry[i].lon,start[0]),way.geometry[i].lat];
      const meters=distance(start,end);
      if(!(meters>0)||meters>5000)continue;
      const edge:Edge={a:way.nodes[i-1],b:way.nodes[i],start,end,meters,tags:way.tags};
      for(const node of [edge.a,edge.b]){
        if(!edges.has(node))edges.set(node,[]);
        edges.get(node)!.push(edge);
      }
      for(let y=cellIndex(Math.min(start[1],end[1]));y<=cellIndex(Math.max(start[1],end[1]));y++){
        for(let x=cellIndex(Math.min(start[0],end[0]));x<=cellIndex(Math.max(start[0],end[0]));x++){
          const key=x+'/'+y;
          if(!grid.has(key))grid.set(key,[]);
          grid.get(key)!.push(edge);
        }
      }
    }
  }
  function snap(point:Coordinate,mode:Mode):Snap|undefined{
    const [lon,lat]=point;
    const scale=Math.max(.02,Math.cos(lat*Math.PI/180));
    const reach=radius/110000;
    const candidates=new Set<Edge>();
    for(const longitude of [lon,lon-360,lon+360]){
      for(let y=cellIndex(lat-reach);y<=cellIndex(lat+reach);y++){
        for(let x=cellIndex(longitude-reach/scale);x<=cellIndex(longitude+reach/scale);x++){
          for(const edge of grid.get(x+'/'+y)??[])candidates.add(edge);
        }
      }
    }
    let best:Snap|undefined;
    for(const edge of candidates){
      if(!allows(edge.tags,mode))continue;
      const [x,y]=edge.start;
      const dx=(edge.end[0]-x)*scale,dy=edge.end[1]-y;
      const projection=((nearLongitude(lon,x)-x)*scale*dx+(lat-y)*dy)/(dx*dx+dy*dy);
      const offset=Math.min(1,Math.max(0,projection));
      const projected:Coordinate=[nearLongitude(x+(edge.end[0]-x)*offset,0),y+dy*offset];
      const error=distance(point,projected);
      if(error<=radius&&(!best||error<best.error))best={edge,point:projected,offset,error};
    }
    return best;
  }

  function connect(from:Snap,to:Snap,mode:Mode,limit:number):Coordinate[]|undefined{
    const [forward,backward]=directions(from.edge,mode);
    if(from.edge===to.edge&&Math.abs(to.offset-from.offset)*from.edge.meters<=limit&&
      (to.offset>=from.offset?forward:backward))return [from.point,to.point];

    type Step={node:number;cost:number;points:Coordinate[]};
    const queue:Step[]=[];
    if(forward)queue.push({node:from.edge.b,cost:(1-from.offset)*from.edge.meters,points:[from.point,from.edge.end]});
    if(backward)queue.push({node:from.edge.a,cost:from.offset*from.edge.meters,points:[from.point,from.edge.start]});
    const [finishForward,finishBackward]=directions(to.edge,mode);
    const costs=new Map<number,number>();
    let result:Coordinate[]|undefined;
    while(queue.length&&costs.size<240){
      queue.sort((a,b)=>b.cost-a.cost);
      const step=queue.pop()!;
      if(step.cost>limit)break;
      if(costs.has(step.node))continue;
      costs.set(step.node,step.cost);
      const finish=step.node===to.edge.a&&finishForward?to.offset*to.edge.meters:
        step.node===to.edge.b&&finishBackward?(1-to.offset)*to.edge.meters:Infinity;
      if(step.cost+finish<=limit){limit=step.cost+finish;result=[...step.points,to.point];}
      for(const edge of edges.get(step.node)??[]){
        if(step.cost+edge.meters>limit||!allows(edge.tags,mode))continue;
        const [along,against]=directions(edge,mode);
        if(step.node===edge.a&&along&&!costs.has(edge.b)){
          queue.push({node:edge.b,cost:step.cost+edge.meters,points:[...step.points,edge.end]});
        }else if(step.node===edge.b&&against&&!costs.has(edge.a)){
          queue.push({node:edge.a,cost:step.cost+edge.meters,points:[...step.points,edge.start]});
        }
      }
    }
    return result;
  }

  return (points:Coordinate[],mode:Mode,safeLeg:(a:Coordinate,b:Coordinate)=>boolean)=>{
    if(mode==='plane'||mode==='boat'||points.length<2)return {points};
    let from=snap(points[0],mode),matched=0;
    const output:Coordinate[]=[];
    function append(path:Coordinate[]){
      for(const point of path){
        const last=output.at(-1);
        if(!last||distance(last,point)>.05)output.push(point);
      }
    }
    for(let i=1;i<points.length;i++){
      const a=points[i-1],b=points[i];
      const to=snap(b,mode);
      const path=from&&to?connect(from,to,mode,1.7*distance(a,b)+35):undefined;
      const last=output.at(-1);
      if(path&&(!last||safeLeg(last,path[0]))&&safeLeg(a,path[0])&&safeLeg(path.at(-1)!,b)&&
        path.every((point,index)=>index===0||safeLeg(path[index-1],point))){
        append(path);matched++;
      }else append([a,b]);
      from=to;
    }
    if(!matched||output.length<2||output.length>20000||
      output.some((point,index)=>index>0&&!safeLeg(output[index-1],point)))return {points};
    return {points:output,networkMatch:matched===points.length-1?'full' as const:'partial' as const};
  };
}

let network:Promise<ReturnType<typeof roadNetwork>|undefined>|undefined;
export function getRoadNetwork(){
  const file=process.env.GPS_NETWORK_FILE||new URL('../data/texel-roads.osm.json',import.meta.url);
  return network??=readFile(file,'utf8').then(json=>roadNetwork((JSON.parse(json) as {elements:Way[]}).elements)).catch(()=>{
    console.error('GPS-wegennet kon niet worden geladen.');
    return undefined;
  });
}
