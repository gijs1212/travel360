import {useEffect,useState} from 'react';
export function QRCode({value,label='QR-code van de reisuitnodiging'}:{value:string;label?:string}){
  const [url,setURL]=useState('');
  useEffect(()=>{
    let active=true;
    void import('qrcode').then(module=>module.toDataURL(value,{width:180,margin:2,errorCorrectionLevel:'M'}))
      .then(url=>{if(active)setURL(url);}).catch(()=>{});
    return ()=>{active=false;};
  },[value]);
  return url?<img width={180} height={180} src={url} alt={label}/>:null;
}
