import {RowMenu} from './RowMenu';
import {MaterialPreview} from './MaterialPreview';
import {GeneratedImage,RevealImage} from './GeneratedImage';
import {JobTime,type JobTiming} from './JobTime';
import {adapters} from './LoraList';
import {Select} from '@local-ai/ui';
import {useEffect,useRef,useState,type DragEvent,type KeyboardEvent} from 'react';
import {Button,Dialog,Toast} from '@local-ai/ui';
import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {modelPreferences} from './modelPreferences';
import {createReadyConfigurationLoader} from './configurationPersistence';
import {Trash2,Pencil,RotateCw,Download,Info,ImagePlus,Palette,Plus,Send,Settings,X} from 'lucide-react';
import {api,connect,request,upload} from './api';
import {TitleBar} from './TitleBar';
import {SaveGeneratedImageDialog} from './SaveGeneratedImageDialog';
import {ImageSettings} from './ImageSettings';
import {ChatSettingsPanel} from './ChatSettingsPanel';
import {ChatWorkspaceItem} from './ChatWorkspaceItem';
import {type Result} from './ModelConfiguration';
import {editorId} from './editorEnvironment';
import {brushSize,removeTurnPart,historyDraft,editTurn,restoreDraft,generationSettings,type GenerationSettings,moveSidebarItem,type DragSource,type DropTarget,sampling,removeChat,chatStorageKey,initialChats,materialName,newWorkspace,parseChats,resolvePrompt,type ChatStore,type ChatWorkspace,type Material,type Turn} from './chat';
import '../../../packages/ui/src/styles.css';
import './style.css';
import './chat.css';

type Job=JobTiming & {file?:string|null;request?:Partial<GenerationSettings> & {output_size?:[number,number]};id:string;status:string;progress:number;error?:string};
const sizes=[['1024x1024','1:1 · 1024 × 1024'],['1216x832','3:2 · 1216 × 832'],['832x1216','2:3 · 832 × 1216'],['1344x768','16:9 · 1344 × 768'],['768x1344','9:16 · 768 × 1344'],['2048x1024','2:1 · 2048 × 1024']];
const statusText:Record<string,string>={queued:'排队中',running:'正在生成',completed:'已完成',failed:'生成失败',cancelled:'已取消'};
function AssetImage({path,alt,onError,result,paint}:{paint:import('./BrushEditor').Paint;result:Job;path:string;alt:string;onError:(e:unknown)=>void}){
 const [url,setUrl]=useState('');
 useEffect(()=>{let gone=false,objectUrl='';void request(path).then(r=>r.blob()).then(blob=>{if(!gone){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);}}).catch(e=>{if(!gone)onError(e);});return()=>{gone=true;if(objectUrl)URL.revokeObjectURL(objectUrl);};},[path]);
 if(url)return <GeneratedImage paint={paint} src={url} alt={alt} file={result.file} onError={onError}/>;
 return <span className="chat-image-loading">图片加载中…</span>;
}
export function ImageChat({onCanvas}:{onCanvas:()=>void}){
 const [loadError]=useState<{text:string}>(()=>({text:''}));
 const [store,setStore]=useState<ChatStore>(()=>{try{const raw=localStorage.getItem(chatStorageKey);return raw?parseChats(raw):initialChats();}catch{loadError.text='无法读取已保存对话，原记录已保留。请检查浏览器存储。';return initialChats();}});
 const current=useRef(store);current.current=store;
 const w=store.workspaces.find(item=>item.id===store.active)!;
 const [connected,setConnected]=useState(false),[config,setConfig]=useState<Result|null>(()=>modelPreferences.cached()),[settings,setSettings]=useState(false),[token,setToken]=useState(''),[message,setMessage]=useState(loadError.text),[busy,setBusy]=useState(false),[dragging,setDragging]=useState(false),[jobs,setJobs]=useState<Record<string,Job>>({});
 const [saveJob,setSaveJob]=useState<string|null>(null);
 const [removal,setRemoval]=useState<{turn:Turn;part:'prompt'|'result'}|null>(null);
 const [removeError,setRemoveError]=useState('');
 const [deleting,setDeleting]=useState<{id:string;name:string;group:boolean}|null>(null),[mention,setMention]=useState<{start:number;end:number;query:string;index:number}|null>(null);
 const lock=useRef(false),file=useRef<HTMLInputElement>(null),input=useRef<HTMLTextAreaElement>(null),historyRef=useRef<HTMLDivElement>(null);
 const notify=(e:unknown)=>setMessage(e instanceof Error?e.message:String(e));
 function update(id:string,fn:(value:ChatWorkspace)=>ChatWorkspace){setStore(old=>({...old,workspaces:old.workspaces.map(item=>item.id===id?fn(item):item)}));}
 const editingMask=w.editingTurn&&w.turns.find(t=>t.id===w.editingTurn?.id)?.mask;
 const patch=(values:Partial<ChatWorkspace>)=>update(w.id,old=>({...old,...values}));
 useEffect(()=>{if(loadError.text)return;try{localStorage.setItem(chatStorageKey,JSON.stringify(store));}catch{setMessage('对话保存失败：本机存储空间不足或不可用，请勿关闭窗口。');}},[store]);
 useEffect(()=>{let gone=false,polling=false;const configuration=createReadyConfigurationLoader(()=>modelPreferences.load());async function tick(){if(polling)return;polling=true;try{await connect();const list=await api<Job[]>('/v1/jobs');const map=Object.fromEntries(list.map(j=>[j.id,j]));const missing=current.current.workspaces.flatMap(item=>item.turns).map(t=>t.jobId).filter((id):id is string=>!!id&&!map[id]);await Promise.all([...new Set(missing)].map(async id=>{try{map[id]=await api<Job>(`/v1/jobs/${id}`);}catch{map[id]={id,status:'failed',progress:0,error:'任务记录不可用，请重新发送'};}}));if(!gone){setJobs(map);setConnected(true);}try{const loaded=await configuration.loadIfNeeded();if(loaded&&!gone)setConfig(loaded);}catch(e){if(!gone)notify('模型配置暂未就绪，正在自动重试：'+(e instanceof Error?e.message:String(e)));}}catch{configuration.reset();if(!gone)setConnected(false);}finally{polling=false;}}void tick();const timer=setInterval(tick,2500);return()=>{gone=true;clearInterval(timer);};},[]);
 useEffect(()=>{
  const persist=()=>{if(!loadError.text)localStorage.setItem(chatStorageKey,JSON.stringify(current.current));};
  const unload=()=>{try{persist();}catch(e){notify(e);}};
  window.addEventListener('pagehide',unload);window.addEventListener('beforeunload',unload);
  let disposed=false,closing=false,unlisten:(()=>void)|undefined;
  if(isTauri())void getCurrentWindow().onCloseRequested(async event=>{event.preventDefault();if(closing)return;closing=true;try{persist();await modelPreferences.flush();await getCurrentWindow().destroy();}catch(e){closing=false;notify('退出前保存失败，请重试：'+(e instanceof Error?e.message:String(e)));}}).then(fn=>{if(disposed)fn();else unlisten=fn;}).catch(notify);
  return()=>{disposed=true;unlisten?.();window.removeEventListener('pagehide',unload);window.removeEventListener('beforeunload',unload);unload();};
 },[]);
 useEffect(()=>{if(w.model_file||!config?.catalog)return;const models=config.catalog[w.engine],preferred=w.engine==='krea2'?config.config.krea2_model:config.config.model;const selected=models.find(m=>m.path===preferred)||models[0];if(selected)patch({model_file:selected.path,...(!w.turns.length&&w.cfg===1&&w.steps===(w.engine==='krea2'?8:25)?sampling(w.engine,selected.path):{})});},[w.id,w.engine,w.model_file,config]);
 const awaitingImage=useRef(new Set<string>());
 function scrollToBottom(){
  const history=historyRef.current;
  if(history)history.scrollTop=history.scrollHeight;
 }
 useEffect(()=>{awaitingImage.current.clear();},[w.id]);
 useEffect(scrollToBottom,[w.id,w.turns.length]);
 useEffect(()=>{
  const pending=awaitingImage.current;
  const visible=new Set<string>();
  for(const turn of w.turns){
   if(!turn.jobId||turn.resultDeleted)continue;
   const job=jobs[turn.jobId];
   if(!job)continue;
   visible.add(job.id);
   if(job.status==='queued'||job.status==='running')pending.add(job.id);
   else if(job.status!=='completed')pending.delete(job.id);
  }
  for(const id of pending)if(!visible.has(id))pending.delete(id);
 },[w.turns,jobs]);
 useEffect(()=>setMention(null),[w.id]);
 async function openSettings(){setSettings(true);try{setConfig(await modelPreferences.load());}catch(e){notify(e);}}
 const [collapsed,setCollapsed]=useState<string[]>([]);
 const [editing,setEditing]=useState<{id?:string;name:string;chat?:boolean}|null>(null);
 const dragSource=useRef<DragSource|null>(null);
 const [dropTarget,setDropTarget]=useState<DropTarget|null>(null);
 function startDrag(e:DragEvent,source:DragSource){
  dragSource.current=source;
  e.dataTransfer.effectAllowed='move';
  e.dataTransfer.setData('application/x-image-sidebar',source.id);
 }
 function overGroup(e:DragEvent,groupId:string){
  const source=dragSource.current;
  if(!source)return;
  const from=source.kind==='group'?source.id:store.workspaces.find(c=>c.id===source.id)?.groupId;
  if(from===groupId){setDropTarget(null);return;}
  e.preventDefault();
  e.dataTransfer.dropEffect='move';
  const rect=e.currentTarget.getBoundingClientRect();
  const position=source.kind==='chat'?'inside':e.clientY<rect.top+rect.height/2?'before':'after';
  setDropTarget({groupId,position});
 }
 function endDrag(){
  dragSource.current=null;
  setDropTarget(null);
 }
 function dropItem(e:DragEvent){
  const source=dragSource.current;
  if(!source)return;
  e.preventDefault();
  if(dropTarget){
   setStore(old=>moveSidebarItem(old,source,dropTarget));
   if(source.kind==='chat')setCollapsed(ids=>ids.filter(id=>id!==dropTarget.groupId));
  }
  endDrag();
 }
 function create(groupId=w.groupId){
  const next=newWorkspace(groupId);
  setCollapsed(ids=>ids.filter(id=>id!==groupId));
  setStore(old=>({...old,active:next.id,workspaces:[next,...old.workspaces]}));
 }
 function saveName(){
  const name=editing?.name.trim();
  if(!name||!editing)return;
  if(editing.chat&&editing.id){
   update(editing.id,old=>({...old,name}));
  }else if(editing.id){
   setStore(old=>({...old,groups:old.groups.map(g=>g.id===editing.id?{...g,name}:g)}));
  }else{
   const id=crypto.randomUUID();
   setStore(old=>({...old,groups:[{id,name},...old.groups]}));
   create(id);
  }
  setEditing(null);
 }
 async function addFiles(files:File[]){if(lock.current||editingMask)return;const id=w.id,materials=[...w.materials];lock.current=true;setBusy(true);try{for(const f of files){if(materials.length>=10)throw Error('每个对话最多添加 10 个素材');if(!/\.(png|jpe?g|webp)$/i.test(f.name))throw Error('请添加 PNG、JPEG 或 WebP 图片');if(f.size>32*1024*1024)throw Error('单张图片不能超过 32 MB');const uploaded=await upload(f,f.name);const material={...uploaded,name:materialName(f.name,materials)};update(id,old=>({...old,materials:[...old.materials,material]}));materials.push(material);}}catch(e){notify(e);}finally{lock.current=false;setBusy(false);}}
 function confirmRemoval(turn:Turn,part:'prompt'|'result'){
  setRemoveError('');
  setRemoval({turn,part});
 }
 async function removePart(){
  if(!removal||lock.current)return;
  const {turn,part}=removal;
  const jobId=turn.jobId;
  const request=jobId?jobs[jobId]?.request:undefined;
  lock.current=true;
  setBusy(true);
  try{
   if(part==='result'&&jobId){
    await api('/v1/jobs/'+jobId,{method:'DELETE'});
    setJobs(old=>{const copy={...old};delete copy[jobId];return copy;});
   }
   update(w.id,old=>removeTurnPart(old,turn.id,part,request));
   setRemoval(null);
  }catch(e){setRemoveError(e instanceof Error?e.message:String(e));}
  finally{lock.current=false;setBusy(false);}
 }
 function beginEdit(t:Turn,job?:Job){
  update(w.id,old=>editTurn(old,t,job?.request));
  setMention(null);
  requestAnimationFrame(()=>{
   input.current?.focus();
   input.current?.setSelectionRange(t.prompt.length,t.prompt.length);
  });
 }
 async function paintImage(base:Material|string,maskBlob:Blob,prompt:string){
  if(lock.current||!connected)throw Error('服务繁忙或未连接，请稍后重试');
  const material=typeof base==='string'
   ?{...await api<Material>('/v1/jobs/'+base+'/reference',{method:'POST'}),name:'原图'}
   :base;
  const mask=await upload(maskBlob,'mask.png');
  await send(undefined,{material,mask:mask.id,prompt});
 }
 async function send(previous?:Turn,paint?:{material:Material;mask:string;prompt:string}){
  const request=previous?.jobId?jobs[previous.jobId]?.request:undefined;
  const editing=w.turns.find(t=>t.id===w.editingTurn?.id);
  const mask=paint?paint.mask:previous?previous.mask:editing?.mask;
  const source=paint?{...w,prompt:paint.prompt,materials:[paint.material],size:brushSize(paint.material)}
   :previous?historyDraft(previous,w,request):w;
  if(lock.current||!source.prompt.trim())return;
  const id=w.id,turnId=crypto.randomUUID();
  lock.current=true;
  setBusy(true);
  try{
   const base=paint?.material??(previous??editing)?.references[0];
   if(mask&&!base)throw Error('局部修改缺少原图');
   const resolved=mask&&base?{prompt:source.prompt,references:[base]}:resolvePrompt(source.prompt,source.materials,source.engine);
   const [width,height]=source.size.split('x').map(Number);
   const turn:Turn={
    id:turnId,mask,prompt:source.prompt,submittedPrompt:resolved.prompt,references:resolved.references,
    created:Date.now(),width,height,engine:source.engine,settings:generationSettings(source),
    model:source.model_file||(source.engine==='krea2'?config?.config.krea2_model:config?.config.model)||source.engine
   };
   update(id,old=>{
    const draft=previous||paint?old:old.editingTurn?restoreDraft(old):{...old,prompt:''};
    const name=!old.turns.length&&old.name==='新对话'?source.prompt.slice(0,28):old.name;
    return {...draft,name,turns:[...old.turns,turn]};
   });
   const job=await api<Job>('/v1/jobs',{method:'POST',body:JSON.stringify({
    engine:source.engine,model_file:source.model_file,original_prompt:source.prompt,
    mask,mode:mask?'brush':resolved.references.length>1?'multi':resolved.references.length?'continue':'text',
    prompt:resolved.prompt,references:resolved.references.map(m=>m.id),width,height,
    precision:source.precision??'auto',steps:source.steps,cfg:source.cfg,seed:source.seed,loras:adapters(source)
   })});
   setJobs(old=>({...old,[job.id]:job}));
   update(id,old=>({...old,turns:old.turns.map(t=>t.id===turnId?{...t,jobId:job.id}:t)}));
  }catch(e){
   update(id,old=>({...old,turns:old.turns.map(t=>t.id===turnId?{...t,error:e instanceof Error?e.message:String(e)}:t)}));
   notify(e);
  }finally{lock.current=false;setBusy(false);}
 }
 async function reuse(jobId:string){if(lock.current)return;lock.current=true;setBusy(true);const id=w.id;try{if(w.materials.length>=10)throw Error('每个对话最多添加 10 个素材');const material=await api<Material>(`/v1/jobs/${jobId}/reference`,{method:'POST'});update(id,old=>({...old,materials:[...old.materials,{...material,name:materialName('生成图',old.materials)}]}));}catch(e){notify(e);}finally{lock.current=false;setBusy(false);}}
 const matches=mention?w.materials.filter(m=>m.name.includes(mention.query)):[];
 const selectedIndex=Math.min(mention?.index??0,matches.length-1);
 const selectedOption=useRef<HTMLButtonElement>(null);
 useEffect(()=>{
  selectedOption.current?.scrollIntoView({block:'nearest'});
 },[selectedIndex,mention?.query]);
 function handlePromptKey(e:KeyboardEvent<HTMLTextAreaElement>){
  if(e.nativeEvent.isComposing||e.keyCode===229)return;
  if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){
   e.preventDefault();
   if(connected&&!busy){setMention(null);void send();}
   return;
  }
  if(!mention)return;
  if(e.key==='Escape'){
   e.preventDefault();
   setMention(null);
   return;
  }
  if(e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||!matches.length)return;
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
   e.preventDefault();
   const step=e.key==='ArrowDown'?1:-1;
   setMention({...mention,index:(selectedIndex+step+matches.length)%matches.length});
  }else if(e.key==='Enter'){
   e.preventDefault();
   chooseMention(matches[selectedIndex].name);
  }
 }
 function chooseMention(name:string){if(!mention)return;const prompt=w.prompt.slice(0,mention.start)+'@'+name+' '+w.prompt.slice(mention.end),cursor=mention.start+name.length+2;patch({prompt});setMention(null);requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(cursor,cursor);});}
 return <div className="chat-app">
  <TitleBar connected={connected} notify={notify}>
   <Button role="menuitem" onClick={()=>create()} disabled={busy}><Plus size={16}/>新建对话</Button><Button role="menuitem" disabled={busy} onClick={onCanvas}><Palette size={16}/>切换到画布模式</Button><Button role="menuitem" onClick={()=>void openSettings()}><Settings size={16}/>设置</Button>
  </TitleBar>
  <div className="chat-layout"><aside className="chat-sidebar">
   <Button variant="primary" disabled={busy} onClick={()=>setEditing({name:''})}><Plus size={16}/>新建工作区</Button>
   <nav aria-label="工作区" onDragEnd={endDrag} onDrop={dropItem}
    onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDropTarget(null);}}>{store.groups.map(group=><ChatWorkspaceItem key={group.id} group={group}
    onStart={startDrag} onOver={overGroup} position={dropTarget?.groupId===group.id?dropTarget.position:undefined}
    chats={store.workspaces.filter(c=>c.groupId===group.id)} active={w.id} disabled={busy}
    expanded={!collapsed.includes(group.id)}
    onToggle={()=>setCollapsed(ids=>ids.includes(group.id)?ids.filter(id=>id!==group.id):[...ids,group.id])}
    onRenameChat={(id,name)=>setEditing({id,name,chat:true})} onRename={()=>setEditing(group)} onCreate={()=>create(group.id)}
    onSelect={active=>setStore(old=>({...old,active}))} onDelete={setDeleting}/>)}</nav>
   <div className="chat-sidebar-bottom"><Button disabled={busy} onClick={onCanvas}><Palette size={16}/>画布编辑器</Button></div></aside>
  <main className="chat-main"><div className="chat-heading"><div><span>图片创作 / 对话模式</span><input aria-label="对话标题" maxLength={100} value={w.name} onChange={e=>patch({name:e.target.value})}/></div></div>
   <div ref={historyRef} className="chat-history" role="log" aria-label="对话记录">{!w.turns.length&&<div className="chat-empty"><div className="chat-empty-icon"><ImagePlus size={30}/></div><h1>从一个想法开始创作</h1><p>描述你想要的画面，或拖入图片继续编辑。<br/>输入 @ 引用素材，让每个细节更明确。</p>{['柔和晨光中的森林小屋，水彩插画','极简风格的香水产品摄影，柔和侧光'].map(text=><button key={text} onClick={()=>patch({prompt:text})}>{text}</button>)}</div>}
   {w.turns.map(t=>{const job=t.jobId?jobs[t.jobId]:undefined;return <article className="chat-turn" key={t.id}>{!t.promptDeleted&&<div className="chat-user"><div className="chat-turn-label">你 <time>{new Date(t.created).toLocaleString()}</time>
    <RowMenu kind="提示词" name={new Date(t.created).toLocaleString()} disabled={busy} onDelete={()=>confirmRemoval(t,'prompt')}/>
   </div><p>{t.prompt}</p>{!!t.references.length&&<div className="chat-turn-refs">{t.references.map(m=><MaterialPreview paint={(mask,prompt)=>paintImage(m,mask,prompt)} key={m.id} material={m} connected={connected} onError={notify}/>)}</div>}
   <div className="turn-actions">
    <Button disabled={busy||!!w.editingTurn} onClick={()=>beginEdit(t,job)} title="编辑提示词、素材和生成参数"><Pencil size={14}/>编辑</Button>
    <Button disabled={busy||!connected||!!(t.jobId&&!job)||job?.status==='queued'||job?.status==='running'}
     title="沿用这条记录的提示词、素材和参数生成新图" onClick={()=>void send(t)}><RotateCw size={14}/>再次生成</Button>
   </div>
   </div>}{!t.resultDeleted&&<div className="chat-assistant"><div className="chat-turn-label"><span className="chat-ai-dot"/>LOCAL AI IMAGE <small>{t.mask?'局部修改 · '+(t.references[0]?.width??t.width)+' × '+(t.references[0]?.height??t.height):job?.request?.output_size?'局部换脸 · '+job.request.output_size.join(' × '):t.width+' × '+t.height}</small>{job&&<JobTime job={job}/>}
   </div>{job?.status==='completed'?<div className="chat-output" onLoadCapture={()=>{
    // Wait for the thumbnail's actual height, without jumping on old lazy-loaded images.
    if(awaitingImage.current.delete(job.id)||t===w.turns.at(-1))scrollToBottom();
   }}><AssetImage paint={(mask,prompt)=>paintImage(job.id,mask,prompt)} result={job} path={`/v1/jobs/${job.id}/image`} alt={t.prompt||'生成图片'} onError={notify}/></div>:<div className="chat-job-state" role="status"><p>{t.error||job?.error||statusText[job?.status||'']||(t.jobId?'正在同步任务…':busy?'正在提交…':'提交未完成，请重新使用提示词发送')}</p>{job?.status==='running'&&<><progress max={100} value={job.progress}/> {job.progress}%</>} {job&&['queued','running'].includes(job.status)&&<Button onClick={()=>void api<Job>(`/v1/jobs/${job.id}/cancel`,{method:'POST'}).then(value=>setJobs(old=>({...old,[value.id]:value}))).catch(notify)}>取消生成</Button>}</div>}
   {job?.status!=='running'&&job?.status!=='queued'&&(!t.jobId||job)&&<div className="chat-result-actions">
    {job?.status==='completed'&&<>
    <button type="button" aria-label="下载原图" onClick={()=>setSaveJob(job.id)}><Download size={16}/></button>
    <RevealImage file={job.file} onError={notify}/>
    <button type="button" aria-label="添加到素材" disabled={busy} onClick={()=>void reuse(job.id)}><ImagePlus size={16}/></button>
    </>}
    <button type="button" aria-label="删除生成内容" className="chat-delete-action" disabled={busy||!!(t.jobId&&!connected)}
     onClick={()=>confirmRemoval(t,'result')}><Trash2 size={16}/></button>
   </div>}
   </div>}</article>;})}</div>
   <form className={'chat-composer '+(dragging?'dragging':'')} onSubmit={e=>{e.preventDefault();void send();}} onDragOver={e=>{e.preventDefault();setDragging(true);}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false);}} onDrop={e=>{e.preventDefault();setDragging(false);void addFiles(Array.from(e.dataTransfer.files));}}>
    {w.editingTurn&&<div className="turn-editing">{editingMask?'局部修改 · 沿用原图和涂抹区域':'正在编辑历史提示词，生成后会新增一条记录'}
     <button type="button" disabled={busy} onClick={()=>{update(w.id,restoreDraft);setMention(null);}}>取消编辑</button>
    </div>}
    {!!w.materials.length&&<div className="chat-materials">{w.materials.map(m=><div className="chat-material" key={m.id}><MaterialPreview paint={(mask,prompt)=>paintImage(m,mask,prompt)} material={m} connected={connected} onError={notify}
     onInsert={()=>{patch({prompt:w.prompt+` @${m.name} `});input.current?.focus();}}/><button type="button" disabled={busy||!!editingMask} aria-label={`移除素材 ${m.name}`} onClick={()=>patch({materials:w.materials.filter(item=>item.id!==m.id)})}><X size={13}/></button></div>)}</div>}
    <div className="chat-input-wrap">
     <textarea ref={input} aria-label="图片提示词" maxLength={12000} rows={2} value={w.prompt}
      aria-autocomplete="list" aria-controls={mention?'chat-mentions':undefined}
      aria-activedescendant={selectedIndex>=0?'chat-option-'+selectedIndex:undefined}
      placeholder="描述画面，拖入图片作为素材，输入 @ 引用…"
      onChange={e=>{
       patch({prompt:e.target.value});
       const cursor=e.target.selectionStart,match=e.target.value.slice(0,cursor).match(/@([\p{L}\p{N}_-]*)$/u);
       setMention(match?{start:cursor-match[0].length,end:cursor,query:match[1],index:0}:null);
      }}
      onKeyDown={handlePromptKey}
      onSelect={e=>{
       if(mention&&(e.currentTarget.selectionStart!==mention.end||e.currentTarget.selectionEnd!==mention.end))setMention(null);
      }}/>
     {mention&&<div className="chat-mentions" id="chat-mentions" role="listbox" aria-label="选择引用素材">
      {matches.map((m,i)=><button type="button" role="option" tabIndex={-1} key={m.id} id={'chat-option-'+i}
       ref={i===selectedIndex?selectedOption:null} aria-selected={i===selectedIndex}
       onMouseDown={e=>e.preventDefault()} onClick={()=>chooseMention(m.name)}>@{m.name}</button>)}
      {!matches.length&&<span>没有匹配素材，请先添加图片</span>}
     </div>}
    </div>
    <div className="chat-controls"><button type="button" className="chat-add" title="添加图片素材" aria-label="添加图片素材" disabled={busy||!connected||!!editingMask} onClick={()=>file.current?.click()}><Plus size={20}/></button><label>尺寸<Select value={w.size} onChange={e=>patch({size:e.target.value})}>{sizes.map(([value,label])=><option key={value} value={value}>{label}</option>)}</Select></label><button type="button" className="chat-info" aria-label="生成快捷键与素材说明"><Info size={15}/><span role="tooltip">Ctrl / ⌘ + Enter 生成 · @ 引用素材<br/>{dragging?'松开即可添加图片素材':!connected?'服务未连接，请在设置中检查连接':'拖入图片即可添加素材'}</span></button><Button type="submit" variant="primary" disabled={busy||!connected||!w.prompt.trim()}><Send size={16}/>{busy?'处理中…':'生成图片'}</Button></div>
   </form>
  </main><ChatSettingsPanel workspace={w} append={text=>{
    const prompt=[w.prompt.trimEnd(),text].filter(Boolean).join('\n');
    if(prompt.length>12000){notify('提示词不能超过 12000 字');return;}
    patch({prompt});setMention(null);input.current?.focus();
   }} patch={patch} config={config}/></div>
  <input ref={file} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" onChange={e=>{void addFiles(Array.from(e.target.files||[]));e.target.value='';}}/>
  {saveJob&&<SaveGeneratedImageDialog jobId={saveJob} onClose={()=>setSaveJob(null)}/>}
  {settings&&<Dialog title="模型与服务" onClose={()=>setSettings(false)}><ImageSettings config={config} onSaved={setConfig} token={token} setToken={setToken} notify={notify} onConnect={()=>{sessionStorage.setItem(`${editorId}-token`,token);void connect().then(()=>modelPreferences.load()).then(setConfig).catch(notify);}}/></Dialog>}
  {editing&&<Dialog title={editing.chat?'重命名对话':editing.id?'重命名工作区':'新建工作区'} onClose={()=>setEditing(null)} footer={<Button variant="primary" disabled={!editing.name.trim()} onClick={saveName}>确定</Button>}>
   <input autoFocus onFocus={e=>e.target.select()} aria-label={editing.chat?'对话名称':'工作区名称'} placeholder={editing.chat?'对话名称':'工作区名称'} maxLength={100} value={editing.name} onChange={e=>setEditing({...editing,name:e.target.value})} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)saveName();}}/>
  </Dialog>}
  {removal&&<Dialog title={removal.part==='prompt'?'删除提示词':'删除生成内容'} onClose={()=>{if(!busy)setRemoval(null);}} footer={<>
   <Button disabled={busy} onClick={()=>setRemoval(null)}>取消</Button>
   <Button disabled={busy} className="chat-delete-confirm" onClick={()=>void removePart()}>{busy?'正在删除…':'确认删除'}</Button>
  </>}>
   <p>{removal.part==='prompt'?'仅移除本条提示词和素材引用，保留 AI 回复、生成原图及其元数据。':'仅删除本条 AI 回复，生成图片及其任务目录将移入系统回收站。提示词、上传素材和已下载的副本不受影响。'}</p>
   {removeError&&<p role="alert" className="chat-delete-action">{removeError}</p>}
  </Dialog>}
  {deleting&&<Dialog title={deleting.group?'删除工作区':'删除对话'} onClose={()=>setDeleting(null)} footer={<>
   <Button onClick={()=>setDeleting(null)}>保留</Button>
   <Button className="chat-delete-confirm" onClick={()=>{
    setStore(removeChat(store,deleting.id,deleting.group));
    setDeleting(null);
   }}>确认删除</Button></>}>
   <p>删除「{deleting.name}」{deleting.group?'及其全部对话':''}？此操作无法撤销。已提交的生成任务会继续运行。</p>
  </Dialog>}
  {message&&<Toast close={()=>setMessage('')}>{message}</Toast>}
 </div>;
}
