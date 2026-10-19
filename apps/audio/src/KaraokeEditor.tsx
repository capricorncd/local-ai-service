import {useState} from 'react';
import type {Karaoke} from './LyricsPanel';
import {formatLyricTime,parseLyricTime,retimeLine} from './karaokeTiming';
import {t} from './i18n';

export function KaraokeEditor({data,time,onSave,onCancel}:{data:Karaoke;time:()=>number;onSave:(data:Karaoke)=>Promise<void>;onCancel:()=>void}) {
 const [draft,setDraft]=useState(()=>structuredClone(data)),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [values,setValues]=useState<Record<string,string>>({});
 const value=(key:string,ms:number|null)=>values[key]??formatLyricTime(ms);
 function applyLine(i:number,start:number|null,end:number|null){
  setDraft(d=>({...d,lines:d.lines.map((l,j)=>j!==i?l:start!==null&&end!==null&&end>start?retimeLine(l,start,end):{...l,start_ms:start,end_ms:end,...(start===null&&end===null?{words:l.words.map(w=>({...w,start_ms:null,end_ms:null,needs_review:true}))}:{})})}));
  setValues(v=>Object.fromEntries(Object.entries(v).filter(([k])=>!k.startsWith(i+':'))));
 }
 function applyWord(i:number,j:number,field:'start_ms'|'end_ms',ms:number|null) {
  setDraft(d=>({...d,lines:d.lines.map((line,k)=>{
   if(k!==i)return line;
   const words=line.words.map((word,n)=>n===j?{...word,[field]:ms,needs_review:false}:word);
   const timed=words.filter(w=>w.start_ms!==null&&w.end_ms!==null);
   return {...line,words,start_ms:timed[0]?.start_ms??null,end_ms:timed.at(-1)?.end_ms??null};
  })}));
 }
 const input=(key:string,ms:number|null,label:string,apply:(ms:number|null)=>void)=><input key={key} aria-label={label} placeholder="00:00.000" pattern="[0-9]+:[0-5][0-9]\.[0-9]{3}" value={value(key,ms)} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))} onBlur={e=>{try{apply(parseLyricTime(e.target.value));setError('');}catch{setError(t('时间格式应为 mm:ss.xxx'));}}}/>;
 return <form className="karaoke-editor" onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);setError('');try{
  const edited=structuredClone(draft);
  edited.lines=edited.lines.map((line,i)=>{
   const start=parseLyricTime(value(i+':start',line.start_ms)),end=parseLyricTime(value(i+':end',line.end_ms));
   if((start===null)!==(end===null))throw Error(t('开始时间必须早于结束时间'));
   if(start!==line.start_ms||end!==line.end_ms){
    if(start===null&&end===null)line={...line,start_ms:null,end_ms:null,words:line.words.map(w=>({...w,start_ms:null,end_ms:null,needs_review:true}))};
    else if(start!==null&&end!==null&&end>start)line=retimeLine(line,start,end);
    else throw Error(t('开始时间必须早于结束时间'));
   }
   line.words=line.words.map((word,j)=>({...word,start_ms:parseLyricTime(value(`${i}:${j}:start_ms`,word.start_ms)),end_ms:parseLyricTime(value(`${i}:${j}:end_ms`,word.end_ms))}));
   if(line.start_ms!==null&&line.end_ms!==null&&line.start_ms>=line.end_ms)throw Error(t('开始时间必须早于结束时间'));
   const timed=line.words.filter(w=>w.start_ms!==null&&w.end_ms!==null);
   return {...line,start_ms:timed[0]?.start_ms??null,end_ms:timed.at(-1)?.end_ms??null};
  });
  await onSave(edited);
 }catch(e){setError(String(e));}finally{setBusy(false);}}}>
  <p className="muted">{t('调整行时间会按比例缩放字词；未知字词会均分估计，请展开试听校正。时间留空表示未知。')}</p>
  <fieldset disabled={busy}>{draft.lines.map((line,i)=><div className="karaoke-edit-line" key={i}><strong>{line.text}</strong><div className="karaoke-time-fields"><label>{t('开始')}{input(i+':start',line.start_ms,t('第 {0} 行开始',i+1),ms=>applyLine(i,ms,line.end_ms))}</label><button type="button" className="button light" onClick={()=>applyLine(i,Math.round(time()),line.end_ms)}>{t('当前时间作为开始')}</button><label>{t('结束')}{input(i+':end',line.end_ms,t('第 {0} 行结束',i+1),ms=>applyLine(i,line.start_ms,ms))}</label><button type="button" className="button light" onClick={()=>applyLine(i,line.start_ms,Math.round(time()))}>{t('当前时间作为结束')}</button></div><details><summary>{t('微调字词')}</summary>{line.words.map((word,j)=><div className="karaoke-edit-word" key={j}><span>{word.text}</span>{(['start_ms','end_ms'] as const).map(field=>input(`${i}:${j}:${field}`,word[field],`${word.text} · ${t(field==='start_ms'?'开始':'结束')}`,ms=>applyWord(i,j,field,ms)))}</div>)}</details></div>)}</fieldset>
  {error&&<p role="alert" className="song-error">{error}</p>}<div className="actions"><button className="button primary" disabled={busy}>{t(busy?'保存中':'保存校正')}</button><button type="button" className="button light" disabled={busy} onClick={onCancel}>{t('取消')}</button></div>
 </form>;
}
