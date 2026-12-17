import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ComponentProps} from 'react';
import {ChevronDown} from 'lucide-react';
import {Select} from '@local-ai/ui';
import {Modal} from './components';
import {api,download,post} from './api';
import {useLiveResource} from './liveData';
import {StoryboardPlayer} from './StoryboardPlayer';
import {FilmImport,FilmReview} from './ShotReview';
import {reviewText,type ReviewMode,type ReviewReport,type ReviewCursor} from './reviewReport';
import {readViewData,writeViewData} from './workspaceSession';

type BoardSnapshot=Pick<ComponentProps<typeof StoryboardPlayer>,'shots'|'plan'|'width'|'height'|'fps'|'assets'|'prompt_prefix'|'prompt_suffix'>;
type FilmVersion={id:string;name:string;created:string};
type Props=Omit<ComponentProps<typeof StoryboardPlayer>,'cursor'|'onShotChange'|'busy'|'onlyNotes'>&{
 eid:string;title:string;revision:number;reviewsRevision?:number;mode:ReviewMode;onModeChange:(mode:ReviewMode)=>void;onSave:()=>Promise<number>;onClose:()=>void;
};

export function ReviewDialog({eid,title,revision,reviewsRevision,mode,onModeChange,onSave,onClose,...board}:Props){
 const key='review:'+board.pid+':'+eid;
 const [saved]=useState(()=>readViewData(key));
 const [versions,setVersions]=useState<FilmVersion[]|null>(null),[adding,setAdding]=useState(false);
 const [importCount,setImportCount]=useState(0),[versionsError,setVersionsError]=useState('');
 const [version,setVersion]=useState(typeof saved.version==='string'?saved.version:''),[working,setBusy]=useState(false);
 const [error,setError]=useState(''),[notice,setNotice]=useState('');
 const [onlyNotes,setOnlyNotes]=useState(saved.onlyNotes===true);
 const [boardRevision,setBoardRevision]=useState<number|null>(typeof saved.roundNumber==='number'&&Number.isSafeInteger(saved.roundNumber)?saved.roundNumber:null);
 const [past,setPast]=useState<{number:number;stamp:string}[]>([]),[history,setHistory]=useState<{revision:number;board:BoardSnapshot}|null>(null);
 const [listRevision,setListRevision]=useState(-1);
 const menu=useRef<HTMLDetailsElement>(null),locked=useRef(false);
 const cursor=useRef<ReviewCursor|null>(typeof saved.title==='string'?{title:saved.title,source_shot_id:typeof saved.source_shot_id==='string'?saved.source_shot_id:undefined}:null);
 const saveView=useCallback(()=>writeViewData(key,{version,onlyNotes,roundNumber:boardRevision,...cursor.current}),[key,version,onlyNotes,boardRevision]);
 useLayoutEffect(saveView,[saveView]);
 const filmSave=useRef<()=>Promise<void>>(async()=>{});
 const base='/v1/projects/'+encodeURIComponent(board.pid)+'/episodes/'+encodeURIComponent(eid);
 const films=base+'/reviews';
 useLiveResource<FilmVersion[]>(films,reviewsRevision,rows=>{
  setVersions(rows);setVersionsError('');
  setVersion(selected=>rows.some(row=>row.id===selected)?selected:(rows[0]?.id??''));
  if(!rows.length&&mode==='film')onModeChange('storyboard');
 },e=>setVersionsError(e instanceof Error?e.message:String(e)),importCount);
 useEffect(()=>{
  if(mode!=='storyboard'||listRevision===revision)return;
  let active=true;
  api<{number:number;stamp:string}[]>(base+'/storyboard-review/rounds').then(rows=>{if(active){setPast(rows);setListRevision(revision)}}).catch(e=>{if(active)setError(String(e))});
  return()=>{active=false};
 },[base,mode,listRevision,revision]);
 useEffect(()=>setListRevision(-1),[reviewsRevision]);
 const loadingBoard=mode==='storyboard'&&boardRevision!==null&&history?.revision!==boardRevision;
 const busy=working||loadingBoard;
 useEffect(()=>{
  if(!loadingBoard||boardRevision===null)return;
  let active=true;
  api<{preview:BoardSnapshot}>(base+'/storyboard-review?preview=true&round_number='+boardRevision)
   .then(r=>{if(active)setHistory({revision:boardRevision,board:{...r.preview,plan:r.preview.plan??undefined}})})
   .catch(e=>{if(active){setError(String(e));setHistory(null);setBoardRevision(null)}});
  return()=>{active=false};
 },[base,boardRevision,loadingBoard]);
 async function run(action:(revision?:number)=>void|Promise<void>){
  if(locked.current)return;
  locked.current=true;setBusy(true);setError('');setNotice('');
  try{
   const revision=mode==='storyboard'?(history?.revision??await onSave()):undefined;
   if(mode==='film')await filmSave.current();
   await action(revision);
  }catch(e){setError(e instanceof Error?e.message:String(e))}
  finally{locked.current=false;setBusy(false)}
 }
 function exportReport(markdown:boolean,copy:boolean){
  if(menu.current)menu.current.open=false;
  void run(async revision=>{
   const path=mode==='storyboard'?base+'/storyboard-review?'+(history?'round_number=':'revision=')+revision:base+'/reviews/'+version;
   const report=await api<ReviewReport>(path),text=reviewText(report,markdown);
   if(copy){
    await navigator.clipboard.writeText(text);
    setNotice('已复制'+report.shots.length+'镜');
   }else{
    const name=[report.episode_title,report.version_name||'分镜 v'+report.project_revision,'审镜结果'].join(' · ').replace(/[<>:"/\\|?*]/g,'_');
    await download(new Blob([text],{type:markdown?'text/markdown;charset=utf-8':'text/plain;charset=utf-8'}),name+(markdown?'.md':'.txt'));
   }
  });
 }
 function importFilm(path:string,name:string){
  void run(async()=>{
   const [added]=await post<{id:string}[]>(films+'/import',{path,name});
   setVersion(added.id);setVersions(null);setAdding(false);setImportCount(count=>count+1);onModeChange('film');
  });
 }
 const canExport=mode==='storyboard'?!!(history?.board.shots??board.shots).length:!!versions?.some(v=>v.id===version);
 const footer=<div className="review-footer">
  <div role="group" aria-label="审镜模式" className="review-switch" title={versions?.length===0?'本话暂无预览片':undefined}>
   {(['storyboard','film'] as const).map(value=><button key={value} type="button" disabled={busy||!versions?.length} aria-pressed={mode===value}
    onClick={()=>{if(mode!==value)void run(()=>{setAdding(false);onModeChange(value)})}}>{value==='storyboard'?'分镜':'预览片'}</button>)}
  </div>
  <div className="review-version-slot">
   {mode==='storyboard'?<label>版本 <Select aria-label="分镜版本" value={boardRevision??'current'} disabled={busy}
    onFocus={()=>{setListRevision(-1)}}
    onChange={e=>{const value=e.target.value;if(value==='import'){setAdding(true);return}void run(()=>{setAdding(false);setHistory(null);setBoardRevision(value==='current'?null:Number(value))})}}>
    <option value="current">当前草稿</option>
    {past.map(r=><option key={r.number} value={r.number}>版本 {r.number}（{r.stamp}）</option>)}
    {versions?.length===0&&<option value="import">导入预览片…</option>}
   </Select></label>:<label>版本 <Select aria-label="成片版本" disabled={busy||!versions?.length} value={version}
    onChange={e=>{const id=e.target.value;if(id==='import'){setAdding(true);return}void run(()=>{setVersion(id);setAdding(false)})}}>
    {versions?.map(v=><option key={v.id} value={v.id}>{v.name}{versions.some(other=>other.id!==v.id&&other.name===v.name)?' · '+new Date(v.created).toLocaleString():''}</option>)}
    <option value="import">导入审片版本…</option>
   </Select></label>}
  </div>
  {mode==='storyboard'&&boardRevision===null&&<button type="button" disabled={busy||!board.shots.length} onClick={()=>void run(async savedRevision=>{
   const result=await post<{number:number;stamp:string}>(base+'/storyboard-review/rounds?revision='+savedRevision,{});
   setPast(rows=>[result,...rows.filter(row=>row.number!==result.number)]);setListRevision(-1);setNotice('已保存版本 '+result.number);
  })}>完成本轮</button>}
  <label className="review-filter" title="只看有备注的镜头">
   <input type="checkbox" aria-label="只看有备注的镜头" checked={onlyNotes} onChange={e=>setOnlyNotes(e.target.checked)}/>
   <span className="filter-full">只看有备注的镜头</span><span className="filter-short" aria-hidden="true">有备注</span>
  </label>
  <span className="review-export-status" role="status">{notice}</span>
  <details className="review-export" ref={menu} onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node|null))e.currentTarget.open=false}}
   onKeyDown={e=>{if(e.key==='Escape'&&menu.current?.open){e.preventDefault();e.stopPropagation();menu.current.open=false;menu.current.querySelector('summary')?.focus()}}}>
   <summary role="button" aria-disabled={busy||!canExport} onClick={e=>{if(busy||!canExport)e.preventDefault()}}>导出 <ChevronDown aria-hidden="true" size="var(--ui-dropdown-arrow-size)"/></summary>
   <div className="review-export-options">
    <button type="button" onClick={()=>exportReport(true,false)}>保存 Markdown（.md）</button>
    <button type="button" onClick={()=>exportReport(false,false)}>保存纯文本（.txt）</button>
    <button type="button" onClick={()=>exportReport(true,true)}>复制 Markdown 到剪贴板</button>
    <button type="button" onClick={()=>exportReport(false,true)}>复制纯文本到剪贴板</button>
   </div>
  </details>
 </div>;
 return <Modal wide title={title+' · 镜头审片'} onClose={()=>void run(onClose)} footer={footer}>
  <div className="review-workspace">
   {versionsError&&<p className="sb-error" role="alert">{versionsError}</p>}
   {error&&<p className="sb-error" role="alert">{error}</p>}
   {adding&&<FilmImport busy={busy} onImport={importFilm} onCancel={()=>setAdding(false)}/>}
   {loadingBoard?<p role="status">正在读取历史分镜…</p>:mode==='storyboard'?<StoryboardPlayer key={history?.revision??'current'} {...board} {...history?.board}
     cursor={cursor} onShotChange={saveView} busy={busy} onlyNotes={onlyNotes} readOnly={!!history} saveStatus={history?'历史分镜 · 只读':board.saveStatus}/>:
    versions&&version?<FilmReview key={version} path={films+'/'+version} reviewsRevision={reviewsRevision} assets={board.assets} boardShots={board.shots} ratio={board.width/board.height} fps={board.fps||24} onlyNotes={onlyNotes} register={filmSave} busy={busy} cursor={cursor} onShotChange={saveView}/>:<p role="status">正在读取审片版本…</p>}
  </div>
 </Modal>;
}
