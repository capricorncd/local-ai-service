import {useEffect,useRef,type CSSProperties,type KeyboardEvent,type ReactNode} from 'react';
import {playbackTime,shotFrameDuration,shotScrollLeft} from './storyboardPlayback';
import {mentionParts} from './mentionText';
import type {Asset} from './types';
import './StoryboardPlayer.css';

function ShotDescription({text,assets}:{text:string;assets:Asset[]}){
 // Keep the saved display name even when a historical asset is no longer available.
 const parts=text.split(/@\[([^\]]+)\]\(asset:[^)]+\)/g);
 return <p className="sb-shot-description">{parts.map((part,i)=>{
  if(i%2===1)return <strong key={i}>@{part}</strong>;
  if(!part.includes('@'))return part;
  return mentionParts(part,assets).map(({text,asset},j)=>asset?<strong key={j}>{text}</strong>:text);
 })}</p>;
}

export type PlaybackCard={id:string;number:number;title:string;start:number;duration:number;marked:boolean};

type Props={
 cards:PlaybackCard[];index:number;fps:number;ratio:number;time:number;end:number;ready:boolean;playing:boolean;onlyNotes:boolean;
 onSeek:(time:number)=>void;onSelect:(index:number)=>void;onToggle:()=>void;media:ReactNode;notes:ReactNode;
 assets:Asset[];camera?:string;description?:string;status?:ReactNode;label:string;
};

export function ReviewPlaybackLayout({assets,cards,index,fps,ratio,time,end,ready,playing,onlyNotes,onSeek,onSelect,onToggle,media,notes,camera,description,status,label}:Props){
 const current=cards[index],region=useRef<HTMLDivElement>(null),list=useRef<HTMLElement>(null);
 useEffect(()=>{const frame=requestAnimationFrame(()=>region.current?.focus({preventScroll:true}));return()=>cancelAnimationFrame(frame)},[]);
 useEffect(()=>{
  const strip=list.current,selected=strip?.querySelector<HTMLButtonElement>('[aria-current="step"]');
  if(!strip||!selected)return;
  const box=strip.getBoundingClientRect(),item=selected.getBoundingClientRect();
  const left=shotScrollLeft(strip.scrollLeft,strip.clientWidth,item.left-box.left+strip.scrollLeft,item.width);
  if(left!==undefined)strip.scrollTo({left,behavior:'smooth'});
 },[current?.id,onlyNotes]);
 function handleKey(event:KeyboardEvent<HTMLDivElement>){
  if(event.key!==' '||event.defaultPrevented||event.nativeEvent.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return;
  const target=event.target;
  if(target instanceof HTMLElement&&(target.isContentEditable||target.closest('textarea,select,input:not([type="range"]),.review-note-panel button')))return;
  event.preventDefault();if(ready&&!event.repeat)onToggle();
 }
 return <div ref={region} tabIndex={-1} className="review-layout storyboard-player" onKeyDown={handleKey}>
  <section className="sb-playback">
   <div className="sb-stage" style={{'--sb-ratio':ratio>0?ratio:16/9} as CSSProperties} data-shot-id={current?.id||''}>{media}</div>
   <div className="sb-current"><strong>{current?index+1:0} / {cards.length} · {current?.title||'暂无镜头'}</strong><span>{playbackTime(time)} / {playbackTime(end)}</span></div>
   <input type="range" className="sb-seek" aria-label={label+'播放进度'} min={0} max={end||1} step={.01} value={Math.min(time,end)} disabled={!cards.length||end<=0} onChange={e=>onSeek(Number(e.target.value))}/>
   <div className="sb-controls">
    <button type="button" disabled={!current||index===0} onClick={()=>onSelect(index-1)}>上一镜</button>
    <button type="button" className="primary" disabled={!ready} aria-keyshortcuts="Space" title="空格键播放或暂停" onClick={onToggle}>{playing?'暂停':'播放'}</button>
    <button type="button" disabled={!current||index>=cards.length-1} onClick={()=>onSelect(index+1)}>下一镜</button>
    {(camera||description)&&<div className="sb-shot-details">
     {camera&&<span>{camera}</span>}
     {description&&<ShotDescription text={description} assets={assets}/>}
    </div>}
   </div>
   {status}
  </section>
  <nav ref={list} className="sb-shot-list" aria-label={label==='分镜'?'分镜跳转':'审片镜头'}>
   {cards.map((s,i)=>(!onlyNotes||s.marked)&&<button key={s.id} type="button" aria-current={i===index?'step':undefined} onClick={()=>onSelect(i)}
    title={playbackTime(s.start)+' · '+s.title+(s.marked?' · 有备注':'')}>{s.number}<span>{s.title}</span><small className="sb-shot-duration">时长：{shotFrameDuration(s.duration,fps)}</small></button>)}
   {onlyNotes&&!cards.some(s=>s.marked)&&<small className="sb-no-notes">本版暂无备注</small>}
  </nav>
  <section className="review-note-panel">{notes}</section>
 </div>;
}
