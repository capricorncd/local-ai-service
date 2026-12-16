import {InfoTip} from './InfoTip';
import {ApiReadyContext} from './ApiReadyContext';
import {useContext, useEffect, useRef, useState} from 'react';
import {Scissors, Upload, X} from 'lucide-react';
import {t} from './i18n';
import {ReferenceTrimEditor, type TrimControl} from './ReferenceTrimEditor';

type Api = (path: string, options?: RequestInit) => Promise<any>;
const uploads = new WeakMap<File, Promise<string>>();
export function uploadReference(file: File, api: Api) {
  let pending = uploads.get(file);
  if (!pending) {
    const body = new FormData(); body.append('file', file);
    pending = api('/v1/uploads', {method: 'POST', body}).then(r => r.upload_id as string);
    uploads.set(file, pending);
    pending.catch(() => uploads.delete(file));
  }
  return pending;
}

export function ReferenceMedia({file, onChange, disabled = false, api, service, label, help, trim, onOriginalDuration}: {
  file: File|null; onChange: (file: File|null) => void; disabled?: boolean;
  api: Api; service: 'music'|'tts'|'vc'|'auk'|'denoise'|'separation'|'lyrics'|'asr'; label?: string; help?: string;
  trim?: TrimControl; onOriginalDuration?: (file: File, seconds: number) => void;
}) {
  const apiReady = useContext(ApiReadyContext);
  const video = !!file && /\.(mp4|mov|mkv|webm|avi)$/i.test(file.name);
  const canPreview = !video || apiReady;
  const [retry,setRetry] = useState(0);
  const [dragging,setDragging] = useState(false);
  const [error,setError] = useState('');
  const [originalPreview,setOriginalPreview] = useState<{file: File; audio: Blob; url: string} | null>(null);
  const preview = originalPreview && originalPreview.file === file ? originalPreview.url : '';
  const [editing,setEditing] = useState(false);
  const [trimUrl,setTrimUrl] = useState('');
  const clip = trim?.value;
  const player = useRef<HTMLAudioElement>(null);
  useEffect(() => {
    const url = clip ? URL.createObjectURL(clip.audio) : '';
    setTrimUrl(url);
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [clip]);
  const [loading,setLoading] = useState(false);
  const apiRef = useRef(api); apiRef.current = api;
  useEffect(() => {
    let cancelled = false, url = '';
    setOriginalPreview(null); setEditing(false); setError(''); setLoading(!!file && canPreview);
    if (file && canPreview) (async () => {
      try {
        let audio: Blob = file;
        if (/\.(mp4|mov|mkv|webm|avi)$/i.test(file.name)) {
          const id = await uploadReference(file, apiRef.current);
          if (cancelled) return;
          const result = await apiRef.current(`/v1/uploads/${encodeURIComponent(id)}/audio-preview?service=${service}`, {method:'POST'});
          if (cancelled) return;
          const bytes = Uint8Array.from(atob(result.audio_base64), c => c.charCodeAt(0));
          audio = new Blob([bytes], {type:'audio/wav'});
        }
        url = URL.createObjectURL(audio);
        if (!cancelled) setOriginalPreview({file, audio, url});
      } catch (e) { if (!cancelled) setError(String(e)); }
      finally { if (!cancelled) setLoading(false); }
    })();
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [file,service,canPreview,retry]);
  function choose(files: FileList|null) {
    setDragging(false);
    if (disabled || !files?.length) return;
    if (files.length !== 1) {setError('一次请选择一个音频或视频文件'); return;}
    const next = files[0];
    if (!/\.(wav|mp3|flac|ogg|m4a|aac|opus|mp4|mov|mkv|webm|avi)$/i.test(next.name)) {setError('请选择支持的音频或视频文件'); return;}
    if (!next.size || next.size > 512*1024*1024) {setError('文件须非空且不超过 512 MB'); return;}
    setError(''); onChange(next);
  }
  return <section className="music-reference" aria-label={label||t('参考音频或视频')}>
    {label&&<p className="muted">{label}</p>}
    <label className={`dropzone ${dragging?'dragging':''}`} onDragOver={e=>{e.preventDefault();e.dataTransfer.dropEffect=disabled?'none':'copy';if(!disabled)setDragging(true);}} onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDragging(false);}} onDrop={e=>{e.preventDefault();e.stopPropagation();choose(e.dataTransfer.files);}}>
      <input type="file" accept=".wav,.mp3,.flac,.ogg,.m4a,.aac,.opus,.mp4,.mov,.mkv,.webm,.avi" aria-label={label||t('参考音频或视频')} disabled={disabled} onChange={e=>{choose(e.target.files);e.target.value='';}}/>
      <Upload size={22}/><strong>{file?.name || t('拖入音频或视频，或点击上传')}</strong>
      {file && <p>{`${(file.size/1024/1024).toFixed(1)} MB`}</p>}
    </label>
    {file && !canPreview && <p role="status">{t('等待 API 连接，连接后将自动准备预览。')}</p>}
    {loading && <p role="status">{t('正在准备音频预览…')}</p>}
    {file && <div className="reference-preview">
      {(clip ? trimUrl : preview) && <audio ref={player} key={clip ? trimUrl : preview} controls src={clip ? trimUrl : preview}
        onLoadedMetadata={e=>{if(!clip)onOriginalDuration?.(file,e.currentTarget.duration);}}
        onError={()=>setError('音频预览失败，可尝试其他格式')}/>}
      {trim && <button type="button" className="text-button" disabled={disabled || !preview} onClick={()=>{player.current?.pause();setEditing(true);}}><Scissors size={14}/>{t('裁剪参考音频')}</button>}
      {trim && clip && <><span>{t('选区')} {(clip.startMs/1000).toFixed(3)}–{(clip.endMs/1000).toFixed(3)} s</span>
        <button type="button" className="text-button" disabled={disabled} onClick={()=>trim.onChange(null)}>{t('使用完整音频')}</button></>}
      <button type="button" className="text-button" disabled={disabled} onClick={()=>onChange(null)}><X size={14}/>{t('移除参考音频')}</button>
    </div>}
    {trim && editing && preview && originalPreview && <ReferenceTrimEditor source={originalPreview.audio} sourceUrl={preview} value={clip ?? null} onClose={()=>setEditing(false)}
      onApply={value=>{trim.onChange(value);setEditing(false);}}/>}
    <span className="reference-info"><InfoTip text={['WAV / MP3 / FLAC / OGG / M4A / AAC / OPUS / MP4 / MOV / MKV / WEBM / AVI · ≤ 512 MB', trim ? t('视频使用第一条音轨，可在前 15 分钟内选取参考片段。') : service === 'music' && file && /\.(mp4|mov|mkv|webm|avi)$/i.test(file.name) ? t('最多试听 15 分钟，上传文件未截断；生成歌谱与歌曲改编使用完整音轨，最长 15 分钟。') : t('视频仅使用第一条音轨，最多试听 15 分钟；正式处理仍使用原文件及模型的时长限制。'), help].filter(Boolean).join('\n\n')}/></span>
    {error && <><p role="alert" className="song-error">{t(error)}</p>{file && <button type="button" className="button light" disabled={loading || !canPreview} onClick={()=>setRetry(value=>value+1)}>{t('重试预览')}</button>}</>}
  </section>;
}
