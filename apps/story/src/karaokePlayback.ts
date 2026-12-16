import type {KaraokeLine,MVPlan} from './types';

export type LyricSegment={text:string;start_ms:number|null;end_ms:number|null};
export function activeLyricLines(plan:Pick<MVPlan,'karaoke'>,seconds:number):KaraokeLine[]{
 if(!Number.isFinite(seconds))return [];
 const ms=Math.max(0,seconds)*1000;
 return plan.karaoke?.lines.filter(line=>typeof line.start_ms==='number'&&typeof line.end_ms==='number'
  &&Number.isFinite(line.start_ms)&&Number.isFinite(line.end_ms)&&line.start_ms<=ms&&ms<line.end_ms)||[];
}
// Display the saved line verbatim; missing word times stay unknown.
export function lyricSegments(line:KaraokeLine):LyricSegment[]{
 const plain=(text:string):LyricSegment=>({text,start_ms:null,end_ms:null});
 if(!line.words?.length)return [plain(line.text)];
 const result:LyricSegment[]=[];let cursor=0;
 for(const word of line.words){
  const text=word.text.trim();
  if(!text)continue;
  const index=line.text.indexOf(text,cursor);
  // A tokenization/text mismatch must not replace the user's corrected lyric.
  if(index<0)return [plain(line.text)];
  if(index>cursor)result.push(plain(line.text.slice(cursor,index)));
  const valid=typeof word.start_ms==='number'&&typeof word.end_ms==='number'
   &&Number.isFinite(word.start_ms)&&Number.isFinite(word.end_ms)&&word.end_ms>word.start_ms;
  result.push({text,start_ms:valid?word.start_ms:null,end_ms:valid?word.end_ms:null});
  cursor=index+text.length;
 }
 if(cursor<line.text.length)result.push(plain(line.text.slice(cursor)));
 return result.length?result:[plain(line.text)];
}
export function lyricProgress(word:LyricSegment,seconds:number):number{
 if(word.start_ms===null||word.end_ms===null||!Number.isFinite(seconds))return 0;
 return Math.max(0,Math.min(100,(seconds*1000-word.start_ms)/(word.end_ms-word.start_ms)*100));
}
