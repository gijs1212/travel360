import type {Day,Route} from './domain.ts';

export type Coordinate=Route['points'][number];
const rad=Math.PI/180;
const deg=180/Math.PI;
const radius=6371008.8;
export function nearLongitude(longitude:number,anchor:number){
  return anchor+((longitude-anchor+540)%360+360)%360-180;
}
export function unwrap(points:Coordinate[]):Coordinate[]{
  const result:Coordinate[]=[];
  for(const [lon,lat] of points)result.push([nearLongitude(lon,result.at(-1)?.[0]??lon),lat]);
  return result;
}
export function distance(a:Coordinate,b:Coordinate){
  const dLat=(b[1]-a[1])*rad;
  const dLon=(nearLongitude(b[0],a[0])-a[0])*rad;
  const hav=Math.sin(dLat/2)**2+Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin(dLon/2)**2;
  return 2*radius*Math.asin(Math.min(1,Math.sqrt(Math.max(0,hav))));
}
export function bearing(a:Coordinate,b:Coordinate){
  const longitude=(nearLongitude(b[0],a[0])-a[0])*rad;
  const y=Math.sin(longitude)*Math.cos(b[1]*rad);
  const x=Math.cos(a[1]*rad)*Math.sin(b[1]*rad)-Math.sin(a[1]*rad)*Math.cos(b[1]*rad)*Math.cos(longitude);
  return (Math.atan2(y,x)*deg+360)%360;
}
export function interpolate(a:Coordinate,b:Coordinate,fraction:number):Coordinate{
  const f=Math.min(1,Math.max(0,fraction));
  const longitude=nearLongitude(b[0],a[0]);
  const angle=distance(a,b)/radius;
  if(angle<1e-8||Math.abs(Math.sin(angle))<1e-8)return [a[0]+(longitude-a[0])*f,a[1]+(b[1]-a[1])*f];
  const p=Math.sin((1-f)*angle)/Math.sin(angle),q=Math.sin(f*angle)/Math.sin(angle);
  const aLat=a[1]*rad,bLat=b[1]*rad,aLon=a[0]*rad,bLon=longitude*rad;
  const x=p*Math.cos(aLat)*Math.cos(aLon)+q*Math.cos(bLat)*Math.cos(bLon);
  const y=p*Math.cos(aLat)*Math.sin(aLon)+q*Math.cos(bLat)*Math.sin(bLon);
  const z=p*Math.sin(aLat)+q*Math.sin(bLat);
  return [nearLongitude(Math.atan2(y,x)*deg,a[0]),Math.atan2(z,Math.hypot(x,y))*deg];
}
export function prepareRoute(route:Route){
  const points=unwrap(route.points);
  const cumulative=[0];
  let span=0;
  let south=90,north=-90,west=Infinity,east=-Infinity;
  for(let i=0;i<points.length;i++){
    const [lon,lat]=points[i];
    south=Math.min(south,lat);north=Math.max(north,lat);west=Math.min(west,lon);east=Math.max(east,lon);
    if(i>0)cumulative.push(cumulative[i-1]+distance(points[i-1],points[i]));
  }
  span=Math.max(.006,north-south,(east-west)*Math.cos((north+south)/2*rad));
  return {points,cumulative,total:cumulative.at(-1)??0,zoom:Math.min(16,Math.max(2,Math.log2(250/span)))};
}
export function routePosition(route:ReturnType<typeof prepareRoute>,fraction:number){
  const current=Math.min(1,Math.max(0,fraction))*route.total;
  let left=0,right=route.points.length-1;
  while(right-left>1){
    const middle=(left+right)>>1;
    if(route.cumulative[middle]<=current)left=middle;
    else right=middle;
  }
  const span=route.cumulative[right]-route.cumulative[left];
  const center=interpolate(route.points[left],route.points[right],span>0?(current-route.cumulative[left])/span:0);
  return {center,points:[...route.points.slice(0,left+1),center]};
}

export function routePlayback(routes:ReturnType<typeof prepareRoute>[],progress:number){
  const weights=routes.map(route=>Math.max(500,route.total));
  const total=weights.reduce((sum,value)=>sum+value,0);
  const position=Math.max(0,Math.min(1,progress))*total;
  let segment=0,passed=0;
  while(segment<routes.length-1&&position>=passed+weights[segment])passed+=weights[segment++];
  const route=routes[segment];
  const previous=routes[segment-1];
  const local=Math.min(1,(position-passed)/weights[segment]);
  const end=previous?.points.at(-1);
  const start=route.points[0];
  const gap=end?distance(end,start):0;
  const transition=end&&(gap>=1||Math.abs(previous.zoom-route.zoom)>.02)?0.24:0;
  const fraction=Math.max(0,(local-transition)/(1-transition));
  const active=routePosition(route,fraction);
  const travelled=routes.slice(0,segment).reduce((sum,item)=>sum+item.total,0)+route.total*fraction;
  const targetIndex=Math.min(route.points.length-1,active.points.length-1);
  const heading=bearing(route.points[Math.max(0,targetIndex-1)],route.points[targetIndex]);
  const movingBetween=!!transition&&local<transition;
  const t=movingBetween?local/transition:1;
  const eased=t*t*(3-2*t);
  return {
    segment,points:active.points,
    center:movingBetween&&end?gap<1000?interpolate(end,start,eased):end:active.center,
    zoom:movingBetween?previous.zoom+(route.zoom-previous.zoom)*eased:route.zoom,
    inGap:movingBetween&&gap>=1,
    travelled,heading,
  };
}

export function routeDuration(routes:Route[],waypoints=0){
  if(waypoints)return Math.max(5000,waypoints*2500);
  const base=7500+Math.max(0,routes.length-1)*2500;
  return Math.min(60000,Math.max(base,routes.some(route=>route.mode==='plane')?36000:routes.some(route=>route.mode==='car'||route.mode==='train')?26000:0));
}


export function manualWaypoints(day:Day){
  const manual=day.manualRoute;
  if(!manual?.places.length)return undefined;
  const coordinates=manual.coordinates;
  if(coordinates?.length===manual.places.length)return coordinates.map((point,index)=>({point,title:manual.places[index]}));
  const route=day.routes[0];
  if(!route)return undefined;
  // Older trips without saved waypoint coordinates can show their known endpoints.
  return [{point:route.points[0],title:manual.places[0]},{point:route.points.at(-1)!,title:manual.places.at(-1)!}];
}

export function waypointIndex(count:number,progress:number){
  return Math.min(count-1,Math.floor(Math.max(0,Math.min(1,progress))*count));
}
