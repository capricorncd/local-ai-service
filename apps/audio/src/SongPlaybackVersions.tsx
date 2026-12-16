import {useContext,useEffect,useRef,useState} from 'react';
import {Check,Copy,RefreshCw} from 'lucide-react';
import {PlaybackMark} from './PlaybackMark';
import {serviceMessage,t} from './i18n';
import {notifyLyricsChanged} from './songLyricsText';
import {MusicRevisionContext} from './MusicRevisionContext';

type Versions={default:string|null;versions:{id:string;name:string;can_restore?:boolean}[];warning?:string};
type SongProps={jobId:string;index:number;api:(path:string,options?:RequestInit)=>Promise<any>;disabled?:boolean};
type PlaybackProps=SongProps&{play:(url:string,name:string)=>void};
type LyricsProps=SongProps&{copy:(name:string)=>Promise<void>};

export function SongPlaybackVersions(props:PlaybackProps){
 return <SongVersions key={props.jobId+'-'+props.index} {...props} kind="playback"/>;
}

export function SongLyricsVersions(props:LyricsProps){
 return <SongVersions key={props.jobId+'-'+props.index} {...props} kind="lyrics"/>;
}

function SongVersions(props:(PlaybackProps&{kind:'playback'})|(LyricsProps&{kind:'lyrics'})){
 const {jobId,index,api,disabled}=props;
 const lyrics=props.kind==='lyrics';
 const title=lyrics?t('歌词对齐版本'):t('播放版本');
 const revision=useContext(MusicRevisionContext);
 const route='/v1/music/jobs/'+encodeURIComponent(jobId)+'/songs/'+index+'/'+props.kind+'-versions';
 const source='/v1/jobs/'+encodeURIComponent(jobId)+'/files/'+index;
 const [data,setData]=useState<Versions|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const [reload,setReload]=useState(0);
 const [restored,setRestored]=useState('');
 const writing=useRef(false),pendingRead=useRef(false);
 const apiRef=useRef(api);apiRef.current=api;
 useEffect(()=>{
  if(!restored)return;
  const timer=window.setTimeout(()=>setRestored(''),5000);
  return ()=>window.clearTimeout(timer);
 },[restored]);
 useEffect(()=>{
  if(!lyrics)return;
  function changed(event:Event){
   if(event.type==='song-playback-files-changed'&&(event as CustomEvent<string>).detail!==source)return;
   // The restore response already contains the latest list, including the new backup.
   if(event.type==='karaoke-updated'&&writing.current)return;
   setRestored('');
   setReload(previous=>previous+1);
  }
  window.addEventListener('karaoke-updated',changed);
  window.addEventListener('song-playback-files-changed',changed);
  return ()=>{
   window.removeEventListener('karaoke-updated',changed);
   window.removeEventListener('song-playback-files-changed',changed);
  };
 },[lyrics,source]);
 useEffect(()=>{
  // An external revision may arrive before a restore finishes creating its backup.
  if(writing.current){pendingRead.current=true;return;}
  const controller=new AbortController();
  setError('');setLoading(true);
  apiRef.current(route,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setData(value??{default:null,versions:[]});})
   .catch(error=>{if(!controller.signal.aborted){setData(null);setError(String(error));}})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return ()=>controller.abort();
 },[route,revision?.recordings,lyrics&&revision?.lyrics,reload]);
 async function update(version?:string){
  if(writing.current||loading||disabled)return;
  writing.current=true;setBusy(true);setError('');setRestored('');
  try{
   const saved=version?await api(route+'/default',{method:'PUT',body:JSON.stringify({version})})
    :await api(route+'/refresh',{method:'POST'});
   if(lyrics||!version)setData(saved);
   else setData(current=>current&&{...current,default:saved.default});
   if(!lyrics)window.dispatchEvent(new CustomEvent('song-playback-files-changed',{detail:source}));
   else if(version&&!saved.warning){
    setRestored(data?.versions.find(item=>item.id===version)?.name||'');
    notifyLyricsChanged(jobId);
   }
  }catch(error){setError(String(error));}
  finally{
   writing.current=false;setBusy(false);
   if(pendingRead.current){pendingRead.current=false;setReload(previous=>previous+1);}
  }
 }
 const locked=loading||busy||disabled;
 return <section className="song-details-section" aria-label={title} aria-busy={loading||busy}>
  <div className="song-details-section-heading"><h3>{title}</h3>
   <button type="button" className="icon-button" aria-label={t('刷新目录')} title={t('刷新目录')} disabled={locked} onClick={()=>void update()}><RefreshCw size={16} className={busy?'spin':undefined} aria-hidden="true"/></button>
  </div>
  {error&&<p role="alert" className="song-error">{error}</p>}
  {restored&&!error&&!data?.warning&&<p role="status" className="song-details-text muted">{t('已恢复 {0}',restored)}</p>}
  {data?.warning&&<p role="status" className="inline-warning">{serviceMessage(data.warning)}</p>}
  {loading&&!data&&<p className="muted" role="status">{t('正在加载…')}</p>}
  {!error&&!data?.warning&&data?.versions.length===0&&<p className="muted">{lyrics?t('未找到歌词对齐文件'):t('未找到音频文件')}</p>}
  {data&&data.versions.length>0&&<div className="song-version-list">{data.versions.map(version=><div key={version.id} className={lyrics?'song-lyrics-version':'song-playback-version'}>
   <span className="song-version-name" title={version.name}>{version.name}</span>
   {(lyrics||data.versions.length>1)&&<div className="song-version-actions">
    {lyrics?<button type="button" className="icon-button" aria-label={t('复制文件名 {0}',version.name)} title={t('复制文件名 {0}',version.name)} onClick={()=>void props.copy(version.name)}><Copy size={16}/></button>
     :<button type="button" className="icon-button" data-playback-trigger aria-label={t('试听 {0}',version.name)} title={t('试听 {0}',version.name)} onClick={()=>props.play(route+'/'+version.id,version.name)}><PlaybackMark source={route+'/'+version.id}/></button>}
    {version.id===data.default?<span className="song-version-default"><Check size={13}/>{t('默认')}</span>
     :lyrics&&!version.can_restore?<span className="muted">{t('不可恢复')}</span>
     :<button type="button" className="button light" disabled={locked} onClick={()=>void update(version.id)}>{t('设为默认')}</button>}
   </div>}
  </div>)}</div>}
 </section>;
}
