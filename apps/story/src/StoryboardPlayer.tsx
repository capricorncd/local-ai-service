import {useEffect,useMemo,useRef,useState} from 'react';
import {matchReviewShot,type ReviewCursor} from './reviewReport';
import {request} from './api';
import {MentionPreview} from './components';
import {mentionParts} from './mentionText';
import type {Asset,MVPlan,Shot} from './types';
import {storyboardTimeline,shotAtTime,storyboardImage} from './storyboardPlayback';
import {ReviewPlaybackLayout} from './ReviewPlaybackLayout';
import {activeLyricLines} from './karaokePlayback';
import {KaraokeCaption} from './KaraokeCaption';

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

type Props={
 assets:Asset[];prompt_prefix?:string;prompt_suffix?:string;pid:string;plan?:Pick<MVPlan,'audio'|'duration_ms'|'karaoke'>;shots:Shot[];width:number;height:number;fps?:number;
 onlyNotes:boolean;saveStatus:string;onAnnotate:(id:string,text:string)=>void;busy:boolean;readOnly?:boolean;cursor:React.MutableRefObject<ReviewCursor|null>;onShotChange?:()=>void;
};
export function StoryboardPlayer({pid,assets,prompt_prefix,prompt_suffix,plan={duration_ms:0},shots,width,height,fps=24,onlyNotes,saveStatus,onAnnotate,busy,readOnly=false,cursor,onShotChange}:Props){
 const items=useMemo(()=>storyboardTimeline(shots),[shots]),total=items.at(-1)?.end||0;
 const cards=useMemo(()=>items.map(({shot,index,start})=>({id:shot.id,number:index+1,title:shot.title,start,duration:shot.duration,marked:!!shot.review_annotation?.trim()})),[items]);
 const [initialTime]=useState(()=>items[matchReviewShot(shots.map(s=>({source_shot_id:s.id,title:s.title})),cursor.current)]?.start||0);
 const pendingSeek=useRef<number|null>(initialTime);
 // A media seek can land just before a cut. Keep the requested position until
 // the audio clock advances, without shifting cuts during continuous playback.
 function syncAudioTime(element:HTMLAudioElement){
  const target=pendingSeek.current;
  if(target!==null){
   if(element.seeking)return;
   if(element.currentTime<target&&target-element.currentTime<=0.001){
    setTime(target);
    return;
   }
   if(element.currentTime>target||element.currentTime<target-0.001)pendingSeek.current=null;
  }
  setTime(element.currentTime);
 }
 const audio=useRef<HTMLAudioElement>(null),[audioUrl,setAudioUrl]=useState(''),[audioError,setAudioError]=useState(''),[duration,setDuration]=useState(0),[time,setTime]=useState(initialTime),[playing,setPlaying]=useState(false),[broken,setBroken]=useState('');
 const current=shotAtTime(items,time),index=current?.index||0,end=plan.audio?(duration||plan.duration_ms/1000||total):total;
 useEffect(()=>{if(current){cursor.current={source_shot_id:current.shot.id,title:current.shot.title};onShotChange?.();}},[current?.shot.id,current?.shot.title,cursor,onShotChange]);
 const wanted=items.slice(Math.max(0,index-1),index+4).map(item=>storyboardImage(item.shot));
 const images=useImages(pid,wanted),path=current?storyboardImage(current.shot):'',image=images.get(path),caption=activeLyricLines(plan,time);
 useEffect(()=>{
  const controller=new AbortController();let object='';setAudioUrl('');setAudioError('');setTime(initialTime);setDuration(0);setPlaying(false);
  if(plan.audio)request('/v1/projects/'+pid+'/'+plan.audio,{signal:controller.signal}).then(r=>r.blob()).then(blob=>{if(controller.signal.aborted)return;object=URL.createObjectURL(blob);setAudioUrl(object);}).catch(()=>{if(!controller.signal.aborted)setAudioError('原曲读取失败，请关闭后重试。');});
  return()=>{controller.abort();audio.current?.pause();if(object)URL.revokeObjectURL(object);};
 },[pid,plan.audio]);
 useEffect(()=>{const element=audio.current;return()=>element?.pause();},[audioUrl]);
 useEffect(()=>{
  if(!playing)return;
  let frame=0,previous=performance.now();
  const tick=(now:number)=>{if(plan.audio){if(audio.current)syncAudioTime(audio.current);}else{const delta=(now-previous)/1000;setTime(t=>Math.min(total,t+delta));}previous=now;frame=requestAnimationFrame(tick);};
  frame=requestAnimationFrame(tick);return()=>cancelAnimationFrame(frame);
 },[playing,plan.audio,total]);
 useEffect(()=>{if(!plan.audio&&time>=total)setPlaying(false);},[time,total,plan.audio]);
 function seek(value:number){const next=Math.max(0,Math.min(end,value));pendingSeek.current=next;if(audio.current)audio.current.currentTime=next;setTime(next);}
 async function toggle(){
  if(plan.audio){if(!audio.current||!audioUrl)return;if(audio.current.paused){try{if(audio.current.ended)seek(0);await audio.current.play();}catch{setPlaying(false);setAudioError('原曲未能播放，请再点击「播放」。');}}else audio.current.pause();}
  else{if(time>=total)seek(0);setPlaying(v=>!v);}
 }
 const [hover,setHover]=useState<{asset:Asset;rect:DOMRect;host:Element|null}|null>(null);
 useEffect(()=>setHover(null),[current?.shot.id]);
 const prompt=[prompt_prefix,current?.shot.prompt||current?.shot.description,prompt_suffix].filter(Boolean).join('\n');
 const ready=plan.audio?!!audioUrl:total>0;
 return <ReviewPlaybackLayout assets={assets} label="分镜" cards={cards} index={index} fps={fps} ratio={width/height} time={time} end={end}
  ready={ready} playing={playing} onlyNotes={onlyNotes} onSeek={seek} onSelect={i=>seek(items[i].start)} onToggle={()=>void toggle()}
  camera={current&&[current.shot.shot_size,current.shot.angle,current.shot.camera_move].filter(Boolean).join(' · ')}
  description={current?.shot.description?.trim()}
  media={<>
   {path&&image?.url&&broken!==path?<img src={image.url} alt={current?.shot.title||'当前分镜'} onError={()=>setBroken(path)}/>:<div className="sb-empty" role="status">{!current?'暂无分镜':current.shot.disabled?'此镜头已停用，保留原时间':!path?'此镜头尚无分镜图':image?.error||broken===path?'分镜图读取失败':'正在载入分镜图…'}</div>}
   <KaraokeCaption lines={caption} time={time}/>
  </>}
  status={<>
  {plan.audio&&audioUrl&&<audio ref={audio} hidden preload="auto" src={audioUrl} aria-label="分镜原曲" onLoadedMetadata={e=>{const el=e.currentTarget;if(Number.isFinite(el.duration))setDuration(el.duration);if(pendingSeek.current)el.currentTime=pendingSeek.current;}} onTimeUpdate={e=>syncAudioTime(e.currentTarget)} onSeeked={e=>syncAudioTime(e.currentTarget)} onPlay={()=>{setAudioError('');setPlaying(true);}} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)} onError={()=>{setPlaying(false);setAudioError('原曲无法解码，请检查音频文件。');}}/>}
  {plan.audio&&!audioUrl&&!audioError&&<small role="status">正在载入原曲…</small>}
  {audioError&&<p role="alert" className="sb-error">{audioError}</p>}
  </>}
  notes={<>
   <label>修改调整意见<textarea aria-label="修改调整意见" rows={5} maxLength={20000} readOnly={readOnly} disabled={!current||busy}
    value={current?.shot.review_annotation||''} placeholder="记录本镜需要调整的画面或动作"
    onFocus={()=>{audio.current?.pause();setPlaying(false)}}
    onChange={e=>{if(current)onAnnotate(current.shot.id,e.target.value)}}/></label>
   <small role="status">{saveStatus}</small>
   <div><strong>提示词</strong><div key={current?.shot.id} className="review-prompt-text" role="region" aria-label="提示词" tabIndex={0} onScroll={()=>setHover(null)}>{mentionParts(prompt,assets).map((part,i)=>part.asset?<span className="inline-asset" key={i} tabIndex={0}
    onMouseEnter={e=>setHover({asset:part.asset!,rect:e.currentTarget.getBoundingClientRect(),host:e.currentTarget.closest('dialog')})} onMouseLeave={()=>setHover(null)}
    onFocus={e=>setHover({asset:part.asset!,rect:e.currentTarget.getBoundingClientRect(),host:e.currentTarget.closest('dialog')})} onBlur={()=>setHover(null)}>@{part.asset.name}</span>:part.text)}{!prompt&&'尚未填写'}</div></div>
   {hover&&<MentionPreview pid={pid} {...hover}/>}
  </>}/>;
}
