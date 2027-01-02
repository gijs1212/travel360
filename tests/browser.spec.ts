import UTIF from 'utif';
import {test,expect,request,devices,chromium,type APIRequestContext,type Page,type Locator} from '@playwright/test';
import {TextReader,Uint8ArrayReader,Uint8ArrayWriter,ZipReader,ZipWriter} from '@zip.js/zip.js';
import {createHash} from 'node:crypto';
import type {Trip} from '../packages/domain.ts';
import {resolve} from 'node:path';
import {readFile,mkdtemp,readdir} from 'node:fs/promises';
import {preview} from 'vite';

async function chooseOption(control:Locator,choice:string|{label:string}){
  await control.filter({visible:true}).click();
  const options=control.page().getByRole('listbox',{name:'Keuzemenu'});
  if(typeof choice==='string')await options.locator('[role="option"][data-value='+JSON.stringify(choice)+']').click();
  else await options.getByRole('option',{name:choice.label,exact:true}).click();
}
async function mockLocalAccount(page:Page){
  await page.route('**/api/v1/account/register',route=>route.fulfill({json:{id:'local-browser-test',name:'Lokale reiziger',email:'lokaal@example.test',verified:true}}));
  await page.route('**/api/v1/account/preferences',route=>route.fulfill({json:{}}));
  await page.route('**/api/v1/locations?*',route=>route.fulfill({json:[{name:'Texel',coordinates:[4.8,53]}]}));
  await page.route('**/api/v1/saved',route=>route.fulfill({json:{favorites:[],recent:[]}}));
  await page.route('**/api/v1/notifications',route=>route.fulfill({json:[]}));
  await page.route('**/api/v1/notifications/preferences',route=>route.fulfill({json:{}}));
  await page.route(/\/api\/v1\/profiles\/local-browser-test\/(followers|following)$/,route=>route.fulfill({json:[]}));
}

async function removeFixture(client:APIRequestContext,origin:string,id:string){
  if(process.env.TRAVEL360_KEEP_TEST_DATA==='1')return;
  const headers={Origin:origin};
  const path=origin+'/api/v1/trips/'+id;
  const response=await client.get(path);
  if(response.status()===404)return;
  expect(response.ok()).toBe(true);
  const trip=await response.json() as Trip;
  expect((await client.delete(path,{headers})).ok()).toBe(true);
  expect((await client.delete(origin+'/api/v1/trash/'+id,{headers,data:{confirmation:trip.title}})).ok()).toBe(true);
}

test('Herhaald klikken op navigatie vernieuwt de reisgegevens',async({page})=>{
  let requests=0;
  await page.route('**/api/v1/feed',route=>{
    requests++;
    return route.fulfill({json:{trips:[],progress:{},configured:true}});
  });
  await page.route('**/api/v1/account',route=>route.fulfill({status:401,json:{message:'Niet aangemeld'}}));
  await page.goto('/');
  await expect.poll(()=>requests).toBeGreaterThan(0);
  const navigation=page.getByRole('navigation',{name:'Hoofdnavigatie'});
  for(const name of ['Overzicht','Overzicht','Mijn reizen','Mijn reizen','Bibliotheek','Bibliotheek']){
    const response=page.waitForResponse(response=>response.url().endsWith('/api/v1/feed')&&response.ok());
    await navigation.getByRole('button',{name,exact:true}).click();
    await response;
  }
});

test('Opnieuw op de huidige pagina drukken toont een korte herlaadanimatie',async({page})=>{
  await page.route('**/api/v1/feed',route=>route.fulfill({json:{trips:[],progress:{},configured:true}}));
  await page.route('**/api/v1/account',route=>route.fulfill({status:401,json:{message:'Niet aangemeld'}}));
  await page.goto('/');
  const overview=page.getByRole('navigation',{name:'Hoofdnavigatie'}).getByRole('button',{name:'Overzicht',exact:true});
  const content=page.locator('.app');
  await overview.click();
  await expect.poll(()=>content.evaluate(element=>element.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(()=>content.evaluate(element=>element.getAnimations().length)).toBe(0);
  await page.emulateMedia({reducedMotion:'reduce'});
  await overview.click();
  expect(await content.evaluate(element=>element.getAnimations().length)).toBe(0);
});

test('Tweede klik tijdens laden haalt opnieuw reisgegevens op',async({page})=>{
  let requests=0;
  let release:()=>void=()=>{};
  await page.route('**/api/v1/feed',async route=>{
    requests++;
    if(requests===2)await new Promise<void>(resolve=>{release=resolve;});
    await route.fulfill({json:{trips:[],progress:{},configured:true}});
  });
  await page.route('**/api/v1/account',route=>route.fulfill({status:401,json:{message:'Niet aangemeld'}}));
  await page.goto('/',{waitUntil:'networkidle'});
  const overview=page.getByRole('navigation',{name:'Hoofdnavigatie'}).getByRole('button',{name:'Overzicht',exact:true});
  await overview.click();
  await expect.poll(()=>requests).toBe(2);
  await overview.click();
  await expect.poll(()=>requests).toBe(3);
  release();
});

test('PWA manifest, iconen en offline shell zijn installeerbaar',async()=>{
  const directory=await mkdtemp(resolve('work/pwa-profile-'));
  const context=await chromium.launchPersistentContext(directory,{channel:process.env.PW_BROWSER_CHANNEL||undefined,headless:true});
  try{
  const page=context.pages()[0]??await context.newPage();
  const site=process.env.TRAVEL360_PWA_URL??'http://127.0.0.1:4173';
  await page.goto(site+'/');
  const response=await page.request.get(site+'/manifest.webmanifest');
  expect(response.headers()['content-type']).toContain('application/manifest+json');
  const manifest=await response.json();
  expect(manifest.display).toBe('standalone');
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  for(const icon of manifest.icons){
    const cached=await page.evaluate(async(path:string)=>{
      const response=await caches.match(path);
      if(!response?.ok)return null;
      const image=await createImageBitmap(await response.blob()).catch(()=>null);
      return {type:response.headers.get('content-type'),width:image?.width,height:image?.height};
    },icon.src);
    expect(cached).not.toBeNull();
    if(icon.type==='image/png')expect([cached?.width,cached?.height]).toEqual(icon.sizes.split('x').map(Number));
    else expect(cached?.type).toContain('image/svg+xml');
  }
  const cdp=await context.newCDPSession(page);
  const install=await cdp.send('Page.getInstallabilityErrors');
  expect(install.installabilityErrors).toEqual([]);
  await context.setOffline(true);
  await page.goto(site+'/bibliotheek');
  await expect(page.getByRole('heading',{name:'Lokale bibliotheek'})).toBeVisible();
  expect(await page.evaluate(async()=>!!await caches.match('/manifest.webmanifest'))).toBe(true);
  }finally{await context.close();}
});

test('meldingen wachten offline en hervatten na verbinding met backoff',async({page,context})=>{
  const account={id:'notification-retry',name:'Test melder',email:'notification@example.test',verified:true};
  let requests=0,preferences=0;
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[],progress:{}}});
    if(path.endsWith('/notifications/preferences')){preferences++;return route.fulfill({json:{}});}
    if(path.endsWith('/notifications')){requests++;return requests<=2?route.fulfill({status:503,json:{error:'Tijdelijk'}}):route.fulfill({json:[]});}
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Mijn account'})).toBeVisible();
  await expect.poll(()=>requests).toBe(1);
  await page.waitForTimeout(600);
  expect(requests).toBe(1);
  await expect.poll(()=>requests,{timeout:4000}).toBe(2);
  await context.setOffline(true);
  await page.waitForTimeout(4500);
  expect(requests).toBe(2);
  expect(preferences).toBe(1);
  await context.setOffline(false);
  await expect.poll(()=>requests).toBe(3);
  await expect.poll(()=>preferences).toBe(2);
});

test('een ontbrekende avatar wordt na de eerste fout niet opnieuw opgehaald',async({page})=>{
  const account={id:'avatar-owner',name:'Avatar Reiziger',email:'avatar@example.test',verified:true};
  const trip={id:'avatar-trip',ownerId:account.id,title:'Avatarproef',description:'',location:'',timeZone:'Europe/Amsterdam',status:'active',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner',avatarId:'missing-avatar'}],days:[]};
  let requests=0;
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/avatar')){requests++;return route.fulfill({status:404,json:{error:'Geen foto'}});}
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/avatar-trip'))return route.fulfill({json:trip});
    if(path.endsWith('/notifications'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/');
  const card=page.getByRole('button',{name:/Avatarproef/});
  await expect(card).toBeVisible();
  await expect.poll(()=>requests).toBe(1);
  await expect(card.locator('.member-avatar img')).toHaveCount(0);
  await expect(card.locator('.member-avatar')).toHaveText('AR');
  await page.getByRole('navigation',{name:'Hoofdnavigatie'}).getByRole('button',{name:'Mijn reizen'}).click();
  await expect(card).toBeVisible();
  await expect(card.locator('.member-avatar img')).toHaveCount(0);
  expect(requests).toBe(1);
});

test('desktop, mobiel en donkere modus houden navigatie en formulieren bereikbaar',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.emulateMedia({colorScheme:'dark'});
  await page.setViewportSize({width:1400,height:940});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Reisoverzicht'})).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(247, 247, 246)');
  await expect(page.getByRole('heading',{name:'Nieuwe reisdagen'})).toBeVisible();
  await page.getByRole('button',{name:'Zoeken',exact:true}).filter({visible:true}).click();
  await page.getByRole('textbox',{name:'Zoekwoord'}).fill('Rotterdam');
  await expect(page.getByText('Geen resultaten')).toBeVisible();
  await page.getByRole('button',{name:'Inloggen',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('textbox',{name:'E-mailadres'})).toBeVisible();
  await page.getByRole('button',{name:'Sluiten',exact:true}).click();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await chooseOption(page.getByLabel('Thema'),'dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(20, 20, 20)');
  await page.emulateMedia({reducedMotion:'reduce'});
  expect(await page.locator('.content').evaluate(node=>parseFloat(getComputedStyle(node).animationDuration))).toBeLessThan(.001);
  await page.setViewportSize({width:390,height:844});
  const mobileNav=page.getByRole('navigation',{name:'Hoofdnavigatie'});
  await expect(mobileNav.getByRole('button',{name:'Bibliotheek'}).locator('svg')).toBeVisible();
  await expect(mobileNav.locator('button span').first()).toBeHidden();
  await mobileNav.getByRole('button',{name:'Bibliotheek'}).click();
  await expect(page.getByRole('heading',{name:'Lokale bibliotheek'})).toBeVisible();
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('navigation',{name:'Hoofdnavigatie'}).getByRole('button',{name:'Mijn reizen'}).click();
  await expect(page).toHaveURL(/\/reizen$/);
  await page.getByRole('button',{name:'Gepland',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Mijn reizen'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Mijn reizen'})).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/bibliotheek$/);
  await expect(page.getByRole('heading',{name:'Lokale bibliotheek'})).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/reizen$/);
  await expect(page.getByRole('heading',{name:'Mijn reizen'})).toBeVisible();
  expect(errors).toEqual([]);
});

test('het voorblad opent beide eigen volglijsten en een toegankelijk profiel',async({page})=>{
  const account={id:'viewer-home',name:'Reiziger',email:'viewer@example.test',verified:true};
  const follower={uid:'team-demo',name:'Travel360 Testteam'};
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const responses:Record<string,unknown>={
      '/api/v1/account':account,
      '/api/v1/feed':{trips:[],progress:{}},
      '/api/v1/notifications':[],
      '/api/v1/profiles/viewer-home/followers':[follower],
      '/api/v1/profiles/viewer-home/following':[{uid:'private-demo',name:'Afgeschermd profiel',available:false}],
      '/api/v1/profiles/viewer-home':{profile:{uid:account.id,name:account.name},trips:[]},
      '/api/v1/profiles/team-demo':{profile:follower,trips:[]},
    };
    return route.fulfill({json:responses[path]??{}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'1 Volgend',exact:true}).click();
  const following=page.getByRole('region',{name:'Volgend'});
  await expect(following.getByText('Afgeschermd profiel')).toBeVisible();
  await expect(following.getByRole('button',{name:'Afgeschermd profiel'})).toHaveCount(0);
  await page.getByRole('button',{name:'1 Volgend',exact:true}).click();
  await expect(following).toHaveCount(0);
  const inbox=page.getByRole('button',{name:'Meldingen',exact:true});
  await inbox.click();await expect(page.getByRole('region',{name:'Meldingen'})).toBeVisible();
  await inbox.click();await expect(page.getByRole('region',{name:'Meldingen'})).toHaveCount(0);
  await page.getByRole('button',{name:'1 Volgers',exact:true}).click();
  await page.getByRole('region',{name:'Volgers'}).getByRole('button',{name:'Travel360 Testteam'}).click();
  await expect(page).toHaveURL(/\/profiel\/team-demo$/);
  await expect(page.getByRole('heading',{name:'Travel360 Testteam'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Travel360 Testteam'})).toBeVisible();
  await page.goto('/profiel/viewer-home');
  await page.getByRole('button',{name:'QR-code maken'}).click();
  await expect(page.getByRole('img',{name:'QR-code van je profiel'})).toBeVisible();
  await expect(page.getByRole('link',{name:/profiel\/viewer-home/})).toHaveAttribute('href',/\/profiel\/viewer-home$/);
});

test('eigen privéprofiel herstelt na sessieladen en kan rechtstreeks worden bewerkt',async({page})=>{
  let signedIn=false;
  let profile={uid:'profile-owner',name:'Reiziger',bio:'',language:'nl',visibility:'private',showStats:true};
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/v1/account'){await new Promise(resolve=>setTimeout(resolve,300));signedIn=true;return route.fulfill({json:{id:profile.uid,name:profile.name,email:'owner@example.test',verified:true}});}
    if(path==='/api/v1/profiles/profile-owner')return signedIn?route.fulfill({json:{profile,trips:[]}}):route.fulfill({status:404,json:{error:'Dit profiel is niet beschikbaar.'}});
    if(path==='/api/v1/account/profile'){
      if(route.request().method()==='PUT')profile={...profile,...route.request().postDataJSON()};
      return route.fulfill({json:profile});
    }
    if(path==='/api/v1/feed')return route.fulfill({json:{trips:[],progress:{}}});
    return route.fulfill({json:[]});
  });
  await page.setViewportSize({width:390,height:844});
  await page.goto('/profiel/profile-owner');
  await expect(page.getByRole('heading',{name:'Reiziger'})).toBeVisible();
  await page.getByRole('button',{name:'Profiel bewerken',exact:true}).click();
  await expect(page).toHaveURL(/\?bewerken=1$/);
  await page.getByLabel('Weergavenaam').fill('Nieuwe naam');
  await page.getByRole('button',{name:'Profiel opslaan'}).click();
  await expect(page.getByText('Profiel opgeslagen.')).toBeVisible();
  await page.getByRole('button',{name:'Profiel bekijken',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Nieuwe naam'})).toBeVisible();
});

test('beheerder opent eigen beheermenu en handelt een verzoek af',async({page})=>{
  let resolved=false;
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const admin={id:'admin-browser-test',name:'Beheerder',email:'beheer@example.test',verified:true,admin:true};
    let data:unknown={};
    if(path==='/api/v1/account')data=admin;
    if(path==='/api/v1/feed')data={trips:[],progress:{}};
    if(path==='/api/v1/account/profile')data={uid:admin.id,name:admin.name,bio:'',language:'nl',visibility:'public',showStats:true};
    if(['/api/v1/account/sessions','/api/v1/account/privacy-requests','/api/v1/invitations','/api/v1/trash','/api/v1/notifications'].includes(path))data=[];
    if(path.startsWith('/api/v1/admin/reports/')&&route.request().method()==='POST'){resolved=true;data={ok:true};}
    if(path==='/api/v1/admin/reports')data=[{id:'request-1',kind:'privacy',status:resolved?'resolved':'privacy',reporterId:'test-user',type:'export',message:'Mijn gegevens',createdAt:'2026-12-15T10:00:00.000Z'}];
    return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(data)});
  });
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Mijn account'})).toBeVisible();
  await page.getByRole('button',{name:'Mijn account'}).click();
  await page.getByRole('button',{name:'Beheer',exact:true}).click();
  await expect(page).toHaveURL(/\/beheer$/);
  await expect(page.getByRole('heading',{name:'Beheer',exact:true})).toBeVisible();
  await page.getByRole('navigation',{name:'Beheeronderdelen'}).getByRole('button',{name:'Meldingen'}).click();
  await expect(page).toHaveURL(/\/beheer\?onderdeel=reports$/);
  await expect(page.getByRole('heading',{name:'Exportverzoek'})).toBeVisible();
  await page.getByLabel('Afhandeling').fill('Export is uitgelegd.');
  await page.getByRole('button',{name:'Afhandelen',exact:true}).click();
  await expect(page.getByText('Geen verzoeken om te beoordelen.')).toBeVisible();
});

test('beheermenu zoekt openbare reizen en vraagt een reden voor moderatie',async({page})=>{
  const admin={id:'moderation-admin',name:'Beheerder',email:'beheer@example.test',verified:true,admin:true};
  let visible=true,reason='',revision=3;
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/v1/account')return route.fulfill({json:admin});
    if(path==='/api/v1/feed')return route.fulfill({json:{trips:[],progress:{}}});
    if(path==='/api/v1/admin/summary')return route.fulfill({json:{users:2,publicTrips:1,friendsTrips:0,privateTrips:1,draftTrips:0,waiting:0,queued:0,processing:0,adaptive:0,failed:1,ready:2,pendingReports:0,privacyRequests:0,uptimeSeconds:90,memoryBytes:1000000,checkedAt:new Date().toISOString()}});
    if(path==='/api/v1/health/ready')return route.fulfill({json:{ok:true,state:'ready'}});
    if(path==='/api/v1/admin/trips'&&route.request().method()==='GET')return route.fulfill({json:{trips:visible?[{id:'public-trip',title:'Texel openbaar',location:'Texel',creator:'Maker',revision,updatedAt:new Date().toISOString(),linkSlug:'texel-openbaar_maker'}]:[],next:undefined}});
    if(path==='/api/v1/admin/trips/public-trip/unpublish'){
      const body=route.request().postDataJSON();reason=body.reason;expect(body.revision).toBe(revision);visible=false;revision++;
      return route.fulfill({json:{id:'public-trip',revision,published:false}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/beheer');
  await expect(page.getByRole('heading',{name:'Beheer',exact:true})).toBeVisible();
  await expect(page.getByText('API: ready')).toBeVisible();
  await page.getByRole('navigation',{name:'Beheeronderdelen'}).getByRole('button',{name:'Openbare reizen'}).click();
  await expect(page.getByText('Texel openbaar')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Texel openbaar')).toBeVisible();
  await expect(page.getByRole('link',{name:'Openbare reis bekijken'})).toHaveAttribute('href','/reis/texel-openbaar_maker');
  await page.getByRole('button',{name:'Offline halen',exact:true}).click();
  await page.getByRole('button',{name:'Reis offline halen'}).click();
  expect(reason).toBe('');
  await page.getByLabel('Reden').fill('Schendt de huisregels.');
  await page.getByRole('button',{name:'Reis offline halen'}).click();
  await expect(page.getByText('Geen openbare reizen gevonden.')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
  expect(reason).toBe('Schendt de huisregels.');
});

test('niet-beheerder kan de beheerpagina niet gebruiken',async({page})=>{
  let adminRequests=0;
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.startsWith('/api/v1/admin/'))adminRequests++;
    if(path==='/api/v1/account')return route.fulfill({json:{id:'ordinary-user',name:'Reiziger',email:'reiziger@example.test',verified:true,admin:false}});
    if(path==='/api/v1/feed')return route.fulfill({json:{trips:[],progress:{}}});
    return route.fulfill({json:[]});
  });
  await page.goto('/beheer');
  await expect(page.getByRole('heading',{name:'Geen toegang tot beheer'})).toBeVisible();
  expect(adminRequests).toBe(0);
});

test('beheer toont verwerkingsproblemen en annuleert een film met reden',async({page})=>{
  let cancelled='',reason='';
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/v1/account')return route.fulfill({json:{id:'operations-admin',name:'Beheerder',email:'beheer@example.test',verified:true,admin:true}});
    if(path==='/api/v1/feed')return route.fulfill({json:{trips:[],progress:{}}});
    if(path==='/api/v1/admin/uploads')return route.fulfill({json:[{id:'failed-upload',state:'failed',tripId:'public-trip',mime:'image/jpeg',bytes:1000,updatedAt:new Date().toISOString()}]});
    if(path==='/api/v1/admin/exports')return route.fulfill({json:{building:1,cached:2,bytes:1024,retentionHours:24,jobs:[{id:'archive-id',state:'preparing',completed:1,total:5,updatedAt:new Date().toISOString()}]}});
    if(path==='/api/v1/admin/films')return route.fulfill({json:{rendering:!cancelled,jobs:[{id:'film-id',state:cancelled?'cancelled':'preparing',completed:2,total:8,phase:'rendering'}]}});
    if(path==='/api/v1/admin/films/film-id/cancel'){
      cancelled='film-id';reason=route.request().postDataJSON().reason;
      return route.fulfill({json:{ok:true}});
    }
    return route.fulfill({json:[]});
  });
  await page.goto('/beheer?onderdeel=tasks');
  await expect(page.getByRole('heading',{name:'Reisarchieven'})).toBeVisible();
  await expect(page.getByText('Mislukt · image/jpeg',{exact:false})).toBeVisible();
  await page.getByRole('button',{name:'Annuleren',exact:true}).last().click();
  await page.getByLabel('Reden').fill('Voorbereiding vastgelopen.');
  await page.getByRole('button',{name:'Voorbereiding stoppen'}).click();
  await expect(page.getByText('Geannuleerd · 2 van 8 onderdelen',{exact:false})).toBeVisible();
  expect(cancelled).toBe('film-id');expect(reason).toBe('Voorbereiding vastgelopen.');
});

test('instellingen herstelt de cloudstatus nadat een tijdelijke API-fout verdwijnt',async({page})=>{
  let available=false;
  await page.route('**/api/v1/account',route=>route.fulfill({status:401,json:{message:'Log eerst in.'}}));
  await page.route('**/api/v1/feed',route=>available
    ?route.fulfill({json:{configured:true,trips:[],progress:{}}})
    :route.fulfill({status:404,contentType:'text/html',body:'<h1>Page not found</h1>'}));
  await page.goto('/instellingen');
  await expect(page.getByText('Cloud niet bereikbaar',{exact:true})).toBeVisible();
  available=true;
  await expect(page.getByText('Verbonden',{exact:true})).toBeVisible();
});

function tiff(name:string,longitudeSeconds:number,minutes:number){
    const data=Buffer.alloc(270);
    data.write('II');data.writeUInt16LE(42,2);data.writeUInt32LE(8,4);
    function entry(address:number,tag:number,type:number,count:number,value:number){
      data.writeUInt16LE(tag,address);data.writeUInt16LE(type,address+2);
      data.writeUInt32LE(count,address+4);data.writeUInt32LE(value,address+8);
    }
    function rational(address:number,...values:number[]){
      values.forEach((value,index)=>{data.writeUInt32LE(value,address+8*index);data.writeUInt32LE(1,address+8*index+4);});
    }
    data.writeUInt16LE(2,8);
    entry(10,0x8769,4,1,38);entry(22,0x8825,4,1,68);
    data.writeUInt16LE(2,38);
    entry(40,0x9003,2,20,147);entry(52,0x9011,2,7,167);
    data.writeUInt16LE(6,68);
    entry(70,1,2,2,78);entry(82,2,5,3,185);
    entry(94,3,2,2,69);entry(106,4,5,3,209);
    entry(118,7,5,3,233);entry(130,29,2,11,174);
    data.write('2015:05:01 11:00:00\0+00:00\0'+'2025:05:01\0',147);
    rational(185,52,0,0);rational(209,4,0,longitudeSeconds);rational(233,11,minutes,0);
    return {name,mimeType:'image/tiff',buffer:data};
}

test('bibliotheek toont eigen reizen en biedt reisbestanden aan',async({page,context})=>{
  const account={id:'library-owner',name:'Reiziger',email:'library@example.test',verified:true};
  const trip:Trip={id:'library-trip',ownerId:account.id,title:'Eigen reis',description:'',location:'Texel',timeZone:'Europe/Amsterdam',
    status:'planned',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner'}],days:[]};
  const other:Trip={...trip,id:'other-trip',ownerId:'other',title:'Andermans reis',members:[{uid:'other',name:'Andere reiziger',role:'owner'}]};
  const zip=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false});
  await zip.add('manifest.json',new TextReader(JSON.stringify({schemaVersion:1,files:[],trip})));
  const archive=Buffer.from(await zip.close());
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/trips/library-trip/export'))return route.fulfill({body:archive,contentType:'application/zip'});
    const value=path.endsWith('/account')?account:path.endsWith('/feed')?{trips:[trip,other],progress:{}}:path.endsWith('/trips/library-trip')?trip:path.includes('/export/prepare')?{state:'ready',completed:0,total:0}:path.endsWith('/followers')||path.endsWith('/following')||path.endsWith('/notifications')?[]:{favorites:[],recent:[]};
    return route.fulfill({json:value});
  });
  await page.goto('/bibliotheek');
  await expect(page.getByRole('heading',{name:'Lokale bibliotheek'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Fotoplekken bekijken'})).toHaveCount(0);
  await expect(page.getByText('Eigen reis',{exact:true})).toBeVisible();
  await expect(page.getByText('Andermans reis',{exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Downloaden: Eigen reis'}).click();
  await expect(page.getByRole('link',{name:'Reisarchief downloaden'})).toBeVisible();
  await page.getByRole('button',{name:'Offline bewaren in bibliotheek'}).click();
  await expect(page.getByText('Offline beschikbaar',{exact:true})).toBeVisible();
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('Offline beschikbaar',{exact:true})).toBeVisible();
  await expect(page.getByText('Eigen reis',{exact:true})).toBeVisible();
});

test('maakt een lokaal reisdagboek met foto en speelt het geëxporteerde archief offline af',async({page,context})=>{
  await mockLocalAccount(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Inloggen'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Nieuwe reis',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam').fill('Lokale reiziger');
  await page.getByLabel('E-mailadres').fill('lokaal-'+Date.now()+'@example.test');
  await page.getByLabel('Wachtwoord').fill('Travel360!Lokaal123');
  await page.getByLabel('Taal').selectOption('nl');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await expect(page.getByRole('button',{name:'Mijn account'})).toBeVisible();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Zichtbaarheid',exact:true})).toBeVisible();
  await expect(page.getByRole('button',{name:'Dag toevoegen',exact:true})).toHaveCount(0);
  await expect(page.getByRole('heading',{name:'Wanneer ga je op reis?'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Locatie op de kaart'})).toBeVisible();
  await page.getByLabel('Reisnaam').fill('Reis langs de Wadden');
  await page.getByLabel('Bestemming').fill('Texel');
  await page.getByLabel('Bestemming').press('Enter');
  await expect(page.getByRole('button',{name:'Texel',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Locatie zoeken'}).click();
  await expect(page.getByRole('button',{name:'Texel',exact:true})).toHaveCount(0);
  await page.getByRole('button',{name:'Locatie zoeken'}).click();
  await page.getByRole('button',{name:'Texel',exact:true}).click();
  const type=page.getByRole('combobox',{name:'Soort reis',exact:true});
  const date=page.getByLabel('Startdatum',{exact:true});
  await expect(type).toHaveAttribute('data-value','active');
  await expect(date).toHaveAttribute('required','');
  await expect(date).toHaveValue(/\d{4}-\d{2}-\d{2}/u);
  await chooseOption(type,'complete');
  await expect(date).toHaveAttribute('required','');
  await expect(page.getByLabel('Einddatum',{exact:true})).toHaveAttribute('required','');
  await chooseOption(type,'planned');
  await expect(date).toHaveAttribute('required','');
  await expect(page.getByLabel('Einddatum (optioneel)')).not.toHaveAttribute('required');
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await expect(page.locator('input[type=date]:invalid')).toHaveCount(1);
  await date.fill('2070-06-01');
  await chooseOption(page.getByRole('combobox',{name:'GPS',exact:true}),'none');
  await expect(page.getByText(/Nieuwe reisdagen tonen geen reisroute/u)).toBeVisible();
  await page.getByLabel('Reiscover uploaden').setInputFiles(resolve('apps/web/public/icon-192.png'));
  await page.getByRole('button',{name:'Offline opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Over de dijk');
  await page.getByLabel('Locatie',{exact:true}).fill('Texel');
  await page.getByLabel('Locatie',{exact:true}).press('Enter');
  await page.getByRole('button',{name:'Texel',exact:true}).click();
  await page.getByLabel('Dagtekst').fill('Na de overtocht volgden we het pad achter de dijk.');
  await expect(page.getByLabel('Datum',{exact:true})).toHaveValue('2070-06-01');
  await expect(page.getByLabel('Datum',{exact:true})).toHaveAttribute('min','2070-06-01');
  await expect(page.getByLabel('GPX- of KML-route toevoegen')).toHaveCount(0);
  const portrait=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=120;
    canvas.height=600;
    const drawing=canvas.getContext('2d')!;
    drawing.fillStyle='#567c8d';
    drawing.fillRect(0,0,120,600);
    return canvas.toDataURL('image/jpeg').split(',')[1]!;
  });
  const jpeg=Buffer.from(portrait,'base64');
  const exif=Buffer.concat([Buffer.from('Exif\0\0'),tiff('gps.tif',0,0).buffer]);
  const marker=Buffer.from([0xff,0xe1,0,0]);marker.writeUInt16BE(exif.length+2,2);
  await page.getByLabel('Dagmedia toevoegen',{exact:true}).setInputFiles({name:'portrait.jpg',mimeType:'image/jpeg',buffer:Buffer.concat([jpeg.subarray(0,2),marker,exif,jpeg.subarray(2)])});
  await page.getByLabel('Bijschrift').fill('De eerste halte');
  const location=page.getByRole('button',{name:'Verberg op de kaart'});
  await expect(location).toHaveCount(0);
  await page.getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Reis langs de Wadden'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Over de dijk'})).toBeVisible();
  await expect(page.locator('.day-location')).toHaveText('Texel');
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Volgende dag');
  await page.getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Dag bewerken: Over de dijk',exact:true}).click();
  const dayEditor=page.getByRole('dialog');
  await expect(dayEditor.getByRole('heading',{name:'Dag bewerken'})).toBeVisible();
  await expect(dayEditor.getByLabel('Dagnaam')).toHaveValue('Over de dijk');
  await expect(dayEditor.getByLabel('Dagnaam')).toHaveCount(1);
  await dayEditor.getByLabel('Dagnaam').fill('Over de Waddendijk');
  await dayEditor.getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Over de Waddendijk'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Volgende dag'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Over de dijk',exact:true})).toHaveCount(0);
  await expect(page.getByRole('img',{name:'Fotoplekken zonder kaarttegels'})).toHaveCount(0);
  await page.getByRole('button',{name:'Meer',exact:true}).click();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Downloaden',exact:true}).click();
  const saved=await download;
  expect(saved.suggestedFilename()).toBe('Reis langs de Wadden.travel360');
  const filename=await saved.path();
  expect(filename).toBeTruthy();
  const bookDownload=page.waitForEvent('download');
  await page.getByRole('button',{name:'Meer',exact:true}).click();
  await page.getByRole('button',{name:'Offline HTML-reisboek downloaden'}).click();
  const book=await bookDownload;
  expect(book.suggestedFilename()).toBe('Reis langs de Wadden.html');
  const html=await readFile((await book.path())!,'utf8');
  expect(html).toContain('data:image/jpeg;base64,');
  expect(html).not.toContain('<circle');
  expect(html).not.toContain('<polyline');
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await context.setOffline(true);
  await page.reload();
  await expect(page).toHaveURL(/\/bibliotheek\/[\w-]+$/);
  await expect(page.getByRole('heading',{name:'Reis langs de Wadden'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Inloggen',exact:true})).toBeVisible();
  const requests:string[]=[];
  page.on('request',request=>{if(request.url().includes('/api/'))requests.push(request.url());});
  await page.locator('input[aria-label="Lokaal reisbestand"]').setInputFiles(filename!);
  await expect(page.getByText('Lokaal archief',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Meer',exact:true}).click();
  await page.getByRole('button',{name:'JPG exporteren'}).click();
  const jpgDownload=page.waitForEvent('download');
  await page.getByRole('button',{name:'JPG’s downloaden'}).click();
  const jpgZip=new ZipReader(new Uint8ArrayReader(await readFile((await (await jpgDownload).path())!)));
  try{
    const entries=await jpgZip.getEntries();
    expect(entries.some(entry=>entry.filename.endsWith('-asset.jpg'))).toBe(true);
  }finally{await jpgZip.close();}
  await page.getByRole('button',{name:'Sluiten',exact:true}).click();
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  await expect(page.getByRole('dialog',{name:'Verhaalspeler'})).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('heading',{name:'Reis langs de Wadden'})).toBeVisible();
  await page.setViewportSize({width:390,height:667});
  const next=page.getByRole('button',{name:'Volgende dia',exact:true});
  const original=await next.boundingBox();
  await page.evaluate(()=>document.documentElement.style.setProperty('--native-inset-bottom','24px'));
  await expect.poll(async()=>{const rect=await next.boundingBox();return original!.y-rect!.y;}).toBeGreaterThanOrEqual(28);
  await expect.poll(async()=>{const rect=await next.boundingBox();return 667-rect!.y-rect!.height;}).toBeGreaterThanOrEqual(50);
  const timer=page.getByRole('button',{name:'Timer',exact:true});
  await timer.click();await expect(timer).toHaveAttribute('aria-expanded','true');
  await timer.click();await expect(timer).toHaveAttribute('aria-expanded','false');
  await timer.click();
  await page.getByLabel('Automatisch afspelen').uncheck();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await expect(page.getByRole('dialog').getByRole('heading',{name:'Dag 1'})).toBeVisible();
  await page.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await expect(page.getByText('Na de overtocht volgden we het pad achter de dijk.').last()).toBeVisible();
  await page.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await page.setViewportSize({width:390,height:667});
  const photo=page.getByRole('dialog').getByRole('img',{name:'De eerste halte'});
  await expect(photo).toBeVisible();
  await expect(photo).toHaveCSS('border-bottom-left-radius','16px');
  await expect(photo).toHaveCSS('border-bottom-right-radius','16px');
  await expect.poll(()=>photo.evaluate(image=>image.getBoundingClientRect().bottom<=image.closest('.story-photo')!.getBoundingClientRect().bottom+1)).toBe(true);
  const photoSize=await photo.boundingBox();
  await photo.click();
  const afterTap=await photo.boundingBox();
  expect(afterTap?.width).toBeCloseTo(photoSize!.width,0);
  expect(afterTap?.height).toBeCloseTo(photoSize!.height,0);
  expect(requests).toEqual([]);
});

test('iPhone kan een nieuw reisbestand toevoegen terwijl de webapp al offline is',async({browser})=>{
  const {defaultBrowserType:_,...iphone}=devices['iPhone 13'];
  const context=await browser.newContext(iphone);
  const server=await preview({configFile:resolve('apps/web/vite.config.ts'),preview:{host:'127.0.0.1',port:0}});
  try{
    const address=server.httpServer.address();
    if(!address||typeof address==='string')throw new Error('De lokale preview heeft geen adres.');
    const libraryURL=`http://127.0.0.1:${address.port}/bibliotheek`;
    await context.addInitScript(()=>Object.defineProperty(navigator,'standalone',{value:true}));
    let page=await context.newPage();
    await page.goto(libraryURL);
    await page.locator('summary').getByText('Travel360 offline op iPhone of iPad').click();
    await expect(page.getByText('De webapp is klaar voor offline gebruik.')).toBeVisible();
    await expect(page.getByRole('heading',{name:'Lokale bibliotheek'})).toBeVisible();
    await server.close();
    await page.close();
    page=await context.newPage();
    await page.goto(new URL('/',libraryURL).href);
    await page.getByRole('button',{name:'Bibliotheek',exact:true}).click();
    await page.locator('summary').getByText('Travel360 offline op iPhone of iPad').click();
    await expect(page.getByText(/AirDrop/)).toBeVisible();
    const image=await readFile(resolve('apps/web/public/icon-192.png'));
    const path='media/foto.png';
    const zip=new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false});
    await zip.add(path,new Uint8ArrayReader(image));
    await zip.add('manifest.json',new TextReader(JSON.stringify({
      schemaVersion:1,files:[{id:'foto',path,bytes:image.length,sha256:createHash('sha256').update(image).digest('hex')}],
      trip:{id:'offline-trip',title:'Via AirDrop',ownerId:'host',description:'',location:'',timeZone:'Europe/Amsterdam',
        status:'complete',privacy:'private',published:true,revision:1,updatedAt:'2026-06-01T10:00:00Z',
        members:[{uid:'host',name:'Reiziger',role:'owner'}],days:[{id:'dag',date:'2026-06-01',title:'Een dag offline',description:'',published:true,revision:1,routes:[],
          activities:[{id:'activiteit',title:'Op pad',description:'',authorId:'host',media:[{id:'foto',type:'photo',mime:'image/png',status:'ready',caption:'Op de iPhone'}]}]}]},
    })));
    const archive=Buffer.from(await zip.close());
    const picker=page.getByLabel('Lokaal reisbestand');
    expect(await picker.getAttribute('accept')).toBeNull();
    await picker.setInputFiles({name:'Via AirDrop.travel360',mimeType:'application/octet-stream',buffer:archive});
    await expect(page.getByRole('heading',{name:'Via AirDrop'})).toBeVisible();
    await page.reload();
    await page.getByRole('button',{name:'Verhaal afspelen'}).click();
    const player=page.getByRole('dialog',{name:'Verhaalspeler'});
    await expect(player.getByRole('heading',{name:'Via AirDrop'})).toBeVisible();
    await player.getByRole('button',{name:'Timer',exact:true}).click();
    await player.getByLabel('Automatisch afspelen').uncheck();
    await page.keyboard.press('Escape');
    const next=player.getByRole('button',{name:'Volgende dia',exact:true});
    await next.click();
    await expect(player.getByRole('heading',{name:'Dag 1'})).toBeVisible();
    await next.click();
    await expect(player.getByRole('img',{name:'Op de iPhone'})).toBeVisible();
  }finally{
    if(server.httpServer.listening)await server.close();
    await context.close();
  }
});

test('ongeldig reisbestand geeft een bruikbare fout en komt niet in de bibliotheek',async({page})=>{
  await page.goto('/');
  await page.locator('input[aria-label="Lokaal reisbestand"]').setInputFiles({name:'kapot.travel360',mimeType:'application/zip',buffer:Buffer.from('geen zip')});
  await expect(page.getByRole('alert')).toContainText('Openen mislukt');
  await page.getByRole('navigation',{name:'Hoofdnavigatie'}).getByRole('button',{name:'Bibliotheek'}).click();
  await expect(page.getByText('Je bibliotheek is leeg')).toBeVisible();
});

test('groot cloudarchief kan offline worden geannuleerd en met vier mediatypen worden afgespeeld',async({page,context})=>{
  test.skip(process.env.TRAVEL360_LOAD_TEST!=='1','Voer eerst de grotere Appwrite-proef uit.');
  test.setTimeout(90000);
  await page.addInitScript(()=>{
    let attempts=0;
    Object.defineProperty(navigator.storage,'estimate',{value:()=>{
      attempts++;
      if(attempts===2)return Promise.resolve({quota:1,usage:0});
      if(attempts>2)return Promise.resolve({quota:2**30,usage:0});
      return new Promise(resolve=>{Object.assign(window,{releaseImportEstimate:()=>resolve({quota:2**30,usage:0})});});
    }});
  });
  await page.goto('/bibliotheek');
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  await context.setOffline(true);
  const requests:string[]=[];
  page.on('request',request=>{if(new URL(request.url()).protocol.startsWith('http'))requests.push(request.url());});
  const input=page.getByLabel('Lokaal reisbestand');
  const archive=resolve(process.env.TRAVEL360_LOAD_ARCHIVE||'work/core-load.travel360');
  await input.setInputFiles(archive);
  await page.waitForFunction(()=>typeof (window as Window&{releaseImportEstimate?:()=>void}).releaseImportEstimate==='function',undefined,{timeout:10000});
  await page.getByRole('button',{name:'Import annuleren'}).click();
  await page.evaluate(()=>(window as Window&{releaseImportEstimate?:()=>void}).releaseImportEstimate?.());
  await expect(page.getByText('Import geannuleerd.')).toBeVisible();
  await expect(page.getByText('Je bibliotheek is leeg')).toBeVisible();
  await input.setInputFiles(archive);
  await expect(page.getByRole('alert')).toContainText('Er is onvoldoende vrije opslagruimte.');
  await expect(page.getByText('Je bibliotheek is leeg')).toBeVisible();
  await input.setInputFiles(archive);
  await expect(page.getByText('Lokaal archief',{exact:true})).toBeVisible({timeout:45000});
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  const player=page.getByRole('dialog',{name:'Verhaalspeler'});
  await player.getByRole('button',{name:'Timer',exact:true}).click();
  await player.getByLabel('Automatisch afspelen').uncheck();
  await page.keyboard.press('Escape');
  const next=player.getByRole('button',{name:'Volgende dia',exact:true});
  await next.click();
  await expect(player.getByRole('heading',{name:'Dag 1'})).toBeVisible();
  await next.click();
  await expect.poll(()=>player.locator('video.regular-video').evaluate(item=>(item as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  await next.click();
  await expect(player.getByRole('img',{name:'harbour.jpg'})).toBeVisible();
  await next.click();
  await expect(player.getByRole('group',{name:/360 graden/}).locator('canvas')).toBeVisible();
  await next.click();
  await expect.poll(()=>player.locator('video.sphere-video').evaluate(item=>(item as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  expect(requests.filter(url=>url.includes('/api/')||!url.startsWith('http://127.0.0.1:4173/'))).toEqual([]);
});

test('reisdagen van een afgelopen reis hebben een begrensde datumkiezer',async({page})=>{
  await mockLocalAccount(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam').fill('Lokale reiziger');
  await page.getByLabel('E-mailadres').fill('kalender@example.test');
  await page.getByLabel('Wachtwoord').fill('Travel360!Lokaal123');
  await page.getByLabel('Taal').selectOption('nl');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Kalenderproef');
  await chooseOption(page.getByLabel('Soort reis'),'complete');
  await page.getByLabel('Startdatum',{exact:true}).fill('2025-12-23');
  await page.getByLabel('Einddatum',{exact:true}).fill('2025-12-27');
  await page.getByRole('button',{name:'Offline opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  const day=page.getByLabel('Datum',{exact:true});
  await expect(day).toHaveAttribute('min','2025-12-23');
  await expect(day).toHaveAttribute('max','2025-12-27');
  await expect(day).toHaveValue('2025-12-23');
  await page.getByLabel('Dagnaam').fill('Reisdag');
  await day.fill('2025-12-22');
  expect(await day.evaluate((input:HTMLInputElement)=>input.validity.rangeUnderflow)).toBe(true);
  await page.getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await day.fill('2025-12-28');
  expect(await day.evaluate((input:HTMLInputElement)=>input.validity.rangeOverflow)).toBe(true);
  await day.fill('2025-12-27');
  await page.getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Reisdag'})).toBeVisible();
});

test('GPS aanpassen bewaart de oude locaties en de activiteitlocatie verschijnt in het verhaal',async({page})=>{
  await mockLocalAccount(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam').fill('Lokale reiziger');
  await page.getByLabel('E-mailadres').fill('gps-wijziging@example.test');
  await page.getByLabel('Wachtwoord').fill('Travel360!Lokaal123');
  await page.getByLabel('Taal').selectOption('nl');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('GPS wijziging');
  await chooseOption(page.getByLabel('Soort reis'),'planned');
  await page.getByLabel('Startdatum',{exact:true}).fill('2070-06-01');
  await page.getByRole('button',{name:'Offline opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Reis bewerken',exact:true}).click();
  await chooseOption(page.getByRole('combobox',{name:'GPS',exact:true}),'manual');
  await page.getByRole('dialog').getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Eerste dag');
  await page.getByLabel('Plaats toevoegen').fill('Texel');
  await page.getByLabel('Plaats toevoegen').press('Enter');
  await page.getByRole('button',{name:'Texel',exact:true}).click();
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Wandeling');
  const activity=page.locator('.edit-activity').first();
  await activity.getByLabel('Locatie',{exact:true}).fill('Texel');
  await activity.getByLabel('Locatie',{exact:true}).press('Enter');
  await page.getByRole('button',{name:'Texel',exact:true}).click();
  await chooseOption(page.getByRole('combobox',{name:'GPS',exact:true}),'none');
  await page.getByRole('dialog').getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').nth(1).fill('Tweede dag');
  await expect(page.getByLabel('Plaats toevoegen')).toHaveCount(1);
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'GPS wijziging'})).toBeVisible();
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  const player=page.getByRole('dialog');
  const next=player.getByRole('button',{name:'Volgende dia',exact:true});
  await next.click();await next.click();await next.click();
  await expect(player.getByText('Locatie: Texel',{exact:true})).toBeVisible();
});

test('geselecteerde media zijn samen te kopiëren en te verplaatsen',async({page})=>{
  await mockLocalAccount(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam').fill('Lokale reiziger');
  await page.getByLabel('E-mailadres').fill('bulk@example.test');
  await page.getByLabel('Wachtwoord').fill('Travel360!Lokaal123');
  await page.getByLabel('Taal').selectOption('nl');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Bulkproef');
  await chooseOption(page.getByLabel('Soort reis'),'planned');
  await page.getByLabel('Startdatum',{exact:true}).fill('2070-06-01');
  await page.getByRole('button',{name:'Offline opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Reis bewerken',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Dag een');
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Eerste activiteit');
  const tiffPhoto=Buffer.from(UTIF.encodeImage(new Uint8Array(16*16*4).fill(200),16,16));
  await page.getByLabel('Media toevoegen',{exact:true}).setInputFiles({name:'proef.tiff',mimeType:'image/tiff',buffer:tiffPhoto});
  await expect(page.getByText('proef.jpg',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').nth(1).fill('Tweede activiteit');
  await page.getByRole('dialog').getByRole('button',{name:'Mediaoverzicht',exact:true}).click();
  const media=page.getByRole('region',{name:'Mediaoverzicht'});
  await chooseOption(media.getByLabel('Reisdag'),{label:'Dag een'});
  await chooseOption(media.getByLabel('Mediatype'),'video');
  await expect(media.getByText('Geen media voor deze selectie.')).toBeVisible();
  await chooseOption(media.getByLabel('Mediatype'),'photo');
  await media.getByRole('checkbox').check();
  await chooseOption(page.getByLabel('Doelactiviteit'),{label:'Dag een · Tweede activiteit'});
  await page.getByRole('button',{name:'Selectie kopiëren'}).click();
  await page.getByRole('button',{name:'Reisgegevens',exact:true}).click();
  await expect(page.locator('.edit-activity').nth(1).locator('.media-edit')).toHaveCount(1);
  await page.locator('.edit-activity').first().getByLabel('Media selecteren').check();
  await chooseOption(page.getByLabel('Doelactiviteit'),{label:'Dag een · Tweede activiteit'});
  await page.getByRole('button',{name:'Selectie verplaatsen'}).click();
  await expect(page.locator('.edit-activity').first().locator('.media-edit')).toHaveCount(0);
  await expect(page.locator('.edit-activity').nth(1).locator('.media-edit')).toHaveCount(2);
});

test('speler toont foto, video, 360°-foto en 360°-video afzonderlijk',async({page})=>{
  await page.emulateMedia({reducedMotion:'no-preference'});
  await mockLocalAccount(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam').fill('Lokale reiziger');
  await page.getByLabel('E-mailadres').fill('lokaal-'+Date.now()+'@example.test');
  await page.getByLabel('Wachtwoord').fill('Travel360!Lokaal123');
  await page.getByLabel('Taal').selectOption('nl');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Reis met vier mediatypen');
  await chooseOption(page.getByLabel('Soort reis'),'planned');
  await page.getByLabel('Startdatum',{exact:true}).fill('2070-06-01');
  await page.getByRole('button',{name:'Offline opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Reis bewerken',exact:true}).click();
  await page.getByRole('dialog').getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Bij het water');
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Overtocht');
  const input=page.getByLabel('Media toevoegen',{exact:true});
  await input.setInputFiles(resolve('apps/web/public/icon-192.png'));
  await expect(page.getByRole('combobox',{name:'Projectie',exact:true})).toHaveCount(1);
  await chooseOption(page.getByLabel('Focus bij gebruik als cover'),'right top');
  await input.setInputFiles(resolve('tests/fixtures/story.mp4'));
  await expect(page.getByRole('combobox',{name:'Projectie',exact:true})).toHaveCount(2);
  await chooseOption(page.getByRole('combobox',{name:'Projectie',exact:true}).nth(1),'video');
  await chooseOption(page.getByLabel('Video-omslag'),{label:'icon-192.png'});
  await input.setInputFiles(resolve('apps/web/public/icon-512.png'));
  await expect(page.getByRole('combobox',{name:'Projectie',exact:true})).toHaveCount(3);
  await chooseOption(page.getByRole('combobox',{name:'Projectie',exact:true}).nth(2),'photo360');
  await input.setInputFiles(resolve('tests/fixtures/texel/beach360.mp4'));
  await expect(page.getByRole('combobox',{name:'Projectie',exact:true})).toHaveCount(4);
  await chooseOption(page.getByRole('combobox',{name:'Projectie',exact:true}).nth(3),'video360');
  await page.getByLabel('Ondertiteling toevoegen').last().setInputFiles({
    name:'overtocht.vtt',mimeType:'text/vtt',
    buffer:Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:05.000\nDe overtocht begint.\n'),
  });
  await expect(page.getByRole('button',{name:'Ondertiteling verwijderen'})).toBeVisible();
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  const player=page.getByRole('dialog',{name:'Verhaalspeler'});
  await expect(player.locator('.slide-cover')).toHaveCSS('background-position',/^100% 0%/u);
  const next=player.getByRole('button',{name:'Volgende dia',exact:true});
  await player.getByRole('button',{name:'Timer',exact:true}).click();
  await expect(player.getByLabel('Automatisch afspelen')).toBeFocused();
  await player.getByLabel('Automatisch afspelen').uncheck();
  await page.keyboard.press('Escape');
  await expect(player.getByRole('button',{name:'Timer',exact:true})).toBeFocused();
  await next.click();
  await expect(player.getByRole('heading',{name:'Dag 1'})).toBeVisible();
  await next.click();
  await expect(player.locator('img')).toHaveCount(1);
  await player.getByRole('button',{name:'Presentatiemodus'}).click();
  await expect(player).toHaveClass(/presenting/);
  await page.keyboard.press('ArrowRight');
  await expect(player.locator('video.regular-video')).toBeVisible();
  await player.getByRole('button',{name:'Presentatiemodus'}).click();
  await expect(player.locator('video.regular-video')).toHaveAttribute('poster',/^blob:/u);
  await expect.poll(()=>player.locator('video').evaluate(video=>(video as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  await expect.poll(()=>player.locator('video.regular-video').evaluate((video:HTMLVideoElement)=>video.currentTime)).toBeGreaterThan(0);
  const failedVideo=await player.locator('video.regular-video').elementHandle();
  await failedVideo!.dispatchEvent('error');
  await player.getByRole('button',{name:'Opnieuw proberen'}).click();
  await expect.poll(()=>failedVideo!.evaluate(video=>video.isConnected)).toBe(false);
  await expect.poll(()=>player.locator('video').evaluate(video=>(video as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  await next.click();
  const sphere=player.getByRole('group',{name:/360 graden/}).locator('canvas');
  await expect(sphere).toBeVisible();
  await player.getByRole('button',{name:'Timer',exact:true}).click();
  await player.getByLabel('Fotoduur (seconden)').fill('2');
  await player.getByRole('combobox',{name:'Draaisnelheid 360°-foto’s'}).click();
  await player.getByRole('listbox',{name:'Keuzemenu'}).getByRole('option',{name:/72° per seconde/}).click();
  await player.getByLabel('Automatisch afspelen').check();
  await page.keyboard.press('Escape');
  const started=Date.now();
  await page.waitForTimeout(2600);
  await expect(sphere).toBeVisible();
  await expect(player.locator('video.sphere-video')).toHaveCount(0);
  await expect(player.locator('video.sphere-video')).toHaveCount(1,{timeout:8500});
  expect(Date.now()-started).toBeGreaterThanOrEqual(4800);
  await expect(sphere).toBeVisible();
  const panoramicVideo=player.locator('video.sphere-video');
  await expect.poll(()=>panoramicVideo.evaluate((video:HTMLVideoElement)=>video.currentTime)).toBeGreaterThan(0);
  const caption=player.getByText('De overtocht begint.',{exact:true});
  await expect(caption).toBeVisible();
  await player.getByRole('button',{name:'Ondertiteling'}).click();
  await expect(caption).toHaveCount(0);
  const bounds=(await sphere.boundingBox())!;
  await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width/3,bounds.y+bounds.height/2,{steps:5});
  const before=await panoramicVideo.evaluate((video:HTMLVideoElement)=>video.currentTime);
  await expect.poll(()=>panoramicVideo.evaluate((video:HTMLVideoElement)=>video.currentTime)).toBeGreaterThan(before);
  await page.mouse.up();
  // The TV WebView identifies itself using the native user-agent suffix.
  await page.evaluate(()=>Object.defineProperty(navigator,'userAgent',{value:navigator.userAgent+' Travel360TV',configurable:true}));
  await player.getByRole('button',{name:'Timer',exact:true}).click();
  await page.keyboard.press('Escape');
  const slideNumber=await player.getByRole('progressbar').getAttribute('aria-valuenow');
  await player.getByRole('group',{name:/360 graden/}).focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await expect(player.getByRole('progressbar')).toHaveAttribute('aria-valuenow',slideNumber!);
  await expect(panoramicVideo).toBeVisible();
  await panoramicVideo.dispatchEvent('ended');
  await page.waitForTimeout(700);
  await expect(panoramicVideo).toBeVisible();
  await expect(panoramicVideo).toHaveCount(0,{timeout:3500});
});

test('ingelogde website publiceert een reis in het afzonderlijke Appwrite-project',async({page,browser})=>{
  const cloud=process.env.PW_CLOUD_URL;
  test.skip(!cloud||!/^http:\/\/localhost:[0-9]+$/u.test(cloud),'Start de geïsoleerde webserver met PW_CLOUD_URL.');
  await page.goto(cloud!);
  const available=await page.evaluate(()=>fetch('/api/v1/health').then(response=>response.json()));
  expect(available).toMatchObject({appwriteConfigured:true,isolatedDevelopment:true});
  const unique=Date.now().toString(36);
  await page.getByRole('button',{name:'Inloggen',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam',{exact:true}).fill('Testreiziger');
  await page.getByLabel('E-mailadres').fill('reis-'+unique+'@example.test');
  await page.getByLabel('Wachtwoord',{exact:true}).fill('Testwachtwoord-2026!');
  await page.getByLabel('Taal').selectOption('nl');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await expect(page.getByRole('button',{name:'Mijn account',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await chooseOption(page.getByLabel('Toegestane verbinding'),'all');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  const title='Webtest '+unique;
  await page.getByLabel('Reisnaam').fill(title);
  await chooseOption(page.getByLabel('Wie mag meekijken?'),'public');
  await page.getByLabel('Einddatum',{exact:true}).fill(await page.getByLabel('Startdatum',{exact:true}).inputValue());
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await expect.poll(()=>page.evaluate(async(title)=>{
    const data=await fetch('/api/v1/feed').then(response=>response.json());
    return data.trips.some((trip:{title:string})=>trip.title===title);
  },title)).toBe(true);
  const id=await page.evaluate(async(title)=>{
    const data=await fetch('/api/v1/feed').then(response=>response.json());
    return data.trips.find((trip:{title:string})=>trip.title===title).id as string;
  },title);
  await page.goto(cloud+'/reis/'+id);
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Aankomst');
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Aan de kade');
  await page.getByLabel('Media toevoegen',{exact:true}).setInputFiles(resolve('apps/web/public/icon-192.png'));
  await page.getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await expect.poll(()=>page.evaluate(async(id)=>{
    const trip=await fetch('/api/v1/trips/'+id).then(response=>response.json());
    return trip.days[0]?.activities[0]?.media[0]?.status;
  },id),{timeout:15000}).toBe('ready');
  await page.goto(cloud+'/reis/'+id);
  await page.getByRole('button',{name:'Direct online zetten',exact:true}).click();
  await expect.poll(()=>page.evaluate(async(id)=> (await (await fetch('/api/v1/trips/'+id)).json()).published,id)).toBe(true);
  await expect(page).toHaveURL(/\/reis\/[a-z0-9-]+_[a-z0-9-]+$/);
  await expect(page.getByRole('button',{name:'Mijn account',exact:true})).toBeVisible();
  const beforePreview=await page.evaluate(()=>fetch('/api/v1/feed').then(response=>response.json()).then(data=>data.progress));
  await page.getByRole('button',{name:'Meer',exact:true}).click();
  await page.getByRole('button',{name:'Bezoekerspreview'}).click();
  const preview=page.getByRole('dialog').filter({has:page.getByRole('heading',{name:'Bezoekerspreview'})});
  await expect(preview.getByRole('heading',{name:title})).toBeVisible();
  await expect(preview.locator('img').first()).toBeVisible();
  await preview.getByRole('button',{name:'Preview afspelen'}).click();
  await expect(page.getByRole('dialog',{name:'Verhaalspeler'})).toBeVisible();
  await page.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await page.getByRole('button',{name:'Verhaal sluiten',exact:true}).click();
  const afterPreview=await page.evaluate(()=>fetch('/api/v1/feed').then(response=>response.json()).then(data=>data.progress));
  expect(afterPreview).toEqual(beforePreview);
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  await page.getByRole('button',{name:'Timer',exact:true}).click();
  await page.getByLabel('Fotoduur (seconden)').fill('12');
  await expect.poll(()=>page.evaluate(()=>fetch('/api/v1/account/preferences').then(response=>response.json()).then(data=>data?.photoSeconds))).toBe(12);
  const speed=page.getByLabel('Draaisnelheid 360°-foto’s');
  await expect(speed.filter({visible:true})).toHaveAttribute('data-value','12');
  await chooseOption(speed,'6');
  await expect.poll(()=>page.evaluate(()=>fetch('/api/v1/account/preferences').then(response=>response.json()).then(data=>data?.rotationDegreesPerSecond))).toBe(6);
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Verhaal sluiten',exact:true}).click();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await expect(page.getByRole('heading',{name:'Ingelogde apparaten'})).toBeVisible();
  await expect(page.getByText(/Dit apparaat/).last()).toBeVisible();
  const guest=await browser.newPage();
  try{
    await guest.goto(cloud+'/reis/'+id);
    await expect(guest.getByRole('heading',{name:title})).toBeVisible();
    await expect(guest.getByRole('heading',{name:'Aankomst'})).toBeVisible();
  }finally{await guest.close();}
});

test('wifi-wachtrij bewaart bestanden na herladen, laat concepten bewerken en uploadt op wifi',async({page,browser})=>{
  const cloud=process.env.PW_CLOUD_URL;
  test.skip(!cloud||!/^http:\/\/localhost:[0-9]+$/u.test(cloud),'Vereist de geïsoleerde webserver.');
  await page.addInitScript(()=>{
    const network=Object.assign(new EventTarget(),{type:'cellular'});
    Object.defineProperty(navigator,'connection',{value:network,configurable:true});
  });
  await page.goto(cloud!);
  await page.getByRole('button',{name:'Inloggen',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam',{exact:true}).fill('Wachtrijreiziger');
  await page.getByLabel('E-mailadres').fill('wifi-'+crypto.randomUUID()+'@example.test');
  await page.getByLabel('Wachtwoord',{exact:true}).fill('Reistest-2026!');
  await page.getByLabel('Taal').selectOption('nl');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await expect(page.getByRole('button',{name:'Mijn account',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  const title='Concept '+Date.now();
  await page.getByLabel('Reisnaam').fill(title);
  await chooseOption(page.getByLabel('Wie mag meekijken?'),'public');
  await page.getByLabel('Einddatum',{exact:true}).fill(await page.getByLabel('Startdatum',{exact:true}).inputValue());
  await page.getByLabel('Reiscover uploaden').setInputFiles(resolve('apps/web/public/icon-192.png'));
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await expect(page.getByRole('heading',{name:'Klaargezette uploads'})).toBeVisible();
  await expect(page.locator('.upload-queue').getByText('Wacht op wifi.',{exact:false})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button',{name:'Mijn account',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  const queue=page.locator('.upload-queue');
  await expect(queue.getByText(title,{exact:true})).toBeVisible();
  expect(await page.evaluate(async title=>{
    const feed=await fetch('/api/v1/feed').then(response=>response.json());
    return feed.trips.some((trip:{title:string})=>trip.title===title);
  },title)).toBe(false);
  await queue.getByRole('button',{name:'Bewerken',exact:true}).click();
  await expect(page.getByLabel('Reisnaam')).toHaveValue(title);
  await expect(page.getByText('icon-192.png',{exact:true})).toBeVisible();
  await page.getByLabel('Reisnaam').fill(title+' bijgewerkt');
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await page.evaluate(()=>{
    const connection=(navigator as Navigator&{connection:EventTarget&{type:string}}).connection;
    connection.type='wifi';
    connection.dispatchEvent(new Event('change'));
  });
  await expect(queue.getByText('Er staan geen uploads klaar.')).toBeVisible({timeout:15000});
  const trip=await page.evaluate(async title=>{
    const feed=await fetch('/api/v1/feed').then(response=>response.json());
    return feed.trips.find((trip:{title:string})=>trip.title===title);
  },title+' bijgewerkt');
  expect(trip.published).toBe(false);
  expect(trip.coverAsset).toBeTruthy();
  const guest=await browser.newPage();
  try{
    const response=await guest.request.get(cloud+'/api/v1/trips/'+trip.id);
    expect(response.status()).toBe(404);
  }finally{await guest.close();}
});

test('een eerder ingelogde reiziger zet offline een foto klaar die na herstel vanzelf openbaar wordt',async({page,context,browser,browserName})=>{
  const cloud=process.env.PW_CLOUD_URL;
  test.skip(!cloud||!/^http:\/\/localhost:[0-9]+$/u.test(cloud),'Vereist geïsoleerde Appwrite.');
  await page.addInitScript(()=>{
    const put=IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put=function(value,key){
      if(this.name==='files'&&value instanceof File)throw new DOMException('File-opslag geweigerd.','DataCloneError');
      return put.call(this,value,key);
    };
  });
  const response=await page.request.post(cloud+'/api/v1/account/register',{
    headers:{Origin:cloud!},data:{name:'Offline reiziger',email:'offline-upload-'+crypto.randomUUID()+'@example.test',password:'Test-'+crypto.randomUUID(),language:'nl'},
  });
  expect(response.ok()).toBe(true);
  const account=await response.json();
  const title='Foto bij netwerkherstel '+crypto.randomUUID();
  const created=await page.request.post(cloud+'/api/v1/trips',{headers:{Origin:cloud!},data:{id:crypto.randomUUID(),title,ownerId:account.id,description:'',location:'',timeZone:'Europe/Amsterdam',status:'active',privacy:'public',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner'}],days:[]}});
  expect(created.status()).toBe(201);
  const trip=await created.json() as Trip;
  expect((await page.request.put(cloud+'/api/v1/trips/'+trip.id,{headers:{Origin:cloud!},data:{...trip,published:true}})).ok()).toBe(true);
  await page.goto(cloud+'/reis/'+trip.id);
  await expect(page.getByRole('heading',{name:title})).toBeVisible();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await chooseOption(page.getByLabel('Toegestane verbinding'),'all');
  await page.goto(cloud+'/reis/'+trip.id);
  await expect(page.getByRole('heading',{name:title})).toBeVisible();
  await page.route('**/api/v1/**',route=>route.abort('internetdisconnected'));
  if(browserName!=='webkit')await context.setOffline(true);
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Op reis');
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Eerste stop');
  await page.getByLabel('Media toevoegen',{exact:true}).setInputFiles(resolve('apps/web/public/icon-192.png'));
  await expect(page.getByText('icon-192.png',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  const queue=page.locator('.upload-queue');
  await expect(queue.getByText(title,{exact:true})).toBeVisible();
  const guest=await browser.newContext();
  try{
    const search=cloud+'/api/v1/search?q='+encodeURIComponent(title);
    const find=async()=>((await (await guest.request.get(search)).json()).trips as Trip[]).find(trip=>trip.title===title);
    expect((await find())?.days).toHaveLength(0);
    await page.unroute('**/api/v1/**');
    if(browserName==='webkit')await page.evaluate(()=>window.dispatchEvent(new Event('online')));
    else await context.setOffline(false);
    await expect(queue.getByText('Er staan geen uploads klaar.')).toBeVisible({timeout:15000});
    const asset=()=>find().then(trip=>trip?.days[0]?.activities[0]?.media[0]);
    await expect.poll(async()=>(await asset())?.status,{timeout:15000}).toBe('ready');
    const trip=(await find())!;
    expect((await guest.request.get(cloud+'/api/v1/trips/'+trip.id+'/assets/'+(await asset())!.id)).ok()).toBe(true);
  }finally{await guest.close();}
});

test('Dag opslaan zet meerdere dagen op het apparaat en uploadt ze zodra wifi terug is',async({page,context,browser,browserName})=>{
  const cloud=process.env.PW_CLOUD_URL;
  test.skip(!cloud||!/^http:\/\/localhost:[0-9]+$/u.test(cloud),'Vereist geïsoleerde Appwrite.');
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,'connection',{value:Object.assign(new EventTarget(),{type:'wifi'}),configurable:true});
  });
  const origin={Origin:cloud!};
  const login=await page.request.post(cloud+'/api/v1/account/register',{
    headers:origin,data:{name:'Dagreiziger',email:'dag-upload-'+crypto.randomUUID()+'@example.test',password:'Test-'+crypto.randomUUID(),language:'nl'},
  });
  expect(login.ok()).toBe(true);
  const {id:uid}=await login.json();
  const created=await page.request.post(cloud+'/api/v1/trips',{headers:origin,data:{
    id:crypto.randomUUID(),title:'Dag voor dag '+crypto.randomUUID(),ownerId:uid,description:'',location:'',timeZone:'Europe/Amsterdam',
    status:'active',privacy:'public',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid,name:'Dagreiziger',role:'owner'}],days:[],
  }});
  expect(created.status()).toBe(201);
  const trip=await created.json() as Trip;
  const endpoint=cloud+'/api/v1/trips/'+trip.id;
  expect((await page.request.put(endpoint,{headers:origin,data:{...trip,published:true}})).ok()).toBe(true);
  await page.goto(cloud+'/reis/'+trip.id);
  const guest=await browser.newContext();
  const add=page.getByRole('button',{name:'Dag toevoegen',exact:true});
  const changeNetwork=(type:string)=>page.evaluate(type=>{
    const connection=(navigator as Navigator&{connection:EventTarget&{type:string}}).connection;
    connection.type=type;
    connection.dispatchEvent(new Event('change'));
  },type);
  async function saveDay(name:string){
    await add.click();
    await expect(page.getByRole('heading',{name:'Nieuwe reisdag'})).toBeVisible();
    await page.getByLabel('Dagnaam').fill(name);
    await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
    await page.getByLabel('Naam activiteit').fill('Onderweg');
    await page.getByLabel('Media toevoegen',{exact:true}).setInputFiles(resolve('apps/web/public/icon-192.png'));
    await expect(page.getByText('icon-192.png',{exact:true})).toBeVisible();
    await expect(page.getByRole('button',{name:'Uploads klaarzetten',exact:true})).toHaveCount(0);
    await page.getByRole('button',{name:'Dag opslaan',exact:true}).click();
    await expect(page.getByRole('heading',{name:'Nieuwe reisdag'})).toHaveCount(0);
  }
  const publicDays=async()=>((await (await guest.request.get(endpoint)).json()) as Trip).days;
  try{
    await saveDay('Met wifi');
    await expect.poll(async()=>(await publicDays()).map(day=>day.title)).toEqual(['Met wifi']);
    await changeNetwork('cellular');
    // Playwright's WebKit offline switch also disables reading local File blobs.
    if(browserName!=='webkit')await context.setOffline(true);
    await saveDay('Zonder verbinding');
    await saveDay('Nog een offline dag');
    if(browserName!=='webkit')await context.setOffline(false);
    expect((await publicDays()).map(day=>day.title)).toEqual(['Met wifi']);
    await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
    const queue=page.locator('.upload-queue');
    await expect(queue.getByText(/Zonder verbinding.*Nog een offline dag/u)).toBeVisible();
    await expect(queue.getByText(/Wacht op wifi/u)).toBeVisible();
    await changeNetwork('wifi');
    await expect.poll(async()=>(await publicDays()).map(day=>day.activities[0]?.media[0]?.status??''),{timeout:15000})
      .toEqual(['ready','ready','ready']);
    await expect(queue.getByText('Er staan geen uploads klaar.')).toBeVisible();
  }finally{
    await guest.close();
    await context.setOffline(false);
    await removeFixture(page.request,cloud!,trip.id);
  }
});

test('een offline concept kan bij overlappende wijzigingen worden vergeleken en gesynchroniseerd',async({page,context})=>{
  const cloud=process.env.PW_CLOUD_URL;
  test.skip(!cloud||!/^http:\/\/localhost:[0-9]+$/u.test(cloud),'Vereist de geïsoleerde webserver.');
  await page.addInitScript(()=>localStorage.setItem('travel360:preferences',JSON.stringify({uploadPolicy:'all'})));
  const registered=await context.request.post(cloud+'/api/v1/account/register',{
    headers:{Origin:cloud!},data:{name:'Offlinereiziger',email:'conflict-'+crypto.randomUUID()+'@example.test',password:'Test-'+crypto.randomUUID(),language:'nl'},
  });
  expect(registered.ok()).toBe(true);
  const user=await registered.json() as {id:string;name:string};
  const session=(await context.cookies(cloud+'/api/v1/account')).find(cookie=>cookie.name==='travel360_session')!;
  const other=await request.newContext({baseURL:cloud,extraHTTPHeaders:{Origin:cloud!,Cookie:session.name+'='+session.value}});
  let tripId:string|undefined;
  try{
    const trip:Trip={
      id:crypto.randomUUID(),title:'Offline proef',ownerId:user.id,description:'Eerste tekst',location:'',
      timeZone:'Europe/Amsterdam',status:'planned',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
      members:[{uid:user.id,name:user.name,role:'owner'}],days:[],
    };
    const created=await other.post('/api/v1/trips',{data:trip});
    expect(created.ok()).toBe(true);
    const initial=await created.json() as Trip;
    tripId=initial.id;
    await page.goto(cloud+'/reis/'+initial.id);
    await page.getByRole('button',{name:'Reis bewerken'}).click();
    await context.setOffline(true);
    await page.getByLabel('Reisnaam').fill('Mijn offline titel');
    await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
    await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
    await expect(page.getByRole('heading',{name:'Klaargezette uploads'})).toBeVisible();
    const changed=await other.put('/api/v1/trips/'+trip.id,{data:{...initial,title:'Titel op ander apparaat',description:'Nieuwe online tekst'}});
    expect(changed.ok()).toBe(true);
    await context.setOffline(false);
    await page.getByRole('button',{name:'Wijzigingen vergelijken',exact:true}).click({timeout:15000});
    const dialog=page.getByRole('dialog',{name:'Wijzigingen vergelijken'});
    await expect(dialog.getByText('Titel op ander apparaat',{exact:false})).toBeVisible();
    await dialog.getByRole('radio',{name:/Mijn versie/}).check();
    await dialog.getByRole('button',{name:'Samenvoegen en synchroniseren'}).click();
    await expect.poll(async()=> (await (await other.get('/api/v1/trips/'+trip.id)).json()).title).toBe('Mijn offline titel');
    expect((await (await other.get('/api/v1/trips/'+trip.id)).json()).description).toBe('Nieuwe online tekst');
  }finally{
    try{if(tripId)await removeFixture(other,cloud!,tripId);}
    finally{await other.dispose();}
  }
});

test('een voorbereid cloudconcept blijft na offline herladen bewerkbaar',async({page,context})=>{
  const account={id:'offline-owner',name:'Offlinereiziger',email:'offline@example.test',verified:true};
  const trip:Trip={
    id:'offline-cloud-trip',title:'Voorbereid concept',ownerId:account.id,description:'',location:'',
    timeZone:'Europe/Amsterdam',status:'planned',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
    members:[{uid:account.id,name:account.name,role:'owner'}],days:[],
  };
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    const responses:Record<string,unknown>={
      '/api/v1/account':account,'/api/v1/feed':{trips:[trip],progress:{}},'/api/v1/trips/offline-cloud-trip':trip,
      '/api/v1/account/sessions':[],'/api/v1/account/privacy-requests':[],'/api/v1/trash':[],
    };
    return route.fulfill(path in responses?{json:responses[path]}:{status:404,json:{error:'Niet beschikbaar in deze proef.'}});
  });
  await page.addInitScript(()=>{
    const connection=new EventTarget();
    Object.defineProperty(connection,'type',{value:'cellular'});
    Object.defineProperty(navigator,'connection',{value:connection,configurable:true});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Voorbereid concept');
  await chooseOption(page.getByLabel('Soort reis'),'planned');
  await page.getByLabel('Startdatum',{exact:true}).fill('2070-06-01');
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  const queue=page.getByRole('heading',{name:'Klaargezette uploads'});
  await expect(queue).toBeVisible();
  await page.getByRole('button',{name:'Pauzeren',exact:true}).click();
  await expect(page.getByText('Gepauzeerd',{exact:false})).toBeVisible();
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  await page.unroute('**/api/v1/**');
  await context.setOffline(true);
  await page.reload();
  await expect(queue).toBeVisible();
  await page.getByRole('button',{name:'Bewerken',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Gewijzigd zonder internet');
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await expect(page.getByText('Gewijzigd zonder internet',{exact:true})).toBeVisible();
});

test('Texel-demo toont drie dagen, ronde foto’s en tekst, en een veilige GPS-preview',async({page})=>{
  const cloud=process.env.PW_CLOUD_URL;
  test.skip(!cloud||!/^http:\/\/localhost:[0-9]+$/u.test(cloud),'Start de geïsoleerde webserver met PW_CLOUD_URL.');
  const demo=await page.request.get(cloud+'/api/v1/trips/demo-texel-drie-dagen');
  test.skip(demo.status()===404,'Maak eerst de Texel-demo aan.');
  expect(demo.ok()).toBe(true);
  const trip:Trip=await demo.json();
  expect(trip.days).toHaveLength(3);
  const details=cloud+'/reis/'+trip.linkSlug;
  await page.setViewportSize({width:390,height:844});
  await page.addInitScript(()=>localStorage.setItem('travel360:preferences',JSON.stringify({playback:{autoplay:false,photoSeconds:5,reading:'normal'}})));
  await page.goto(details);
  await page.getByRole('button',{name:'Mediaoverzicht',exact:true}).click();
  const media=page.getByRole('region',{name:'Mediaoverzicht'});
  await chooseOption(media.getByLabel('Mediatype'),'photo');
  await expect(media.getByRole('listitem')).toHaveCount(3);
  const openPhoto=media.getByRole('button',{name:/Bekijk De haven van Oudeschild/});
  await openPhoto.click();
  const player=page.getByRole('dialog',{name:'Verhaalspeler'});
  const photo=player.locator('.story-photo img');
  await expect(photo).toBeVisible();
  for(const property of ['border-top-left-radius','border-top-right-radius','border-bottom-left-radius','border-bottom-right-radius'])await expect(photo).toHaveCSS(property,'16px');
  await player.getByRole('button',{name:'Vorige dia'}).click();
  await expect(player.locator('.slide-copy')).toHaveCSS('border-radius','16px');
  await page.keyboard.press('Escape');
  await expect(openPhoto).toBeFocused();

  const credentials=await readFile(resolve('work/testreis-account.json'),'utf8');
  const login=await page.request.post(cloud+'/api/v1/account/login',{headers:{Origin:cloud!,'Content-Type':'application/json'},data:credentials});
  expect(login.ok()).toBe(true);
  await page.goto(details);
  await page.getByRole('button',{name:'GPS beheren'}).first().click();
  const gps=page.getByRole('region',{name:'Gezamenlijke GPS-route'});
  await gps.getByRole('button',{name:'GPS-preview openen'}).click();
  await expect(gps.getByRole('heading',{name:'GPS-route voor bezoekers'})).toBeVisible();
  const split=gps.getByRole('button',{name:'GPS-segment splitsen'}).first();
  await split.click();
  await chooseOption(gps.getByLabel('Vervoer na splitsing'),'bike');
  await gps.getByRole('button',{name:'GPS-preview sluiten'}).click();
  await expect(gps.getByRole('heading',{name:'GPS-route voor bezoekers'})).toHaveCount(0);
  await gps.getByRole('button',{name:'GPS-preview openen'}).click();
  await expect(gps.getByText(/Privacyzones schermen/)).toBeVisible();
  await expect(gps.getByText(/Open de preview opnieuw/)).toBeHidden();
  const after=await page.request.get(cloud+'/api/v1/trips/'+trip.id);
  expect((await after.json()).revision).toBe(trip.revision);
});

test('samen kijken en tv-stream met zescijferige code, privémedia en bediening',async({page,browser})=>{
  test.setTimeout(150000);
  const cloud=process.env.PW_CLOUD_URL;
  test.skip(!cloud||!/^http:\/\/localhost:[0-9]+$/u.test(cloud),'Vereist geïsoleerde Appwrite.');
  const origin={Origin:cloud!};
  const credentials={email:'watch-host-'+crypto.randomUUID()+'@example.test',password:'Test-'+crypto.randomUUID()};
  const registered=await page.request.post(cloud+'/api/v1/account/register',{headers:origin,data:{name:'Kijkhost',language:'nl',...credentials}});
  expect(registered.ok()).toBe(true);
  const host=await registered.json() as {id:string;name:string};
  const other=await browser.newContext(),tvContext=await browser.newContext();
  try{
    const registration=await other.request.post(cloud+'/api/v1/account/register',{headers:origin,data:{name:'Medekijker',email:'watch-guest-'+crypto.randomUUID()+'@example.test',password:'Test-'+crypto.randomUUID(),language:'nl'}});
    expect(registration.ok()).toBe(true);
    const title='Samen kijken '+crypto.randomUUID();
    const created=await page.request.post(cloud+'/api/v1/trips',{headers:origin,data:{id:crypto.randomUUID(),title,ownerId:host.id,description:'',location:'',timeZone:'Europe/Amsterdam',status:'active',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid:host.id,name:host.name,role:'owner'}],days:[]}});
    expect(created.status()).toBe(201);
    let trip=await created.json() as Trip;
    const endpoint=cloud+'/api/v1/trips/'+trip.id;
    const invitation=await page.request.post(endpoint+'/invitations',{headers:origin,data:{}});
    expect(invitation.status()).toBe(201);
    const {code}=await invitation.json();
    expect((await other.request.post(cloud+'/api/v1/invitations/'+code+'/accept',{headers:origin,data:{}})).ok()).toBe(true);
    trip=await (await page.request.get(endpoint)).json();
    const mediaId=crypto.randomUUID();
    const video=await readFile(resolve('tests/fixtures/texel/harbour.mp4'));
    const upload=await page.request.put(endpoint+'/uploads/'+mediaId,{headers:{...origin,'Content-Type':'video/mp4','Content-Range':'bytes 0-'+(video.length-1)+'/'+video.length},data:video});
    expect(upload.ok()).toBe(true);
    const saved=await page.request.put(endpoint,{headers:origin,data:{...trip,published:true,days:[{id:crypto.randomUUID(),date:new Date().toISOString().slice(0,10),title:'Samen op reis',description:'',published:true,revision:1,routes:[{id:crypto.randomUUID(),source:'estimated',mode:'plane',points:[[4.8,53],[5.3,53.1]]}],activities:[{id:crypto.randomUUID(),title:'Video',description:'',authorId:host.id,media:[{id:mediaId,type:'video',mime:'video/mp4',caption:'Haven',status:'ready'}]}]}]}});
    expect(saved.ok()).toBe(true);
    await expect.poll(async()=> (await (await page.request.get(endpoint)).json()).days[0].activities[0].media[0].status,{timeout:20000}).toBe('ready');
    let streamedUrl='';
    await page.exposeFunction('acceptCastMovie',async(url:string)=>{
      streamedUrl=url;
      const response=await tvContext.request.get(url,{headers:{Range:'bytes=0-63',Origin:'https://www.gstatic.com'}});
      expect(response.status()).toBe(206);
      expect(response.headers()['access-control-allow-origin']).toBe('*');
      expect((await response.body()).length).toBe(64);
    });
    await page.route('https://www.gstatic.com/cv/js/sender/v1/cast_sender.js*',route=>route.fulfill({contentType:'application/javascript',body:`
      window.chrome.cast={media:{DEFAULT_MEDIA_RECEIVER_APP_ID:'CC1AD845',
        MediaInfo:class{constructor(url,mime){this.contentId=url;this.contentType=mime;}},
        LoadRequest:class{constructor(media){this.media=media;}},
        PauseRequest:class{},PlayRequest:class{},SeekRequest:class{}}};
      let connected=false,position=0,paused=false;
      const media={get playerState(){return paused?'PAUSED':'PLAYING'},media:{duration:6},getEstimatedTime:()=>position,
        pause:(_r,done)=>{paused=true;done();},play:(_r,done)=>{paused=false;done();},seek:(r,done)=>{position=r.currentTime;done();}};
      const session={loadMedia:request=>window.acceptCastMovie(request.media.contentId),getMediaSession:()=>media};
      window.cast={framework:{CastContext:{getInstance:()=>({setOptions:()=>{},requestSession:async()=>{connected=true;},getCurrentSession:()=>connected?session:null,endCurrentSession:()=>{connected=false;}})}}};
      window.__onGCastApiAvailable(true);
    `}));
    await page.goto(cloud+'/reis/'+trip.id);
    await page.getByRole('button',{name:'Samen kijken',exact:true}).click();
    await page.getByRole('button',{name:'Kijksessie aanmaken'}).click();
    const invite=page.getByLabel('Uitnodigingslink');
    await expect(invite).toBeVisible();
    const roomUrl=await invite.inputValue();
    const roomId=new URL(roomUrl).searchParams.get('samen')!;
    const watchPath=cloud+'/api/v1/watch/'+roomId;
    const anonymous=await request.newContext();
    try{expect((await anonymous.get(watchPath)).status()).toBe(401);}finally{await anonymous.dispose();}
    expect((await other.request.patch(watchPath,{headers:origin,data:{slideId:trip.id+':cover',paused:false,seconds:0}})).status()).toBe(403);
    const guest=await other.newPage();
    await guest.goto(roomUrl);
    await guest.getByRole('button',{name:'Sessie openen'}).click();
    await guest.getByRole('button',{name:'Samen kijken starten'}).click();
    await page.getByRole('button',{name:'Samen kijken starten'}).click();
    const hostPlayer=page.getByRole('dialog',{name:'Verhaalspeler'}),guestPlayer=guest.getByRole('dialog',{name:'Verhaalspeler'});
    await expect(hostPlayer.getByRole('button',{name:'Pauzeren',exact:true})).toBeVisible();
    await hostPlayer.getByRole('button',{name:'Pauzeren',exact:true}).click();
    // Pair the television from inside the existing player.
    await hostPlayer.getByRole('button',{name:'Op televisie bekijken'}).click();
    await hostPlayer.getByRole('button',{name:'Tv-code maken'}).click();
    const tvCode=await hostPlayer.getByLabel('Tv-code',{exact:true}).textContent();
    expect(tvCode).toMatch(/^\d{6}$/);
    const tv=await tvContext.newPage();
    await tv.goto(cloud+'/tv');
    await tv.getByLabel('Voer de 6-cijferige tv-code in').fill(tvCode!);
    await tv.getByRole('button',{name:'Tv verbinden',exact:true}).click();
    await expect(tv.getByText('Bevestig de stream op je telefoon.')).toBeVisible();
    const mediaPath=cloud+'/api/v1/tv/trips/'+trip.id+'/assets/'+mediaId;
    expect((await tvContext.request.get(mediaPath)).status()).toBe(404);
    const beforeApproval=await (await tvContext.request.get(cloud+'/api/v1/tv/state')).json();
    expect(beforeApproval).toEqual({status:'paired'});
    expect((await tvContext.request.post(cloud+'/api/v1/tv/pair',{headers:origin,data:{code:tvCode}})).status()).toBe(409);
    await hostPlayer.getByRole('button',{name:'Stream starten',exact:true}).click();
    const tvPlayer=tv.getByRole('dialog',{name:'Verhaalspeler'});
    await expect(tvPlayer.locator('.slide-cover')).toBeVisible({timeout:12000});
    await expect(tvPlayer.getByRole('button',{name:'Volgende dia',exact:true})).toBeDisabled();
    expect((await tvContext.request.get(mediaPath,{headers:{Range:'bytes=0-63'}})).status()).toBe(206);
    expect((await tvContext.request.get(endpoint+'/assets/'+mediaId)).status()).toBe(404);
    expect((await tvContext.request.get(cloud+'/api/v1/tv/trips/'+crypto.randomUUID()+'/assets/'+mediaId)).status()).toBe(404);
    const progress=async(number:string)=>{
      await expect(guestPlayer.getByRole('progressbar')).toHaveAttribute('aria-valuenow',number,{timeout:8000});
      await expect(tvPlayer.getByRole('progressbar')).toHaveAttribute('aria-valuenow',number,{timeout:8000});
    };
    await progress('1');
    await hostPlayer.getByRole('button',{name:'Volgende dia',exact:true}).click();
    await progress('2');
    await expect(guestPlayer.getByRole('button',{name:'Hervatten',exact:true})).toBeDisabled();
    await other.setOffline(true);
    await expect(guestPlayer.getByText('Verbinding met de kijksessie herstellen…')).toBeVisible({timeout:8000});
    await hostPlayer.getByRole('button',{name:'Volgende dia',exact:true}).click();
    await expect(tvPlayer.getByRole('progressbar')).toHaveAttribute('aria-valuenow','3',{timeout:8000});
    await expect(guestPlayer.getByRole('progressbar')).toHaveAttribute('aria-valuenow','2');
    await other.setOffline(false);
    await progress('3');
    await expect(tvPlayer.locator('.route-frame')).toBeVisible();
    await hostPlayer.getByRole('button',{name:'Hervatten',exact:true}).click();
    await expect.poll(async()=> (await (await page.request.get(watchPath)).json()).fraction,{timeout:6000}).toBeGreaterThan(0);
    await hostPlayer.getByRole('button',{name:'Pauzeren',exact:true}).click();
    await hostPlayer.getByRole('button',{name:'Volgende dia',exact:true}).click();
    await progress('4');
    const masterVideo=hostPlayer.locator('video.regular-video');
    await expect.poll(()=>masterVideo.evaluate((video:HTMLVideoElement)=>video.readyState)).toBeGreaterThanOrEqual(1);
    await masterVideo.evaluate((video:HTMLVideoElement)=>{video.currentTime=2;});
    for(const follower of [guestPlayer,tvPlayer]){
      const target=follower.locator('video.regular-video');
      await expect.poll(async()=>Math.abs(await target.evaluate((video:HTMLVideoElement)=>video.currentTime)-2),{timeout:8000}).toBeLessThan(0.6);
    }
    await masterVideo.evaluate((video:HTMLVideoElement)=>{video.currentTime=1;});
    for(const follower of [guestPlayer,tvPlayer]){
      await expect.poll(async()=>Math.abs(await follower.locator('video.regular-video').evaluate((video:HTMLVideoElement)=>video.currentTime)-1),{timeout:8000}).toBeLessThan(0.35);
      await expect(follower.getByRole('button',{name:'Geluid aan of uit'})).toBeVisible();
    }
    await hostPlayer.getByRole('button',{name:'Sessie stoppen'}).click();
    await expect(guestPlayer.getByText('Deze kijksessie is gestopt.')).toBeVisible({timeout:8000});
    await expect(tv.getByRole('heading',{name:'Koppel je televisie'})).toBeVisible({timeout:8000});
    expect((await other.request.get(watchPath)).status()).toBe(404);
    expect((await tvContext.request.get(mediaPath)).status()).toBe(404);
    // Also start a new TV stream directly from the trip page.
    await page.getByRole('button',{name:'Op tv bekijken',exact:true}).click();
    await page.getByRole('button',{name:'Tv-code maken'}).click();
    const nextCode=await page.getByLabel('Tv-code',{exact:true}).textContent();
    expect(nextCode).toMatch(/^\d{6}$/);
    await tv.getByLabel('Voer de 6-cijferige tv-code in').fill(nextCode!);
    await tv.getByRole('button',{name:'Tv verbinden',exact:true}).click();
    await expect(tv.getByText('Bevestig de stream op je telefoon.')).toBeVisible();
    await page.getByRole('button',{name:'Stream starten',exact:true}).click();
    await expect(hostPlayer).toBeVisible();
    await expect(tvPlayer).toBeVisible();
    await hostPlayer.getByRole('button',{name:'Sessie stoppen'}).click();
    // The free Google receiver receives a real private, temporary MP4 URL.
    expect((await other.request.post(cloud+'/api/v1/tv/movie',{headers:origin,data:{tripId:trip.id}})).status()).toBe(403);
    if(!await page.getByRole('button',{name:'Cast reisfilm'}).isVisible())
      await page.getByRole('button',{name:'Op tv bekijken',exact:true}).click();
    await page.getByRole('button',{name:'Cast reisfilm'}).click();
    await page.getByRole('button',{name:'Stream film starten'}).click({timeout:120000});
    await expect(page.getByText('Reisfilm wordt op de televisie afgespeeld.')).toBeVisible({timeout:60000});
    expect(streamedUrl).toContain('/api/v1/tv/movie/');
    const movieHead=await tvContext.request.head(streamedUrl);
    expect(movieHead.status()).toBe(200);
    expect(movieHead.headers()['content-type']).toBe('video/mp4');
    expect((await tvContext.request.get(streamedUrl,{headers:{Range:'bytes=-32'}})).status()).toBe(206);
    const panel=page.getByRole('region',{name:'Tv-koppeling'});
    await panel.getByRole('button',{name:'Pauzeren',exact:true}).click();
    await expect(panel.getByRole('button',{name:'Hervatten',exact:true})).toBeVisible();
    await panel.getByRole('button',{name:'Hervatten',exact:true}).click();
    await page.getByRole('button',{name:'Cast stoppen',exact:true}).click();
    await expect.poll(async()=> (await tvContext.request.get(streamedUrl)).status()).toBe(404);
  }finally{await other.close();await tvContext.close();}
});


test('keuzemenu werkt in de reiseditor met toetsenbord en op telefoon en tablet',async({page})=>{
  const account={id:'dropdown-viewer',name:'Reiziger',email:'menu@example.test',verified:true};
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    return route.fulfill({json:path==='/api/v1/account'?account:path==='/api/v1/feed'?{trips:[],progress:{}}:path.endsWith('/followers')||path.endsWith('/following')||path.endsWith('/notifications')?[]:{favorites:[],recent:[]}});
  });
  await page.setViewportSize({width:1400,height:940});
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  const dialog=page.getByRole('dialog');
  const privacy=dialog.getByRole('combobox',{name:'Wie mag meekijken?',exact:true});
  await privacy.click();
  await expect(dialog.locator('select:visible')).toHaveCount(0);
  const options=dialog.getByRole('listbox',{name:'Keuzemenu'});
  await expect(options).toBeVisible();
  await expect(options.getByRole('option',{name:/Privé/})).toHaveAttribute('aria-selected','true');
  await options.getByRole('option',{name:/Vrienden/}).click();
  await expect(privacy).toHaveAttribute('data-value','friends');
  await expect(privacy).toBeFocused();
  await privacy.press('Space');
  await expect(options).toBeVisible();
  await options.press('End');
  await options.press('Enter');
  await expect(privacy).toHaveAttribute('data-value','public');
  await privacy.press('Space');
  await options.press('Escape');
  await expect(options).toBeHidden();
  await expect(dialog).toBeVisible();
  for(const viewport of [{width:820,height:1180},{width:390,height:844}]){
    await page.setViewportSize(viewport);
    await privacy.click();
    await expect(options).toBeVisible();
    const box=await options.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x+box!.width).toBeLessThanOrEqual(viewport.width+1);
    expect(box!.y+box!.height).toBeLessThanOrEqual(viewport.height+1);
    await options.press('Escape');
  }
  await dialog.getByRole('button',{name:'Sluiten',exact:true}).click();
  await page.getByRole('button',{name:'Mijn account',exact:true}).click();
  await expect(page.getByRole('button',{name:'Mijn profiel'})).toBeVisible();
  await page.getByRole('button',{name:'Mijn profiel'}).press('Escape');
  await expect(page.getByRole('button',{name:'Mijn profiel'})).toBeHidden();
});

test('reisanimatie volgt GPS met een voertuig en afstandsteller',async({page})=>{
  const errors:string[]=[];page.on('pageerror',error=>errors.push(error.message));
  const account={id:'route-owner',name:'Reiziger',email:'route@example.test',verified:true};
  const trip:Trip={id:'route-trip',ownerId:account.id,title:'Van haven naar stad',description:'',location:'Nederland',timeZone:'Europe/Amsterdam',status:'complete',privacy:'public',published:true,revision:1,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner'}],days:[{id:'route-day',date:'2026-07-01',title:'Op pad',description:'',published:true,revision:1,routes:[{id:'route-track',mode:'car',source:'recorded',points:[[4.16,51.75],[4.18,51.73],[4.28,51.70],[4.44,51.69]]}],activities:[]}]};
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/route-trip'))return route.fulfill({json:trip});
    if(path.endsWith('/notifications')||path.endsWith('/followers')||path.endsWith('/following'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/reis/route-trip');
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  const player=page.getByRole('dialog',{name:'Verhaalspeler'});
  await player.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await expect(player.locator('.route-hud')).toContainText('Reisroute');
  await expect(player.locator('.route-hud')).toContainText('km');
  await expect(player.locator('.vehicle-marker')).toBeVisible({timeout:20000});
  await expect(player.locator('.route-map canvas')).toBeVisible();
  await expect.poll(async()=>Number((await player.locator('.route-hud span').innerText()).split(' / ')[0].replace(',','.')),{timeout:10000}).toBeGreaterThan(3);
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  trip.days[0].routes=[{id:'route-flight',mode:'plane',source:'recorded',points:[[4.76,52.3],[-21.94,64.14]]}];
  await page.reload();
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  await page.getByRole('dialog',{name:'Verhaalspeler'}).getByRole('button',{name:'Volgende dia',exact:true}).click();
  await expect(page.locator('.route-map canvas')).toBeVisible({timeout:20000});
  await expect(page.locator('.route-hud')).toContainText('km');
  expect(errors).toEqual([]);
});

test('reiskaart en actiemenu tonen alleen beschikbare reisgegevens en beheeracties',async({page})=>{
  const account={id:'design-owner',name:'Reiziger',email:'design@example.test',verified:true};
  const trip:Trip={
    id:'design-trip',ownerId:account.id,title:'Langs de Waddenkust',description:'Een wandeling langs de dijk.',location:'Texel',
    timeZone:'Europe/Amsterdam',status:'complete',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
    startDate:'2026-07-01',endDate:'2026-07-03',members:[{uid:account.id,name:account.name,role:'owner'}],
    days:[{id:'design-day',date:'2026-07-01',title:'Bij de haven',description:'',published:true,revision:1,routes:[],activities:[
      {id:'design-activity',authorId:account.id,title:'Overtocht',description:'',media:[{id:'design-photo',type:'photo',mime:'image/jpeg',caption:'Haven',status:'ready'}]}
    ]}],
  };
  trip.days.push({id:'design-day-2',date:'2026-07-02',title:'Tweede dag',description:'',published:true,revision:1,routes:[],activities:[]});
  let owner=true;
  let avatarRequests=0;
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/avatar')){avatarRequests++;return route.fulfill({status:404});}
    if(path.endsWith('/assets/design-photo'))return route.fulfill({path:resolve('tests/fixtures/texel/harbour.jpg'),contentType:'image/jpeg'});
    if(path.endsWith('/account'))return owner?route.fulfill({json:account}):route.fulfill({status:401,json:{error:'Log in'}});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/design-trip')){
      if(route.request().method()==='PUT'){
        const proposed=route.request().postDataJSON() as Trip;
        expect(proposed.days.map(day=>day.id)).toEqual(['design-day','design-day-2']);
        Object.assign(trip,proposed,{revision:trip.revision+1});
      }
      return route.fulfill({json:trip});
    }
    if(path.endsWith('/trips/mine'))return route.fulfill({json:[trip]});
    if(path.endsWith('/notifications')||path.endsWith('/followers')||path.endsWith('/following'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/');
  const card=page.getByRole('button',{name:/Langs de Waddenkust/});
  await expect(card).toBeVisible();
  await expect(card.getByText('Texel',{exact:true})).toBeVisible();
  await expect(card.getByText('Concept',{exact:true})).toBeVisible();
  await expect(card.locator('.card-cover img')).toBeVisible();
  await expect(card.locator('.member-avatar')).toHaveText('R');
  expect(avatarRequests).toBe(0);
  await card.click();
  await page.getByRole('button',{name:'Dag bewerken: Bij de haven',exact:true}).click();
  await page.getByRole('dialog').getByLabel('Dagnaam').fill('De haven bezoeken');
  await page.getByRole('dialog').getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'De haven bezoeken'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Tweede dag'})).toBeVisible();
  expect(trip.days).toHaveLength(2);
  await page.getByRole('button',{name:'Meer',exact:true}).click();
  await expect(page.getByRole('button',{name:'Bezoekerspreview'})).toBeVisible();
  await page.getByRole('button',{name:'Reis verwijderen'}).click();
  const confirm=page.getByRole('dialog',{name:'Reis verwijderen'});
  await expect(confirm).toBeVisible();
  await confirm.getByRole('button',{name:'Annuleren'}).click();
  await expect(page.getByRole('heading',{name:trip.title})).toBeVisible();
  owner=false;trip.published=true;trip.privacy='public';
  await page.setViewportSize({width:390,height:844});
  await page.goto('/reis/'+trip.id);
  await page.getByRole('button',{name:'Meer',exact:true}).click();
  await expect(page.getByRole('button',{name:'Deel reislink'})).toBeVisible();
  await expect(page.getByRole('button',{name:'Reis verwijderen'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:'Bezoekerspreview'})).toHaveCount(0);
  await expect(page.getByRole('button',{name:/Dag bewerken:/})).toHaveCount(0);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('offline reis toont uploadstatus en voortgang zodra wifi terugkomt',async({page,context})=>{
  const account={id:'upload-owner',name:'Reiziger',email:'upload@example.test',verified:true};
  let saved:Trip|undefined;
  let received=0;
  let putCount=0;
  const jpeg=await readFile(resolve('tests/fixtures/texel/harbour.jpg'));
  const cover=Buffer.concat([jpeg,Buffer.alloc(7*1024*1024)]);
  await page.addInitScript(()=>{
    const network=new EventTarget() as EventTarget&{type:string};
    network.type='wifi';
    Object.defineProperty(navigator,'connection',{value:network,configurable:true});
  });
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    const method=route.request().method();
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:saved?[saved]:[],progress:{}}});
    if(path.includes('/uploads/')){
      if(method==='GET')return received?route.fulfill({json:{received}}):route.fulfill({status:404,json:{}});
      const range=route.request().headers()['content-range'];
      const end=Number(range.match(/-(\d+)\//)?.[1]);
      await new Promise(resolve=>setTimeout(resolve,700));
      received=end+1;putCount++;
      return route.fulfill({json:{received}});
    }
    if(path.endsWith('/trips')&&method==='POST'){
      saved=route.request().postDataJSON() as Trip;
      return route.fulfill({json:saved});
    }
    if(path.includes('/trips/')&&method==='PUT'){
      saved=route.request().postDataJSON() as Trip;
      saved.revision++;
      return route.fulfill({json:saved});
    }
    if(path.includes('/trips/')&&saved)return route.fulfill({json:saved});
    if(path.endsWith('/followers')||path.endsWith('/following')||path.endsWith('/notifications'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/');
  await expect(page.getByRole('button',{name:'Mijn account'})).toBeVisible();
  await context.setOffline(true);
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Reis zonder internet');
  await chooseOption(page.getByRole('combobox',{name:'Soort reis'}),'planned');
  await page.getByLabel('Startdatum',{exact:true}).fill('2070-06-01');
  await page.getByLabel('Reiscover uploaden').setInputFiles({name:'cover.jpg',mimeType:'image/jpeg',buffer:cover});
  await expect(page.getByText('cover.jpg',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  const status=page.getByRole('complementary',{name:'Uploadstatus'});
  await expect(status.getByText('Klaar voor uploaden')).toBeVisible();
  await expect(status.getByText(/Geen internet/)).toBeVisible();
  expect(putCount).toBe(0);
  await context.setOffline(false);
  await expect(status.getByText('Uploaden gestart')).toBeVisible();
  const progress=status.getByRole('progressbar',{name:'Uploadvoortgang'});
  await expect(progress).toBeVisible();
  await expect.poll(()=>progress.evaluate(node=>Number((node as HTMLProgressElement).value))).toBeGreaterThan(0);
  await expect(page.getByText('Upload voltooid: Reis zonder internet.')).toBeVisible();
  expect(putCount).toBeGreaterThan(1);
  expect(received).toBe(cover.byteLength);
});

test('tv-ontvanger ondersteunt oude Android WebViews zonder AbortSignal-timeout',async({page})=>{
  await page.addInitScript(()=>{
    Object.defineProperty(AbortSignal,'timeout',{value:undefined,configurable:true});
    Object.defineProperty(AbortSignal,'any',{value:undefined,configurable:true});
  });
  let stateReads=0;
  await page.route('**/api/v1/tv/state',route=>{stateReads++;return route.fulfill({json:{status:'unpaired'}});});
  await page.route('**/api/v1/tv/pair',route=>route.fulfill({json:{status:'paired'}}));
  await page.goto('/tv');
  await expect(page.getByRole('heading',{name:'Koppel je televisie'})).toBeVisible();
  await expect.poll(()=>stateReads).toBeGreaterThan(0);
  await page.getByLabel('Voer de 6-cijferige tv-code in').fill('123456');
  await page.getByRole('button',{name:'Tv verbinden'}).click();
  await expect.poll(()=>stateReads).toBeGreaterThan(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Android nieuwe huidige reis selecteert GPS en vraagt direct om opname',async({page})=>{
  const messages:{type:string;trip?:string}[]=[];
  await page.exposeFunction('nativeMessage',(raw:string)=>{messages.push(JSON.parse(raw));});
  await page.addInitScript(()=>{
    Object.defineProperty(window,'ReactNativeWebView',{value:{postMessage:(raw:string)=>(window as unknown as {nativeMessage:(raw:string)=>void}).nativeMessage(raw)}});
  });
  await mockLocalAccount(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam').fill('GPS-reiziger');
  await page.getByLabel('E-mailadres').fill('gps-app@example.test');
  await page.getByLabel('Wachtwoord').fill('Travel360!Lokaal123');
  await page.getByLabel('Taal').selectOption('nl');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await expect(page.getByRole('combobox',{name:'GPS',exact:true})).toHaveAttribute('data-value','android');
  await page.getByLabel('Reisnaam').fill('Android GPS proef');
  await page.getByLabel('Vertraging gedeelde GPS-locaties (minuten)').fill('15');
  const today=await page.getByLabel('Startdatum',{exact:true}).inputValue();
  await page.getByLabel('Einddatum',{exact:false}).fill(today);
  await page.getByRole('button',{name:'Offline opslaan',exact:true}).click();
  await expect.poll(()=>messages.filter(message=>message.type==='gps-start-pending').length).toBe(1);
  expect(messages.find(message=>message.type==='gps-start-pending')?.trip).toMatch(/^[a-z0-9-]{36}$/u);
  await page.getByRole('button',{name:'Reis bewerken',exact:true}).click();
  await expect(page.getByLabel('Vertraging gedeelde GPS-locaties (minuten)')).toHaveValue('15');
});

test('Android WebView gebruikt de native Cast-bridge voor de reisfilm',async({page})=>{
  const account={id:'cast-owner',name:'Reiziger',email:'cast@example.test',verified:true};
  const trip:Trip={id:'cast-trip',ownerId:account.id,title:'Cast reis',description:'',location:'Texel',timeZone:'Europe/Amsterdam',status:'complete',privacy:'private',published:true,revision:1,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner'}],days:[]};
  const commands:string[]=[];let polls=0;
  await page.setViewportSize({width:320,height:740});
  await page.exposeFunction('castMessage',(raw:string)=>{const message=JSON.parse(raw);if(message.type==='cast')commands.push(message.action);});
  await page.addInitScript(()=>{
    Object.defineProperty(window,'travel360NativeCast',{value:true});
    Object.defineProperty(window,'ReactNativeWebView',{value:{postMessage:(raw:string)=>{
      (window as unknown as {castMessage:(raw:string)=>void}).castMessage(raw);
      const message=JSON.parse(raw);
      if(message.type==='cast')window.dispatchEvent(new CustomEvent('travel360-cast',{detail:{id:message.id,result:message.action==='position'?{paused:false,seconds:2,duration:30}:null}}));
    }}});
  });
  await page.route('**/api/v1/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/cast-trip'))return route.fulfill({json:trip});
    if(path.endsWith('/tv/movie-jobs'))return route.fulfill({json:{id:'test-job'}});
    if(path.endsWith('/tv/movie-jobs/test-job'))return route.fulfill({json:++polls<2?{state:'preparing',completed:1,total:3,phase:'rendering'}:{state:'ready',completed:3,total:3,phase:'finalizing',film:{token:'test-token',url:'/api/v1/tv/movie/test-token.mp4'}}});
    if(path.endsWith('/tv/movie/test-token'))return route.fulfill({json:{ok:true}});
    if(path.endsWith('/notifications')||path.endsWith('/followers')||path.endsWith('/following'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/');
  await page.getByRole('button',{name:/Cast reis/}).click();
  await page.getByRole('button',{name:'Op tv bekijken',exact:true}).click();
  await page.getByRole('button',{name:'Cast reisfilm'}).click();
  await expect(page.getByText(/1 van 3 media-items/)).toBeVisible();
  expect(commands).toEqual([]);
  await expect(page.getByRole('button',{name:'Stream film starten'})).toBeVisible();
  expect(commands).toEqual([]);
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button',{name:'Stream film starten'}).click();
  await expect(page.getByText('Reisfilm wordt op de televisie afgespeeld.')).toBeVisible();
  await expect.poll(()=>commands).toContain('load');
  expect(commands.slice(0,2)).toEqual(['connect','load']);
  await page.getByRole('button',{name:'Pauzeren',exact:true}).click();
  await expect.poll(()=>commands).toContain('pause');
  await page.getByRole('button',{name:'Cast stoppen',exact:true}).click();
  await expect.poll(()=>commands).toContain('stop');
  await expect(page.getByRole('button',{name:'Tv-code maken'})).toBeEnabled();
});

test('Reisgenoot met exportrecht kan MP4 via Android bewaren',async({page})=>{
  const account={id:'film-member',name:'Reisgenoot',email:'member@example.test',verified:true};
  const trip:Trip={id:'film-trip',ownerId:'film-owner',title:'Filmreis',description:'Overtocht',location:'Texel',timeZone:'Europe/Amsterdam',status:'complete',privacy:'private',published:true,revision:1,updatedAt:new Date().toISOString(),members:[{uid:'film-owner',name:'Eigenaar',role:'owner'},{uid:account.id,name:account.name,role:'companion',permissions:{export:true}}],days:[{id:'film-day',date:'2026-01-01',title:'Filmdag',description:'Dagtekst',published:true,revision:1,routes:[{id:'film-route',mode:'walk',source:'recorded',points:[[4.8,53],[4.9,53.1]]}],activities:[{id:'film-activity',title:'Plek',description:'Activiteittekst',authorId:'film-owner',media:[{id:'film-photo',type:'photo',caption:'',mime:'image/jpeg',status:'ready'}]}]}]};
  const messages:{type:string;trip:string;title:string;yaw:string}[]=[];
  await page.exposeFunction('movieMessage',(raw:string)=>messages.push(JSON.parse(raw)));
  await page.addInitScript(()=>Object.defineProperty(window,'ReactNativeWebView',{value:{postMessage:(raw:string)=>(window as unknown as {movieMessage:(raw:string)=>void}).movieMessage(raw)}}));
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/film-trip'))return route.fulfill({json:trip});
    if(path.endsWith('/export/prepare'))return route.fulfill({json:{state:'idle',completed:0,total:0}});
    if(path.endsWith('/assets/film-photo'))return route.fulfill({body:await readFile(resolve('apps/web/public/icon-192.png')),contentType:'image/png'});
    if(path.endsWith('/notifications')||path.endsWith('/followers')||path.endsWith('/following'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/reis/film-trip');
  await page.getByRole('button',{name:'Meer',exact:true}).click();
  await page.getByRole('button',{name:'Reis exporteren'}).click();
  await page.getByText('Meer instellingen').click();
  await page.getByLabel('Kijkrichting voor alle 360°-beelden (optioneel)').fill('35');
  await page.getByRole('button',{name:'MP4 downloaden'}).click();
  await expect.poll(()=>messages.find(message=>message.type==='export-mp4')).toEqual({type:'export-mp4',trip:'film-trip',title:'Filmreis',yaw:'35'});
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'JPG’s downloaden'}).click();
  const file=await download;
  const zip=new ZipReader(new Uint8ArrayReader(await readFile(await file.path())));
  try{
    const entries=await zip.getEntries();
    expect(entries[0].filename).toBe('0001-cover.jpg');
    expect(entries.some(entry=>entry.filename.endsWith('-route.jpg'))).toBe(true);
    if(!('getData' in entries[0]))throw new Error('JPG ontbreekt in de ZIP.');
    const data=await entries[0].getData(new Uint8ArrayWriter());
    expect(data?.slice(0,3)).toEqual(new Uint8Array([0xff,0xd8,0xff]));
  }
  finally{await zip.close();}
  await page.getByLabel('Zonder GPS-route').check();
  await expect(page.getByLabel('GPS-route',{exact:true})).toHaveCount(0);
  await page.getByLabel('Zonder beschrijvingen, met namen').check();
  await expect(page.getByLabel('Beschrijvingen en bijschriften')).toHaveCount(0);
  await expect(page.getByLabel('Dagnamen')).toBeChecked();
  await expect(page.getByLabel('Activiteitnamen')).toBeChecked();
  await page.getByLabel('Alleen foto’s, ook 360°').check();
  await expect(page.getByText('1 dia ·',{exact:false})).toBeVisible();
});

test('Filmmodus wordt met alle gekozen onderdelen aan de API doorgegeven',async({page})=>{
  const account={id:'mode-owner',name:'Maker',email:'maker@example.test',verified:true};
  const trip:Trip={id:'mode-trip',ownerId:account.id,title:'Modusreis',description:'Reistekst',location:'Texel',timeZone:'Europe/Amsterdam',status:'complete',privacy:'private',published:true,revision:7,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner'}],days:[{id:'mode-day',date:'2026-01-01',title:'Dag',description:'Dagtekst',published:true,revision:1,routes:[],activities:[{id:'mode-place',title:'Plek',description:'Activiteittekst',authorId:account.id,media:[{id:'mode-photo',type:'photo',caption:'Bijschrift',mime:'image/jpeg',status:'ready'}]}]}]};
  await page.addInitScript(()=>{
    const click=HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click=function(){
      if(this.href.includes('/export/movie?')){(window as Window&{movieLink?:string}).movieLink=this.href;return;}
      click.call(this);
    };
  });
  await page.route('**/api/v1/**',async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/mode-trip'))return route.fulfill({json:trip});
    if(path.endsWith('/export/prepare'))return route.fulfill({json:{state:'idle',completed:0,total:0}});
    if(path.endsWith('/assets/mode-photo'))return route.fulfill({body:await readFile(resolve('apps/web/public/icon-192.png')),contentType:'image/png'});
    if(path.endsWith('/notifications')||path.endsWith('/followers')||path.endsWith('/following'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/reis/mode-trip');
  await page.getByRole('button',{name:'Meer',exact:true}).click();
  await page.getByRole('button',{name:'Reis exporteren'}).click();
  await page.getByLabel('Zonder beschrijvingen, met namen').check();
  await page.getByRole('button',{name:'Voorbeeld bekijken'}).click();
  await expect(page.locator('.film-preview img')).toBeVisible();
  await page.getByRole('button',{name:'Voorbeeld sluiten'}).click();
  await page.getByRole('button',{name:'MP4 downloaden'}).click();
  const url=new URL(await page.evaluate(()=>(window as Window&{movieLink?:string}).movieLink!));
  expect(url.searchParams.get('mode')).toBe('no-descriptions');
  expect(url.searchParams.get('dayTitles')).toBe('1');
  expect(url.searchParams.get('activityTitles')).toBe('1');
  expect(url.searchParams.get('descriptions')).toBe('0');
  expect(url.searchParams.get('revision')).toBe('7');
});

test('offline film maakt een echt MP4-bestand zonder netwerk',async({page})=>{
  const module=(await readdir(resolve('dist/web/assets'))).find(name=>name.startsWith('export-mp4-')&&name.endsWith('.js'));
  expect(module).toBeTruthy();
  await page.goto('/');
  await page.route('**/api/**',route=>route.abort());
  const result=await page.evaluate(async path=>{
    const {exportOfflineMp4}=await import(path) as typeof import('../apps/web/src/export-mp4.ts');
    const scene={kind:'text' as const,chapter:0,chapterTitle:'Dag',card:'Korte film',cardSeconds:1};
    const blob=await exportOfflineMp4({id:'local-film',title:'Korte film'} as Trip,[scene],'offline',2,()=>{},new AbortController().signal);
    return {size:blob.size,type:blob.type,header:new TextDecoder().decode(await blob.slice(4,8).arrayBuffer())};
  },'/assets/'+module);
  expect(result.header).toBe('ftyp');
  expect(result.type).toBe('video/mp4');
  expect(result.size).toBeGreaterThan(1000);
});

test('360°-foto wordt als kijkrichting geprojecteerd voor het exportvoorbeeld',async({page})=>{
  const module=(await readdir(resolve('dist/web/assets'))).find(name=>name.startsWith('film-preview-')&&name.endsWith('.js'));
  expect(module).toBeTruthy();
  await page.route('**/api/v1/trips/panorama-test/assets/panorama-photo',async route=>route.fulfill({body:await readFile(resolve('apps/web/public/icon-512.png')),contentType:'image/png'}));
  await page.goto('/');
  const result=await page.evaluate(async path=>{
    const {filmPreview}=await import(path) as typeof import('../apps/web/src/film-preview.ts');
    const scene={kind:'media' as const,chapter:0,chapterTitle:'Dag',card:'',asset:{id:'panorama-photo',type:'photo360' as const,mime:'image/png' as const,caption:'',status:'ready' as const,view:{yaw:45}}};
    const blob=await filmPreview({id:'panorama-test'} as Trip,scene);
    return {type:blob.type,size:blob.size};
  },'/assets/'+module);
  expect(result.type).toBe('image/jpeg');
  expect(result.size).toBeGreaterThan(1000);
});

test('offline MP4 neemt een lokale video mee zonder serververzoek',async({page})=>{
  const module=(await readdir(resolve('dist/web/assets'))).find(name=>name.startsWith('export-mp4-')&&name.endsWith('.js'));
  expect(module).toBeTruthy();
  await page.route('**/video-fixture.mp4',route=>route.fulfill({path:resolve('tests/fixtures/story.mp4'),contentType:'video/mp4'}));
  await page.goto('/');
  await page.route('**/api/**',route=>route.abort());
  const result=await page.evaluate(async path=>{
    const blob=await (await fetch('/video-fixture.mp4')).blob();
    const database=await new Promise<IDBDatabase>((resolve,reject)=>{
      const request=indexedDB.open('travel360-library',1);
      request.onupgradeneeded=()=>{request.result.createObjectStore('trips',{keyPath:'key'});request.result.createObjectStore('assets');};
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
    });
    await new Promise<void>((resolve,reject)=>{const tx=database.transaction('assets','readwrite');tx.objectStore('assets').put(blob,'offline-video/clip');tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);});
    database.close();
    const {exportOfflineMp4}=await import(path) as typeof import('../apps/web/src/export-mp4.ts');
    const scene={kind:'media' as const,chapter:0,chapterTitle:'Dag',card:'',asset:{id:'clip',type:'video' as const,mime:'video/mp4' as const,caption:'',status:'ready' as const,durationSeconds:2}};
    const film=await exportOfflineMp4({id:'offline-video',title:'Korte film'} as Trip,[scene],'offline-video',2,()=>{},new AbortController().signal);
    return {size:film.size,type:film.type,header:new TextDecoder().decode(await film.slice(4,8).arrayBuffer())};
  },'/assets/'+module);
  expect(result.header).toBe('ftyp');
  expect(result.type).toBe('video/mp4');
  expect(result.size).toBeGreaterThan(2000);
});

test('Android instellingen tonen de voortgang van een offline reis',async({page})=>{
  const account={id:'offline-owner',name:'Eigenaar',email:'offline@example.test',verified:true};
  const trip:Trip={id:'offline-progress',ownerId:account.id,title:'Offline voortgang',description:'',location:'Texel',timeZone:'Europe/Amsterdam',status:'complete',privacy:'private',published:true,revision:1,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner'}],days:[{id:'day-one',date:'2026-01-01',title:'Dag',description:'',published:true,revision:1,routes:[],activities:[{id:'place-one',title:'Plek',description:'',authorId:account.id,media:[{id:'photo-one',type:'photo',caption:'',mime:'image/png',status:'ready'}]}]}]};
  let release!:()=>void;
  const held=new Promise<void>(resolve=>{release=resolve;});
  await page.addInitScript(()=>Object.defineProperty(window,'ReactNativeWebView',{value:{postMessage:()=>{}}}));
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/account/profile'))return route.fulfill({json:{uid:account.id,name:account.name,bio:'',language:'nl',visibility:'public',showStats:true}});
    if(path.endsWith('/account/privacy-requests'))return route.fulfill({json:[]});
    if(path.endsWith('/account/sessions')||path.endsWith('/invitations')||path.endsWith('/trash'))return route.fulfill({json:[]});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/mine'))return route.fulfill({json:[trip]});
    if(path.endsWith('/assets/photo-one')){await held;return route.fulfill({body:await readFile(resolve('apps/web/public/icon-192.png')),contentType:'image/png'});}
    if(path.endsWith('/notifications')||path.endsWith('/followers')||path.endsWith('/following'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  try{
    await page.goto('/instellingen');
    const progress=page.getByRole('progressbar',{name:'Downloadvoortgang Offline voortgang'});
    await expect(progress).toHaveAttribute('value','0');
    release();
    await expect(progress).toHaveAttribute('value','100');
    await expect(page.getByText('Offline beschikbaar',{exact:true})).toBeVisible();
  }finally{release();}
});

test('Android APK is voor bezoekers vindbaar in instellingen',async({page})=>{
  await page.goto('/');
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await expect(page.getByRole('link',{name:'Download Android-app (APK)'})).toHaveAttribute('href',/\/releases\/download\/v1\.4\.13\/Travel360-1\.4\.13\.apk$/u);
});


test('Android instellingen openen de ingebouwde updatecontrole',async({page})=>{
  const messages:string[]=[];
  await page.exposeFunction('nativeUpdateMessage',(raw:string)=>messages.push(JSON.parse(raw).type));
  await page.addInitScript(()=>{
    Object.defineProperty(window,'travel360NativeUpdater',{value:true});
    Object.defineProperty(window,'ReactNativeWebView',{value:{postMessage:(raw:string)=>(window as unknown as {nativeUpdateMessage:(raw:string)=>void}).nativeUpdateMessage(raw)}});
  });
  await page.route('**/api/v1/feed',route=>route.fulfill({json:{trips:[],progress:{},configured:true}}));
  await page.route('**/api/v1/account',route=>route.fulfill({status:401,json:{message:'Niet aangemeld'}}));
  await page.goto('/instellingen');
  await page.getByRole('button',{name:'Controleren op updates',exact:true}).click();
  await expect.poll(()=>messages).toContain('check-update');
});


test('eigen reis synchroniseert media en GPS, bewaart herhaalde offline edits en haalt nieuwe informatie op',async({page,context})=>{
  const account={id:'sync-owner',name:'Reiziger',email:'sync@example.test',verified:true};
  const photograph=await readFile(resolve('tests/fixtures/texel/harbour.jpg'));
  const photo={id:'sync-photo',type:'photo' as const,mime:'image/jpeg' as const,caption:'Offline foto',status:'ready' as const};
  const journey=[{id:'sync-route',mode:'walk' as const,source:'recorded' as const,points:[[4.8,53],[4.81,53.01]] as [number,number][]}];
  let trip:Trip={id:'sync-trip',ownerId:account.id,title:'Offline eigen reis',description:'Oorspronkelijk',location:'Texel',timeZone:'Europe/Amsterdam',
    status:'active',startDate:'2026-01-01',endDate:'2099-12-31',gpsMode:'android',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),members:[{uid:account.id,name:account.name,role:'owner'}],coverAsset:photo,days:[]};
  let writes=0,downloads=0,uploaded='';
  const png=await readFile(resolve('apps/web/public/icon-192.png'));
  await page.addInitScript(()=>{
    const network=new EventTarget() as EventTarget&{type:string};network.type='wifi';Object.defineProperty(navigator,'connection',{value:network,configurable:true});
  });
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;
    if(path.endsWith('/account'))return route.fulfill({json:account});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/mine'))return route.fulfill({json:[trip]});
    if(path.endsWith('/live-map'))return route.fulfill({json:{journey,routes:journey.map(item=>item.points),positions:[]}});
    if(path.endsWith('/assets/sync-photo')){if(route.request().resourceType()==='fetch')downloads++;return route.fulfill({body:photograph,contentType:'image/jpeg'});}
    if(path.includes('/uploads/')){
      if(route.request().method()==='GET')return route.fulfill({status:404,json:{}});
      uploaded=path.split('/').at(-1)!;return route.fulfill({json:{received:png.length}});
    }
    if(uploaded&&path.endsWith('/assets/'+uploaded))return route.fulfill({body:png,contentType:'image/png'});
    if(path.endsWith('/trips/sync-trip')){
      if(route.request().method()==='PUT'){const next=route.request().postDataJSON() as Trip;if(next.revision!==trip.revision)return route.fulfill({status:409,json:{error:'Conflict'}});trip={...next,revision:trip.revision+1,updatedAt:new Date().toISOString()};writes++;}
      return route.fulfill({json:trip});
    }
    if(path.endsWith('/notifications')||path.endsWith('/followers')||path.endsWith('/following'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/bibliotheek');
  await expect(page.getByText('Offline beschikbaar',{exact:true})).toBeVisible();
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await context.setOffline(true);
  await page.reload();
  await page.getByText('Offline eigen reis',{exact:true}).click();
  await expect(page.getByRole('heading',{name:'Opgeslagen reisroute'})).toBeVisible();
  await expect(page.getByAltText('Offline foto')).toHaveAttribute('src',/^blob:/);
  for(const name of ['Eerste offline bewerking','Tweede offline bewerking']){
    await page.getByRole('button',{name:'Reis bewerken'}).click();
    await page.getByLabel('Reisnaam').fill(name);
    await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
    await expect(page.getByRole('heading',{name,exact:true})).toBeVisible();
  }
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Nieuwe offline dag');
  await page.getByLabel('Dagmedia toevoegen').setInputFiles({name:'offline.png',mimeType:'image/png',buffer:png});
  await expect(page.getByText('offline.png',{exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Dag opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Nieuwe offline dag',exact:true})).toBeVisible();
  expect(writes).toBe(0);
  trip={...trip,description:'Bijgewerkt op tweede apparaat',revision:2,updatedAt:new Date().toISOString()};
  const network=async(type:string)=>page.evaluate(type=>{
    const connection=(navigator as Navigator&{connection:EventTarget&{type:string}}).connection;connection.type=type;connection.dispatchEvent(new Event('change'));
  },type);
  await network('cellular');await context.setOffline(false);
  await expect(page.getByRole('complementary',{name:'Uploadstatus'}).getByText('Wacht op wifi.')).toBeVisible();
  expect(writes).toBe(0);await network('wifi');
  await expect.poll(()=>writes,{timeout:15000}).toBe(1);
  expect(trip.title).toBe('Tweede offline bewerking');expect(trip.description).toBe('Bijgewerkt op tweede apparaat');expect(trip.days[0]?.activities[0]?.media[0]?.id).toBe(uploaded);
  await page.goto('/bibliotheek');
  await expect(page.getByText('Offline beschikbaar',{exact:true})).toBeVisible();
  expect(downloads).toBe(1);
  await context.setOffline(true);await page.reload();
  await page.getByText('Tweede offline bewerking',{exact:true}).click();
  await expect(page.getByText('Bijgewerkt op tweede apparaat',{exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Nieuwe offline dag',exact:true})).toBeVisible();
  await expect(page.getByAltText('Offline foto')).toHaveAttribute('src',/^blob:/);
});


test('GPS-uploadtimer en recorderkeuze zijn alleen voor reisleden, uitnodigen zoekt op e-mailadres',async({page})=>{
  const owner={id:'gps-owner',name:'Eigenaar',email:'gps-owner@example.test',verified:true};
  const companion={uid:'gps-member',name:'Reisgenoot',role:'companion' as const};
  const trip:Trip={id:'gps-select',ownerId:owner.id,title:'GPS met reisgenoten',description:'',location:'Texel',timeZone:'Europe/Amsterdam',status:'active',startDate:'2026-01-01',endDate:'2099-12-31',gpsMode:'android',privacy:'public',published:true,revision:1,updatedAt:new Date().toISOString(),members:[{uid:owner.id,name:owner.name,role:'owner'},companion],days:[]};
  let viewer=owner.id,selected=owner.id,invite='',gets=0,lookupEmail='';
  await page.route('**/api/v1/**',async route=>{
    const path=new URL(route.request().url()).pathname;const method=route.request().method();
    if(path.endsWith('/account'))return viewer?route.fulfill({json:{...owner,id:viewer,name:viewer===owner.id?owner.name:companion.name}}):route.fulfill({status:401,json:{error:'Log in'}});
    if(path.endsWith('/feed'))return route.fulfill({json:{trips:[trip],progress:{}}});
    if(path.endsWith('/trips/mine'))return route.fulfill({json:viewer===owner.id?[trip]:[]});
    if(path.endsWith('/trips/gps-select'))return route.fulfill({json:trip});
    if(path.endsWith('/gps-recorder')){if(method==='PUT')selected=route.request().postDataJSON().uid;else gets++;return route.fulfill({json:{uid:selected,lastUploadAt:Date.now(),nextUploadAt:Date.now()+300000}});}
    if(path.endsWith('/live-map'))return route.fulfill({json:{positions:[],routes:[[[4.04,51.75],[4.13,51.73]],[[4.34,51.69],[4.44,51.69]]],journey:[]}});
    if(path.endsWith('/invitations')){if(method==='POST'){invite=route.request().postDataJSON().targetUid;return route.fulfill({status:201,json:{code:'test-code'}});}return route.fulfill({json:[]});}
    if(path.endsWith('/invitations/lookup')){lookupEmail=route.request().postDataJSON().email;return route.fulfill({json:{people:lookupEmail.toLowerCase()==='nieuwe@example.test'?[{uid:'new-traveler',name:'Nieuwe reiziger'}]:[]}});}
    if(path.endsWith('/notifications')||path.endsWith('/followers')||path.endsWith('/following'))return route.fulfill({json:[]});
    return route.fulfill({json:{favorites:[],recent:[]}});
  });
  await page.goto('/reis/gps-select');
  await expect(page.getByText('Opgenomen GPS-trajecten: 2.',{exact:false})).toBeVisible();
  const panel=page.getByRole('region',{name:'GPS-opname van de reis'});
  await expect(panel.getByText('Volgende GPS-upload over')).toBeVisible();
  for(const trigger of [page.getByRole('button',{name:'Meer',exact:true}),page.getByRole('button',{name:'Mijn account',exact:true}),panel.getByRole('combobox',{name:'GPS-reiziger'})]){
    await trigger.click();await expect(trigger).toHaveAttribute('aria-expanded','true');
    await trigger.click();await expect(trigger).toHaveAttribute('aria-expanded','false');
    await expect.poll(()=>page.locator(':popover-open').count()).toBe(0);
  }
  await expect(panel.getByText(/0[45]:[0-5][0-9]/)).toBeVisible();
  await chooseOption(panel.getByRole('combobox',{name:'GPS-reiziger'}),companion.uid);
  await expect.poll(()=>selected).toBe(companion.uid);
  await expect(panel.getByText('Reisgenoot stuurt de GPS-route via de Android-app.')).toBeVisible();
  for(const [name,selector] of [['Samen kijken','[aria-label="Samen kijken"]'],['Op tv bekijken','.tv-options'],['Mediaoverzicht','.trip-media'],['Medereiziger toevoegen','.members-panel']]){
    const trigger=page.getByRole('button',{name,exact:true});
    const section=page.locator(selector).filter({visible:true});
    await trigger.click();await expect(trigger).toHaveAttribute('aria-expanded','true');await expect(section).toBeVisible();
    await trigger.click();await expect(trigger).toHaveAttribute('aria-expanded','false');await expect(section).toHaveCount(0);
  }
  await page.getByRole('button',{name:'Medereiziger toevoegen'}).click();
  await page.getByLabel('E-mailadres medereiziger').fill('onbekend@example.test');
  await page.locator('.invite-traveler').getByRole('button',{name:'Zoeken',exact:true}).click();
  await expect(page.getByText('Geen beschikbare medereiziger gevonden.')).toBeVisible();
  await page.locator('.invite-traveler').getByRole('button',{name:'Zoeken',exact:true}).click();
  await expect(page.getByText('Geen beschikbare medereiziger gevonden.')).toHaveCount(0);
  await page.getByLabel('E-mailadres medereiziger').fill('Nieuwe@example.test');
  await page.locator('.invite-traveler').getByRole('button',{name:'Zoeken',exact:true}).click();
  await page.locator('.invite-traveler').getByRole('button',{name:'Uitnodigen',exact:true}).click();
  expect(lookupEmail).toBe('Nieuwe@example.test');
  await expect.poll(()=>invite).toBe('new-traveler');
  viewer=companion.uid;await page.reload();
  await expect(panel.getByText('Volgende GPS-upload over')).toBeVisible();
  await expect(panel.getByRole('combobox')).toHaveCount(0);
  viewer='';await page.reload();
  await expect(page.getByRole('heading',{name:trip.title})).toBeVisible();
  await expect(panel).toHaveCount(0);
  const previous=gets;await page.waitForTimeout(500);expect(gets).toBe(previous);
});
