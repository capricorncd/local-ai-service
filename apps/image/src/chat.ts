export type Material={id:string;name:string;width:number;height:number};
export type Engine='qwen_image21'|'krea2';
export type GenerationSettings={precision?:'auto'|'native'|'bf16';engine:Engine;model_file:string;steps:number;cfg:number;seed:number;loras?:import('./LoraList').Adapter[];lora:string;lora_strength:number};
type Draft=GenerationSettings & {prompt:string;materials:Material[];size:string};
export type Turn={mask?:string;promptDeleted?:boolean;resultDeleted?:boolean;settings?:GenerationSettings;id:string;prompt:string;submittedPrompt:string;references:Material[];jobId?:string;error?:string;created:number;width:number;height:number;model:string;engine?:Engine};
export type ChatWorkspace=Draft & {groupId:string;id:string;name:string;turns:Turn[];editingTurn?:{id:string;backup:Draft}};
export function generationSettings({precision,engine,model_file,steps,cfg,seed,loras,lora,lora_strength}:GenerationSettings):GenerationSettings{
 return {precision,engine,model_file,steps,cfg,seed,loras,lora,lora_strength};
}
export function historyDraft(turn:Turn,workspace:ChatWorkspace,request?:Partial<GenerationSettings>):Draft{
 const saved=turn.settings;
 const engine=saved?.engine??request?.engine??turn.engine??workspace.engine;
 const model_file=saved?.model_file||request?.model_file||(/^(?:[A-Za-z]:[\\/]|\/)/.test(turn.model)?turn.model:'');
 const defaults=engine===workspace.engine?workspace:sampling(engine,model_file);
 return {
  precision:saved?.precision??request?.precision??workspace.precision??'auto',
  prompt:turn.prompt,materials:turn.references,size:turn.width+'x'+turn.height,engine,model_file,
  steps:request?.steps??saved?.steps??defaults.steps,cfg:request?.cfg??saved?.cfg??defaults.cfg,
  // Older jobs only stored the resolved random seed. Generate a fresh variant for them.
  seed:saved?.seed??-1,
  loras:request?.loras??saved?.loras,lora:request?.lora??saved?.lora??'',lora_strength:request?.lora_strength??saved?.lora_strength??0.8,
 };
}
export function editTurn(w:ChatWorkspace,t:Turn,request?:Partial<GenerationSettings>):ChatWorkspace{
 const backup=w.editingTurn?.backup??{...generationSettings(w),prompt:w.prompt,materials:w.materials,size:w.size};
 return {...w,...historyDraft(t,w,request),editingTurn:{id:t.id,backup}};
}
export function restoreDraft(w:ChatWorkspace):ChatWorkspace{
 return w.editingTurn?{...w,...w.editingTurn.backup,precision:w.editingTurn.backup.precision,loras:w.editingTurn.backup.loras,editingTurn:undefined}:w;
}
export type ChatStore={groups:{id:string;name:string}[];active:string;workspaces:ChatWorkspace[]};
export const chatStorageKey='image-chat-workspaces-v1';
export function newWorkspace(groupId='default'):ChatWorkspace{return {groupId,id:crypto.randomUUID(),name:'新对话',prompt:'',size:'1024x1024',engine:'qwen_image21',model_file:'',steps:25,cfg:1,seed:-1,lora:'',lora_strength:0.8,materials:[],turns:[]};}
export function initialChats():ChatStore{const w=newWorkspace();return {groups:[{id:w.groupId,name:'默认工作区'}],active:w.id,workspaces:[w]};}
export function materialName(filename:string,materials:Material[]){const base=filename.replace(/\.[^.]+$/,'').replace(/[^\p{L}\p{N}_-]/gu,'_').slice(0,40)||'素材';let name=base,index=2;while(materials.some(m=>m.name===name))name=`${base}_${index++}`;return name;}
export function resolvePrompt(prompt:string,materials:Material[],engine?:Engine){
 const names=[...prompt.matchAll(/@([\p{L}\p{N}_-]+)/gu)].map(m=>m[1]);
 for(const name of names)if(!materials.some(m=>m.name===name))throw Error(`找不到素材 @${name}，请重新选择素材`);
 const references=names.length?materials.filter(m=>names.includes(m.name)):materials;
 return {references,prompt:prompt.replace(/@([\p{L}\p{N}_-]+)/gu,(_,name:string)=>{
  const index=references.findIndex(m=>m.name===name)+1;
  return engine==='qwen_image21'?`<image${index}>`:engine==='krea2'?`Picture ${index}`:`image ${index}`;
 })};
}
export function parseChats(raw:string):ChatStore{
 const value=JSON.parse(raw) as ChatStore;
 if(!value||!Array.isArray(value.workspaces)||!value.workspaces.length)throw Error('无效的对话记录');
 if(value.groups===undefined){
  value.groups=[{id:'default',name:'默认工作区'}];
  for(const w of value.workspaces)w.groupId='default';
 }
 if(!Array.isArray(value.groups)||value.groups.some(g=>typeof g.id!=='string'||typeof g.name!=='string'))throw Error('工作区格式无效');
 for(const w of value.workspaces){
  if(!value.groups.some(g=>g.id===w.groupId))throw Error('对话所属工作区不存在');
  if(w.precision!==undefined&&!['auto','native','bf16'].includes(w.precision))throw Error('加载精度无效');
  w.engine??='qwen_image21';w.model_file??='';
  if(!['qwen_image21','krea2'].includes(w.engine)||typeof w.model_file!=='string'||w.model_file.length>4096)throw Error('模型设置无效');
  w.lora??='';w.lora_strength??=0.8;
  if(typeof w.lora!=='string'||w.lora.length>4096||!Number.isFinite(w.lora_strength)||w.lora_strength<0||w.lora_strength>2)throw Error('LoRA 设置无效');
  if(w.loras!==undefined&&(!Array.isArray(w.loras)||w.loras.some(a=>!a||typeof a.path!=='string'||!a.path||a.path.length>4096||!Number.isFinite(a.strength)||a.strength<0||a.strength>2||(a.trigger!==undefined&&(typeof a.trigger!=='string'||a.trigger.length>2048)))))throw Error('LoRA 列表格式错误');
  if(typeof w.id!=='string'||typeof w.name!=='string'||typeof w.prompt!=='string'||!/^\d+x\d+$/.test(w.size)||!Array.isArray(w.turns)||!Array.isArray(w.materials)||w.materials.length>10||!Number.isInteger(w.steps)||w.steps<1||w.steps>80||!Number.isFinite(w.cfg)||w.cfg<1||w.cfg>10||!Number.isInteger(w.seed)||w.seed< -1||w.seed>4294967295)throw Error('对话记录格式不兼容');
  for(const m of w.materials)if(typeof m.id!=='string'||typeof m.name!=='string')throw Error('素材记录不完整');
  for(const t of w.turns)if(typeof t.id!=='string'||typeof t.prompt!=='string'||!Array.isArray(t.references))throw Error('对话消息不完整');
 }
 if(!value.workspaces.some(w=>w.id===value.active))value.active=value.workspaces[0].id;
 return value;
}
export function removeChat(store:ChatStore,id:string,group:boolean):ChatStore{
 const groups=group?store.groups.filter(g=>g.id!==id):store.groups;
 if(!groups.length)return initialChats();
 const current=store.workspaces.find(c=>c.id===store.active)!;
 const workspaces=store.workspaces.filter(c=>(group?c.groupId:c.id)!==id);
 if(!group&&!workspaces.some(c=>c.groupId===current.groupId))workspaces.unshift(newWorkspace(current.groupId));
 if(!workspaces.length)workspaces.push(newWorkspace(groups[0].id));
 const next=workspaces.find(c=>c.id===store.active)??workspaces.find(c=>c.groupId===current.groupId)??workspaces[0];
 return {groups,workspaces,active:next.id};
}

export function sampling(engine:Engine,path:string){
 const name=path.split(/[\\/]/).pop()?.toLowerCase()||'';
 if(engine==='krea2')return name.includes('raw')?{steps:52,cfg:3.5}:{steps:8,cfg:1};
 return {steps:name.includes('turbo')?8:25,cfg:1};
}

export type DragSource={kind:'chat'|'group';id:string};
export type DropTarget={groupId:string;position:'inside'|'before'|'after'};

export function moveSidebarItem(store:ChatStore,source:DragSource,target:DropTarget):ChatStore{
 const {groupId,position}=target;
 if(!store.groups.some(g=>g.id===groupId))return store;
 if(source.kind==='chat'){
  const chat=store.workspaces.find(c=>c.id===source.id);
  if(!chat||chat.groupId===groupId||position!=='inside')return store;
  const rest=store.workspaces.filter(c=>c.id!==chat.id);
  return {...store,workspaces:[{...chat,groupId},...rest]};
 }
 const group=store.groups.find(g=>g.id===source.id);
 if(!group||group.id===groupId||position==='inside')return store;
 const groups=store.groups.filter(g=>g.id!==group.id);
 const index=groups.findIndex(g=>g.id===groupId);
 groups.splice(index+(position==='after'?1:0),0,group);
 return {...store,groups};
}

export function removeTurnPart(workspace:ChatWorkspace,id:string,part:'prompt'|'result',request?:Partial<GenerationSettings>):ChatWorkspace{
 const w=part==='prompt'&&workspace.editingTurn?.id===id?restoreDraft(workspace):workspace;
 const turns=w.turns.flatMap((t):Turn[]=>{
  if(t.id!==id)return [t];
  if(part==='prompt'){
   if(t.resultDeleted)return [];
   return [{...t,promptDeleted:true,prompt:'',submittedPrompt:'',references:[],settings:undefined}];
  }
  if(t.promptDeleted)return [];
  const settings=generationSettings(historyDraft(t,w,request));
  return [{...t,resultDeleted:true,jobId:undefined,error:undefined,settings}];
 });
 return {...w,turns};
}

export function brushSize({width,height}:Material){
 const scale=Math.min(1,2048/Math.max(width,height),Math.sqrt(2097152/(width*height)));
 const align=(n:number)=>Math.max(256,Math.floor(n*scale/32)*32);
 return align(width)+'x'+align(height);
}
