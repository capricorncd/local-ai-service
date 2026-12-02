import {useEffect,useMemo,useRef,useState,type CSSProperties,type KeyboardEvent} from 'react';
import {Modal} from './components';
import {request} from './api';
import type {MVPlan,Shot} from './types';
import {storyboardTimeline,shotAtTime,storyboardImage,lyricAtTime,playbackTime,shotFrameDuration,shotScrollLeft} from './storyboardPlayback';
import './StoryboardPlayer.css';

type ImageEntry={url:string;error:boolean};
function useImages(pid:string,paths:string[]){
 const cache=useRef(new Map<string,ImageEntry>()),loading=useRef(new Map<string,AbortController>()),live=useRef(true);
 const [,refresh]=useState(0),key=paths.join('\n');
 useEffect(()=>{live.current=true;return()=>{live.current=false;loading.current.forEach(c=>c.abort());loading.current.clear();cache.current.forEach(entry=>URL.revokeObjectURL(entry.url));cache.current.clear();};},[pid]);
 useEffect(()=>{
  for(const path of paths.filter(Boolean)){
   if(cache.current.has(path)||loading.current.has(path))continue;
   const controller=new AbortController();loading.current.set(path,controller);
   request('/v1/projects/'+pid+'/'+path,{signal:controller.signal}).then(r=>r.blob()).then(blob=>{
    if(!live.current||controller.signal.aborted)return;
    cache.current.set(path,{url:URL.createObjectURL(blob),error:false});refresh(v=>v+1);
   }).catch(()=>{if(live.current&&!controller.signal.aborted){cache.current.set(path,{url:'',error:true});refresh(v=>v+1);}}).finally(()=>{if(loading.current.get(path)===controller)loading.current.delete(path);});
  }
 },[pid,key]);
 return cache.current;
}

export function StoryboardPlayer({pid,title,plan,shots,width,height,fps=24,onClose}:{pid:string;title:string;plan:MVPlan;shots:Shot[];width:number;height:number;fps?:number;onClose:()=>void}){
 const items=useMemo(()=>storyboardTimeline(shots),[shots]),total=items.at(-1)?.end||0;
 const audio=useRef<HTMLAudioElement>(null),[audioUrl,setAudioUrl]=useState(''),[audioError,setAudioError]=useState(''),[duration,setDuration]=useState(0),[time,setTime]=useState(0),[playing,setPlaying]=useState(false),[broken,setBroken]=useState('');
 const current=shotAtTime(items,time),index=current?.index||0,end=plan.audio?(duration||plan.duration_ms/1000||total):total;
 const wanted=items.slice(Math.max(0,index-1),index+4).map(item=>storyboardImage(item.shot));
 const images=useImages(pid,wanted),path=current?storyboardImage(current.shot):'',image=images.get(path),caption=lyricAtTime(plan,time);
 useEffect(()=>{
  const controller=new AbortController();let object='';setAudioUrl('');setAudioError('');setTime(0);setDuration(0);setPlaying(false);
  if(plan.audio)request('/v1/projects/'+pid+'/'+plan.audio,{signal:controller.signal}).then(r=>r.blob()).then(blob=>{if(controller.signal.aborted)return;object=URL.createObjectURL(blob);setAudioUrl(object);}).catch(()=>{if(!controller.signal.aborted)setAudioError('原曲读取失败，请关闭后重试。');});
  return()=>{controller.abort();audio.current?.pause();if(object)URL.revokeObjectURL(object);};
 },[pid,plan.audio]);
 useEffect(()=>{const element=audio.current;return()=>element?.pause();},[audioUrl]);
 useEffect(()=>{
  if(!playing)return;
  let frame=0,previous=performance.now();
  const tick=(now:number)=>{if(plan.audio){if(audio.current)setTime(audio.current.currentTime);}else{setTime(t=>{const next=Math.min(total,t+(now-previous)/1000);return next;});}previous=now;frame=requestAnimationFrame(tick);};
  frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
 },[playing,plan.audio,total]);
 useEffect(()=>{if(!plan.audio&&time>=total)setPlaying(false);},[time,total,plan.audio]);
 function seek(value:number){const next=Math.max(0,Math.min(end,value));if(audio.current)audio.current.currentTime=next;setTime(next);}
 async function toggle(){
  if(plan.audio){if(!audio.current||!audioUrl||audioError)return;if(audio.current.paused){try{if(audio.current.ended)seek(0);await audio.current.play();}catch{setPlaying(false);setAudioError('无法开始播放，请点击原曲播放器的播放按钮重试。');}}else audio.current.pause();}
  else{if(time>=total)seek(0);setPlaying(v=>!v);}
 }
 const shotList=useRef<HTMLElement>(null);
 useEffect(()=>{
  const list=shotList.current,button=list?.querySelector<HTMLButtonElement>('[aria-current="step"]');
  if(!list||!button)return;
  const bounds=list.getBoundingClientRect(),item=button.getBoundingClientRect();
  const left=shotScrollLeft(list.scrollLeft,list.clientWidth,item.left-bounds.left+list.scrollLeft,item.width);
  if(left!==undefined)list.scrollTo({left,behavior:'smooth'});
 },[current?.shot.id]);
 const ready=plan.audio?!!audioUrl&&!audioError:total>0;
 function handlePlaybackKey(event:KeyboardEvent<HTMLDivElement>){
  if(event.key!==' '||event.defaultPrevented||event.nativeEvent.isComposing||
     event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  const target=event.target;
  if(target instanceof HTMLElement&&(target.isContentEditable||target.closest('textarea, select, input:not([type="range"])')))return;
  event.preventDefault();
  if(ready&&!event.repeat)void toggle();
 }
 return <div onKeyDown={handlePlaybackKey}><Modal wide title={title+' · 分镜预览'} onClose={onClose}>
 <div className="storyboard-player">
  <p className="sb-note">分镜图片随原曲切换，用于确认构图与节奏。尚未生成动态视频。</p>
  <div className="sb-stage" style={{'--sb-ratio':(width>0&&height>0?width/height:16/9)} as CSSProperties} data-shot-id={current?.shot.id||''}>
   {path&&image?.url&&broken!==path?<img src={image.url} alt={current?.shot.title||'当前分镜'} onError={()=>setBroken(path)}/>:<div className="sb-empty" role="status">{!current?'暂无分镜':current.shot.disabled?'此镜头已停用，保留原时间':!path?'此镜头尚无分镜图':image?.error||broken===path?'分镜图读取失败':'正在载入分镜图…'}</div>}
   {caption&&<div className="sb-caption">{caption}</div>}
  </div>
  <div className="sb-current"><strong>{index+1} / {items.length} · {current?.shot.title||'暂无镜头'}</strong><span>{playbackTime(time)} / {playbackTime(end)}</span></div>
  <input className="sb-seek" type="range" aria-label="分镜播放进度" min={0} max={end||1} step={0.01} value={Math.min(time,end)} disabled={!items.length} onChange={e=>seek(Number(e.target.value))}/>
  <div className="sb-controls">
   <button type="button" disabled={!items.length||index===0} onClick={()=>seek(items[index-1].start)}>上一镜</button>
   <button className="primary" type="button" disabled={!ready} onClick={()=>void toggle()} aria-keyshortcuts="Space" title="空格键播放或暂停">{playing?'暂停':'播放'}</button>
   <button type="button" disabled={!items.length||index===items.length-1} onClick={()=>seek(items[index+1].start)}>下一镜</button>
   {current&&<div className="sb-shot-details">
    <span>{[current.shot.shot_size,current.shot.angle,current.shot.camera_move].filter(Boolean).join(' · ')}</span>
    {current.shot.description?.trim()&&<p className="sb-shot-description">{current.shot.description}</p>}
   </div>}
  </div>
  {plan.audio&&<div className="sb-audio">{audioUrl?<audio ref={audio} controls preload="auto" src={audioUrl} aria-label="分镜原曲" onLoadedMetadata={e=>{const value=e.currentTarget.duration;if(Number.isFinite(value))setDuration(value);}} onTimeUpdate={e=>setTime(e.currentTarget.currentTime)} onSeeked={e=>setTime(e.currentTarget.currentTime)} onPlay={()=>{setAudioError('');setPlaying(true);}} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)} onError={()=>{setPlaying(false);setAudioError('原曲无法解码，请检查音频文件。');}}/>:<span role="status">{audioError||'正在载入原曲…'}</span>}</div>}
  {audioError&&audioUrl&&<p role="alert" className="sb-error">{audioError}</p>}
  <nav ref={shotList} className="sb-shot-list" aria-label="分镜跳转">{items.map(item=><button type="button" key={item.shot.id} aria-current={index===item.index?'step':undefined} onClick={()=>seek(item.start)} title={playbackTime(item.start)+' · '+item.shot.title}>{item.index+1}<span>{item.shot.title}</span><small className="sb-shot-duration">时长：{shotFrameDuration(item.shot.duration,fps)}</small></button>)}</nav>
 </div>
 </Modal></div>;
}
