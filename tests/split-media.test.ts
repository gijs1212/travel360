import {deepEqual,equal,rejects} from 'node:assert/strict';
import {test} from 'node:test';
import {Readable} from 'node:stream';
import type {IncomingMessage} from 'node:http';
import type {Upload} from '../backend/access.ts';

// Exercise the real Storage adapter against a deterministic, private in-memory Storage service.
process.env.APPWRITE_ENDPOINT='http://127.0.0.1:8080/v1';
process.env.APPWRITE_PROJECT_ID='split-test';
process.env.APPWRITE_API_KEY='test';
process.env.TRAVEL360_MAX_UPLOAD_BYTES='30000000';
const {keyFor}=await import('../backend/appwrite.ts');
const {maxChunk,needsSplit,partId,physicalIds,serveLogical,receive,deleteLogical,originalBucket,rangeForParts}=await import('../backend/media.ts');

test('gesplitste uploads herstellen na verloren bevestiging en lezen over deelgrenzen',async()=>{
  const original=globalThis.fetch;
  const data=new Uint8Array(31_000_017);
  for(let offset=0;offset<data.length;offset++)data[offset]=offset%251;
  data.set([102,116,121,112],4); // MP4 signature.
  const stored=new Map<string,Uint8Array>();
  const logical=keyFor('trip','media');
  let row: {data:string}|undefined;
  let lost=false;
  globalThis.fetch=async(input,options)=>{
    const path=new URL(String(input)).pathname;
    if(path.includes('/tablesdb/')){
      if(options?.method==='PUT'){row=JSON.parse(String(options.body)).data;return Response.json(row);}
      return row?Response.json(row):Response.json({type:'not_found'},{status:404});
    }
    if(options?.method==='POST'){
      const form=options.body as FormData;
      const id=String(form.get('fileId'));
      const bytes=new Uint8Array(await (form.get('file') as Blob).arrayBuffer());
      if(stored.has(id))return Response.json({type:'file_already_exists'},{status:409});
      stored.set(id,bytes);
      if(!lost){lost=true;throw new TypeError('Connection lost after storage');}
      return Response.json({});
    }
    const id=path.split('/')[6];
    const bytes=stored.get(id);
    if(!bytes)return Response.json({type:'not_found'},{status:404});
    if(options?.method==='DELETE'){stored.delete(id);return new Response(null,{status:204});}
    if(!path.endsWith('/view'))return Response.json({sizeOriginal:bytes.length,chunksUploaded:1});
    const range=new Headers(options?.headers).get('Range');
    const {start,end}=rangeForParts(range??undefined,bytes.length);
    return new Response(bytes.slice(start,end+1) as Uint8Array<ArrayBuffer>,{status:range?206:200});
  };
  try{
    equal(needsSplit(30_000_000),false);equal(needsSplit(data.length),true);
    function request(offset:number){
      const part=data.slice(offset,offset+maxChunk);
      return Object.assign(Readable.from([Buffer.from(part)]),{headers:{'content-type':'video/mp4','content-range':`bytes ${offset}-${offset+part.length-1}/${data.length}`,'content-length':String(part.length)}}) as unknown as IncomingMessage;
    }
    for(let offset=0;offset<data.length;offset+=maxChunk)await receive(request(offset),'trip','media','user');
    const upload=JSON.parse(row!.data) as Upload;
    equal(upload.state,'queued');equal(upload.originalSplit,true);equal(upload.received,data.length);
    equal(stored.size,6);
    await receive(request(0),'trip','media','user');
    equal(stored.size,6);
    const full=await serveLogical(originalBucket,logical,data.length,true);
    equal(Number(full.headers.get('Content-Length')),data.length);
    deepEqual(new Uint8Array(await full.arrayBuffer()),data);
    const start=maxChunk-3,end=maxChunk+6;
    const range=await serveLogical(originalBucket,logical,data.length,true,`bytes=${start}-${end}`);
    equal(range.status,206);equal(range.headers.get('Content-Range'),`bytes ${start}-${end}/${data.length}`);
    deepEqual(new Uint8Array(await range.arrayBuffer()),data.slice(start,end+1));
    const suffix=await serveLogical(originalBucket,logical,data.length,true,'bytes=-11');
    deepEqual(new Uint8Array(await suffix.arrayBuffer()),data.slice(-11));
    await rejects(serveLogical(originalBucket,logical,data.length,true,'bytes=99999999-'),{status:416});
    await deleteLogical(originalBucket,logical,data.length,true);equal(stored.size,0);
    deepEqual(physicalIds('legacy',data.length,false),['legacy']);
    equal(physicalIds(logical,data.length,true)[0],partId(logical,0));
  }finally{globalThis.fetch=original;}
});
