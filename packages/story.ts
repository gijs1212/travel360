import {dayGPSMode,photoPlaces,type Asset,type Day,type Route,type Trip} from './domain.ts';

import {manualWaypoints} from './route.ts';

export type Slide = {id:string,tripId:string,dayId?:string,activityId?:string,title:string} & (
  {kind:'cover',image?:string,position?:Asset['coverPosition'],subtitle:string} |
  {kind:'route',routes:Route[],waypoints?:ReturnType<typeof manualWaypoints>} |
  {kind:'places',places:ReturnType<typeof photoPlaces>} |
  {kind:'text',text:string} |
  {kind:'asset',asset:Asset}
);
export type Settings = {autoplay:boolean; photoSeconds:number; reading:'slow'|'normal'|'fast'|'manual';rotationDegreesPerSecond?:number;videoPrefetchMiB?:number};
export const defaultVideoPrefetchMiB=2;
export const defaultRotationSpeed=12;
export const togetherTextBudget=300;
export type WatchState={id:string;tripId:string;leader:string;slideId:string;paused:boolean;seconds:number;fraction?:number;durationMs?:number|null;camera?:{yaw:number;pitch:number}|null;updatedAt:string;expiresAt:string};
export function watchFraction(state:WatchState,now=Date.now()){
  const elapsed=state.paused||!state.durationMs?0:Math.min(3000,Math.max(0,now-Date.parse(state.updatedAt)))/state.durationMs;
  return Math.max(0,Math.min(1,(state.fraction??0)+elapsed));
}
export const maxRotationSpeed=72;
export const rotationSpeeds=[0,3,6,12,24,36,maxRotationSpeed];
export const defaults: Settings = {autoplay:true,photoSeconds:5,reading:'normal',rotationDegreesPerSecond:defaultRotationSpeed};
export type Progress = Record<string,{last?:string;completed:string[];revision:number;seenRevision?:number}>;
export const progressKey = (tripId:string,dayId:string) => tripId + '/' + dayId;

export function paginate(text:string,budget:number):string[] {
  const pages:string[]=[];
  let page='';
  for(const word of text.trim().split(/\s+/u).filter(Boolean)){
    if(page && page.length+word.length+1>budget){pages.push(page); page='';}
    page+=(page?' ':'')+word;
  }
  if(page) pages.push(page);
  return pages;
}
function cover(items:Asset[], selected?:string) {
  const asset=items.find(item=>item.id===selected && item.type==='photo' && item.status==='ready') ??
    items.find(item=>item.type==='photo' && item.status==='ready');
  return {image:asset?.id,position:asset?.coverPosition};
}
function daySlides(trip:Trip, day:Day, dayNumber:number, budget:number):Slide[] {
  const base={tripId:trip.id,dayId:day.id};
  const items=day.activities.flatMap(activity=>activity.media);
  const slides:Slide[]=[{...base,id:day.id+':cover',kind:'cover',title:'Dag '+dayNumber,subtitle:[day.title,day.location].filter(Boolean).join(' · '),...cover(items,day.coverId)}];
  const description=day.description;
  paginate(description,budget).forEach((text,index)=>slides.push({...base,id:day.id+':text:'+index,kind:'text',title:day.title,text}));
  const waypoints=manualWaypoints(day);
  if(day.routes.length||waypoints?.length) slides.push({...base,id:day.id+':route',kind:'route',title:day.title,routes:day.routes,waypoints});
  if(dayGPSMode(trip,day)==='photos'){
    const places=photoPlaces(day);
    if(places.length)slides.push({...base,id:day.id+':places',kind:'places',title:'Fotoplekken',places});
  }
  function addText(key:string,title:string,text:string,activityId?:string){
    paginate(text,budget).forEach((page,index)=>slides.push({...base,id:key+':text:'+index,kind:'text',title,text:page,activityId}));
  }
  for(const activity of day.activities){
    if(!activity.dayMedia)addText(activity.id,activity.title,[activity.location?.name?'Locatie: '+activity.location.name:'',activity.description].filter(Boolean).join(' — '),activity.id);
    for(const asset of activity.media.filter(item=>item.status==='ready')){
      slides.push({...base,id:asset.id+':media',kind:'asset',title:activity.title,asset,activityId:activity.id});
    }
  }
  return slides;
}
export function story(trip:Trip,budget=430,selectedDays?:Set<string>,progress?:Progress,journey?:Route[],includeTripIntro=true):Slide[] {
  const days=trip.days.flatMap((day,index)=>{
    if(selectedDays && !selectedDays.has(day.id)) return [];
    const slides=daySlides(trip,day,index+1,budget);
    const entry=progress?.[progressKey(trip.id,day.id)];
    if(entry?.seenRevision===day.revision)return [];
    const pending = entry ? slides.filter(slide=>!entry.completed.includes(slide.id)) : slides;
    return pending.length ? pending : [];
  });
  if(selectedDays && !days.length) return [];
  const coverDays=selectedDays?trip.days.filter(day=>selectedDays.has(day.id)):trip.days;
  const assets=[...(trip.coverAsset?[trip.coverAsset]:[]),...coverDays.flatMap(day=>day.activities.flatMap(activity=>activity.media))];
  const intro:Slide[]=includeTripIntro?[{id:trip.id+':cover',tripId:trip.id,kind:'cover',title:trip.title,subtitle:trip.members.filter(member=>member.role!=='companion').map(member=>member.name).join(' · '),...cover(assets,trip.coverAsset?.id??trip.coverId)}]:[];
  if(!selectedDays){
    paginate(trip.description,budget).forEach((text,index)=>intro.push({id:trip.id+':text:'+index,tripId:trip.id,kind:'text',title:trip.title,text}));
    const routes=journey??trip.days.flatMap(day=>day.routes);
    if(routes.length)intro.push({id:trip.id+':journey-route',tripId:trip.id,kind:'route',title:'De hele reis',routes});
  }
  return [...intro,...days];
}
export function unseenStory(trips:Trip[],progress:Progress,budget=430):Slide[] {
  return [...trips].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id)).flatMap(trip=>{
    const ordered={...trip,days:[...trip.days].sort((a,b)=>a.date.localeCompare(b.date))};
    return story(ordered,budget,new Set(ordered.days.filter(day=>day.published).map(day=>day.id)),progress);
  });
}
export function duration(slide:Slide,settings:Settings,reducedMotion=false):number|undefined {
  if(!settings.autoplay) return;
  if(slide.kind==='asset') {
    if(slide.asset.type.startsWith('video')) return;
    if(slide.asset.type==='photo360'){
      const speed=settings.rotationDegreesPerSecond??defaultRotationSpeed;
      if(!speed)return;
      if(!reducedMotion)return 360000/speed;
    }
    return Math.max(2,Math.min(60,settings.photoSeconds))*1000;
  }
  if(slide.kind==='cover') return 4500;
  if(slide.kind==='places') return 5000;
  if(slide.kind==='route') return slide.waypoints?.length?Math.max(5000,slide.waypoints.length*2500):Math.min(16000,7500+(slide.routes.length-1)*2500);
  if(settings.reading==='manual') return;
  const visible=slide.title+' '+slide.text;
  const {Segmenter}=Intl as typeof Intl&{Segmenter?:new(locale:string,options:{granularity:'word'})=>{segment:(text:string)=>Iterable<{isWordLike?:boolean}>}};
  const words=typeof Segmenter==='function'
    ? [...new Segmenter('nl',{granularity:'word'}).segment(visible)].filter(token=>token.isWordLike).length
    : (visible.match(/[\p{L}\p{N}]+/gu)??[]).length;
  const wpm={slow:150,normal:220,fast:300}[settings.reading];
  return Math.max(4,Math.ceil(60*words/wpm+2))*1000;
}

export function estimatedDuration(slides:Slide[],settings:Settings){
  let seconds=0,incomplete=false;
  for(const slide of slides){
    if(slide.kind==='asset'&&slide.asset.type.startsWith('video')){
      const {durationSeconds,clip}=slide.asset;
      const end=durationSeconds===undefined?undefined:Math.min(durationSeconds,clip?.end??durationSeconds);
      if(end===undefined){incomplete=true;continue;}
      seconds+=end-(clip?.start&&clip.start<end?clip.start:0);
      continue;
    }
    const time=duration(slide,{...settings,autoplay:true});
    if(time===undefined)incomplete=true;
    else seconds+=time/1000;
  }
  return {seconds,incomplete};
}

export function prefetchWindow(slides:Slide[],index:number,settings:Settings):Slide[] {
  const result:Slide[]=[];
  let time=0,images=0;
  for(const slide of slides.slice(index+1)){
    if(result.length>=8||time>=60000)break;
    if(slide.kind==='asset'&&slide.asset.type.startsWith('video'))break;
    if(slide.kind==='asset'||(slide.kind==='cover'&&slide.image)){
      if(images>=4)break;
      images++;
      result.push(slide);
    }
    time+=duration(slide,{...settings,autoplay:true})??10000;
  }
  return result;
}

