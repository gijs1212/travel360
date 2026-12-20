// Older Android WebViews have AbortController but lack AbortSignal.timeout/any.
export function requestSignal(ms:number,parent?:AbortSignal):AbortSignal{
  if(typeof AbortSignal.timeout==='function'&&(!parent||typeof AbortSignal.any==='function')){
    const timeout=AbortSignal.timeout(ms);
    return parent?AbortSignal.any([parent,timeout]):timeout;
  }
  const controller=new AbortController();
  const finish=(reason:unknown)=>{
    clearTimeout(timer);
    parent?.removeEventListener('abort',cancel);
    controller.abort(reason);
  };
  const cancel=()=>finish(parent?.reason);
  const timer=setTimeout(()=>finish(new DOMException('De aanvraag duurde te lang.','TimeoutError')),ms);
  if(parent?.aborted)cancel();
  else parent?.addEventListener('abort',cancel,{once:true});
  return controller.signal;
}
