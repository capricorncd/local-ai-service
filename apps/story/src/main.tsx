import {CharacterSkills} from './CharacterSkills';
import {EpisodeList,reorderEpisodes} from './EpisodeList';
import {enableFullscreenShortcut} from './startupWindow';
import {initializeUIPreferences} from './uiPreferences';
import {AssetLibraryCard,AssetRating,EpisodeAssets,AssetTags} from './components';
import {ShotPromptPreview,type PromptPlan} from './ShotPromptPreview';
import {AutocompleteSelect,SplitDivider} from '@local-ai/ui';
import {ShotPresetField} from './ShotPresetField';
import {insertShot} from './insertShot';
import {EditableTitle} from '../../../packages/ui/src/EditableTitle';
import {ShotMoreMenu} from './ShotMoreMenu';
import {ScriptMoreMenu} from './ScriptMoreMenu';
import {confirmAction} from '../../../packages/ui/src/confirm';
import {ShotGallery,shotImages} from './ShotGallery';
import {InlineImageJob} from './InlineImageJob';
import {latestImageJob,isImagePending,applyFinishedShot} from './imageJobs';
import {mentionIds} from './mentionText';
import {ShotDuration} from './ShotDuration';
import {ReviewDialog} from './ReviewDialog';
import {defaultView,lastWorkspaceId,readWorkspaceView,saveWorkspaceView,type StoryTab,type WorkspaceView} from './workspaceSession';
import {MVPlanPanel} from './MVPlanPanel';
import type {MVStatus} from './types';
import {initializeTypography} from './typography';
import {initializeTheme} from '../../../packages/ui/src/index';
import React,{useEffect,useLayoutEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {BookOpen,Clapperboard,Boxes,Settings as SettingsIcon,History,Plus,ArrowLeft,Upload,Download,Sparkles,ChevronRight,FolderOpen,Trash2,ArrowUp,ArrowDown,Search,Check,Film,Save,X,FileText} from 'lucide-react';
import {api,post,request,upload,download,pickDirectory,setToken} from './api';
import {useProject} from './useProject';
import {useLiveResource} from './liveData';
import {Project,Episode,Asset,Shot,Job,newEpisode,newShot,newAsset,uid} from './types';
import {Modal,Media,Mention,AssetThumbnail} from './components';
import SettingsPanel from './SettingsPanel';
import {ScriptEditor,type ScriptEditorHandle} from './ScriptEditor';
import './style.css';

const labels={character:'角色',scene:'场景',prop:'道具',other:'其他'};
const sample=`1-1 废弃仓库 [内] [夜]\n\n镜1（全景 / 平视 / 缓慢推进）3秒\n△ 陈墨推开铁门，雨水顺着发梢滴落。手电筒光束扫过靠墙的纸箱。\n【音效】雨声，铁门摩擦声。\n\n镜2（近景 / 平视 / 固定）4秒\n△ 陈墨停下脚步，攥紧手电筒。\n陈墨（低声）：这地方不对劲。\n\n镜3（特写 / 低角度 / 固定）3秒\n△ 纸箱缝隙里，一只纸偶人的眼睛缓缓睁开。\n纸偶人（O.S.，轻声）：你终于来了……`;
function ShotLocator({count}:{count:number}){
 const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 const [value,setValue]=useState('');
 useEffect(()=>()=>clearTimeout(timer.current),[]);
 const number=Number(value);
 const invalid=value!==''&&(!/^\d+$/.test(value)||number<1||number>count);
 function jump(text:string){
  clearTimeout(timer.current);
  if(/^\d+$/.test(text))document.getElementById('story-shot-card-'+Number(text))?.scrollIntoView({block:'start'});
 }
 return <input className="shot-locator" aria-label="快速定位镜头" placeholder="定位镜头" inputMode="numeric" disabled={!count}
  aria-invalid={invalid} title={count?'输入镜头编号（1–'+count+'）':'本话暂无镜头'} value={value}
  onFocus={event=>event.currentTarget.select()} onChange={event=>{
   const text=event.currentTarget.value;setValue(text);clearTimeout(timer.current);
   timer.current=setTimeout(()=>jump(text),250);
  }} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();jump(value);event.currentTarget.select();}}}/>;
}
function PromptTabs({labels,children}:{labels:[string,string];children:[React.ReactElement,React.ReactElement]}){
 const [active,setActive]=useState(0);
 const id=React.useId();
 return <div className="prompt-tabs">
  <div role="tablist" aria-label={labels.join(' / ')}>{labels.map((label,index)=><button type="button" key={label}
   role="tab" id={id+'-tab-'+index} aria-selected={active===index} aria-controls={id+'-panel-'+index}
   tabIndex={active===index?0:-1} onClick={()=>setActive(index)} onKeyDown={event=>{
    const next=({ArrowLeft:1-index,ArrowRight:1-index,Home:0,End:1} as Record<string,number>)[event.key];
    if(next===undefined)return;
    event.preventDefault();setActive(next);document.getElementById(id+'-tab-'+next)?.focus();
   }}>{label}</button>)}</div>
  {labels.map((label,index)=><div key={label} role="tabpanel" id={id+'-panel-'+index} aria-labelledby={id+'-tab-'+index} hidden={active!==index}>
   {active===index&&children[index]}
  </div>)}
 </div>;
}
function App(){
 const [view,setView]=useState<WorkspaceView>(defaultView);
 const {tab,eid,assetId,search,filter,assetSort,assetStatus,group,instruction,imagePrompt,review}=view;
 function updateView(patch:Partial<WorkspaceView>){setView(previous=>({...previous,...patch}));}
 function setTab(tab:StoryTab){setView(previous=>({...previous,tab,review:null,returnTab:tab==='settings'&&previous.tab!=='settings'?previous.tab:previous.returnTab}));}
 function setEid(eid:string){updateView({eid,review:null});}
 const newShotFocus=useRef<string|undefined>(undefined);
 const [promptPreview,setPromptPreview]=useState<{shot:string;pid:string;plan:PromptPlan}>();
 const [showShotSettings,setShowShotSettings]=useState(false);
 const [inserting,setInserting]=useState<{episode:string;shot:string}>();const [insertPosition,setInsertPosition]=useState<'before'|'after'>('after');const [copyShot,setCopyShot]=useState(true);
 const [selectedJobId,setSelectedJobId]=useState('');
 const [error,setError]=useState('');const report=(e:unknown)=>setError(e instanceof Error?e.message:String(e));
 const [ready,setReady]=useState(false),[token,setTokenValue]=useState(''),[recents,setRecents]=useState<any[]>([]);
 const {project:p,current,edit,load,flush,status,changes}=useProject(report,ready);
 const connectionAttempt=useRef(0);
 const [connecting,setConnecting]=useState(true);
 const [creating,setCreating]=useState(false),[directory,setDirectory]=useState(''),[name,setName]=useState(''),[opening,setOpening]=useState(false);
 const [busy,setBusy]=useState(''),[selected,setSelected]=useState({start:0,end:0});
 const [proposal,setProposal]=useState<{text?:string;shots?:Shot[];source:string;eid:string;start:number;end:number;original?:string;transform?:(text:string)=>string}>(),[skill,setSkill]=useState('');
 const [history,setHistory]=useState<any[]>([]),[snapshot,setSnapshot]=useState<any>();
 const [imageErrors,setImageErrors]=useState<Record<string,string>>({});
 const [jobs,setJobs]=useState<Job[]>([]),[showJobs,setShowJobs]=useState(false),[draft,setDraft]=useState<Project>();
 const [rename,setRename]=useState<{title:string;value:string;apply:(v:string)=>void}>();
 const scriptInput=useRef<ScriptEditorHandle>(null),importInput=useRef<HTMLInputElement>(null);
 const e=p?.chapters.flatMap(c=>c.episodes).find(e=>e.id===eid);const asset=p?.assets.find(a=>a.id===assetId);
 const base=p?'/v1/projects/'+p.id:'';
 useLiveResource<any[]>(ready&&!p&&tab!=='settings'?'/v1/projects':null,changes?.projects,setRecents);
 useEffect(()=>{
  if(!p)return;
  const nextEpisode=eid&&e?eid:p.chapters.flatMap(chapter=>chapter.episodes)[0]?.id||'';
  const nextAsset=asset?.id??p.assets[0]?.id??'';
  if(nextEpisode!==eid||nextAsset!==assetId)updateView({eid:nextEpisode,assetId:nextAsset,review:nextEpisode===eid?review:null});
 },[p,eid,assetId]);
 async function connect(attempt:number){
  const recent=await api<{id:string}[]>('/v1/projects');
  if(attempt!==connectionAttempt.current)return;
  const id=lastWorkspaceId();
  let project:Project|null=null;
  let problem='';
  if(id&&recent.some(item=>item.id===id)){
   try{project=await api<Project>('/v1/projects/'+encodeURIComponent(id));}
   catch(error){problem='无法恢复上次的剧集：'+String(error);}
  }
  if(attempt!==connectionAttempt.current)return;
  if(project)selectProject(project);
  else setView(id?defaultView:readWorkspaceView(null));
  setRecents(recent);setReady(true);setConnecting(false);setError(problem);
 }
 useEffect(()=>{
  const attempt=++connectionAttempt.current;
  let timer:ReturnType<typeof setTimeout>,tries=0;
  function retry(){void connect(attempt).catch(error=>{
   if(attempt!==connectionAttempt.current)return;
   if(++tries<8)timer=setTimeout(retry,800);
   else{setConnecting(false);report(error);}
  });}
  retry();
  return()=>{connectionAttempt.current++;clearTimeout(timer);};
 },[]);
 useLayoutEffect(()=>{
  if(!ready)return;
  const save=()=>saveWorkspaceView(p?.id??null,view);
  save();window.addEventListener('pagehide',save);
  return()=>window.removeEventListener('pagehide',save);
 },[ready,p?.id,view]);
 function selectProject(project:Project){
  load(project);setView(readWorkspaceView(project));setProposal(undefined);setJobs([]);setHistory([]);setImageErrors({});setSelected({start:0,end:0});
  try{const raw=localStorage.getItem('story-draft-'+project.id);setDraft(raw?JSON.parse(raw):undefined);}catch{setDraft(undefined);}
 }
 async function goHome(){
  await flush();load(null);setView({...readWorkspaceView(null),tab:'script'});
 }
 async function switchProject(id:string){await flush();selectProject(await api<Project>('/v1/projects/'+id));}
 async function openProject(){const result=await post<Project>('/v1/projects/open',{directory,name:opening?null:name});selectProject(result);setCreating(false);setDirectory('');setName('');}
 function updateEpisode(fn:(e:Episode)=>void){edit(p=>{const ep=p.chapters.flatMap(c=>c.episodes).find(x=>x.id===eid);if(ep)fn(ep);});}
 function updateAsset(values:Partial<Asset>){edit(p=>{const a=p.assets.find(x=>x.id===assetId);if(a)Object.assign(a,values);});}
 function updateShot(id:string,values:Partial<Shot>){updateEpisode(e=>{const shot=e.shots.find(s=>s.id===id);if(shot)Object.assign(shot,values);});}
 function named(title:string,value:string,apply:(v:string)=>void){setRename({title,value,apply});}
 async function runAgent(mode:'rewrite'|'shots'){
  if(!e||!p)return;const captured=scriptInput.current?.getSelection();const source=e.script;const target=e.id;
  const content=captured?.text||source;
  if(!content.trim()){report('请先输入剧本');return;}
  setBusy(mode==='shots'?'Agent 正在拆分镜头…':'Agent 正在优化正文…');
  try{await flush();const result=await post(base+'/agent',{mode,content,instruction,episode_id:target});setProposal({...result,source,eid:target,start:0,end:source.length,original:content,transform:captured?.replace});}
  catch(err){report(err);}finally{setBusy('');}
 }
 function applyProposal(replace=false){
  if(!proposal)return;const ep=current.current?.chapters.flatMap(c=>c.episodes).find(x=>x.id===proposal.eid);
  if(!ep||ep.script!==proposal.source){report('剧本在生成期间已变更，请复制建议或重新生成，避免覆盖新修改。');return;}
  edit(p=>{const ep=p.chapters.flatMap(c=>c.episodes).find(x=>x.id===proposal.eid)!;if(proposal.text!==undefined)ep.script=proposal.transform?proposal.transform(proposal.text):proposal.text;if(proposal.shots)ep.shots=replace?proposal.shots:[...ep.shots,...proposal.shots];});
  if(proposal.shots)setTab('shots');setProposal(undefined);
 }
 async function importScript(file:File){const pid=p!.id;setBusy('正在导入…');try{const result=await upload('/v1/import-script',file);if(current.current?.id!==pid)return;edit(p=>p.chapters.push(...result.chapters));if(result.chapters[0]?.episodes[0])setEid(result.chapters[0].episodes[0].id);}catch(e){report(e);}finally{setBusy('');}}
 async function importMedia(file:File,kind:'image'|'voice',shotId?:string){const pid=p!.id;const aid=assetId;try{const result=await upload(base+'/media',file);if(result.warning)report(result.warning);if(current.current?.id!==pid)return;edit(p=>{if(shotId){const s=p.chapters.flatMap(c=>c.episodes).flatMap(e=>e.shots).find(s=>s.id===shotId);if(s){s.images=[...new Set([s.image,...(s.images||[]),result.path].filter(Boolean))];s.hidden_images=s.hidden_images?.filter(path=>path!==result.path);s.image=result.path;}}else{const a=p.assets.find(a=>a.id===aid);if(!a)return;a[kind]=result.path;if(kind==='image'&&result.metadata){a.description=result.metadata.setting_description||a.description;a.constraints=(result.metadata.consistency_constraints||[]).join('\n')||a.constraints;a.generation_prompt=result.metadata.generation_prompt||'';}}});}catch(e){report(e);}}
 async function previewShot(shot:string){setBusy('正在整理提示词…');try{await flush();const plan=await post<PromptPlan>(base+'/generation-preview',{kind:'shot',target_id:shot});setPromptPreview({shot,pid:p!.id,plan});}catch(e){report(e);}finally{setBusy('');}}
 async function generate(kind:'asset'|'shot',target:string,prompt_override?:string,revision?:number){const pid=p!.id;const key=kind+':'+target;setImageErrors(errors=>({...errors,[key]:''}));setBusy('正在提交图片任务…');try{await flush();const job=await post<Job>(base+'/generate',{kind,target_id:target,prompt:kind==='asset'?imagePrompt:'',prompt_override,revision});if(current.current?.id!==pid)return;setJobs(j=>[job,...j.filter(previous=>previous.id!==job.id)]);setPromptPreview(undefined);if(kind==='asset')setShowJobs(true);}catch(e){if(kind==='asset')report(e);else if(current.current?.id===pid)setImageErrors(errors=>({...errors,[key]:e instanceof Error?e.message:String(e)}));}finally{setBusy('');}}
 async function cancelImageJob(job:Job){try{const updated=await post<Job>(base+'/jobs/'+job.id+'/cancel',{});setJobs(jobs=>jobs.map(j=>j.id===updated.id?updated:j));}catch(err){setImageErrors(errors=>({...errors,[job.kind+':'+job.target_id]:err instanceof Error?err.message:String(err)}));}}
 async function downloadImageJob(job:Job){try{const response=await request(base+'/'+job.path);await download(await response.blob(),job.id+'.png');}catch(err){report(err);}}
 useLiveResource<Job[]>(p?base+'/jobs':null,changes?.jobs,rows=>setJobs(previous=>{
  // Let the existing active-job poll handle completion and applying finished shots.
  const existing=new Map(previous.map(job=>[job.id,job]));
  const seen=new Set(rows.map(job=>job.id));
  const result=[...previous.filter(job=>!seen.has(job.id)),...rows.map(job=>{
   const known=existing.get(job.id);
   if(known&&(['queued','running'].includes(known.status)||['queued','running'].includes(job.status)))return known;
   return job;
  })];
  return JSON.stringify(previous)===JSON.stringify(result)?previous:result;
 }),report);
 useEffect(()=>{
  if(!p||!jobs.some(j=>['queued','running'].includes(j.status)))return;
  let cancelled=false;const timer=setTimeout(async()=>{const updates=await Promise.allSettled(jobs.filter(j=>['queued','running'].includes(j.status)).map(j=>api<Job>(base+'/jobs/'+j.id)));if(cancelled)return;
   const pending=jobs.filter(j=>['queued','running'].includes(j.status));
   const merged=jobs.map(j=>{const index=pending.findIndex(x=>x.id===j.id);const update=updates[index];return update?.status==='fulfilled'?{...update.value,sync_error:undefined}:update?.status==='rejected'?{...j,sync_error:String(update.reason)}:j;});
   setJobs(previous=>previous.map(j=>merged.find(x=>x.id===j.id)||j));
   if(current.current?.id===p.id){const finished=merged.filter(j=>j.kind==='shot'&&j.status==='completed'&&pending.some(old=>old.id===j.id));if(finished.length){edit(project=>{for(const job of finished)applyFinishedShot(project,job,merged);});void flush().catch(err=>setImageErrors(errors=>({...errors,...Object.fromEntries(finished.map(j=>['shot:'+j.target_id,'图片已生成，但保存失败：'+String(err)]))})));}}

  },3000);return()=>{cancelled=true;clearTimeout(timer);};
 },[p?.id,jobs]);
 async function applyImage(job:Job){const pid=p!.id;try{if(job.kind==='shot'){if(!job.path)throw Error('生成结果尚未就绪');edit(project=>{const shot=project.chapters.flatMap(c=>c.episodes).flatMap(e=>e.shots).find(s=>s.id===job.target_id);if(!shot)throw Error('镜头已被删除');shot.images=[...new Set([shot.image,...(shot.images||[]),job.path].filter(Boolean))];shot.hidden_images=shot.hidden_images?.filter(path=>path!==job.path);shot.image=job.path;});await flush();return;}await flush();const result=await post<Project>(base+'/jobs/'+job.id+'/apply',{revision:current.current!.revision});if(current.current?.id!==pid)return;edit(p=>{p.revision=result.revision;p.updated=result.updated;if(job.kind==='asset'){const a=p.assets.find(a=>a.id===job.target_id);const r=result.assets.find(a=>a.id===job.target_id);if(a&&r){a.image=r.image;a.generation_prompt=r.generation_prompt;}}else{const a=p.chapters.flatMap(c=>c.episodes).flatMap(e=>e.shots).find(s=>s.id===job.target_id);const r=result.chapters.flatMap(c=>c.episodes).flatMap(e=>e.shots).find(s=>s.id===job.target_id);if(a&&r){if(job.kind==='speech'){a.audio=r.audio;a.audio_text=r.audio_text;a.audio_duration=r.audio_duration;}else a.image=r.image;}}});}catch(err){if(job.kind==='shot')setImageErrors(errors=>({...errors,['shot:'+job.target_id]:String(err)}));else report(err);}}
 async function generateSpeech(shot:Shot,use_reference=true){const pid=p!.id;setBusy('正在提交对白配音…');try{await flush();const job=await post<Job>(base+'/speech',{shot_id:shot.id,revision:current.current!.revision,use_reference});if(current.current?.id!==pid)return;setJobs(j=>[job,...j.filter(previous=>previous.id!==job.id)]);setShowJobs(true);}catch(err){report(err);}finally{setBusy('');}}
 async function exportProject(){if(!e)return;setBusy('正在打包工程…');try{await flush();const r=await request(base+'/export/'+e.id+'?group='+group);await download(await r.blob(),`${p!.name}-${e.title}-timeline.zip`);}catch(err){report(err);}finally{setBusy('');}}
 useEffect(()=>{
  if(!p||tab!=='history')return;
  let active=true;
  flush().then(()=>api(base+'/history')).then(rows=>{if(active)setHistory(rows);}).catch(error=>{if(active)report(error);});
  return()=>{active=false;};
 },[base,tab,p?.revision]);
 async function updateMVProgress(stage:string,status:MVStatus,note:string){
  const target=e?.id;if(!target)return;
  await flush();const before=current.current;if(!before)return;
  const result=await api<{project:Project}>(`/v1/projects/${before.id}/mv/plans/${target}/steps/${stage}`,{method:'PATCH',body:JSON.stringify({revision:before.revision,status,note})});
  if(current.current?.id!==before.id)return;
  if(current.current===before)load(result.project);
  else edit(next=>{next.revision=result.project.revision;next.updated=result.project.updated;const ep=next.chapters.flatMap(c=>c.episodes).find(x=>x.id===target);const saved=result.project.chapters.flatMap(c=>c.episodes).find(x=>x.id===target);if(ep?.mv&&saved?.mv)ep.mv.steps=saved.mv.steps;});
 }
 const allEpisodes=p?.chapters.flatMap(c=>c.episodes)||[];
 return <div className="app"><header><button className="brand" onClick={()=>goHome().catch(report)}><img src="/story-logo.png"/><div>STORY<span>剧本与分镜</span></div></button><div className="header-divider"/><span className="breadcrumb">{p?.name||'创作空间'}{tab==='settings'?<><ChevronRight size="0.875rem"/>设置</>:tab==='assets'?<><ChevronRight size="0.875rem"/>资产库</>:tab==='history'?<><ChevronRight size="0.875rem"/>历史版本</>:e&&<><ChevronRight size="0.875rem"/>{e.title}</>}</span><div className="header-right">{p&&<button className={'save-state '+(status.includes('失败')?'warning':'')} onClick={()=>flush().catch(report)}><span className="dot"/>{status}</button>}<button title={tab==='settings'?'返回工作区':'设置'} aria-label={tab==='settings'?'返回工作区':'设置'} onClick={()=>setTab(tab==='settings'?view.returnTab:'settings')}>{tab==='settings'?<><ArrowLeft size="1.125rem"/>返回</>:<SettingsIcon size="1.125rem"/>}</button></div></header>
 {!ready&&connecting?<main className="connect-screen" role="status">正在打开创作空间…</main>:!ready?<main className="connect-screen"><img src="/story-logo.png"/><h1>连接剧本工作室</h1><p>桌面应用会自动连接。浏览器开发模式请启动服务并填写 API Token。</p><label>剧本服务 Token<input type="password" value={token} onChange={e=>setTokenValue(e.target.value)}/></label><button className="primary" onClick={()=>{setToken(token);setConnecting(true);connect(++connectionAttempt.current).catch(error=>{setConnecting(false);report(error);});}}>连接</button></main>:!p&&tab!=='settings'?<main className="library"><div className="page-heading"><div><span className="eyebrow">YOUR STORY STARTS HERE</span><h1>让故事，走向画面。</h1><p>从第一句对白，到每一帧分镜。</p></div><div className="actions"><button onClick={()=>{setOpening(true);setCreating(true);}}><FolderOpen size="1rem"/>打开目录</button><button className="primary" onClick={()=>{setOpening(false);setCreating(true);}}><Plus size="1rem"/>新建剧</button></div></div><div className="library-caption">我的剧集 <span>{recents.length.toString().padStart(2,'0')}</span></div><div className="project-grid">{recents.map((r,i)=><button className="project-card" key={r.id} onClick={()=>switchProject(r.id).catch(report)}><div className="project-art"><BookOpen size="2.875rem"/><span>STORY / {(i+1).toString().padStart(2,'0')}</span></div><h2>{r.name}</h2><p>{r.episodes} 话 · {r.error||'本地项目'}</p><small title={r.directory}>{r.directory}</small></button>)}<button className="new-project-card" onClick={()=>{setOpening(false);setCreating(true);}}><Plus size="1.75rem"/><b>一个新的故事</b><span>直接开始创作，正文自动保存到数据库</span></button></div><div className="workflow-guide"><span>01 <b>写故事</b> 文字分镜剧本</span><ChevronRight/><span>02 <b>定设定</b> 人物、场景、道具</span><ChevronRight/><span>03 <b>拆镜头</b> 画面与声音</span><ChevronRight/><span>04 <b>去制作</b> Timeline 工程</span></div></main>:<div className="workspace">{p&&<aside className="sidebar"><button className="back" onClick={()=>goHome().catch(report)}><ArrowLeft size="0.9375rem"/>全部剧集</button><div className="project-title"><EditableTitle key={p.id} title={p.name} label="剧名" save={name=>edit(p=>{p.name=name;})}/></div><nav>{[['script','文字剧本',BookOpen],['assets','资产库',Boxes],['shots','分镜工作台',Clapperboard],['history','历史版本',History]].map(([key,label,Icon]:any)=><button className={tab===key?'active':''} key={key} onClick={()=>setTab(key)}><Icon size="1.125rem"/>{label}{key==='assets'&&<small>{p.assets.length}</small>}</button>)}</nav><div className="tree-heading">章节与话<button title="添加章或季" onClick={()=>named('新增章／季','第二季',title=>edit(p=>p.chapters.push({id:uid(),title,episodes:[]})))}><Plus size="0.9375rem"/></button></div><div className="chapter-tree">{p.chapters.map(c=><section key={c.id}><div className="chapter-row"><EditableTitle key={c.id} title={c.title} label="章节名称" save={title=>edit(p=>{p.chapters.find(x=>x.id===c.id)!.title=title;})}/><button title="添加话" onClick={()=>named('新增话／特别篇',`第${c.episodes.length+1}话`,title=>{const next=newEpisode(title);if(title.includes('特别')||title.includes('番外'))next.kind='special';edit(p=>p.chapters.find(x=>x.id===c.id)!.episodes.push(next));setEid(next.id);setTab('script');})}><Plus size="0.875rem"/></button><button title="删除章节" onClick={async()=>{if(await confirmAction('删除章节及其中所有话？历史版本仍可恢复。'))edit(p=>{p.chapters=p.chapters.filter(x=>x.id!==c.id);});}}><Trash2 size="0.75rem"/></button></div><EpisodeList episodes={c.episodes} selectedId={tab==='script'||tab==='shots'?eid:undefined}
 onSelect={id=>{setEid(id);setTab(tab==='shots'?'shots':'script');setSelected({start:0,end:0});}}
 onMove={(id,anchorId,edge)=>edit(project=>{
  const chapter=project.chapters.find(chapter=>chapter.id===c.id);
  if(chapter)reorderEpisodes(chapter.episodes,id,anchorId,edge);
 })}/></section>)}</div><div className="sidebar-foot"><span className="dot"/>本地存储 · 自动保存</div></aside>}
 <main className={"main-pane"+(tab==="script"?" script-pane":tab==="shots"?" shots-pane":tab==="assets"?" assets-pane":"")}>{tab==='settings'?<SettingsPanel report={report} revision={changes?.settings} activeTab={view.settingsTab} setActiveTab={settingsTab=>updateView({settingsTab})}/>:p&&<>{draft&&<div className="recovery">发现未保存草稿（基于 v{draft.revision}）<button onClick={()=>{if(draft.revision!==p.revision){report('草稿基于旧版本。请先下载草稿再与当前版本合并。');return;}edit(next=>Object.assign(next,draft));setDraft(undefined);}}>恢复草稿</button><button onClick={()=>download(new Blob([JSON.stringify(draft,null,2)],{type:'application/json'}),'story-draft.json').catch(report)}>下载草稿</button><button onClick={()=>setDraft(undefined)}>稍后</button></div>}
 {e?.mv&&(tab==='script'||tab==='shots')&&<MVPlanPanel key={p.id+e.id} pid={p.id} eid={e.id} plan={e.mv} shots={e.shots} preview={!!review} onPreview={mode=>updateView({review:mode})} onUpdate={updateMVProgress} report={report}/>}
 {tab==='script'&&<><div className="content-toolbar"><div><span className="eyebrow">SCRIPT</span><h1 className="episode-heading">{e?<EditableTitle key={e.id} title={e.title} label="话名称" save={title=>updateEpisode(e=>{e.title=title;})}/>:"选择或新建一话"}</h1></div><div className="actions">{e&&<EpisodeAssets key={e.id} pid={p.id} episode={e} assets={p.assets} onManage={id=>{updateView({assetId:id});setTab('assets');}}/>}<button onClick={()=>api('/v1/skill').then(r=>setSkill(r.text)).catch(report)}>写作规范</button><button onClick={()=>importInput.current?.click()}><Upload size="0.9375rem"/>导入文本</button><input ref={importInput} hidden type="file" accept=".md,.txt,.markdown" onChange={ev=>{if(ev.target.files?.[0])importScript(ev.target.files[0]);ev.target.value='';}}/>{e&&<button onClick={()=>download(new Blob([`## ${e.title}\n\n${e.script}`],{type:'text/markdown;charset=utf-8'}),e.title+'.md').catch(report)}><Download size="0.9375rem"/>导出</button>}</div></div>{e?<div className="script-layout"><div className="script-paper"><ScriptEditor preferredSource={view.source} onModeChange={source=>updateView({source})} heading={<>文字分镜 / {e.kind==='special'?'特别篇':'正篇'}</>} actions={<><ScriptMoreMenu kind={e.kind} onToggleKind={()=>updateEpisode(e=>{e.kind=e.kind==='episode'?'special':'episode';})} onDelete={async()=>{if(await confirmAction('删除当前话？'))edit(p=>p.chapters.forEach(c=>{c.episodes=c.episodes.filter(x=>x.id!==eid);}));}}/></>} key={e.id} ref={scriptInput} value={e.script} onChange={value=>updateEpisode(e=>{e.script=value;})} onSelection={setSelected}/><div className="paper-footer"><span>{e.script.length} 字 · 已选 {selected.end-selected.start} 字</span>{!e.script&&<button onClick={()=>updateEpisode(e=>{e.script=sample;})}>插入格式示例</button>}<span>Markdown / 纯文本</span></div></div><aside className="agent-panel"><div className="agent-icon"><Sparkles size="1.375rem"/></div><h2>一起打磨这个故事</h2><p>选中一段文字，交给 Agent 优化。未选中时处理当前整话。</p><label>创作说明 / 提示词模板<AutocompleteSelect onChange={ev=>updateView({instruction:ev.target.value})} value={instruction}><option>保持剧情和人物关系，精炼动作与对白，增强可视化表现。</option><option>保持关键情节，强化开头三秒的冲突，结尾留下悬念。</option><option>保留原始对白和动作顺序，拆成可执行分镜，合理估计时长。</option>{!['保持剧情和人物关系，精炼动作与对白，增强可视化表现。','保持关键情节，强化开头三秒的冲突，结尾留下悬念。','保留原始对白和动作顺序，拆成可执行分镜，合理估计时长。'].includes(instruction)&&<option value={instruction}>自定义说明</option>}</AutocompleteSelect><textarea value={instruction} onChange={ev=>updateView({instruction:ev.target.value})}/></label><button className="primary" disabled={!!busy} onClick={()=>runAgent('rewrite')}><Sparkles size="1rem"/>优化{selected.end>selected.start?'选中文字':'当前话'}</button><button disabled={!!busy} onClick={()=>runAgent('shots')}><Clapperboard size="1rem"/>通过 Skill 生成分镜</button><div className="agent-note"><Check size="0.9375rem"/>预览结果后再应用<br/><Check size="0.9375rem"/>保留历史，可随时回看</div></aside></div>:<div className="empty">在左侧添加一话，或导入 Markdown / 文本剧本。</div>}</>}
 {tab==='assets'&&<><div className="content-toolbar"><div><span className="eyebrow">ASSET LIBRARY</span><h1>每个角色，都有来处。</h1></div><button className="primary" onClick={()=>{const a=newAsset();edit(p=>p.assets.push(a));updateView({assetId:a.id});}}><Plus size="1rem"/>添加资产</button></div><div className="assets-layout"><div className="asset-browser"><div className="search"><Search size="1rem"/><input placeholder="搜索名称、描述或标签…" value={search} onChange={e=>updateView({search:e.target.value})}/></div><div className="filter-tabs">{[['all','全部'],['character','角色'],['scene','场景'],['prop','道具'],['other','其他']].map(([id,label])=><button key={id} className={filter===id?'active':''} onClick={()=>updateView({filter:id})}>{label}</button>)}<div className="asset-list-options"><label className="asset-status-filter">状态<AutocompleteSelect aria-label="资产状态筛选" value={assetStatus} onChange={event=>updateView({assetStatus:event.target.value})}><option value="all">全部状态</option><option value="active">启用</option><option value="deprecated">弃用</option></AutocompleteSelect></label><label className="asset-sort">星级排序<AutocompleteSelect value={assetSort} onChange={event=>updateView({assetSort:event.target.value})}><option value="default">默认顺序</option><option value="desc">星级高到低</option><option value="asc">星级低到高</option></AutocompleteSelect></label></div></div><div className="asset-results"><div className="asset-grid">{p.assets.filter(a=>(filter==='all'||a.kind===filter)&&(assetStatus==='all'||(assetStatus==='deprecated'?!!a.deprecated:!a.deprecated))&&[a.name,a.description,...(a.tags??[])].join(' ').toLowerCase().includes(search.toLowerCase())).sort((a,b)=>assetSort==='desc'?(b.rating??0)-(a.rating??0):assetSort==='asc'?(a.rating??0)-(b.rating??0):0).map((a,_index,assets)=><AssetLibraryCard key={a.id} pid={p.id} asset={a} assets={assets} selected={a.id===assetId} onSelect={()=>updateView({assetId:a.id})}/>)}</div>{!p.assets.length&&<div className="empty"><Boxes size="2rem"/><h3>建立这个故事的世界</h3><p>添加人物、场景或道具，然后用 @ 在分镜中引用。</p></div>}</div></div><SplitDivider storageKey="story-asset-panel-width" label="调整资产列表与设定栏宽度"/><aside className="asset-inspector">{asset?<><div className="inspector-top"><h2>资产设定</h2><button title="删除资产" onClick={async()=>{if(await confirmAction('删除此资产并移除镜头引用？素材文件和历史版本会保留。'))edit(p=>{p.assets=p.assets.filter(a=>a.id!==asset.id);p.chapters.forEach(c=>c.episodes.forEach(e=>e.shots.forEach(s=>{s.asset_ids=s.asset_ids.filter(id=>id!==asset.id);s.description=s.description.replaceAll(`@[${asset.name}](asset:${asset.id})`,asset.name);})));});}}><Trash2 size="0.9375rem"/></button></div><div className="asset-inspector-body"><Media pid={p.id} path={asset.image} className="asset-large"/><label className="file-button"><Upload size="0.875rem"/>导入设定图<input hidden type="file" accept="image/png,image/jpeg,image/webp" onChange={e=>{if(e.target.files?.[0])importMedia(e.target.files[0],'image');e.target.value='';}}/></label><div className="fields asset-identity-fields"><EditableTitle key={asset.id} title={asset.name} label="资产名称" save={name=>updateAsset({name})}/><label>类型<AutocompleteSelect value={asset.kind} onChange={event=>updateAsset({kind:event.target.value as Asset['kind']})}>{Object.entries(labels).map(([v,l])=><option key={v} value={v}>{l}</option>)}</AutocompleteSelect></label><label>状态<AutocompleteSelect aria-label="资产状态" value={asset.deprecated?'deprecated':'active'} onChange={event=>updateAsset({deprecated:event.target.value==='deprecated'})}><option value="active">启用</option><option value="deprecated">弃用</option></AutocompleteSelect></label></div><AssetRating value={asset.rating??0} onChange={rating=>updateAsset({rating})}/><AssetTags key={asset.id} value={asset.tags??[]} onChange={tags=>updateAsset({tags})}/><label>设定描述<textarea value={asset.description} onChange={e=>updateAsset({description:e.target.value})} placeholder="身份、外观、材质、空间结构…"/></label>{asset.kind==='character'&&<><div className="fields"><label>性别<input value={asset.gender} onChange={e=>updateAsset({gender:e.target.value})}/></label><label>体型<input value={asset.body} onChange={e=>updateAsset({body:e.target.value})}/></label></div><label>形态<input value={asset.form} placeholder="人类 / 兽形 / 纸偶…" onChange={e=>updateAsset({form:e.target.value})}/></label><label>服饰<input value={asset.clothing} onChange={e=>updateAsset({clothing:e.target.value})}/></label></>}{asset.kind==='character'&&<CharacterSkills key={'skills-'+asset.id} value={asset.skills??[]} onChange={skills=>updateAsset({skills})}/>}<label>一致性约束<textarea value={asset.constraints} onChange={e=>updateAsset({constraints:e.target.value})} placeholder="必须保持的外观、颜色、数量、方位…"/></label>{asset.kind==='character'&&<><label>预设音色<AutocompleteSelect value={asset.voice_preset} onChange={e=>updateAsset({voice_preset:e.target.value})}>{[["vivian","薇薇安 · 明亮女声"],["serena","瑟琳娜 · 温柔女声"],["uncle_fu","福叔 · 醇厚男声"],["dylan","迪伦 · 北京男声"],["eric","埃里克 · 四川男声"],["ryan","Ryan"],["aiden","Aiden"],["ono_anna","小野杏"],["sohee","素熙"]].map(([v,l])=><option key={v} value={v}>{l}</option>)}</AutocompleteSelect></label><label>参考录音原文<textarea value={asset.voice_reference_text} onChange={e=>updateAsset({voice_reference_text:e.target.value})} placeholder="克隆参考音色时使用，填写录音中实际说出的文字"/></label><label>声音描述<input value={asset.voice_description} onChange={e=>updateAsset({voice_description:e.target.value})}/></label>{asset.voice&&<Media pid={p.id} path={asset.voice} audio/>}<label className="file-button"><Upload size="0.875rem"/>添加角色声音<input hidden type="file" accept=".wav,.mp3,.ogg,.flac,.m4a" onChange={e=>{if(e.target.files?.[0])importMedia(e.target.files[0],'voice');e.target.value='';}}/></label></>}<label>补充生成要求<textarea value={imagePrompt} onChange={e=>updateView({imagePrompt:e.target.value})} placeholder="如：全身、正面，便于后续镜头引用"/></label><button className="primary" disabled={!!busy} onClick={()=>generate('asset',asset.id)}><Sparkles size="0.9375rem"/>使用 image 生成设定图</button><p className="hint">导入图会读取已有设定元数据；生成结果须人工核对后再使用。</p></div></>:<div className="empty">选择资产以编辑设定</div>}</aside></div></>}
 {tab==='shots'&&<><div className="content-toolbar"><div><span className="eyebrow">STORYBOARD</span><h1>{e?.title||'选择一话'} <small>{e?.shots.length||0} 镜 · {(e?.shots.filter(s=>!s.disabled).reduce((a,s)=>a+s.duration,0)||0).toFixed(1)} 秒</small></h1></div><div className="actions">{e&&<ShotLocator key={p.id+e.id} count={e.shots.length}/>}{e&&<EpisodeAssets key={e.id} pid={p.id} episode={e} assets={p.assets} onManage={id=>{updateView({assetId:id});setTab('assets');}}/>}{e&&<><button type="button" disabled={!e.shots.length} onClick={()=>updateView({review:'storyboard'})}>分镜审核</button>{!e.mv&&<button type="button" onClick={()=>updateView({review:'film'})}>镜头审片</button>}</>}<button onClick={()=>setShowShotSettings(true)}><SettingsIcon size="0.9375rem"/>分镜设置</button><button disabled={!e?.shots.length||!!busy} className="primary" onClick={exportProject}><Download size="0.9375rem"/>导出 Timeline</button></div></div><div className="style-bar"><label>全局画面风格<input value={p.style} onChange={ev=>edit(p=>{p.style=ev.target.value;})} placeholder="例如：二维动画，冷色夜景，硬边光影"/></label><PromptTabs labels={['全局前置提示词','全局后置提示词']}>
 <Mention label="全局前置提示词" pid={p.id} assets={p.assets} value={p.prompt_prefix??''} onChange={value=>edit(project=>{project.prompt_prefix=value})}/>
 <Mention label="全局后置提示词" pid={p.id} assets={p.assets} value={p.prompt_suffix??''} onChange={value=>edit(project=>{project.prompt_suffix=value})}/>
 </PromptTabs></div><div className="shot-list">{e?.shots.map((s,i)=><article id={'story-shot-card-'+(i+1)} className={'shot-card '+(s.disabled?'disabled-shot':'')} key={s.id} ref={node=>{if(node&&newShotFocus.current===s.id){newShotFocus.current=undefined;requestAnimationFrame(()=>{if(!node.isConnected)return;node.scrollIntoView({behavior:'smooth',block:'start'});node.querySelector<HTMLButtonElement>('.editable-title-icon')?.focus({preventScroll:true});});}}}><div className="shot-number"><b>{(i+1).toString().padStart(2,'0')}</b><button title="上移" disabled={!i} onClick={()=>updateEpisode(e=>{[e.shots[i-1],e.shots[i]]=[e.shots[i],e.shots[i-1]];})}><ArrowUp size="0.9375rem"/></button><button title="下移" disabled={i===e.shots.length-1} onClick={()=>updateEpisode(e=>{[e.shots[i],e.shots[i+1]]=[e.shots[i+1],e.shots[i]];})}><ArrowDown size="0.9375rem"/></button></div><div className="shot-image"><ShotGallery pid={p.id} shot={s} jobs={jobs} onImport={async files=>{for(const file of files)await importMedia(file,'image',s.id);}} onDownload={path=>request(base+'/'+path).then(r=>r.blob()).then(blob=>download(blob,path.split('/').pop()||'分镜效果图.png')).catch(report)} onCover={(image,images)=>updateShot(s.id,{image,images})} onDelete={(path,images)=>updateShot(s.id,{images,hidden_images:[...new Set([...(s.hidden_images||[]),path])],image:s.image===path?(images[0]||''):s.image})} overlay={<InlineImageJob compact pid={p.id} job={s.hidden_images?.includes(latestImageJob(jobs,'shot',s.id)?.path||'')?undefined:latestImageJob(jobs,'shot',s.id)} error={imageErrors['shot:'+s.id]} applied={!!s.image&&s.image===latestImageJob(jobs,'shot',s.id)?.path} onApply={applyImage} onCancel={cancelImageJob} onDownload={downloadImageJob}/>}>
<button disabled={!!busy||isImagePending(latestImageJob(jobs,'shot',s.id))} onClick={()=>generate('shot',s.id)}><Sparkles size="0.8125rem"/>生成效果图</button><button title="预览并编辑生成提示词" aria-label="预览并编辑生成提示词" disabled={!!busy} onClick={()=>previewShot(s.id)}><FileText size="0.9375rem"/></button>
</ShotGallery></div><div className="shot-content"><div className="shot-title-row"><EditableTitle title={s.title} label="镜头标题" save={title=>updateShot(s.id,{title})}/><label className="shot-enabled" title="启用镜头"><input type="checkbox" checked={!s.disabled} onChange={e=>updateShot(s.id,{disabled:!e.target.checked})}/>启用</label></div><div className="fields"><label>场景题头<input value={s.scene} onChange={e=>updateShot(s.id,{scene:e.target.value})} placeholder="1-1 仓库 [内] [夜]"/></label><ShotDuration value={s.duration} fps={p.fps} onChange={duration=>updateShot(s.id,{duration})}/></div><div className="fields">{([['shot_size','景别'],['angle','角度'],['camera_move','运镜'],['lighting','光线']] as const).map(([key,label])=><ShotPresetField key={key} field={key} label={label} value={s[key]} onChange={value=>updateShot(s.id,{[key]:value})}/>)}</div><PromptTabs labels={['画面与动作','分镜提示词']}><Mention pid={p.id} assets={p.assets} value={s.description} onChange={(v,ids)=>updateShot(s.id,{description:v,asset_ids:[...new Set([...s.asset_ids.filter(id=>!mentionIds(s.description,p.assets).includes(id)),...ids])]})}/>
<Mention label="分镜提示词" pid={p.id} assets={p.assets} value={s.prompt??''} onChange={prompt=>updateShot(s.id,{prompt})}/></PromptTabs><div className="asset-thumbnails" aria-label="已引用素材">{s.asset_ids.map(id=>{const a=p.assets.find(a=>a.id===id);return a?<AssetThumbnail key={id} pid={p.id} asset={a} references={s.asset_ids.map(id=>p.assets.find(a=>a.id===id)).filter((a):a is Asset=>!!a)}/>:null;})}</div><details><summary>对白与声音{s.dialogue?' · '+s.speaker+'：'+s.dialogue:''}</summary><div className="fields"><label>说话人<input list="characters" value={s.speaker} onChange={e=>updateShot(s.id,{speaker:e.target.value})}/></label><label>声音方式<input placeholder="口型同步 / O.S. / V.O." value={s.delivery} onChange={e=>updateShot(s.id,{delivery:e.target.value})}/></label><label>情绪<input value={s.emotion} onChange={e=>updateShot(s.id,{emotion:e.target.value})}/></label></div><label>对白<textarea value={s.dialogue} onChange={e=>updateShot(s.id,{dialogue:e.target.value})}/></label><div className="speech-actions"><button disabled={!!busy||!s.dialogue.trim()} onClick={()=>generateSpeech(s)}><Sparkles size="0.875rem"/>对白转语音</button><button disabled={!!busy||!s.dialogue.trim()} onClick={()=>generateSpeech(s,false)}>使用预设音色</button>{s.audio&&<><Media pid={p.id} path={s.audio} audio/><span className="hint">{s.audio_duration.toFixed(2)} 秒</span><button onClick={()=>updateShot(s.id,{duration:Math.max(.1,Math.ceil(s.audio_duration*p.fps)/p.fps)})}>镜头匹配音频时长</button></>}</div>{s.audio&&s.audio_text!==s.dialogue&&<p className="warning">对白已修改，这段配音已过期，请重新生成。</p>}{s.audio_duration>s.duration&&<p className="warning">配音长于镜头，请延长镜头或重新调整对白。</p>}<div className="fields"><label>音效<input value={s.sound} onChange={e=>updateShot(s.id,{sound:e.target.value})}/></label><label>画面字幕<input value={s.subtitle} onChange={e=>updateShot(s.id,{subtitle:e.target.value})}/></label></div></details></div><div className="shot-actions"><ShotMoreMenu onInsert={()=>{setInserting({episode:e.id,shot:s.id});setInsertPosition('after');setCopyShot(true);}} onDelete={async()=>{if(await confirmAction('删除这个镜头？'))updateEpisode(e=>{e.shots=e.shots.filter(x=>x.id!==s.id);});}}/></div></article>)}{!e?.shots.length&&<div className="empty"><Clapperboard size="2.375rem"/><h2>把故事，拆成镜头</h2><p>在文字剧本中通过 Agent 拆镜，或手动添加第一镜。</p><button onClick={()=>setTab('script')}>返回文字剧本</button></div>}<div className="shot-list-add">{e&&<button onClick={()=>{const shot=newShot();newShotFocus.current=shot.id;updateEpisode(e=>e.shots.push(shot));}}><Plus size="1rem"/>添加镜头</button>}</div><datalist id="characters">{p.assets.filter(a=>a.kind==='character').map(a=><option key={a.id}>{a.name}</option>)}</datalist></div></>}
 {tab==='history'&&<><div className="content-toolbar"><div><span className="eyebrow">VERSION HISTORY</span><h1>每一次打磨，都有迹可循。</h1></div><span>当前 v{p.revision}</span></div><div className="history-list">{history.map(h=><button key={h.id} onClick={()=>api(base+'/history/'+h.id).then(r=>setSnapshot({...r,id:h.id})).catch(report)}><div className="history-icon"><History size="1.25rem"/></div><div><b>版本 {h.revision}</b><p>{new Date(h.updated).toLocaleString()} · {h.reason}</p></div><ChevronRight size="1.125rem"/></button>)}{!history.length&&<div className="empty">第一次自动保存后，历史版本将出现在这里。</div>}</div></>}
 </>}</main></div>}
 {p&&<button className="jobs-toggle" onClick={()=>setShowJobs(v=>!v)}><Film size="1rem"/>生成任务 {jobs.filter(j=>['queued','running'].includes(j.status)).length>0&&<b>{jobs.filter(j=>['queued','running'].includes(j.status)).length}</b>}</button>}
 {busy&&<div className="busy"><span className="spinner"/>{busy}</div>}
 {error&&<div className="toast" role="alert"><span>{error}</span><button aria-label="关闭提示" onClick={()=>setError('')}><X size="1rem"/></button></div>}
 {creating&&<Modal title={opening?'打开已有项目':'新建剧'} onClose={()=>setCreating(false)}><p className="hint">剧本正文、分镜和修改历史保存在应用数据库中。项目目录仅用于素材文件。</p>{!opening&&<label>剧名<input autoFocus value={name} onChange={e=>setName(e.target.value)} placeholder="可留空，使用项目 UUID"/></label>}<label>项目目录{!opening&&'（可选）'}<div className="path-picker"><input value={directory} onChange={e=>setDirectory(e.target.value)} placeholder="D:\\我的漫剧\\新项目"/><button onClick={()=>pickDirectory().then(path=>{if(typeof path==='string')setDirectory(path);}).catch(report)}><FolderOpen size="1.0625rem"/></button></div></label><p className="hint">名称可留空，使用 UUID；命名后目录同步更名。目录留空时使用默认数据目录。</p><div className="actions"><button onClick={()=>setCreating(false)}>取消</button><button className="primary" disabled={opening&&!directory} onClick={()=>openProject().catch(report)}>{opening?'打开项目':'创建项目'}</button></div></Modal>}
 {rename&&<Modal title={rename.title} onClose={()=>setRename(undefined)}><input autoFocus value={rename.value} onChange={e=>setRename({...rename,value:e.target.value})}/><div className="actions"><button className="primary" disabled={!rename.value.trim()} onClick={()=>{rename.apply(rename.value.trim());setRename(undefined);}}>保存</button></div></Modal>}
 {proposal&&<Modal wide title={proposal.shots?'分镜提案 · 应用前预览':'Agent 修订 · 应用前预览'} onClose={()=>setProposal(undefined)}>{proposal.text!==undefined?<div className="comparison"><section><h3>原文</h3><pre>{proposal.original??proposal.source}</pre></section><section><h3>修订建议</h3><textarea value={proposal.text} onChange={e=>setProposal({...proposal,text:e.target.value})}/></section></div>:<div className="proposal-shots">{proposal.shots?.map((s,i)=><section key={s.id}><b>{i+1}. {s.title}</b><span>{s.duration}s · {s.shot_size} · {s.camera_move}</span><p>{s.description}</p>{s.dialogue&&<p>{s.speaker}（{s.emotion}）：{s.dialogue}</p>}</section>)}</div>}<div className="actions"><button onClick={()=>download(new Blob([proposal.text||JSON.stringify(proposal.shots,null,2)],{type:'text/plain'}),'agent-proposal.txt').catch(report)}>下载建议</button><button onClick={()=>setProposal(undefined)}>暂不应用</button>{proposal.shots&&<button onClick={async()=>{if(await confirmAction('用提案替换当前话全部分镜？旧分镜保留在历史版本中。'))applyProposal(true);}}>替换分镜</button>}<button className="primary" onClick={()=>applyProposal()}>{proposal.shots?'追加到当前话':'应用修订'}</button></div></Modal>}
 {skill&&<Modal wide title="文字分镜 Skill" onClose={()=>setSkill('')}><pre className="skill-text">{skill}</pre><div className="actions"><button onClick={()=>download(new Blob([skill],{type:'text/markdown'}),'SKILL.md').catch(report)}>下载 Skill</button></div></Modal>}
 {snapshot&&<Modal wide title={`历史版本 ${snapshot.project.revision}`} onClose={()=>setSnapshot(undefined)}><div className="snapshot-content"><h2>{snapshot.project.name}</h2>{snapshot.project.chapters.map((c:any)=><section key={c.id}><h3>{c.title}</h3>{c.episodes.map((e:any)=><details open key={e.id}><summary>{e.title} · {e.shots.length} 镜</summary><pre>{e.script}</pre>{e.shots.map((s:any)=><p key={s.id}>{s.title} · {s.duration}s：{s.description}</p>)}</details>)}</section>)}<h3>资产（{snapshot.project.assets.length}）</h3>{snapshot.project.assets.map((a:any)=><p key={a.id}>{a.name}：{a.description}</p>)}</div><div className="actions"><button onClick={()=>download(new Blob([JSON.stringify(snapshot.project,null,2)],{type:'application/json'}),'story-version-'+snapshot.project.revision+'.json').catch(report)}>下载完整快照</button><button className="primary" onClick={async()=>{try{await flush();const result=await post<Project>(base+'/history/'+snapshot.id+'/restore',{revision:current.current!.revision});selectProject(result);setSnapshot(undefined);}catch(e){report(e);}}}><History size="0.9375rem"/>恢复此版本（保留当前历史）</button></div></Modal>}
 {p&&e&&review&&<ReviewDialog revision={p.revision} reviewsRevision={changes?.reviews} mode={review} onModeChange={mode=>updateView({review:mode})} key={p.id+e.id} pid={p.id} eid={e.id} title={e.title} assets={p.assets} prompt_prefix={p.prompt_prefix} prompt_suffix={p.prompt_suffix} plan={e.mv??undefined} shots={e.shots}
   width={p.width} height={p.height} fps={p.fps} saveStatus={status}
   onAnnotate={(id,text)=>updateShot(id,{review_annotation:text})}
   onSave={async()=>{await flush();return current.current!.revision;}} onClose={()=>updateView({review:null})}/>}
 {showShotSettings&&p&&tab==='shots'&&<Modal title="分镜设置" onClose={()=>setShowShotSettings(false)} footer={<button className="primary" onClick={()=>setShowShotSettings(false)}>完成</button>}><div className="shot-project-settings"><p className="hint">画幅和帧率用于当前剧的所有分镜，修改后自动保存。</p><div className="fields"><label>宽度（像素）<input type="number" step={32} value={p.width} onChange={ev=>edit(p=>{p.width=+ev.target.value;})}/></label><label>高度（像素）<input type="number" step={32} value={p.height} onChange={ev=>edit(p=>{p.height=+ev.target.value;})}/></label><label>帧率<input type="number" value={p.fps} onChange={ev=>edit(p=>{p.fps=+ev.target.value;})}/></label></div><label className="shot-export-group"><input type="checkbox" checked={group} onChange={ev=>updateView({group:ev.target.checked})}/>导出时合并相邻同场景镜头</label></div></Modal>}
 {promptPreview&&p&&promptPreview.pid===p.id&&<ShotPromptPreview key={promptPreview.shot} pid={p.id} plan={promptPreview.plan} error={imageErrors['shot:'+promptPreview.shot]} busy={!!busy} onClose={()=>setPromptPreview(undefined)} onGenerate={prompt=>generate('shot',promptPreview.shot,prompt,promptPreview.plan.revision)}/>}
 {inserting&&<Modal title="插入分镜" onClose={()=>setInserting(undefined)}><fieldset className="insert-position"><legend>插入位置</legend><label><input type="radio" name="insert-position" checked={insertPosition==='before'} onChange={()=>setInsertPosition('before')}/>当前分镜前</label><label><input type="radio" name="insert-position" checked={insertPosition==='after'} onChange={()=>setInsertPosition('after')}/>当前分镜后</label></fieldset><label className="insert-copy"><input type="checkbox" checked={copyShot} onChange={event=>setCopyShot(event.target.checked)}/>复制当前分镜内容</label><div className="actions"><button onClick={()=>setInserting(undefined)}>取消</button><button className="primary" onClick={()=>{edit(project=>{const episode=project.chapters.flatMap(c=>c.episodes).find(x=>x.id===inserting.episode);const index=episode?.shots.findIndex(x=>x.id===inserting.shot)??-1;if(!episode||index<0)return;const original=episode.shots[index];insertShot(episode,original.id,insertPosition,copyShot,shotImages(original,jobs));});setInserting(undefined);}}>插入</button></div></Modal>}
 {showJobs&&p&&<Modal wide title="图片与配音任务" onClose={()=>setShowJobs(false)} footer={jobs.filter(j=>j.id===selectedJobId).map(j=><React.Fragment key={j.id}><div className="actions">{j.path&&<><button onClick={()=>request(base+'/'+j.path).then(r=>r.blob()).then(b=>download(b,j.id+(j.kind==='speech'?'.wav':'.png'))).catch(report)}><Download size="0.8125rem"/>下载</button>{j.kind!=='board'&&<button className="primary" onClick={()=>applyImage(j)}><Check size="0.8125rem"/>应用</button>}</>}{['queued','running'].includes(j.status)&&<button onClick={()=>post<Job>(base+'/jobs/'+j.id+'/cancel',{}).then(r=>setJobs(jobs=>jobs.map(j=>j.id===r.id?r:j))).catch(report)}>取消任务</button>}</div></React.Fragment>)}><div className="job-grid">{jobs.map(j=><article key={j.id} className={selectedJobId===j.id?'selected':''}><button aria-pressed={selectedJobId===j.id} onClick={()=>setSelectedJobId(j.id)}>{selectedJobId===j.id?'已选择':'选择任务'}</button>{j.path?<Media pid={p.id} path={j.path} audio={j.kind==='speech'}/>:<div className="job-progress"><span>{({queued:'排队中',running:'生成中',failed:'失败',cancelled:'已取消'} as any)[j.status]||j.status}</span><b>{j.progress||0}%</b></div>}<p>{j.kind==='speech'?'对白配音 · '+j.duration?.toFixed(1)+' 秒':j.kind==='board'?'连续故事板总览':j.kind==='asset'?'资产设定图':'分镜效果图'}</p>{j.warnings?.map(w=><p className="warning" key={w}>{w}</p>)}{j.text&&<p>{j.text}</p>}{j.error&&<p className="warning">{j.error}</p>}{j.sync_error&&<p className="warning">状态读取失败，正在重试：{j.sync_error}</p>}</article>)}{!jobs.length&&<div className="empty">还没有任务。可从资产、分镜或对白中开始生成。</div>}</div></Modal>}
 </div>;
}
initializeTheme('story');
initializeTypography();
initializeUIPreferences();
enableFullscreenShortcut();
createRoot(document.getElementById('root')!).render(<App/>);
