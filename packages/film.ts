import type {Asset,Route,Trip} from './domain.ts';
import {defaults,duration,paginate,type Slide} from './story.ts';
import {routeDuration} from './route.ts';

export type FilmOptions={
  mode?:'full'|'no-gps'|'no-descriptions'|'photos';days?:Set<string>;photoSeconds?:number;portrait?:boolean;
  tripTitle?:boolean;dayTitles?:boolean;activityTitles?:boolean;activityDescriptions?:boolean;descriptions?:boolean;
  covers?:boolean;photos?:boolean;videos?:boolean;gps?:boolean;
  sceneStart?:number;sceneEnd?:number;
};
export type FilmScene={asset?:Asset;routes?:Route[];chapter:number;chapterTitle:string;card:string;cardSeconds?:number;kind:'cover'|'text'|'media'|'route'};

export function filmScenes(trip:Trip,options:FilmOptions={}):FilmScene[]{
  const result:FilmScene[]=[];
  const photosOnly=options.mode==='photos';
  const covers=options.covers!==false,descriptions=options.mode!=='no-descriptions'&&options.descriptions!==false,gps=options.mode!=='no-gps'&&options.gps!==false;
  const seconds=options.photoSeconds??4;
  const photo=(assets:Asset[],id?:string)=>assets.find(asset=>asset.id===id&&asset.type.startsWith('photo')&&asset.status==='ready')??assets.find(asset=>asset.type.startsWith('photo')&&asset.status==='ready');
  const text=(body:string,title:string,chapter:number,chapterTitle:string)=>{
    const pages=paginate(body,430);
    for(const page of pages.length?pages:title?['']:[]){
      const slide:Slide={id:'film',tripId:trip.id,kind:'text',title,text:page};
      result.push({chapter,chapterTitle,kind:'text',card:[title,page].filter(Boolean).join('\n\n'),cardSeconds:(duration(slide,{...defaults,photoSeconds:seconds})??4000)/1000});
    }
  };
  const cover=(asset:Asset|undefined,title:string,chapter:number,chapterTitle:string)=>{
    if(asset||title)result.push({asset,chapter,chapterTitle,kind:'cover',card:title,cardSeconds:4.5});
  };
  if(!photosOnly&&!options.days){
    const all=[...(trip.coverAsset?[trip.coverAsset]:[]),...trip.days.flatMap(day=>day.activities.flatMap(activity=>activity.media))];
    cover(covers?photo(all,trip.coverAsset?.id??trip.coverId):undefined,options.tripTitle===false?'':trip.title,-1,trip.title);
    if(descriptions)text(trip.description,'',-1,trip.title);
    const journey=trip.days.flatMap(day=>day.routes);
    if(gps&&journey.length)result.push({routes:journey,chapter:-1,chapterTitle:trip.title,kind:'route',card:'Reisroute',cardSeconds:routeDuration(journey)/1000});
  }
  for(const [chapter,day] of trip.days.entries()){
    if(options.days&&!options.days.has(day.id))continue;
    const assets=day.activities.flatMap(activity=>activity.media);
    if(!photosOnly){
      cover(covers?photo(assets,day.coverId):undefined,options.dayTitles===false?'':'Dag '+(chapter+1)+'\n\n'+day.title,chapter,day.title);
      if(descriptions)text(day.description,'',chapter,day.title);
      if(gps&&day.routes.length)result.push({routes:day.routes,chapter,chapterTitle:day.title,kind:'route',card:day.routes.every(route=>route.source==='estimated')?'Geschatte route':'GPS-route',cardSeconds:routeDuration(day.routes)/1000});
    }
    for(const activity of day.activities){
      if(!photosOnly&&!activity.dayMedia){
        const title=options.activityTitles===false?'':activity.title;
        const body=descriptions&&options.activityDescriptions!==false?[activity.location?.name?'Locatie: '+activity.location.name:'',activity.description].filter(Boolean).join(' — '):'';
        if(title||body)text(body,title,chapter,day.title);
      }
      for(const asset of activity.media.filter(asset=>asset.status==='ready')){
        if(photosOnly?!asset.type.startsWith('photo'):asset.type.startsWith('video')?options.videos===false:options.photos===false)continue;
        result.push({asset,chapter,chapterTitle:day.title,kind:'media',card:photosOnly||!descriptions?'':asset.caption});
      }
    }
  }
  return result.slice(options.sceneStart??0,options.sceneEnd);
}

export function filmSceneSeconds(scene:FilmScene,photoSeconds=4){
  if(scene.cardSeconds!==undefined)return scene.cardSeconds;
  if(!scene.asset?.type.startsWith('video'))return photoSeconds;
  return Math.max(1,(scene.asset.clip?.end??scene.asset.durationSeconds??1)-(scene.asset.clip?.start??0));
}

export function splitFilmScenes(scenes:FilmScene[],maxSeconds:number,photoSeconds=4){
  const parts:{start:number;end:number;seconds:number;media:number}[]=[];
  let start=0,seconds=0,media=0;
  for(let index=0;index<scenes.length;index++){
    const scene=scenes[index],length=filmSceneSeconds(scene,photoSeconds);
    if(length>maxSeconds)throw new Error('Een videoclip is langer dan de gekozen maximale duur. Kort de video eerst in.');
    if(index>start&&(seconds+length>maxSeconds||media+Number(!!scene.asset)>80||index-start>=160)){
      parts.push({start,end:index,seconds,media});start=index;seconds=0;media=0;
    }
    seconds+=length;media+=Number(!!scene.asset);
  }
  if(start<scenes.length)parts.push({start,end:scenes.length,seconds,media});
  return parts;
}
