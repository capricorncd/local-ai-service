import {useId, useState, type ReactNode} from 'react';
import {Save} from 'lucide-react';
import {Dialog} from '../../../packages/ui/src/Dialog';
import {t} from './i18n';
import {DEFAULT_VOCAL_COLORS, type VocalColors} from './vocalParts';

type Props = {
  title: string;
  children: ReactNode;
  footer: ReactNode;
  onClose: () => void;
  showLyricSettings: boolean;
  colors?: VocalColors;
  saveDisabled: boolean;
  onSaveColors: (colors: VocalColors) => Promise<void>;
};

export function ServiceConfigDialog({title, children, footer, onClose, showLyricSettings,
  colors = DEFAULT_VOCAL_COLORS, saveDisabled, onSaveColors}: Props) {
  const id = useId();
  const [tab, setTab] = useState<'service' | 'settings'>('service');
  const [draft, setDraft] = useState<VocalColors | null>(null);
  const current = draft ?? colors;
  const changed = current.male !== colors.male || current.female !== colors.female;
  if (!showLyricSettings) return <Dialog title={title} onClose={onClose} footer={footer}>{children}</Dialog>;
  const settings = tab === 'settings';
  return <Dialog title={title} onClose={onClose} footer={settings
    ? <button type="button" className="button primary" disabled={saveDisabled || !changed}
        onClick={() => onSaveColors(current)}><Save size={15}/>{t('保存配置')}</button>
    : footer}>
    <div className="collection-header-tabs service-config-tabs" role="tablist" aria-label={title}>
      {(['service', 'settings'] as const).map((name, i) => <button type="button" role="tab" key={name}
        id={id + name} aria-selected={tab === name} aria-controls={id + 'panel'} tabIndex={tab === name ? 0 : -1}
        onClick={() => setTab(name)} onKeyDown={event => {
          if (!['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'service' : event.key === 'End' ? 'settings' : i ? 'service' : 'settings';
          setTab(next);
          document.getElementById(id + next)?.focus();
        }}>{name === 'service' ? t('服务配置') : t('设置')}</button>)}
    </div>
    <div role="tabpanel" id={id + 'panel'} aria-labelledby={id + tab}>
      {settings ? <fieldset className="vocal-color-settings">
        <legend>{t('声部歌词颜色')}</legend>
        {(['female', 'male'] as const).map(part => <div className="vocal-color-row" key={part}>
          <label htmlFor={id + part}>{part === 'female' ? t('女声') : t('男声')}</label>
          <input id={id + part} type="color" value={current[part]} onChange={event => setDraft({...current,[part]:event.currentTarget.value})}/>
          <output htmlFor={id + part}>{current[part].toUpperCase()}</output>
        </div>)}
        <p className="muted">{t('未设置声部时，歌词跟随主题色。')}</p>
        <button type="button" className="button light" onClick={() => setDraft(DEFAULT_VOCAL_COLORS)}
          disabled={current.female === DEFAULT_VOCAL_COLORS.female && current.male === DEFAULT_VOCAL_COLORS.male}>{t('恢复默认颜色')}</button>
      </fieldset> : children}
    </div>
  </Dialog>;
}
