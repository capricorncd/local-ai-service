import {useEffect,useState} from 'react';
import {createPortal} from 'react-dom';
import {ImageIcon} from 'lucide-react';
import {request} from './api';
import {Viewer} from './GeneratedImage';
import type {Material} from './chat';

type Props={
 paint?:import('./BrushEditor').Paint;material:Material;connected:boolean;onError:(e:unknown)=>void;onInsert?:()=>void;
};

export function MaterialPreview({material,connected,onError,onInsert,paint}:Props){
 const [url,setUrl]=useState('');
 const [anchor,setAnchor]=useState<DOMRect|null>(null);
 const [open,setOpen]=useState(false);
 const [failed,setFailed]=useState(false);
 const needed=!!onInsert||!!anchor||open;
 const label='查看大图 @'+material.name;
 useEffect(()=>{
  if(!connected||!needed)return;
  const controller=new AbortController();
  let src='';
  setFailed(false);
  void request('/v1/images/'+material.id,{signal:controller.signal}).then(r=>r.blob()).then(blob=>{
   if(controller.signal.aborted)return;
   src=URL.createObjectURL(blob);
   setUrl(src);
  }).catch(e=>{
   if(!controller.signal.aborted){setFailed(true);onError(e);setOpen(false);}
  });
  return ()=>{controller.abort();if(src)URL.revokeObjectURL(src);setUrl('');};
 },[connected,needed,material.id]);
 useEffect(()=>{
  if(!anchor)return;
  const hide=()=>setAnchor(null);
  window.addEventListener('scroll',hide,true);
  window.addEventListener('resize',hide);
  return ()=>{window.removeEventListener('scroll',hide,true);window.removeEventListener('resize',hide);};
 },[anchor]);
 function show(){
  if(!connected||failed){onError('素材暂时无法加载，请检查服务连接或素材文件');return;}
  setAnchor(null);
  setOpen(true);
 }
 return <span className="material-preview"
  onMouseEnter={e=>{if(!open)setAnchor(e.currentTarget.getBoundingClientRect());}}
  onMouseLeave={()=>setAnchor(null)}>
  <button type="button" aria-label={label} className="material-zoom" onClick={show}>
   {onInsert?(url?<img alt={material.name} src={url}/>:<ImageIcon size={16}/>):'@'+material.name}
  </button>
  {onInsert&&<button type="button" aria-label={'引用 @'+material.name} onClick={onInsert}>@{material.name}</button>}
  {anchor&&url&&!open&&createPortal(<div className="material-popover" aria-hidden="true" style={{
   left:Math.max(8,Math.min(anchor.left,window.innerWidth-Math.min(360,window.innerWidth*.42)-22)),
   ...(anchor.top>window.innerHeight/2?{bottom:window.innerHeight-anchor.top+8}:{top:anchor.bottom+8})
  }}><img src={url} className="checker" alt=""/></div>,document.body)}
  {open&&url&&createPortal(<Viewer paint={paint} src={url} alt={material.name} onError={onError} close={()=>setOpen(false)}/>,document.body)}
 </span>;
}
