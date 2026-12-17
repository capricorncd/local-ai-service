import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {isTauri} from '@tauri-apps/api/core';
import {open} from '@tauri-apps/plugin-dialog';
import {api,apiBase} from './api';
import {useLiveResource} from './liveData';
import {matchReviewShot,type ReviewCursor} from './reviewReport';
import type {Asset,Shot} from './types';
import {ReviewPlaybackLayout} from './ReviewPlaybackLayout';
import './ShotReview.css';

type Saved={annotation:string;revision:number;updated:string};
type ReviewShot=Saved&{n:number;t:number;e:number;title:string;source_shot_id?:string;action:string;roles:string;flags:string[];count:number[];note:string;redo:boolean};
type Report={version_id:string;version_name:string;episode_title:string;shots:ReviewShot[]};
type Draft={text:string;revision:number};
type Flush=()=>Promise<void>;
const nothing:Flush=async()=>{};
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

type Cursor=React.MutableRefObject<ReviewCursor|null>;
type FilmLayout={assets:Asset[];boardShots:Shot[];ratio:number;fps:number;onlyNotes:boolean;onShotChange:()=>void;reviewsRevision?:number};
export function FilmImport({busy,onImport,onCancel}:{busy:boolean;onImport:(path:string,name:string)=>void;onCancel:()=>void}){
 const [path,setPath]=useState(''),[name,setName]=useState(''),[error,setError]=useState('');
 return <div className="review-import">
    <label>审片页或 MP4<input aria-label="审片文件路径" value={path} onChange={e=>setPath(e.target.value)} placeholder="本机文件的完整路径"/></label>
    {isTauri()&&<button onClick={async()=>{try{const p=await open({multiple:false,filters:[{name:'逐镜审片或成片',extensions:['html','htm','mp4']}]});if(typeof p==='string')setPath(p)}catch(e){setError(message(e))}}}>选择文件</button>}
    <label>版本名称<input value={name} maxLength={200} placeholder="可选" onChange={e=>setName(e.target.value)}/></label>
    <button disabled={busy||!path.trim()} onClick={()=>onImport(path,name)}>导入</button>
    <button type="button" disabled={busy} onClick={onCancel}>取消导入</button>
    <small>审片页会带入各版成片、镜头时间和已有备注。导入工程成片可读取该版时间线；其他 MP4 按本话启用的分镜时长定位。</small>
    {error&&<p role="alert">{error}</p>}
  </div>;
}

type VersionProps=FilmLayout&{path:string;register:React.MutableRefObject<Flush>;busy:boolean;cursor:Cursor};
export function FilmReview({path,...player}:VersionProps){
 const [report,setReport]=useState<Report|null>(null),[url,setUrl]=useState(''),[error,setError]=useState('');
 useLiveResource<Report>(path,player.reviewsRevision,setReport,e=>setError(message(e)));
 useEffect(()=>{let active=true;const abort=new AbortController();
  Promise.all([api<{query:string}>(path+'/playback',{method:'POST',signal:abort.signal}),apiBase()])
   .then(([p,b])=>{if(active)setUrl(b+path+'/video?'+p.query)}).catch(e=>{if(active)setError(message(e))});
  return()=>{active=false;abort.abort()}},[path]);
 if(error&&(!report||!url))return <p role="alert">{error}</p>;
 return report&&url?<ReviewPlayer initial={report} url={url} path={path} {...player}/>:<p role="status">正在读取镜头…</p>;
}

function ReviewPlayer({initial,url,path,register,busy,cursor,assets,boardShots,ratio,fps,onlyNotes,onShotChange}:VersionProps&{initial:Report;url:string}){
 const [openingIndex]=useState(()=>matchReviewShot(initial.shots,cursor.current));
 const [shots,setShots]=useState(initial.shots),[index,setIndex]=useState(openingIndex),[ready,setReady]=useState(false);
 const startRef=useRef(initial.shots[openingIndex].t);
 const [time,setTime]=useState(startRef.current),[end,setEnd]=useState(initial.shots[initial.shots.length-1].e),[playing,setPlaying]=useState(false);
 const [problem,setProblem]=useState(''),[notice,setNotice]=useState(''),[mediaError,setMediaError]=useState('');
 const [conflict,setConflict]=useState<ReviewShot|null>(null);
 const [drafts,setDrafts]=useState<Record<number,Draft>>({});
 const pending=useRef<Record<number,Draft>>({}),saved=useRef(initial.shots),timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
 // A film version has fixed cut points. Only its annotations can change.
 const timeline=useRef(initial.shots).current;
 useEffect(()=>{
  const updates=new Map(initial.shots.map(shot=>[shot.n,shot]));
  const merged=saved.current.map(shot=>{
   const remote=updates.get(shot.n);
   return remote&&remote.revision>shot.revision?remote:shot;
  });
  if(merged.some((shot,i)=>shot!==saved.current[i])){saved.current=merged;setShots(merged);}
 },[initial.shots]);
 const writing=useRef<Promise<void>|null>(null),video=useRef<HTMLVideoElement>(null),limit=useRef<ReviewShot|null>(null),live=useRef(true);
 const current=shots[index],draftKey='story-film-notes:'+path;
 useEffect(()=>{cursor.current={title:current.title,source_shot_id:current.source_shot_id};onShotChange();},[current.n,current.title,current.source_shot_id,cursor,onShotChange]);
 const syncDrafts=useCallback(()=>{
  const snapshot={...pending.current};setDrafts(snapshot);
  try{if(Object.keys(snapshot).length)localStorage.setItem(draftKey,JSON.stringify(snapshot));else localStorage.removeItem(draftKey)}catch{/* Server persistence remains available. */}
 },[draftKey]);
 const flush=useCallback(async()=>{
  clearTimeout(timer.current);
  if(writing.current)return writing.current;
  const run=async()=>{
   for(;;){
    const first=Object.entries(pending.current)[0];if(!first)break;
    const n=Number(first[0]),sent=first[1];
    let reply:Saved;
    try{reply=await api<Saved>(path+'/shots/'+n+'/annotation',{method:'PUT',body:JSON.stringify({annotation:sent.text,revision:sent.revision})})}
    catch(e){
     if(message(e).includes('其他窗口')){
      const fresh=(await api<Report>(path)).shots.find(s=>s.n===n);
      if(live.current&&fresh)setConflict(fresh);
     }
     throw e;
    }
    if(live.current)setConflict(null);
    saved.current=saved.current.map(s=>s.n===n?{...s,...reply}:s);
    const latest=pending.current[n];
    if(latest?.text===sent.text)delete pending.current[n];else if(latest)pending.current[n]={...latest,revision:reply.revision};
    if(live.current){setShots(saved.current);syncDrafts();setNotice('已保存');setProblem('')}
   }
  };
  const job=run();writing.current=job;
  try{await job}catch(e){if(live.current)setProblem(message(e));throw e}finally{writing.current=null}
 },[path,syncDrafts]);
 useEffect(()=>{
  live.current=true;register.current=flush;
  try{const value=JSON.parse(localStorage.getItem(draftKey)||'{}');
   for(const s of saved.current){const d=value?.[s.n];if(typeof d?.text==='string'&&Number.isInteger(d.revision)&&d.text!==s.annotation)pending.current[s.n]=d}
   syncDrafts();if(Object.keys(pending.current).length)setNotice('已恢复本机草稿')
  }catch{/* Ignore invalid recovery state. */}
  return()=>{live.current=false;clearTimeout(timer.current);register.current=nothing}
 },[draftKey,register,flush,syncDrafts]);
 function edit(text:string){
  pending.current[current.n]={text,revision:pending.current[current.n]?.revision??current.revision};
  syncDrafts();setNotice('待保存');clearTimeout(timer.current);
  timer.current=setTimeout(()=>{void flush().catch(()=>{})},550);
 }
 async function reconcile(keep:boolean){
  try{
   await writing.current?.catch(()=>{});
   if(!conflict)return;
   const n=conflict.n;
   if(pending.current[n]){
    if(keep)pending.current[n]={...pending.current[n],revision:conflict.revision};
    else delete pending.current[n];
   }
   saved.current=saved.current.map(s=>s.n===n?conflict:s);setShots(saved.current);
   syncDrafts();setConflict(null);setProblem('');await flush();
  }catch(e){setProblem(message(e))}
 }
 const cards=useMemo(()=>shots.map(s=>({id:s.source_shot_id||String(s.n),number:s.n,title:s.title,start:s.t,duration:s.e-s.t,
  marked:!!((drafts[s.n]?.text??s.annotation).trim()||s.note||s.flags.length)})),[shots,drafts]);
 const boardShot=boardShots.find(s=>s.id===current.source_shot_id);
 function seek(seconds:number){
  const next=Math.max(0,Math.min(end,seconds));
  limit.current=null;startRef.current=next;setTime(next);
  const el=video.current;if(el&&ready)el.currentTime=next;
  const i=shots.findIndex(s=>s.t<=next+1e-6&&next<s.e-1e-6);
  if(i>=0)setIndex(i);else if(next>=shots[shots.length-1].e)setIndex(shots.length-1);
 }
 function play(){
  const el=video.current;if(el)void el.play().catch(e=>setMediaError(message(e)));
 }
 function select(i:number){
  const s=shots[i];seek(s.t);setIndex(i);
  if(ready){limit.current=s;play()}
 }
 function toggle(){
  const el=video.current;if(!el||!ready)return;
  if(!el.paused){el.pause();return}
  if(el.ended)seek(0);limit.current=null;play();
 }
 const track=useCallback(()=>{
  const el=video.current;if(!el||el.readyState<1||el.seeking)return;
  const stop=limit.current;
  if(stop&&el.currentTime>=stop.e-.001){
   limit.current=null;el.pause();el.currentTime=Math.max(stop.t,stop.e-.025);setTime(el.currentTime);return;
  }
  setTime(el.currentTime);
  const i=timeline.findIndex(s=>s.t<=el.currentTime+1e-6&&el.currentTime<s.e-1e-6);
  if(i>=0)setIndex(i);
 },[timeline]);
 useEffect(()=>{const el=video.current;if(!el)return;
  let frame=0;const tick=()=>{track();frame=el.requestVideoFrameCallback(tick)};
  if(typeof el.requestVideoFrameCallback==='function')frame=el.requestVideoFrameCallback(tick);
  return()=>{if(frame)el.cancelVideoFrameCallback(frame);el.pause()}
 },[track]);
 return <ReviewPlaybackLayout assets={assets} label="预览片" cards={cards} index={index} fps={fps} ratio={ratio} time={time} end={end}
  ready={ready} playing={playing} onlyNotes={onlyNotes} onSelect={select} onSeek={seek} onToggle={toggle}
  camera={boardShot&&[boardShot.shot_size,boardShot.angle,boardShot.camera_move].filter(Boolean).join(' · ')}
  description={current.action||boardShot?.description}
  media={<video ref={video} src={url} playsInline preload="metadata" aria-label="审片成片"
   onLoadedMetadata={e=>{const el=e.currentTarget;if(Number.isFinite(el.duration))setEnd(el.duration);
    if(initial.shots[initial.shots.length-1].e>el.duration+.25)setMediaError('分镜时间超过成片时长，请核对导入的版本。');
    el.currentTime=startRef.current;setReady(true)}}
   onTimeUpdate={track} onSeeked={track} onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)}
   onError={()=>{setReady(false);setMediaError('成片无法播放，请检查视频文件和编码。')}}/>}
  status={mediaError&&<p role="alert" className="sb-error">{mediaError}</p>}
  notes={<>
   <label>本镜批注<textarea aria-label="本镜批注" maxLength={20000} rows={3} disabled={busy} value={drafts[current.n]?.text??current.annotation} onFocus={()=>video.current?.pause()} onChange={e=>edit(e.target.value)} placeholder="记录需要修改的位置或审片意见"/></label>
   <small aria-live="polite">{problem?'批注尚未保存':Object.keys(drafts).length?'待保存':notice}</small>
   {problem&&<div role="alert">{problem}<div className="review-toolbar"><button onClick={()=>void flush().catch(()=>{})}>重试保存</button>
   {conflict&&<><p>第 {conflict.n} 镜 · {conflict.title}<br/>服务器批注：{conflict.annotation||'（空）'}<br/>本机批注：{drafts[conflict.n]?.text||'（空）'}</p><button onClick={()=>void reconcile(true)}>保留本机批注</button><button onClick={()=>void reconcile(false)}>采用服务器批注</button></>}</div></div>}
   {current.roles&&<small>角色　{current.roles}</small>}{!!current.count.length&&<small>抽帧脸数　{current.count.join(' / ')}</small>}
   {current.flags.map(f=><p key={f} className="review-flag">{f}</p>)}{current.note&&<p className="review-source-note">{current.note}</p>}
  </>}/>;
}
