import {vocalColorStyle,vocalTone} from './vocalParts';
import {Select} from '../../../packages/ui/src/Select';
import {useEffect,useMemo,useRef,useState,type CSSProperties,type RefObject} from 'react';
import {ChevronDown,Disc3,LocateFixed,RefreshCw} from 'lucide-react';
import {activeMobileLyric,lyricTextLines,mobileLyricLines,translationLanguageName,type MobileLyricData} from './mobileLyricTiming';

type Api=(path:string,options?:RequestInit)=>Promise<any>;
export function MobileLyrics({song,cover,audio,api,onClose,onOpenWorkspace}:{song:{job_id:string;index:number;title:string;duration:number;workspace:string;favorite:boolean};cover?:string;audio:RefObject<HTMLAudioElement|null>;api:Api;onClose:()=>void;onOpenWorkspace:()=>void}){
    const preferenceKey=`local-ai-mobile-translation:${encodeURIComponent(song.job_id)}:${song.index}`;
    function savedLanguage(){try{return localStorage.getItem(preferenceKey)||'';}catch{return '';}}
    const [data,setData]=useState<MobileLyricData|null>(null);
    const [error,setError]=useState('');
    const [attempt,setAttempt]=useState(0);
    const [time,setTime]=useState(0);
    const [following,setFollowing]=useState(true);
    const [resume,setResume]=useState(0);
    const [language,setLanguage]=useState(savedLanguage);
    const apiRef=useRef(api);apiRef.current=api;
    const viewport=useRef<HTMLDivElement>(null);
    const close=useRef<HTMLButtonElement>(null);
    const rows=useRef<(HTMLButtonElement|null)[]>([]);
    useEffect(()=>{
        const previous=document.activeElement as HTMLElement|null;
        const oldOverflow=document.body.style.overflow;document.body.style.overflow='hidden';
        close.current?.focus();
        const escape=(event:KeyboardEvent)=>{if(event.key==='Escape')onClose();};
        window.addEventListener('keydown',escape);
        return()=>{window.removeEventListener('keydown',escape);document.body.style.overflow=oldOverflow;if(previous?.isConnected)previous.focus();};
    },[onClose]);
    useEffect(()=>{
        const controller=new AbortController();setData(null);setError('');setFollowing(true);setTime(audio.current?.currentTime?audio.current.currentTime*1000:0);
        setLanguage(savedLanguage());
        apiRef.current(`/mobile/api/songs/${encodeURIComponent(song.job_id)}/${song.index}/lyrics`,{signal:controller.signal})
            .then(value=>{if(!controller.signal.aborted)setData(value);})
            .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:String(e));});
        return()=>controller.abort();
    },[song.job_id,song.index,attempt]);
    useEffect(()=>{
        const player=audio.current;if(!player)return;
        const update=()=>setTime(player.currentTime*1000);
        const events=['timeupdate','seeking','seeked','loadedmetadata','ended'] as const;
        events.forEach(event=>player.addEventListener(event,update));update();
        return()=>events.forEach(event=>player.removeEventListener(event,update));
    },[audio,song.job_id,song.index]);
    useEffect(()=>{const resize=()=>setResume(n=>n+1);window.addEventListener('resize',resize);return()=>window.removeEventListener('resize',resize);},[]);
    const lines=useMemo(()=>data?mobileLyricLines(data,song.duration):[],[data,song.duration]);
    const selected=data?.translations.find(item=>item.language===language)||data?.translations[0];
    const translated=useMemo(()=>lyricTextLines(selected?.lyrics||''),[selected?.lyrics]);
    const paired=translated.length>0&&translated.length===lines.length;
    const active=activeMobileLyric(lines,time);
    const timed=lines.some(line=>line.start_ms!==null);
    let scrollIndex=active;
    if(scrollIndex<0){for(let i=0;i<lines.length;i++)if(lines[i].start_ms!==null&&lines[i].start_ms!<=time)scrollIndex=i;}
    useEffect(()=>{
        const container=viewport.current,row=rows.current[scrollIndex];
        if(!following||!container||!row)return;
        const top=container.scrollTop+row.getBoundingClientRect().top-container.getBoundingClientRect().top-(container.clientHeight-row.clientHeight)/2;
        container.scrollTo({top:Math.max(0,top),behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
    },[scrollIndex,following,resume,paired,selected?.language]);
    function selectLanguage(value:string){setLanguage(value);try{localStorage.setItem(preferenceKey,value);}catch{}}
    return <section className="mobile-lyrics-panel" aria-label="歌曲歌词" style={{...vocalColorStyle(data?.vocal_colors),'--mobile-lyric-cover':cover?`url("${cover}")`:'none'} as CSSProperties}>
        <div className="mobile-lyrics-heading"><button className="mobile-lyrics-workspace" aria-label={'查看工作区歌曲：'+(song.workspace||'未分组')} onClick={onOpenWorkspace}>{song.workspace||'未分组'}</button><button ref={close} className="mobile-icon" aria-label="收起歌词" onClick={onClose}><ChevronDown/></button></div>
        <div className="mobile-lyrics-body"><div className="mobile-lyrics-record"><div className="mobile-lyrics-art">{cover?<img src={cover} alt={song.workspace+' 专辑封面'}/>:<Disc3 strokeWidth={.7}/>}</div><div className="mobile-lyrics-record-info"><h2>{song.title}</h2></div></div><div className="mobile-lyrics-reading">
        <div className="mobile-lyrics-tools"><label>{selected?'原文＋':''}<Select aria-label="歌词翻译" disabled={!data||!!error} value={selected?.language||''} onChange={e=>selectLanguage(e.target.value)}>{!data?<option value="">正在读取…</option>:data.translations.length?data.translations.map(item=><option key={item.language} value={item.language}>{translationLanguageName(item.language)}</option>):<option value="">仅原文</option>}</Select></label><button className={following?'following':''} aria-pressed={following} disabled={!timed} onClick={()=>{setFollowing(true);setResume(n=>n+1);}}><LocateFixed size={15}/>{following?'跟随播放':'回到当前歌词'}</button></div>
        {!data&&!error&&<p className="mobile-status" role="status">正在读取歌词…</p>}
        {error&&<div className="mobile-lyrics-notice" role="alert"><p>{error}</p><button onClick={()=>setAttempt(n=>n+1)}><RefreshCw size={15}/>重试</button></div>}
        {selected&&!paired&&translated.length>0&&<p className="mobile-lyrics-notice">译文行数与原文不同，已在原文下方单独显示。</p>}
        <div className="mobile-lyrics-scroll" ref={viewport} tabIndex={0} aria-label="歌词内容" onTouchStart={()=>setFollowing(false)} onWheel={()=>setFollowing(false)} onKeyDown={e=>{if(['ArrowUp','ArrowDown','PageUp','PageDown','Home','End'].includes(e.key))setFollowing(false);}}>
            {lines.map((line,index)=><button ref={node=>{rows.current[index]=node;}} key={index} data-vocal-tone={vocalTone(line.vocal_parts)} className={'mobile-lyric-line '+(active===index?'active':'')} aria-current={active===index?'true':undefined} disabled={line.start_ms===null} aria-label={line.start_ms===null?undefined:'跳转到歌词：'+line.text} onClick={()=>{if(audio.current&&line.start_ms!==null){audio.current.currentTime=line.start_ms/1000;setTime(line.start_ms);setFollowing(true);setResume(n=>n+1);}}}><span>{line.text}</span>{paired&&<small lang={selected?.language}>{translated[index]}</small>}</button>)}
            {selected&&!paired&&translated.length>0&&<div className="mobile-lyrics-unpaired" lang={selected.language}><h3>{translationLanguageName(selected.language)}译文</h3><p>{selected.lyrics}</p></div>}
            {data&&!lines.length&&!translated.length&&<div className="mobile-empty">暂无歌词，可能是纯音乐，或尚未保存歌词。</div>}
        </div></div></div>
    </section>;
}
