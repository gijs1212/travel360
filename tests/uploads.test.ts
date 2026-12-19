import {deepEqual,equal,rejects} from 'node:assert/strict';
import {test} from 'node:test';
import {UploadControl,uploadFile} from '../apps/web/src/uploads.ts';
import {mayUpload} from '../apps/web/src/network.ts';

test('wifi-beleid wacht bij mobiele verbinding en start op wifi of vast netwerk',()=>{
  equal(mayUpload('wifi','cellular',true),false);
  equal(mayUpload('wifi',undefined,true),true);
  equal(mayUpload('wifi','wifi',true),true);
  equal(mayUpload('wifi','ethernet',true),true);
  equal(mayUpload('all','cellular',true),true);
  equal(mayUpload('all',undefined,true),true);
  equal(mayUpload('all','wifi',false),false);
});

test('hervatten controleert het serveroffset na een verloren ontvangstbevestiging',async()=>{
  const original=globalThis.fetch;
  const chunk=5*1024*1024;
  const file=new File([new Uint8Array(chunk+7)],'reis.mp4',{type:'video/mp4'});
  const ranges:string[]=[];
  let received=0;
  let dropped=false;
  globalThis.fetch=async(_input,options)=>{
    if(options?.method!=='PUT')return Response.json({received});
    const header=new Headers(options.headers).get('Content-Range')!;
    ranges.push(header);
    const part=options.body as Blob;
    received+=part.size;
    if(!dropped){dropped=true;throw new TypeError('Connection lost after storage');}
    return Response.json({received});
  };
  try{
    const task=new UploadControl(()=>{});
    await uploadFile('trip','media',file,task);
    equal(task.status.sent,file.size);
    deepEqual(ranges,['bytes 0-'+(chunk-1)+'/'+file.size,'bytes '+chunk+'-'+(file.size-1)+'/'+file.size]);
  }finally{globalThis.fetch=original;}
});
test('pauzeren wacht op hervatten en annuleren beëindigt ook een gepauzeerde upload',async()=>{
  const task=new UploadControl(()=>{});
  task.toggle();
  let completed=false;
  const wait=task.checkpoint().then(()=>{completed=true;});
  await Promise.resolve();
  equal(completed,false);
  task.toggle();
  await wait;
  equal(completed,true);
  task.toggle();
  const interrupted=task.checkpoint();
  task.cancel();
  await rejects(interrupted,{name:'AbortError'});
});
test('tijdelijke fout bij uploadstatus blijft herhaalbaar in de wachtrij',async()=>{
  const original=globalThis.fetch;
  globalThis.fetch=async()=>new Response(null,{status:503});
  try{
    await rejects(uploadFile('trip','media',new File(['x'],'foto.jpg',{type:'image/jpeg'}),new UploadControl(()=>{})),TypeError);
  }finally{globalThis.fetch=original;}
});


test('uploadstatus herstelt na een tijdelijke serverfout en gebruikt bevestigde offsets',async()=>{
  const original=globalThis.fetch;
  const chunk=5*1024*1024;
  const file=new File([new Uint8Array(chunk+7)],'reis.mp4',{type:'video/mp4'});
  let statusRequests=0,received=0;
  globalThis.fetch=async(_input,options)=>{
    if(options?.method!=='PUT'){
      statusRequests++;
      if(statusRequests===1)return new Response('Bad Gateway',{status:502});
      return Response.json({received});
    }
    received+=(options.body as Blob).size;
    return Response.json({received});
  };
  try{
    const task=new UploadControl(()=>{});
    await uploadFile('trip','media',file,task);
    equal(task.status.sent,file.size);
    equal(statusRequests,2);
  }finally{globalThis.fetch=original;}
});
