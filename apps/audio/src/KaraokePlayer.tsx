import {useEffect,useRef,useState} from 'react';
import type {Karaoke} from './LyricsPanel';
import {t} from './i18n';
import {KaraokeEditor} from './KaraokeEditor';
import {formatLyricTime} from './karaokeTiming';
export function KaraokePlayer({data,source,api,base,onSave}:{onSave?:(data:Karaoke)=>Promise<void>;data:Karaoke;source:string;api:(path:string,options?:RequestInit)=>Promise<any>;base:string}){
 const [editing,setEditing]=useState(false);
 const audio=useRef<HTMLAudioElement>(null),apiRef=useRef(api);apiRef.current=api;
 const[preview,setPreview]=useState(''),[error,setError]=useState(''),[time,setTime]=useState(0);
 useEffect(()=>{let alive=true;setPreview('');setError('');setTime(0);apiRef.current('/v1/playback',{method:'POST',body:JSON.stringify({source})}).then(r=>{if(alive)setPreview(base+r.url);}).catch(e=>{if(alive)setError(String(e));});return()=>{alive=false;};},[source,base]);
 useEffect(()=>{const el=audio.current;if(!el)return;let frame=0;const update=()=>setTime(el.currentTime*1000);const tick=()=>{update();if(!el.paused&&!el.ended)frame=requestAnimationFrame(tick);};const play=()=>{cancelAnimationFrame(frame);tick();};const stop=()=>{cancelAnimationFrame(frame);update();};el.addEventListener('play',play);el.addEventListener('pause',stop);el.addEventListener('ended',stop);return()=>{cancelAnimationFrame(frame);el.removeEventListener('play',play);el.removeEventListener('pause',stop);el.removeEventListener('ended',stop);};},[preview]);
 const active=data.lines.findIndex(l=>l.start_ms!==null&&l.end_ms!==null&&time>=l.start_ms&&time<l.end_ms);
 return <div className="karaoke-player">{error&&<p role="alert" className="song-error">{error}</p>}<KaraokeStage data={data} time={time}/>{preview&&<audio ref={audio} controls src={preview} onTimeUpdate={e=>setTime(e.currentTarget.currentTime*1000)} onSeeking={e=>setTime(e.currentTarget.currentTime*1000)} onSeeked={e=>setTime(e.currentTarget.currentTime*1000)}/>}<div className="karaoke-toolbar"><span className="mono">{formatLyricTime(time)} / {formatLyricTime(data.duration_ms)}</span>{onSave&&!editing&&<button className="button light" onClick={()=>setEditing(true)}>{t('手动校正')}</button>}</div>{editing&&onSave?<KaraokeEditor data={data} time={()=>audio.current?audio.current.currentTime*1000:time} onCancel={()=>setEditing(false)} onSave={async value=>{await onSave(value);setEditing(false);}}/>:<div className="karaoke-transcript">{data.lines.map((l,i)=><button key={i} className={'karaoke-seek '+(active===i?'active':'')} disabled={l.start_ms===null||!preview} onClick={()=>{if(audio.current&&l.start_ms!==null){audio.current.currentTime=l.start_ms/1000;setTime(l.start_ms);}}}><small>{l.start_ms===null?'—':formatLyricTime(l.start_ms)}</small>{l.text}</button>)}</div>}</div>;
}

export function KaraokeStage({data,time}:{data:Karaoke;time:number}) {
 const active=data.lines.findIndex(l=>l.start_ms!==null&&l.end_ms!==null&&time>=l.start_ms&&time<l.end_ms);
 const next=data.lines.findIndex(l=>l.start_ms!==null&&l.start_ms>time);
 return <div className="karaoke-stage"><div className="karaoke-current">{active>=0?data.lines[active].words.map((w,i)=>{const progress=w.start_ms===null||w.end_ms===null?0:Math.max(0,Math.min(1,(time-w.start_ms)/Math.max(1,w.end_ms-w.start_ms)))*100;return <span key={i} className="karaoke-word" style={{backgroundImage:`linear-gradient(to right, var(--karaoke-accent) ${progress}%, var(--karaoke-muted) ${progress}%)`}}>{w.text}</span>;}):t(next>=0?'间奏':'播放结束')}</div><div className="karaoke-next">{next>=0?data.lines[next].text:'\u00a0'}</div></div>;
}
