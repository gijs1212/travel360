import * as THREE from 'three';

/** Projects equirectangular source media into the same flat camera used by the story viewer. */
export function panoramaFrame(source:CanvasImageSource,yaw=0){
  let renderer:THREE.WebGLRenderer;
  try{renderer=new THREE.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});}
  catch{throw new Error('Voor 360°-export is WebGL op dit apparaat nodig.');}
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(72,632/940,.1,110);
  const geometry=new THREE.SphereGeometry(50,56,30).scale(-1,1,1);
  const texture=new THREE.Texture(source);
  texture.colorSpace=THREE.SRGBColorSpace;
  const material=new THREE.MeshBasicMaterial({map:texture});
  scene.add(new THREE.Mesh(geometry,material));
  renderer.setSize(632,940,false);
  camera.rotation.order='YXZ';
  camera.rotation.set(0,-yaw*Math.PI/180,0);
  const render=()=>{texture.needsUpdate=true;renderer.render(scene,camera);return renderer.domElement;};
  const close=()=>{texture.dispose();geometry.dispose();material.dispose();renderer.dispose();};
  return {render,close};
}
