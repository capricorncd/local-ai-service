import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {useWaveformZoom, MAX_WAVE_ZOOM, wavePlotWidth as plotWidth} from './useWaveformZoom';
import {Dialog} from '@local-ai/ui';
import {ArrowLeftToLine,ArrowRightToLine,Scissors,Undo2,Save} from 'lucide-react';
import {InfoTip} from './InfoTip';
import {AudioEditLoudness} from './AudioEditLoudness';
import {t} from './i18n';
import type {SongJob} from './MusicSongs';
import './AudioEditor.css';
import {waveformPeaks, WAVE_COLORS, WAVE_WARNING_PEAK} from './audioWaveform';
import {buildTimeline,editInterval,editPayload,fadeAt,masterScale,MAX_CLIPS,overlaps,renderEditedWav,sourceTime,TIME_EPSILON,type EditState as State} from './audioEditTimeline';

type HistoryEntry={state:State;cursor:number;selection:[number,number]};
type FadeKey='fadeIn'|'fadeOut';
const fades=['fadeIn','fadeOut'] as const;
const WAVE_TOP=22, WAVE_BOTTOM=110, ENVELOPE_TOP=42;
const WAVE_PADDING=20;
const WAVE_BAR_WIDTH=2,WAVE_BAR_GAP=1,WAVE_BAR_STRIDE=WAVE_BAR_WIDTH+WAVE_BAR_GAP;
const wavePlotWidth=(width:number,zoom:number)=>plotWidth(width,zoom,WAVE_PADDING);
// Keep the existing half-dB steps from -24 to +24, plus silence at the left stop.
const GAIN_LIMIT=24,GAIN_STEP=.5,UNITY=1+GAIN_LIMIT/GAIN_STEP;
const percent=(scale:number)=>Math.round(scale*1000)/10+'%';
export function AudioEditor({song,api,base,onClose,onSaved}:{song:{job:SongJob;index:number;title:string};api:(path:string,options?:RequestInit)=>Promise<any>;base:string;onClose:()=>void;onSaved:(job:SongJob)=>void}){
 const [buffer,setBuffer]=useState<AudioBuffer|null>(null),[peaks,setPeaks]=useState<Float32Array|null>(null),[revision,setRevision]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState('加载音频'),[detail,setDetail]=useState(true),[cursor,setCursor]=useState(0),[selection,setSelection]=useState<[number,number]>([0,0]),[overwrite,setOverwrite]=useState(false),[rendered,setRendered]=useState<{state:State;url:string}|null>(null),[original,setOriginal]=useState('');
 const {scroll,zoom,setZoom}=useWaveformZoom(MAX_WAVE_ZOOM,WAVE_PADDING,!!buffer);
 const [state,setState]=useState<State>({clips:[],fadeIn:0,fadeOut:0,gain:0});const [history,setHistory]=useState<HistoryEntry[]>([]);const canvas=useRef<HTMLCanvasElement>(null),audio=useRef<HTMLAudioElement>(null),drag=useRef<number|null>(null),playRequested=useRef(false),seek=useRef(0),apiRef=useRef(api);apiRef.current=api;
 const [showLoudness,setShowLoudness]=useState(false);
 const [gainDraft,setGainDraft]=useState<State|null>(null);
 const [fadeDraft,setFadeDraft]=useState<{key:FadeKey;value:number}|null>(null);
 const fadeDrag=useRef<{key:FadeKey;pointerId:number;startTime:number;initial:number}|null>(null);
 const waveState=useMemo(()=>gainDraft??(fadeDraft?{...state,[fadeDraft.key]:fadeDraft.value}:state),[state,fadeDraft,gainDraft]);
 const zoomAnchor=useRef<{fraction:number;x:number;zoom:number}|null>(null);
 const segments=useMemo(()=>buildTimeline(state.clips),[state.clips]);
 const waveSegments=useMemo(()=>waveState.clips===state.clips?segments:buildTimeline(waveState.clips),[waveState.clips,state.clips,segments]);
 const duration=buffer?.duration||0,total=segments.at(-1)?.end??0,gain=masterScale(waveState);
 const selected=waveSegments.filter(s=>overlaps(s,...selection));
 const exact=selected.length===1&&Math.abs(selected[0].start-selection[0])<TIME_EPSILON&&Math.abs(selected[0].end-selection[1])<TIME_EPSILON;
 const local=selected.length>0&&!(exact&&waveSegments.length===1);
 const scale=local?selected[0].scale:gain;
 const level=local?selected[0].clip.gain_db??0:waveState.gain;
 const mixed=local&&selected.some(s=>s.scale!==scale);
 const levelText=mixed?t('多个值'):scale===0?'0%':percent(scale)+' ('+(level>0?'+':'')+level+' dB)';
 const scope=!local?t('整曲'):exact?t('片段 {0}',waveSegments.indexOf(selected[0])+1):t('选区');
 const endpoint=`/v1/music/jobs/${song.job.id}/songs/${song.index}/audio-edit`;
 const originalMatches=!!buffer&&!state.muted&&state.gain===0&&!state.fadeIn&&!state.fadeOut&&segments.length>0&&
  segments.every((s,i)=>s.scale===1&&s.clip.start===(i===0?0:segments[i-1].clip.end))&&Math.abs(total-duration)<1/buffer.sampleRate;
 const mediaSrc=originalMatches?original:rendered?.state===state?rendered.url:'';
 function moveCursor(time:number){seek.current=time;setCursor(time);}
 function locate(time:number){
  moveCursor(time);
  const player=audio.current;
  if(player&&player.readyState>=1)player.currentTime=time;
 }
 function scrollToEdge(edge:'start'|'end'){
  const view=scroll.current;
  if(view)view.scrollLeft=edge==='start'?0:view.scrollWidth-view.clientWidth;
 }
 function stop(){playRequested.current=false;audio.current?.pause();}
 function change(next:State){
  if(next.clips.length>MAX_CLIPS){setError(t('最多保留 {0} 个片段。',MAX_CLIPS));return false;}
  stop();setError('');
  const previous={state,cursor:seek.current,selection};
  setHistory(h=>[...h.slice(-39),previous]);
  setRendered(null);setState(next);
  return true;
 }
 function undo(){
  const entry=history.at(-1);if(!entry)return;
  stop();setError('');setRendered(null);setState(entry.state);setSelection(entry.selection);locate(entry.cursor);
  setHistory(h=>h.slice(0,-1));
 }
 function setGain(position:number){
  const muted=position===0;
  const db=(position-UNITY)*GAIN_STEP;
  const next=local
   ?{...state,clips:editInterval(segments,...selection,muted?{muted:true}:{muted:undefined,gain_db:db||undefined})}
   :{...state,muted:muted||undefined,gain:muted?state.gain:db};
  if(gainDraft)setGainDraft(next);else change(next);
 }
 function commitGain(){
  if(gainDraft&&gainDraft!==state)change(gainDraft);
  setGainDraft(null);
 }
 useEffect(()=>{let alive=true;const controller=new AbortController();let context:AudioContext|undefined;void(async()=>{try{const info=await apiRef.current(endpoint);if(info.duration>1800)throw Error(t('编辑器当前支持最长 30 分钟音频'));const ticket=await apiRef.current('/v1/playback',{method:'POST',body:JSON.stringify({source:song.job.result!.files[song.index].url})});const response=await fetch(base+ticket.url,{signal:controller.signal});if(!response.ok)throw Error(t('无法读取音频'));context=new AudioContext();const decoded=await context.decodeAudioData(await response.arrayBuffer());if(!alive)return;setBuffer(decoded);setPeaks(waveformPeaks(decoded));setRevision(info.revision);setState({clips:[{start:0,end:Math.min(info.duration,decoded.duration)}],fadeIn:0,fadeOut:0,gain:0});setOriginal(base+ticket.url);}catch(e){if(alive)setError(String(e));}finally{await context?.close();if(alive)setBusy('');}})();return()=>{alive=false;controller.abort();};},[endpoint,base]);
 useEffect(()=>{
  if(!buffer||!total||originalMatches)return;
  const controller=new AbortController();let url='';
  const timer=setTimeout(async()=>{
   try{
    const blob=await renderEditedWav(buffer,state,controller.signal);
    if(controller.signal.aborted)return;
    url=URL.createObjectURL(blob);setRendered({state,url});
   }catch(e){if(!controller.signal.aborted){playRequested.current=false;setError(String(e));}}
  },0);
  return()=>{clearTimeout(timer);controller.abort();if(url)URL.revokeObjectURL(url);};
 },[buffer,state,total,originalMatches]);
 const peak=useMemo(()=>{
  if(!peaks||!duration)return 0;
  let max=0;
  for(const s of waveSegments){
   if(!s.scale)continue;
   const first=Math.floor(s.clip.start/duration*peaks.length),end=Math.ceil(s.clip.end/duration*peaks.length);
   for(let i=first;i<end;i++){
    const time=s.start+Math.max(0,(i+.5)*duration/peaks.length-s.clip.start);
    max=Math.max(max,peaks[i]*gain*s.scale*fadeAt(time,total,waveState));
   }
  }
  return max;
 },[peaks,duration,waveSegments,gain,total,waveState]);
 useLayoutEffect(()=>{
  const view=scroll.current,el=canvas.current;if(!view||!el||!peaks)return;
  const draw=()=>{
   // Keep the bitmap at viewport size; the scrollable track carries the full zoom.
   el.width=Math.max(1,view.clientWidth);el.style.width=el.width+'px';el.height=120;
   const ctx=el.getContext('2d')!,bottom=WAVE_BOTTOM,top=WAVE_TOP,headroom=ENVELOPE_TOP-top,height=bottom-ENVELOPE_TOP,plotWidth=wavePlotWidth(view.clientWidth,zoom);
   if(zoomAnchor.current?.zoom===zoom){view.scrollLeft=zoomAnchor.current.fraction*plotWidth+WAVE_PADDING-zoomAnchor.current.x;zoomAnchor.current=null;}
   const left=view.scrollLeft,first=Math.max(0,Math.floor((left-WAVE_PADDING)/WAVE_BAR_STRIDE)*WAVE_BAR_STRIDE),last=Math.min(plotWidth,left+el.width-WAVE_PADDING);
   const timeX=(time:number)=>WAVE_PADDING+time/total*plotWidth-left;
   ctx.fillStyle='#111b24';ctx.fillRect(0,0,el.width,el.height);
   if(!total)return;
   ctx.fillStyle=WAVE_COLORS.plot;ctx.fillRect(timeX(0),top,plotWidth,bottom-top);
   const selectedWidth=timeX(selection[1])-timeX(selection[0]);
   ctx.fillStyle='#89c9ff38';ctx.fillRect(timeX(selection[0]),top,selectedWidth,bottom-top);
   const displayHeight=(value:number)=>height*(detail?Math.sqrt(Math.min(1,value)):Math.min(1,value));
   const warningY=bottom-Math.round(displayHeight(WAVE_WARNING_PEAK));
   const fadeAreas:{x1:number;x2:number;y1:number;y2:number;color:string;label:string;kind:string}[]=[];
   for(const kind of ['in','out'] as const){
    const fadeDuration=kind==='in'?waveState.fadeIn:waveState.fadeOut;
    if(!fadeDuration)continue;
    const a=kind==='in'?0:Math.max(0,total-fadeDuration),b=kind==='in'?Math.min(total,fadeDuration):total;
    const x1=timeX(a),x2=timeX(b);
    if(x2<0||x1>el.width)continue;
    const level=(p:number)=>Math.min(1,kind==='in'?p/fadeDuration:(total-p)/fadeDuration);
    fadeAreas.push({x1,x2,y1:bottom-height*level(a),y2:bottom-height*level(b),color:kind==='in'?WAVE_COLORS.fadeIn:WAVE_COLORS.fadeOut,label:t(kind==='in'?'淡入（秒）':'淡出（秒）')+' '+fadeDuration.toFixed(2),kind});
   }
   for(const area of fadeAreas){
    ctx.fillStyle=area.color+'18';ctx.beginPath();ctx.moveTo(area.x1,top);ctx.lineTo(area.x2,top);ctx.lineTo(area.x2,area.y2);ctx.lineTo(area.x1,area.y1);ctx.closePath();ctx.fill();
   }
   ctx.strokeStyle='#ffffff0d';for(const ratio of [.25,.5,.75]){ctx.beginPath();ctx.moveTo(timeX(0),bottom-height*ratio);ctx.lineTo(timeX(total),bottom-height*ratio);ctx.stroke();}
   let segmentIndex=0;
   for(let x=first;x<last;x+=WAVE_BAR_STRIDE){
    const start=x/plotWidth*total,end=Math.min(1,(x+WAVE_BAR_STRIDE)/plotWidth)*total;
    while(segmentIndex<waveSegments.length&&waveSegments[segmentIndex].end<=start)segmentIndex++;
    let v=0;
    for(let j=segmentIndex;j<waveSegments.length&&waveSegments[j].start<end;j++){
     const s=waveSegments[j],a=Math.max(start,s.start),b=Math.min(end,s.end);
     if(!s.scale)continue;
     const firstBin=Math.floor((s.clip.start+(a-s.start))/duration*peaks.length);
     const endBin=Math.min(peaks.length,Math.ceil((s.clip.start+(b-s.start))/duration*peaks.length));
     let localPeak=0;
     for(let i=firstBin;i<endBin;i++)localPeak=Math.max(localPeak,peaks[i]);
     v=Math.max(v,localPeak*gain*s.scale*fadeAt(a,total,waveState));
    }
    const h=Math.max(1,displayHeight(v)),barX=x+WAVE_PADDING-left,barWidth=Math.min(WAVE_BAR_WIDTH,plotWidth-x);
    if(v>0){
     ctx.fillStyle=WAVE_COLORS.bar;ctx.fillRect(barX,bottom-h,barWidth,h);
     if(v>=WAVE_WARNING_PEAK){
      const barTop=Math.min(bottom-Math.round(h),warningY-2);
      ctx.fillStyle=WAVE_COLORS.warning;
      ctx.fillRect(barX,barTop,barWidth,warningY-barTop);
      if(v>=1){
       ctx.fillStyle=WAVE_COLORS.clipping;
       const overflow=Math.min(headroom-4,Math.round(20*Math.log10(v)*2));
       ctx.fillRect(barX,barTop-overflow,barWidth,overflow+2);
      }
     }
    }
   }
   ctx.fillStyle='#94b4c4';ctx.font='11px sans-serif';
   for(let x=Math.floor(first/100)*100;x<last;x+=100)ctx.fillText((x/plotWidth*total).toFixed(2)+'s',x+WAVE_PADDING-left+3,16);
   ctx.fillStyle='#bdd8ea30';
   ctx.fillRect(timeX(waveState.fadeIn),ENVELOPE_TOP,timeX(total-waveState.fadeOut)-timeX(waveState.fadeIn),1);
   for(const s of waveSegments){
    const x=timeX(s.start),right=timeX(s.end);
    if(right<0||x>el.width)continue;
    if(s.start>0){ctx.fillStyle='#b4d2e3bb';ctx.fillRect(x,top,1,bottom-top);}
    if(s.scale===1)continue;
    const label=percent(s.scale);
    const width=ctx.measureText(label).width+10,left=Math.max(0,x)+4;
    if(left+width>Math.min(right,el.width))continue;
    const labelTop=fadeAreas.some(area=>area.kind==='in'&&left<area.x2)?top+20:top+4;
    ctx.fillStyle='#111b24';ctx.fillRect(left,labelTop,width,16);
    ctx.fillStyle=s.clip.muted?'#ffce81':'#ace6ff';ctx.fillText(label,left+5,labelTop+12);
   }
   ctx.fillStyle='#8adaff';ctx.fillRect(timeX(selection[0]),top,selectedWidth,2);
   const labelled=new Set<string>();
   for(const area of fadeAreas){
    ctx.strokeStyle=area.color;ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(area.x1,area.y1);ctx.lineTo(area.x2,area.y2);ctx.stroke();
    const boundary=area.kind==='in'?area.x2:area.x1;
    ctx.setLineDash([3,3]);ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(boundary,top);ctx.lineTo(boundary,bottom);ctx.stroke();ctx.setLineDash([]);
    if(!labelled.has(area.kind)){
     const width=ctx.measureText(area.label).width,x=Math.max(4,Math.min(el.width-width-8,area.kind==='in'?area.x1+5:area.x2-width-5)),y=top+(area.kind==='in'?14:30);
     ctx.fillStyle='#111b24e6';ctx.fillRect(x-3,y-11,width+6,15);ctx.fillStyle=area.color;ctx.fillText(area.label,x,y);labelled.add(area.kind);
    }
   }
   ctx.fillStyle='#fff';ctx.fillRect(Math.min(plotWidth+WAVE_PADDING-1,timeX(cursor)+left)-left,top,1,bottom-top);
  };
  draw();const ro=new ResizeObserver(draw);ro.observe(view);view.addEventListener('scroll',draw,{passive:true});return()=>{ro.disconnect();view.removeEventListener('scroll',draw);};
 },[peaks,waveSegments,waveState,zoom,detail,selection,cursor,duration,total,gain]);
 function pointerTime(clientX:number){
  const view=scroll.current!,rect=view.getBoundingClientRect();
  return (clientX-rect.left+view.scrollLeft-WAVE_PADDING)/wavePlotWidth(view.clientWidth,zoom)*total;
 }
 function position(e:React.PointerEvent<HTMLCanvasElement>){
  return Math.max(0,Math.min(total,pointerTime(e.clientX)));
 }
 function maxFade(key:FadeKey){
  return Math.max(0,Math.min(60,Math.floor((total-state[key==='fadeIn'?'fadeOut':'fadeIn'])*1000)/1000));
 }
 function clampFade(key:FadeKey,value:number){
  return Math.max(0,Math.min(maxFade(key),Math.round(value*1000)/1000));
 }
 function startFade(e:React.PointerEvent<HTMLElement>,key:FadeKey){
  if(busy||!total||e.button!==0||!e.isPrimary||fadeDrag.current)return;
  e.preventDefault();stop();e.currentTarget.focus({preventScroll:true});
  e.currentTarget.setPointerCapture(e.pointerId);
  fadeDrag.current={key,pointerId:e.pointerId,startTime:pointerTime(e.clientX),initial:state[key]};
  setFadeDraft({key,value:state[key]});
 }
 function updateFade(e:React.PointerEvent,commit:boolean){
  const gesture=fadeDrag.current;
  if(!gesture||e.pointerId!==gesture.pointerId)return;
  const {key,initial,startTime}=gesture;
  const time=pointerTime(e.clientX);
  const delta=(time-startTime)*(key==='fadeIn'?1:-1);
  const atEdge=key==='fadeIn'?time<=0:time>=total;
  const value=delta===0?initial:atEdge?0:clampFade(key,initial+delta);
  if(commit){
   fadeDrag.current=null;setFadeDraft(null);
   if(value!==initial)change({...state,[key]:value});
  }else setFadeDraft(previous=>previous?.value===value?previous:{key,value});
 }
 function cancelFade(){
  fadeDrag.current=null;setFadeDraft(null);
 }
 function fadeLineAt(e:React.PointerEvent<HTMLCanvasElement>):FadeKey|undefined{
  const time=pointerTime(e.clientX),y=e.clientY-e.currentTarget.getBoundingClientRect().top;
  if(time<0||time>total)return;
  return fades.find(key=>{
   const length=state[key],offset=key==='fadeIn'?time:total-time;
   return length>0&&offset<=length&&Math.abs(y-(WAVE_BOTTOM-(WAVE_BOTTOM-ENVELOPE_TOP)*offset/length))<=5;
  });
 }
 function onWaveDown(e:React.PointerEvent<HTMLCanvasElement>){
  if(busy||!total||e.button!==0||!e.isPrimary)return;
  const fade=fadeLineAt(e);
  if(fade){startFade(e,fade);return;}
  e.currentTarget.focus();const time=position(e);
  drag.current=time;locate(time);setSelection([time,time]);e.currentTarget.setPointerCapture(e.pointerId);
 }
 function onWaveMove(e:React.PointerEvent<HTMLCanvasElement>){
  if(!e.isPrimary||fadeDrag.current)return;
  if(drag.current!==null){
   const time=position(e);setSelection([Math.min(time,drag.current),Math.max(time,drag.current)]);
  }else e.currentTarget.style.cursor=fadeLineAt(e)?'ew-resize':'crosshair';
 }
 function onWaveUp(e:React.PointerEvent<HTMLCanvasElement>){
  if(!e.isPrimary||drag.current===null)return;
  const time=position(e),width=wavePlotWidth(scroll.current!.clientWidth,zoom);
  if(Math.abs(time-drag.current)*width/total<4){
   const y=e.clientY-e.currentTarget.getBoundingClientRect().top;
   const clip=segments.length>1&&y>=WAVE_TOP&&y<=WAVE_BOTTOM
    ?segments.find(c=>time>=c.start&&time<c.end)??segments.at(-1):undefined;
   setSelection(clip?[clip.start,clip.end]:[time,time]);
  }else setSelection([Math.min(time,drag.current),Math.max(time,drag.current)]);
  drag.current=null;
 }
 function onFadeKey(e:React.KeyboardEvent,key:FadeKey){
  if(busy||fadeDrag.current)return;
  const step=(e.shiftKey ? .1 : .01)*(key==='fadeIn'?1:-1);
  let value:number;
  if(e.key==='Home')value=0;
  else if(e.key==='End')value=maxFade(key);
  else if(e.key==='ArrowLeft')value=state[key]-step;
  else if(e.key==='ArrowRight')value=state[key]+step;
  else return;
  e.preventDefault();e.stopPropagation();value=clampFade(key,value);
  if(value!==state[key])change({...state,[key]:value});
 }
 function removeRange(a:number,b:number){
  if(b-a<.001)return;
  const clips=editInterval(segments,a,b,null);
  const kept=clips.reduce((sum,clip)=>sum+(clip.end-clip.start),0);
  const fadeSum=state.fadeIn+state.fadeOut;
  const next={...state,clips};
  // With just one clip left, its level must still be editable without selecting it.
  if(clips.length===1&&(clips[0].muted||clips[0].gain_db)){
   const {start,end,muted,gain_db=0}=clips[0];
   const combined=state.gain+gain_db;
   next.muted=state.muted||muted;
   next.gain=Math.max(-GAIN_LIMIT,Math.min(GAIN_LIMIT,combined));
   clips[0]={start,end,gain_db:combined-next.gain||undefined};
  }
  if(fadeSum>kept){
   const scale=kept/fadeSum;
   next.fadeIn=Math.floor(state.fadeIn*scale*1000)/1000;
   next.fadeOut=Math.floor(state.fadeOut*scale*1000)/1000;
  }
  if(!change(next))return;
  moveCursor(a);setSelection([a,a]);
  const view=scroll.current,remaining=total-(b-a);
  if(view&&remaining>0){
   const width=wavePlotWidth(view.clientWidth,zoom);
   const x=Math.max(WAVE_PADDING,Math.min(view.clientWidth-WAVE_PADDING,WAVE_PADDING+a/total*width-view.scrollLeft));
   zoomAnchor.current={fraction:a/remaining,x,zoom};
  }
 }
 function removeSelection(){removeRange(...selection);}
 const splitIndex=segments.findIndex(s=>cursor>s.start+TIME_EPSILON&&cursor<s.end-TIME_EPSILON);
 function split(){
  if(splitIndex<0)return;
  const point=sourceTime(segments,cursor);
  const clips=state.clips.flatMap((c,i)=>i===splitIndex?[{...c,end:point},{...c,start:point}]:[c]);
  if(change({...state,clips}))setSelection([cursor,segments[splitIndex].end]);
 }
 function startPlayer(player:HTMLAudioElement){
  player.currentTime=seek.current>=total?0:seek.current;
  playRequested.current=false;
  void player.play().catch(e=>{if(e.name!=='AbortError')setError(String(e));});
 }
 function togglePlayback(){
  if(!total||busy)return;
  const player=audio.current;
  if(playRequested.current||(player&&!player.paused)){stop();return;}
  playRequested.current=true;
  if(player&&player.readyState>=1)startPlayer(player);
 }
 useEffect(()=>{
  const keydown=(event:KeyboardEvent)=>{
   if(fadeDrag.current){
    if(event.key==='Escape'){event.preventDefault();cancelFade();}
    return;
   }
   if(busy||showLoudness||!buffer||event.defaultPrevented||event.isComposing||event.ctrlKey||event.altKey||event.metaKey||event.shiftKey)return;
   const target=event.target;
   if(target instanceof HTMLElement&&target.closest('textarea,select,[contenteditable],audio'))return;
   if(event.code==='Space'||event.key===' '){
    if(target instanceof HTMLInputElement&&!['number','range'].includes(target.type))return;
    event.preventDefault();event.stopPropagation();if(!event.repeat)togglePlayback();return;
   }
   if(target instanceof HTMLInputElement)return;
   const key=event.key.toLowerCase();if(event.repeat||!['q','w','delete'].includes(key))return;
   event.preventDefault();event.stopPropagation();
   if(key==='q')removeRange(0,cursor);else if(key==='w')removeRange(cursor,total);else removeSelection();
  };
  window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown);
 });
 async function save(){stop();if(audio.current){audio.current.removeAttribute('src');audio.current.load();}window.dispatchEvent(new Event('song-audio-edit-start'));setBusy('保存中');setError('');try{const result=await api(endpoint,{method:'POST',body:JSON.stringify({...editPayload(state,revision),overwrite})});window.dispatchEvent(new Event('song-audio-edited'));onSaved(result.job);onClose();}catch(e){if(audio.current&&mediaSrc)audio.current.src=mediaSrc;setError(String(e));}finally{setBusy('');}}
 return <Dialog wide title={t('编辑音频')+' · '+song.title} onClose={()=>{if(busy!=='保存中')onClose();}} footer={<>
  <label className="audio-overwrite">
   <input type="checkbox" checked={overwrite} disabled={!!busy} onChange={e=>setOverwrite(e.target.checked)}/>{t('直接覆盖源文件')}
   <InfoTip text={[
    t('点击波形定位，拖动选择区间，按 Delete 删除选区。空格键播放或暂停。向内拖动波形两端的控制点调整淡入或淡出。保存后修改版用于默认播放，裁剪时会自动调整行和字词时间。'),
    t('点击分割后的片段或拖选区间，单独调节音量。拖到 0% 即静音，100% 为原音量。点击上方时间刻度清除选区，调整整曲音量。'),
    t('默认保留带 original 后缀的原音频备份；勾选后不保留原音频。'),
   ].join('\n\n')}/>
  </label>
  <button className="button light" disabled={busy==='保存中'} onClick={onClose}>{t('取消')}</button>
  <button className="button primary" disabled={!!busy||!buffer||total<.05||state.fadeIn+state.fadeOut>total} onClick={()=>void save()}><Save size={15}/>{busy==='保存中'?t('保存中'):t('保存')}</button>
 </>}>
 <div className="audio-editor">{busy&&<p role="status">{t(busy)}…</p>}{error&&<p role="alert" className="song-error">{error}</p>}{buffer&&<><div className="audio-editor-tools"><label>{t('波形缩放')}<input type="range" min="1" max={MAX_WAVE_ZOOM} step=".01" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/>{zoom}×<InfoTip text={t('Ctrl 或 Ctrl＋Alt 配合滚轮，以指针为中心缩放波形。Alt＋滚轮横向移动。')}/></label><label className="audio-wave-detail"><input type="checkbox" checked={detail} onChange={e=>setDetail(e.target.checked)}/>{t('增强弱音细节')}<InfoTip text={t('仅增强波形显示，让轻微杂音更容易看见，不改变音频音量或削波警告阈值。')}/></label><span>{t('原长')} {duration.toFixed(3)} s · {t('保留')} {total.toFixed(3)} s</span>
  <div className="audio-wave-navigation">
   <button type="button" className="icon-button" title={t('滚动到开始位置')} aria-label={t('滚动到开始位置')} disabled={!!busy||!total||zoom===1} onClick={()=>scrollToEdge('start')}><ArrowLeftToLine size={18} aria-hidden="true"/></button>
   <button type="button" className="icon-button" title={t('滚动到结束位置')} aria-label={t('滚动到结束位置')} disabled={!!busy||!total||zoom===1} onClick={()=>scrollToEdge('end')}><ArrowRightToLine size={18} aria-hidden="true"/></button>
  </div>
 </div>
 <div ref={scroll} className="audio-wave-scroll">
  <div className="audio-wave-track" style={{width:(zoom*100)+'%'}}
   onPointerMove={e=>updateFade(e,false)} onPointerUp={e=>updateFade(e,true)}
   onLostPointerCapture={e=>{if(fadeDrag.current?.pointerId===e.pointerId)cancelFade();}}
   onPointerCancel={e=>{if(fadeDrag.current?.pointerId===e.pointerId)cancelFade();}}>
   <canvas ref={canvas} aria-label={t('音频波形，拖动选择片段')} tabIndex={0}
    onPointerDown={onWaveDown} onPointerMove={onWaveMove} onPointerUp={onWaveUp}
    onPointerCancel={()=>{drag.current=null;}}/>
   {total>0&&<div className="audio-fade-points" style={{left:WAVE_PADDING,right:WAVE_PADDING,top:ENVELOPE_TOP}}>
    {fades.map(key=>{
     const isIn=key==='fadeIn',value=waveState[key],time=isIn?value:total-value;
     const label=t(isIn?'淡入（秒）':'淡出（秒）');
     return <span key={key} role="slider" tabIndex={0} aria-label={label}
      aria-valuemin={0} aria-valuemax={maxFade(key)} aria-valuenow={value} aria-valuetext={value.toFixed(3)+' s'}
      className={'audio-fade-point '+(isIn?'fade-in':'fade-out')} title={label+' '+value.toFixed(3)+' s'}
      style={{left:time/total*100+'%'}} onPointerDown={e=>startFade(e,key)} onKeyDown={e=>onFadeKey(e,key)}/>;
    })}
   </div>}
  </div>
 </div>
 <div className="audio-editor-tools">
  <button className="button light" disabled={!!busy||splitIndex<0} onClick={split}><Scissors size={15}/>{t('在定位处分割')}</button>
  <button className="button light" disabled={!!busy||cursor<=0} onClick={()=>removeRange(0,cursor)}>{t('删除定位点之前')}<kbd>Q</kbd></button>
  <button className="button light" disabled={!!busy||cursor>=total} onClick={()=>removeRange(cursor,total)}>{t('删除定位点之后')}<kbd>W</kbd></button>
  <button className="button light" disabled={!!busy||!history.length} onClick={undo}><Undo2 size={15}/>{t('撤销')}</button>
  <div className="audio-level-tools">
  <label>{t('音量增益')}
   <input type="range" min="0" max={UNITY+GAIN_LIMIT/GAIN_STEP} step="1" value={mixed?UNITY:scale===0?0:UNITY+level/GAIN_STEP} disabled={!!busy||!total}
    aria-label={t('音量增益')+' · '+scope} aria-valuetext={levelText}
    onPointerDown={e=>{if(e.button===0&&e.isPrimary){stop();e.currentTarget.setPointerCapture(e.pointerId);setGainDraft(state);}}}
    onChange={e=>setGain(Number(e.target.value))} onPointerUp={commitGain}
    onPointerCancel={()=>setGainDraft(null)} onLostPointerCapture={()=>setGainDraft(null)}/>
   <span>{levelText}</span>
  </label>
  <span className={peak>=1?'audio-clip-warning':peak>=WAVE_WARNING_PEAK?'audio-peak-warning':''}>{t('预计峰值')} {peak? (20*Math.log10(peak)).toFixed(1):'−∞'} dBFS<InfoTip text={t('采样峰值约 −6 dBFS 起显示橙色，达到 0 dBFS 显示红色。比较专辑音量时请测量整首歌的综合响度。')}/></span>
  </div>
  <button className="button light" disabled={!!busy||total<.05||state.fadeIn+state.fadeOut>total} onClick={()=>{stop();setShowLoudness(true);}}>{t('测量响度')}</button>
 </div>
 <audio key={mediaSrc} ref={audio} controls preload="metadata" src={mediaSrc||undefined}
  onLoadedMetadata={e=>{
   const player=e.currentTarget;
   if(playRequested.current)startPlayer(player);
   else player.currentTime=seek.current;
  }}
  onTimeUpdate={e=>{
   const player=e.currentTarget;if(!player.readyState||player!==audio.current)return;
   moveCursor(Math.min(total,player.currentTime));
  }}/>
 {showLoudness&&<AudioEditLoudness api={apiRef.current} endpoint={endpoint} revision={revision} edit={state} onClose={()=>setShowLoudness(false)}/>}
 </>}</div></Dialog>;
}
