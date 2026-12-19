import {call,database,endpoint,HttpError,tableNames} from '../backend/appwrite.ts';
import {storageMaxUpload,originalBucket,playbackBucket} from '../backend/media.ts';

const apply=process.argv.includes('--apply');
const allowProduction=process.argv.includes('--production');
const objective=process.env.APPWRITE_PROJECT_ID;
const production='6b1f0f530004e3c1b4c9';
const productionHost='https://appwrite.gijsoverweel.nl/v1';
const key=process.env.APPWRITE_SETUP_KEY;
const plan=[
  {kind:'database',id:database},
  ...tableNames.map(id=>({kind:'table',id,columns:['scope','actor','state','data'],indexes:['scope','actor','state']})),
  ...[originalBucket,playbackBucket].map(id=>({kind:'bucket',id,maximumFileSize:storageMaxUpload,private:true})),
];
if(!apply){
  console.log(JSON.stringify({mode:'dry-run',resources:plan},null,2));
}else{
  if(!endpoint||!objective||!key)throw new Error('Gebruik APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID en APPWRITE_SETUP_KEY.');
  const isProduction=objective===production&&endpoint===productionHost;
  if((objective===production||endpoint===productionHost)&&(!isProduction||!allowProduction))
    throw new Error('Gebruik --production uitsluitend voor het exacte Travel360-productieproject en endpoint.');
  if(allowProduction&&!isProduction)throw new Error('De productieconfiguratie komt niet overeen.');
  const auth={key};
  async function ensure(path:string,collection:string,data:unknown){
    try{await call(path,'GET',undefined,auth);}
    catch(error){
      if(!(error instanceof HttpError)||error.status!==404)throw error;
      try{await call(collection,'POST',data,auth);}
      catch(error){if(!(error instanceof HttpError)||error.status!==409)throw error;}
    }
  }
  async function active(path:string){
    for(let attempt=0;attempt<60;attempt++){
      const resource=await call<{status:string}>(path,'GET',undefined,auth);
      if(resource.status==='available')return;
      if(['failed','stuck'].includes(resource.status))throw new Error('Schema-aanmaak is mislukt: '+path);
      await new Promise(resolve=>setTimeout(resolve,1000));
    }
    throw new Error('Schema is nog niet beschikbaar: '+path);
  }
  const databasePath='/tablesdb/'+database;
  await ensure(databasePath,'/tablesdb',{databaseId:database,name:isProduction?'Travel360':'Travel360 development',enabled:true});
  for(const name of tableNames){
    const base=databasePath+'/tables';
    const item=base+'/'+name;
    await ensure(item,base,{tableId:name,name,permissions:[],rowSecurity:true,enabled:true});
    const config=await call<{rowSecurity:boolean;$permissions:string[]}>(item,'GET',undefined,auth);
    if(!config.rowSecurity||config.$permissions.length)throw new Error('Bestaande tabel heeft onveilige rechten: '+name);
    for(const attribute of ['scope','actor','state']){
      const path=item+'/columns/'+attribute;
      await ensure(path,item+'/columns/string',{key:attribute,size:80,required:true});
      await active(path);
    }
    const text=item+'/columns/data';
    await ensure(text,item+'/columns/longtext',{key:'data',required:true});
    await active(text);
    for(const attribute of ['scope','actor','state']){
      const index=item+'/indexes/'+attribute;
      await ensure(index,item+'/indexes',{key:attribute,type:'key',columns:[attribute],orders:['ASC']});
      await active(index);
    }
    console.log('Tabel gereed: '+name);
  }
  for(const bucketId of [originalBucket,playbackBucket]){
    await ensure('/storage/buckets/'+bucketId,'/storage/buckets',{bucketId,name:bucketId,permissions:[],fileSecurity:true,enabled:true,maximumFileSize:storageMaxUpload,allowedFileExtensions:['jpg','png','webp','mp4',...(bucketId===playbackBucket?['ts']:[])]});
    const config=await call<{fileSecurity:boolean;$permissions:string[]}>('/storage/buckets/'+bucketId,'GET',undefined,auth);
    if(!config.fileSecurity||config.$permissions.length)throw new Error('Opslagbucket heeft onveilige rechten: '+bucketId);
  }
  console.log('Travel360-schema is beschikbaar.');
}

