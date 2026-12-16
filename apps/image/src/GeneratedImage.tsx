import {useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {invoke,isTauri} from '@tauri-apps/api/core';
import {Brush,FolderOpen,Maximize,Minus,Plus,X} from 'lucide-react';
import './GeneratedImage.css';
import {BrushEditor,type Paint} from './BrushEditor';

type FileProps={file?:string|null;onError:(error:unknown)=>void};
type ImageProps=FileProps & {paint?:Paint;src:string;alt:string};

export function RevealImage({file,onError}:FileProps){
 const title='打开所在目录';
 return <button type="button" className="reveal-image" aria-label={title} disabled={!file}
  onClick={()=>{
   if(!isTauri()){onError('请在桌面版中打开所在目录');return;}
   void invoke('reveal_file',{path:file}).catch(onError);
  }}><FolderOpen size={16}/></button>;
}

export function GeneratedImage(props:ImageProps){
 const [open,setOpen]=useState(false);
 return <>
  <button type="button" className="generated-thumb" title="查看大图" aria-label="查看大图" onClick={()=>setOpen(true)}>
   <img className="checker" src={props.src} alt={props.alt} loading="lazy"/>
  </button>
  {open&&createPortal(<Viewer {...props} close={()=>setOpen(false)}/>,document.body)}
 </>;
}

type View={scale:number;x:number;y:number};
export function Viewer({src,alt,file,close,paint}:ImageProps & {close:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null),stage=useRef<HTMLDivElement>(null),image=useRef<HTMLImageElement>(null);
 const drag=useRef<{id:number;x:number;y:number}|null>(null);
 const [view,setView]=useState<View>({scale:1,x:0,y:0});
 const [editing,setEditing]=useState(false);
 const [dimensions,setDimensions]=useState([0,0]);
 const transform='translate('+view.x+'px,'+view.y+'px) scale('+view.scale+')';
 useLayoutEffect(()=>{if(image.current?.naturalWidth)reset();},[editing]);
 const [error,setError]=useState('');
 function fitScale(){
  const el=stage.current!,img=image.current!;
  return Math.min(1,el.clientWidth/(img.naturalWidth||1),el.clientHeight/(img.naturalHeight||1));
 }
 function reset(scale=fitScale()){setView({scale,x:0,y:0});}
 function constrain({scale,x,y}:View){
  const el=stage.current!,img=image.current!;
  const limit=(v:number,overflow:number)=>Math.sign(v)*Math.min(Math.abs(v),Math.max(0,overflow/2));
  return {scale,x:limit(x,img.naturalWidth*scale-el.clientWidth),y:limit(y,img.naturalHeight*scale-el.clientHeight)};
 }
 function zoom(factor:number,x=0,y=0){
  setView(old=>{
   const scale=Math.min(16,Math.max(Math.min(.1,fitScale()),old.scale*factor));
   return constrain({scale,x:x+(old.x-x)*scale/old.scale,y:y+(old.y-y)*scale/old.scale});
  });
 }
 useLayoutEffect(()=>{
  const node=dialog.current!,el=stage.current!;
  // A modal dialog would make the desktop title bar inert as well.
  const workspace=document.querySelector<HTMLElement>('.chat-app > .chat-layout, .editor > .workspace');
  const previousFocus=document.activeElement;
  node.show();
  if(workspace)workspace.inert=true;
  const fit=()=>reset();
  const wheel=(e:WheelEvent)=>{
   e.preventDefault();
   const rect=el.getBoundingClientRect();
   if(e.deltaY)zoom(e.deltaY<0?1.2:1/1.2,e.clientX-rect.left-rect.width/2,e.clientY-rect.top-rect.height/2);
  };
  fit();
  el.addEventListener('wheel',wheel,{passive:false});
  window.addEventListener('resize',fit);
  return ()=>{el.removeEventListener('wheel',wheel);window.removeEventListener('resize',fit);
   if(workspace)workspace.inert=false;
   node.close();
   if(previousFocus instanceof HTMLElement&&previousFocus.isConnected&&document.activeElement===document.body){
    previousFocus.focus({preventScroll:true});
   }
  };
 },[]);
 useLayoutEffect(()=>{
  const escape=(e:KeyboardEvent)=>{
   if(e.key!=='Escape'||e.defaultPrevented||document.querySelector('dialog:modal,.image-main-menu:not([hidden])'))return;
   e.preventDefault();
   e.stopPropagation();
   close();
  };
  window.addEventListener('keydown',escape,true);
  return ()=>window.removeEventListener('keydown',escape,true);
 },[close]);
 return <dialog ref={dialog} className="generated-viewer" aria-label="查看大图"
  onCancel={e=>{e.preventDefault();close();}}
  onKeyDown={e=>{
   if(e.target instanceof HTMLInputElement)return;
   if(['+','=','-','0'].includes(e.key)){
    e.preventDefault();
    if(e.key==='0')reset();else zoom(e.key==='-'?1/1.2:1.2);
   }
  }}>
  <div className="generated-stage" ref={stage}
   onPointerDown={e=>{
    if(e.button!==0||e.target!==image.current)return;
    image.current!.setPointerCapture(e.pointerId);
    drag.current={id:e.pointerId,x:e.clientX-view.x,y:e.clientY-view.y};
   }}
   onPointerMove={e=>{
    const d=drag.current;
    if(d&&d.id===e.pointerId)setView(constrain({scale:view.scale,x:e.clientX-d.x,y:e.clientY-d.y}));
   }}
   onLostPointerCapture={()=>{drag.current=null;}}
   onClick={e=>{if(!editing&&e.target===e.currentTarget)close();}}>
   <img ref={image} className="checker" src={src} alt={alt} draggable={false} onLoad={e=>{setDimensions([e.currentTarget.naturalWidth,e.currentTarget.naturalHeight]);reset();}}
    onDoubleClick={()=>reset(view.scale===fitScale()?(fitScale()===1?2:1):fitScale())}
    style={{transform}}/>
   {editing&&paint&&<BrushEditor dialog={dialog.current!} width={dimensions[0]} height={dimensions[1]} transform={transform}
    scale={view.scale} paint={paint} close={close}/>}
  </div>
  <div className="generated-tools">
   <button title="缩小" aria-label="缩小" onClick={()=>zoom(1/1.2)}><Minus size={18}/></button>
   <output>{Math.round(view.scale*100)}%</output>
   <button title="放大" aria-label="放大" onClick={()=>zoom(1.2)}><Plus size={18}/></button>
   <button title="原始大小" onClick={()=>reset(1)}>1:1</button>
   <button title="适应窗口" aria-label="适应窗口" onClick={()=>reset()}><Maximize size={16}/></button>
   {paint&&<button title="局部修改" aria-label="局部修改" aria-pressed={editing} disabled={!dimensions[0]}
    onClick={()=>setEditing(!editing)}><Brush size={18}/></button>}
   {file&&<RevealImage file={file} onError={e=>setError(String(e))}/>}
   <button title="关闭 (Esc)" aria-label="关闭" onClick={close}><X size={19}/></button>
  </div>
  {error&&<div role="alert">{error}</div>}
 </dialog>;
}
