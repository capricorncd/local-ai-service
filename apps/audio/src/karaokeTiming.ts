import type {Karaoke,LyricWord} from './LyricsPanel';

const graphemes=new Intl.Segmenter(undefined,{granularity:'grapheme'});

// Preserve spaces with their neighbours. A separator never becomes a lyric token.
export function wordGlyphs(text:string){
 const glyphs:string[]=[];
 let spaces='';
 for(const {segment} of graphemes.segment(text)){
  if(!segment.trim()){spaces+=segment;continue;}
  glyphs.push(spaces+segment);
  spaces='';
 }
 if(spaces&&glyphs.length)glyphs[glyphs.length-1]+=spaces;
 return glyphs;
}

export function toggleWordBoundary(words:LyricWord[],index:number,after:number):LyricWord[]{
 const word=words[index],glyphs=wordGlyphs(word.text);
 if(after===glyphs.length){
  const next=words[index+1];
  if(!next)return words;
  const start=word.start_ms??next.start_ms,end=next.end_ms??word.end_ms;
  const merged={text:word.text+next.text,start_ms:start,end_ms:end,needs_review:word.needs_review||next.needs_review};
  return [...words.slice(0,index),merged,...words.slice(index+2)];
 }
 if(after<=0||after>glyphs.length)return words;
 const {start_ms:start,end_ms:end}=word;
 let cut=null;
 if(start!==null&&end!==null){
  if(end-start<2)return words;
  cut=Math.max(start+1,Math.min(end-1,start+Math.round((end-start)*after/glyphs.length)));
 }
 return [...words.slice(0,index),
  {text:glyphs.slice(0,after).join(''),start_ms:start,end_ms:cut,needs_review:true},
  {text:glyphs.slice(after).join(''),start_ms:cut,end_ms:end,needs_review:true},
  ...words.slice(index+1)];
}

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
 let previous:{index:number;end:number}|null=null;
 data.lines.forEach((line,i)=>{
  const {start_ms:start,end_ms:end}=line;
  if(start===null&&end===null)return;
  if((start!==null&&(!Number.isFinite(start)||start<0||start>=data.duration_ms))||(end!==null&&(!Number.isFinite(end)||end<=(start??0)||end>data.duration_ms))){add(i,`第 ${i+1} 行起止时间无效或超出音频时长`);return;}
  if(previous&&start!==null&&start<previous.end){
   const message=`第 ${i+1} 行开始时间早于第 ${previous.index+1} 行结束时间`;
   add(previous.index,message);add(i,message);
  }
  if(end!==null)previous={index:i,end};
  let cursor=start??0;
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
  if(line.start_ms===null&&line.end_ms!==null&&line.end_ms>0&&line.end_ms<=data.duration_ms)continue;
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
export function fillMissingWordTimes(line:Karaoke['lines'][number]) {
 const {words,start_ms:start,end_ms:end}=line;
 // Clearing the whole line's word timing is an explicit editing operation.
 if(words.every(w=>w.start_ms===null&&w.end_ms===null))return line;
 const complete=words.every((word,i)=>word.start_ms!==null&&word.end_ms!==null&&word.end_ms>word.start_ms
  &&(word.start_ms!==0||(i===0&&(start??0)===0)));
 if(complete)return line;

 // Position i is the boundary before word i. Both sides may have different
 // timestamps at the same position (a real pause between two aligned words).
 const anchors:{position:number;ms:number}[]=[];
 function add(position:number,ms:number|null,lineEnd=false){
  if(ms===null)return;
  const last=anchors.at(-1);
  if(last&&last.ms===ms){
   // No gap for the missing words. Include the following word in the split,
   // or the preceding word when the run touches the line end.
   if(lineEnd)last.position=position;
   return;
  }
  anchors.push({position,ms});
 }
 add(0,start);
 for(const [index,word] of words.entries()){
  const {start_ms:from,end_ms:to}=word;
  if(from===to)continue;
  if(from!==0||((start??0)===0&&(anchors.at(-1)?.ms??0)===0))add(index,from);
  if(to!==0)add(index+1,to);
 }
 add(words.length,end,true);
 // Keep conflicting nonzero anchors visible to the editor for manual correction.
 if(anchors.some((point,i)=>i>0&&point.ms<anchors[i-1].ms))return line;
 const filled=words.slice();
 for(let i=1;i<anchors.length;i++){
  const left=anchors[i-1],right=anchors[i],count=right.position-left.position;
  if(count===0||right.ms-left.ms<count)continue;
  for(let j=0;j<count;j++){
   const index=left.position+j,word=words[index];
   const from=left.ms+Math.round((right.ms-left.ms)*j/count);
   const to=left.ms+Math.round((right.ms-left.ms)*(j+1)/count);
   if(from!==word.start_ms||to!==word.end_ms)filled[index]={...word,start_ms:from,end_ms:to,needs_review:true};
  }
 }
 return filled.some((word,i)=>word!==words[i])?{...line,words:filled,needs_review:true}:line;
}
export function playbackWords(line:Karaoke['lines'][number]) {
 const {words,start_ms:start,end_ms:end}=line;
 if(start===null||end===null||end<=start)return words;
 if(!words.every(w=>w.start_ms===null&&w.end_ms===null))return fillMissingWordTimes(line).words;
 const characters=Array.from(words.map(w=>w.text).join(''));
 const boundary=(i:number)=>start+(end-start)*i/characters.length;
 return characters.map((text,i)=>({text,start_ms:boundary(i),end_ms:boundary(i+1),needs_review:true}));
}
export function stageLineIndex(lines:Karaoke['lines'],time:number):number {
 const active=lines.findIndex(line=>line.start_ms!==null&&line.end_ms!==null&&time>=line.start_ms&&time<line.end_ms);
 if(active>=0)return active;
 const next=lines.findIndex(line=>line.start_ms!==null&&line.start_ms>time);
 if(next<0)return -1;
 let previous=-1;
 for(let i=0;i<next;i++){
  const end=lines[i].end_ms;
  if(lines[i].start_ms!==null&&end!==null&&end<=time&&(previous<0||end>lines[previous].end_ms!))previous=i;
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
export function shiftLine(line:Karaoke['lines'][number],delta:number) {
 const shifted=(ms:number|null)=>ms===null?null:ms+delta;
 return {...line,start_ms:shifted(line.start_ms),end_ms:shifted(line.end_ms),words:line.words.map(word=>({...word,start_ms:shifted(word.start_ms),end_ms:shifted(word.end_ms)}))};
}
export function setLineStart(line:Karaoke['lines'][number],start:number|null) {
 const end=line.end_ms,oldStart=line.start_ms??line.words[0]?.start_ms;
 if(line.start_ms===null&&start!==null&&line.words.some(w=>w.start_ms===null||w.end_ms===null||w.start_ms===w.end_ms))
  return anchorWordBounds(fillMissingWordTimes({...line,start_ms:start}));
 if(start===null||oldStart==null||(end!==null&&start>=end))return {...line,start_ms:start};
 const delta=start-oldStart;
 const moved=anchorWordBounds({...shiftLine(line,delta),start_ms:start,end_ms:end});
 if(end===null||end<=oldStart)return moved;
 const exceedsEnd=moved.words.some(word=>
  (word.start_ms!==null&&word.start_ms>=end)||(word.end_ms!==null&&word.end_ms>end)
 );
 if(!exceedsEnd)return moved;

 // If a straight shift would push a word past the fixed end, fit the existing
 // timing proportionally. Reserve a millisecond per timed word when rounding.
 let remainingWords=line.words.filter(word=>word.start_ms!==null&&word.end_ms!==null).length;
 if(end-start<remainingWords)return {...line,start_ms:start};
 const scale=(ms:number)=>start+Math.round((ms-oldStart)*(end-start)/(end-oldStart));
 let cursor=start;
 const words=line.words.map(word=>{
  if(word.start_ms===null||word.end_ms===null){
   return {...word,start_ms:word.start_ms===null?null:scale(word.start_ms),
    end_ms:word.end_ms===null?null:scale(word.end_ms)};
  }
  remainingWords--;
  const latestEnd=end-remainingWords;
  const wordStart=Math.min(latestEnd-1,Math.max(cursor,scale(word.start_ms)));
  const wordEnd=Math.min(latestEnd,Math.max(wordStart+1,scale(word.end_ms)));
  cursor=wordEnd;
  return {...word,start_ms:wordStart,end_ms:wordEnd};
 });
 return anchorWordBounds({...line,start_ms:start,words});
}
export function retimeLine(line:Karaoke['lines'][number],start:number,end:number) {
 if(line.words.every(word=>word.start_ms===null&&word.end_ms===null))return {...line,start_ms:start,end_ms:end};
 const oldStart=line.start_ms,oldEnd=line.end_ms;
 if((oldStart===null||oldEnd===null)&&line.words.some(w=>w.start_ms===null||w.end_ms===null||w.start_ms===w.end_ms))
  return fillMissingWordTimes({...line,start_ms:start,end_ms:end});
 const known=oldStart!==null&&oldEnd!==null&&oldEnd>oldStart&&line.words.every(w=>w.start_ms!==null&&w.end_ms!==null);
 const total=line.words.reduce((n,w)=>n+Math.max(1,w.text.length),0);let offset=0;
 return {...line,start_ms:start,end_ms:end,words:line.words.map(w=>{
  const from=known?(w.start_ms!-oldStart!)/(oldEnd!-oldStart!):offset/total;
  offset+=Math.max(1,w.text.length);
  const to=known?(w.end_ms!-oldStart!)/(oldEnd!-oldStart!):offset/total;
  return {...w,start_ms:Math.round(start+from*(end-start)),end_ms:Math.round(start+to*(end-start)),needs_review:!known||w.needs_review};
 })};
}
