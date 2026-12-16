import {EllipsisVertical,Pencil,Plus,Trash2} from 'lucide-react';
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';

export function RowMenu({onCreate,kind,name,disabled,onRename,onDelete}:{
 onCreate?:()=>void;kind:"工作区"|"对话"|"提示词"|"生成内容";name:string;disabled:boolean;onRename?:()=>void;onDelete:()=>void;
}){
 const [open,setOpen]=useState(false);
 const trigger=useRef<HTMLButtonElement>(null);
 const menu=useRef<HTMLDivElement>(null);
 useLayoutEffect(()=>{
  if(!open)return;
  const box=trigger.current!.getBoundingClientRect(),panel=menu.current!;
  panel.style.left=Math.max(6,box.right-panel.offsetWidth)+'px';
  panel.style.top=(box.bottom+panel.offsetHeight+10>window.innerHeight
   ?box.top-panel.offsetHeight-4:box.bottom+4)+'px';
  panel.querySelector('button')?.focus({preventScroll:true});
 },[open]);
 useEffect(()=>{
  if(!open)return;
  const close=()=>setOpen(false);
  const outside=(e:Event)=>{
   const node=e.target as Node;
   if(!trigger.current?.contains(node)&&!menu.current?.contains(node))close();
  };
  document.addEventListener('pointerdown',outside);
  document.addEventListener('focusin',outside);
  window.addEventListener('resize',close);
  window.addEventListener('scroll',close,true);
  return ()=>{
   document.removeEventListener('pointerdown',outside);
   document.removeEventListener('focusin',outside);
   window.removeEventListener('resize',close);
   window.removeEventListener('scroll',close,true);
  };
 },[open]);
 function choose(action:()=>void){
  setOpen(false);
  trigger.current?.focus({preventScroll:true});
  action();
 }
 return <>
  <button ref={trigger} className="row-action" title="更多" aria-label={kind+'更多操作：'+name}
   aria-haspopup="menu" aria-expanded={open} disabled={disabled} onClick={()=>setOpen(v=>!v)}>
   <EllipsisVertical size={15}/>
  </button>
  {open&&createPortal(<div ref={menu} role="menu" aria-label={kind+'操作'} className="chat-row-menu"
   onKeyDown={e=>{
    if(e.key==='Escape'){e.preventDefault();setOpen(false);trigger.current?.focus();}
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
     e.preventDefault();
     const items=Array.from(e.currentTarget.querySelectorAll('button'));
     items[(items.indexOf(document.activeElement as HTMLButtonElement)+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();
    }
   }}>
   {onCreate&&<button role="menuitem" disabled={disabled} onClick={()=>choose(onCreate)}><Plus size={14}/>新建对话</button>}
   {onRename&&<button role="menuitem" onClick={()=>choose(onRename)}><Pencil size={14}/>重命名{kind}</button>}
   <button role="menuitem" disabled={disabled} className="chat-delete-action" onClick={()=>choose(onDelete)}>
    <Trash2 size={14}/>删除{kind}
   </button>
  </div>,document.body)}
 </>;
}
