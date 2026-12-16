import {notifyLyricsChanged} from './songLyricsText';
import {useEffect,useRef,useState} from 'react';
import {Dialog} from '@local-ai/ui';
import {Play} from 'lucide-react';
import {LyricsExportMenu} from './LyricsExportMenu';
import {KaraokePlayer} from './KaraokePlayer';
import {defaultRecordingSource} from './playbackQueue';
import type {KaraokeEditorHandle} from './KaraokeEditor';
import type {SongJob} from './MusicSongs';
import type {Karaoke} from './LyricsPanel';
import {t} from './i18n';
type Alignment={id:string;status:string;error?:string;result?:{karaoke?:Karaoke;files:{url:string;kind?:string;format?:string}[]}};
type AlignmentAction='read'|'start'|'realign';
export function SongLyricsDialog({song,api,base,media,onClose,onContinue}:{song:{job:SongJob;index:number;title:string};api:(path:string,options?:RequestInit)=>Promise<any>;base:string;media:(url:string,name:string,download?:boolean)=>Promise<any>;onClose:()=>void;onContinue?:()=>void|Promise<void>}){
 const[job,setJob]=useState<Alignment|null>(null),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
 const[loading,setLoading]=useState(true),[submitting,setSubmitting]=useState(false);
 const [confirmRealign,setConfirmRealign]=useState(false);
 const apiRef=useRef(api);apiRef.current=api;
 const editorRef=useRef<KaraokeEditorHandle>(null);
 function requestLeave(proceed:()=>void){
  if(editorRef.current)editorRef.current.requestLeave(proceed);else proceed();
 }
 const nextAction=useRef<{songKey:string;action:AlignmentAction}|null>(null),requestBusy=useRef(false);
 const songKey=JSON.stringify([song.job.id,song.index]);
 function request(action:AlignmentAction){if(loading||requestBusy.current)return;requestBusy.current=true;nextAction.current={songKey,action};setAttempt(n=>n+1);}
 useEffect(()=>{let alive=true;let timer:ReturnType<typeof setTimeout>;const path=`/v1/music/jobs/${song.job.id}/songs/${song.index}/lyrics`;
 const action=nextAction.current?.songKey===songKey?nextAction.current.action:'read';nextAction.current=null;
 requestBusy.current=true;setLoading(true);setSubmitting(action!=='read');setError('');setJob(null);setConfirmRealign(false);
 const poll=async(id:string)=>{try{const j=await apiRef.current('/v1/jobs/'+id);if(!alive)return;setJob(j);if(['queued','running'].includes(j.status))timer=setTimeout(()=>void poll(id),1500);}catch(e){if(alive)setError(String(e));}};
 void(async()=>{
  try{
   const j:Alignment|null=action==='read'?(await apiRef.current(path)).job??null:
    await apiRef.current(action==='realign'?path+'?force=true':path,{method:'POST'});
   if(!alive)return;
   setJob(j);
   if(j&&['queued','running'].includes(j.status))timer=setTimeout(()=>void poll(j.id),1500);
  }catch(e){if(alive)setError(String(e));}
  finally{if(alive){setLoading(false);setSubmitting(false);requestBusy.current=false;}}
 })();return()=>{alive=false;clearTimeout(timer);};},[song.job.id,song.index,songKey,attempt]);
 useEffect(()=>{if(job?.result?.karaoke)window.dispatchEvent(new Event('karaoke-updated'));},[job]);
 const failed=job?.status==='failed'||job?.status==='cancelled';
 const canRetry=!loading&&(!!error||failed),canExecute=!loading&&!error&&!job;
 const files=job?.result?.files.filter(f=>f.kind==='lyrics')??[];
 const canRealign=!loading&&job?.status==='succeeded';
 const canContinue=onContinue&&job?.status==='succeeded'&&job.result?.karaoke;
 const footer=(canExecute||submitting||canRetry||files.length>0||canContinue)&&<div className="song-lyrics-dialog-actions">
  {(canExecute||submitting)&&<button type="button" className="button primary" disabled={loading} onClick={()=>request('start')}><Play size={15}/>{t(submitting?'执行中':'执行')}</button>}
  {canRetry&&<button type="button" className="button primary" onClick={()=>request(failed?'start':'read')}>{t('重试')}</button>}
  {files.length>0&&<LyricsExportMenu files={files} onExport={f=>void media(f.url,'karaoke.'+f.format,true).catch(e=>setError(String(e)))}/>}
  {canContinue&&<button className="button primary" onClick={()=>requestLeave(onContinue)}>{t('继续发送')}</button>}
 </div>;
 return <Dialog wide title={`${t('歌词对齐')} · ${song.title}`} onClose={()=>requestLeave(onClose)} footer={footer}>
  {(error||job?.error)&&<p className="song-error" role="alert">{error||job?.error}</p>}
  {loading&&!error&&<p role="status">{t(submitting?'执行中':'正在加载…')}</p>}
  {canExecute&&<p>{t('尚未执行歌词对齐')}</p>}
  {job&&['queued','running'].includes(job.status)&&!error&&<p role="status">{t(job.status==='running'?'正在识别并对齐歌词':'排队中')}</p>}
  {job?.result?.karaoke&&<KaraokePlayer editorRef={editorRef} alignmentJobId={job.id} data={job.result.karaoke} source={defaultRecordingSource(song.job.id,song.index)} api={api} base={base} dialogActions
   onRealignSong={canRealign?()=>setConfirmRealign(true):undefined} onSave={async data=>{
   const updated=await api('/v1/lyrics/jobs/'+job.id+'/timing',{method:'PUT',body:JSON.stringify(data)});
   setJob(updated);
   if(data.lines.some(line=>line.edit_from_text!==undefined))notifyLyricsChanged(song.job.id);
   else window.dispatchEvent(new Event('karaoke-updated'));
  }}/>}
  {confirmRealign&&canRealign&&<Dialog title={t('重新对齐')} onClose={()=>setConfirmRealign(false)} footer={<>
   <button type="button" className="button light" onClick={()=>setConfirmRealign(false)}>{t('取消')}</button>
   <button type="button" className="button primary" onClick={()=>{setConfirmRealign(false);request('realign');}}>{t('确定')}</button>
  </>}>
   <p>{t('将使用当前默认音频重新计算整首歌的行时间和字词时间。')}</p>
  </Dialog>}
 </Dialog>;
}
