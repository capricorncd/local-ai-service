import {useContext, useEffect, useRef, useState} from 'react';
import {Pencil} from 'lucide-react';
import {Dialog} from '../../../packages/ui/src/Dialog';
import {Select} from '../../../packages/ui/src/Select';
import {ApiReadyContext} from './ApiReadyContext';
import {t} from './i18n';

type Api = (path: string, options?: RequestInit) => Promise<any>;
type Model = {id: number; name: string};
type Selection = {models: Model[]; model_id: number | null; original_id: number | null};
import {MusicRevisionContext} from './MusicRevisionContext';
const catalogPath = '/v1/music/generation-models';

export function normalizeModelVersion(name: string) {
  return name.replace(/V(?=[0-9])/g, 'v');
}

function useModelData<T>(api: Api, path: string, visible: boolean) {
  const online = useContext(ApiReadyContext);
  const revision = useContext(MusicRevisionContext)?.models;
  const latestApi = useRef(api);
  latestApi.current = api;
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(()=>{setData(null);},[path]);
  useEffect(() => {
    if (!visible || !online) return;
    const controller = new AbortController();
    setError('');
    latestApi.current(path, {signal: controller.signal})
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(reason => { if (!controller.signal.aborted) setError(String(reason)); });
    return () => controller.abort();
  }, [path, visible, online, attempt, revision]);
  return {data, setData, online, error, setError, retry: () => setAttempt(value => value + 1)};
}

export function SongGenerationModel({api, jobId, index, rawModel, importSource, disabled}: {
  api: Api; jobId: string; index: number; rawModel?: string; importSource: unknown; disabled: boolean;
}) {
  const path = `/v1/music/jobs/${encodeURIComponent(jobId)}/songs/${index}/generation-model`;
  const {data, setData, online, error, setError, retry} = useModelData<Selection>(api, path, true);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<number | null | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const fallback = normalizeModelVersion(rawModel?.trim() ?? '');
  const libraryLabel = typeof importSource === 'string' && importSource.endsWith('-library')
    ? importSource.replaceAll('-', ' ').toLowerCase() : undefined;
  const modelName = (data ? data.models.find(model => model.id === data.model_id)?.name
    : fallback && fallback.toLowerCase() !== 'imported audio' && fallback.toLowerCase() !== libraryLabel && fallback) || t('未设置');
  const selected = draft === undefined ? data?.model_id ?? null : draft;
  const canSave = data && online && !disabled && !saving && selected !== data.model_id;
  async function save() {
    if (!canSave) return;
    setError('');
    setSaving(true);
    try {
      setData(await api(path, {method: 'PUT', body: JSON.stringify({model_id: selected === data.original_id ? null : selected})}));
      setEditing(false);
    } catch (reason) { setError(String(reason)); }
    finally { setSaving(false); }
  }
  return <>
    <button type="button" className="song-detail-tag" aria-label={t('编辑模型') + ' · ' + modelName}
      aria-haspopup="dialog" title={modelName} disabled={!online || disabled} onClick={() => {
        setDraft(undefined);
        if (data) setError('');
        setEditing(true);
      }}>
      <span>{modelName}</span><Pencil size={12} aria-hidden="true"/>
    </button>
    {editing && <Dialog title={t('编辑模型')} onClose={() => {if (!saving) setEditing(false);}} footer={<>
      <button type="button" className="button light" disabled={saving} onClick={() => setEditing(false)}>{t('取消')}</button>
      <button type="button" className="button primary" disabled={!canSave} onClick={() => void save()}>{t('保存')}</button>
    </>}>
      {data ? <Select autoFocus aria-label={t('模型名称')} value={selected ?? ''} disabled={!online || disabled || saving}
        onChange={event => setDraft(event.currentTarget.value ? Number(event.currentTarget.value) : null)}>
        {data.original_id === null && <option value="">{t('未设置')}</option>}
        {data.models.map(model => <option key={model.id} value={model.id}>{model.name}</option>)}
      </Select> : !error && <span role="status">{t('正在加载…')}</span>}
      {error && <p className="song-error" role="alert">{error} {!data && <button type="button" onClick={retry}>{t('重试')}</button>}</p>}
    </Dialog>}
  </>;
}

export function GenerationModelSettings({api}: {api: Api}) {
  const [open, setOpen] = useState(false);
  const {data, setData, online, error, setError, retry} = useModelData<Model[]>(api, catalogPath, open);
  const [editing, setEditing] = useState<Model | null>(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const value = normalizeModelVersion(name.trim());
  const duplicate = data?.some(model => model.id !== editing?.id && model.name.toLowerCase() === value.toLowerCase());
  function reset() { setEditing(null); setName(''); }
  async function save() {
    if (!data || !value || duplicate || saving) return;
    setSaving(true);
    setError('');
    try {
      const saved: Model = await api(editing ? catalogPath + '/' + editing.id : catalogPath,
        {method: editing ? 'PATCH' : 'POST', body: JSON.stringify({name: value})});
      setData([...data.filter(model => model.id !== saved.id), saved].sort((a,b) => a.name.localeCompare(b.name)));
      reset();
    } catch (reason) { setError(String(reason)); }
    finally { setSaving(false); }
  }
  return <details className="panel settings-panel vocal-preset-settings" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>{t('生成模型')}</summary>
    <form className="vocal-preset-form" onSubmit={event => {event.preventDefault(); void save();}}>
      <input ref={input} aria-label={t('模型名称')} placeholder={t('模型名称')} maxLength={300}
        disabled={!online || saving} value={name} aria-invalid={!!duplicate} onChange={e => setName(e.currentTarget.value)}/>
      <button type="submit" className="button light" disabled={!online || !data || saving || !value || duplicate || value === editing?.name}>{editing ? t('保存') : t('添加模型')}</button>
      {editing && <button type="button" className="button light" disabled={saving} onClick={reset}>{t('取消')}</button>}
      {duplicate && <small role="alert">{t('模型名称已存在')}</small>}
    </form>
    {error && <p role="alert" className="song-error">{error} {!data && <button type="button" onClick={retry}>{t('重试')}</button>}</p>}
    <ul>{data?.map(model => <li key={model.id}><span>{model.name}</span>
      <button type="button" className="icon-button" disabled={!online || saving} aria-label={t('编辑「{0}」', model.name)} title={t('编辑「{0}」', model.name)}
        onClick={() => {setEditing(model); setName(model.name); setError(''); input.current?.focus();}}><Pencil size={15}/></button>
    </li>)}</ul>
  </details>;
}
