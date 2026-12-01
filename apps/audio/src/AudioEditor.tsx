import {useEffect,useRef,useState} from 'react';
import {Dialog} from '@local-ai/ui';
import {Scissors,Trash2,Undo2,Play,Save} from 'lucide-react';
import {InfoTip} from './InfoTip';
import {t} from './i18n';
import type {SongJob} from './MusicSongs';
import './AudioEditor.css';
type Clip={start:number;end:number};
type State={clips:Clip[];fadeIn:number;fadeOut:number;gain:number};
const WAVE_PADDING=20;
const MAX_WAVE_ZOOM=100;
const WAVE_BAR_WIDTH=2,WAVE_BAR_GAP=1,WAVE_BAR_STRIDE=WAVE_BAR_WIDTH+WAVE_BAR_GAP;
const WAVE_WARNING_PEAK=10**(-1/20);
const WAVE_COLORS={plot:'#102f52',bar:'#098cc5',warning:'#eaa044',clipping:'#ef5c5d',removed:'#43515b',fadeIn:'#7ed1ec',fadeOut:'#b4baff'};
const wavePlotWidth=(width:number,zoom:number)=>Math.max(2*WAVE_PADDING+1,width)*zoom-2*WAVE_PADDING;
const seconds=(v:number)=>Number(v.toFixed(3));
function wav(buffer:AudioBuffer){
 const channels=buffer.numberOfChannels,length=buffer.length;const bytes=new ArrayBuffer(44+length*channels*2);const d=new DataView(bytes);const str=(i:number,s:string)=>{for(let n=0;n<s.length;n++)d.setUint8(i+n,s.charCodeAt(n));};
 str(0,'RIFF');d.setUint32(4,bytes.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,channels,true);d.setUint32(24,buffer.sampleRate,true);d.setUint32(28,buffer.sampleRate*channels*2,true);d.setUint16(32,channels*2,true);d.setUint16(34,16,true);str(36,'data');d.setUint32(40,bytes.byteLength-44,true);const samples=Array.from({length:channels},(_,i)=>buffer.getChannelData(i));for(let i=0;i<length;i++)for(let c=0;c<channels;c++){const x=Math.max(-1,Math.min(1,samples[c][i]));d.setInt16(44+(i*channels+c)*2,x*(x<0?32768:32767),true);}return new Blob([bytes],{type:'audio/wav'});
}
export function AudioEditor({song,api,base,onClose,onSaved}:{song:{job:SongJob;index:number;title:string};api:(path:string,options?:RequestInit)=>Promise<any>;base:string;onClose:()=>void;onSaved:(job:SongJob)=>void}){
 const [buffer,setBuffer]=useState<AudioBuffer|null>(null),[peaks,setPeaks]=useState<Float32Array|null>(null),[revision,setRevision]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState('加载音频'),[zoom,setZoom]=useState(1),[detail,setDetail]=useState(true),[cursor,setCursor]=useState(0),[selection,setSelection]=useState<[number,number]>([0,0]),[overwrite,setOverwrite]=useState(false),[preview,setPreview]=useState(''),[original,setOriginal]=useState('');
 const [state,setState]=useState<State>({clips:[],fadeIn:0,fadeOut:0,gain:0});const [history,setHistory]=useState<State[]>([]);const canvas=useRef<HTMLCanvasElement>(null),scroll=useRef<HTMLDivElement>(null),audio=useRef<HTMLAudioElement>(null),drag=useRef<number|null>(null),url=useRef(''),apiRef=useRef(api);apiRef.current=api;
 const zoomAnchor=useRef<{fraction:number;x:number;zoom:number}|null>(null);const zoomValue=useRef(zoom);zoomValue.current=zoom;
 const duration=buffer?.duration||0,total=state.clips.reduce((n,c)=>n+c.end-c.start,0),gain=10**(state.gain/20);const endpoint=`/v1/music/jobs/${song.job.id}/songs/${song.index}/audio-edit`;
 function change(next:State){audio.current?.pause();setHistory(h=>[...h.slice(-39),state]);setState(next);setPreview('');}
 useEffect(()=>{let alive=true;const controller=new AbortController();let context:AudioContext|undefined;void(async()=>{try{const info=await apiRef.current(endpoint);if(info.duration>1800)throw Error(t('编辑器当前支持最长 30 分钟音频'));const ticket=await apiRef.current('/v1/playback',{method:'POST',body:JSON.stringify({source:song.job.result!.files[song.index].url})});const response=await fetch(base+ticket.url,{signal:controller.signal});if(!response.ok)throw Error(t('无法读取音频'));context=new AudioContext();const decoded=await context.decodeAudioData(await response.arrayBuffer());if(!alive)return;const bins=Math.min(65536,decoded.length),maxima=new Float32Array(bins);for(let c=0;c<decoded.numberOfChannels;c++){const samples=decoded.getChannelData(c);for(let i=0;i<samples.length;i++){const n=Math.floor(i*bins/samples.length);maxima[n]=Math.max(maxima[n],Math.abs(samples[i]));}}setBuffer(decoded);setPeaks(maxima);setRevision(info.revision);setState(s=>({...s,clips:[{start:0,end:Math.min(info.duration,decoded.duration)}]}));setOriginal(base+ticket.url);}catch(e){if(alive)setError(String(e));}finally{await context?.close();if(alive)setBusy('');}})();return()=>{alive=false;controller.abort();if(url.current)URL.revokeObjectURL(url.current);};},[endpoint,base]);
 const peak=peaks?peaks.reduce((max,v,i)=>{const time=(i+.5)*duration/peaks.length;let offset=0;for(const c of state.clips){if(time>=c.start&&time<c.end){const p=offset+time-c.start,fade=Math.min(1,state.fadeIn?p/state.fadeIn:1,state.fadeOut?(total-p)/state.fadeOut:1);return Math.max(max,v*gain*Math.max(0,fade));}offset+=c.end-c.start;}return max;},0):0;
 useEffect(()=>{
  const view=scroll.current,el=canvas.current;if(!view||!el||!peaks)return;
  const draw=()=>{
   // Keep the bitmap at viewport size; the scrollable track carries the full zoom.
   el.width=Math.max(1,view.clientWidth);el.style.width=el.width+'px';el.height=240;
   const ctx=el.getContext('2d')!,bottom=226,top=28,height=bottom-top,plotWidth=wavePlotWidth(view.clientWidth,zoom);
   if(zoomAnchor.current?.zoom===zoom){view.scrollLeft=zoomAnchor.current.fraction*plotWidth+WAVE_PADDING-zoomAnchor.current.x;zoomAnchor.current=null;}
   const left=view.scrollLeft,first=Math.max(0,Math.floor((left-WAVE_PADDING)/WAVE_BAR_STRIDE)*WAVE_BAR_STRIDE),last=Math.min(plotWidth,left+el.width-WAVE_PADDING);
   const timeX=(time:number)=>WAVE_PADDING+time/duration*plotWidth-left;
   ctx.fillStyle='#111b24';ctx.fillRect(0,0,el.width,240);
   ctx.fillStyle=WAVE_COLORS.plot;ctx.fillRect(timeX(0),top,plotWidth,height);
   ctx.fillStyle='#89c9ff26';ctx.fillRect(timeX(selection[0]),top,(selection[1]-selection[0])/duration*plotWidth,height);
   const displayHeight=(value:number)=>height*(detail?Math.sqrt(Math.min(1,value)):Math.min(1,value));
   const fadeAreas:{x1:number;x2:number;y1:number;y2:number;color:string;label:string;kind:string}[]=[];
   let editedOffset=0;
   for(const clip of state.clips){
    const length=clip.end-clip.start;
    for(const kind of ['in','out'] as const){
     const fadeDuration=kind==='in'?state.fadeIn:state.fadeOut;
     if(!fadeDuration)continue;
     const from=kind==='in'?0:Math.max(0,total-fadeDuration),to=kind==='in'?Math.min(total,fadeDuration):total;
     const a=Math.max(editedOffset,from),b=Math.min(editedOffset+length,to);
     if(b<=a)continue;
     const x1=timeX(clip.start+a-editedOffset),x2=timeX(clip.start+b-editedOffset);
     if(x2<0||x1>el.width)continue;
     const level=(position:number)=>Math.max(0,Math.min(1,kind==='in'?position/fadeDuration:(total-position)/fadeDuration));
     fadeAreas.push({x1,x2,y1:bottom-height*level(a),y2:bottom-height*level(b),color:kind==='in'?WAVE_COLORS.fadeIn:WAVE_COLORS.fadeOut,label:t(kind==='in'?'淡入（秒）':'淡出（秒）')+' '+fadeDuration.toFixed(2),kind});
    }
    editedOffset+=length;
   }
   for(const area of fadeAreas){
    ctx.fillStyle=area.color+'18';ctx.beginPath();ctx.moveTo(area.x1,top);ctx.lineTo(area.x2,top);ctx.lineTo(area.x2,area.y2);ctx.lineTo(area.x1,area.y1);ctx.closePath();ctx.fill();
   }
   ctx.strokeStyle='#ffffff0d';for(const ratio of [.25,.5,.75]){ctx.beginPath();ctx.moveTo(timeX(0),bottom-height*ratio);ctx.lineTo(timeX(duration),bottom-height*ratio);ctx.stroke();}
   for(let x=first;x<last;x+=WAVE_BAR_STRIDE){
    const time=x/plotWidth*duration;let offset=0,kept=false,fade=1;
    for(const c of state.clips){if(time>=c.start&&time<c.end){kept=true;const p=offset+time-c.start;fade=Math.max(0,Math.min(1,state.fadeIn?p/state.fadeIn:1,state.fadeOut?(total-p)/state.fadeOut:1));break;}offset+=c.end-c.start;}
    let v=0;for(let i=Math.floor(x*peaks.length/plotWidth);i<Math.max(Math.floor(x*peaks.length/plotWidth)+1,Math.ceil(Math.min(plotWidth,x+WAVE_BAR_STRIDE)*peaks.length/plotWidth));i++)v=Math.max(v,peaks[i]||0);
    v*=gain*fade;
    // Display compression reveals quiet transients without changing audio gain
    // or the actual peak thresholds used by the clipping indicators.
    const h=Math.max(1,displayHeight(v)),barX=x+WAVE_PADDING-left,barWidth=Math.min(WAVE_BAR_WIDTH,plotWidth-x);
    if(v>0){
     ctx.fillStyle=kept?WAVE_COLORS.bar:WAVE_COLORS.removed;ctx.fillRect(barX,bottom-h,barWidth,h);
     if(kept&&v>=WAVE_WARNING_PEAK){ctx.fillStyle=WAVE_COLORS.warning;ctx.fillRect(barX,bottom-h,barWidth,Math.max(1,h-displayHeight(WAVE_WARNING_PEAK)));}
     if(kept&&v>=1){ctx.fillStyle=WAVE_COLORS.clipping;ctx.fillRect(barX,bottom-h,barWidth,Math.min(3,h));}
    }
   }
   ctx.fillStyle='#94b4c4';ctx.fillRect(timeX(0),bottom,plotWidth,1);ctx.font='11px sans-serif';
   for(let x=Math.floor(first/100)*100;x<last;x+=100)ctx.fillText((x/plotWidth*duration).toFixed(2)+'s',x+WAVE_PADDING-left+3,16);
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
 },[peaks,state,zoom,detail,selection,cursor,duration,total,gain]);
 useEffect(()=>{
  const view=scroll.current;if(!view||!buffer)return;
  const wheel=(event:WheelEvent)=>{
   if(!event.ctrlKey)return;
   event.preventDefault();event.stopPropagation();
   const plotWidth=wavePlotWidth(view.clientWidth,zoomValue.current),x=Math.max(0,Math.min(view.clientWidth,event.clientX-view.getBoundingClientRect().left));
   const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?view.clientHeight:1);
   const next=Math.max(1,Math.min(MAX_WAVE_ZOOM,Math.round(zoomValue.current*Math.exp(-Math.max(-200,Math.min(200,delta))*.003)*100)/100));
   if(next===zoomValue.current)return;
   zoomAnchor.current={fraction:(view.scrollLeft+x-WAVE_PADDING)/plotWidth,x,zoom:next};zoomValue.current=next;setZoom(next);
  };
  view.addEventListener('wheel',wheel,{passive:false});return()=>view.removeEventListener('wheel',wheel);
 },[buffer]);
 function position(e:React.PointerEvent<HTMLCanvasElement>){const view=scroll.current!,rect=view.getBoundingClientRect();return Math.max(0,Math.min(duration,(e.clientX-rect.left+view.scrollLeft-WAVE_PADDING)/wavePlotWidth(view.clientWidth,zoomValue.current)*duration));}
 function removeRange(a:number,b:number){if(b-a<.001||!state.clips.some(c=>b>c.start&&a<c.end))return;const clips=state.clips.flatMap(c=>{if(b<=c.start||a>=c.end)return[c];return [...(a>c.start?[{start:c.start,end:a}]:[]),...(b<c.end?[{start:b,end:c.end}]:[])];});change({...state,clips});setSelection([a,a]);}
 function removeSelection(){removeRange(...selection);}
 useEffect(()=>{
  const keydown=(event:KeyboardEvent)=>{
   if(busy||!buffer||event.repeat||event.ctrlKey||event.altKey||event.metaKey)return;
   const target=event.target;if(target instanceof HTMLElement&&(target.closest('input,textarea,select,[contenteditable]')||target.closest('audio')))return;
   const key=event.key.toLowerCase();if(!['q','w','delete'].includes(key))return;
   event.preventDefault();event.stopPropagation();
   if(key==='q')removeRange(0,cursor);else if(key==='w')removeRange(cursor,duration);else removeSelection();
  };window.addEventListener('keydown',keydown);return()=>window.removeEventListener('keydown',keydown);
 },[busy,buffer,state,selection,cursor,duration]);
 async function audition(){if(!buffer||!total)return;setBusy('生成试听');setError('');try{const out=new AudioBuffer({numberOfChannels:buffer.numberOfChannels,length:Math.max(1,Math.round(total*buffer.sampleRate)),sampleRate:buffer.sampleRate});for(let c=0;c<buffer.numberOfChannels;c++){const src=buffer.getChannelData(c),dest=out.getChannelData(c);let at=0;for(const clip of state.clips){const first=Math.round(clip.start*buffer.sampleRate),last=Math.round(clip.end*buffer.sampleRate);for(let i=first;i<last&&at<dest.length;i++,at++){const time=at/buffer.sampleRate;dest[at]=src[i]*gain*Math.max(0,Math.min(1,state.fadeIn?time/state.fadeIn:1,state.fadeOut?(total-time)/state.fadeOut:1));}}}if(url.current)URL.revokeObjectURL(url.current);url.current=URL.createObjectURL(wav(out));setPreview(url.current);}catch(e){setError(String(e));}finally{setBusy('');}}
 async function save(){audio.current?.pause();if(audio.current){audio.current.removeAttribute('src');audio.current.load();}window.dispatchEvent(new Event('song-audio-edit-start'));setBusy('保存中');setError('');try{const result=await api(endpoint,{method:'POST',body:JSON.stringify({revision,clips:state.clips,fade_in:state.fadeIn,fade_out:state.fadeOut,gain_db:state.gain,overwrite})});window.dispatchEvent(new Event('song-audio-edited'));onSaved(result.job);onClose();}catch(e){setError(String(e));}finally{setBusy('');}}
 return <Dialog wide title={t('编辑音频')+' · '+song.title} onClose={()=>{if(busy!=='保存中')onClose();}} info={t('拖动波形选择区间，点击定位；灰色片段已删除。保存后修改版用于默认播放，旧歌词时间轴需要重新对齐。')} footer={<><label className="audio-overwrite"><input type="checkbox" checked={overwrite} disabled={!!busy} onChange={e=>setOverwrite(e.target.checked)}/>{t('直接覆盖源文件')}<InfoTip text={t('默认保留带 original 后缀的原音频备份；勾选后不保留原音频。')}/></label><button className="button light" disabled={busy==='保存中'} onClick={onClose}>{t('取消')}</button><button className="button primary" disabled={!!busy||!buffer||total<.05||state.fadeIn+state.fadeOut>total} onClick={()=>void save()}><Save size={15}/>{busy=== '保存中'?t('保存中'):t('保存')}</button></>}>
 <div className="audio-editor">{busy&&<p role="status">{t(busy)}…</p>}{error&&<p role="alert" className="song-error">{error}</p>}{buffer&&<><div className="audio-editor-tools"><label>{t('波形缩放')}<input type="range" min="1" max={MAX_WAVE_ZOOM} step=".01" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/>{zoom}×<InfoTip text={t('按住 Ctrl 滚动鼠标，以指针位置缩放波形；普通滚动不缩放。')}/></label><label className="audio-wave-detail"><input type="checkbox" checked={detail} onChange={e=>setDetail(e.target.checked)}/>{t('增强弱音细节')}<InfoTip text={t('仅增强波形显示，让轻微杂音更容易看见，不改变音频音量或削波警告阈值。')}/></label><span>{t('原长')} {duration.toFixed(3)} s · {t('保留')} {total.toFixed(3)} s</span></div><div ref={scroll} className="audio-wave-scroll"><div className="audio-wave-track" style={{width:(zoom*100)+'%'}}><canvas ref={canvas} aria-label={t('音频波形，拖动选择片段')} tabIndex={0} onPointerDown={e=>{if(busy||e.button!==0)return;e.currentTarget.focus();const time=position(e);drag.current=time;setCursor(time);setSelection([time,time]);e.currentTarget.setPointerCapture(e.pointerId);}} onPointerMove={e=>{if(drag.current!==null){const time=position(e);setSelection([Math.min(time,drag.current),Math.max(time,drag.current)]);}}} onPointerUp={e=>{if(drag.current!==null){const time=position(e),width=wavePlotWidth(scroll.current!.clientWidth,zoomValue.current);if(Math.abs(time-drag.current)*width/duration<4){const clip=state.clips.find(c=>time>=c.start&&time<c.end);setSelection(clip?[clip.start,clip.end]:[time,time]);}}drag.current=null;}} onPointerCancel={()=>{drag.current=null;}}/></div></div><div className="audio-editor-tools"><label>{t('定位')}<input type="number" min="0" max={duration} step=".001" value={seconds(cursor)} onChange={e=>setCursor(Math.max(0,Math.min(duration,Number(e.target.value))))}/></label>{selection.map((v,i)=><label key={i}>{t(i?'选区结束':'选区开始')}<input type="number" min="0" max={duration} step=".001" value={seconds(v)} onChange={e=>{const next:[number,number]=[...selection];next[i]=Math.max(0,Math.min(duration,Number(e.target.value)));setSelection(next);}}/></label>)}<button className="button light" disabled={!!busy||!state.clips.some(c=>cursor>c.start&&cursor<c.end)} onClick={()=>change({...state,clips:state.clips.flatMap(c=>cursor>c.start&&cursor<c.end?[{start:c.start,end:cursor},{start:cursor,end:c.end}]:[c])})}><Scissors size={15}/>{t('在定位处分割')}</button><button className="button light" disabled={!!busy||selection[1]<=selection[0]} onClick={removeSelection}><Trash2 size={15}/>{t('删除选区')}<kbd>Delete</kbd></button><button className="button light" disabled={!!busy||!state.clips.some(c=>c.start<cursor)} onClick={()=>removeRange(0,cursor)}>{t('删除定位点之前')}<kbd>Q</kbd></button><button className="button light" disabled={!!busy||!state.clips.some(c=>c.end>cursor)} onClick={()=>removeRange(cursor,duration)}>{t('删除定位点之后')}<kbd>W</kbd></button><button className="button light" disabled={!!busy||!history.length} onClick={()=>{audio.current?.pause();setState(history[history.length-1]);setHistory(h=>h.slice(0,-1));setPreview('');}}><Undo2 size={15}/>{t('撤销')}</button></div><div className="audio-clips">{state.clips.map((c,i)=><div className="audio-clip" key={`${c.start}-${c.end}`}><button className="button light" aria-pressed={selection[0]===c.start&&selection[1]===c.end} disabled={!!busy} onClick={()=>{audio.current?.pause();setSelection([c.start,c.end]);setCursor(c.start);}}>{i+1} · {c.start.toFixed(3)}–{c.end.toFixed(3)} s</button><button className="button light audio-clip-delete" disabled={!!busy} aria-label={t('删除片段')+' '+(i+1)} title={t('删除片段')} onClick={()=>removeRange(c.start,c.end)}><Trash2 size={14}/></button></div>)}</div><div className="audio-editor-tools"><label>{t('淡入（秒）')}<input type="number" min="0" max={Math.min(60,total)} step=".05" value={state.fadeIn} disabled={!!busy} onChange={e=>change({...state,fadeIn:Math.max(0,Number(e.target.value))})}/></label><label>{t('淡出（秒）')}<input type="number" min="0" max={Math.min(60,total)} step=".05" value={state.fadeOut} disabled={!!busy} onChange={e=>change({...state,fadeOut:Math.max(0,Number(e.target.value))})}/></label><label>{t('音量增益')}<input type="range" min="-24" max="24" step=".5" value={state.gain} disabled={!!busy} onChange={e=>change({...state,gain:Number(e.target.value)})}/>{state.gain>0?'+':''}{state.gain} dB</label><span className={peak>=1?'audio-clip-warning':peak>=WAVE_WARNING_PEAK?'audio-peak-warning':''}>{t('预计峰值')} {peak? (20*Math.log10(peak)).toFixed(1):'−∞'} dBFS<InfoTip text={t('黄色：峰值接近满刻度（−1 dBFS）；红色：达到或超过 0 dBFS，可能削波失真。建议降低音量。')}/></span></div>{peak>=1&&<p className="audio-clip-warning" role="status">{t('当前音量可能产生削波失真，请降低增益。')}</p>}<div className="actions"><button className="button light" disabled={!!busy} onClick={()=>{setPreview('');requestAnimationFrame(()=>{if(audio.current){audio.current.src=original;audio.current.currentTime=cursor;void audio.current.play().catch(e=>setError(String(e)));}});}}><Play size={15}/>{t('从定位处试听原音频')}</button><button className="button light" disabled={!!busy||!total||state.fadeIn+state.fadeOut>total} onClick={()=>void audition()}><Play size={15}/>{t('试听修改结果')}</button><span>{preview?t('修改结果'):t('原音频')}</span></div><audio ref={audio} controls src={preview||original} onLoadedMetadata={()=>{if(preview)void audio.current?.play().catch(e=>setError(String(e)));}} onTimeUpdate={e=>{let time=e.currentTarget.currentTime;if(preview){for(const c of state.clips){if(time<=c.end-c.start){setCursor(c.start+time);return;}time-=c.end-c.start;}}else setCursor(time);}}/></>}</div></Dialog>;
}
