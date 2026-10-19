import {useEffect,useRef,useState} from 'react';
import {Dialog,AutocompleteSelect} from '@local-ai/ui';
import {Loader2,ListMusic,Send} from 'lucide-react';
import {SongLyricsDialog} from './SongLyricsDialog';
import type {SongJob} from './MusicSongs';
import {t} from './i18n';

type Plan={project_id:string;project_name:string;episode_id:string;title:string;revision:number;import_version:number};
type Preparation={projects:{id:string;name:string;error?:string}[];plans:Plan[];karaoke_ready:boolean;title:string};
type Phase='form'|'align'|'duplicate'|'sending'|'success';

export function SongStoryDialog({song,api,base,media,onClose}:{song:{job:SongJob;index:number;title:string};api:(path:string,options?:RequestInit)=>Promise<any>;base:string;media:(url:string,name:string,download?:boolean)=>Promise<any>;onClose:()=>void}){
 const [info,setInfo]=useState<Preparation>(),[project,setProject]=useState(''),[title,setTitle]=useState(song.title.slice(0,200)),[phase,setPhase]=useState<Phase>('form'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[existing,setExisting]=useState<Plan>(),[result,setResult]=useState<Plan>();
 const apiRef=useRef(api);apiRef.current=api;
 const alive=useRef(true),working=useRef(false),transfer=useRef(crypto.randomUUID()),controller=useRef(new AbortController()),allowMissing=useRef(false);
 const route=`/v1/music/jobs/${song.job.id}/songs/${song.index}/story`;
 useEffect(()=>{alive.current=true;controller.current=new AbortController();void load();return()=>{alive.current=false;controller.current.abort();};},[]);
 async function load(){
  setBusy(true);setError('');
  try{const data:Preparation=await apiRef.current(route,{signal:controller.current.signal});if(!alive.current)return;setInfo(data);setProject(current=>data.projects.some(p=>p.id===current&&!p.error)?current:data.plans.find(p=>data.projects.some(item=>item.id===p.project_id&&!item.error))?.project_id||data.projects.find(p=>!p.error)?.id||'');}
  catch(e){if(alive.current)setError(String(e));}finally{if(alive.current)setBusy(false);}
 }
 async function send(allowWithout:boolean,confirmed=false){
  if(working.current||!project||!title.trim())return;
  working.current=true;setBusy(true);setError('');allowMissing.current=allowWithout;
  try{
   const fresh:Preparation=await apiRef.current(route,{signal:controller.current.signal});if(!alive.current)return;setInfo(fresh);
   if(!fresh.karaoke_ready&&!allowWithout){setPhase('form');return;}
   const target=fresh.plans.find(p=>p.project_id===project),previous=target||fresh.plans[0];
   if(previous&&(!confirmed||(target&&existing?.revision!==target.revision))){setExisting(previous);setPhase('duplicate');return;}
   setPhase('sending');
   const value=await apiRef.current(route,{method:'POST',signal:controller.current.signal,body:JSON.stringify({project_id:project,title:title.trim(),transfer_id:transfer.current,allow_without_karaoke:allowWithout,overwrite:!!target,expected_revision:target?.revision})});
   if(!alive.current)return;setResult(value.plan);setPhase('success');
  }catch(e){if(!alive.current)return;const detail=(e as {detail?:{code?:string;plan?:Plan}}).detail;if(detail?.plan&&['already_sent','revision_conflict'].includes(detail.code||'')){setExisting(detail.plan);setPhase('duplicate');}else{setError(String(e));setPhase('form');}}
  finally{working.current=false;if(alive.current)setBusy(false);}
 }
 function close(){if(phase!=='sending')onClose();}
 if(phase==='align')return <SongLyricsDialog song={song} api={api} base={base} media={media} onClose={onClose} onContinue={()=>send(false)}/>;
 const available=!!project&&!!title.trim()&&!!info&&!busy;
 return <Dialog title={`${t('发送到分镜管理')} · ${song.title}`} onClose={close} footer={<>
  <button className="button light" disabled={phase==='sending'} onClick={close}>{t(phase==='success'?'关闭':'中止')}</button>
  {phase==='form'&&<>{(!info||error)&&<button className="button light" disabled={busy} onClick={()=>void load()}>{t('重试')}</button>}{info&&!info.karaoke_ready&&<button className="button light" disabled={!available} onClick={()=>setPhase('align')}><ListMusic size={14}/>{t('对齐歌词')}</button>}<button className="button primary" disabled={!available} onClick={()=>void send(!info?.karaoke_ready)}>{busy?<Loader2 className="spin" size={14}/>:<Send size={14}/>} {t(info&&!info.karaoke_ready?'继续发送':'发送')}</button></>}
  {phase==='duplicate'&&<button className="button primary" disabled={busy} onClick={()=>void send(allowMissing.current,true)}>{busy&&<Loader2 className="spin" size={14}/>} {t('继续发送')}</button>}
 </>}>
  {error&&<p className="song-error" role="alert">{error}</p>}
  {busy&&phase!=='sending'&&<p role="status">{t('正在检查发送条件…')}</p>}
  {phase==='form'&&<><label>{t('分镜项目')}<AutocompleteSelect aria-label={t('分镜项目')} value={project} disabled={busy} onChange={e=>{setProject(e.target.value);transfer.current=crypto.randomUUID();}}>{info?.projects.filter(p=>!p.error).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</AutocompleteSelect></label><label>{t('剧本名')}<input maxLength={200} value={title} disabled={busy} onChange={e=>{setTitle(e.target.value);transfer.current=crypto.randomUUID();}}/></label>{info&&!project&&<p>{t('请先在分镜管理 APP 创建项目，再重试。')}</p>}{info&&<p className="muted">{t(info.karaoke_ready?'已生成 Karaoke 歌词，将与音频、歌词和风格提示词一起发送。':'尚未生成 Karaoke 歌词。可先对齐歌词，也可继续发送音频与现有资料。')}</p>}</>}
  {phase==='duplicate'&&<><p>{t('这首歌曲已经发送过，是否继续发送？')}</p><p><strong>{existing?.project_name} / {existing?.title}</strong> · v{existing?.import_version||1}</p><p className="muted">{t(existing?.project_id===project?'继续发送会覆盖音频、歌词、提示词和剧本正文，新增版本并保留旧版本历史；现有分镜保留，制作进度重置待确认。':'继续发送将在所选项目新建 MV 计划，已有项目中的版本保留。')}</p></>}
  {phase==='sending'&&<p role="status"><Loader2 className="spin" size={16}/> {t('正在发送音频与歌曲资料…')}</p>}
  {phase==='success'&&<><p role="status">{t('已发送到分镜管理。')}</p><p><strong>{result?.project_name} → {t('MV 制作计划')} → {result?.title}</strong> · v{result?.import_version}</p><p className="muted">{t('请到分镜管理 APP 继续操作，旧版本可在项目历史中查看。')}</p></>}
 </Dialog>;
}
