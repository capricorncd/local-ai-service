import {useEffect, useRef, useState} from 'react';
import {Copy, Loader2, Pencil} from 'lucide-react';
import {t} from './i18n';

export function SongNotes({notes, disabled, save, copy, editRequest}: {
    notes: string;
    disabled: boolean;
    save: (notes: string) => Promise<void>;
    copy: (text: string) => Promise<void>;
    editRequest?: number;
}) {
    const [editing,setEditing]=useState(false);
    const [draft,setDraft]=useState(notes);
    const [busy,setBusy]=useState(false);
    const [error,setError]=useState('');
    const [saved,setSaved]=useState(false);
    const section=useRef<HTMLElement>(null);
    useEffect(()=>{
        if(editRequest===undefined)return;
        setDraft(notes);setError('');setSaved(false);setEditing(true);
        section.current?.scrollIntoView({block:'nearest'});
    },[editRequest]);
    async function submit() {
        if(busy || disabled)return;
        setBusy(true);setError('');setSaved(false);
        try {
            await save(draft);
            setEditing(false);setSaved(true);
        } catch(error) {
            setError(String(error));
        } finally {
            setBusy(false);
        }
    }
    return <section ref={section} className="song-details-section song-notes-section" aria-label={t('说明／备注')}>
        <div className="song-details-section-heading">
            <h3>{t('说明／备注')}</h3>
            <div className="song-lyrics-actions">
                {!editing&&<button type="button" className="icon-button" disabled={disabled} title={t('编辑说明／备注')} aria-label={t('编辑说明／备注')} onClick={()=>{setDraft(notes);setError('');setSaved(false);setEditing(true);}}><Pencil size={16}/></button>}
                <button type="button" className="icon-button" disabled={!notes} title={t('复制说明／备注')} aria-label={t('复制说明／备注')} onClick={()=>void copy(notes)}><Copy size={16}/></button>
            </div>
        </div>
        {editing?<form onSubmit={event=>{event.preventDefault();void submit();}}>
            <label>{t('说明／备注')}<textarea autoFocus rows={8} value={draft} disabled={busy} placeholder={t('记录歌曲说明、创作思路或其他备注，字数不限。')} onChange={event=>setDraft(event.target.value)}/></label>
            <div className="actions">
                <button type="submit" className="button primary" disabled={busy||disabled}>{busy&&<Loader2 className="spin" size={14}/>} {t('保存')}</button>
                <button type="button" className="button light" disabled={busy} onClick={()=>{setEditing(false);setError('');}}>{t('取消')}</button>
            </div>
        </form>:<p className={'song-details-text'+(!notes?' muted':'')}>{notes||t('暂无说明／备注')}</p>}
        {error&&<p className="song-error" role="alert">{error}</p>}
        {saved&&!editing&&<p className="muted" role="status">{t('说明／备注已保存')}</p>}
    </section>;
}
