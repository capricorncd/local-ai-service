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
export function retimeLine(line:Karaoke['lines'][number],start:number,end:number) {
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
