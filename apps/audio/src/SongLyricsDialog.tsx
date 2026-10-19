import {useEffect,useRef,useState} from 'react';
import {Dialog} from '@local-ai/ui';
import {Download} from 'lucide-react';
import {KaraokePlayer} from './KaraokePlayer';
import type {SongJob} from './MusicSongs';
import type {Karaoke} from './LyricsPanel';
import {t} from './i18n';
type Alignment={id:string;status:string;error?:string;result?:{karaoke?:Karaoke;files:{url:string;kind?:string;format?:string}[]}};
export function SongLyricsDialog({song,api,base,media,onClose,onContinue}:{song:{job:SongJob;index:number;title:string};api:(path:string,options?:RequestInit)=>Promise<any>;base:string;media:(url:string,name:string,download?:boolean)=>Promise<any>;onClose:()=>void;onContinue?:()=>void|Promise<void>}){
 const[job,setJob]=useState<Alignment|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);const apiRef=useRef(api);apiRef.current=api;
 useEffect(()=>{let alive=true;let timer:ReturnType<typeof setTimeout>;const path=`/v1/music/jobs/${song.job.id}/songs/${song.index}/lyrics`;setError('');setJob(null);
 const poll=async(id:string)=>{try{const j=await apiRef.current('/v1/jobs/'+id);if(!alive)return;setJob(j);if(['queued','running'].includes(j.status))timer=setTimeout(()=>void poll(id),1500);}catch(e){if(alive)setError(String(e));}};
 void(async()=>{try{const existing=await apiRef.current(path);if(!alive)return;const j=existing.job&&!(attempt&&['failed','cancelled'].includes(existing.job.status))?existing.job:await apiRef.current(path,{method:'POST'});if(!alive)return;setJob(j);if(['queued','running'].includes(j.status))timer=setTimeout(()=>void poll(j.id),1500);}catch(e){if(alive)setError(String(e));}})();return()=>{alive=false;clearTimeout(timer);};},[song.job.id,song.index,attempt]);
 useEffect(()=>{if(job?.result?.karaoke)window.dispatchEvent(new Event('karaoke-updated'));},[job]);
 return <Dialog wide title={`${t('歌词对齐')} · ${song.title}`} onClose={onClose} info={t('歌词时间为模型估计，拖长音和合唱可能需要校正。点击歌词可跳转播放位置。')} footer={<>{(error||job?.status==='failed'||job?.status==='cancelled')&&<button className="button primary" onClick={()=>setAttempt(n=>n+1)}>{t('重试')}</button>}{job?.result?.files.filter(f=>f.kind==='lyrics').map(f=><button key={f.url} className="button light" onClick={()=>void media(f.url,'karaoke.'+f.format,true).catch(e=>setError(String(e)))}><Download size={14}/>{f.format?.toUpperCase()}</button>)}{onContinue&&job?.status==='succeeded'&&job.result?.karaoke&&<button className="button primary" onClick={()=>void onContinue()}>{t('继续发送')}</button>}<button className="button light" onClick={onClose}>{t('关闭')}</button></>}>
 {(error||job?.error)&&<p className="song-error" role="alert">{error||job?.error}</p>}{(!job||['queued','running'].includes(job.status))&&!error&&<p>{t(job?.status==='running'?'正在识别并对齐歌词':'排队中')}</p>}{job?.result?.karaoke&&<KaraokePlayer data={job.result.karaoke} source={song.job.result!.files[song.index].url} api={api} base={base} onSave={async data=>{const updated=await api('/v1/lyrics/jobs/'+job.id+'/timing',{method:'PUT',body:JSON.stringify(data)});setJob(updated);window.dispatchEvent(new Event('karaoke-updated'));}}/>}</Dialog>;
}
