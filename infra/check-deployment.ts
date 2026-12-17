export {};

const input=process.argv[2];
if(!input)throw new Error('Gebruik npm run check:deployment -- https://jouw-travel360-domein');
const site=new URL(input);
if(!['http:','https:'].includes(site.protocol)||site.username||site.password)
  throw new Error('Gebruik een HTTP- of HTTPS-adres zonder inloggegevens.');

async function check(path:string,verify:(response:Response,text:string)=>string|undefined){
  try{
    const response=await fetch(new URL(path,site),{signal:AbortSignal.timeout(10000),redirect:'manual',cache:'no-store'});
    const error=verify(response,await response.text());
    if(error){console.error(path+' '+error);return false;}
    console.log(path+' OK');
    return true;
  }catch{
    console.error(path+' niet bereikbaar. Controleer DNS, HTTPS en de server.');
    return false;
  }
}

const results=await Promise.all([
  check('/',(response,text)=>response.ok&&/<title>Travel360<\/title>/iu.test(text)?undefined:
    `HTTP ${response.status}. Dit adres levert de Travel360-webbuild nog niet.`),
  check('/bibliotheek',(response,text)=>response.ok&&/<title>Travel360<\/title>/iu.test(text)?undefined:
    `HTTP ${response.status}. De rechtstreekse webroute werkt nog niet.`),
  check('/api/v1/health/ready',(response,text)=>{
    if(!response.headers.get('content-type')?.includes('application/json'))
      return `HTTP ${response.status}. Dit pad bereikt de Travel360-API niet.`;
    const data=JSON.parse(text);
    if(response.ok&&data.ok===true&&data.state==='ready')return;
    if(data.state==='unconfigured')return 'De API draait. Appwrite is nog niet ingesteld.';
    if(data.state==='invalid')return 'De API draait. Controleer de Appwrite-rechten en reistentabel.';
    if(data.state==='unreachable')return 'De API draait. Appwrite is onbereikbaar vanuit de API-server.';
    return `HTTP ${response.status}. De Travel360-API meldt zich niet gereed.`;
  }),
]);
if(results.some(result=>!result))process.exitCode=1;
