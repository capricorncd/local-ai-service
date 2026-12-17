import {useEffect,useMemo,useRef,useState,type Ref} from 'react';
import {DialogActions} from '@local-ai/ui';
import {RotateCw} from 'lucide-react';
import type {Karaoke} from './LyricsPanel';
import {t} from './i18n';
import {KaraokeEditor,type KaraokeEditorHandle,type RealignRange,type RealignResult} from './KaraokeEditor';
import {formatLyricTime,playbackWords,stageLineIndex} from './karaokeTiming';
import {VOCAL_DELIVERIES,VOCAL_PARTS,vocalTone} from './vocalParts';
import {recordingSource} from './playbackQueue';
export function KaraokePlayer({data,source,api,base,onSave,onRealignSong,alignmentJobId,editorRef,dialogActions=false}:{onSave?:(data:Karaoke)=>Promise<void>;onRealignSong?:()=>void;data:Karaoke;source:string;api:(path:string,options?:RequestInit)=>Promise<any>;base:string;alignmentJobId?:string;editorRef?:Ref<KaraokeEditorHandle>;dialogActions?:boolean}){
 const [editing,setEditing]=useState(false);
 const [draftPreview,setDraftPreview]=useState<Karaoke|null>(null);
 const [recoveryDraft,setRecoveryDraft]=useState<Karaoke|null>(null),[loadingDraft,setLoadingDraft]=useState(false);
 const audio=useRef<HTMLAudioElement>(null),apiRef=useRef(api);apiRef.current=api;
 const previewEnd=useRef<number|null>(null);
 const playAttempt=useRef(0);
 const realignRequest=useRef<AbortController|null>(null);
 useEffect(()=>()=>{realignRequest.current?.abort();},[alignmentJobId]);
 const[preview,setPreview]=useState(''),[error,setError]=useState(''),[time,setTime]=useState(0);
 const [playing,setPlaying]=useState(false);
 const [audioDuration,setAudioDuration]=useState<number|null>(null);
 const durationMs=audioDuration??data.duration_ms;
 useEffect(()=>{
  let request:AbortController;
  const linked=source.endsWith('/playback-versions/default');
  function load(){
   request?.abort();
   const controller=new AbortController();
   request=controller;
   audio.current?.pause();
   setPreview('');setError('');setPlaying(false);setTime(0);setAudioDuration(null);
   apiRef.current('/v1/playback',{method:'POST',signal:controller.signal,body:JSON.stringify({source,...(linked?{include_duration:true}:{})})})
    .then(result=>{
     if(controller.signal.aborted)return;
     if(result.duration_ms>0)setAudioDuration(result.duration_ms);
     setPreview(base+result.url);
    }).catch(error=>{if(!controller.signal.aborted)setError(String(error));});
  }
  function changed(event:Event){
   if((event as CustomEvent<string>).detail===recordingSource(source)){
    realignRequest.current?.abort();
    load();
   }
  }
  load();
  if(linked)window.addEventListener('song-playback-files-changed',changed);
  return ()=>{request.abort();window.removeEventListener('song-playback-files-changed',changed);};
 },[source,base]);
 useEffect(()=>{
  const el=audio.current;
  if(!el)return;
  let frame=0;
  const update=()=>{
   const end=previewEnd.current;
   if(end!==null&&!el.seeking&&el.currentTime>=end){
    previewEnd.current=null;
    el.pause();
    el.currentTime=end;
   }
   setTime(el.currentTime*1000);
  };
  const tick=()=>{update();if(!el.paused&&!el.ended)frame=requestAnimationFrame(tick);};
  const play=()=>{setPlaying(true);cancelAnimationFrame(frame);tick();};
  const stop=()=>{if(el.paused||el.ended){setPlaying(false);if(el.ended)previewEnd.current=null;playAttempt.current++;cancelAnimationFrame(frame);update();}};
  el.addEventListener('play',play);
  el.addEventListener('pause',stop);
  el.addEventListener('ended',stop);
  el.addEventListener('timeupdate',update);
  return()=>{
   previewEnd.current=null;
   playAttempt.current++;
   cancelAnimationFrame(frame);
   el.removeEventListener('play',play);
   el.removeEventListener('pause',stop);
   el.removeEventListener('ended',stop);
   el.removeEventListener('timeupdate',update);
  };
 },[preview]);
 function stopPreview(position?:number){
  playAttempt.current++;
  previewEnd.current=null;
  const el=audio.current;
  if(!el)return;
  el.pause();
  if(position!==undefined){el.currentTime=position/1000;setTime(position);}
 }
 async function playLine(start:number,end:number){
  const el=audio.current;
  if(!el)return;
  if(Number.isFinite(el.duration)&&start/1000>=el.duration)throw Error(t('开始时间超出音频时长'));
  const attempt=++playAttempt.current;
  previewEnd.current=end/1000;
  try{
   el.currentTime=start/1000;
   setTime(start);
   await el.play();
  }catch(error){
   if(playAttempt.current!==attempt)return;
   previewEnd.current=null;
   throw error;
  }
 }
 function finishEditing(){
  realignRequest.current?.abort();
  playAttempt.current++;
  if(previewEnd.current!==null){
   previewEnd.current=null;
   audio.current?.pause();
  }
  setDraftPreview(null);
  setEditing(false);
 }
 async function realign(ranges:RealignRange[],all:boolean):Promise<RealignResult>{
  const controller=new AbortController();realignRequest.current=controller;
  const options={signal:controller.signal};
  try{
   const {line_index,...bounds}=ranges[0];
   const path=all?'realign':line_index+'/realign';
   let job=await apiRef.current(`/v1/lyrics/jobs/${alignmentJobId}/lines/${path}`,{...options,method:'POST',body:JSON.stringify(all?{lines:ranges}:bounds)});
   while(['queued','running'].includes(job.status)){
    controller.signal.throwIfAborted();
    await new Promise<void>((resolve,reject)=>{
     const abort=()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'));};
     const timer=setTimeout(()=>{controller.signal.removeEventListener('abort',abort);resolve();},1000);
     controller.signal.addEventListener('abort',abort,{once:true});
    });
    job=await apiRef.current('/v1/jobs/'+job.id,options);
   }
   controller.signal.throwIfAborted();
   if(job.status!=='succeeded'||(all?!Array.isArray(job.result?.lines):!job.result?.line))throw Error(job.error||t('重新对齐失败，原时间已保留'));
   return all?job.result:{lines:[{line_index,line:job.result.line}],errors:[]};
  }finally{if(realignRequest.current===controller)realignRequest.current=null;}
 }
 async function startEditing(){
  setLoadingDraft(true);setError('');setRecoveryDraft(null);
  try{
   if(alignmentJobId){const response=await apiRef.current(`/v1/lyrics/jobs/${alignmentJobId}/draft`);if(response.draft)setRecoveryDraft(response.draft);}
   setEditing(true);
  }catch(error){setError(String(error));}finally{setLoadingDraft(false);}
 }
 const active=data.lines.findIndex(l=>l.start_ms!==null&&l.end_ms!==null&&time>=l.start_ms&&time<l.end_ms);
 return <div className={'karaoke-player'+(dialogActions&&editing?' karaoke-player-dialog':'')}>
  {onRealignSong&&!editing&&<DialogActions>
   <button type="button" className="button light song-lyrics-realign" disabled={loadingDraft} onClick={onRealignSong}><RotateCw size={15}/>{t('重新对齐')}</button>
  </DialogActions>}
  <div className="karaoke-player-preview">
   {error&&<p role="alert" className="song-error">{error}</p>}
   <KaraokeStage data={draftPreview??data} time={time}/>
   {preview&&<audio ref={audio} controls src={preview} onSeeking={e=>setTime(e.currentTarget.currentTime*1000)} onSeeked={e=>setTime(e.currentTarget.currentTime*1000)}/>}
   <div className="karaoke-toolbar">
    <span className="mono">{formatLyricTime(time)} / {formatLyricTime(durationMs)}</span>
    {onSave&&!editing&&<button className="button light" disabled={loadingDraft} onClick={()=>void startEditing()}>{t('手动校正')}</button>}
   </div>
  </div>
  <div className="karaoke-player-content">
   {editing&&onSave
    ? <KaraokeEditor editorRef={editorRef} recoveryDraft={recoveryDraft} draftId={alignmentJobId} data={data} durationMs={durationMs} time={()=>audio.current?audio.current.currentTime*1000:time} playbackTime={time} dialogActions={dialogActions} onDraftChange={setDraftPreview} onPlayLine={preview?playLine:undefined} playing={playing} onSeek={stopPreview} onRealign={alignmentJobId?realign:undefined} onAbortRealign={()=>realignRequest.current?.abort()} onCancel={finishEditing} onSave={onSave}/>
    : <div className="karaoke-transcript">{data.lines.map((l,i)=><button key={i} data-vocal-tone={vocalTone(l.vocal_parts)} className={'karaoke-seek '+(active===i?'active':'')} disabled={l.start_ms===null||!preview} onClick={()=>{if(audio.current&&l.start_ms!==null){audio.current.currentTime=l.start_ms/1000;setTime(l.start_ms);}}}><small>{l.start_ms===null?'—':formatLyricTime(l.start_ms)}</small>{l.text}</button>)}</div>}
  </div>
 </div>;
}

export function KaraokeStage({data,time}:{data:Karaoke;time:number}) {
 const active=stageLineIndex(data.lines,time);
 const next=data.lines.findIndex((l,i)=>i!==active&&l.start_ms!==null&&l.start_ms>time);
 const line=data.lines[active];
 const words=useMemo(()=>line?playbackWords(line):[],[line]);
 const parts=VOCAL_PARTS.filter(([part])=>line?.vocal_parts?.includes(part));
 return <div className="karaoke-stage">
  {line&&<div className="karaoke-stage-tags">
   <span className="karaoke-line-number" title={t('第 {0} 行',active+1)}>#{active+1}</span>
   {parts.length>0&&<div className="karaoke-stage-parts" role="group" aria-label={t('声部')}>
    {parts.map(([part,label,title])=><span key={part} data-vocal-tone={part} title={t(title)}>{t(label)}</span>)}
   </div>}
   <span className="karaoke-stage-delivery">{t(VOCAL_DELIVERIES[line.vocal_delivery??'sung'])}</span>
  </div>}
  <div className="karaoke-current" data-vocal-tone={vocalTone(line?.vocal_parts)}>{line?words.map((w,i)=>{
   const progress=w.start_ms===null||w.end_ms===null?0:Math.max(0,Math.min(1,(time-w.start_ms)/Math.max(1,w.end_ms-w.start_ms)))*100;
   return <span key={i} className="karaoke-word" style={{backgroundImage:`linear-gradient(to right, var(--vocal-ink, var(--karaoke-accent)) ${progress}%, var(--karaoke-muted) ${progress}%)`}}>{w.text}</span>;
  }):t(next>=0?'间奏':'播放结束')}</div>
  <div className="karaoke-next">{next>=0?data.lines[next].text:'\u00a0'}</div>
 </div>;
}
