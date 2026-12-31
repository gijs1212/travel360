export const pagePaths={home:'/',trips:'/reizen',local:'/bibliotheek',search:'/zoeken',settings:'/instellingen',admin:'/beheer',privacy:'/privacy',deleteAccount:'/account-verwijderen'} as const;
export type Page=keyof typeof pagePaths;

import {tripSlug} from '../../../packages/links.ts';
import type {Trip} from '../../../packages/domain.ts';

export const cloudTripPath=(trip:Trip)=>'/reis/'+(trip.linkSlug??trip.id);
export const profilePath=(uid:string)=>'/profiel/'+uid;
export const tripDetailsEndpoint=(key:string)=>tripSlug.safeParse(key).success?'/trip-links/'+key:'/trips/'+key;

export function readLocation():{page:Page;detail?:{id:string;local:boolean};profile?:string}{
  const path=location.pathname.replace(/\/$/,'')||'/';
  const detail=path.match(/^\/(reis|bibliotheek|profiel)\/([\w-]{1,144})$/);
  if(detail){
    const local=detail[1]==='bibliotheek';
    const from=history.state?.travel360From;
    const page=typeof from==='string'&&Object.hasOwn(pagePaths,from)?from as Page:local?'local':detail[1]==='profiel'?'home':'trips';
    if(detail[1]==='profiel')return detail[2].length<=36?{page,profile:detail[2]}:{page};
    if(local&&detail[2].length>36)return {page};
    return {page,detail:{id:detail[2],local}};
  }
  const page=(Object.keys(pagePaths) as Page[]).find(page=>pagePaths[page]===path)??'home';
  return {page};
}
