import './AsrPanel.css';
import {useState} from 'react';
import {AutocompleteSelect} from '@local-ai/ui';
import {Download, Mic, Play} from 'lucide-react';
import {ReferenceMedia, uploadReference} from './ReferenceMedia';
import {useDraft, useDraftFile} from './useDraft';
import {formatLyricTime} from './karaokeTiming';
import {InfoTip} from './InfoTip';
import {t} from './i18n';

export type Transcript = {duration_ms:number;language:string;review_count:number;warnings:string[];
 lines:{text:string;start_ms:number|null;end_ms:number|null;needs_review:boolean}[]};
type Job = {id:string;service:string;status:string;created:number;error:string|null;
 result:{transcript?:Transcript;files:{url:string;path:string;format?:string;kind?:string}[]}|null};
type Props = {api:(path:string,options?:RequestInit)=>Promise<any>;online:boolean;ready:boolean;
 jobs:Job[];submitted:()=>Promise<void>;media:(url:string,name:string,download?:boolean)=>Promise<any>};

export function AsrPanel({api,online,ready,jobs,submitted,media}:Props){
 const [file,setFile]=useDraftFile('asr:audio');
 const [language,setLanguage]=useDraft('asr:language','auto');
 const [mixed,setMixed]=useDraft('asr:multilingual',true);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[selected,setSelected]=useState('');
 const history=jobs.filter(job=>job.service==='asr');
 const job=history.find(job=>job.id===selected)||history[0];
 const data=job?.result?.transcript;
 const source=job?.result?.files.find(file=>file.kind==='audio');
 async function generate(){
  if(!file||busy)return;
  setBusy(true);setError('');
  try{
   const id=await uploadReference(file,api);
   const result=await api('/v1/audio/transcribe?wait=false',{method:'POST',
    body:JSON.stringify({upload_id:id,language,multilingual:mixed})});
   setSelected(result.id);await submitted();
  }catch(e){setError(String(e));}finally{setBusy(false);}
 }
 return <div className="two-column lyrics-layout">
  <section className="panel">
   <div className="section-title"><h2>{t('语音识别')}</h2><InfoTip text={t('本地识别原语言台词和字词时间，支持混合语言。翻译需另行处理。')}/></div>
   <ReferenceMedia file={file} onChange={setFile} disabled={busy} api={api} service="asr"/>
   <label>{t('语言')}<AutocompleteSelect value={language} onChange={event=>setLanguage(event.target.value)}>
    {[['auto','自动'],['zh','中文'],['en','英语'],['ja','日语'],['ko','韩语'],['de','德语'],['fr','法语'],['es','西班牙语'],['it','意大利语'],['pt','葡萄牙语'],['ru','俄语']].map(([id,name])=><option key={id} value={id}>{t(name)}</option>)}
   </AutocompleteSelect></label>
   <label>{t('混合语言检测')}<AutocompleteSelect value={String(mixed)} disabled={language!=='auto'} onChange={event=>setMixed(event.target.value==='true')}><option value="true">{t('开启')}</option><option value="false">{t('关闭')}</option></AutocompleteSelect></label>
   <p className="muted">{t('指定语言时按所选语言识别；自动模式可逐段检测语言切换。')}</p>
   {!ready&&<p className="inline-warning">{t('请配置语音识别运行环境和本地 Whisper 模型，然后重启服务。')}</p>}
   {error&&<p className="song-error" role="alert">{error}</p>}
   <button className="button primary full" disabled={!file||busy||!online||!ready} onClick={()=>void generate()}><Mic size={16}/>{busy?t('处理中'):t('识别台词')}</button>
  </section>
  <section className="panel lyrics-results">
   <div className="section-title"><h2>{t('台词时间轴')}</h2><InfoTip text={t('字幕导出保留模型时间。未知时间只保留在 JSON 和 TXT 中；Timeline 工程的媒体轨道留空。')}/></div>
   <label>{t('任务记录')}<AutocompleteSelect value={job?.id||''} onChange={event=>setSelected(event.target.value)}><option value="">{t('选择任务')}</option>{history.map(row=><option key={row.id} value={row.id}>{new Date(row.created*1000).toLocaleString()} · {t(row.status==='succeeded'?'已完成':row.status==='failed'?'失败':row.status==='cancelled'?'已取消':row.status==='running'?'处理中':'排队中')}</option>)}</AutocompleteSelect></label>
   {job&&['queued','running'].includes(job.status)&&<p className="inline-note">{t(job.status==='queued'?'排队中':'正在识别台词')}</p>}
   {job?.error&&<p className="song-error" role="alert">{job.error}</p>}
   {data&&<>
    <div className="actions lyrics-downloads">{job?.result?.files.filter(file=>file.kind==='transcript').map(file=><button key={file.url} className="button light" onClick={()=>void media(file.url,file.path.split(/[\\/]/).pop()||'transcript.json',true).catch(e=>setError(String(e)))}><Download size={14}/>{file.format==='timeline'?'Timeline':file.format?.toUpperCase()}</button>)}
     {source&&<button className="button light" onClick={()=>void media(source.url,'source.wav').catch(e=>setError(String(e)))}><Play size={14}/>{t('试听')}</button>}
    </div>
    <p className="muted">{data.language} · {formatLyricTime(data.duration_ms)} · {t('待校正')} {data.review_count}<InfoTip text={data.warnings.join('\n')}/></p>
    <div className="asr-transcript" role="list">{data.lines.map((line,index)=><div className="asr-line" role="listitem" key={index}><time className="mono muted">{line.start_ms===null?'—':formatLyricTime(line.start_ms)} — {line.end_ms===null?'—':formatLyricTime(line.end_ms)}</time><p>{line.text}</p>{line.needs_review&&<span className="inline-warning">{t('待校正')}</span>}</div>)}</div>
   </>}
   {!job&&<div className="empty"><Mic size={28}/><p>{t('上传音频或视频，识别台词并导出字幕')}</p></div>}
  </section>
 </div>;
}
