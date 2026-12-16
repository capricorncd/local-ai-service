import {Button,Select} from '@local-ai/ui';
import {X} from 'lucide-react';

export type Adapter={path:string;strength:number;trigger?:string};
type Saved={loras?:Adapter[];lora:string;lora_strength:number};
const key=(path:string)=>'image-lora-trigger:'+path;
export function newAdapter(path:string):Adapter{
 let trigger;
 try{trigger=localStorage.getItem(key(path))||undefined;}catch{}
 return {path,strength:0.8,trigger};
}
export function adapters(w:Saved){
 return w.loras??(w.lora?[{path:w.lora,strength:w.lora_strength}]:[]);
}
export function LoraList({value,options=[],change}:{value:Adapter[];options?:{path:string;name:string}[];change:(next:Adapter[])=>void}){
 const update=(index:number,part:Partial<Adapter>)=>change(value.map((item,i)=>index===i?{...item,...part}:item));
 return <div className="adapter-list">
  {value.map(({path,strength,trigger},i)=><div key={path}>
   <div><strong title={path}>{path.split(/[\\/]/).pop()}</strong>
    <button type="button" aria-label="移除 LoRA" onClick={()=>change(value.filter((_,j)=>j!==i))}><X size={14}/></button></div>
   <label>强度<input type="number" min={0} max={2} step={0.05} value={strength} onChange={e=>update(i,{strength:Math.max(0,Math.min(2,+e.target.value))})}/></label>
   <label>触发词<input maxLength={2048} value={trigger??''} placeholder="发送时自动读取" onChange={e=>{
    const text=e.target.value;
    update(i,{trigger:text||undefined});
    try{if(text)localStorage.setItem(key(path),text);else localStorage.removeItem(key(path));}catch{}
   }}/></label>
  </div>)}
  {options.length>0&&<Select aria-label="添加 LoRA" value="" onChange={e=>change([...value,newAdapter(e.target.value)])}>
   <option value="" disabled>＋ 添加 LoRA</option>
   {options.map(m=><option key={m.path} disabled={value.some(a=>a.path===m.path)} value={m.path}>{m.name}</option>)}
  </Select>}
  <small>{!options.length&&'未找到 LoRA，请检查设置中的目录。'}强度为 0 时停用。触发词可手动填写，多个用逗号分隔。</small>
 </div>;
}
