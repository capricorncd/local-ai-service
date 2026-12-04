import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {flushSync} from 'react-dom';
import {Dialog} from '@local-ai/ui';
import {Scissors,Undo2,Play,Save} from 'lucide-react';
import {InfoTip} from './InfoTip';
import {AudioEditLoudness} from './AudioEditLoudness';
import {t} from './i18n';
import type {SongJob} from './MusicSongs';
import './AudioEditor.css';
import {buildTimeline,editedTime,fadeAt,removeInterval,renderEditedWav,sourceTime,type EditState as State} from './audioEditTimeline';

type HistoryEntry={state:State;cursor:number;selection:[number,number]};
type FadeKey='fadeIn'|'fadeOut';
const fades=['fadeIn','fadeOut'] as const;
const WAVE_BOTTOM=110, ENVELOPE_TOP=42;
const WAVE_PADDING=20;
const MAX_WAVE_ZOOM=100;
const WAVE_BAR_WIDTH=2,WAVE_BAR_GAP=1,WAVE_BAR_STRIDE=WAVE_BAR_WIDTH+WAVE_BAR_GAP;
const WAVE_WARNING_PEAK=10**(-6/20);
const WAVE_COLORS={plot:'#102f52',bar:'#098cc5',warning:'#eaa044',clipping:'#ef5c5d',fadeIn:'#7ed1ec',fadeOut:'#b4baff'};
const wavePlotWidth=(width:number,zoom:number)=>Math.max(2*WAVE_PADDING+1,width)*zoom-2*WAVE_PADDING;
export function AudioEditor({song,api,base,onClose,onSaved}:{song:{job:SongJob;index:number;title:string};api:(path:string,options?:RequestInit)=>Promise<any>;base:string;onClose:()=>void;onSaved:(job:SongJob)=>void}){
 const [buffer,setBuffer]=useState<AudioBuffer|null>(null),[peaks,setPeaks]=useState<Float32Array|null>(null),[revision,setRevision]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState('加载音频'),[zoom,setZoom]=useState(1),[detail,setDetail]=useState(true),[cursor,setCursor]=useState(0),[selection,setSelection]=useState<[number,number]>([0,0]),[overwrite,setOverwrite]=useState(false),[rendered,setRendered]=useState<{state:State;url:string}|null>(null),[compare,setCompare]=useState(false),[original,setOriginal]=useState('');
 const [state,setState]=useState<State>({clips:[],fadeIn:0,fadeOut:0,gain:0});const [history,setHistory]=useState<HistoryEntry[]>([]);const canvas=useRef<HTMLCanvasElement>(null),scroll=useRef<HTMLDivElement>(null),audio=useRef<HTMLAudioElement>(null),drag=useRef<number|null>(null),playRequested=useRef(false),seek=useRef(0),apiRef=useRef(api);apiRef.current=api;
 const [showLoudness,setShowLoudness]=useState(false);
 const [fadeDraft,setFadeDraft]=useState<{key:FadeKey;value:number}|null>(null);
 const fadeDrag=useRef<{key:FadeKey;pointerId:number;startTime:number;initial:number}|null>(null);
 const waveState=useMemo(()=>fadeDraft?{...state,[fadeDraft.key]:fadeDraft.value}:state,[state,fadeDraft]);
 const zoomAnchor=useRef<{fraction:number;x:number;zoom:number}|null>(null);const zoomValue=useRef(zoom);zoomValue.current=zoom;
 const segments=useMemo(()=>buildTimeline(state.clips),[state.clips]);
 const duration=buffer?.duration||0,total=segments.at(-1)?.end??0,gain=10**(state.gain/20);
 const endpoint=`/v1/music/jobs/${song.job.id}/songs/${song.index}/audio-edit`;
 const originalMatches=!!buffer&&state.gain===0&&!state.fadeIn&&!state.fadeOut&&segments.length>0&&
  segments.every((s,i)=>s.sourceStart===(i===0?0:segments[i-1].sourceEnd))&&Math.abs(total-duration)<1/buffer.sampleRate;
 const editedSrc=originalMatches?original:rendered?.state===state?rendered.url:'';
 const mediaSrc=compare?original:editedSrc;
 function moveCursor(time:number){seek.current=time;setCursor(time);}
 function locate(time:number){
  moveCursor(time);
  const player=audio.current;
  if(player&&player.readyState>=1)player.currentTime=compare?sourceTime(segments,time):time;
 }
 function stop(){playRequested.current=false;audio.current?.pause();}
 function change(next:State){
  stop();
  const previous={state,cursor:seek.current,selection};
  setHistory(h=>[...h.slice(-39),previous]);
  setRendered(null);setCompare(false);setState(next);
 }
 function undo(){
  const entry=history.at(-1);if(!entry)return;
  stop();setRendered(null);setCompare(false);setState(entry.state);setSelection(entry.selection);locate(entry.cursor);
  setHistory(h=>h.slice(0,-1));
 }
 useEffect(()=>{let alive=true;const controller=new AbortController();let context:AudioContext|undefined;void(async()=>{try{const info=await apiRef.current(endpoint);if(info.duration>1800)throw Error(t('编辑器当前支持最长 30 分钟音频'));const ticket=await apiRef.current('/v1/playback',{method:'POST',body:JSON.stringify({source:song.job.result!.files[song.index].url})});const response=await fetch(base+ticket.url,{signal:controller.signal});if(!response.ok)throw Error(t('无法读取音频'));context=new AudioContext();const decoded=await context.decodeAudioData(await response.arrayBuffer());if(!alive)return;const bins=Math.min(65536,decoded.length),maxima=new Float32Array(bins);for(let c=0;c<decoded.numberOfChannels;c++){const samples=decoded.getChannelData(c);for(let i=0;i<samples.length;i++){const n=Math.floor(i*bins/samples.length);maxima[n]=Math.max(maxima[n],Math.abs(samples[i]));}}setBuffer(decoded);setPeaks(maxima);setRevision(info.revision);setState({clips:[{start:0,end:Math.min(info.duration,decoded.duration)}],fadeIn:0,fadeOut:0,gain:0});setOriginal(base+ticket.url);}catch(e){if(alive)setError(String(e));}finally{await context?.close();if(alive)setBusy('');}})();return()=>{alive=false;controller.abort();};},[endpoint,base]);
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
  for(const s of segments){
   const first=Math.floor(s.sourceStart/duration*peaks.length),end=Math.ceil(s.sourceEnd/duration*peaks.length);
   for(let i=first;i<end;i++){
    const time=s.start+Math.max(0,(i+.5)*duration/peaks.length-s.sourceStart);
    max=Math.max(max,peaks[i]*gain*fadeAt(time,total,waveState));
   }
  }
  return max;
 },[peaks,duration,segments,gain,total,waveState]);
 useLayoutEffect(()=>{
  const view=scroll.current,el=canvas.current;if(!view||!el||!peaks)return;
  const draw=()=>{
   // Keep the bitmap at viewport size; the scrollable track carries the full zoom.
   el.width=Math.max(1,view.clientWidth);el.style.width=el.width+'px';el.height=120;
   const ctx=el.getContext('2d')!,bottom=WAVE_BOTTOM,top=22,headroom=ENVELOPE_TOP-top,height=bottom-ENVELOPE_TOP,plotWidth=wavePlotWidth(view.clientWidth,zoom);
   if(zoomAnchor.current?.zoom===zoom){view.scrollLeft=zoomAnchor.current.fraction*plotWidth+WAVE_PADDING-zoomAnchor.current.x;zoomAnchor.current=null;}
   const left=view.scrollLeft,first=Math.max(0,Math.floor((left-WAVE_PADDING)/WAVE_BAR_STRIDE)*WAVE_BAR_STRIDE),last=Math.min(plotWidth,left+el.width-WAVE_PADDING);
   const timeX=(time:number)=>WAVE_PADDING+time/total*plotWidth-left;
   ctx.fillStyle='#111b24';ctx.fillRect(0,0,el.width,el.height);
   if(!total)return;
   ctx.fillStyle=WAVE_COLORS.plot;ctx.fillRect(timeX(0),top,plotWidth,bottom-top);
   ctx.fillStyle='#89c9ff26';ctx.fillRect(timeX(selection[0]),top,(selection[1]-selection[0])/total*plotWidth,bottom-top);
   const displayHeight=(value:number)=>height*(detail?Math.sqrt(Math.min(1,value)):Math.min(1,value));
   const warningHeight=displayHeight(WAVE_WARNING_PEAK);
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
    while(segmentIndex<segments.length&&segments[segmentIndex].end<=start)segmentIndex++;
    let v=0;
    for(let j=segmentIndex;j<segments.length&&segments[j].start<end;j++){
     const s=segments[j],a=Math.max(start,s.start),b=Math.min(end,s.end);
     const firstBin=Math.floor((s.sourceStart+(a-s.start))/duration*peaks.length);
     const endBin=Math.min(peaks.length,Math.ceil((s.sourceStart+(b-s.start))/duration*peaks.length));
     let localPeak=0;
     for(let i=firstBin;i<endBin;i++)localPeak=Math.max(localPeak,peaks[i]);
     v=Math.max(v,localPeak*gain*fadeAt(a,total,waveState));
    }
    const h=Math.max(1,displayHeight(v)),barX=x+WAVE_PADDING-left,barWidth=Math.min(WAVE_BAR_WIDTH,plotWidth-x);
    if(v>0){
     ctx.fillStyle=WAVE_COLORS.bar;ctx.fillRect(barX,bottom-h,barWidth,h);
     if(v>=WAVE_WARNING_PEAK){
      const barTop=bottom-Math.round(h);
      ctx.fillStyle=WAVE_COLORS.warning;
      ctx.fillRect(barX,barTop,barWidth,Math.max(2,Math.min(6,Math.round(h-warningHeight))));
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
   ctx.fillStyle='#b4d2e369';
   for(let i=1;i<segments.length;i++)ctx.fillRect(timeX(segments[i].start),top,1,bottom-top);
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
 },[peaks,segments,waveState,zoom,detail,selection,cursor,duration,total,gain]);
 useEffect(()=>{
  const view=scroll.current;if(!view||!buffer)return;
  let pending:{zoom:number;left:number}|null=null,frame=0;
  function applyView(){
   frame=0;
   if(!pending||!view)return;
   const next=pending;pending=null;
   const rounded=Math.round(next.zoom*100)/100;
   if(rounded!==zoomValue.current){
    zoomAnchor.current={fraction:next.left/wavePlotWidth(view.clientWidth,rounded),x:WAVE_PADDING,zoom:rounded};
    flushSync(()=>setZoom(rounded));
   }else{view.scrollLeft=next.left;}
  }
  const wheel=(event:WheelEvent)=>{
   if(!event.ctrlKey&&!event.altKey)return;
   event.preventDefault();event.stopPropagation();
   const width=view.clientWidth;
   let level=pending?.zoom??zoomValue.current,left=pending?.left??view.scrollLeft;
   const unit=event.deltaMode===1?16:event.deltaMode===2?(event.altKey?width:view.clientHeight):1;
   const delta=(event.deltaY||event.deltaX)*unit;
   if(event.altKey){left+=delta;}
   else{
    const x=Math.max(0,Math.min(width,event.clientX-view.getBoundingClientRect().left));
    const fraction=(left+x-WAVE_PADDING)/wavePlotWidth(width,Math.round(level*100)/100);
    level=Math.max(1,Math.min(MAX_WAVE_ZOOM,level*Math.exp(-Math.max(-200,Math.min(200,delta))*.003)));
    left=fraction*wavePlotWidth(width,Math.round(level*100)/100)+WAVE_PADDING-x;
   }
   pending={zoom:level,left:Math.max(0,Math.min(width*(Math.round(level*100)/100-1),left))};
   if(!frame)frame=requestAnimationFrame(applyView);
  };
  view.addEventListener('wheel',wheel,{passive:false});
  return()=>{cancelAnimationFrame(frame);view.removeEventListener('wheel',wheel);};
 },[buffer]);
 function pointerTime(clientX:number){
  const view=scroll.current!,rect=view.getBoundingClientRect();
  return (clientX-rect.left+view.scrollLeft-WAVE_PADDING)/wavePlotWidth(view.clientWidth,zoomValue.current)*total;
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
  const time=position(e),width=wavePlotWidth(scroll.current!.clientWidth,zoomValue.current);
  if(Math.abs(time-drag.current)*width/total<4){
   const clip=segments.find(c=>time>=c.start&&time<c.end);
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
  const clips=removeInterval(segments,a,b);
  const kept=clips.reduce((sum,clip)=>sum+(clip.end-clip.start),0);
  const fadeSum=state.fadeIn+state.fadeOut;
  const next={...state,clips};
  if(fadeSum>kept){
   const scale=kept/fadeSum;
   next.fadeIn=Math.floor(state.fadeIn*scale*1000)/1000;
   next.fadeOut=Math.floor(state.fadeOut*scale*1000)/1000;
  }
  change(next);
  moveCursor(a);setSelection([a,a]);
  const view=scroll.current,remaining=total-(b-a);
  if(view&&remaining>0){
   const width=wavePlotWidth(view.clientWidth,zoom);
   const x=Math.max(WAVE_PADDING,Math.min(view.clientWidth-WAVE_PADDING,WAVE_PADDING+a/total*width-view.scrollLeft));
   zoomAnchor.current={fraction:a/remaining,x,zoom};
  }
 }
 function removeSelection(){removeRange(...selection);}
 const splitIndex=segments.findIndex(s=>cursor>s.start&&cursor<s.end);
 function split(){
  if(splitIndex<0)return;
  const point=sourceTime(segments,cursor);
  change({...state,clips:state.clips.flatMap((c,i)=>i===splitIndex?[{start:c.start,end:point},{start:point,end:c.end}]:[c])});
 }
 function startPlayer(player:HTMLAudioElement,originalMode:boolean){
  const time=seek.current>=total?0:seek.current;
  player.currentTime=originalMode?sourceTime(segments,time):time;
  playRequested.current=false;
  void player.play().catch(e=>{if(e.name!=='AbortError')setError(String(e));});
 }
 function play(originalMode:boolean){
  if(!total||busy)return;
  const player=audio.current;
  playRequested.current=true;
  if(compare!==originalMode){player?.pause();setCompare(originalMode);}
  // An untouched file uses the same URL in both modes.
  if(player&&player.readyState>=1&&mediaSrc===(originalMode?original:editedSrc)){
   startPlayer(player,originalMode);
  }
 }
 function togglePlayback(){
  if(playRequested.current||(audio.current&&!audio.current.paused))stop();
  else play(false);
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
 async function save(){stop();if(audio.current){audio.current.removeAttribute('src');audio.current.load();}window.dispatchEvent(new Event('song-audio-edit-start'));setBusy('保存中');setError('');try{const result=await api(endpoint,{method:'POST',body:JSON.stringify({revision,clips:state.clips,fade_in:state.fadeIn,fade_out:state.fadeOut,gain_db:state.gain,overwrite})});window.dispatchEvent(new Event('song-audio-edited'));onSaved(result.job);onClose();}catch(e){if(audio.current&&mediaSrc)audio.current.src=mediaSrc;setError(String(e));}finally{setBusy('');}}
 return <Dialog wide title={t('编辑音频')+' · '+song.title} onClose={()=>{if(busy!=='保存中')onClose();}} info={t('点击波形定位，拖动选择区间，按 Delete 删除选区。空格键播放或暂停。向内拖动波形两端的控制点调整淡入或淡出。保存后修改版用于默认播放，旧歌词时间轴需要重新对齐。')} footer={<><label className="audio-overwrite"><input type="checkbox" checked={overwrite} disabled={!!busy} onChange={e=>setOverwrite(e.target.checked)}/>{t('直接覆盖源文件')}<InfoTip text={t('默认保留带 original 后缀的原音频备份；勾选后不保留原音频。')}/></label><button className="button light" disabled={busy==='保存中'} onClick={onClose}>{t('取消')}</button><button className="button primary" disabled={!!busy||!buffer||total<.05||state.fadeIn+state.fadeOut>total} onClick={()=>void save()}><Save size={15}/>{busy=== '保存中'?t('保存中'):t('保存')}</button></>}>
 <div className="audio-editor">{busy&&<p role="status">{t(busy)}…</p>}{error&&<p role="alert" className="song-error">{error}</p>}{buffer&&<><div className="audio-editor-tools"><label>{t('波形缩放')}<input type="range" min="1" max={MAX_WAVE_ZOOM} step=".01" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/>{zoom}×<InfoTip text={t('Ctrl＋滚轮以指针为中心缩放波形。Alt＋滚轮横向移动，上滚向左，下滚向右。')}/></label><label className="audio-wave-detail"><input type="checkbox" checked={detail} onChange={e=>setDetail(e.target.checked)}/>{t('增强弱音细节')}<InfoTip text={t('仅增强波形显示，让轻微杂音更容易看见，不改变音频音量或削波警告阈值。')}/></label><span>{t('原长')} {duration.toFixed(3)} s · {t('保留')} {total.toFixed(3)} s</span></div>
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
  <label>{t('音量增益')}<input type="range" min="-24" max="24" step=".5" value={state.gain} disabled={!!busy} onChange={e=>change({...state,gain:Number(e.target.value)})}/>{state.gain>0?'+':''}{state.gain} dB</label><span className={peak>=1?'audio-clip-warning':peak>=WAVE_WARNING_PEAK?'audio-peak-warning':''}>{t('预计峰值')} {peak? (20*Math.log10(peak)).toFixed(1):'−∞'} dBFS<InfoTip text={t('采样峰值约 −6 dBFS 起显示橙色，达到 0 dBFS 显示红色。比较专辑音量时请测量整首歌的综合响度。')}/></span></div><div className="actions">
  <button className="button light" disabled={!!busy||!total} onClick={()=>play(true)}><Play size={15}/>{t('从定位处试听原音频')}</button>
  <button className="button light" disabled={!!busy||!total} onClick={()=>play(false)}><Play size={15}/>{t('试听修改结果')}</button>
  <button className="button light" disabled={!!busy||total<.05||state.fadeIn+state.fadeOut>total} onClick={()=>{stop();setShowLoudness(true);}}>{t('测量响度')}</button>
  <span>{compare||originalMatches?t('原音频'):t('修改结果')}</span>
 </div>
 <audio key={mediaSrc} ref={audio} controls preload="metadata" src={mediaSrc||undefined}
  onLoadedMetadata={e=>{
   const player=e.currentTarget;
   if(playRequested.current)startPlayer(player,compare);
   else player.currentTime=compare?sourceTime(segments,seek.current):seek.current;
  }}
  onTimeUpdate={e=>{
   const player=e.currentTarget;if(!player.readyState||player!==audio.current)return;
   moveCursor(compare?editedTime(segments,player.currentTime):Math.min(total,player.currentTime));
  }}/>
 {showLoudness&&<AudioEditLoudness api={apiRef.current} endpoint={endpoint} revision={revision} edit={state} onClose={()=>setShowLoudness(false)}/>}
 </>}</div></Dialog>;
}
