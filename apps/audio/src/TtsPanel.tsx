import {AutocompleteSelect, Dialog} from '@local-ai/ui';
import {useDraft, useDraftFile} from './useDraft';
import {ReferenceMedia, uploadReference} from './ReferenceMedia';
import type {ReferenceTrim} from './ReferenceTrimEditor';
import type {Job} from './main';
import {PlaybackMark} from './PlaybackMark';
import {RevealFileButton} from './RevealFileButton';
import {useEffect, useState} from 'react';
import {Download, Play, Settings2, Trash2} from 'lucide-react';
import {t} from './i18n';

export function useTtsReference() {
  const [file, setFile] = useDraftFile('TtsPanel.tsx:reference');
  const [value, onChange] = useState<ReferenceTrim | null>(null);
  return {file, select: (next: File | null) => { onChange(null); setFile(next); }, trim: {value, onChange}};
}

type Props = {
  api: (path: string, options?: RequestInit) => Promise<any>;
  online: boolean;
  configure: () => void;
  submitted: (job: Job) => void;
  media: (url: string, name: string, download?: boolean) => void;
  referenceInput: ReturnType<typeof useTtsReference>;
  jobs: Job[];
  onTrash?: (job: Job) => Promise<void>;
};

function TtsJobProgress({created, label}: {created: number; label: string}) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const elapsed = Math.max(0, Math.floor(now / 1000 - created));
  const time = Math.floor(elapsed / 60) + ':' + String(elapsed % 60).padStart(2, '0');
  return <div><progress aria-label={label}/><span className="muted">{t('已用时 {0}', time)}</span></div>;
}

export function TtsPanel({api, online, configure, submitted, media, referenceInput, jobs, onTrash}: Props) {
  const [model,setModel]=useDraft('TtsPanel.tsx:model', 'qwen3-tts');
  const [mode,setMode]=useDraft('TtsPanel.tsx:mode', 'preset');
  const [text,setText]=useDraft('TtsPanel.tsx:text', '');
  const [language,setLanguage]=useDraft('TtsPanel.tsx:language', 'Chinese');
  const [speaker,setSpeaker]=useDraft('TtsPanel.tsx:speaker', 'vivian');
  const [instruct,setInstruct]=useDraft('TtsPanel.tsx:instruct', '');
  const {file: reference, select: setReference, trim} = referenceInput;
  const [metadata, setMetadata] = useState<{file: File; seconds: number} | null>(null);
  const invalidDuration = !trim.value && metadata && metadata.file === reference && (metadata.seconds < 3 || metadata.seconds > 30);
  const [referenceText,setReferenceText]=useDraft('TtsPanel.tsx:referenceText', '');
  const [info,setInfo]=useState<any>(null);
  const [voices,setVoices]=useState<any[]>([]);
  const [operation,setOperation]=useState<'model' | 'generate' | null>(null);
  const busy = operation !== null;
  const [selectedId,setSelectedId]=useState('');
  const [trashTarget,setTrashTarget]=useState<Job | null>(null);
  const [trashing,setTrashing]=useState(false);
  const [trashError,setTrashError]=useState('');
  const ttsJobs = jobs.filter(job => job.service === 'tts');
  const selected = ttsJobs.find(job => job.id === selectedId) ?? ttsJobs[0];
  const pending = selected?.status === 'queued' || selected?.status === 'running';
  const statusLabels: Record<string, string> = {queued: t('排队中'), running: t('生成中'), succeeded: t('已完成'), failed: t('失败'), cancelled: t('已取消')};
  const [error,setError]=useState('');
  const [cfg,setCfg]=useDraft('TtsPanel.tsx:cfg', 4);
  const breeze=model==='breeze-tts2';
  useEffect(()=>{if(!online)return;let stopped=false;let running=false;async function poll(){if(running)return;running=true;try{const data=await api('/v1/tts/models');if(!stopped)setInfo(data);}catch(e){if(!stopped)setError(String(e));}finally{running=false;}}void poll();const timer=setInterval(poll,1500);api('/v1/voices').then(v=>{if(!stopped)setVoices(v);}).catch(e=>{if(!stopped)setError(String(e));});return()=>{stopped=true;clearInterval(timer);};},[online]);
  const current=info?.models?.find((m:any)=>m.id===model);
  const download=info?.download;
  const ready=current?.status==='ready';
  async function confirmTrash() {
    if (!trashTarget || !onTrash || trashing) return;
    setTrashing(true);
    setTrashError('');
    try {
      await onTrash(trashTarget);
      setTrashTarget(null);
    } catch (e) {
      setTrashError(String(e));
    } finally {
      setTrashing(false);
    }
  }
  async function action(fn:()=>Promise<void>, name:'model'|'generate'='model'){setOperation(name);setError('');try{await fn();}catch(e){setError(String(e));}finally{setOperation(null);}}
  async function generate(){await action(async()=>{
    let reference_upload_id;
    if(mode==='reference' && reference){reference_upload_id=await uploadReference(reference,api);}
    const range = reference_upload_id && trim.value ? {reference_range_ms: [trim.value.startMs, trim.value.endMs]} : {};
    const request={model,text,language,seed:42,...(reference_upload_id?{reference_upload_id,reference_text:referenceText,...range}:breeze?{}:{speaker}),...((breeze||mode==='preset')?{instruct}:{}),...(breeze?{cfg_scale:cfg}:{})};
    const job = await api('/v1/tts/generate?wait=false',{method:'POST',body:JSON.stringify(request)});
    setSelectedId(job.id);
    submitted(job);
  },'generate');}
  const resultFiles = selected?.result?.files ?? [];
  const trashButton = selected && onTrash && !pending && (
    <button type="button" className="icon-button tts-result-trash" title={t('删除语音生成记录')} aria-label={t('删除语音生成记录')}
      onClick={()=>{setTrashError('');setTrashTarget(selected);}}><Trash2 size={17}/></button>
  );
  return <div className="two-column"><section className="panel"><h2>{t('让文字说话')}</h2>
    <label>{t('语音模型')}<AutocompleteSelect value={model} onChange={e=>{setModel(e.target.value);setMode(e.target.value==='breeze-tts2'?'design':'preset');setLanguage('Chinese');setError('');}}><option value="qwen3-tts">Qwen3-TTS</option><option value="breeze-tts2">Breeze TTS 2</option></AutocompleteSelect></label>
    <label>{t('要朗读的文字')}<textarea rows={6} maxLength={2000} value={text} onChange={e=>setText(e.target.value)}/></label>
    <label>{t('语言')}<AutocompleteSelect value={language} onChange={e=>setLanguage(e.target.value)}>{(breeze?['Chinese','English','Auto']:['Chinese','English','Japanese','Korean','German','French','Russian','Portuguese','Spanish','Italian','Auto']).map(l=><option key={l} value={l}>{t(l)}</option>)}</AutocompleteSelect></label>
    <label>{t('目标音色')}<AutocompleteSelect value={mode} onChange={e=>setMode(e.target.value)}><option value={breeze?'design':'preset'}>{breeze?t('文字设计音色'):t('选择预设音色')}</option><option value="reference">{t('使用参考音频')}</option></AutocompleteSelect></label>
    {mode==='preset' && <label>{t('预设音色')}<AutocompleteSelect value={speaker} onChange={e=>setSpeaker(e.target.value)}>{voices.map(v=><option key={v.id} value={v.id}>{t(v.name)} · {t(v.description)}</option>)}</AutocompleteSelect></label>}
    {mode==='preset' && voices.find(v=>v.id===speaker)?.preview_url && <button className="button light voice-preview-button" onClick={()=>media(voices.find(v=>v.id===speaker).preview_url,speaker+'.wav')}><PlaybackMark source={voices.find(v=>v.id===speaker).preview_url} size={16} label={t('试听')}/></button>}
    {mode==='reference' && <><ReferenceMedia file={reference} onChange={setReference} disabled={busy} api={api} service="tts"
      trim={trim} onOriginalDuration={(file, seconds)=>setMetadata({file, seconds})}/>
      <p className="muted">{t('建议使用清晰、单人、无音乐的录音。')} 3–30 s</p>
      {invalidDuration && <p className="inline-note">{t(metadata.seconds > 30 ? '录音超过 30 秒，请裁剪参考音频。' : '录音不足 3 秒，请选择更长的参考音频。')}</p>}
      <label>{breeze?t('参考音频对应文字（必填）'):t('参考音频对应文字（可选）')}{trim.value && <span className="label-hint">{t('请填写所选片段的原文。')}</span>}<textarea value={referenceText} onChange={e=>setReferenceText(e.target.value)} rows={2}/></label></>}
    {(breeze||mode==='preset') && <label>{breeze?t('音色与表达指令'):t('表达方式（可选）')}<textarea rows={2} value={instruct} onChange={e=>setInstruct(e.target.value)} placeholder={t('例如：年轻温柔的女声，语速稍慢，带着笑意')}/></label>}
    {breeze && <label>{t('提示词引导系数')}<input type="number" min={0.1} max={20} step={0.1} value={cfg} onChange={e=>setCfg(Number(e.target.value))}/></label>}
    {error && <p role="alert" className="song-error">{error}</p>}
    {!ready && <p className="inline-note">{current?.message || t('服务尚未就绪')}</p>}
    <button className="button primary full" disabled={busy||!online||!ready||!text.trim()||(mode==='reference'&&(!reference||!!invalidDuration||(breeze&&!referenceText.trim())))||(breeze&&mode==='design'&&!instruct.trim())} onClick={generate}><Play size={16}/>{operation==='generate'?t('正在提交…'):t('生成语音')}</button>
  </section>
  <div className="tts-sidebar">
    <section className="panel"><h2>{breeze?'Breeze TTS 2':'Qwen3-TTS'}</h2><p>{breeze?t('支持中英文、文字设计音色、参考音色克隆及情绪指令。'):t('支持中文等 10 种语言。预设涵盖明亮女声、温柔女声、醇厚男声、方言及外语音色，也可上传参考录音克隆音色。')}</p>
    <p className="muted">{t('两个模型共用 TTS 运行环境，任务完成后释放显存。')}</p>
    {breeze && <><p className="inline-note">{t('Breeze 模型及本地输出仅限非商业用途。官方支持 Linux，Windows 兼容性仍需模型实测。')}</p><button className="button light" disabled={busy||!online||download?.status==='running'} onClick={()=>action(async()=>{const d=await api('/internal/tts/breeze/download',{method:'POST'});setInfo((old:any)=>({...old,download:d}));})}><Download size={16}/>{t('下载 Breeze 模型')}</button>
    {download?.status==='running' && <><progress max={download.total||1} value={download.downloaded}/><p className="muted">{download.file} · {(download.downloaded/1024**3).toFixed(2)} / {(download.total/1024**3).toFixed(2)} GB</p><button className="text-button" onClick={()=>action(async()=>{await api('/internal/tts/breeze/download',{method:'DELETE'});})}>{t('取消下载')}</button></>}
    {download?.status==='succeeded' && <p>{t('模型下载完成，路径已保存；请重启文字转语音服务使配置生效。')}</p>}
    {download?.status==='failed' && <p role="alert" className="song-error">{download.error}</p>}
    {download?.status==='cancelled' && <p>{t('下载已取消，可重新点击下载。')}</p>}
    <p className="muted">{t('从 Hugging Face 官方仓库下载；已完成且校验通过的文件会复用。')}</p></>}
    <button className="button light" onClick={configure}><Settings2 size={16}/>{t('配置模型')}</button>
    </section>
    {selected && <section className="panel tts-result" aria-label={t('语音生成结果')}>
      <div className="section-title"><h2>{t('语音生成结果')}</h2>
        <span role="status" className={'badge '+selected.status}>{statusLabels[selected.status] ?? selected.status}</span>
      </div>
      {ttsJobs.length > 1 && <label>{t('任务记录')}<AutocompleteSelect value={selected.id} onChange={e=>setSelectedId(e.target.value)}>
        {ttsJobs.map(job=><option key={job.id} value={job.id}>{new Date(job.created*1000).toLocaleTimeString()} · {String(job.request.text ?? '').slice(0,36)} · {statusLabels[job.status]}</option>)}
      </AutocompleteSelect></label>}
      <p className="muted tts-result-text">{String(selected.request.text ?? '')}</p>
      {pending && <TtsJobProgress created={selected.created} label={statusLabels[selected.status]}/>}
      {selected.error && <p role="alert" className="song-error">{selected.error}</p>}
      {resultFiles.map((file,index)=><div className="actions" key={file.url}>
        <span>{file.duration.toFixed(2)} s</span>
        <button type="button" className="button light" onClick={()=>media(file.url,String(selected.request.text ?? '').slice(0,40))}><PlaybackMark source={file.url} label={t('试听')}/></button>
        <button type="button" className="button light" onClick={()=>media(file.url,'speech-'+selected.id.slice(0,8)+'.wav',true)}><Download size={14}/>{t('下载')}</button>
        <div className="tts-result-file-tools">
          <RevealFileButton path={file.path} iconOnly/>
          {index === resultFiles.length - 1 && trashButton}
        </div>
      </div>)}
      {!resultFiles.length && trashButton && <div className="actions">{trashButton}</div>}
    </section>}
  </div>
  {trashTarget && <Dialog title={t('删除语音生成记录')} onClose={()=>{if(!trashing)setTrashTarget(null);}} footer={<>
    <button type="button" className="button light" autoFocus disabled={trashing} onClick={()=>setTrashTarget(null)}>{t('取消')}</button>
    <button type="button" className="button light song-delete-confirm" disabled={trashing} onClick={()=>void confirmTrash()}><Trash2 size={15}/>{t('放入回收站')}</button>
  </>}>
    <p>{t('将此任务的生成目录移入系统回收站，并从任务记录中移除？')}</p>
    <p className="tts-result-text">{String(trashTarget.request.text ?? '')}</p>
    {trashError && <p className="song-error" role="alert">{trashError}</p>}
  </Dialog>}</div>;
}
