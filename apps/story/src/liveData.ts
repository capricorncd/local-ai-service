import {useEffect,useRef,useState} from 'react';
import {api} from './api';

type Changes={projects:number;reviews?:number;settings?:string;jobs?:string};
type Revision=number|string|undefined;
const interval=2000;
const fallbackInterval=5000;

async function readLive<T>(path:string,signal:AbortSignal,timeout:number){
 const request=new AbortController();
 const abort=()=>request.abort();
 if(signal.aborted)abort();
 else signal.addEventListener('abort',abort,{once:true});
 const timer=setTimeout(abort,timeout);
 try{return await api<T>(path,{signal:request.signal,cache:'no-store'});}
 finally{clearTimeout(timer);signal.removeEventListener('abort',abort);}
}

export function useStoryChanges(ready:boolean,projectId?:string){
 const [changes,setChanges]=useState<Changes>();
 useEffect(()=>{
  if(!ready)return;
  const controller=new AbortController();
  const path='/v1/changes'+(projectId?'?project_id='+encodeURIComponent(projectId):'');
  let running=false;
  async function check(){
   if(running||document.hidden)return;
   running=true;
   try{
    const next=await readLive<Changes>(path,controller.signal,6000);
    if(!controller.signal.aborted)setChanges(previous=>
     previous&&previous.projects===next.projects&&previous.reviews===next.reviews&&previous.jobs===next.jobs&&previous.settings===next.settings?previous:next);
   }catch{
    // An older service or an interrupted change request must not freeze an open view.
    if(!controller.signal.aborted)setChanges(undefined);
   }
   finally{running=false;}
  }
  void check();
  const timer=setInterval(check,interval);
  window.addEventListener('focus',check);window.addEventListener('online',check);window.addEventListener('pageshow',check);
  document.addEventListener('visibilitychange',check);
  return()=>{
   controller.abort();clearInterval(timer);
   window.removeEventListener('focus',check);window.removeEventListener('online',check);window.removeEventListener('pageshow',check);
   document.removeEventListener('visibilitychange',check);
  };
 },[ready,projectId]);
 return changes;
}

// Refetch a visible resource on a committed change. A superseded read cannot
// deliver an old snapshot to a different project, version or settings page.
export function useLiveResource<T>(path:string|null,revision:Revision,apply:(value:T)=>void,onError?:(error:unknown)=>void,reloadKey?:number){
 const callbacks=useRef({apply,onError,revision});
 callbacks.current={apply,onError,revision};
 const refresh=useRef<(()=>void)|undefined>(undefined);
 useEffect(()=>{
  if(!path)return;
  const url=path,controller=new AbortController();
  let retry:ReturnType<typeof setTimeout>,delay=interval,running=false,queued=false;
  async function read(){
   clearTimeout(retry);
   if(running){queued=true;return;}
   running=true;
   try{
    const value=await readLive<T>(url,controller.signal,30000);
    if(controller.signal.aborted)return;
    callbacks.current.apply(value);
    delay=interval;
    if(callbacks.current.revision===undefined)retry=setTimeout(checkVisible,fallbackInterval);
   }catch(error){
    if(controller.signal.aborted)return;
    if(delay===interval)callbacks.current.onError?.(error);
    retry=setTimeout(checkVisible,delay);delay=Math.min(30000,delay*2);
   }finally{
    running=false;
    // Finish a slow read even if more API commits arrive, then fetch their latest state.
    if(queued&&!controller.signal.aborted){queued=false;void read();}
   }
  }
  function checkVisible(){
   if(document.hidden)retry=setTimeout(checkVisible,fallbackInterval);
   else void read();
  }
  refresh.current=()=>void read();
  return()=>{refresh.current=undefined;controller.abort();clearTimeout(retry);};
 },[path,reloadKey]);
 useEffect(()=>{refresh.current?.();},[path,revision,reloadKey]);
}
