import {useEffect,useId,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {ChevronDown,Download} from 'lucide-react';
import {t} from './i18n';

type ExportFile={url:string;format?:string};
export function LyricsExportMenu({files,onExport}:{files:ExportFile[];onExport:(file:ExportFile)=>void}){
 const id=useId(),trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLDivElement>(null);
 const closeTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const [position,setPosition]=useState<{left:number;top:number}|null>(null);
 const cancelClose=()=>{clearTimeout(closeTimer.current);};
 const close=()=>{cancelClose();setPosition(null);};
 const show=()=>{
  cancelClose();const rect=trigger.current?.getBoundingClientRect();
  if(rect)setPosition({left:Math.max(8,Math.min(rect.left,window.innerWidth-168)),top:rect.bottom+6});
 };
 const leave=()=>{cancelClose();closeTimer.current=setTimeout(()=>setPosition(null),120);};
 useEffect(()=>()=>clearTimeout(closeTimer.current),[]);
 useEffect(()=>{
  if(!position)return;
  const outside=(event:PointerEvent)=>{if(!trigger.current?.contains(event.target as Node)&&!menu.current?.contains(event.target as Node))close();};
  const reposition=()=>close();
  document.addEventListener('pointerdown',outside);window.addEventListener('resize',reposition);window.addEventListener('scroll',reposition,true);
  return()=>{document.removeEventListener('pointerdown',outside);window.removeEventListener('resize',reposition);window.removeEventListener('scroll',reposition,true);};
 },[position]);
 const focusItem=(last=false)=>requestAnimationFrame(()=>{const items=menu.current?.querySelectorAll<HTMLButtonElement>('button');items?.[last?items.length-1:0]?.focus();});
 return <>
  <button ref={trigger} type="button" className="button light lyrics-export-trigger" aria-haspopup="menu" aria-expanded={!!position} aria-controls={position?id:undefined}
   onMouseEnter={show} onMouseLeave={leave} onClick={show}
   onBlur={event=>{if(!menu.current?.contains(event.relatedTarget as Node))close();}}
   onKeyDown={event=>{
    if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();show();focusItem(event.key==='ArrowUp');}
    if(event.key==='Escape'&&position){event.preventDefault();event.stopPropagation();close();}
   }}><Download size={14}/>{t('导出')}<ChevronDown size={14}/></button>
  {position&&createPortal(<div id={id} ref={node=>{
   menu.current=node;
   if(node){const rect=node.getBoundingClientRect(),button=trigger.current?.getBoundingClientRect(),bottom=trigger.current?.closest('dialog')?.getBoundingClientRect().bottom??window.innerHeight;if(button&&rect.bottom>Math.min(bottom,window.innerHeight)-8)node.style.top=Math.max(8,button.top-rect.height-6)+'px';}
  }} role="menu" aria-label={t('导出')} className="lyrics-export-menu" style={position}
   onMouseEnter={cancelClose} onMouseLeave={leave} onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget as Node)&&event.relatedTarget!==trigger.current)close();}}
   onKeyDown={event=>{
    if(event.key==='Escape'){event.preventDefault();event.stopPropagation();close();trigger.current?.focus();}
    if(['ArrowDown','ArrowUp','Home','End'].includes(event.key)){
     event.preventDefault();const items=Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button')),index=items.indexOf(document.activeElement as HTMLButtonElement);
     const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;items[next]?.focus();
    }
   }}>
   {files.map(file=><button key={file.url} type="button" role="menuitem" onClick={()=>{close();onExport(file);}}><Download size={14}/>{file.format?.toUpperCase()}</button>)}
  </div>,trigger.current?.closest('dialog')||document.body)}
 </>;
}
