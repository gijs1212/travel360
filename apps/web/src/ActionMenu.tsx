import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {ChevronDown} from 'lucide-react';

export function ActionMenu({label,trigger,children,className='button outline'}:{label:string;trigger:ReactNode;children:ReactNode;className?:string}){
  const button=useRef<HTMLButtonElement>(null);
  const menu=useRef<HTMLDivElement>(null);
  const [open,setOpen]=useState(false);
  const id=useId();
  function hide(restore=false){
    if(menu.current?.hidePopover&&menu.current.matches(':popover-open'))menu.current.hidePopover();
    setOpen(false);
    if(restore)button.current?.focus({preventScroll:true});
  }
  useEffect(()=>{
    if(!open)return;
    const dismiss=(event:PointerEvent)=>{if(!menu.current?.contains(event.target as Node)&&!button.current?.contains(event.target as Node))hide();};
    const resize=()=>hide();
    window.addEventListener('pointerdown',dismiss);
    window.addEventListener('resize',resize);
    return ()=>{window.removeEventListener('pointerdown',dismiss);window.removeEventListener('resize',resize);};
  },[open]);
  function toggle(){
    const anchor=button.current, panel=menu.current;
    if(!anchor||!panel)return;
    if(typeof panel.showPopover==='function'?panel.matches(':popover-open'):open){hide();return;}
    const rect=anchor.getBoundingClientRect();
    const width=Math.min(320,window.innerWidth-24);
    const below=window.innerHeight-rect.bottom-12,above=rect.top-12;
    const up=below<250&&above>below;
    Object.assign(panel.style,{width:width+'px',left:Math.max(12,Math.min(rect.right-width,window.innerWidth-width-12))+'px',
      top:up?'auto':rect.bottom+7+'px',bottom:up?window.innerHeight-rect.top+7+'px':'auto',maxHeight:Math.max(100,up?above:below)+'px'});
    panel.showPopover?.();setOpen(true);
    requestAnimationFrame(()=>panel.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({preventScroll:true}));
  }
  return <div className="action-menu" data-open={open}>
    <button ref={button} className={className} aria-label={label} aria-expanded={open} aria-controls={id} popoverTarget={id} onClick={event=>{event.preventDefault();toggle();}}>{trigger}{className!=='avatar'&&<ChevronDown size={15} className="action-chevron"/>}</button>
    <div ref={menu} id={id} className="action-panel" popover="auto" aria-label={label} onToggle={event=>setOpen((event.nativeEvent as ToggleEvent).newState==='open')}
      onClick={event=>{if((event.target as HTMLElement).closest('button')){hide(true);}}}
      onKeyDown={event=>{
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();hide(true);return;}
        if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
        event.preventDefault();
        const actions=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')??[]);
        const index=actions.indexOf(document.activeElement as HTMLButtonElement);
        const next=event.key==='Home'?0:event.key==='End'?actions.length-1:Math.max(0,Math.min(actions.length-1,index+(event.key==='ArrowDown'?1:-1)));
        actions[next]?.focus();
      }}>
      {children}
    </div>
  </div>;
}
