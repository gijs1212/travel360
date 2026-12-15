import type {FragmentLoaderContext,HlsConfig,Loader,LoaderCallbacks,LoaderConfiguration} from 'hls.js';
export type BufferedSegment={data:ArrayBuffer;elapsed:number};

export function videoMaster(url:string){
  const match=url.match(/^\/api\/v1\/trips\/([\w-]+)\/assets\/([\w-]+)$/u);
  return match?'/api/v1/trips/'+match[1]+'/hls/'+match[2]+'/index.m3u8':undefined;
}

export async function warmVideo(master:string,budget:number,signal:AbortSignal){
  const base=new URL(master,location.origin);
  const playlist=await fetch(new URL('low.m3u8',base),{cache:'no-store',signal});
  if(!playlist.ok)return {used:0};
  const name=(await playlist.text()).split(/\r?\n/u).find(line=>/^low-\d{5}\.ts$/u.test(line));
  if(!name)return {used:0};
  const url=new URL(name,base).href;
  const started=performance.now();
  const response=await fetch(url,{headers:{Range:`bytes=0-${budget-1}`},cache:'no-store',signal});
  const range=response.headers.get('Content-Range')?.match(/^bytes 0-(\d+)\/(\d+)$/u);
  const length=Number(response.headers.get('Content-Length'));
  if(!response.ok||!response.body)return {used:0};
  const whole=response.status===200||(response.status===206&&!!range&&Number(range[1])+1===Number(range[2]));
  if(!whole||length<=0||length>budget){
    await response.body.cancel();
    return {used:budget};
  }
  const data=await response.arrayBuffer();
  return data.byteLength===length?{used:length,url,data,elapsed:performance.now()-started}:{used:budget};
}

export function bufferedLoader(Hls:typeof import('hls.js').default,segments:Map<string,BufferedSegment>){
  const FragmentLoader=Hls.DefaultConfig.loader as new(config:HlsConfig)=>Loader<FragmentLoaderContext>;
  return class extends FragmentLoader{
    override load(context:FragmentLoaderContext,config:LoaderConfiguration,callbacks:LoaderCallbacks<FragmentLoaderContext>){
      const cached=!context.rangeStart&&!context.rangeEnd?segments.get(context.url):undefined;
      if(!cached){super.load(context,config,callbacks);return;}
      const {data,elapsed}=cached;
      segments.delete(context.url);
      this.context=context;
      this.stats.loaded=this.stats.total=data.byteLength;
      const now=performance.now();
      const start=Math.max(0,now-Math.max(5,elapsed));
      this.stats.loading={start,first:start,end:now};
      callbacks.onSuccess({url:context.url,data,code:200},this.stats,context,undefined);
    }
  };
}
