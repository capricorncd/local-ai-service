import type {CSSProperties} from 'react';
import type {KaraokeLine} from './types';
import {lyricSegments,lyricProgress} from './karaokePlayback';

export function KaraokeCaption({lines,time}:{lines:KaraokeLine[];time:number}){
 if(!lines.length)return null;
 return <div className="sb-caption sb-karaoke" aria-label="Karaoke字幕">
  {lines.map((line,index)=><div className="sb-karaoke-line" key={index}>{lyricSegments(line).map((word,i)=>
   word.start_ms===null?<span key={i}>{word.text}</span>:<span key={i} className="sb-karaoke-word"
    style={{'--sb-karaoke-progress':lyricProgress(word,time)+'%'} as CSSProperties}>{word.text}</span>
  )}</div>)}
 </div>;
}
