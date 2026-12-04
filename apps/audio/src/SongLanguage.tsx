import {useState} from 'react';
import {Pencil} from 'lucide-react';
import {Dialog} from '../../../packages/ui/src/Dialog';
import {Select} from '../../../packages/ui/src/Select';
import {songLanguageName, songLanguageOptions} from './songLanguages';
import {t} from './i18n';

export function SongLanguage({value, save, disabled}: {
    value: string; save: (language: string | null) => Promise<void>; disabled: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [draft, setDraft] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const language = value || 'und';
    const name = t(songLanguageName(language));
    const canSave = !busy && !disabled && draft !== language;
    async function saveDraft() {
        if (!canSave) return;
        setBusy(true);
        setError('');
        try { await save(draft || null); setOpen(false); }
        catch (reason) { setError(String(reason)); }
        finally { setBusy(false); }
    }
    return <>
        <button type="button" className="song-detail-tag" aria-label={t('设置歌曲语言') + ' · ' + name}
            aria-haspopup="dialog" aria-expanded={open} title={name} disabled={disabled}
            onClick={() => {setDraft(language); setError(''); setOpen(true);}}>
            <span>{name}</span><Pencil size={12} aria-hidden="true"/>
        </button>
        {open && <Dialog title={t('设置歌曲语言')} onClose={() => {if (!busy) setOpen(false);}} footer={<>
            <button type="button" className="button light" disabled={busy} onClick={() => setOpen(false)}>{t('取消')}</button>
            <button type="button" className="button primary" disabled={!canSave} onClick={() => void saveDraft()}>{t('保存')}</button>
        </>}>
            <Select autoFocus aria-label={t('设置歌曲语言')} value={draft} disabled={busy || disabled}
                onChange={e => setDraft(e.currentTarget.value)}>
                <option value="">{t('按歌词重新识别语言')}</option>
                {songLanguageOptions.map(([code,label]) => <option key={code} value={code}>{t(label)}</option>)}
            </Select>
            {error && <p className="song-error" role="alert">{error}</p>}
        </Dialog>}
    </>;
}
