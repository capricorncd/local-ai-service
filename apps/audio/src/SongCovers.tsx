import {useContext,useEffect,useRef,useState} from 'react';
import {Check,Disc3,ImagePlus,Loader2,Trash2} from 'lucide-react';
import {InfoTip} from '../../../packages/ui/src/Dialog';
import {t} from './i18n';

import {MusicRevisionContext} from './MusicRevisionContext';

type Cover={id:string;name:string;url:string;is_selected:boolean;created:number};
type CoverList={covers:Cover[];selected_id:string|null;album_cover:string|null;effective_source:'song'|'album'|'none'};
type Api=(path:string,options?:RequestInit)=>Promise<any>;
export function SongCovers({jobId,index,api,disabled}:{jobId:string;index:number;api:Api;disabled:boolean}){
    const revision=useContext(MusicRevisionContext)?.covers;
    const [data,setData]=useState<CoverList|null>(null);
    const [images,setImages]=useState<Record<string,string>>({});
    const [error,setError]=useState('');
    const [busy,setBusy]=useState(false);
    const [attempt,setAttempt]=useState(0);
    const input=useRef<HTMLInputElement>(null);
    const apiRef=useRef(api);apiRef.current=api;
    const route=`/v1/music/jobs/${encodeURIComponent(jobId)}/songs/${index}/covers`;
    useEffect(()=>{setData(null);setImages({});},[route]);
    useEffect(()=>{let alive=true;setError('');apiRef.current(route).then(value=>{if(alive)setData(value);}).catch(e=>{if(alive)setError(String(e));});return()=>{alive=false;};},[route,attempt,revision]);
    useEffect(()=>{let alive=true;for(const item of data?.covers||[]){if(images[item.id])continue;apiRef.current(item.url).then(value=>{if(alive)setImages(old=>({...old,[item.id]:value.cover}));}).catch(e=>{if(alive)setError(String(e));});}return()=>{alive=false;};},[data]);
    async function mutate(path:string,options:RequestInit){if(busy||disabled)return;setBusy(true);setError('');try{setData(await apiRef.current(path,options));}catch(e){setError(String(e));}finally{setBusy(false);}}
    async function upload(file:File){
        if(busy||disabled)return;
        if(!['image/png','image/jpeg','image/webp'].includes(file.type)||!file.size||file.size>5*1024*1024){setError('请选择 PNG、JPEG 或 WebP 图片，最多 5 MB。');return;}
        setBusy(true);setError('');
        try{
            const uri=await new Promise<string>((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=()=>reject(reader.error);reader.readAsDataURL(file);});
            setData(await apiRef.current(route,{method:'POST',body:JSON.stringify({name:file.name.slice(0,200),cover_base64:uri.split(',')[1],cover_mime:file.type})}));
        }catch(e){setError(String(e));}finally{setBusy(false);}
    }
    return <section className="song-details-section song-covers-section" aria-label={t('歌曲封面')}>
        <div className="song-details-section-heading"><div className="song-cover-heading"><h3>{t('歌曲封面')}</h3><InfoTip label={t('封面说明')} text={t('未指定歌曲封面时，自动使用专辑封面。新增版本后点击「设为封面」。')}/></div><button className="icon-button" disabled={disabled||busy||!data} title="新增封面版本" aria-label="新增封面版本" onClick={()=>input.current?.click()}>{busy?<Loader2 className="spin" size={16}/>:<ImagePlus size={16}/>}</button><input ref={input} type="file" hidden accept="image/png,image/jpeg,image/webp" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(file)void upload(file);}}/></div>
        {!data&&!error&&<p className="muted" role="status">正在读取封面…</p>}
        {data&&<div className="song-cover-grid"><article className={'song-cover-version '+(!data.selected_id?'selected':'')}><div className="song-cover-picture">{data.album_cover?<img src={data.album_cover} alt="专辑封面"/>:<Disc3 size={38}/>}</div><strong>专辑封面</strong><button className="button light" disabled={disabled||busy||!data.selected_id} aria-pressed={!data.selected_id} onClick={()=>void mutate(route+'/selection',{method:'PUT',body:JSON.stringify({cover_id:null})})}>{!data.selected_id&&<Check size={13}/>}使用专辑封面</button></article>
        {(data.covers||[]).map(item=><article key={item.id} className={'song-cover-version '+(item.is_selected?'selected':'')}><div className="song-cover-picture">{images[item.id]?<img src={images[item.id]} alt={item.name}/>:<Disc3 size={38}/>}</div><strong title={item.name}>{item.name}</strong><div className="actions"><button className="button light" disabled={disabled||busy||item.is_selected} aria-pressed={item.is_selected} onClick={()=>void mutate(route+'/selection',{method:'PUT',body:JSON.stringify({cover_id:item.id})})}>{item.is_selected?<><Check size={13}/>当前封面</>:'设为封面'}</button><button className="icon-button" title="移除此封面版本" aria-label={'移除封面 '+item.name} disabled={disabled||busy} onClick={()=>void mutate(route+'/'+item.id,{method:'DELETE'})}><Trash2 size={14}/></button></div></article>)}</div>}
        {error&&<div><p className="song-error" role="alert">{error}</p>{!data&&<button className="button light" onClick={()=>setAttempt(n=>n+1)}>重试</button>}</div>}
    </section>;
}
