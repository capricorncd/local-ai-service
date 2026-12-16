import {ChevronDown,ChevronRight,Plus} from 'lucide-react';
import type {DragEvent} from 'react';
import {RowMenu} from './RowMenu';
import type {DragSource,DropTarget,ChatWorkspace} from './chat';

type Props={
 onStart:(e:DragEvent,source:DragSource)=>void;
 onOver:(e:DragEvent,groupId:string)=>void;
 position?:DropTarget['position'];
 group:{id:string;name:string};chats:ChatWorkspace[];active:string;disabled:boolean;expanded:boolean;
 onRenameChat:(id:string,name:string)=>void;onToggle:()=>void;onRename:()=>void;onCreate:()=>void;onSelect:(id:string)=>void;
 onDelete:(target:{id:string;name:string;group:boolean})=>void;
};
export function ChatWorkspaceItem({onRenameChat,onStart,onOver,position,group,chats,active,disabled,expanded,onToggle,onRename,onCreate,onSelect,onDelete}:Props){
 const Chevron=expanded?ChevronDown:ChevronRight;
 return <div className="chat-group" data-drop={position} onDragOver={e=>onOver(e,group.id)}>
  <div className="chat-group-head">
   <button draggable={!disabled} onDragStart={e=>onStart(e,{kind:'group',id:group.id})} aria-expanded={expanded} title={group.name} onClick={onToggle}><Chevron size={14}/><span>{group.name}</span></button>
   <RowMenu onCreate={onCreate} kind="工作区" name={group.name} disabled={disabled} onRename={onRename} onDelete={()=>onDelete({...group,group:true})}/>
  </div>
  {expanded&&chats.map(chat=>{
   const name=chat.name||'未命名对话';
   return <div key={chat.id} className={'chat-workspace-row '+(active===chat.id?'active':'')}>
    <button draggable={!disabled} onDragStart={e=>onStart(e,{kind:'chat',id:chat.id})} className="chat-workspace"  title={name} disabled={disabled} aria-current={active===chat.id?'page':undefined} onClick={()=>onSelect(chat.id)}><span>{name}</span></button>
    <RowMenu kind="对话" onRename={()=>onRenameChat(chat.id,chat.name)} name={name} disabled={disabled} onDelete={()=>onDelete({id:chat.id,name,group:false})}/>
   </div>;
  })}
 </div>;
}
