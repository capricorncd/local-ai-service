import type {Karaoke} from './LyricsPanel';

export function formatLyricTime(ms:number|null) {
 if(ms===null||!Number.isFinite(ms))return '';
 const n=Math.max(0,Math.round(ms));
 return `${String(Math.floor(n/60000)).padStart(2,'0')}:${String(Math.floor(n/1000)%60).padStart(2,'0')}.${String(n%1000).padStart(3,'0')}`;
}
export function parseLyricTime(value:string):number|null {
 if(!value.trim())return null;
 const match=/^(\d+):([0-5]\d)\.(\d{3})$/.exec(value.trim());
 if(!match)throw Error('时间格式应为 mm:ss.xxx');
 return Number(match[1])*60000+Number(match[2])*1000+Number(match[3]);
}
// A row owns its range. Unknown words stay unknown, including after clearing.
export function anchorWordBounds(line:Karaoke['lines'][number]) {
 return {...line,words:line.words.map((word,index)=>{
  if(word.start_ms===null&&word.end_ms===null)return word;
  return {...word,...(index===0&&line.start_ms!==null?{start_ms:line.start_ms}:{}),...(index===line.words.length-1&&line.end_ms!==null?{end_ms:line.end_ms}:{})};
 })};
}
export function lineTimingIssues(data:Karaoke):Map<number,string[]> {
 const issues=new Map<number,string[]>();
 const add=(i:number,message:string)=>issues.set(i,[...new Set([...(issues.get(i)||[]),message])]);
 let previous:{index:number;start:number;end:number}|null=null;
 data.lines.forEach((line,i)=>{
  const {start_ms:start,end_ms:end}=line;
  if(start===null&&end===null)return;
  if(start===null||!Number.isFinite(start)||start<0||start>=data.duration_ms||(end!==null&&(!Number.isFinite(end)||end<=start||end>data.duration_ms))){add(i,`第 ${i+1} 行起止时间无效或超出音频时长`);return;}
  if(previous&&start<previous.end){
   const message=`第 ${i+1} 行开始时间早于第 ${previous.index+1} 行结束时间`;
   add(previous.index,message);add(i,message);
  }
  if(end!==null)previous={index:i,start,end};
  let cursor=start;
  for(const word of line.words){
   if(word.start_ms===null&&word.end_ms===null)continue;
   if(word.start_ms===null||word.end_ms===null||word.start_ms<cursor||word.end_ms<=word.start_ms||word.end_ms>(end??data.duration_ms)){add(i,`第 ${i+1} 行字词时间重叠、倒序或超出行范围`);break;}
   cursor=word.end_ms;
  }
 });
 return issues;
}
export function correctLineOverlaps(data:Karaoke):Karaoke {
 const corrected=structuredClone(data);
 for(let i=0;i<corrected.lines.length;i++){
  const line=corrected.lines[i];
  if(line.start_ms===null&&line.end_ms===null)continue;
  if(line.start_ms!==null&&line.end_ms===null&&line.start_ms>=0&&line.start_ms<data.duration_ms)continue;
  if(line.start_ms===null||line.end_ms===null||line.start_ms<0||line.end_ms<=line.start_ms||line.end_ms>data.duration_ms)throw Error(`请先填写第 ${i+1} 行有效的起止时间`);
  if(i===0)continue;
  const previous=corrected.lines[i-1];
  if(previous.start_ms===null||previous.end_ms===null||line.start_ms>=previous.end_ms)continue;
  // Pick a shared boundary inside the overlap, constrained by the unchanged
  // interior word timings. No row is shifted or rescaled.
  let lower=Math.max(previous.start_ms+1,line.start_ms),upper=Math.min(previous.end_ms,line.end_ms-1);
  previous.words.forEach((word,j)=>{
   if(j===previous.words.length-1){if(word.start_ms!==null)lower=Math.max(lower,word.start_ms+1);}
   else if(word.end_ms!==null)lower=Math.max(lower,word.end_ms);
  });
  line.words.forEach((word,j)=>{
   if(j===0){if(word.end_ms!==null)upper=Math.min(upper,word.end_ms-1);}
   else if(word.start_ms!==null)upper=Math.min(upper,word.start_ms);
  });
  if(lower>upper)throw Error(`第 ${i}、${i+1} 行无法只调整交界时间；请先检查相邻字词，原时间已保留`);
  const boundary=Math.max(lower,Math.min(upper,Math.round((previous.end_ms+line.start_ms)/2)));
  corrected.lines[i-1]=anchorWordBounds({...previous,end_ms:boundary});
  corrected.lines[i]=anchorWordBounds({...line,start_ms:boundary});
 }
 const remaining=lineTimingIssues(corrected);
 if(remaining.size)throw Error([...remaining.values()][0][0]);
 return corrected;
}
export function playbackWords(line:Karaoke['lines'][number]) {
 if(line.start_ms===null||line.end_ms===null||line.end_ms<=line.start_ms||!line.words.every(word=>word.start_ms===null&&word.end_ms===null))return line.words;
 const characters=Array.from(line.words.map(word=>word.text).join(''));
 const duration=line.end_ms-line.start_ms;
 return characters.map((text,i)=>({text,start_ms:line.start_ms!+duration*i/characters.length,end_ms:line.start_ms!+duration*(i+1)/characters.length,needs_review:true}));
}
export function stageLineIndex(lines:Karaoke['lines'],time:number):number {
 const active=lines.findIndex(line=>line.start_ms!==null&&line.end_ms!==null&&time>=line.start_ms&&time<line.end_ms);
 if(active>=0)return active;
 const next=lines.findIndex(line=>line.start_ms!==null&&line.start_ms>time);
 if(next<0)return -1;
 let previous=-1;
 for(let i=0;i<next;i++){
  const end=lines[i].end_ms;
  if(end!==null&&end<=time&&(previous<0||end>lines[previous].end_ms!))previous=i;
 }
 const gap=lines[next].start_ms!-(previous>=0?lines[previous].end_ms!:0);
 return gap<3000?(previous>=0?previous:next):-1;
}
// Between lyrics the divider stays after the last line that has started.
export function lastLineAtPlayhead(lines:Karaoke['lines'],time:number):number {
 let previous=-1;
 for(const [i,line] of lines.entries()){
  if(line.start_ms===null||line.start_ms>time)continue;
  if(line.end_ms!==null&&time<line.end_ms)return i;
  previous=i;
 }
 return previous;
}
export function shiftLineStart(line:Karaoke['lines'][number],start:number|null) {
 if(start===null||line.start_ms===null){
  if(start!==null&&line.end_ms!==null&&line.end_ms>start)return retimeLine(line,start,line.end_ms);
  return {...line,start_ms:start,...(start===null&&line.end_ms===null?{words:line.words.map(word=>({...word,start_ms:null,end_ms:null,needs_review:true}))}:{})};
 }
 const delta=start-line.start_ms;
 const shifted=(ms:number|null)=>ms===null?null:ms+delta;
 return {...line,start_ms:start,end_ms:shifted(line.end_ms),words:line.words.map(word=>({...word,start_ms:shifted(word.start_ms),end_ms:shifted(word.end_ms)}))};
}
export function retimeLine(line:Karaoke['lines'][number],start:number,end:number) {
 if(line.words.every(word=>word.start_ms===null&&word.end_ms===null))return {...line,start_ms:start,end_ms:end};
 const oldStart=line.start_ms,oldEnd=line.end_ms;
 const known=oldStart!==null&&oldEnd!==null&&oldEnd>oldStart&&line.words.every(w=>w.start_ms!==null&&w.end_ms!==null);
 const total=line.words.reduce((n,w)=>n+Math.max(1,w.text.length),0);let offset=0;
 return {...line,start_ms:start,end_ms:end,words:line.words.map(w=>{
  const from=known?(w.start_ms!-oldStart!)/(oldEnd!-oldStart!):offset/total;
  offset+=Math.max(1,w.text.length);
  const to=known?(w.end_ms!-oldStart!)/(oldEnd!-oldStart!):offset/total;
  return {...w,start_ms:Math.round(start+from*(end-start)),end_ms:Math.round(start+to*(end-start)),needs_review:!known||w.needs_review};
 })};
}
