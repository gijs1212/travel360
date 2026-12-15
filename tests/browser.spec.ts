import {test,expect,request,type Page} from '@playwright/test';
import type {Trip} from '../packages/domain.ts';
import {resolve} from 'node:path';
import {readFile} from 'node:fs/promises';

async function mockLocalAccount(page:Page){
  await page.route('**/api/v1/account/register',route=>route.fulfill({json:{id:'local-browser-test',name:'Lokale reiziger',email:'lokaal@example.test',verified:true}}));
  await page.route('**/api/v1/account/preferences',route=>route.fulfill({json:{}}));
  await page.route(/\/api\/v1\/profiles\/local-browser-test\/(followers|following)$/,route=>route.fulfill({json:[]}));
}

test('desktop, mobiel en donkere modus houden navigatie en formulieren bereikbaar',async({page})=>{
  const errors:string[]=[];
  page.on('pageerror',error=>errors.push(error.message));
  await page.emulateMedia({colorScheme:'dark'});
  await page.setViewportSize({width:1400,height:940});
  await page.goto('/');
  await expect(page.getByRole('heading',{name:'Reisoverzicht'})).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-theme','light');
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(255, 255, 255)');
  await expect(page.getByRole('heading',{name:'Nieuwe reisdagen'})).toBeVisible();
  await page.getByRole('button',{name:'Zoeken',exact:true}).filter({visible:true}).click();
  await page.getByRole('textbox',{name:'Zoekwoord'}).fill('Rotterdam');
  await expect(page.getByText('Geen resultaten')).toBeVisible();
  await page.getByRole('button',{name:'Inloggen',exact:true}).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('textbox',{name:'E-mailadres'})).toBeVisible();
  await page.getByRole('button',{name:'Sluiten',exact:true}).click();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await page.getByLabel('Thema').selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
  await expect(page.locator('body')).toHaveCSS('background-color','rgb(22, 22, 22)');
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
  const following=page.getByRole('dialog',{name:'Volgend'});
  await expect(following.getByText('Afgeschermd profiel')).toBeVisible();
  await expect(following.getByRole('button',{name:'Afgeschermd profiel'})).toHaveCount(0);
  await following.getByRole('button',{name:'Lijst sluiten'}).click();
  await page.getByRole('button',{name:'1 Volgers',exact:true}).click();
  await page.getByRole('dialog',{name:'Volgers'}).getByRole('button',{name:'Travel360 Testteam'}).click();
  await expect(page).toHaveURL(/\/profiel\/team-demo$/);
  await expect(page.getByRole('heading',{name:'Travel360 Testteam'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Travel360 Testteam'})).toBeVisible();
  await page.goto('/profiel/viewer-home');
  await page.getByRole('button',{name:'QR-code maken'}).click();
  await expect(page.getByRole('img',{name:'QR-code van je profiel'})).toBeVisible();
  await expect(page.getByRole('link',{name:/profiel\/viewer-home/})).toHaveAttribute('href',/\/profiel\/viewer-home$/);
});

test('beheerder kan een verzoek in het beheerscherm afhandelen',async({page})=>{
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
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await expect(page.getByRole('heading',{name:'Beheer',exact:true})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Exportverzoek'})).toBeVisible();
  await page.getByLabel('Afhandeling').fill('Export is uitgelegd.');
  await page.getByRole('button',{name:'Afhandelen',exact:true}).click();
  await expect(page.getByText('Geen verzoeken om te beoordelen.')).toBeVisible();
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
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await expect(page.getByRole('button',{name:'Mijn account'})).toBeVisible();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Lokaal concept maken',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Reis langs de Wadden');
  await page.getByLabel('Bestemming').fill('Texel');
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Over de dijk');
  await page.getByLabel('Dagtekst').fill('Na de overtocht volgden we het pad achter de dijk.');
  await page.getByLabel('GPX-route toevoegen').setInputFiles(resolve('tests/fixtures/coast.gpx'));
  await expect(page.getByText('3 punten · Handmatig')).toBeVisible();
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Wandelen');
  await page.getByLabel('Media toevoegen').setInputFiles(resolve('apps/web/public/icon-192.png'));
  await page.getByLabel('Bijschrift').fill('De eerste halte');
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Reis langs de Wadden'})).toBeVisible();
  await expect(page.getByRole('heading',{name:'Over de dijk'})).toBeVisible();
  await page.locator('summary').getByText('Meer',{exact:true}).click();
  const download=page.waitForEvent('download');
  await page.getByRole('button',{name:'Downloaden',exact:true}).click();
  const saved=await download;
  expect(saved.suggestedFilename()).toBe('Reis langs de Wadden.travel360');
  const filename=await saved.path();
  expect(filename).toBeTruthy();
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
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  await expect(page.getByRole('dialog',{name:'Verhaalspeler'})).toBeVisible();
  await expect(page.getByRole('dialog').getByRole('heading',{name:'Reis langs de Wadden'})).toBeVisible();
  await page.getByRole('button',{name:'Timer',exact:true}).click();
  await page.getByLabel('Automatisch afspelen').uncheck();
  await page.keyboard.press('Escape');
  await page.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await expect(page.getByRole('dialog').getByRole('heading',{name:'Dag 1'})).toBeVisible();
  await page.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await expect(page.getByRole('dialog').getByText('Route zonder kaarttegels')).toBeVisible();
  await expect(page.getByRole('dialog').locator('.route-fallback polyline')).toHaveCount(1);
  await expect(page.getByRole('dialog').locator('.route-fallback svg[role="img"] circle')).toHaveCount(1);
  await page.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await expect(page.getByText('Na de overtocht volgden we het pad achter de dijk.').last()).toBeVisible();
  await page.getByRole('button',{name:'Volgende dia',exact:true}).click();
  await expect(page.getByRole('dialog').getByRole('img',{name:'De eerste halte'})).toBeVisible();
  expect(requests).toEqual([]);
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

test('geselecteerde media zijn samen te kopiëren en te verplaatsen',async({page})=>{
  await mockLocalAccount(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam').fill('Lokale reiziger');
  await page.getByLabel('E-mailadres').fill('bulk@example.test');
  await page.getByLabel('Wachtwoord').fill('Travel360!Lokaal123');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Lokaal concept maken',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Bulkproef');
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Dag een');
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Eerste activiteit');
  await page.getByLabel('Media toevoegen').setInputFiles(resolve('apps/web/public/icon-192.png'));
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').nth(1).fill('Tweede activiteit');
  await page.getByRole('button',{name:'Mediaoverzicht',exact:true}).click();
  const media=page.getByRole('region',{name:'Mediaoverzicht'});
  await media.getByLabel('Reisdag').selectOption({label:'Dag een'});
  await media.getByLabel('Mediatype').selectOption('video');
  await expect(media.getByText('Geen media voor deze selectie.')).toBeVisible();
  await media.getByLabel('Mediatype').selectOption('photo');
  await media.getByRole('checkbox').check();
  await page.getByLabel('Doelactiviteit').selectOption({label:'Dag een · Tweede activiteit'});
  await page.getByRole('button',{name:'Selectie kopiëren'}).click();
  await page.getByRole('button',{name:'Reisgegevens',exact:true}).click();
  await expect(page.locator('.edit-activity').nth(1).locator('.media-edit')).toHaveCount(1);
  await page.locator('.edit-activity').first().getByLabel('Media selecteren').check();
  await page.getByLabel('Doelactiviteit').selectOption({label:'Dag een · Tweede activiteit'});
  await page.getByRole('button',{name:'Selectie verplaatsen'}).click();
  await expect(page.locator('.edit-activity').first().locator('.media-edit')).toHaveCount(0);
  await expect(page.locator('.edit-activity').nth(1).locator('.media-edit')).toHaveCount(2);
});

test('speler toont foto, video, 360°-foto en 360°-video afzonderlijk',async({page})=>{
  await mockLocalAccount(page);
  await page.goto('/');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Account maken',exact:true}).click();
  await page.getByLabel('Naam').fill('Lokale reiziger');
  await page.getByLabel('E-mailadres').fill('lokaal-'+Date.now()+'@example.test');
  await page.getByLabel('Wachtwoord').fill('Travel360!Lokaal123');
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Lokaal concept maken',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Reis met vier mediatypen');
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Bij het water');
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Overtocht');
  const input=page.getByLabel('Media toevoegen');
  await input.setInputFiles(resolve('apps/web/public/icon-192.png'));
  await expect(page.getByLabel('Projectie')).toHaveCount(1);
  await input.setInputFiles(resolve('tests/fixtures/story.mp4'));
  await expect(page.getByLabel('Projectie')).toHaveCount(2);
  await input.setInputFiles(resolve('apps/web/public/icon-512.png'));
  await expect(page.getByLabel('Projectie')).toHaveCount(3);
  await page.getByLabel('Projectie').nth(2).selectOption('photo360');
  await input.setInputFiles(resolve('tests/fixtures/story.mp4'));
  await expect(page.getByLabel('Projectie')).toHaveCount(4);
  await page.getByLabel('Projectie').nth(3).selectOption('video360');
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await page.getByRole('button',{name:'Verhaal afspelen'}).click();
  const player=page.getByRole('dialog',{name:'Verhaalspeler'});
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
  await next.click();
  await expect(player.locator('video.regular-video')).toBeVisible();
  await expect.poll(()=>player.locator('video').evaluate(video=>(video as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  const failedVideo=await player.locator('video.regular-video').elementHandle();
  await failedVideo!.dispatchEvent('error');
  await player.getByRole('button',{name:'Opnieuw proberen'}).click();
  await expect.poll(()=>failedVideo!.evaluate(video=>video.isConnected)).toBe(false);
  await expect.poll(()=>player.locator('video').evaluate(video=>(video as HTMLVideoElement).readyState)).toBeGreaterThanOrEqual(2);
  await next.click();
  await expect(player.getByRole('group',{name:/360 graden/}).locator('canvas')).toBeVisible();
  await next.click();
  await expect(player.locator('video.sphere-video')).toHaveCount(1);
  await expect(player.getByRole('group',{name:/360 graden/}).locator('canvas')).toBeVisible();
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
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await expect(page.getByRole('button',{name:'Mijn account',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Instellingen',exact:true}).filter({visible:true}).click();
  await page.getByLabel('Toegestane verbinding').selectOption('all');
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Gedeelde reis maken',exact:true}).click();
  const title='Webtest '+unique;
  await page.getByLabel('Reisnaam').fill(title);
  await page.getByLabel('Wie mag meekijken?').selectOption('public');
  await page.getByLabel('Reis publiceren',{exact:true}).check();
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Aankomst');
  await page.getByLabel('Dag publiceren',{exact:true}).check();
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Aan de kade');
  await page.getByLabel('Media toevoegen').setInputFiles(resolve('apps/web/public/icon-192.png'));
  await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Klaargezette uploads'})).toBeVisible();
  await expect.poll(()=>page.evaluate(async(title)=>{
    const data=await fetch('/api/v1/feed').then(response=>response.json());
    return data.trips.some((trip:{title:string;days:unknown[]})=>trip.title===title&&trip.days.length===1);
  },title)).toBe(true);
  const id=await page.evaluate(async(title)=>{
    const data=await fetch('/api/v1/feed').then(response=>response.json());
    return data.trips.find((trip:{title:string})=>trip.title===title).id as string;
  },title);
  await expect.poll(()=>page.evaluate(async(id)=>{
    const trip=await fetch('/api/v1/trips/'+id).then(response=>response.json());
    return trip.days[0].activities[0].media[0].status;
  },id)).toBe('ready');
  await page.goto(cloud+'/reis/'+id);
  await expect(page).toHaveURL(/\/reis\/[a-z0-9-]+_[a-z0-9-]+$/);
  await expect(page.getByRole('button',{name:'Mijn account',exact:true})).toBeVisible();
  const beforePreview=await page.evaluate(()=>fetch('/api/v1/feed').then(response=>response.json()).then(data=>data.progress));
  await page.locator('summary').getByText('Meer',{exact:true}).click();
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
  await expect(speed).toHaveValue('12');
  await speed.selectOption('6');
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
  await page.getByRole('button',{name:'Registreren',exact:true}).click();
  await expect(page.getByRole('button',{name:'Mijn account',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'Nieuwe reis',exact:true}).click();
  await page.getByRole('button',{name:'Gedeelde reis maken',exact:true}).click();
  const title='Concept '+Date.now();
  await page.getByLabel('Reisnaam').fill(title);
  await page.getByLabel('Wie mag meekijken?').selectOption('public');
  await page.getByLabel('Reis publiceren',{exact:true}).check();
  await page.getByRole('button',{name:'Dag toevoegen',exact:true}).click();
  await page.getByLabel('Dagnaam').fill('Aan het meer');
  await page.getByRole('button',{name:'Activiteit toevoegen',exact:true}).click();
  await page.getByLabel('Naam activiteit').fill('Lunch');
  await page.getByLabel('Media toevoegen').setInputFiles(resolve('apps/web/public/icon-192.png'));
  await page.getByRole('button',{name:'Als concept opslaan',exact:true}).click();
  await expect(page.getByRole('heading',{name:'Klaargezette uploads'})).toBeVisible();
  await expect(page.getByText('Wacht op wifi.',{exact:false})).toBeVisible();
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
  await page.getByRole('button',{name:'Als concept opslaan',exact:true}).click();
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
  expect(trip.days[0].activities[0].media).toHaveLength(1);
  const guest=await browser.newPage();
  try{
    const response=await guest.request.get(cloud+'/api/v1/trips/'+trip.id);
    expect(response.status()).toBe(404);
  }finally{await guest.close();}
});

test('een offline concept kan bij overlappende wijzigingen worden vergeleken en gesynchroniseerd',async({page,context})=>{
  const cloud=process.env.PW_CLOUD_URL;
  test.skip(!cloud||!/^http:\/\/localhost:[0-9]+$/u.test(cloud),'Vereist de geïsoleerde webserver.');
  await page.addInitScript(()=>localStorage.setItem('travel360:preferences',JSON.stringify({uploadPolicy:'all'})));
  const registered=await context.request.post(cloud+'/api/v1/account/register',{
    headers:{Origin:cloud!},data:{name:'Offlinereiziger',email:'conflict-'+crypto.randomUUID()+'@example.test',password:'Test-'+crypto.randomUUID()},
  });
  expect(registered.ok()).toBe(true);
  const user=await registered.json() as {id:string;name:string};
  const session=(await context.cookies(cloud+'/api/v1/account')).find(cookie=>cookie.name==='travel360_session')!;
  const other=await request.newContext({baseURL:cloud,extraHTTPHeaders:{Origin:cloud!,Cookie:session.name+'='+session.value}});
  try{
    const trip:Trip={
      id:crypto.randomUUID(),title:'Offline proef',ownerId:user.id,description:'Eerste tekst',location:'',
      timeZone:'Europe/Amsterdam',status:'planned',privacy:'private',published:false,revision:1,updatedAt:new Date().toISOString(),
      members:[{uid:user.id,name:user.name,role:'owner'}],days:[],
    };
    const created=await other.post('/api/v1/trips',{data:trip});
    expect(created.ok()).toBe(true);
    const initial=await created.json() as Trip;
    await page.goto(cloud+'/reis/'+initial.id);
    await page.getByRole('button',{name:'Reis bewerken'}).click();
    await context.setOffline(true);
    await page.getByLabel('Reisnaam').fill('Mijn offline titel');
    await page.getByRole('button',{name:'Reis opslaan',exact:true}).click();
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
  }finally{await other.dispose();}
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
  await page.goto('/reis/'+trip.id);
  await page.getByRole('button',{name:'Reis bewerken'}).click();
  await page.getByRole('button',{name:'Offline concept bewaren'}).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  const queue=page.getByRole('heading',{name:'Klaargezette uploads'});
  await expect(queue).toBeVisible();
  await expect(page.getByText('Gepauzeerd',{exact:false})).toBeVisible();
  await page.evaluate(async()=>{await navigator.serviceWorker.ready;});
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null);
  await page.unroute('**/api/v1/**');
  await context.setOffline(true);
  await page.reload();
  await expect(queue).toBeVisible();
  await page.getByRole('button',{name:'Bewerken',exact:true}).click();
  await page.getByLabel('Reisnaam').fill('Gewijzigd zonder internet');
  await page.getByRole('button',{name:'Offline concept bewaren'}).click();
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
  await media.getByLabel('Mediatype').selectOption('photo');
  await expect(media.getByRole('listitem')).toHaveCount(3);
  const openPhoto=media.getByRole('button',{name:/Bekijk De haven van Oudeschild/});
  await openPhoto.click();
  const player=page.getByRole('dialog',{name:'Verhaalspeler'});
  const photo=player.locator('.photo-zoom img');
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
  await gps.getByLabel('Vervoer na splitsing').selectOption('bike');
  await gps.getByRole('button',{name:'GPS-preview openen'}).click();
  await expect(gps.getByText(/Privacyzones schermen/)).toBeVisible();
  await expect(gps.getByText(/Open de preview opnieuw/)).toBeHidden();
  const after=await page.request.get(cloud+'/api/v1/trips/'+trip.id);
  expect((await after.json()).revision).toBe(trip.revision);
});

