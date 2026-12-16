import {Select} from '../../../packages/ui/src/Select';
import {useEffect,useId,useImperativeHandle,useMemo,useRef,useState,type Ref} from 'react';
import {Autocomplete,Dialog,DialogActions} from '@local-ai/ui';
import {ArrowLeftFromLine,ArrowLeftToLine,AudioLines,Play,LocateFixed,RotateCw,Eraser,Loader2,Pencil,X} from 'lucide-react';
import type {Karaoke,VocalDelivery,VocalPart} from './LyricsPanel';
import {formatLyricTime,parseLyricTime,retimeLine,setLineStart,shiftLine} from './karaokeTiming';
import {anchorWordBounds,correctLineOverlaps,fillMissingWordTimes,lastLineAtPlayhead,lineTimingIssues} from './karaokeTiming';
import {readKaraokeDraft,storeKaraokeDraft,clearKaraokeDraft} from './karaokeDraft';
import {t} from './i18n';
import {VOCAL_DELIVERIES,VOCAL_PARTS,vocalTone} from './vocalParts';
import {useDraft} from './useDraft';
import {useVocalNotePresets} from './VocalNotePresets';

const TIMING_STEPS_MS=[100,200,500,1000,2000,5000];
const deliveryOptions=Object.keys(VOCAL_DELIVERIES) as VocalDelivery[];

export type RealignRange={line_index:number;start_ms:number;end_ms:number;replacement_text?:string};
export type RealignResult={lines:{line_index:number;line:Karaoke['lines'][number]}[];errors:{line_index:number;error:string}[]};

export type KaraokeEditorHandle={requestLeave:(proceed:()=>void)=>void};
type Confirmation={kind:'leave';proceed:()=>void}|{kind:'realign'};

function prepareAlignedLine(line:Karaoke['lines'][number]){
 return anchorWordBounds(fillMissingWordTimes(line));
}

function timingSignature(lines:Karaoke['lines']){
 return JSON.stringify(lines.map(line=>[
  line.text,line.start_ms,line.end_ms,!!line.needs_review,line.vocal_parts??[],line.vocal_delivery??'sung',line.vocal_note??'',
  line.words.map(word=>[word.text,word.start_ms,word.end_ms,!!word.needs_review])
 ]));
}

export function KaraokeEditor({data,durationMs=data.duration_ms,time,playbackTime,onSave,onCancel,onDraftChange,onPlayLine,onRealign,draftId,recoveryDraft,editorRef,dialogActions=false}:{data:Karaoke;durationMs?:number;time:()=>number;playbackTime:number;onSave:(data:Karaoke)=>Promise<void>;onCancel:()=>void;onDraftChange:(data:Karaoke)=>void;onPlayLine?:(start:number,end:number)=>Promise<void>;onRealign?:(ranges:RealignRange[],all:boolean)=>Promise<RealignResult>;draftId?:string;recoveryDraft?:Karaoke|null;editorRef?:Ref<KaraokeEditorHandle>;dialogActions?:boolean}) {
 const formId=useId();
 const [vocalNotePresets]=useVocalNotePresets();
 const lineElements=useRef(new Map<number,HTMLDivElement>());
 const [restored]=useState(()=>readKaraokeDraft(draftId,data));
 const [draft,setDraft]=useState(()=>{
  const source=restored?.draft??recoveryDraft??data;
  return {...source,lines:source.lines.map(prepareAlignedLine)};
 }),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [values,setValues]=useState<Record<string,string>>(()=>Object.fromEntries(
  Object.entries(restored?.values??{}).filter(([key,text])=>{
   const [index,field,wordField]=key.split(':');
   const line=draft.lines[Number(index)];
   if(!line)return false;
   if(field==='start'||field==='end')return text!==formatLyricTime(field==='start'?line.start_ms:line.end_ms);
   const word=line.words[Number(field)];
   return word&&(wordField==='start_ms'||wordField==='end_ms')&&text!==formatLyricTime(word[wordField]);
  })
 ));
 const [step,setStep]=useDraft('karaoke-timing-step-ms',500,value=>typeof value==='number'&&TIMING_STEPS_MS.includes(value));
 const [vocalMultiple,setVocalMultiple]=useState(false);
 const [undo,setUndo]=useState<{draft:Karaoke;values:Record<string,string>}|null>(null);
 const [realigning,setRealigning]=useState<number|'all'|null>(null);
 const [alignmentMessage,setAlignmentMessage]=useState('');
 const [hasSaved,setHasSaved]=useState(false);
 const [confirmation,setConfirmation]=useState<Confirmation|null>(null);
 const savedLines=useRef(data.lines);
 const [lyricEdit,setLyricEdit]=useState<{index:number;text:string}|null>(null);
 function applyLyricEdit(){
  if(!lyricEdit)return;
  const {index}=lyricEdit;
  const text=lyricEdit.text.trim();
  if(!text)return;
  const original=savedLines.current[index];
  setDraft(current=>({...current,lines:current.lines.map((line,i)=>{
   if(i!==index||line.text===text)return line;
   if(text===original.text){
    const restored=line.start_ms!==null&&line.end_ms!==null?retimeLine(original,line.start_ms,line.end_ms):original;
    return {...line,text,edit_from_text:undefined,words:restored.words,needs_review:restored.needs_review};
   }
   const timed=line.start_ms!==null&&line.end_ms!==null;
   return {...line,text,edit_from_text:original.text,needs_review:true,
    words:[{text,start_ms:timed?line.start_ms:null,end_ms:timed?line.end_ms:null,needs_review:true}]};
  })}));
  setValues(current=>Object.fromEntries(Object.entries(current).filter(([key])=>!(key.startsWith(index+':')&&key.split(':').length===3))));
  setUndo(null);setLyricEdit(null);
 }
 const [savedSignature,setSavedSignature]=useState(()=>timingSignature(data.lines.map(line=>
  fillMissingWordTimes(line)===line?anchorWordBounds(line):line)));
 const draftSignature=useMemo(()=>timingSignature(draft.lines),[draft.lines]);
 const dirty=draftSignature!==savedSignature||Object.keys(values).length>0;
 const working=busy||realigning!==null;
 useImperativeHandle(editorRef,()=>({requestLeave(proceed){
  if(busy)return;
  if(dirty)setConfirmation({kind:'leave',proceed});else proceed();
 }}));
 const active=draft.lines.findIndex(line=>line.start_ms!==null&&line.end_ms!==null&&playbackTime>=line.start_ms&&playbackTime<line.end_ms);
 useEffect(()=>{onDraftChange(draft);},[draft,onDraftChange]);
 useEffect(()=>{
  const persist=()=>{try{if(dirty)storeKaraokeDraft(draftId,draft,values);else clearKaraokeDraft(draftId);}catch{setError(t('歌词草稿备份失败，请先不要关闭弹窗'));}};
  persist();window.addEventListener('beforeunload',persist);
  return()=>window.removeEventListener('beforeunload',persist);
 },[draftId,draft,dirty,values]);
 const value=(key:string,ms:number|null)=>values[key]??formatLyricTime(ms);
 const issues=useMemo(()=>{
  let found:Map<number,string[]>;
  try{found=lineTimingIssues(editedDraft());}catch{found=lineTimingIssues(draft);}
  const add=(i:number,message:string)=>found.set(i,[...new Set([...(found.get(i)||[]),message])]);
  draft.lines.forEach((line,i)=>{
   try{
    const start=parseLyricTime(value(i+':start',line.start_ms)),end=parseLyricTime(value(i+':end',line.end_ms));
    if((start!==null&&start>=durationMs)||(end!==null&&(end<=0||end>durationMs||(start!==null&&start>=end))))add(i,`第 ${i+1} 行起止时间无效或超出音频时长`);
   }catch{add(i,`第 ${i+1} 行时间格式应为 mm:ss.xxx`);}
  });
  Object.entries(values).forEach(([key,text])=>{try{parseLyricTime(text);}catch{const i=Number(key.split(':')[0]);add(i,`第 ${i+1} 行时间格式应为 mm:ss.xxx`);}});
  return found;
 },[draft,values,durationMs]);
 const firstUnset=draft.lines.findIndex((line,i)=>{try{return parseLyricTime(value(i+':start',line.start_ms))===null||parseLyricTime(value(i+':end',line.end_ms))===null;}catch{return true;}});
 const locateTarget=issues.size?Math.min(...issues.keys()):firstUnset;
 function toggleVocalPart(index:number,part:VocalPart){
  setDraft(current=>({...current,lines:current.lines.map((line,i)=>{
   if(i!==index)return line;
   if(!vocalMultiple)return {...line,vocal_parts:line.vocal_parts?.length===1&&line.vocal_parts[0]===part?[]:[part]};
   const parts=new Set(line.vocal_parts??[]);
   if(parts.has(part))parts.delete(part);else parts.add(part);
   return {...line,vocal_parts:VOCAL_PARTS.map(([value])=>value).filter(value=>parts.has(value))};
  })}));
 }
 function setAllVocalParts(part:VocalPart|null){
  setDraft(current=>({...current,lines:current.lines.map(line=>({...line,vocal_parts:part?[part]:[]}))}));
 }
 function updateVocalDetails(index:number,changes:Pick<Karaoke['lines'][number],'vocal_delivery'|'vocal_note'>){
  setDraft(current=>({...current,lines:current.lines.map((line,i)=>i===index?{...line,...changes}:line)}));
 }
 function lineRange(i:number,line:Karaoke['lines'][number]){
  try{
   const start=parseLyricTime(value(i+':start',line.start_ms));
   const end=parseLyricTime(value(i+':end',line.end_ms));
   return start!==null&&end!==null&&end>start&&end<=durationMs?{start,end}:null;
  }catch{return null;}
 }
 function previewRange(i:number,line:Karaoke['lines'][number]){
  try{
   const start=parseLyricTime(value(i+':start',line.start_ms));
   let end=parseLyricTime(value(i+':end',line.end_ms));
   if(end===null){
    const next=draft.lines[i+1];
    const nextEnd=next?parseLyricTime(value((i+1)+':end',next.end_ms)):null;
    end=nextEnd!==null&&nextEnd>(start??0)&&nextEnd<=durationMs?nextEnd:durationMs;
   }
   return start!==null&&end>start&&end<=durationMs?{start,end}:null;
  }catch{return null;}
 }
 const alignmentRanges=useMemo(()=>draft.lines.map((line,i)=>{
  const range=lineRange(i,line);
  return range?{line_index:i,start_ms:range.start,end_ms:range.end,...(line.edit_from_text!==undefined?{replacement_text:line.text}:{})}:null;
 }),[draft,values,durationMs]);
 async function realign(target:number|'all'){
  if(!onRealign||working)return;
  const ranges=alignmentRanges.filter((range):range is RealignRange=>range!==null&&(target==='all'||target===range.line_index));
  if(!ranges.length)return;
  setRealigning(target);setError('');setAlignmentMessage('');
  try{
   const result=await onRealign(ranges,target==='all');
   const aligned=new Map(result.lines.map(item=>[item.line_index,item.line]));
   setDraft(d=>({...d,lines:d.lines.map((line,i)=>{
    const words=aligned.get(i),range=alignmentRanges[i];
    if(!words||!range)return line;
    return prepareAlignedLine({...line,start_ms:range.start_ms,end_ms:range.end_ms,words:words.words,needs_review:words.needs_review});
   })}));
   setValues(v=>Object.fromEntries(Object.entries(v).filter(([key])=>!aligned.has(Number(key.split(':')[0])))));
   if(aligned.size)setUndo(null);
   if(target==='all')setAlignmentMessage(t('已逐字对齐 {0} 行，跳过 {1} 行，失败 {2} 行',aligned.size,draft.lines.length-ranges.length,result.errors.length));
   if(result.errors.length)setError(result.errors.map(item=>t('第 {0} 行：{1}',item.line_index+1,item.error)).join(' · '));
  }catch(error){setError(String(error));}finally{setRealigning(null);}
 }
 function applyLine(i:number,start:number|null,end:number|null){
  setDraft(d=>({...d,lines:d.lines.map((l,j)=>j!==i?l:start!==null&&end!==null&&end>start?anchorWordBounds(retimeLine(l,start,end)):{...l,start_ms:start,end_ms:end})}));
  setValues(v=>Object.fromEntries(Object.entries(v).filter(([k])=>!k.startsWith(i+':'))));
 }
 function applyStart(i:number,start:number|null){
  const line=draft.lines[i];
  const timedWords=line.words.filter(word=>word.start_ms!==null&&word.end_ms!==null).length;
  if(start!==null&&line.end_ms!==null&&line.end_ms-start<Math.max(1,timedWords)){
   // Keep an impossible range as input text so correcting it uses the last valid word timings.
   setInputValue(i+':start',line.start_ms,formatLyricTime(start));
   return;
  }
  setDraft(d=>({...d,lines:d.lines.map((line,j)=>j===i?setLineStart(line,start):line)}));
  setValues(v=>Object.fromEntries(Object.entries(v).filter(([k])=>!k.startsWith(i+':')||k===i+':end')));
 }
 function applyWord(i:number,j:number,field:'start_ms'|'end_ms',ms:number|null) {
  setDraft(d=>({...d,lines:d.lines.map((line,k)=>{
   if(k!==i)return line;
   const words=line.words.map((word,n)=>n===j?{...word,[field]:ms,needs_review:false}:word);
   return anchorWordBounds({...line,words});
  })}));
  clearInputValue(`${i}:${j}:${field}`);
 }
 function clearInputValue(key:string){
  setValues(previous=>{
   if(!(key in previous))return previous;
   const remaining={...previous};
   delete remaining[key];
   return remaining;
  });
 }
 function setInputValue(key:string,ms:number|null,text:string){
  if(text===formatLyricTime(ms))clearInputValue(key);
  else setValues(previous=>({...previous,[key]:text}));
 }
 function clearTimeButton(i:number,field:'start'|'end'){
  const key=i+':'+field,timing=field==='start'?'start_ms':'end_ms';
  if(!value(key,draft.lines[i][timing]))return null;
  const inputId=formId+'-'+key;
  const label=t(field==='start'?'清除第 {0} 行开始时间':'清除第 {0} 行结束时间',i+1);
  return <button type="button" className="karaoke-time-clear" title={label} aria-label={label}
   onMouseDown={e=>{if(document.activeElement?.id===inputId)e.preventDefault();}}
   onClick={()=>{
    setDraft(current=>({...current,lines:current.lines.map((line,j)=>j===i?{...line,[timing]:null}:line)}));
    clearInputValue(key);setError('');
    document.getElementById(inputId)?.focus({preventScroll:true});
   }}><X size={14} aria-hidden="true"/></button>;
 }
 const input=(key:string,ms:number|null,label:string,apply:(ms:number|null)=>void,liveStep=false,locked=false,tabValue?:()=>number|null)=><input
  key={key}
  id={formId+'-'+key}
  aria-label={label}
  aria-keyshortcuts={locked?undefined:tabValue?'ArrowUp ArrowDown Tab':'ArrowUp ArrowDown'}
  disabled={locked}
  placeholder="00:00.000"
  pattern="[0-9]+:[0-5][0-9]\.[0-9]{3}"
  value={locked?formatLyricTime(ms):value(key,ms)}
  onChange={e=>setInputValue(key,ms,e.currentTarget.value)}
  onKeyDown={e=>{
   if(e.key==='Tab'&&!e.shiftKey&&tabValue&&!locked){
    try{
     const next=tabValue();
      if(next!==null){e.currentTarget.value=formatLyricTime(next);if(next!==ms)apply(next);else clearInputValue(key);setError('');}
    }catch{setError(t('时间格式应为 mm:ss.xxx'));}
    return;
   }
   if(locked||(e.key!=='ArrowUp'&&e.key!=='ArrowDown'))return;
   e.preventDefault();
   try{
    const current=parseLyricTime(e.currentTarget.value)??0;
    const next=formatLyricTime(current+(e.key==='ArrowUp'?-step:step));
    if(liveStep)apply(parseLyricTime(next));else setInputValue(key,ms,next);
    setError('');
   }catch{setError(t('时间格式应为 mm:ss.xxx'));}
  }}
  onBlur={e=>{if(locked)return;try{
   const next=parseLyricTime(e.currentTarget.value);
   if(next!==ms)apply(next);else clearInputValue(key);
   setError('');
  }catch{setError(t('时间格式应为 mm:ss.xxx'));}}}
 />;
 const saveButtons=<div className="karaoke-save-actions">
  <button type="button" className="button light karaoke-batch-realign" disabled={working||!onRealign||!alignmentRanges.some(Boolean)} onClick={()=>setConfirmation({kind:'realign'})}>{realigning==='all'?<Loader2 size={14} className="spin"/>:<RotateCw size={14}/>} {t(realigning==='all'?'重新对齐中':'重新逐字对齐')}</button>
  <button type="submit" form={formId} className={dialogActions?'button primary karaoke-dialog-save':'button primary'} disabled={working||!dirty}>{t(busy?'保存中':'保存')}</button>
 </div>;
 const cancelButton=<button type="button" className="button light" disabled={busy} onClick={()=>{clearKaraokeDraft(draftId);onCancel();}}>{t('取消')}</button>;
 const locateButton=<button type="button" className="button light" disabled={working||locateTarget<0} title={locateTarget>=0?t('定位第 {0} 行',locateTarget+1):undefined} onMouseDown={event=>event.preventDefault()} onClick={()=>{
  const row=lineElements.current.get(locateTarget);if(!row)return;
  row.scrollIntoView({behavior:'smooth',block:'center'});
  const line=draft.lines[locateTarget];
  const missingStart=(()=>{try{return parseLyricTime(value(locateTarget+':start',line.start_ms))===null;}catch{return true;}})();
  const fields=row.querySelectorAll<HTMLInputElement>('.karaoke-time-field > input');
  (fields[issues.size||missingStart?0:1]??fields[0])?.focus({preventScroll:true});
 }}><LocateFixed size={14}/>{t('定位未设时间')}</button>;
 const errorMessage=<>{alignmentMessage&&<p role="status" className="karaoke-alignment-report">{alignmentMessage}</p>}{error&&<p role="alert" className="song-error">{error}</p>}</>;
 const vocalMultipleSwitch=<label className="karaoke-vocal-multiple"><button type="button" role="switch" aria-label={t('多选')} aria-checked={vocalMultiple} className={'switch'+(vocalMultiple?' on':'')} disabled={working} onClick={()=>setVocalMultiple(value=>!value)}><span/></button>{t('多选')}</label>;
 function editedLine(source:Karaoke['lines'][number],i:number){
   let line={...source};
   const start=parseLyricTime(value(i+':start',line.start_ms));
   const end=parseLyricTime(value(i+':end',line.end_ms));
   line.words=line.words.map((word,j)=>({...word,start_ms:j===0?word.start_ms:parseLyricTime(value(`${i}:${j}:start_ms`,word.start_ms)),end_ms:j===line.words.length-1?word.end_ms:parseLyricTime(value(`${i}:${j}:end_ms`,word.end_ms))}));
   if(start!==line.start_ms)line=setLineStart(line,start);
   if(start!==line.start_ms||end!==line.end_ms){
    if(start===null||end===null)line={...line,start_ms:start,end_ms:end};
    else if(end>start)line=retimeLine(line,start,end);
    else throw Error(t('开始时间必须早于结束时间'));
   }
   if(line.start_ms!==null&&line.end_ms!==null&&line.start_ms>=line.end_ms)throw Error(t('开始时间必须早于结束时间'));
   return anchorWordBounds(line);
 }
 function editedDraft(){
  return {...draft,duration_ms:durationMs,lines:draft.lines.map(editedLine)};
 }
 function shiftTiming(scope:'all'|'before'|'after',delta:number){
  const divider=lastLineAtPlayhead(draft.lines,time());
  const includes=(i:number)=>scope==='all'||(scope==='before'?i<=divider:i>divider);
  const pendingRows=new Set(Object.keys(values).map(key=>Number(key.split(':')[0])));
  const outsideAudio=(ms:number|null)=>ms!==null&&(ms<0||ms>durationMs);
  try{
   const lines=draft.lines.map((source,i)=>{
    if(!includes(i))return source;
    const line=pendingRows.has(i)?editedLine(source,i):source;
    if(line.start_ms===null)return line;
    const start=line.start_ms+delta;
    const moved=shiftLine(line,delta);
    if(start<0||start>=durationMs||outsideAudio(moved.end_ms)||moved.words.some(word=>outsideAudio(word.start_ms)||outsideAudio(word.end_ms))){
     throw Error(t('移动后第 {0} 行会超出音频范围',i+1));
    }
    return moved;
   });
   setDraft({...draft,lines});
   setValues(Object.fromEntries(Object.entries(values).filter(([key])=>!includes(Number(key.split(':')[0])))));
   setUndo(null);
   setError('');
  }catch(error){setError(error instanceof Error?error.message:String(error));}
 }
 const divider=lastLineAtPlayhead(draft.lines,playbackTime);
 const lastTimedRow=useMemo(()=>draft.lines.reduce((last,line,i)=>line.start_ms===null?last:i,-1),[draft.lines]);
 const timingControls=<>
  <label className="karaoke-dialog-step">{t('方向键步长')}
   <Select value={step} disabled={working} onChange={e=>setStep(Number(e.currentTarget.value))}>
    {TIMING_STEPS_MS.map(ms=><option key={ms} value={ms}>{ms/1000} s</option>)}
   </Select>
  </label>
  <div className="karaoke-shift-actions">
   <button type="button" className="button light" disabled={working||lastTimedRow<0} onClick={()=>shiftTiming('all',-step)}>{t('整体提前')}</button>
   <button type="button" className="button light" disabled={working||lastTimedRow<0} onClick={()=>shiftTiming('all',step)}>{t('整体延后')}</button>
   <button type="button" className="button light" disabled={working||divider<0} onClick={()=>shiftTiming('before',-step)}>{t('当前行及之前提前')}</button>
   <button type="button" className="button light" disabled={working||lastTimedRow<=divider} onClick={()=>shiftTiming('after',-step)}>{t('当前行之后提前')}</button>
  </div>
 </>;
 async function save(){
  if(working||!dirty)return false;
  setBusy(true);setError('');
  try{
   storeKaraokeDraft(draftId,draft,values);
   const edited=editedDraft();
   const invalidWords=[...lineTimingIssues(edited).values()].flat().find(message=>message.includes('字词'));
   if(invalidWords)throw Error(invalidWords);
   await onSave(edited);
   edited.lines=edited.lines.map(({edit_from_text,...line})=>line);
   savedLines.current=edited.lines;
   setSavedSignature(timingSignature(edited.lines));
   setDraft(edited);setValues({});setUndo(null);setHasSaved(true);setAlignmentMessage('');
   clearKaraokeDraft(draftId);
   return true;
  }catch(e){setError(String(e));return false;}finally{setBusy(false);}
 }
 return <><form id={formId} className="karaoke-editor" onSubmit={e=>{e.preventDefault();void save();}}>
  <p className="muted">{t('调整开始时间时，字词随之移动，行尾固定。调整结束时间时，字词按比例缩放。留空表示时间未知。')}</p>
  <p className="muted">{t('时间框方向键：↑ 减 {0} 秒，↓ 加 {0} 秒。',step/1000)}</p>
  {(restored||recoveryDraft)&&dirty&&!hasSaved&&<p className="muted" role="status">{t('已恢复未保存的歌词校正草稿')}</p>}
  {hasSaved&&!dirty&&<p className="muted" role="status">{t('已保存')}</p>}
  <div className="karaoke-vocal-tools" role="group" aria-label={t('批量设置声部')}>
   <span>{t('声部')}</span>
   <button type="button" className="button light" disabled={working} onClick={()=>setAllVocalParts('male')}>{t('全部设为男')}</button>
   <button type="button" className="button light" disabled={working} onClick={()=>setAllVocalParts('female')}>{t('全部设为女')}</button>
   <button type="button" className="button light" disabled={working} onClick={()=>setAllVocalParts(null)}>{t('清空声部')}</button>
  </div>
  {(issues.size>0||undo)&&<div className="karaoke-timing-warning" role="status">
   {issues.size>0&&<span>{t('发现 {0} 行时间冲突，已标红。',issues.size)}</span>}
   {issues.size>0&&<button type="button" className="button light" disabled={working} onClick={()=>{try{const corrected=correctLineOverlaps(editedDraft());setUndo({draft:structuredClone(draft),values:{...values}});setDraft(corrected);setValues({});setError('');}catch(error){setError(String(error));}}}>{t('自动纠正时间')}</button>}
   {undo&&<button type="button" className="button light" disabled={working} onClick={()=>{setDraft(current=>({...undo.draft,lines:undo.draft.lines.map((line,i)=>({...line,vocal_parts:current.lines[i].vocal_parts,vocal_delivery:current.lines[i].vocal_delivery,vocal_note:current.lines[i].vocal_note}))}));setValues(undo.values);setUndo(null);setError('');}}>{t('撤销自动纠正')}</button>}
  </div>}
  <fieldset disabled={working}>{draft.lines.map((line,i)=>{
   const range=alignmentRanges[i];
   const preview=previewRange(i,line);
   return <div ref={node=>{if(node)lineElements.current.set(i,node);else lineElements.current.delete(i);}} className={'karaoke-edit-line'+(active===i?' is-current':'')+(issues.has(i)?' has-timing-error':'')} aria-current={active===i?'true':undefined} key={i}>
    <div className="karaoke-edit-line-heading">
     <strong data-vocal-tone={vocalTone(line.vocal_parts)}>{line.text}</strong><button type="button" className="icon-button" title={t('编辑本行歌词')} aria-label={t('编辑第 {0} 行歌词',i+1)} onClick={()=>setLyricEdit({index:i,text:line.text})}><Pencil size={14}/></button>{active===i&&<span className="karaoke-active-badge"><AudioLines size={14}/>{t('当前歌词')}</span>}<span className="karaoke-line-number">{i+1}</span>
    </div>
    {issues.get(i)?.map(message=><p className="karaoke-line-error" key={message}>{message}</p>)}
    <div className="karaoke-time-fields">
     <div className="karaoke-time-field">
      <label htmlFor={formId+'-'+i+':start'}>{t('开始')}</label>
      {input(i+':start',line.start_ms,t('第 {0} 行开始',i+1),ms=>applyStart(i,ms),true,false,i>0?()=>parseLyricTime(value((i-1)+':end',draft.lines[i-1].end_ms)):undefined)}
      <button type="button" className="button light karaoke-time-button" title={t('当前时间作为开始')} aria-label={t('当前时间作为开始')}
       onClick={()=>applyStart(i,Math.round(time()))}><ArrowLeftToLine size={16} aria-hidden="true"/></button>
      {clearTimeButton(i,'start')}
     </div>
     <div className="karaoke-time-field">
      <label htmlFor={formId+'-'+i+':end'}>{t('结束')}</label>
      {input(i+':end',line.end_ms,t('第 {0} 行结束',i+1),ms=>applyLine(i,line.start_ms,ms),false,false,i+1<draft.lines.length?()=>parseLyricTime(value((i+1)+':start',draft.lines[i+1].start_ms)):undefined)}
      <button type="button" className="button light karaoke-time-button" title={t('当前时间作为结束')} aria-label={t('当前时间作为结束')}
       onClick={()=>applyLine(i,line.start_ms,Math.round(time()))}><ArrowLeftFromLine size={16} aria-hidden="true"/></button>
      {clearTimeButton(i,'end')}
     </div>
     <div className="karaoke-line-actions">
      <button type="button" className="button light karaoke-line-preview" aria-label={t('试听第 {0} 行',i+1)} disabled={!preview||!onPlayLine} onClick={async()=>{
       if(!preview||!onPlayLine)return;
       setError('');
       try{await onPlayLine(preview.start,preview.end);}catch(e){setError(String(e));}
      }}><Play size={14}/> {t('试听本行')}</button>
      <span className="karaoke-vocal-tags" role="group" aria-label={t('第 {0} 行声部',i+1)}>{VOCAL_PARTS.map(([part,label,title])=><button key={part} type="button" className="karaoke-vocal-tag" data-vocal-tone={part} aria-pressed={line.vocal_parts?.includes(part)??false} title={t(title)} onClick={()=>toggleVocalPart(i,part)}>{t(label)}</button>)}</span>
      <span className="karaoke-delivery-tags" role="radiogroup" aria-label={t('第 {0} 行演绎方式',i+1)}>
       {deliveryOptions.map(delivery=><label className="karaoke-delivery-tag" key={delivery}>
        <input type="radio" name={formId+'-delivery-'+i} value={delivery} checked={(line.vocal_delivery??'sung')===delivery} onChange={()=>updateVocalDetails(i,{vocal_delivery:delivery})}/>
        <span>{t(VOCAL_DELIVERIES[delivery])}</span>
       </label>)}
      </span>
     </div>
     <Autocomplete className="karaoke-vocal-note" label={t('第 {0} 行演绎补充说明',i+1)}
      placeholder={t('演绎补充说明')} value={line.vocal_note??''} disabled={working}
      options={vocalNotePresets} onChange={note=>updateVocalDetails(i,{vocal_note:note})}/>
    </div>
    <details className="karaoke-word-details"><summary><span>{t('微调字词')}</span><span className="karaoke-word-actions">
     <button type="button" className="button light" aria-label={t('第 {0} 行逐字重新对齐',i+1)} disabled={!range||!onRealign} onClick={e=>{
      e.preventDefault();e.stopPropagation();void realign(i);
     }}>{realigning===i?<Loader2 size={14} className="spin"/>:<RotateCw size={14}/>} {t(realigning===i?'重新对齐中':'该行逐字重新对齐')}</button>
     <button type="button" className="button light" aria-label={t('清除第 {0} 行字词对齐',i+1)} disabled={!line.words.some(word=>word.start_ms!==null||word.end_ms!==null)} onClick={e=>{
      e.preventDefault();e.stopPropagation();
      setDraft(d=>({...d,lines:d.lines.map((current,j)=>j===i?{...current,needs_review:true,words:current.words.map(word=>({...word,start_ms:null,end_ms:null,needs_review:true}))}:current)}));
      setValues(v=>Object.fromEntries(Object.entries(v).filter(([key])=>!key.startsWith(i+':'))));setError('');
     }}><Eraser size={14}/>{t('清除字词对齐')}</button>
    </span></summary>{line.words.map((word,j)=><div className="karaoke-edit-word" key={j}><span>{word.text}</span>{(['start_ms','end_ms'] as const).map(field=>{
     const first=field==='start_ms'&&j===0,last=field==='end_ms'&&j===line.words.length-1;
     return input(`${i}:${j}:${field}`,first?line.start_ms:last?line.end_ms:word[field],`${word.text} · ${t(field==='start_ms'?'开始':'结束')}`,ms=>applyWord(i,j,field,ms),false,first||last);
    })}</div>)}</details>
   </div>;
  })}</fieldset>
  {dialogActions
   ? <DialogActions>
    {vocalMultipleSwitch}
    {timingControls}
    {locateButton}{saveButtons}{errorMessage}
   </DialogActions>
   : <>{errorMessage}<div className="actions">{vocalMultipleSwitch}{timingControls}{locateButton}{saveButtons}{cancelButton}</div></>}
 </form>
 {lyricEdit&&<Dialog title={t('编辑第 {0} 行歌词',lyricEdit.index+1)} onClose={()=>setLyricEdit(null)} footer={<>
  <button type="button" className="button light" onClick={()=>setLyricEdit(null)}>{t('取消')}</button>
  <button type="submit" form={formId+'-lyric'} className="button primary" disabled={!lyricEdit.text.trim()||lyricEdit.text.trim()===draft.lines[lyricEdit.index].text}>{t('应用')}</button>
 </>}>
  <form id={formId+'-lyric'} onSubmit={event=>{event.preventDefault();applyLyricEdit();}}>
   <label>{t('本行歌词')}<input autoFocus maxLength={20000} value={lyricEdit.text} onChange={event=>setLyricEdit({...lyricEdit,text:event.target.value})}/></label>
  </form>
 </Dialog>}
 {confirmation?.kind==='realign'&&<Dialog title={t('重新逐字对齐')} onClose={()=>setConfirmation(null)} footer={<>
  <button type="button" className="button light" onClick={()=>setConfirmation(null)}>{t('取消')}</button>
  <button type="button" className="button primary" onClick={()=>{setConfirmation(null);void realign('all');}}>{t('确定')}</button>
 </>}>
  <p>{t('将重新对齐 {0} 行的字词，替换已有的字词时间。每行的开始和结束时间保持不变。',alignmentRanges.filter(Boolean).length)}</p>
 </Dialog>}
 {confirmation?.kind==='leave'&&<Dialog title={t('有未保存的修改')} onClose={()=>setConfirmation(null)} footer={<>
  <button type="button" className="button light" onClick={()=>setConfirmation(null)}>{t('继续编辑')}</button>
  <button type="button" className="button light" onClick={()=>{
   try{storeKaraokeDraft(draftId,draft,values);setConfirmation(null);confirmation.proceed();}
   catch{setConfirmation(null);setError(t('歌词草稿备份失败，请先不要关闭弹窗'));}
  }}>{t('保留草稿并关闭')}</button>
  <button type="button" className="button primary" disabled={working} onClick={async()=>{
   setConfirmation(null);
   if(await save())confirmation.proceed();
  }}>{t('保存并关闭')}</button>
 </>}>
  <p>{t('关闭前要保存歌词对齐的修改吗？')}</p>
 </Dialog>}
 </>;
}
