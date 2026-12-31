import test from 'node:test';
import {deepEqual,equal,ok,rejects} from 'node:assert/strict';
import type {Trip} from '../packages/domain.ts';

test('beheer toont alleen openbare samenvattingen en kan geen privéreis offline halen',async()=>{
  process.env.APPWRITE_ENDPOINT='http://appwrite.example.test/v1';
  process.env.APPWRITE_PROJECT_ID='admin-test';
  process.env.APPWRITE_API_KEY='test-only';
  const {adminPublicTrips,unpublishPublicTrip}=await import('../backend/admin.ts');
  const base:Trip={id:'public123',ownerId:'owner123',title:'Texel openbaar',description:'Verborgen conceptekst',location:'Texel',timeZone:'Europe/Amsterdam',status:'active',privacy:'public',published:true,revision:3,updatedAt:'2026-12-31T12:00:00.000Z',linkSlug:'texel-openbaar_maker',creatorName:'Maker',members:[{uid:'owner123',name:'Maker',role:'owner'}],days:[]};
  let stored={...base};
  const requests:{method:string;path:string;body?:unknown}[]=[];
  const original=globalThis.fetch;
  globalThis.fetch=async(input,init)=>{
    const url=new URL(String(input)),method=init?.method??'GET',body=init?.body?JSON.parse(String(init.body)):undefined;
    requests.push({method,path:url.pathname,body});
    const record=(trip:Trip)=>({$id:trip.id,scope:trip.id,actor:trip.ownerId,state:trip.privacy,data:JSON.stringify(trip),$createdAt:trip.updatedAt,$updatedAt:trip.updatedAt});
    if(url.pathname.endsWith('/tables/trips/rows')&&method==='GET'){
      ok(url.searchParams.getAll('queries[]').some(query=>query.includes('public')));
      return Response.json({rows:[record(stored)]});
    }
    if(url.pathname.endsWith('/tables/trips/rows/public123')&&method==='GET')return Response.json(record(stored));
    if(url.pathname.endsWith('/transactions')&&method==='POST')return Response.json({$id:'tx'});
    if(url.pathname.endsWith('/transactions/tx')&&method==='PATCH')return Response.json({});
    if(url.pathname.endsWith('/tables/trips/rows/public123')&&method==='PATCH'){
      stored=(body as {data:{data:string}}).data.data?JSON.parse((body as {data:{data:string}}).data.data):stored;
      return Response.json(record(stored));
    }
    if(url.pathname.includes('/rows')&&method==='POST')return Response.json(record(stored));
    throw new Error('Onverwacht Appwrite-verzoek: '+method+' '+url.pathname);
  };
  try{
    const result=await adminPublicTrips('texel');
    equal(result.trips.length,1);
    deepEqual(Object.keys(result.trips[0]).sort(),['creator','id','linkSlug','location','revision','title','updatedAt']);
    await rejects(unpublishPublicTrip(base.id,base.revision-1,'admin123','Test'),{status:409});
    stored={...base,privacy:'private'};
    equal((await adminPublicTrips('texel')).trips.length,0);
    await rejects(unpublishPublicTrip(base.id,base.revision,'admin123','Test'),{status:404});
    stored={...base};
    const changed=await unpublishPublicTrip(base.id,base.revision,'admin123','Schendt de huisregels');
    deepEqual(changed,{id:base.id,revision:4,published:false});
    equal(stored.published,false);
    ok(requests.some(item=>item.path.includes('/tables/audit/rows')&&item.method==='POST'&&JSON.stringify(item.body).includes('unpublish-trip')));
  }finally{globalThis.fetch=original;}
});
