import {useEffect,useRef,useState} from 'react';
import {MessageSquare,MoreHorizontal,Trash2} from 'lucide-react';
import {type ChatWorkspace} from './chat';

export function ChatWorkspaceItem({workspace,active,disabled,onSelect,onDelete}:{workspace:ChatWorkspace;active:boolean;disabled:boolean;onSelect:()=>void;onDelete:()=>void}){
 const [open,setOpen]=useState(false),root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),item=useRef<HTMLButtonElement>(null);
 useEffect(()=>{if(!open)return;const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))setOpen(false);};document.addEventListener('pointerdown',outside);return()=>document.removeEventListener('pointerdown',outside);},[open]);
 const menuId=`workspace-menu-${workspace.id}`;
 return <div ref={root} className={'chat-workspace-row '+(active?'active':'')} onPointerLeave={()=>{if(!root.current?.contains(document.activeElement))setOpen(false);}} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setOpen(false);}} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();setOpen(false);trigger.current?.focus();}}}>
  <button disabled={disabled} aria-current={active?'page':undefined} className="chat-workspace" onClick={onSelect}><MessageSquare size={16}/><span>{workspace.name||'未命名对话'}<small>{workspace.turns.length} 条生成记录</small></span></button>
  <div className="chat-workspace-menu-anchor"><button ref={trigger} disabled={disabled} className="chat-workspace-more" aria-label={`更多操作：${workspace.name||'未命名对话'}`} aria-haspopup="menu" aria-expanded={open} aria-controls={menuId} onPointerEnter={()=>{if(!disabled)setOpen(true);}} onClick={()=>{setOpen(true);requestAnimationFrame(()=>item.current?.focus());}} onKeyDown={e=>{if(e.key==='ArrowDown'||e.key==='Enter'||e.key===' '){e.preventDefault();setOpen(true);requestAnimationFrame(()=>item.current?.focus());}}}><MoreHorizontal size={17}/></button>
   {open&&<div className="chat-workspace-menu" role="menu" id={menuId} aria-label="工作区操作"><button ref={item} role="menuitem" disabled={disabled} className="chat-delete-action" onClick={()=>{setOpen(false);onDelete();}}><Trash2 size={15}/>删除工作区</button></div>}
  </div>
 </div>;
}
