import {useEffect,useRef,useState} from 'react';
import {Check,RefreshCw} from 'lucide-react';
import {PlaybackMark} from './PlaybackMark';
import {t} from './i18n';

type Versions={default:string|null;versions:{id:string;name:string}[]};
type Api=(path:string,options?:RequestInit)=>Promise<any>;

export function SongPlaybackVersions({jobId,index,api,play}:{jobId:string;index:number;api:Api;play:(url:string,name:string)=>void}){
 const route='/v1/music/jobs/'+encodeURIComponent(jobId)+'/songs/'+index+'/playback-versions';
 const [data,setData]=useState<Versions|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [loading,setLoading]=useState(true);
 const apiRef=useRef(api);apiRef.current=api;
 useEffect(()=>{
  const controller=new AbortController();
  apiRef.current(route,{signal:controller.signal}).then(value=>{if(!controller.signal.aborted)setData(value);})
   .catch(error=>{if(!controller.signal.aborted)setError(String(error));})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  return ()=>controller.abort();
 },[route]);
 async function update(version?:string){
  if(busy)return;
  setBusy(true);setError('');
  try{
   if(version){
    const saved=await api(route+'/default',{method:'PUT',body:JSON.stringify({version})});
    setData(current=>current&&{...current,default:saved.default});
   }else setData(await api(route+'/refresh',{method:'POST'}));
   window.dispatchEvent(new CustomEvent('song-playback-files-changed',{detail:'/v1/jobs/'+encodeURIComponent(jobId)+'/files/'+index}));
  }catch(error){setError(String(error));}finally{setBusy(false);}
 }
 return <section className="song-details-section" aria-label={t('播放版本')}>
  <div className="song-details-section-heading"><h3>{t('播放版本')}</h3>
   <button type="button" className="icon-button" aria-label={t('刷新目录')} title={t('刷新目录')} disabled={loading||busy} onClick={()=>void update()}><RefreshCw size={16} aria-hidden="true"/></button>
  </div>
  {error&&<p role="alert" className="song-error">{error}</p>}
  {loading&&<p className="muted" role="status">{t('正在加载…')}</p>}
  {data?.versions.length===0&&<p className="muted">{t('未找到音频文件')}</p>}
  {data?.versions.map(version=><div key={version.id} className="song-playback-version">
   <span className="song-version-name" title={version.name}>{version.name}</span>
   {data.versions.length>1&&<div className="song-version-actions">
    <button type="button" className="icon-button" aria-label={t('试听 {0}',version.name)} title={t('试听 {0}',version.name)} onClick={()=>play(route+'/'+version.id,version.name)}><PlaybackMark source={route+'/'+version.id}/></button>
    {version.id===data.default?<span className="song-version-default"><Check size={13}/>{t('默认')}</span>
     :<button type="button" className="button light" disabled={busy} onClick={()=>void update(version.id)}>{t('设为默认')}</button>}
   </div>}
  </div>)}
 </section>;
}
