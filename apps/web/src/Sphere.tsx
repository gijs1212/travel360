import {useEffect,useImperativeHandle,useRef,useState,type Ref} from 'react';
import * as THREE from 'three';

export type SphereView={yaw:number;pitch:number};
export type SphereControls={turn:(yaw:number,pitch:number)=>void};
export function Sphere({url,video,phase,element,interaction,onReady,yaw=0,view,onView,ref}:{url:string;video:boolean;phase:number;element?:HTMLVideoElement;interaction?:(active:boolean)=>void;onReady?:(ready:boolean)=>void;yaw?:number;view?:SphereView|null;onView?:(view:SphereView)=>void;ref?:Ref<SphereControls>}){
  const host=useRef<HTMLDivElement>(null);
  const target=useRef({yaw:yaw*Math.PI/180,pitch:0,fov:72,phase,drag:null as {x:number;y:number}|null});
  const [failed,setFailed]=useState(false);
  target.current.phase=phase;
  useEffect(()=>{
    if(view){target.current.yaw=view.yaw;target.current.pitch=view.pitch;}
  },[view?.yaw,view?.pitch]);
  function turn(yaw:number,pitch:number){
    const state=target.current;
    state.yaw=(state.yaw+yaw)%(2*Math.PI);
    state.pitch=Math.max(-1.48,Math.min(1.48,state.pitch+pitch));
    onView?.({yaw:state.yaw,pitch:state.pitch});
  }
  useImperativeHandle(ref,()=>({turn}));
  useEffect(()=>{
    if(!host.current) return;
    const container=host.current;
    let renderer:THREE.WebGLRenderer;
    try{renderer=new THREE.WebGLRenderer({antialias:true});}catch{setFailed(true);return;}
    const scene=new THREE.Scene();
    const camera=new THREE.PerspectiveCamera(72,1,.1,110);
    const geometry=new THREE.SphereGeometry(50,56,30).scale(-1,1,1);
    let loaded=false;
    let announced=false;
    const texture=video&&element?new THREE.VideoTexture(element):new THREE.TextureLoader().load(url,()=>{loaded=true;},undefined,()=>setFailed(true));
    texture.colorSpace=THREE.SRGBColorSpace;
    const material=new THREE.MeshBasicMaterial({map:texture});
    scene.add(new THREE.Mesh(geometry,material));
    renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
    container.append(renderer.domElement);
    const observer=new ResizeObserver(()=>{
      const width=Math.max(1,container.clientWidth),height=Math.max(1,container.clientHeight);
      renderer.setSize(width,height);
      camera.aspect=width/height;
      camera.updateProjectionMatrix();
    });
    observer.observe(container);
    renderer.setAnimationLoop(()=>{
      const {yaw,pitch,fov,phase}=target.current;
      const angle=yaw+phase*2*Math.PI;
      camera.fov=fov;
      camera.rotation.order='YXZ';
      camera.rotation.set(pitch,-angle,0);
      camera.updateProjectionMatrix();
      renderer.render(scene,camera);
      if(loaded&&!announced&&container.clientWidth>0){
        announced=true;
        onReady?.(true);
      }
    });
    return ()=>{observer.disconnect();renderer.setAnimationLoop(null);texture.dispose();geometry.dispose();material.dispose();renderer.dispose();renderer.domElement.remove();};
  },[url,video,element,onReady]);
  return <div className="sphere" ref={host} tabIndex={0} role="group" aria-label="360 graden. Gebruik WASD om rond te kijken."
    onPointerDown={event=>{event.currentTarget.setPointerCapture(event.pointerId);target.current.drag={x:event.clientX,y:event.clientY};interaction?.(true);}}
    onPointerMove={event=>{
      const state=target.current;
      if(!state.drag) return;
      turn(-(event.clientX-state.drag.x)*.006,(event.clientY-state.drag.y)*.006);
      state.drag={x:event.clientX,y:event.clientY};
    }}
    onLostPointerCapture={()=>{target.current.drag=null;interaction?.(false);}}
    onPointerUp={()=>{target.current.drag=null;interaction?.(false);}}
    onWheel={event=>{target.current.fov=Math.max(35,Math.min(100,target.current.fov+Math.sign(event.deltaY)*4));}}
    onKeyDown={event=>{
      const commands:Record<string,[number,number]>={a:[-.15,0],d:[.15,0],w:[0,.12],s:[0,-.12]};
      const move=commands[event.key.toLowerCase()];
      if(!move) return;
      event.preventDefault();event.stopPropagation();turn(...move);
    }}>
    {failed&&<p role="alert">Deze 360°-weergave vereist WebGL.</p>}
  </div>;
}

