import type {Shot,MVPlan} from './types';

export type TimedShot={shot:Shot;index:number;start:number;end:number};
export function storyboardTimeline(shots:Shot[]):TimedShot[]{
 let end=0;
 return shots.map((shot,index)=>{const start=end;end+=Number.isFinite(shot.duration)&&shot.duration>0?shot.duration:0;return {shot,index,start,end};});
}
export function shotAtTime(items:TimedShot[],seconds:number):TimedShot|undefined{
 if(!items.length)return;
 const time=Number.isFinite(seconds)?Math.max(0,seconds):0;
 // Chromium media timestamps are truncated to microseconds; a sub-tick cut is the same boundary.
 return items.find(item=>item.end-time>0.000001)||items[items.length-1];
}
export function storyboardImage(shot:Shot):string{
 if(shot.disabled)return '';
 return [shot.image,...(shot.images||[])].find(path=>!!path&&!shot.hidden_images?.includes(path))||'';
}
export function lyricAtTime(plan:Pick<MVPlan,'karaoke'>,seconds:number):string{
 const ms=Math.max(0,seconds)*1000;
 return plan.karaoke?.lines.filter(line=>line.start_ms!==null&&line.end_ms!==null&&line.start_ms<=ms&&ms<line.end_ms).map(line=>line.text).join('\n')||'';
}
export function playbackTime(seconds:number):string{
 const value=Math.max(0,Number.isFinite(seconds)?seconds:0);
 return Math.floor(value/60).toString().padStart(2,'0')+':'+(value%60).toFixed(1).padStart(4,'0');
}

export function shotFrameDuration(seconds:number,fps:number):string{
 const rate=Number.isFinite(fps)&&fps>0?fps:24,base=Math.max(1,Math.round(rate));
 const frames=Math.round(Math.max(0,Number.isFinite(seconds)?seconds:0)*rate);
 return Math.floor(frames/base)+'.'+String(frames%base).padStart(Math.max(2,String(base-1).length),'0');
}
export function shotScrollLeft(left:number,width:number,itemLeft:number,itemWidth:number):number|undefined{
 if(width<=0||itemWidth<=0||itemLeft>=left&&itemLeft+itemWidth<=left+width)return;
 return Math.max(0,itemLeft-(width-itemWidth)/2);
}
