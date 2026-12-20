import {useState} from 'react';

const unavailable=new Set<string>();
export function Avatar({uid,name,avatarId,className='profile-photo'}:{uid:string;name:string;avatarId?:string;className?:string}){
  const [failed,setFailed]=useState<string>();
  const url=avatarId?'/api/v1/profiles/'+encodeURIComponent(uid)+'/avatar?v='+encodeURIComponent(avatarId):undefined;
  const initials=name.trim().split(/\s+/u).slice(0,2).map(word=>word[0]??'').join('').toUpperCase();
  return <span className={className+' avatar-fallback'} title={name}>
    {initials}
    {url&&failed!==url&&!unavailable.has(url)&&<img loading="lazy" src={url} alt="" onError={()=>{
      if(navigator.onLine)unavailable.add(url);
      setFailed(url);
    }}/>}
  </span>;
}
