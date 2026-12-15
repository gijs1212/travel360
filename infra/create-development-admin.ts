import {createInterface} from 'node:readline';
import {call,create,HttpError,isolatedDevelopment,keyFor,row} from '../backend/appwrite.ts';

if(!isolatedDevelopment)throw new Error('Dit script werkt uitsluitend met een geïsoleerd lokaal Appwrite-project.');

const input=createInterface({input:process.stdin,terminal:false});
const line=await new Promise<string>(resolve=>input.once('line',resolve));
input.close();
const {email,password,name}=JSON.parse(line) as {email:string;password:string;name:string};
if(!email||!password||!name)throw new Error('Naam, e-mail en wachtwoord zijn vereist.');

const id=keyFor('development-admin',email.toLowerCase());
try{await call('/users','POST',{userId:id,email,password,name});}
catch(error){if(!(error instanceof HttpError)||error.status!==409)throw error;}

const session=await call<{secret:string}>('/account/sessions/email','POST',{email,password});
const account=await call<{$id:string;labels?:string[]}>('/account','GET',undefined,{session:session.secret});
const labels=[...new Set([...(account.labels??[]),'travel360admin'])];
await call('/users/'+account.$id+'/labels','PUT',{labels});
if(!await row('profiles',account.$id))await create('profiles',account.$id,{uid:account.$id,name,bio:'',language:'nl',visibility:'public',showStats:true},
  {scope:'profiles',actor:account.$id,state:'active'});
await call('/account/sessions/current','DELETE',undefined,{session:session.secret});
console.log('Beheeraccount ingesteld in het geïsoleerde Appwrite-project. ID: '+account.$id);
