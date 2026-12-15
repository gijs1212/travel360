import type {Asset, Day, Route, Trip} from './domain.ts';

export type Slide = {id:string,tripId:string,dayId?:string,title:string} & (
  {kind:'cover',image?:string,subtitle:string} |
  {kind:'route',routes:Route[]} |
  {kind:'text',text:string} |
  {kind:'asset',asset:Asset}
);
export type Settings = {autoplay:boolean; photoSeconds:number; reading:'slow'|'normal'|'fast'|'manual';rotationDegreesPerSecond?:number;videoPrefetchMiB?:number};
export const defaultVideoPrefetchMiB=2;
export const defaultRotationSpeed=12;
export const maxRotationSpeed=72;
export const defaults: Settings = {autoplay:true,photoSeconds:5,reading:'normal',rotationDegreesPerSecond:defaultRotationSpeed};
export type Progress = Record<string,{last?:string; completed:string[]; revision:number}>;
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
  return items.find(item=>item.id===selected && item.type==='photo' && item.status==='ready')?.id ??
    items.find(item=>item.type==='photo' && item.status==='ready')?.id;
}
function daySlides(trip:Trip, day:Day, dayNumber:number, budget:number):Slide[] {
  const base={tripId:trip.id,dayId:day.id};
  const items=day.activities.flatMap(activity=>activity.media);
  const slides:Slide[]=[{...base,id:day.id+':cover',kind:'cover',title:'Dag '+dayNumber,subtitle:day.title,image:cover(items,day.coverId)}];
  if(day.routes.length) slides.push({...base,id:day.id+':route',kind:'route',title:day.title,routes:day.routes});
  function addText(key:string,title:string,text:string){
    paginate(text,budget).forEach((page,index)=>slides.push({...base,id:key+':text:'+index,kind:'text',title,text:page}));
  }
  addText(day.id,day.title,day.description);
  for(const activity of day.activities){
    addText(activity.id,activity.title,activity.description);
    for(const asset of activity.media.filter(item=>item.status==='ready')){
      slides.push({...base,id:asset.id+':media',kind:'asset',title:activity.title,asset});
    }
  }
  return slides;
}
export function story(trip:Trip,budget=430,selectedDays?:Set<string>,progress?:Progress):Slide[] {
  const days=trip.days.flatMap((day,index)=>{
    if(selectedDays && !selectedDays.has(day.id)) return [];
    const slides=daySlides(trip,day,index+1,budget);
    const entry=progress?.[progressKey(trip.id,day.id)];
    const pending = entry ? slides.filter(slide=>!entry.completed.includes(slide.id)) : slides;
    return pending.length ? pending : [];
  });
  if(selectedDays && !days.length) return [];
  const coverDays=selectedDays?trip.days.filter(day=>selectedDays.has(day.id)):trip.days;
  const assets=coverDays.flatMap(day=>day.activities.flatMap(activity=>activity.media));
  return [{id:trip.id+':cover',tripId:trip.id,kind:'cover',title:trip.title,subtitle:trip.members.filter(member=>member.role!=='companion').map(member=>member.name).join(' · '),image:cover(assets,trip.coverId)},...days];
}
export function unseenStory(trips:Trip[],progress:Progress,budget=430):Slide[] {
  return [...trips].sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||a.id.localeCompare(b.id)).flatMap(trip=>{
    const ordered={...trip,days:[...trip.days].sort((a,b)=>a.date.localeCompare(b.date))};
    return story(ordered,budget,new Set(ordered.days.filter(day=>day.published).map(day=>day.id)),progress);
  });
}
export function duration(slide:Slide,settings:Settings):number|undefined {
  if(!settings.autoplay) return;
  if(slide.kind==='asset') {
    if(slide.asset.type.startsWith('video')) return;
    return Math.max(2,Math.min(60,settings.photoSeconds))*1000;
  }
  if(slide.kind==='cover') return 4500;
  if(slide.kind==='route') return Math.min(16000,7500+(slide.routes.length-1)*2500);
  if(settings.reading==='manual') return;
  const visible=slide.title+' '+slide.text;
  const words=typeof Intl.Segmenter==='function'
    ? [...new Intl.Segmenter('nl',{granularity:'word'}).segment(visible)].filter(token=>token.isWordLike).length
    : (visible.match(/[\p{L}\p{N}]+/gu)??[]).length;
  const wpm={slow:150,normal:220,fast:300}[settings.reading];
  return Math.max(4,Math.ceil(60*words/wpm+2))*1000;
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

