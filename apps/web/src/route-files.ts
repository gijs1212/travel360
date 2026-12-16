import {point,route,type Route} from '../../../packages/domain.ts';

export async function readRouteFile(file:File):Promise<Route[]>{
  if(file.size>5*1024*1024)throw new Error('Gebruik een GPX- of KML-bestand van maximaal 5 MB.');
  const text=await file.text();
  if(/<!DOCTYPE|<!ENTITY/i.test(text))throw new Error('Het routebestand bevat ongeldige metadata.');
  const xml=new DOMParser().parseFromString(text,'application/xml');
  const format=xml.documentElement.localName;
  if(xml.querySelector('parsererror')||!['gpx','kml'].includes(format))throw new Error('Gebruik een geldig GPX- of KML-bestand.');
  const elements=(tag:string)=>[...xml.getElementsByTagNameNS('*',tag)];
  let groups:Route['points'][];
  if(format==='gpx'){
    const segments=elements('trkseg');
    groups=(segments.length?segments:elements('rte')).map(segment=>[...segment.children].filter(node=>node.localName==='trkpt'||node.localName==='rtept').map(node=>{
      const longitude=node.getAttribute('lon'),latitude=node.getAttribute('lat');
      if(!longitude?.trim()||!latitude?.trim())throw new Error('Er ontbreken coördinaten in het GPX-bestand.');
      return point.parse([Number(longitude),Number(latitude)]);
    }));
  }else{
    groups=elements('LineString').map(line=>{
      const raw=line.getElementsByTagNameNS('*','coordinates')[0]?.textContent?.trim();
      return raw?raw.split(/\s+/u).map(tuple=>{
        const [longitude,latitude]=tuple.split(',');
        if(!longitude||!latitude)throw new Error('Er ontbreken coördinaten in het KML-bestand.');
        return point.parse([Number(longitude),Number(latitude)]);
      }):[];
    });
  }
  const segments=groups.filter(points=>points.length>=2);
  if(!segments.length||segments.length>90)throw new Error('Kies een bestand met 1 tot 90 routesegmenten.');
  return segments.map(points=>route.parse({id:crypto.randomUUID(),source:'estimated',mode:'other',points}));
}

export function writeGPX(title:string,routes:Route[]){
  const xml=document.implementation.createDocument('http://www.topografix.com/GPX/1/1','gpx');
  const root=xml.documentElement;
  root.setAttribute('version','1.1');root.setAttribute('creator','Travel360');
  const child=(parent:Element,name:string)=>parent.appendChild(xml.createElementNS(root.namespaceURI,name));
  child(child(root,'metadata'),'name').textContent=title;
  for(const route of routes){
    const track=child(root,'trk');
    child(track,'type').textContent=route.mode;
    const segment=child(track,'trkseg');
    for(const [longitude,latitude] of route.points){
      const location=child(segment,'trkpt');
      location.setAttribute('lat',String(latitude));location.setAttribute('lon',String(longitude));
    }
  }
  return new Blob(['<?xml version="1.0" encoding="UTF-8"?>',new XMLSerializer().serializeToString(xml)],{type:'application/gpx+xml'});
}
