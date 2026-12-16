import {useEffect,useRef,useState,type ReactNode} from 'react';
import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {ChevronDown,Minus,Square,Copy,X} from 'lucide-react';

export function TitleBar({name,onNameChange,connected,notify,children,documentOpen=true}:{name?:string;onNameChange?:(name:string)=>void;connected:boolean;notify:(error:unknown)=>void;children:ReactNode;documentOpen?:boolean}) {
  const [open,setOpen]=useState(false),[maximized,setMaximized]=useState(false);
  const menu=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
  const desktop=isTauri();
  useEffect(()=>{
    if(!desktop)return;
    const win=getCurrentWindow();let disposed=false,unlisten:(()=>void)|undefined;
    const update=()=>{void win.isMaximized().then(value=>{if(!disposed)setMaximized(value);}).catch(notify);};
    update();
    void win.onResized(update).then(fn=>{if(disposed)fn();else unlisten=fn;}).catch(notify);
    return()=>{disposed=true;unlisten?.();};
  },[desktop]);
  useEffect(()=>{
    if(!open)return;
    menu.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
    const outside=(event:PointerEvent)=>{if(!menu.current?.contains(event.target as Node)&&!trigger.current?.contains(event.target as Node))setOpen(false);};
    document.addEventListener('pointerdown',outside);
    return()=>document.removeEventListener('pointerdown',outside);
  },[open]);
  function closeMenu(){setOpen(false);trigger.current?.focus();}
  return <header className="image-titlebar" data-tauri-drag-region>
    <div className="brand" data-tauri-drag-region><img className="app-logo" src="/image-logo.svg" alt="" draggable={false}/> LOCAL AI <span>IMAGE</span></div>
    <div className="image-menu-anchor" onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget))setOpen(false);}}>
      <button ref={trigger} type="button" className="image-menu-trigger" aria-haspopup="menu" aria-expanded={open} aria-controls="image-main-menu" onClick={()=>setOpen(value=>!value)} onKeyDown={event=>{if(event.key==='ArrowDown'){event.preventDefault();setOpen(true);}if(event.key==='Escape')closeMenu();}}>菜单 <ChevronDown size={14}/></button>
      <div ref={menu} id="image-main-menu" className="image-main-menu" role="menu" aria-label="应用菜单" hidden={!open} onClickCapture={event=>{if((event.target as Element).closest('[role="menuitem"]'))closeMenu();}} onKeyDown={event=>{
        if(event.key==='Escape'){event.preventDefault();event.stopPropagation();closeMenu();return;}
        if(!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
        event.preventDefault();
        const items=Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)')||[]);
        const index=items.indexOf(document.activeElement as HTMLButtonElement);
        const next=event.key==='Home'?0:event.key==='End'?items.length-1:(index+(event.key==='ArrowDown'?1:-1)+items.length)%items.length;
        items[next]?.focus();
      }}>{children}</div>
    </div>
    {onNameChange&&<input className="project-name" aria-label="工程名称" disabled={!documentOpen} value={documentOpen?name:'未打开文档'} onChange={event=>onNameChange(event.target.value)}/>}
    <div className="titlebar-drag-space" data-tauri-drag-region/>
    <span className={'connection '+(connected?'ready':'')}>{connected?'已连接':'服务未连接'}</span>
    {desktop&&<div className="window-controls">
      <button type="button" title="最小化" aria-label="最小化" onClick={()=>void getCurrentWindow().minimize().catch(notify)}><Minus size={16}/></button>
      <button type="button" title={maximized?'还原':'最大化'} aria-label={maximized?'还原':'最大化'} onClick={()=>void getCurrentWindow().toggleMaximize().catch(notify)}>{maximized?<Copy size={14}/>:<Square size={14}/>}</button>
      <button type="button" className="window-close" title="关闭" aria-label="关闭窗口" onClick={()=>void getCurrentWindow().close().catch(notify)}><X size={18}/></button>
    </div>}
  </header>;
}
