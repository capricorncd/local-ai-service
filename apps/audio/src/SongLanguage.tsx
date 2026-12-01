import {Select} from '../../../packages/ui/src/Select';
import {useState} from 'react';
import {RefreshCw} from 'lucide-react';
import {songLanguageOptions} from './songLanguages';
export function SongLanguage({value,save,disabled}:{value:string;save:(language:string|null)=>Promise<void>;disabled:boolean}){
    const [busy,setBusy]=useState(false),[error,setError]=useState('');
    async function change(language:string|null){if(busy||disabled)return;setBusy(true);setError('');try{await save(language);}catch(e){setError(String(e));}finally{setBusy(false);}}
    return <section className="song-details-section song-language-section" aria-label="歌曲语言"><label>歌曲语言<div className="actions"><Select aria-label="设置歌曲语言" value={value||'und'} disabled={busy||disabled} onChange={e=>void change(e.target.value)}>{songLanguageOptions.map(([code,label])=><option key={code} value={code}>{label}</option>)}</Select><button className="icon-button" aria-label="按歌词重新识别语言" title="按歌词重新识别语言" disabled={busy||disabled} onClick={()=>void change(null)}><RefreshCw size={15}/></button></div></label>{error&&<p className="song-error" role="alert">{error}</p>}</section>;
}
