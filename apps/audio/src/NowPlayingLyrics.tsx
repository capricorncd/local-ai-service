import {useContext,useEffect,useRef,useState,type RefObject} from 'react';
import type {Karaoke} from './LyricsPanel';
import {KaraokeStage} from './KaraokePlayer';
import {MusicRevisionContext} from './MusicRevisionContext';
import {recordingSource} from './playbackQueue';

export function NowPlayingLyrics({source,audio,api}:{source:string;audio:RefObject<HTMLAudioElement|null>;api:(path:string)=>Promise<any>}) {
 const [data,setData]=useState<Karaoke|null>(null),[time,setTime]=useState(0);
 useEffect(()=>{setData(null);setTime(0);},[source]);
 const revision=useContext(MusicRevisionContext)?.lyrics;
 const apiRef=useRef(api);apiRef.current=api;
 useEffect(()=>{
  let alive=true;
  const match=/^\/v1\/jobs\/([^/]+)\/files\/(\d+)$/.exec(recordingSource(source));
  const load=async()=>{if(!match)return;try{
   const job=await apiRef.current('/v1/jobs/'+match[1]);
   const aligned=job.service==='music'?(await apiRef.current(`/v1/music/jobs/${match[1]}/songs/${match[2]}/lyrics`)).job:job;
   if(alive)setData(aligned?.status==='succeeded'?aligned.result?.karaoke??null:null);
  }catch{if(alive)setData(null);}};
  void load();window.addEventListener('karaoke-updated',load);
  return()=>{alive=false;window.removeEventListener('karaoke-updated',load);};
 },[source,revision]);
 useEffect(()=>{
  const el=audio.current;if(!el)return;let frame=0;
  const update=()=>setTime(el.currentTime*1000);
  const tick=()=>{update();if(!el.paused&&!el.ended)frame=requestAnimationFrame(tick);};
  const play=()=>{cancelAnimationFrame(frame);tick();};
  const stop=()=>{cancelAnimationFrame(frame);update();};
  el.addEventListener('play',play);el.addEventListener('pause',stop);el.addEventListener('ended',stop);el.addEventListener('timeupdate',update);el.addEventListener('seeking',update);play();
  return()=>{cancelAnimationFrame(frame);el.removeEventListener('play',play);el.removeEventListener('pause',stop);el.removeEventListener('ended',stop);el.removeEventListener('timeupdate',update);el.removeEventListener('seeking',update);};
 },[source,audio]);
 return data?<div className="now-playing-lyrics karaoke-player"><KaraokeStage data={data} time={time}/></div>:null;
}
