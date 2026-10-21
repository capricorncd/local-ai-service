export type Material={id:string;name:string;width:number;height:number};
export type Engine='qwen_image21'|'krea2';
export type Turn={id:string;prompt:string;submittedPrompt:string;references:Material[];jobId?:string;error?:string;created:number;width:number;height:number;model:string;engine?:Engine};
export type ChatWorkspace={id:string;name:string;prompt:string;size:string;engine:Engine;model_file:string;steps:number;cfg:number;seed:number;lora:string;lora_strength:number;materials:Material[];turns:Turn[]};
export type ChatStore={active:string;workspaces:ChatWorkspace[]};
export const chatStorageKey='image-chat-workspaces-v1';
export function newWorkspace():ChatWorkspace{return {id:crypto.randomUUID(),name:'新对话',prompt:'',size:'1024x1024',engine:'qwen_image21',model_file:'',steps:30,cfg:4,seed:-1,lora:'',lora_strength:0.8,materials:[],turns:[]};}
export function initialChats():ChatStore{const w=newWorkspace();return {active:w.id,workspaces:[w]};}
export function materialName(filename:string,materials:Material[]){const base=filename.replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N}_-]/gu,'_').slice(0,40)||'素材';let name=base,index=2;while(materials.some(m=>m.name===name))name=`${base}_${index++}`;return name;}
export function resolvePrompt(prompt:string,materials:Material[]){
 const names=[...prompt.matchAll(/@([\p{L}\p{N}_-]+)/gu)].map(m=>m[1]);
 for(const name of names)if(!materials.some(m=>m.name===name))throw Error(`找不到素材 @${name}，请重新选择素材`);
 const references=names.length?materials.filter(m=>names.includes(m.name)):materials;
 return {references,prompt:prompt.replace(/@([\p{L}\p{N}_-]+)/gu,(_,name:string)=>`image ${references.findIndex(m=>m.name===name)+1}`)};
}
export function parseChats(raw:string):ChatStore{
 const value=JSON.parse(raw) as ChatStore;
 if(!value||!Array.isArray(value.workspaces)||!value.workspaces.length)throw Error('无效的对话记录');
 for(const w of value.workspaces){
  w.engine??='qwen_image21';w.model_file??='';
  if(!['qwen_image21','krea2'].includes(w.engine)||typeof w.model_file!=='string'||w.model_file.length>4096)throw Error('模型设置无效');
  w.lora??='';w.lora_strength??=0.8;
  if(typeof w.lora!=='string'||w.lora.length>4096||!Number.isFinite(w.lora_strength)||w.lora_strength<0||w.lora_strength>2)throw Error('LoRA 设置无效');
  if(typeof w.id!=='string'||typeof w.name!=='string'||typeof w.prompt!=='string'||!/^\d+x\d+$/.test(w.size)||!Array.isArray(w.turns)||!Array.isArray(w.materials)||w.materials.length>10||!Number.isInteger(w.steps)||w.steps<1||w.steps>80||!Number.isFinite(w.cfg)||w.cfg<1||w.cfg>10||!Number.isInteger(w.seed)||w.seed< -1||w.seed>4294967295)throw Error('对话记录格式不兼容');
  for(const m of w.materials)if(typeof m.id!=='string'||typeof m.name!=='string')throw Error('素材记录不完整');
  for(const t of w.turns)if(typeof t.id!=='string'||typeof t.prompt!=='string'||!Array.isArray(t.references))throw Error('对话消息不完整');
 }
 if(!value.workspaces.some(w=>w.id===value.active))value.active=value.workspaces[0].id;
 return value;
}
