import {useEffect,useLayoutEffect,useId,useRef,useState,type SelectHTMLAttributes,type KeyboardEvent} from 'react';
import {Camera,MapPin,Check,ChevronDown,Globe,Lock,Users,MapPinOff,Smartphone,Sun,Moon,Monitor,Wifi,Signal} from 'lucide-react';

type Choice={index:number;value:string;label:string;disabled:boolean};
const privacyOptions={
  private:{icon:Lock,description:'Alleen jij en je reisgenoten.'},
  friends:{icon:Users,description:'Personen met wie je elkaar volgt.'},
  public:{icon:Globe,description:'Iedereen kan de reis bekijken.'},
};

const extraOptions={
  gps:{none:{icon:MapPinOff,description:'Geen GPS-route.'},photos:{icon:Camera,description:'Fotoplekken op de kaart.'},android:{icon:Smartphone,description:'Je route opnemen met de Android-app.'},manual:{icon:MapPin,description:'Zelf bezochte locaties kiezen.'}},
  theme:{light:{icon:Sun},dark:{icon:Moon},system:{icon:Monitor}},
  upload:{wifi:{icon:Wifi},all:{icon:Signal}},
};
export function Select({children,className, ...props}:SelectHTMLAttributes<HTMLSelectElement>&{privacy?:boolean;variant?:keyof typeof extraOptions}){
  const {privacy,variant,...selectProps}=props;
  const select=useRef<HTMLSelectElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const custom=typeof HTMLElement!=='undefined'&&typeof HTMLElement.prototype.showPopover==='function'&&!selectProps.multiple;
  const [label,setLabel]=useState(selectProps['aria-label']??'Keuze');
  const [display,setDisplay]=useState('');
  const [value,setValue]=useState('');
  function readField(){
    const field=select.current;
    if(!field)return;
    const caption=field.selectedOptions[0]?.label??'';
    setDisplay(caption);setValue(field.value);
    const text=field.labels?.[0]?.childNodes;
    const name=selectProps['aria-label']??(text?Array.from(text).filter(node=>node!==field.parentElement).map(node=>node.textContent??'').join(' ').trim():undefined);
    if(name)setLabel(name);
  }
  useLayoutEffect(readField,[children,selectProps.value,selectProps.defaultValue,selectProps['aria-label']]);
  const popup=useRef<HTMLSpanElement>(null);
  const id=useId();
  const [choices,setChoices]=useState<Choice[]>([]);
  const [selected,setSelected]=useState(-1);
  const [cursor,setCursor]=useState(-1);
  const [open,setOpen]=useState(false);
  const typeahead=useRef({value:'',at:0});
  useEffect(()=>{
    if(!open)return;
    const dismiss=()=>{if(popup.current?.matches(':popover-open'))popup.current.hidePopover();setOpen(false);};
    window.addEventListener('resize',dismiss);
    return ()=>{window.removeEventListener('resize',dismiss);};
  },[open]);

  function close(restore=true){
    if(popup.current?.matches(':popover-open'))popup.current.hidePopover();
    setOpen(false);
    if(restore)(trigger.current??select.current)?.focus({preventScroll:true});
  }
  function show(){
    const field=select.current,menu=popup.current;
    if(!field||!menu||!menu.showPopover||field.matches(':disabled')||field.multiple)return false;
    if(menu.matches(':popover-open')){close();return true;}
    const options=Array.from(field.options, (option,index)=>({index,value:option.value,label:option.label,disabled:option.disabled||!!option.closest('optgroup:disabled')}));
    if(!options.length)return false;
    setChoices(options);setSelected(field.selectedIndex);setCursor(field.selectedIndex>=0?field.selectedIndex:options.findIndex(option=>!option.disabled));
    const rect=(trigger.current??field).getBoundingClientRect();
    const viewport=window.visualViewport;
    const width=viewport?.width??window.innerWidth,height=viewport?.height??window.innerHeight;
    const sheet=width<600&&options.length>5;
    const availableBelow=height-rect.bottom-12,availableAbove=rect.top-12;
    const above=!sheet&&availableBelow<Math.min(options.length*46+12,280)&&availableAbove>availableBelow;
    const menuWidth=Math.min(width-24,Math.max(rect.width,privacy||variant==='gps'?300:180));
    Object.assign(menu.style,sheet?{left:'12px',right:'12px',width:'auto',top:'auto',bottom:'12px',maxHeight:Math.max(120,height*.65)+'px'}:{
      left:Math.max(12,Math.min(rect.left,width-menuWidth-12))+'px',right:'auto',width:menuWidth+'px',
      top:above?'auto':Math.max(8,rect.bottom+5)+'px',bottom:above?Math.max(8,height-rect.top+5)+'px':'auto',
      maxHeight:Math.max(80,Math.min(360,above?availableAbove:availableBelow))+'px',
    });
    menu.showPopover();setOpen(true);
    requestAnimationFrame(()=>{menu.focus({preventScroll:true});menu.querySelector('[aria-selected=true]')?.scrollIntoView({block:'nearest'});});
    return true;
  }
  function choose(choice?:Choice){
    const field=select.current;
    if(!field||!choice||choice.disabled)return;
    const changed=field.selectedIndex!==choice.index;
    field.selectedIndex=choice.index;
    close();
    if(changed)field.dispatchEvent(new Event('change',{bubbles:true}));
    readField();
  }
  function move(index:number){
    setCursor(index);requestAnimationFrame(()=>document.getElementById(id+'-'+index)?.scrollIntoView({block:'nearest'}));
  }
  function key(event:KeyboardEvent<HTMLSpanElement>){
    const key=event.key;
    if(key!=='Tab')event.stopPropagation();
    if(key==='Escape'||key==='Tab'){
      if(key==='Escape'){event.preventDefault();event.stopPropagation();}
      close();return;
    }
    const available=choices.filter(choice=>!choice.disabled);
    if(!available.length)return;
    if(key==='Enter'||key===' '){event.preventDefault();choose(choices[cursor]);return;}
    if(['ArrowDown','ArrowUp','Home','End'].includes(key)){
      event.preventDefault();
      const position=available.findIndex(choice=>choice.index===cursor);
      const next=key==='Home'?0:key==='End'?available.length-1:Math.max(0,Math.min(available.length-1,position+(key==='ArrowDown'?1:-1)));
      move(available[next].index);
    }else if(key.length===1&&!event.ctrlKey&&!event.metaKey){
      const now=Date.now(),value=(now-typeahead.current.at<600?typeahead.current.value:'')+key.toLocaleLowerCase('nl');
      typeahead.current={value,at:now};
      const found=available.find(choice=>choice.label.toLocaleLowerCase('nl').startsWith(value));
      if(found){event.preventDefault();move(found.index);}
    }
  }
  return <span className="select-shell" data-open={open}>
    <select {...selectProps} className={className} ref={select} hidden={custom} aria-hidden={custom||undefined} tabIndex={custom?-1:selectProps.tabIndex}
      onChange={event=>{readField();selectProps.onChange?.(event);}}>{children}</select>
    {custom?<button type="button" ref={trigger} className="select-trigger" role="combobox" aria-label={label} aria-describedby={selectProps['aria-describedby']} aria-expanded={open} aria-haspopup="listbox" aria-controls={open?id:undefined} popoverTarget={id} disabled={selectProps.disabled} data-value={value}
      onClick={event=>{event.preventDefault();event.stopPropagation();show();}}
      onKeyDown={event=>{if(['Enter',' ','ArrowDown','ArrowUp'].includes(event.key)&&show()){event.preventDefault();event.stopPropagation();}}}>
      <span>{display}</span><ChevronDown className="select-chevron" size={17} aria-hidden="true"/>
    </button>:<ChevronDown className="select-chevron" size={17} aria-hidden="true"/>}
    <span ref={popup} popover="auto" className="select-options" id={id} role="listbox" aria-label="Keuzemenu" tabIndex={-1}
      aria-activedescendant={cursor>=0?id+'-'+cursor:undefined} onKeyDown={key}
      onToggle={event=>{if((event.nativeEvent as ToggleEvent).newState==='closed')setOpen(false);}}>
      {choices.map(choice=>{
        const info: {icon:typeof Lock;description?:string}|undefined=privacy?privacyOptions[choice.value as keyof typeof privacyOptions]:variant?(extraOptions[variant] as Record<string,{icon:typeof Lock;description?:string}>)[choice.value]:undefined;
        const Icon=info?.icon;
        return <span key={choice.index} id={id+'-'+choice.index} className="select-option" role="option" data-value={choice.value} aria-selected={selected===choice.index} aria-disabled={choice.disabled||undefined} data-active={cursor===choice.index}
          onPointerMove={()=>{if(!choice.disabled)setCursor(choice.index);}} onClick={event=>{event.preventDefault();event.stopPropagation();choose(choice);}}>
          {Icon&&<Icon size={18}/>}<span className="option-copy"><strong>{choice.label}</strong>{info?.description&&<small>{info.description}</small>}</span>
          {selected===choice.index&&<Check size={17} aria-hidden="true"/>}
        </span>;
      })}
    </span>
  </span>;
}
