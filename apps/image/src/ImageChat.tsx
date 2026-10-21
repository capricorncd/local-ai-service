import {useEffect,useRef,useState} from 'react';
import {Button,Dialog,Toast} from '@local-ai/ui';
import {isTauri} from '@tauri-apps/api/core';
import {getCurrentWindow} from '@tauri-apps/api/window';
import {modelPreferences} from './modelPreferences';
import {createReadyConfigurationLoader} from './configurationPersistence';
import {Download,ImagePlus,Palette,Plus,Send,Settings,X} from 'lucide-react';
import {api,connect,request,upload} from './api';
import {TitleBar} from './TitleBar';
import {SaveGeneratedImageDialog} from './SaveGeneratedImageDialog';
import {ImageSettings} from './ImageSettings';
import {ChatSettingsPanel} from './ChatSettingsPanel';
import {ChatWorkspaceItem} from './ChatWorkspaceItem';
import {type Result} from './ModelConfiguration';
import {editorId} from './editorEnvironment';
import {chatStorageKey,initialChats,materialName,newWorkspace,parseChats,resolvePrompt,type ChatStore,type ChatWorkspace,type Material,type Turn} from './chat';
import '../../../packages/ui/src/styles.css';
import './style.css';
import './chat.css';

type Job={id:string;status:string;progress:number;error?:string};
const sizes=[['1024x1024','1:1 · 1024 × 1024'],['1216x832','3:2 · 1216 × 832'],['832x1216','2:3 · 832 × 1216'],['1344x768','16:9 · 1344 × 768'],['768x1344','9:16 · 768 × 1344'],['2048x1024','2:1 · 2048 × 1024']];
const statusText:Record<string,string>={queued:'排队中',running:'正在生成',completed:'已完成',failed:'生成失败',cancelled:'已取消'};
function AssetImage({path,alt,onError,enabled=true}:{path:string;alt:string;onError:(e:unknown)=>void;enabled?:boolean}){
 const [url,setUrl]=useState('');
 useEffect(()=>{if(!enabled)return;let gone=false,objectUrl='';void request(path).then(r=>r.blob()).then(blob=>{if(!gone){objectUrl=URL.createObjectURL(blob);setUrl(objectUrl);}}).catch(e=>{if(!gone)onError(e);});return()=>{gone=true;if(objectUrl)URL.revokeObjectURL(objectUrl);};},[path,enabled]);
 return url?<img src={url} alt={alt} loading="lazy"/>:<span className="chat-image-loading">图片加载中…</span>;
}
export function ImageChat({onCanvas}:{onCanvas:()=>void}){
 const [loadError]=useState<{text:string}>(()=>({text:''}));
 const [store,setStore]=useState<ChatStore>(()=>{try{const raw=localStorage.getItem(chatStorageKey);return raw?parseChats(raw):initialChats();}catch{loadError.text='无法读取已保存对话，原记录已保留。请检查浏览器存储。';return initialChats();}});
 const current=useRef(store);current.current=store;
 const w=store.workspaces.find(item=>item.id===store.active)!;
 const [connected,setConnected]=useState(false),[config,setConfig]=useState<Result|null>(()=>modelPreferences.cached()),[settings,setSettings]=useState(false),[token,setToken]=useState(''),[message,setMessage]=useState(loadError.text),[busy,setBusy]=useState(false),[dragging,setDragging]=useState(false),[jobs,setJobs]=useState<Record<string,Job>>({});
 const [saveJob,setSaveJob]=useState<string|null>(null);
 const [deleting,setDeleting]=useState<string|null>(null),[mention,setMention]=useState<{start:number;end:number;query:string}|null>(null);
 const lock=useRef(false),file=useRef<HTMLInputElement>(null),input=useRef<HTMLTextAreaElement>(null),end=useRef<HTMLDivElement>(null);
 const notify=(e:unknown)=>setMessage(e instanceof Error?e.message:String(e));
 function update(id:string,fn:(value:ChatWorkspace)=>ChatWorkspace){setStore(old=>({...old,workspaces:old.workspaces.map(item=>item.id===id?fn(item):item)}));}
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
 useEffect(()=>{if(w.model_file||!config?.catalog)return;const models=config.catalog[w.engine],preferred=w.engine==='krea2'?config.config.krea2_model:config.config.model;const selected=models.find(m=>m.path===preferred)||models[0];if(selected)patch({model_file:selected.path});},[w.id,w.engine,w.model_file,config]);
 useEffect(()=>{end.current?.scrollIntoView({block:'end'});},[w.id,w.turns.length]);
 useEffect(()=>setMention(null),[w.id]);
 async function openSettings(){setSettings(true);try{setConfig(await modelPreferences.load());}catch(e){notify(e);}}
 function create(){const next=newWorkspace();setStore(old=>({active:next.id,workspaces:[next,...old.workspaces]}));}
 async function addFiles(files:File[]){if(lock.current)return;const id=w.id,materials=[...w.materials];lock.current=true;setBusy(true);try{for(const f of files){if(materials.length>=10)throw Error('每个工作区最多添加 10 个素材');if(!/\.(png|jpe?g|webp)$/i.test(f.name))throw Error('请添加 PNG、JPEG 或 WebP 图片');if(f.size>32*1024*1024)throw Error('单张图片不能超过 32 MB');const uploaded=await upload(f,f.name);const material={...uploaded,name:materialName(f.name,materials)};update(id,old=>({...old,materials:[...old.materials,material]}));materials.push(material);}}catch(e){notify(e);}finally{lock.current=false;setBusy(false);}}
 async function send(){if(lock.current||!w.prompt.trim())return;const source=w,id=w.id;lock.current=true;setBusy(true);let turn:Turn|undefined;try{const resolved=resolvePrompt(source.prompt,source.materials);const [width,height]=source.size.split('x').map(Number);turn={id:crypto.randomUUID(),prompt:source.prompt,submittedPrompt:resolved.prompt,references:resolved.references,created:Date.now(),width,height,engine:source.engine,model:source.model_file||(source.engine==='krea2'?config?.config.krea2_model:config?.config.model)||source.engine};update(id,old=>({...old,prompt:'',name:old.turns.length?old.name:old.name==='新对话'?source.prompt.slice(0,28):old.name,turns:[...old.turns,turn!]}));const job=await api<Job>('/v1/jobs',{method:'POST',body:JSON.stringify({engine:source.engine,model_file:source.model_file,original_prompt:source.prompt,mode:resolved.references.length>1?'multi':resolved.references.length?'continue':'text',prompt:resolved.prompt,references:resolved.references.map(m=>m.id),width,height,steps:source.steps,cfg:source.cfg,seed:source.seed,lora:source.lora,lora_strength:source.lora_strength})});setJobs(old=>({...old,[job.id]:job}));update(id,old=>({...old,turns:old.turns.map(t=>t.id===turn!.id?{...t,jobId:job.id}:t)}));}catch(e){if(turn)update(id,old=>({...old,turns:old.turns.map(t=>t.id===turn!.id?{...t,error:e instanceof Error?e.message:String(e)}:t)}));notify(e);}finally{lock.current=false;setBusy(false);}}
 async function reuse(jobId:string){if(lock.current)return;lock.current=true;setBusy(true);const id=w.id;try{if(w.materials.length>=10)throw Error('每个工作区最多添加 10 个素材');const material=await api<Material>(`/v1/jobs/${jobId}/reference`,{method:'POST'});update(id,old=>({...old,materials:[...old.materials,{...material,name:materialName('生成图',old.materials)}]}));}catch(e){notify(e);}finally{lock.current=false;setBusy(false);}}
 function chooseMention(name:string){if(!mention)return;const prompt=w.prompt.slice(0,mention.start)+'@'+name+' '+w.prompt.slice(mention.end),cursor=mention.start+name.length+2;patch({prompt});setMention(null);requestAnimationFrame(()=>{input.current?.focus();input.current?.setSelectionRange(cursor,cursor);});}
 return <div className="chat-app">
  <TitleBar name={w.name} onNameChange={name=>patch({name:name.slice(0,100)})} connected={connected} notify={notify}>
   <Button role="menuitem" onClick={create} disabled={busy}><Plus size={16}/>新建对话</Button><Button role="menuitem" disabled={busy} onClick={onCanvas}><Palette size={16}/>切换到画布模式</Button><Button role="menuitem" onClick={()=>void openSettings()}><Settings size={16}/>设置</Button>
  </TitleBar>
  <div className="chat-layout"><aside className="chat-sidebar"><Button variant="primary" disabled={busy} onClick={create}><Plus size={17}/>新建对话</Button><p className="chat-sidebar-label">对话工作区 <span>{store.workspaces.length}</span></p><nav aria-label="对话工作区">{store.workspaces.map(item=><ChatWorkspaceItem key={item.id} workspace={item} active={item.id===w.id} disabled={busy} onSelect={()=>setStore(old=>({...old,active:item.id}))} onDelete={()=>setDeleting(item.id)}/>)}</nav><div className="chat-sidebar-bottom"><Button disabled={busy} onClick={onCanvas}><Palette size={16}/>画布编辑器</Button></div></aside>
  <main className="chat-main"><div className="chat-heading"><div><span>图片创作 / 对话模式</span><input aria-label="工作区名称" maxLength={100} value={w.name} onChange={e=>patch({name:e.target.value})}/></div></div>
   <div className="chat-history" role="log" aria-label="对话记录">{!w.turns.length&&<div className="chat-empty"><div className="chat-empty-icon"><ImagePlus size={30}/></div><h1>从一个想法开始创作</h1><p>描述你想要的画面，或拖入图片继续编辑。<br/>输入 @ 引用素材，让每个细节更明确。</p>{['柔和晨光中的森林小屋，水彩插画','极简风格的香水产品摄影，柔和侧光'].map(text=><button key={text} onClick={()=>patch({prompt:text})}>{text}</button>)}</div>}
   {w.turns.map(t=>{const job=t.jobId?jobs[t.jobId]:undefined;return <article className="chat-turn" key={t.id}><div className="chat-user"><div className="chat-turn-label">你 <time>{new Date(t.created).toLocaleString()}</time></div><p>{t.prompt}</p>{!!t.references.length&&<div className="chat-turn-refs">{t.references.map(m=><span key={m.id}>@{m.name}</span>)}</div>}</div><div className="chat-assistant"><div className="chat-turn-label"><span className="chat-ai-dot"/>LOCAL AI IMAGE <small>{t.width} × {t.height}</small></div>{job?.status==='completed'?<><div className="chat-output"><AssetImage path={`/v1/jobs/${job.id}/image`} alt={t.prompt} onError={notify}/></div><div className="chat-result-actions"><Button onClick={()=>setSaveJob(job.id)}><Download size={15}/>下载原图</Button><Button disabled={busy} onClick={()=>void reuse(job.id)}><ImagePlus size={15}/>添加到素材</Button></div></>:<div className="chat-job-state" role="status"><p>{t.error||job?.error||statusText[job?.status||'']||(t.jobId?'正在同步任务…':busy?'正在提交…':'提交未完成，请重新使用提示词发送')}</p>{job?.status==='running'&&<progress max={100} value={job.progress}/>} {job&&['queued','running'].includes(job.status)&&<Button onClick={()=>void api<Job>(`/v1/jobs/${job.id}/cancel`,{method:'POST'}).then(value=>setJobs(old=>({...old,[value.id]:value}))).catch(notify)}>取消生成</Button>}</div>}<Button disabled={busy} onClick={()=>{patch({prompt:t.prompt,materials:t.references});input.current?.focus();}}>使用此提示词及素材</Button></div></article>;})}<div ref={end}/></div>
   <form className={'chat-composer '+(dragging?'dragging':'')} onSubmit={e=>{e.preventDefault();void send();}} onDragOver={e=>{e.preventDefault();setDragging(true);}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false);}} onDrop={e=>{e.preventDefault();setDragging(false);void addFiles(Array.from(e.dataTransfer.files));}}>
    {!!w.materials.length&&<div className="chat-materials">{w.materials.map(m=><div className="chat-material" key={m.id}><AssetImage path={`/v1/images/${m.id}`} enabled={connected} alt={m.name} onError={notify}/><button type="button" title={`引用 @${m.name}`} onClick={()=>{patch({prompt:w.prompt+` @${m.name} `});input.current?.focus();}}>@{m.name}</button><button type="button" disabled={busy} aria-label={`移除素材 ${m.name}`} onClick={()=>patch({materials:w.materials.filter(item=>item.id!==m.id)})}><X size={13}/></button></div>)}</div>}
    <div className="chat-input-wrap"><textarea ref={input} aria-label="图片提示词" maxLength={12000} rows={2} value={w.prompt} placeholder="描述画面，拖入图片作为素材，输入 @ 引用…" onChange={e=>{patch({prompt:e.target.value});const cursor=e.target.selectionStart,match=e.target.value.slice(0,cursor).match(/@([\p{L}\p{N}_-]*)$/u);setMention(match?{start:cursor-match[0].length,end:cursor,query:match[1]}:null);}} onKeyDown={e=>{if(e.key==='Escape')setMention(null);if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){e.preventDefault();if(connected&&!busy)void send();}}}/>{mention&&<div className="chat-mentions" aria-label="选择引用素材">{w.materials.filter(m=>m.name.includes(mention.query)).map(m=><button type="button" key={m.id} onClick={()=>chooseMention(m.name)}>@{m.name}</button>)}{!w.materials.some(m=>m.name.includes(mention.query))&&<span>没有匹配素材，请先添加图片</span>}</div>}</div>
    <div className="chat-controls"><button type="button" className="chat-add" title="添加图片素材" aria-label="添加图片素材" disabled={busy||!connected} onClick={()=>file.current?.click()}><Plus size={20}/></button><label>尺寸<select value={w.size} onChange={e=>patch({size:e.target.value})}>{sizes.map(([value,label])=><option key={value} value={value}>{label}</option>)}</select></label><Button type="submit" variant="primary" disabled={busy||!connected||!w.prompt.trim()}><Send size={16}/>{busy?'处理中…':'生成图片'}</Button></div>
    <p className="chat-composer-hint">{dragging?'松开即可添加图片素材':!connected?'服务未连接，请在设置中检查连接':'Ctrl / ⌘ + Enter 生成 · @ 引用素材'}</p>
   </form>
  </main><ChatSettingsPanel workspace={w} patch={patch} config={config}/></div>
  <input ref={file} type="file" hidden multiple accept="image/png,image/jpeg,image/webp" onChange={e=>{void addFiles(Array.from(e.target.files||[]));e.target.value='';}}/>
  {saveJob&&<SaveGeneratedImageDialog jobId={saveJob} onClose={()=>setSaveJob(null)}/>}
  {settings&&<Dialog title="模型与服务" onClose={()=>setSettings(false)}><ImageSettings config={config} onSaved={setConfig} token={token} setToken={setToken} notify={notify} onConnect={()=>{sessionStorage.setItem(`${editorId}-token`,token);void connect().then(()=>modelPreferences.load()).then(setConfig).catch(notify);}}/></Dialog>}
  {deleting&&<Dialog title="删除工作区" onClose={()=>setDeleting(null)} footer={<><Button onClick={()=>setDeleting(null)}>保留</Button><Button className="chat-delete-confirm" onClick={()=>{setStore(old=>{const remaining=old.workspaces.filter(item=>item.id!==deleting);return remaining.length?{workspaces:remaining,active:remaining.some(item=>item.id===old.active)?old.active:remaining[0].id}:initialChats();});setDeleting(null);}}>删除工作区</Button></>}><p>删除「{store.workspaces.find(item=>item.id===deleting)?.name||'未命名对话'}」及其对话记录？已提交的生成任务会继续运行。</p></Dialog>}
  {message&&<Toast close={()=>setMessage('')}>{message}</Toast>}
 </div>;
}
