import {createContext, useContext, useState, type ReactNode} from 'react';
import {ArrowDown, ArrowUp, Pencil, Trash2} from 'lucide-react';
import {t} from './i18n';
import {useDraft} from './useDraft';

const defaults = [
  '清唱', '轻声吟唱', '激情演唱', '气声演唱', '假声演唱', '高音渐强', '尾音渐弱',
  '低声独白', '节奏说唱', '齐唱', '多声部和声', '领唱与合唱呼应',
  '男唱前半句女唱后半句', '女唱前半句男唱后半句',
  '钢琴独奏', '木吉他分解和弦', '弦乐渐强', '鼓点渐入', '副歌全乐队进入', '伴奏停顿',
];

const PresetsContext = createContext<ReturnType<typeof useDraft<string[]>> | null>(null);

export function VocalNotePresetsProvider({children}: {children: ReactNode}) {
  const presets = useDraft('karaoke-vocal-note-presets', defaults, value =>
    Array.isArray(value) && value.every(note => typeof note === 'string' && note.trim()) &&
    new Set(value).size === value.length);
  return <PresetsContext.Provider value={presets}>{children}</PresetsContext.Provider>;
}

export function useVocalNotePresets() {
  const presets = useContext(PresetsContext);
  if (!presets) throw new Error('Missing VocalNotePresetsProvider');
  return presets;
}

function PresetForm({presets, initial = '', onSave, onCancel}: {
  presets: string[]; initial?: string; onSave: (value: string) => void; onCancel?: () => void;
}) {
  const [text, setText] = useState(initial);
  const value = text.trim();
  const duplicate = presets.some(note => note !== initial && note.toLowerCase() === value.toLowerCase());
  const canSave = value !== '' && value !== initial && !duplicate;
  const label = onCancel ? t('编辑预设') : t('添加预设');
  return <form className="vocal-preset-form" onSubmit={event => {
    event.preventDefault();
    if (canSave) { onSave(value); setText(''); }
  }}>
    <input aria-label={label} placeholder={t('输入预设内容')} autoFocus={!!onCancel}
      value={text} onChange={event => setText(event.currentTarget.value)} aria-invalid={duplicate}/>
    <button className="button light" type="submit" disabled={!canSave}>{onCancel ? t('保存') : label}</button>
    {onCancel && <button className="button light" type="button" onClick={onCancel}>{t('取消')}</button>}
    {duplicate && <small role="alert">{t('该预设已存在')}</small>}
  </form>;
}

export function VocalNotePresetSettings() {
  const [presets, setPresets] = useVocalNotePresets();
  const [editing, setEditing] = useState<string | null>(null);
  function move(index: number, offset: number) {
    const next = presets.slice();
    [next[index], next[index + offset]] = [next[index + offset], next[index]];
    setPresets(next);
  }
  return <details className="panel settings-panel vocal-preset-settings">
    <summary>{t('演绎说明预设')}</summary>
    <PresetForm presets={presets} onSave={note => setPresets([...presets, note])}/>
    <ul aria-label={t('演绎说明预设')}>
      {presets.map((note, index) => <li key={note}>
        {editing === note ? <PresetForm presets={presets} initial={note} onCancel={() => setEditing(null)}
          onSave={value => { setPresets(presets.map(item => item === note ? value : item)); setEditing(null); }}/> : <>
          <span>{note}</span>
          <button type="button" className="icon-button" aria-label={t('上移「{0}」', note)} title={t('上移「{0}」', note)}
            disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={16}/></button>
          <button type="button" className="icon-button" aria-label={t('下移「{0}」', note)} title={t('下移「{0}」', note)}
            disabled={index === presets.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16}/></button>
          <button type="button" className="icon-button" aria-label={t('编辑「{0}」', note)} title={t('编辑「{0}」', note)}
            onClick={() => setEditing(note)}><Pencil size={15}/></button>
          <button type="button" className="icon-button" aria-label={t('删除「{0}」', note)} title={t('删除「{0}」', note)}
            onClick={() => setPresets(presets.filter(item => item !== note))}><Trash2 size={15}/></button>
        </>}
      </li>)}
    </ul>
  </details>;
}
