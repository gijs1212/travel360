import {deepEqual,equal,ok} from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {changeGPSMode,dayGPSMode,recordsGPSOnDate,canManage,canRead,companionEdits,companionChangesAllowed,tripContent,forViewer,trip,type Trip} from '../packages/domain.ts';
import {mergeTrip} from '../packages/merge.ts';
import {defaults,duration,paginate,prefetchWindow,story,unseenStory,watchFraction,type Progress,type Slide} from '../packages/story.ts';
import {manifest} from '../packages/archive.ts';
import {distance,interpolate,prepareRoute,routeDuration,routePlayback,routePosition,waypointIndex} from '../packages/route.ts';
import {estimatedSegments,privateLeg,sharedSegments,type GPSTrack} from '../packages/gps.ts';
import {roadNetwork} from '../backend/road-matching.ts';
import {estimateDayRoute} from '../backend/location-routing.ts';
import {cornerMask,routeFrames} from '../backend/movie.ts';
import {filmScenes,splitFilmScenes} from '../packages/film.ts';

function journey(id='trip-one'):Trip{
  return trip.parse({
    id,ownerId:'owner',title:'Kustweg',description:'Reis langs de kust',location:'IJsland',
    status:'active',privacy:'private',timeZone:'Atlantic/Reykjavik',published:true,revision:1,updatedAt:'2026-04-04T16:00:00Z',
    members:[{uid:'owner',name:'Alex',role:'owner'},{uid:'host',name:'Alex',role:'host'},{uid:'companion',name:'Kim',role:'companion'}],
    days:[{id:'one',date:'2026-03-20',title:'De haven',description:'Bij eb vertrokken.',published:true,revision:1,routes:[{id:'route-one',source:'recorded',mode:'walk',points:[[-21.9,64],[-21.8,64]]}],activities:[
      {id:'activity-one',authorId:'companion',title:'Lopen',description:'Langs de kade.',media:[
        {id:'one-photo',type:'photo',mime:'image/jpeg',caption:'De haven'},
        {id:'one-video',type:'video',mime:'video/mp4',caption:''},
        {id:'one-sphere',type:'photo360',mime:'image/webp',caption:''},
        {id:'one-motion',type:'video360',mime:'video/mp4',caption:''},
      ]}]},
      {id:'two',date:'2026-03-21',title:'De heuvels',description:'',published:false,revision:1,routes:[],activities:[]}],
  });
}

test('reismatrix beschermt privé, vrienden en concepten',()=>{
  const base=journey();
  for(const uid of ['owner','host','companion'])equal(canRead(base,uid),true);
  for(const uid of [undefined,'friend','stranger'])equal(canRead(base,uid,true),false);
  const friends={...base,privacy:'friends' as const};
  equal(canRead(friends,'friend',true),true);
  equal(canRead(friends,'friend',true,true),false);
  equal(canRead(friends,'follower',false),false);
  equal(canRead({...base,privacy:'public'},undefined),true);
  equal(canRead({...base,privacy:'public',published:false},undefined),false);
  equal(canManage(base,'companion'),false);
  equal(canManage(base,'host'),true);
  deepEqual(forViewer(base).days.map(day=>day.id),['one']);
  deepEqual(forViewer(base).members.map(member=>member.uid),['owner','host']);
  equal(forViewer(base,'companion').days.length,2);
});
test('verhaalvolgorde behoudt ieder media-item en slaat lege dia’s over',()=>{
  const queue=story({...journey(),description:'De volledige reis'});
  deepEqual(queue.map(slide=>slide.kind),['cover','text','route','cover','text','route','text','asset','asset','asset','asset','cover']);
  deepEqual(queue.filter(slide=>slide.kind==='asset').map(slide=>slide.asset.type),['photo','video','photo360','video360']);
  equal(new Set(queue.map(slide=>slide.id)).size,queue.length);
});
test('gekozen dagen bevatten geen reisintro of niet gekozen dag',()=>{
  const trip=journey();
  const chosen=trip.days[0];
  const slides=story(trip,430,new Set([chosen.id]),undefined,undefined,false);
  ok(slides.length>0);
  ok(slides.every(slide=>slide.dayId===chosen.id));
  equal(slides[0].kind,'cover');
});
test('filmselectie gebruikt dag-ID en laat media staan als activiteitstekst uitgaat',()=>{
  const trip=journey();
  const sameNames={...trip,days:[trip.days[0],{...trip.days[1],title:trip.days[0].title}]};
  const selected=filmScenes(sameNames,{days:new Set(['two'])});
  deepEqual(selected.map(scene=>scene.chapter),[1]);
  equal(selected[0].card.includes('De haven'),true);
  const withoutActivities=filmScenes(trip,{days:new Set(['one']),activityTitles:false,descriptions:false});
  deepEqual(withoutActivities.filter(scene=>scene.asset&&!scene.card).map(scene=>scene.asset?.id),['one-photo','one-video','one-sphere','one-motion']);
  ok(withoutActivities.every(scene=>!scene.card.includes('Langs de kade')));
});
test('film rondt de zichtbare fotohoeken af binnen het zwarte kader',()=>{
  const mask=cornerMask(100,160,100,50);
  const alpha=(x:number,y:number)=>mask[(y*100+x)*4+3];
  equal(alpha(0,55),255);
  equal(alpha(22,55),0);
  equal(alpha(0,0),0);
});
test('filmmodi houden namen, beschrijvingen, GPS en foto’s afzonderlijk',()=>{
  const trip=journey();
  const full=filmScenes(trip);
  ok(full.some(scene=>scene.kind==='route'));
  ok(full.some(scene=>scene.card.includes('Bij eb vertrokken')));
  const noGps=filmScenes(trip,{mode:'no-gps'});
  ok(noGps.every(scene=>scene.kind!=='route'));
  const noDescriptions=filmScenes(trip,{mode:'no-descriptions'});
  ok(noDescriptions.some(scene=>scene.card.includes('De haven')));
  ok(noDescriptions.some(scene=>scene.card==='Lopen'));
  ok(noDescriptions.every(scene=>!scene.card.includes('Bij eb vertrokken')&&!scene.card.includes('Langs de kade')));
  const photos=filmScenes(trip,{mode:'photos'});
  deepEqual(photos.map(scene=>scene.asset?.id),['one-photo','one-sphere']);
  ok(photos.every(scene=>scene.kind==='media'&&!scene.card));
  deepEqual(splitFilmScenes(photos,5,5).map(part=>[part.start,part.end]),[[0,1],[1,2]]);
  deepEqual(filmScenes(trip,{mode:'photos',sceneStart:1,sceneEnd:2}).map(scene=>scene.asset?.id),['one-sphere']);
});
test('GPS-filmbeelden tekenen de route vooruit zonder lege frames',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'travel360-film-test-'));
  try{
    const result=await routeFrames(directory,0,journey().days[0].routes,1,new AbortController().signal);
    equal(result.frames,4);
    const first=await readFile(result.path(0)),last=await readFile(result.path(3));
    ok(first.subarray(0,14).toString().startsWith('P6\n360 640'));
    ok(!first.equals(last));
    const header=last.indexOf('\n255\n')+5,marker=(Math.round(640*.57)*360+180)*3+header;
    deepEqual([...last.subarray(marker,marker+3)],[250,253,255]);
  }finally{await rm(directory,{force:true,recursive:true});}
});
test('handmatig gekozen locaties springen in volgorde, ook als de geschatte route extra bochten bevat',()=>{
  const base=journey();
  const day=base.days[0];
  const coordinates:[number,number][]=[[-21.9,64],[-21.8,64.1],[-21.7,64.2]];
  const manual={places:['Haven','Centrum','Hotel'],coordinates,mode:'car' as const};
  const item={...day,manualRoute:manual,routes:[{...day.routes[0],source:'estimated' as const,points:[coordinates[0],[-21.85,64.05] as [number,number],...coordinates.slice(1)]}]};
  const slide=story({...base,days:[item]}).find(slide=>slide.kind==='route'&&slide.dayId===day.id);
  ok(slide?.kind==='route');
  deepEqual(slide.waypoints?.map(stop=>stop.point),coordinates);
  deepEqual([0,.2,.34,.65,.67,1].map(progress=>waypointIndex(3,progress)),[0,0,1,1,2,2]);
  const single=story({...base,days:[{...item,routes:[],manualRoute:{...manual,places:['Haven'],coordinates:[coordinates[0]]}}]}).find(slide=>slide.kind==='route');
  ok(single);
  equal(single.waypoints?.length,1);
  equal(waypointIndex(1,1),0);
});
test('GPS-keuze wijzigen behoudt eerdere routes en blokkeert opname op nieuwe dagen zonder GPS',()=>{
  const base={...journey(),gpsMode:'android' as const,startDate:'2026-03-20'};
  const disabled=changeGPSMode(base,'none');
  const added={...disabled.days[1],id:'new-day',date:'2026-03-22',gpsMode:'none' as const};
  const changed=trip.parse({...disabled,days:[...disabled.days,added]});
  deepEqual(changed.days[0].routes,base.days[0].routes);
  equal(dayGPSMode(changed,changed.days[0]),'android');
  equal(recordsGPSOnDate(changed,'2026-03-20'),true);
  equal(recordsGPSOnDate(changed,'2026-03-22'),false);
  equal(recordsGPSOnDate(changed,'2026-03-23'),false);
  const manual=changeGPSMode(changed,'manual');
  equal(dayGPSMode(manual,manual.days[0]),'android');
  equal(dayGPSMode(manual,manual.days[2]),'manual');
  equal(recordsGPSOnDate(manual,'2026-03-22'),false);
  const resumed=changeGPSMode(changed,'android');
  equal(recordsGPSOnDate(resumed,'2026-03-22'),true);
  equal(recordsGPSOnDate(resumed,'2026-03-23'),true);
});
test('een activiteitlocatie verschijnt ook zonder activiteittekst in het verhaal',()=>{
  const base=journey();
  const day=base.days[0];
  const activity={...day.activities[0],description:'',location:{name:'Sarajevo'}};
  const slides=story({...base,days:[{...day,activities:[activity]}]});
  const slide=slides.find(slide=>slide.kind==='text'&&slide.activityId===activity.id);
  ok(slide?.kind==='text');
  equal(slide.text,'Locatie: Sarajevo');
});
test('timer volgt fotoduur, paginering, taal en werkelijk video-einde',()=>{
  const text:Slide={id:'a',tripId:'b',kind:'text',title:'Kust',text:Array(29).fill('water').join(' ')};
  equal(duration(text,{...defaults,reading:'slow'}),14000);
  equal(duration(text,defaults),11000);
  equal(duration(text,{...defaults,reading:'fast'}),8000);
  equal(duration(text,{...defaults,reading:'manual'}),undefined);
  const video=story(journey()).find(slide=>slide.kind==='asset'&&slide.asset.type==='video360');
  ok(video);equal(duration(video,defaults),undefined);
  const sphere=story(journey()).find(slide=>slide.kind==='asset'&&slide.asset.type==='photo360');
  ok(sphere);equal(duration(sphere,{...defaults,photoSeconds:11}),30000);
  equal(duration(sphere,{...defaults,photoSeconds:2,rotationDegreesPerSecond:72}),5000);
  equal(duration(sphere,{...defaults,rotationDegreesPerSecond:0}),undefined);
  equal(duration(sphere,{...defaults,photoSeconds:11},true),11000);
  equal(duration(sphere,{...defaults,autoplay:false}),undefined);
  deepEqual(paginate('De kust is mooi',8),['De kust','is mooi']);
});
test('speler laadt beperkt vooruit en stopt voor video',()=>{
  const slides=story(journey());
  const ahead=prefetchWindow(slides,0,defaults);
  ok(ahead.length>0&&ahead.length<=4);
  ok(ahead.every(slide=>slide.kind!=='asset'||!slide.asset.type.startsWith('video')));
  ok(!ahead.some(slide=>slide.kind==='asset'&&slide.asset.id==='one-sphere'));
});
test('nieuwe media verschijnen zonder alle afgeronde dia’s opnieuw te tonen',()=>{
  const first=journey();
  const second=journey('trip-two');
  second.updatedAt='2026-04-05T16:00:00Z';
  const progress:Progress={'trip-one/one':{revision:1,completed:story(first).filter(slide=>slide.dayId==='one').map(slide=>slide.id)}};
  let queue=unseenStory([first,second],progress);
  equal(queue[0].tripId,'trip-two');
  ok(queue.every(slide=>slide.tripId==='trip-two'));
  first.days[0].activities[0].media.push({id:'extra',type:'photo',mime:'image/webp',caption:'',status:'ready'});
  queue=unseenStory([first,second],progress);
  deepEqual(queue.filter(slide=>slide.tripId==='trip-one').map(slide=>slide.id),['trip-one:cover','extra:media']);
  ok(queue.every(slide=>slide.dayId!=='two'));
});
test('archiefschema weigert paden buiten de bibliotheek en onbekende versies',()=>{
  const file={id:'one-photo',path:'media/one-photo.jpg',sha256:'a'.repeat(64),bytes:10};
  equal(manifest.safeParse({schemaVersion:1,trip:journey(),files:[file]}).success,true);
  equal(manifest.safeParse({schemaVersion:2,trip:journey(),files:[file]}).success,false);
  equal(manifest.safeParse({schemaVersion:1,trip:journey(),files:[{...file,path:'../one-photo.jpg'}]}).success,false);
});
test('geodesische route volgt de korte kant bij de datumgrens',()=>{
  const start:[number,number]=[179,45],end:[number,number]=[-179,45];
  const middle=interpolate(start,end,.5);
  ok(Math.abs(middle[0]-180)<.01);
  ok(middle[1]>45);
  ok(distance(start,end)<160000);
  const route=prepareRoute({id:'route',mode:'plane',source:'recorded',points:[start,end]});
  equal(route.points[1][0],181);
  ok(Math.abs(routePosition(route,.5).center[0]-180)<.01);
  const frame=routePlayback([route],.5);
  ok(frame.travelled>0&&frame.travelled<route.total);
  ok(frame.heading>0&&frame.heading<180);
});
test('gedeelde GPS-sporen houden omwegen apart en verbinden geen lijn door een privacyzone',()=>{
  const coordinates=(points:[number,number][])=>points.map((coordinates,index)=>({
    coordinates,time:new Date(Date.UTC(2026,6,4,10,0,index*30)).toISOString(),
  }));
  const main:GPSTrack={id:'main',uid:'owner',mode:'walk',points:coordinates([[-.003,0],[-.002,0],[.002,0],[.003,0]])};
  const second:GPSTrack={id:'second',uid:'companion',mode:'walk',points:coordinates([[-.003,.0001],[-.002,.0001],[.002,.003],[.003,.003]])};
  const result=sharedSegments([main,second],main.id,[{center:[0,0],radius:50}]);
  deepEqual(result.map(segment=>segment.points),[
    [[-.003,0],[-.002,0]],[[.002,0],[.003,0]],[[.002,.003],[.003,.003]],
  ]);
  deepEqual(result.map(segment=>segment.excursion),[false,false,true]);
});
test('grote GPS-onderbreking tekent geen gereden weg en laat het voertuig wachten',()=>{
  const first=prepareRoute({id:'first',mode:'walk',source:'recorded',points:[[179.8,0],[179.9,0]]});
  const second=prepareRoute({id:'second',mode:'bike',source:'recorded',points:[[180.1,0],[180.2,0]]});
  const boundary=routePlayback([first,second],.5);
  const midway=routePlayback([first,second],.56);
  ok(distance(boundary.center,[179.9,0])<1);
  ok(distance(midway.center,[179.9,0])<1);
  equal(midway.inGap,true);
  deepEqual(midway.points,[second.points[0],second.points[0]]);
  equal(routePlayback([first,second],.8).inGap,false);
});
test('lange autorit toont nauwkeurige stukken en geschatte verbindingen apart',()=>{
  const coordinates:[number,number][]=[[4.16,51.75],[4.17,51.73],[4.23,51.70],[4.39,51.65],[4.435,51.697],[4.39,51.65],[4.18,51.72],[4.16,51.75]];
  const accuracies=[8,120,200,200,8,200,200,7];
  const track:GPSTrack={id:'drive',uid:'owner',mode:'other',points:coordinates.map((point,index)=>({coordinates:point,time:new Date(Date.UTC(2026,11,23,12,index*7)).toISOString(),accuracy:accuracies[index]}))};
  const estimated=estimatedSegments([track],[]);
  equal(estimated.length,2);
  equal(estimated[0].mode,'car');
  equal(estimated[1].mode,'car');
  deepEqual(estimated[0].points.at(-1),coordinates[4]);
  deepEqual(estimated[1].points.at(-1),coordinates[7]);
  equal(sharedSegments([track],undefined,[]).length,0);
  ok(routeDuration([{id:'car',mode:'car',source:'estimated',points:coordinates}])>=26000);
  ok(routeDuration([{id:'plane',mode:'plane',source:'recorded',points:coordinates}])>=36000);
});
test('bewaarde wegmatcher blijft beschikbaar voor later gebruik',()=>{
  const corner:[number,number]=[4.0002,53.0003];
  const makeWay=(tags:Record<string,string>,nodes:number[],points:[number,number][])=>({
    type:'way',tags,nodes,geometry:points.map(([lon,lat])=>({lon,lat})),
  });
  const match=roadNetwork([
    makeWay({highway:'residential'},[1,2],[[4,53],corner]),
    makeWay({highway:'residential'},[2,3],[corner,[4.0006,53.0003]]),
    makeWay({railway:'rail'},[4,5],[[4,53.01],[4.001,53.01]]),
  ]);
  const gps:[number,number][]=[[4,53.00002],[4.00059,53.00029]];
  const safe=()=>true;
  for(const mode of ['walk','bike','car','other'] as const){
    const result=match(gps,mode,safe);
    equal(result.networkMatch,'full');
    ok(result.points.some(point=>distance(point,corner)<.01));
  }
  for(const mode of ['boat','plane','train'] as const)deepEqual(match(gps,mode,safe),{points:gps});
  const rail:[number,number][]=[[4,53.01003],[4.0008,53.01003]];
  equal(match(rail,'train',safe).networkMatch,'full');
  const away:[number,number][]=[[4,52.98],[4.0001,52.981]];
  deepEqual(match(away,'bike',safe),{points:away});
  deepEqual(match(gps,'walk',(a,b)=>!privateLeg(a,b,[{center:corner,radius:25}])),{points:gps});
});
test('handmatig ingevoerde route blijft tijdelijk op de gekozen punten',async()=>{
  const day=journey().days[0];
  const routes=await estimateDayRoute({...day,manualRoute:{places:['Vertrek','Aankomst'],coordinates:[[4.15,51.75],[4.43,51.69]],mode:'car'}});
  deepEqual(routes[0].points,[[4.15,51.75],[4.43,51.69]]);
  equal(routes[0].networkMatch,undefined);
});
test('een reisgenoot wijzigt eigen bijdragen zonder reisrechten of hosts te overschrijven',()=>{
  const before=journey();
  const proposal=structuredClone(before);
  proposal.privacy='public';
  proposal.ownerId='companion';
  proposal.days[0].title='Andere titel';
  proposal.days[0].activities[0].title='Eigen aanpassing';
  const after=companionEdits(before,proposal,'companion');
  equal(after.ownerId,'owner');
  equal(after.privacy,'private');
  equal(after.days[0].title,'De haven');
  equal(after.days[0].activities[0].title,'Eigen aanpassing');
});

test('bezoekerspreview bevat alleen gepubliceerde dagen en afspeelbare media',()=>{
  const source=journey();
  source.days[0].activities[0].media[1].status='processing';
  source.days[1].activities.push({id:'secret-activity',authorId:'owner',title:'Nog geheim',description:'',media:[]});
  const preview=forViewer(source);
  equal(forViewer({...source,published:false}).days.length,0);
  deepEqual(preview.days.map(day=>day.id),['one']);
  deepEqual(preview.days[0].activities[0].media.map(asset=>asset.id),['one-photo','one-sphere','one-motion']);
  deepEqual(preview.members.map(member=>member.uid),['owner','host']);
});

test('aparte samenwerkingsrechten laten routes en publicatie toe zonder activiteitenrecht',()=>{
  const before=journey();
  before.members[2].permissions={contribute:false,route:true,publish:true};
  const proposal=structuredClone(before);
  proposal.days[0].routes.push({id:'detour',mode:'walk',source:'estimated',points:[[-21.8,64],[-21.7,64]]});
  proposal.days[0].activities[0].title='Onbevoegde wijziging';
  proposal.days[0].activities.push({id:'new-activity',authorId:'companion',title:'Nieuw',description:'',media:[]});
  proposal.days[0].published=false;
  const after=companionEdits(before,proposal,'companion');
  equal(after.days[0].activities.length,1);
  equal(after.days[0].activities[0].title,'Lopen');
  equal(after.days[0].routes.length,2);
  equal(after.days[0].published,false);
});

test('veldrechten weigeren een gemengde toegestane en onbevoegde wijziging',()=>{
  const base=journey();
  const draft=structuredClone(base);
  draft.days[0].activities[0].description='Eigen wijziging';
  equal(companionChangesAllowed(base,draft,'companion'),true);
  draft.title='Andere reisnaam';
  equal(companionChangesAllowed(base,draft,'companion'),false);
  draft.title=base.title;draft.days[0].published=false;
  equal(companionChangesAllowed(base,draft,'companion'),false);
  draft.days[0].published=base.days[0].published;
  draft.members[2].role='host';
  equal(companionChangesAllowed(base,draft,'companion'),false);
  const noChanges=structuredClone(base);noChanges.revision++;noChanges.days[0].revision++;noChanges.updatedAt='2026-04-04T17:00:00Z';
  equal(tripContent(base),tripContent(noChanges));
  base.members[2].permissions={contribute:false,route:true,publish:true};
  const route=structuredClone(base);route.days[0].routes.push({id:'extra-route',mode:'walk',source:'estimated',points:[[1,2],[2,3]]});
  route.days[0].published=false;
  equal(companionChangesAllowed(base,route,'companion'),true);
  route.days[0].activities[0].title='Verboden';
  equal(companionChangesAllowed(base,route,'companion'),false);
});
test('gelijktijdige edits voegen verschillende bijdragen samen en tonen echte conflicten',()=>{
  const base=journey();
  const mine=structuredClone(base),theirs=structuredClone(base);
  mine.days[0].activities[0].description='Mijn tekst';
  theirs.days[0].routes.push({id:'new-route',mode:'walk',source:'estimated',points:[[-21.8,64],[-21.7,64]]});
  theirs.revision=2;
  const merged=mergeTrip(base,mine,theirs);
  equal(merged.conflicts.length,0);
  equal(merged.trip.days[0].activities[0].description,'Mijn tekst');
  equal(merged.trip.days[0].routes.length,2);
  equal(merged.trip.revision,2);
  theirs.days[0].activities[0].description='Andere tekst';
  const conflicting=mergeTrip(base,mine,theirs);
  deepEqual(conflicting.conflicts.map(conflict=>conflict.path),['reis.days[one].activities[activity-one].description']);
});

test('een verplaatste of verwijderde foto krijgt na conflictoplossing hoogstens één plek',()=>{
  const base=journey();
  base.days[1].activities.push({id:'destination',authorId:'owner',title:'Heuvelwandeling',description:'',media:[]});
  const mine=structuredClone(base),theirs=structuredClone(base);
  const photo=mine.days[0].activities[0].media[0];
  photo.caption='Offline bijschrift';
  const [moved]=theirs.days[0].activities[0].media.splice(0,1);
  theirs.days[1].activities[0].media.push(moved);
  theirs.days[1].description='Online dagtekst';
  const path='media[one-photo].locatie';
  deepEqual(mergeTrip(base,mine,theirs).conflicts.map(conflict=>conflict.path),[path]);
  for(const choice of ['mine','theirs'] as const){
    const result=mergeTrip(base,mine,theirs,{[path]:choice});
    equal(result.conflicts.length,0);
    const merged=trip.parse(result.trip);
    equal(merged.days[1].description,'Online dagtekst');
    const day=choice==='mine'?0:1;
    equal(merged.days[day].activities[0].media.find(item=>item.id===moved.id)?.caption,choice==='mine'?'Offline bijschrift':'De haven');
    equal(merged.days[1-day].activities[0].media.some(item=>item.id===moved.id),false);
  }
  const removed=structuredClone(base);
  removed.days[0].activities[0].media.shift();
  deepEqual(mergeTrip(base,theirs,removed).conflicts.map(conflict=>conflict.path),[path]);
  equal(mergeTrip(base,theirs,removed,{[path]:'theirs'}).trip.days[1].activities[0].media.length,0);
  const deletedDay=structuredClone(base);
  deletedDay.days.shift();
  const dayConflict=mergeTrip(base,mine,deletedDay).conflicts;
  deepEqual(dayConflict.map(conflict=>conflict.path),['reis.days[one]']);
  deepEqual(mergeTrip(base,mine,deletedDay,{'reis.days[one]':'mine'}).trip.days.map(day=>day.id),['one','two']);
});


test('kijkvoortgang volgt de klok van de host en blijft staan bij pauze',()=>{
  const state={id:'room',tripId:'trip',leader:'owner',slideId:'day:route',paused:false,seconds:0,fraction:.3,durationMs:10000,updatedAt:'2026-01-01T10:00:00Z',expiresAt:'2026-01-01T12:00:00Z'};
  equal(watchFraction(state,Date.parse('2026-01-01T10:00:02Z')),.5);
  equal(watchFraction({...state,paused:true},Date.parse('2026-01-01T10:00:02Z')),.3);
  equal(watchFraction({...state,durationMs:null},Date.parse('2026-01-01T10:00:02Z')),.3);
  equal(watchFraction({...state,fraction:.9},Date.parse('2026-01-01T10:00:02Z')),1);
});
