import {z} from 'zod';

export const tripSlug=z.string().max(144).regex(/^[a-z0-9-]+_[a-z0-9-]+$/);
export function slugPart(text:string,max:number,fallback:string){
  return text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase()
    .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,max).replace(/-+$/g,'')||fallback;
}
export function tripLinkName(title:string,creator:string,suffix=''){
  return slugPart(title,76,'reis')+(suffix?'-'+suffix:'')+'_'+slugPart(creator,44,'reiziger');
}
