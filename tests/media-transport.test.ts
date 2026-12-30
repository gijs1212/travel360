import {deepEqual,equal} from 'node:assert/strict';
import {test} from 'node:test';
import {detectTransport,sharedSegments,type GPSPoint} from '../packages/gps.ts';
import {validSignature,mediaExtension} from '../packages/media.ts';
test('vervoersherkenning gebruikt snelheid en hoogte, expliciete keuze blijft leidend',()=>{
  const points=(speed:number,altitude=20):GPSPoint[]=>[0,1,2,3,4].map(i=>({coordinates:[4.8+i*0.0001,53],time:new Date(1700000000000+i*5000).toISOString(),speed,altitude}));
  equal(detectTransport(points(1.4)),'walk');equal(detectTransport(points(5)),'bike');equal(detectTransport(points(20)),'car');equal(detectTransport(points(60)),'train');equal(detectTransport(points(180,7000)),'plane');
  equal(sharedSegments([{uid:'one',id:'track',mode:'boat',points:points(20)}],undefined,[])[0].mode,'boat');
  equal(sharedSegments([{uid:'one',id:'track',mode:'other',points:points(20)}],undefined,[])[0].mode,'car');
});
test('onnauwkeurige GPS-punten onderbreken de route zonder ruwe data te wissen',()=>{
  const points:GPSPoint[]=[0,1,2,3,4].map(i=>({coordinates:[4+i*.001,51.7],time:new Date(Date.UTC(2026,11,23,12,0,i*30)).toISOString(),accuracy:i===2?200:12,speed:14}));
  const segments=sharedSegments([{uid:'owner',id:'android',mode:'car',points}],undefined,[]);
  deepEqual(segments.map(segment=>segment.points),[[[4,51.7],[4.001,51.7]],[[4.003,51.7],[4.004,51.7]]]);
  equal(points.length,5);
});
test('uitgebreide videoformaten controleren de containerhandtekening',()=>{
  const text=(value:string)=>new TextEncoder().encode(value);
  equal(validSignature(text('0000ftypqt  '),'video/quicktime'),true);
  equal(validSignature(Uint8Array.from([0x1a,0x45,0xdf,0xa3]),'video/webm'),true);
  equal(validSignature(Uint8Array.from([0x1a,0x45,0xdf,0xa3]),'video/x-matroska'),true);
  equal(validSignature(text('RIFF0000AVI '),'video/x-msvideo'),true);
  equal(validSignature(Uint8Array.from([0,0,1,0xba]),'video/mpeg'),true);
  equal(validSignature(text('plain text'),'video/quicktime'),false);
  equal(mediaExtension['video/quicktime'],'mov');
});
