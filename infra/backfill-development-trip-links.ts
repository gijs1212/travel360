import {isolatedDevelopment,keyFor,listAll,row} from '../backend/appwrite.ts';
import {mutate,type History} from '../backend/trips.ts';
import type {Trip} from '../packages/domain.ts';

if(!isolatedDevelopment)throw new Error('Gebruik uitsluitend het geïsoleerde Appwrite-project.');
let migrated=0;
for(const entry of await listAll<Trip>('trips',{})){
  if(entry.state==='deleted'||entry.value.linkSlug)continue;
  const trip=entry.value;
  const first=(await row<History>('audit',keyFor(trip.id,'revision','1')))?.value.trip??trip;
  const creatorName=first.creatorName??first.members.find(member=>member.uid===first.ownerId)?.name;
  const original={...trip,creatorName};
  await mutate(original,{...original,revision:trip.revision+1});
  migrated++;
}
console.log(`${migrated} bestaande reizen hebben nu een leesbare link.`);
