import {photoPlaces,type Asset,type Trip} from '../../../packages/domain.ts';
import {prepareRoute} from '../../../packages/route.ts';

const escape=(value:string)=>value.replace(/[&<>"']/gu,character=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]!));

function dataURL(blob:Blob):Promise<string>{
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result));
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function routeDrawing(day:Trip['days'][number]){
  const sections=day.routes.map(route=>prepareRoute(route).points);
  const places=photoPlaces(day).map(place=>[...place.point]);
  if(!sections.length&&!places.length)return '';
  let west=Infinity,east=-Infinity,north=-Infinity,south=Infinity,last:number|undefined;
  for(const section of [...sections,places])for(const point of section){
    if(last!==undefined)point[0]+=360*Math.round((last-point[0])/360);
    last=point[0];west=Math.min(west,point[0]);east=Math.max(east,point[0]);south=Math.min(south,point[1]);north=Math.max(north,point[1]);
  }
  const longitudeScale=Math.max(.01,Math.cos((south+north)*Math.PI/360));
  const scale=Math.min(560/Math.max(.00001,(east-west)*longitudeScale),230/Math.max(.00001,north-south));
  const project=([x,y]:number[])=>[(310+(x-(west+east)/2)*scale*longitudeScale).toFixed(1),(140+((north+south)/2-y)*scale).toFixed(1)];
  const lines=sections.map(section=>`<polyline points="${section.map(project).join(' ')}"/>`).join('');
  const dots=places.map(point=>{const [cx,cy]=project(point);return `<circle cx="${cx}" cy="${cy}" r="7" fill="#1c625a"/>`;}).join('');
  const label=places.length?'Fotoplekken':'Route uit het reisdagboek';
  return `<figure><svg viewBox="0 0 620 280" role="img" aria-label="${label} · ${escape(day.title)}"><g fill="none" stroke="#1c625a" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${lines}${dots}</g></svg><figcaption>${label}</figcaption></figure>`;
}

export async function makeTripBook(trip:Trip,source:(asset:Asset)=>Promise<Blob>,mode:'html'|'print'){
  let bytes=0;
  const days:string[]=[];
  for(const day of trip.days){
    const activities:string[]=[];
    for(const activity of day.activities){
      const items:string[]=[];
      for(const asset of activity.media){
        if(asset.status!=='ready'||mode==='print'&&asset.type.startsWith('video'))continue;
        const file=await source(asset);
        bytes+=file.size;
        if(bytes>120*1024*1024)throw new Error('Gebruik voor dit grotere reisbestand de .travel360-export. Het reisboek ondersteunt maximaal 120 MiB aan media.');
        const image=asset.mime.startsWith('image/');
        if(image?!['image/jpeg','image/webp','image/png'].includes(file.type):file.type!=='video/mp4')throw new Error('Een mediabestand heeft een onverwacht formaat.');
        const url=await dataURL(file);
        const caption=escape(asset.caption);
        const alt=escape(asset.alt||asset.caption||activity.title);
        const content=image?`<img alt="${alt}" src="${url}">`:`<video aria-label="${alt}" src="${url}" controls playsinline preload="metadata"></video>`;
        items.push(`<figure>${content}${caption?`<figcaption>${caption}</figcaption>`:''}${asset.type.endsWith('360')?'<small>360°-bronbeeld</small>':''}</figure>`);
      }
      activities.push(`<article><h3>${escape(activity.title)}</h3><p>${escape(activity.description)}</p>${items.join('')}</article>`);
    }
    days.push(`<section id="day-${days.length+1}"><small>${escape(day.date)}${day.location?' · '+escape(day.location):''}</small><h2>${escape(day.title)}</h2><p>${escape(day.description)}</p>${routeDrawing(day)}${activities.join('')}</section>`);
  }
  const navigation=mode==='html'?`<nav aria-label="Reisdagen"><ul>${trip.days.map((day,index)=>`<li><a href="#day-${index+1}">${escape(day.title)}</a></li>`).join('')}</ul></nav>`:'';
  return '<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; media-src data:; style-src \'unsafe-inline\'; base-uri \'none\'; form-action \'none\'">'+
    `<title>${escape(trip.title)}</title><style>
    body{font:16px/1.6 system-ui,sans-serif;color:#181818;background:#fff;margin:0 auto;padding:24px;max-width:740px}
    h1,h2,h3{line-height:1.15} p{white-space:pre-wrap} a{color:#174a53} img,video,svg{display:block;max-width:100%;max-height:70vh;margin:auto;border-radius:16px} svg{width:100%;background:#eef0f0}
    figure{margin:20px auto;text-align:center} figcaption,small{color:#555} section{border-top:1px solid #ccc;padding-top:24px;margin-top:24px}
    @media print{body{padding:0} section{break-before:page;border:0;margin:0} figure{break-inside:avoid} img,svg{max-height:55vh}}
    </style></head><body><header><h1>${escape(trip.title)}</h1><p>${escape(trip.description)}</p></header>${navigation}<main>${days.join('')}</main></body></html>`;
}

export function printTripBook(html:string){
  const frame=document.createElement('iframe');
  frame.title='Afdrukvoorbeeld reisboek';
  frame.style.cssText='position:fixed;inset:auto 0 0 auto;width:1px;height:1px;border:0;';
  frame.addEventListener('load',()=>{
    const page=frame.contentWindow;
    if(!page){frame.remove();return;}
    page.addEventListener('afterprint',()=>frame.remove(),{once:true});
    page.focus();page.print();
  },{once:true});
  frame.srcdoc=html;
  document.body.append(frame);
}
