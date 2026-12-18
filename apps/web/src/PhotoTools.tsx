import {useState} from 'react';
import {BlobReader,BlobWriter,ZipWriter} from '@zip.js/zip.js';
import {distance,type Coordinate} from '../../../packages/route.ts';
import {readPhotoLocation} from './photo-metadata.ts';
import {PhotoPlaces} from './PhotoPlaces.tsx';

type Group={name:string;point?:Coordinate;files:File[]};

export function PhotoTools({save,styleURL}:{save:(blob:Blob,name:string)=>void;styleURL?:string}){
  const [groups,setGroups]=useState<Group[]>([]);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [baseMap,setBaseMap]=useState(false);

  async function load(files:File[]){
    setError('');setBusy(true);
    try{
      if(files.length>3000||files.reduce((size,file)=>size+file.size,0)>512*1024*1024){
        setError('Kies maximaal 3.000 foto’s en 512 MB per keer.');return;
      }
      const selected:Group[]=[];
      for(let index=0;index<files.length;index+=8){
        const batch=await Promise.all(files.slice(index,index+8).map(async file=>({file,point:await readPhotoLocation(file)})));
        for(const {file,point} of batch){
          const group=point?selected.find(item=>item.point&&distance(item.point,point)<=500):selected.find(item=>!item.point);
          if(group)group.files.push(file);
          else selected.push({name:point?'plek-'+(selected.filter(item=>item.point).length+1):'zonder-gps',point,files:[file]});
        }
      }
      setGroups(selected);
    }finally{setBusy(false);}
  }

  async function download(){
    setError('');setBusy(true);
    const zip=new ZipWriter(new BlobWriter('application/zip'),{zip64:true});
    try{
      for(const group of groups)for(const [index,file] of group.files.entries()){
        const name=file.name.replace(/[<>:"/\\|?*\p{Cc}]/gu,'_').replace(/[ .]+$/u,'').slice(-160)||'foto';
        await zip.add(`${group.name}/${String(index+1).padStart(4,'0')}-${name}`,new BlobReader(file),{level:0});
      }
      save(await zip.close(),'travel360-fotos.zip');
    }catch{await zip.close().catch(()=>{});setError('Het maken van de ZIP is mislukt. Probeer het met minder foto’s per keer.');}
    finally{setBusy(false);}
  }

  const places=groups.flatMap(group=>group.point?[{id:group.name,title:group.name,point:group.point}]:[]);
  return <section className="surface photo-tools" aria-labelledby="photo-tools-heading">
    <h2 id="photo-tools-heading">Fotoplekken bekijken</h2>
    <p>Lees GPS op dit apparaat en download de originele foto’s in mappen per plek. De kaart toont alleen plekken. Je krijgt geen routeanimatie.</p>
    <label className="button outline upload-label">Foto’s kiezen<input type="file" multiple disabled={busy} accept="image/*,.heic,.heif,.avif,.tiff,.tif" onChange={event=>{const files=Array.from(event.currentTarget.files??[]);event.currentTarget.value='';if(files.length)void load(files);}}/></label>
    {busy&&<p role="status">Foto’s verwerken…</p>}
    {error&&<p role="alert">{error}</p>}
    {!!groups.length&&<>
      <button className="button outline" disabled={busy} onClick={()=>void download()}>ZIP downloaden</button>
      <ul>{groups.map(group=><li key={group.name}>{group.name} · {group.files.length} foto’s</li>)}</ul>
      {!!places.length&&<>
        {styleURL&&<label className="switch"><input type="checkbox" checked={baseMap} onChange={event=>setBaseMap(event.target.checked)}/> Online kaarttegels laden</label>}
        <PhotoPlaces places={places} styleURL={baseMap?styleURL:undefined}/>
      </>}
    </>}
  </section>;
}
