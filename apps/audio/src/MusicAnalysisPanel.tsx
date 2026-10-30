import {useEffect, useMemo, useRef, useState} from 'react';
import {AutocompleteSelect, Dialog} from '@local-ai/ui';
import {Activity, Download, Loader2, Play, Plus, RefreshCw, Save, Square, Trash2} from 'lucide-react';
import {ReferenceMedia, uploadReference} from './ReferenceMedia';
import {useDraft, useDraftFile} from './useDraft';
import {t} from './i18n';
import type {SongJob} from './MusicSongs';
import './MusicAnalysisPanel.css';

export type AnalysisTarget = {job: SongJob; index: number; title: string; requestId: number};
type Kind = 'beat'|'downbeat'|'drum_hit'|'instrument'|'vocal'|'lyric'|'tempo'|'section'|'note';
type Event = {id:string;kind:Kind;label:string;start_ms:number;end_ms:number;duration_ms?:number;source:string;
    score:number|null;confirmed:boolean;note:string;value?:number|null};
type Timeline = {schema_version:number;title:string;duration_ms:number;revision:number;review_status:string;
    tempo:{bpm:number|null;candidates:number[];source:string;stability:number|null};events:Event[];
    waveform_peaks:number[];warnings:string[];stages:Record<string,string>};
type AnalysisJob = {id:string;status:string;created:number;error:string|null;title?:string;
    result?:{files:{url:string}[]};request?:Record<string,unknown>};
type Analysis = {job:AnalysisJob|null;timeline:Timeline|null;revision:number;stale:boolean};
type Props = {api:(path:string,options?:RequestInit)=>Promise<any>;base:string;online:boolean;
    target:AnalysisTarget|null;media:(url:string,name:string,download?:boolean)=>Promise<any>};
const kinds:Kind[] = ['instrument','vocal','lyric','beat','downbeat','drum_hit','tempo','section','note'];
const labels:Record<Kind,string> = {beat:'节拍',downbeat:'重拍',drum_hit:'鼓点',instrument:'乐器',vocal:'人声',lyric:'歌词',tempo:'局部 BPM',section:'段落',note:'备注'};
const color:Record<Kind,string> = {beat:'#78939f',downbeat:'#a879df',drum_hit:'#de9870',instrument:'#59a6c9',vocal:'#d290ae',lyric:'#73b89b',tempo:'#a5a079',section:'#9b8dcc',note:'#9babb5'};
export function analysisTime(ms:number){const v=Math.max(0,Math.round(ms));return `${String(Math.floor(v/60000)).padStart(2,'0')}:${String(Math.floor(v/1000)%60).padStart(2,'0')}.${String(v%1000).padStart(3,'0')}`;}
const pending = (job:AnalysisJob|null|undefined) => !!job&&['queued','running'].includes(job.status);

export function MusicAnalysisPanel({api,base,online,target,media}:Props){
    const [file,setFile]=useDraftFile('analysis:file');
    const [selected,setSelected]=useDraft('analysis:selected','');
    const [history,setHistory]=useState<AnalysisJob[]>([]);
    const [data,setData]=useState<Analysis|null>(null);
    const [timeline,setTimeline]=useState<Timeline|null>(null);
    const [dirty,setDirty]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState(''),[message,setMessage]=useState('');
    const [drums,setDrums]=useState(true),[instruments,setInstruments]=useState(true);
    const [threshold,setThreshold]=useState(.25),[source,setSource]=useState('');
    const [filter,setFilter]=useState('*'),[onlyReview,setOnlyReview]=useState(false),[search,setSearch]=useState('');
    const [selectedEvent,setSelectedEvent]=useState(''),[cursor,setCursor]=useState(0),[zoom,setZoom]=useState(1),[page,setPage]=useState(0);
    const [discard,setDiscard]=useState<(()=>void)|null>(null);
    const audio=useRef<HTMLAudioElement>(null),scroll=useRef<HTMLDivElement>(null),segmentEnd=useRef<number|null>(null);
    const apiRef=useRef(api);apiRef.current=api;
    const dirtyRef=useRef(dirty);dirtyRef.current=dirty;
    const consumedTarget=useRef<number|null>(null),requestSequence=useRef(0);
    const running=pending(data?.job),duration=timeline?.duration_ms||1;
    const current=timeline?.events.find(e=>e.id===selectedEvent);
    const disabled=!!busy||running||!!data?.stale;

    function guard(action:()=>void){if(dirtyRef.current)setDiscard(()=>action);else action();}
    function change(update:(previous:Timeline)=>Timeline){setTimeline(previous=>previous?update(previous):previous);setDirty(true);setMessage('');}
    function editEvent(id:string,patch:Partial<Event>){change(previous=>({...previous,events:previous.events.map(e=>e.id===id?{...e,...patch}:e)}));}
    async function refresh(){setHistory(await apiRef.current('/v1/music/analysis'));}
    useEffect(()=>{if(!online)return;void refresh().catch(e=>setError(String(e)));},[online]);
    useEffect(()=>{
        const open=(e:globalThis.Event)=>{const id=(e as CustomEvent<string>).detail;if(id){localStorage.removeItem('analysis-job');guard(()=>setSelected(id));}};
        window.addEventListener('open-music-analysis',open);
        const id=localStorage.getItem('analysis-job');if(id){localStorage.removeItem('analysis-job');guard(()=>setSelected(id));}
        return()=>window.removeEventListener('open-music-analysis',open);
    },[]);
    useEffect(()=>{
        if(!selected||!online){setData(null);setTimeline(null);return;}
        let alive=true,timer:ReturnType<typeof setTimeout>;
        const sequence=++requestSequence.current;
        setError('');setData(null);setTimeline(null);setSource('');setDirty(false);setCursor(0);setSelectedEvent('');
        const load=async()=>{try{
            const result:Analysis=await apiRef.current(`/v1/music/analysis/${selected}`);
            if(!alive||sequence!==requestSequence.current)return;
            setData(result);
            if(result.timeline&&!dirtyRef.current)setTimeline(result.timeline);
            if(pending(result.job))timer=setTimeout(()=>void load(),1500);
            else void refresh().catch(e=>{if(alive)setError(String(e));});
        }catch(e){if(alive)setError(String(e));}};
        void load();return()=>{alive=false;clearTimeout(timer);};
    },[selected,online]);
    // Playback uses authenticated, file-scoped tickets and the complete analyzed audio.
    useEffect(()=>{
        const url=data?.job?.result?.files[0]?.url;if(!url)return;
        let alive=true;
        void apiRef.current('/v1/playback',{method:'POST',body:JSON.stringify({source:url})})
            .then(ticket=>{if(alive)setSource(base+ticket.url);}).catch(e=>{if(alive)setError(String(e));});
        return()=>{alive=false;};
    },[data?.job?.id,data?.job?.status,base]);
    useEffect(()=>{
        const before=(e:BeforeUnloadEvent)=>{if(dirtyRef.current){e.preventDefault();e.returnValue='';}};
        window.addEventListener('beforeunload',before);return()=>window.removeEventListener('beforeunload',before);
    },[]);
    useEffect(()=>{
        if(!target||!online||consumedTarget.current===target.requestId)return;
        consumedTarget.current=target.requestId;
        guard(()=>{void startSong(target);});
    },[target,online]);
    async function startSong(song:AnalysisTarget,force=false){
        setBusy('analyze');setError('');setMessage('');
        try{
            const job=await apiRef.current(`/v1/music/jobs/${song.job.id}/songs/${song.index}/analysis`,{
                method:'POST',body:JSON.stringify({force,separate_drums:drums,detect_instruments:instruments,event_threshold:threshold})});
            setDirty(false);dirtyRef.current=false;
            if(selected===job.id){const result=await apiRef.current(`/v1/music/analysis/${job.id}`);setData(result);setTimeline(result.timeline);}
            setSelected(job.id);await refresh();
        }catch(e){setError(String(e));}finally{setBusy('');}
    }
    async function startUpload(){
        if(!file||busy)return;
        setBusy('upload');setError('');setMessage('');
        try{
            const upload_id=await uploadReference(file,apiRef.current);
            const job=await apiRef.current('/v1/music/analyze',{method:'POST',body:JSON.stringify({upload_id,title:file.name,
                separate_drums:drums,detect_instruments:instruments,event_threshold:threshold})});
            setDirty(false);dirtyRef.current=false;setSelected(job.id);await refresh();
        }catch(e){setError(String(e));}finally{setBusy('');}
    }
    async function rerun(){
        const req=data?.job?.request;if(!req)return;
        setBusy('analyze');setError('');
        try{
            const sourceId=String(req.source_job_id||'');
            const options={separate_drums:drums,detect_instruments:instruments,event_threshold:threshold};
            const job=sourceId.startsWith('upload:')?
                await apiRef.current('/v1/music/analyze',{method:'POST',body:JSON.stringify({...options,upload_id:sourceId.slice(7),title:timeline?.title||''})}):
                await apiRef.current(`/v1/music/jobs/${sourceId}/songs/${req.source_audio_index}/analysis`,{method:'POST',body:JSON.stringify({...options,force:true})});
            setDirty(false);dirtyRef.current=false;setSelected(job.id);await refresh();
        }catch(e){setError(String(e));}finally{setBusy('');}
    }
    async function save(){
        if(!timeline||!data?.job||disabled)return;
        setBusy('save');setError('');setMessage('');
        try{
            const result:Analysis=await apiRef.current(`/v1/music/analysis/${data.job.id}/timeline`,{method:'PUT',
                body:JSON.stringify({revision:data.revision,bpm:timeline.tempo.bpm,events:timeline.events})});
            setData(result);setTimeline(result.timeline);setDirty(false);setMessage(t('时间轴已保存'));
        }catch(e){setError(String(e));}finally{setBusy('');}
    }
    function seek(ms:number,play=false,end:number|null=null){
        segmentEnd.current=end;setCursor(ms);
        if(audio.current){audio.current.currentTime=ms/1000;if(play)void audio.current.play().catch(e=>setError(String(e)));}
    }
    const filtered=useMemo(()=>timeline?.events.filter(e=>(filter==='*'||e.kind===filter)&&(!onlyReview||!e.confirmed)&&
        `${e.label} ${e.note}`.toLowerCase().includes(search.toLowerCase())).sort((a,b)=>a.start_ms-b.start_ms)||[],[timeline,filter,onlyReview,search]);
    const lanes=useMemo(()=>[...new Set(filtered.map(e=>`${e.kind}\t${e.label}`))],[filtered]);
    const width=Math.max(760,duration/1000*8*zoom);
    const pages=Math.max(1,Math.ceil(filtered.length/50)),activePage=Math.min(page,pages-1);
    const wave=timeline?.waveform_peaks.map((v,i,all)=>`${(i/all.length*width).toFixed(1)},${(26-v*23).toFixed(1)}`).join(' ')||'';
    function chooseEvent(e:Event){setSelectedEvent(e.id);seek(e.start_ms);}
    function add(){
        const id=crypto.randomUUID(),start=Math.min(Math.round(cursor),duration-1);
        change(previous=>({...previous,events:[...previous.events,{id,kind:'note',label:t('新事件'),start_ms:start,
            end_ms:Math.min(duration,start+1000),source:'manual',score:null,confirmed:false,note:''}]}));setSelectedEvent(id);setFilter('*');setOnlyReview(false);setSearch('');
    }
    return <div className="analysis-page">
        <section className="panel analysis-input">
            <div className="section-title"><h2>{t('音乐分析')}</h2><Activity size={18}/></div>
            <p className="muted">{t('提取 BPM、节拍、鼓点、乐器及人声候选，试听校正后用于分镜设计。')}</p>
            <ReferenceMedia file={file} onChange={setFile} disabled={!!busy} api={api} service="music" label={t('上传待分析音频')}/>
            <label className="analysis-check"><input type="checkbox" checked={drums} onChange={e=>setDrums(e.target.checked)} disabled={!!busy}/>{t('分离鼓分轨并检测鼓点')}</label>
            <label className="analysis-check"><input type="checkbox" checked={instruments} onChange={e=>setInstruments(e.target.checked)} disabled={!!busy}/>{t('检测乐器及男女声候选')}</label>
            <label>{t('事件检测阈值')}<input type="number" step=".05" min=".05" max=".95" value={threshold} onChange={e=>setThreshold(Number(e.target.value))}/></label>
            <p className="muted">{t('首次运行下载分析模型。最长 15 分钟；模型逐个加载，分析与生成共用任务队列。')}</p>
            <button className="button primary full" disabled={!file||!online||!!busy||threshold<.05||threshold>.95} onClick={()=>guard(()=>void startUpload())}>
                {busy==='upload'?<Loader2 size={16} className="spin"/>:<Activity size={16}/>}{t('开始自动分析')}
            </button>
            <div className="section-title analysis-history-heading"><h3>{t('分析记录')}</h3><button className="icon-button" aria-label={t('刷新')} disabled={!online||!!busy} onClick={()=>void refresh().catch(e=>setError(String(e)))}><RefreshCw size={15}/></button></div>
            <div className="analysis-history">{history.map(job=><button key={job.id} className={job.id===selected?'selected':''} disabled={!!busy} onClick={()=>guard(()=>setSelected(job.id))}>
                <strong>{job.title||job.id.slice(0,8)}</strong><span>{new Date(job.created*1000).toLocaleString()} · {t(job.status==='succeeded'?'已完成':job.status==='failed'?'失败':job.status==='cancelled'?'已取消':job.status==='running'?'处理中':'排队中')}</span>
            </button>)}</div>
        </section>
        <section className="panel analysis-results">
            <div className="section-title"><h2>{timeline?.title||t('音乐时间轴')}</h2><span className="muted">{dirty?t('未保存'):timeline?`${t('版本')} ${data?.revision}`:''}</span></div>
            {error&&<p role="alert" className="song-error">{error}</p>}{message&&<p role="status">{message}</p>}
            {data?.stale&&<p role="alert" className="inline-warning">{t('源音频已变化，当前时间轴仅供历史参考，请重新分析。')}</p>}
            {running&&<div className="inline-note analysis-pending"><Loader2 size={18} className="spin"/>{t(data?.job?.status==='queued'?'排队中':'正在分析音频，完成后将显示时间轴')}<button className="button light" disabled={!!busy} onClick={async()=>{try{await apiRef.current(`/v1/jobs/${data!.job!.id}`,{method:'DELETE'});setData(await apiRef.current(`/v1/music/analysis/${selected}`));await refresh();}catch(e){setError(String(e));}}}><Square size={14}/>{t('取消任务')}</button></div>}
            {data?.job?.error&&<p role="alert" className="song-error">{data.job.error}</p>}
            {data?.job&&!running&&<div className="actions"><button className="button light" disabled={!!busy||!online} onClick={()=>guard(()=>void rerun())}><RefreshCw size={14}/>{t('重新分析并保留旧版本')}</button></div>}
            {timeline?<>
                {Object.values(timeline.stages).includes('failed')&&<p className="inline-warning" role="alert">{t('部分分析未完成，请展开分析说明，检查失败原因后重试。')}</p>}
                <div className="analysis-summary"><label>BPM<input type="number" min="20" max="400" step=".01" value={timeline.tempo.bpm??''} disabled={disabled} onChange={e=>change(v=>({...v,tempo:{...v.tempo,bpm:e.target.value?Number(e.target.value):null}}))}/></label>
                    <span>{t('候选')}：{timeline.tempo.candidates.join(' / ')||'—'} · {timeline.tempo.source}</span>
                    <span>{analysisTime(duration)} · {timeline.events.length} {t('事件')}</span>
                </div>
                <details className="analysis-warnings"><summary>{t('分析说明与待确认项')} ({timeline.warnings.length})</summary>{timeline.warnings.map((w,i)=><p key={i}>{w}</p>)}</details>
                <audio ref={audio} src={source||undefined} controls onError={()=>setError(t('音频播放失败，请重新加载时间轴'))} onTimeUpdate={e=>{
                    const ms=e.currentTarget.currentTime*1000;setCursor(ms);
                    if(segmentEnd.current!==null&&ms>=segmentEnd.current){const end=segmentEnd.current;segmentEnd.current=null;e.currentTarget.pause();e.currentTarget.currentTime=end/1000;setCursor(end);}
                }}/>
                <div className="analysis-toolbar"><label>{t('定位（秒）')}<input type="number" min="0" max={duration/1000} step=".001" value={Number((cursor/1000).toFixed(3))} onChange={e=>seek(Math.min(duration,Math.max(0,Number(e.target.value)*1000)))}/></label>
                    <label>{t('缩放')}<input type="range" min="1" max="8" step=".5" value={zoom} onChange={e=>setZoom(Number(e.target.value))}/></label>
                    <button className="button light" disabled={!source} onClick={()=>seek(cursor,true)}><Play size={14}/>{t('从定位处试听')}</button>
                </div>
                <div className="analysis-filters"><AutocompleteSelect aria-label={t('事件类型')} value={filter} onChange={e=>{setFilter(e.target.value);setPage(0);}}><option value="*">{t('全部事件')}</option>{kinds.map(k=><option key={k} value={k}>{t(labels[k])}</option>)}</AutocompleteSelect>
                    <input aria-label={t('搜索事件')} placeholder={t('搜索事件')} value={search} onChange={e=>{setSearch(e.target.value);setPage(0);}}/>
                    <label className="analysis-check"><input type="checkbox" checked={onlyReview} onChange={e=>{setOnlyReview(e.target.checked);setPage(0);}}/>{t('只看待确认')}</label>
                </div>
                <div className="analysis-timeline" ref={scroll} role="region" aria-label={t('音乐事件时间轴')}>
                    <div className="analysis-timeline-inner" style={{width:width+150}}>
                        <div className="analysis-wave-row"><span>{analysisTime(cursor)}</span><svg viewBox={`0 0 ${width} 54`} style={{width}} aria-hidden="true" onClick={e=>{const rect=e.currentTarget.getBoundingClientRect();seek((e.clientX-rect.left)/rect.width*duration);}}><polyline points={wave} fill="none" stroke="currentColor" strokeWidth="1"/><line x1={cursor/duration*width} x2={cursor/duration*width} y1="0" y2="54" stroke="#ecb66b"/></svg></div>
                        <div className="analysis-ruler" style={{marginLeft:150,width}}>{Array.from({length:Math.ceil(duration/10000)},(_,i)=><span key={i} style={{left:i*10000/duration*width}}>{analysisTime(i*10000)}</span>)}</div>
                        {lanes.map(lane=>{const [kind,label]=lane.split('\t');return <div key={lane} className="analysis-lane"><span title={label}>{t(label)}</span><div className="analysis-lane-track" style={{width}} onClick={e=>{if(e.target===e.currentTarget){const rect=e.currentTarget.getBoundingClientRect();seek((e.clientX-rect.left)/width*duration);}}}>
                            {filtered.filter(e=>`${e.kind}\t${e.label}`===lane).map(e=><button type="button" key={e.id} className={'analysis-event '+(e.id===selectedEvent?'active':'')+(e.confirmed?' confirmed':'')} style={{left:e.start_ms/duration*width,width:Math.max(3,(e.end_ms-e.start_ms)/duration*width),background:color[kind as Kind]}}
                                title={`${e.label} · ${analysisTime(e.start_ms)}–${analysisTime(e.end_ms)}`} aria-label={`${e.label} ${analysisTime(e.start_ms)}`} onClick={()=>chooseEvent(e)}/>) }
                            <div className="analysis-playhead" style={{left:cursor/duration*width}}/>
                        </div></div>;})}
                    </div>
                </div>
                <div className="analysis-toolbar"><button className="button light" disabled={disabled} onClick={add}><Plus size={14}/>{t('添加事件')}</button>
                    <button className="button primary" disabled={disabled||!dirty||!online} onClick={()=>void save()}><Save size={14}/>{t('保存时间轴')}</button>
                    {(['json','txt'] as const).map(format=><button className="button light" key={format} disabled={dirty||!!busy||!online} onClick={()=>void media(`/v1/music/analysis/${selected}/export?format=${format}`,`music-analysis.${format}`,true).catch(e=>setError(String(e)))}><Download size={14}/>{format.toUpperCase()}</button>)}
                    <span className="muted">{t('导出保存后的版本；原始分析和历次修改均保留。')}</span>
                </div>
                {current&&<fieldset className="analysis-inspector" disabled={disabled}><legend>{t('修改事件')}</legend>
                    <label>{t('事件类型')}<AutocompleteSelect value={current.kind} onChange={e=>editEvent(current.id,{kind:e.target.value as Kind})}>{kinds.map(k=><option key={k} value={k}>{t(labels[k])}</option>)}</AutocompleteSelect></label>
                    <label>{t('名称')}<input maxLength={1000} value={current.label} onChange={e=>editEvent(current.id,{label:e.target.value})}/></label>
                    <label>{t('开始（秒）')}<input type="number" min="0" max={duration/1000} step=".001" value={current.start_ms/1000} onChange={e=>{const value=Math.round(Number(e.target.value)*1000);editEvent(current.id,{start_ms:value,...(current.end_ms===current.start_ms?{end_ms:value}:{})});}}/></label>
                    <label>{t('结束（秒）')}<input type="number" min="0" max={duration/1000} step=".001" value={current.end_ms/1000} onChange={e=>editEvent(current.id,{end_ms:Math.round(Number(e.target.value)*1000)})}/></label>
                    <label>{t('备注')}<input maxLength={2000} value={current.note} onChange={e=>editEvent(current.id,{note:e.target.value})}/></label>
                    {current.kind==='tempo'&&<label>BPM<input type="number" min="20" max="400" step=".01" value={current.value??''} onChange={e=>editEvent(current.id,{value:Number(e.target.value),label:`${e.target.value} BPM`})}/></label>}
                    <label className="analysis-check"><input type="checkbox" checked={current.confirmed} onChange={e=>editEvent(current.id,{confirmed:e.target.checked})}/>{t('已确认')}</label>
                    <div className="actions"><button type="button" className="button light" disabled={!source} onClick={()=>seek(current.start_ms,true,current.end_ms>current.start_ms?current.end_ms:Math.min(duration,current.start_ms+1500))}><Play size={14}/>{t('试听此事件')}</button>
                        <button type="button" className="button light" onClick={()=>{change(v=>({...v,events:v.events.filter(e=>e.id!==current.id)}));setSelectedEvent('');}}><Trash2 size={14}/>{t('删除事件')}</button></div>
                    <span className="muted">{current.source} · {t('持续')} {((current.end_ms-current.start_ms)/1000).toFixed(3)}s {current.score!==null?`· ${t('模型分数')} ${current.score.toFixed(3)}`:''}</span>
                </fieldset>}
                <div className="analysis-table-wrap"><table className="analysis-table"><thead><tr><th>{t('类型')}</th><th>{t('名称')}</th><th>{t('开始')}</th><th>{t('结束')}</th><th>{t('持续')}</th><th>{t('状态')}</th></tr></thead><tbody>
                    {filtered.slice(activePage*50,activePage*50+50).map(e=><tr key={e.id} className={e.id===selectedEvent?'selected':''}><td>{t(labels[e.kind])}</td><td><button className="text-button" onClick={()=>chooseEvent(e)}>{t(e.label)}</button></td><td>{analysisTime(e.start_ms)}</td><td>{analysisTime(e.end_ms)}</td><td>{((e.end_ms-e.start_ms)/1000).toFixed(3)}s</td><td>{t(e.confirmed?'已确认':'待确认')}</td></tr>)}
                </tbody></table></div>
                <div className="pagination"><button disabled={activePage===0} onClick={()=>setPage(activePage-1)}>{t('上一页')}</button><span>{activePage+1} / {pages} · {filtered.length}</span><button disabled={activePage+1>=pages} onClick={()=>setPage(activePage+1)}>{t('下一页')}</button></div>
            </>:!running&&<div className="empty tall"><Activity size={36}/><p>{t('上传音频，或从歌曲更多菜单进入自动分析。')}</p></div>}
        </section>
        {discard&&<Dialog title={t('有未保存的时间轴修改')} onClose={()=>setDiscard(null)} footer={<><button className="button light" onClick={()=>setDiscard(null)}>{t('继续编辑')}</button><button className="button primary" onClick={()=>{const action=discard;setDiscard(null);setDirty(false);dirtyRef.current=false;action();}}>{t('放弃修改并继续')}</button></>}><p>{t('切换或重新分析前，请保存当前修改。')}</p></Dialog>}
    </div>;
}
