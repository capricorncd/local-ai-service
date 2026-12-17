import {useMemo,useState} from 'react';
import {Dialog} from '@local-ai/ui';
import {ArrowLeftFromLine,ArrowLeftToLine,Eraser,Loader2,Pause,Play,RotateCw,Undo2} from 'lucide-react';
import type {Karaoke,LyricWord} from './LyricsPanel';
import type {RealignRange,RealignResult} from './KaraokeEditor';
import {anchorWordBounds,fillMissingWordTimes,formatLyricTime,parseLyricTime,toggleWordBoundary,wordGlyphs} from './karaokeTiming';
import {t} from './i18n';
import './KaraokeWordEditor.css';

type Line=Karaoke['lines'][number];
type Field='start_ms'|'end_ms';
type Props={
 index:number;line:Line;range:RealignRange|null;durationMs:number;step:number;values:Record<string,string>;
 time:()=>number;playbackTime:number;playing:boolean;
 onPlay?:(start:number,end:number)=>Promise<void>;onSeek:(position?:number)=>void;
 onRealign?:(ranges:RealignRange[],all:boolean)=>Promise<RealignResult>;onAbortRealign:()=>void;
 onApply:(words:LyricWord[])=>void;onClose:()=>void;
};

type Row={word:LyricWord;start_ms:string;end_ms:string};
function rowsFor(words:LyricWord[]):Row[]{
 return words.map(word=>({word,start_ms:formatLyricTime(word.start_ms),end_ms:formatLyricTime(word.end_ms)}));
}

function readRows(rows:Row[],line:Line,duration:number){
 const invalid=new Set<number>();
 let cursor=line.start_ms??0,previous=-1,formatError=false;
 const words=rows.map((row,i)=>{
  let start:number|null,end:number|null;
  try{start=parseLyricTime(row.start_ms);end=parseLyricTime(row.end_ms);}
  catch{invalid.add(i);formatError=true;return row.word;}
  const word=start===row.word.start_ms&&end===row.word.end_ms?row.word:
   {...row.word,start_ms:start,end_ms:end,needs_review:false};
  if(start===null&&end===null)return word;
  if(start===null||end===null||end<=start||end>Math.min(line.end_ms??duration,duration)){
   invalid.add(i);return word;
  }
  if(start<cursor){invalid.add(i);if(previous>=0)invalid.add(previous);}
  cursor=end;previous=i;
  return word;
 });
 return {words,invalid,formatError};
}

export function KaraokeWordEditor({index,line,range,durationMs,step,values,time,playbackTime,playing,onPlay,onSeek,onRealign,onAbortRealign,onApply,onClose}:Props){
 const [rows,setRows]=useState(()=>rowsFor(line.words).map((row,i)=>({
  ...row,start_ms:values[index+':'+i+':start_ms']??row.start_ms,end_ms:values[index+':'+i+':end_ms']??row.end_ms
 })));
 const [undo,setUndo]=useState<Row[][]>([]);
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const {words,invalid,formatError}=useMemo(()=>readRows(rows,line,durationMs),[rows,line,durationMs]);
 const glyphs=useMemo(()=>rows.map(row=>wordGlyphs(row.word.text)),[rows]);
 const changed=words.length!==line.words.length||words.some((word,i)=>{
  const old=line.words[i];
  return word.text!==old.text||word.start_ms!==old.start_ms||word.end_ms!==old.end_ms||!!word.needs_review!==!!old.needs_review;
 });
 const from=range?.start_ms??0,to=range?.end_ms??durationMs;
 const position=(ms:number)=>ms>=from&&ms<=to?Math.round(ms):from;
 const current=position(playbackTime);
 const active=words.findIndex(w=>w.start_ms!==null&&w.end_ms!==null&&playbackTime>=w.start_ms&&playbackTime<w.end_ms);
 function close(){
  if(busy)onAbortRealign();
  if(playing)onSeek();
  onClose();
 }
 function replace(next:LyricWord[]){
  setUndo(history=>[...history.slice(-19),rows]);
  setRows(rowsFor(next));setError('');
 }
 function toggle(i:number,after:number){
  const next=toggleWordBoundary(words,i,after);
  if(next===words){setError(t('字词时长不足，无法拆分'));return;}
  replace(anchorWordBounds({...line,words:next}).words);
 }
 function edit(i:number,field:Field,value:string){
  setRows(current=>current.map((row,j)=>{
   if(i!==j)return row;
   const next={...row,[field]:value};
   // The first and last words borrow their locked edge only when timed.
   if(i===0&&line.start_ms!==null)next.start_ms=value.trim()?formatLyricTime(line.start_ms):'';
   if(i===current.length-1&&line.end_ms!==null)next.end_ms=value.trim()?formatLyricTime(line.end_ms):'';
   return next;
  }));
  setError('');
 }
 async function realign(){
  if(busy||!range||!onRealign)return;
  setBusy(true);setError('');
  try{
   const result=await onRealign([range],false);
   const aligned=result.lines.find(item=>item.line_index===index)?.line;
   if(!aligned?.words.length)throw Error(result.errors[0]?.error||t('重新对齐失败，原时间已保留'));
   replace(anchorWordBounds(fillMissingWordTimes({...line,words:aligned.words})).words);
  }catch(e){setError(String(e));}finally{setBusy(false);}
 }
 async function play(start:number,end:number){
  if(!onPlay)return;
  setError('');
  try{await onPlay(start,end);}catch(e){setError(String(e));}
 }
 function field(i:number,key:Field){
  const start=key==='start_ms',locked=start?i===0:i===rows.length-1;
  const label=t(start?'开始':'结束'),stamp=t(start?'当前时间作为开始':'当前时间作为结束');
  const text=rows[i].word.text;
  return <div className="karaoke-word-time">
   <input aria-label={text+' · '+label} placeholder="00:00.000" disabled={locked||busy}
    value={locked?formatLyricTime(line[key]):rows[i][key]} aria-invalid={invalid.has(i)} aria-keyshortcuts="ArrowUp ArrowDown"
    onChange={e=>edit(i,key,e.currentTarget.value)}
    onKeyDown={e=>{
     if(e.key!=='ArrowUp'&&e.key!=='ArrowDown')return;
     e.preventDefault();
     try{
      const ms=parseLyricTime(e.currentTarget.value)??current;
      edit(i,key,formatLyricTime(ms+(e.key==='ArrowUp'?-step:step)));
     }catch{setError(t('时间格式应为 mm:ss.xxx'));}
    }}/>
   <button type="button" className="button light karaoke-time-button" disabled={locked||busy||!onPlay}
    title={stamp} aria-label={text+' · '+stamp} onClick={()=>edit(i,key,formatLyricTime(position(time())))}>
    {start?<ArrowLeftToLine size={16}/>:<ArrowLeftFromLine size={16}/>}
   </button>
  </div>;
 }
 return <Dialog title={t('微调字词')+' · '+t('第 {0} 行',index+1)} onClose={close} footer={<>
  <button type="button" className="button light" onClick={close}>{t('取消')}</button>
  <button type="button" className="button primary" disabled={busy||!changed||!!invalid.size}
   onClick={()=>{if(playing)onSeek();onApply(words);}}>{t('应用')}</button>
 </>}>
  <div className="karaoke-word-editor">
   <div className="karaoke-word-top">
    <div className="karaoke-word-sentence" role="group" aria-label={line.text} data-compact={glyphs.flat().length>24}>
     {glyphs.map((group,i)=>group.map((glyph,j)=>{
      const boundary=j===group.length-1;
      const next=boundary?glyphs[i+1]?.[0]:group[j+1];
      const label=next?t(boundary?'合并「{0}」和「{1}」':'在「{0}」和「{1}」之间拆分',glyph.trim(),next.trim()):'';
      return <span className={active===i?'is-current':undefined} key={i+'-'+j}>{glyph}
       {next&&<button type="button" className="karaoke-word-boundary" title={label} aria-label={label} aria-pressed={boundary}
        disabled={busy||invalid.size>0} onClick={()=>toggle(i,j+1)}/>}
      </span>;
     }))}
    </div>
    <p className="muted">{t('点击字间空隙拆分，点击下划线合并。')}</p>
    <div className="karaoke-word-transport">
     <button type="button" className="button light" disabled={!onPlay||!range}
      onClick={()=>playing?onSeek():void play(current<to?current:from,to)}>
      {playing?<Pause size={14}/>:<Play size={14}/>}{t(playing?'暂停本行':'试听本行')}
     </button>
     <span>{formatLyricTime(current)}</span>
     <input type="range" aria-label={t('本行播放位置')} min={from} max={to} value={current} step={1} disabled={!range||!onPlay}
      onChange={e=>onSeek(e.currentTarget.valueAsNumber)}/>
     <span>{formatLyricTime(to)}</span>
    </div>
    <div className="karaoke-word-actions">
     <button type="button" className="button light" aria-label={t('第 {0} 行逐字重新对齐',index+1)} disabled={busy||!range||!onRealign} onClick={()=>void realign()}>
      {busy?<Loader2 size={14} className="spin"/>:<RotateCw size={14}/>}{t(busy?'重新对齐中':'该行逐字重新对齐')}
     </button>
     <button type="button" className="button light" aria-label={t('清除第 {0} 行字词对齐',index+1)}
      disabled={busy||!rows.some(row=>row.start_ms||row.end_ms)}
      onClick={()=>replace(words.map(word=>({...word,start_ms:null,end_ms:null,needs_review:true})))}>
      <Eraser size={14}/>{t('清除字词对齐')}
     </button>
     <button type="button" className="icon-button" aria-label={t('撤销')} title={t('撤销')} disabled={busy||!undo.length}
      onClick={()=>{setRows(undo[undo.length-1]);setUndo(history=>history.slice(0,-1));setError('');}}><Undo2 size={16}/></button>
    </div>
    {(error||invalid.size>0)&&<p role="alert" className="karaoke-line-error">{error||(formatError?t('时间格式应为 mm:ss.xxx'):t('请检查标红字词的起止时间，避免重叠或超出本行范围。'))}</p>}
   </div>
   <div className="karaoke-word-list">
    <div className="karaoke-word-head"><span>{t('字词')}</span><span>{t('开始')}</span><span>{t('结束')}</span><span>{t('试听')}</span></div>
    {words.map((word,i)=>{
     const {start_ms:start,end_ms:end}=word;
     const playable=!invalid.has(i)&&start!==null&&end!==null&&end>start;
     return <div key={i} className={'karaoke-edit-word'+(active===i?' is-current':'')+(invalid.has(i)?' has-timing-error':'')}>
      <strong>{word.text}</strong>
      {field(i,'start_ms')}{field(i,'end_ms')}
      <button type="button" className="button light karaoke-word-preview" aria-label={t('试听 {0}',word.text)} title={t('试听 {0}',word.text)}
       disabled={!playable||!onPlay||busy} onClick={()=>{if(playable)void play(start,end);}}><Play size={15}/></button>
     </div>;
    })}
   </div>
  </div>
 </Dialog>;
}
