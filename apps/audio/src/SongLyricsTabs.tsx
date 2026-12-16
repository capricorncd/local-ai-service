import {useContext, useEffect, useId, useRef, useState} from 'react';
import {AutocompleteSelect, Dialog} from '@local-ai/ui';
import {Copy, Loader2, Pencil, Plus, Trash2} from 'lucide-react';
import {locale, t} from './i18n';
import {notifyLyricsChanged} from './songLyricsText';

type Api = (path: string, options?: RequestInit) => Promise<any>;
type Translation = {language: string; lyrics: string; created: number; updated: number};
export type TranslationRequest = {id: number; kind: 'add' | 'edit'};
type Action = {kind: 'add' | 'edit' | 'delete'; translation?: Translation};
import {MusicRevisionContext} from './MusicRevisionContext';

const languages = ['zh-cn', 'zh-tw', 'en', 'ja', 'ko', 'fr', 'de', 'es', 'it', 'pt', 'ru', 'ar', 'th', 'vi', 'id', 'ms', 'hi', 'nl', 'pl', 'tr', 'uk'];

function languageName(code: string) {
    try {
        const displayCode = code === 'zh-cn' ? 'zh-Hans' : code === 'zh-tw' ? 'zh-Hant' : code;
        return new Intl.DisplayNames([locale()], {type: 'language'}).of(Intl.getCanonicalLocales(displayCode)[0]) || code;
    } catch {
        return code;
    }
}

export function SongLyricsTabs({jobId, index, lyrics, api, onCopy, translationRequest}: {
    jobId: string; index: number; lyrics: string; api: Api; onCopy: (text: string) => Promise<void>; translationRequest?: TranslationRequest;
}) {
    const id = useId();
    const revision=useContext(MusicRevisionContext)?.lyrics;
    const sectionRef = useRef<HTMLElement>(null);
    const handledRequest = useRef<number | undefined>(undefined);
    const [notice, setNotice] = useState('');
    const [translations, setTranslations] = useState<Translation[]>([]);
    const [active, setActive] = useState('');
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [attempt, setAttempt] = useState(0);
    const [action, setAction] = useState<Action | null>(null);
    const [editOriginal,setEditOriginal]=useState(false);
    const [original,setOriginal]=useState(lyrics);
    useEffect(()=>setOriginal(lyrics),[lyrics,jobId,index]);
    const apiRef = useRef(api);
    apiRef.current = api;
    const route = '/v1/music/jobs/' + encodeURIComponent(jobId) + '/songs/' + index + '/lyric-translations';
    useEffect(()=>{
        setLoading(true);setTranslations([]);setActive('');setAction(null);setNotice('');
    },[route]);
    useEffect(() => {
        const controller = new AbortController();
        setError('');
        apiRef.current(route, {signal: controller.signal}).then(data => {
            if (controller.signal.aborted)return;
            setTranslations(data.translations);
            setActive(current=>data.translations.some((item:Translation)=>item.language===current)?current:'');
        }).catch(error => {
            if (!controller.signal.aborted) setError(String(error));
        }).finally(() => {
            if (!controller.signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, [route, attempt, revision]);
    useEffect(() => {
        if (!translationRequest || handledRequest.current === translationRequest.id || loading || error) return;
        handledRequest.current = translationRequest.id;
        sectionRef.current?.scrollIntoView({block: 'nearest'});
        setNotice('');
        if (translationRequest.kind === 'add') setAction({kind: 'add'});
        else if (translations.length) {
            const translation = translations.find(item => item.language === active) || translations[0];
            setActive(translation.language);
            setAction({kind: 'edit', translation});
        } else {
            setNotice(t('尚未添加翻译，请先添加。'));
            sectionRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
        }
    }, [translationRequest?.id, loading, error, translations]);
    const selected = translations.find(item => item.language === active);
    const text = selected?.lyrics ?? original;
    const tabs = [{language: '', label: t('原文')}, ...translations.map(item => ({language: item.language, label: languageName(item.language)}))];
    return <section ref={sectionRef} className="song-details-section song-lyrics-section" aria-label={t('歌词')} onKeyDown={event => {
        if (event.key === 'Escape' && (event.target as HTMLElement).closest('dialog')) event.stopPropagation();
    }}>
        <div className="song-details-section-heading">
            <h3>{t('歌词')}</h3>
            <div className="song-lyrics-actions">
                <button type="button" className="icon-button" title={t('添加翻译')} aria-label={t('添加翻译')} disabled={loading || !!error} onClick={() => setAction({kind: 'add'})}><Plus size={16}/></button>
                <button type="button" className="icon-button" disabled={!text} title={t('复制歌词')} aria-label={t('复制歌词')} onClick={() => void onCopy(text)}><Copy size={16}/></button>
            </div>
        </div>
        {notice && <p className="muted" role="status">{notice}</p>}
        <div className="song-lyrics-tabs" role="tablist" aria-label={t('歌词语言')}>
            {tabs.map((tab, index) => <button key={tab.language} type="button" role="tab" id={id + '-' + tab.language} aria-controls={id + '-panel'} aria-selected={active === tab.language} tabIndex={active === tab.language ? 0 : -1} onClick={() => setActive(tab.language)} onKeyDown={event => {
                let next = index;
                if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
                else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
                else if (event.key === 'Home') next = 0;
                else if (event.key === 'End') next = tabs.length - 1;
                else return;
                event.preventDefault();
                setActive(tabs[next].language);
                const target = event.currentTarget.closest('.song-lyrics-tabs')?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next];
                target?.focus(); target?.scrollIntoView({block: 'nearest', inline: 'nearest'});
            }}>{tab.label}</button>)}
        </div>
        {loading && <p className="muted" role="status">{t('正在加载翻译…')}</p>}
        {error && <div className="song-lyrics-error"><p className="song-error" role="alert">{error}</p><button type="button" className="button light" onClick={() => setAttempt(value => value + 1)}>{t('重试')}</button></div>}
        <div className="song-lyrics-panel" role="tabpanel" id={id + '-panel'} aria-labelledby={id + '-' + active} tabIndex={0}>
            <div className="song-lyrics-panel-actions">
                {selected ? <>
                    <button type="button" title={t('修改翻译')} aria-label={t('修改翻译') + ' ' + languageName(selected.language)} onClick={() => {
                        setNotice(''); setAction({kind: 'edit', translation: selected});
                    }}><Pencil size={14}/></button>
                    <button type="button" title={t('删除翻译')} aria-label={t('删除翻译') + ' ' + languageName(selected.language)} onClick={() => {
                        setNotice(''); setAction({kind: 'delete', translation: selected});
                    }}><Trash2 size={14}/></button>
                </> : <button type="button" title={t('编辑原歌词')} aria-label={t('编辑原歌词')} onClick={() => setEditOriginal(true)}><Pencil size={14}/></button>}
            </div>
            <p lang={selected?.language} className={'song-details-text song-details-lyrics' + (!text ? ' muted' : '')}>{text || t('未保存歌词')}</p>
        </div>
        {editOriginal&&<OriginalLyricsDialog api={api} route={'/v1/music/jobs/'+encodeURIComponent(jobId)+'/songs/'+index+'/lyrics/text'} onClose={()=>setEditOriginal(false)} onSaved={value=>{
            setOriginal(value);setEditOriginal(false);notifyLyricsChanged(jobId);
        }}/>}
        {action && <TranslationDialog action={action} translations={translations} route={route} api={api} onClose={() => setAction(null)} onSaved={value => {
            setTranslations(current => current.some(item => item.language === value.language) ? current.map(item => item.language === value.language ? value : item) : [...current, value]);
            setActive(value.language); setAction(null);
        }} onDeleted={language => {
            setTranslations(current => current.filter(item => item.language !== language));
            setActive(''); setAction(null);
        }}/>}
    </section>;
}

function OriginalLyricsDialog({api,route,onClose,onSaved}:{api:Api;route:string;onClose:()=>void;onSaved:(value:string)=>void}){
    const [source,setSource]=useState<{lyrics:string;sha256:string}|null>(null);
    const [text,setText]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
    const apiRef=useRef(api);apiRef.current=api;
    useEffect(()=>{
        const controller=new AbortController();
        apiRef.current(route,{signal:controller.signal}).then(value=>{
            if(!controller.signal.aborted){setSource(value);setText(value.lyrics);}
        }).catch(error=>{if(!controller.signal.aborted)setError(String(error));});
        return ()=>controller.abort();
    },[route]);
    async function save(){
        if(!source||busy)return;
        setBusy(true);setError('');
        try{
            const result=await api(route,{method:'PUT',body:JSON.stringify({lyrics:text,expected_lyrics_sha256:source.sha256,recording_only:true})});
            onSaved(result.lyrics);
        }catch(error){setError(String(error));setBusy(false);}
    }
    return <Dialog wide title={t('编辑原歌词')} onClose={()=>{if(!busy)onClose();}} footer={<>
        <button type="button" className="button light" disabled={busy} onClick={onClose}>{t('取消')}</button>
        <button type="button" className="button primary" disabled={busy||!source||!text.trim()||text===source.lyrics} onClick={()=>void save()}>{t('保存')}</button>
    </>}>
        {error&&<p className="song-error" role="alert">{error}</p>}
        {!source&&!error&&<p role="status">{t('正在加载…')}</p>}
        {source&&<label className="song-translation-form">{t('原歌词')}<textarea autoFocus rows={16} maxLength={20000} disabled={busy} value={text} onChange={event=>setText(event.target.value)}/></label>}
    </Dialog>;
}

function TranslationDialog({action, translations, route, api, onClose, onSaved, onDeleted}: {
    action: Action; translations: Translation[]; route: string; api: Api; onClose: () => void;
    onSaved: (value: Translation) => void; onDeleted: (language: string) => void;
}) {
    const [language, setLanguage] = useState(action.translation?.language || [locale().toLowerCase(), ...languages].find(code => !translations.some(item => item.language === code)) || '');
    const [lyrics, setLyrics] = useState(action.translation?.lyrics || '');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const working = useRef(false);
    const formId = useId();
    const deleting = action.kind === 'delete';
    const title = deleting ? t('删除翻译') : action.kind === 'add' ? t('添加翻译') : t('编辑翻译');
    const choices = [...new Set([...languages, ...translations.map(item => item.language)])];
    async function submit() {
        if (working.current || !language || (!deleting && !lyrics.trim())) return;
        working.current = true; setBusy(true); setError('');
        try {
            const result = await api(route + (action.kind === 'add' ? '' : '/' + encodeURIComponent(language)), {
                method: deleting ? 'DELETE' : action.kind === 'add' ? 'POST' : 'PUT',
                ...(!deleting ? {body: JSON.stringify(action.kind === 'add' ? {language, lyrics} : {lyrics})} : {}),
            });
            if (deleting) onDeleted(language); else onSaved(result);
        } catch (error) {
            setError(String(error));
        } finally {
            working.current = false; setBusy(false);
        }
    }
    return <Dialog wide={!deleting} title={title} onClose={() => {if (!working.current) onClose();}} footer={<>
        <button type="button" className="button light" disabled={busy} onClick={onClose}>{t('取消')}</button>
        <button type="submit" form={formId} className={'button ' + (deleting ? 'light song-delete-confirm' : 'primary')} disabled={busy || !language || (!deleting && !lyrics.trim())}>{busy && <Loader2 size={14} className="spin"/>}{deleting ? t('确认删除') : t('保存')}</button>
    </>}>
        <form id={formId} className="song-translation-form" onSubmit={event => {event.preventDefault(); void submit();}}>
            {error && <p className="song-error" role="alert">{error}</p>}
            {deleting ? <p>{t('确认删除「{0}」歌词翻译？', languageName(language))}</p> : <>
                <label>{t('翻译语言')}<AutocompleteSelect aria-label={t('翻译语言')} value={language} disabled={busy || action.kind === 'edit'} onChange={event => setLanguage(event.target.value)}>
                    <option value="">{t('请选择语言')}</option>
                    {choices.map(code => <option key={code} value={code} disabled={action.kind === 'add' && translations.some(item => item.language === code)}>{languageName(code)}</option>)}
                </AutocompleteSelect></label>
                <label>{t('翻译歌词')}<textarea autoFocus rows={16} value={lyrics} maxLength={20000} disabled={busy} required onChange={event => setLyrics(event.target.value)} placeholder={t('粘贴或输入歌词翻译')}/></label>
            </>}
        </form>
    </Dialog>;
}
