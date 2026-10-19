import {useEffect, useState} from 'react';
import {Copy, Play, X} from 'lucide-react';
import {t, locale} from './i18n';
import type {SongJob} from './MusicSongs';
import {SongTiming, songDuration} from './SongTiming';
import {PlaybackMark} from './PlaybackMark';
import {isCoverSong,type CoverSource} from './songOrigin';

export function SongDetails({job,index,title,sourceJob,onClose,onPlay,api,onPlaySource}: {
    job: SongJob;
    index: number;
    title: string;
    sourceJob?: SongJob;
    onClose: () => void;
    onPlay: () => void;
    api:(path:string)=>Promise<any>;
    onPlaySource:(url:string,title:string)=>void;
}) {
    const [copyStatus,setCopyStatus]=useState('');
    const [copyError,setCopyError]=useState(false);
    const isStem=job.request.operation==='separate';
    const isCover=isCoverSong(job,index);
    const [coverSource,setCoverSource]=useState<CoverSource|null>(null);
    const [sourceLoading,setSourceLoading]=useState(false);
    const [sourceError,setSourceError]=useState('');
    useEffect(()=>{
        if(!isCover)return;
        let cancelled=false;setSourceLoading(true);setSourceError('');
        api(`/v1/music/jobs/${job.id}/source`).then(source=>{if(!cancelled)setCoverSource(source);}).catch(error=>{if(!cancelled)setSourceError(String(error));}).finally(()=>{if(!cancelled)setSourceLoading(false);});
        return()=>{cancelled=true;};
    },[job.id,isCover]);
    const request=isStem ? sourceJob?.request || {} : job.request;
    const sourceIndex=isStem ? Number(job.request.source_audio_index) || 0 : index;
    const file=job.result?.files[index];
    const generatedFile=isStem ? sourceJob?.result?.files[sourceIndex] : file;
    const seed=generatedFile?.seed ?? (typeof request.seed==='number' ? request.seed+sourceIndex : undefined);
    const style=typeof request.style==='string' ? request.style : '';
    const lyrics=typeof request.lyrics==='string' ? request.lyrics : '';
    const plan=request.mode==='full' ? t('完整规划 · 旋律与和弦') : request.mode==='melody' ? t('仅旋律') : request.mode==='off' ? t('直接生成') : undefined;
    const voice=request.vocal_gender==='male' ? t('男声') : request.vocal_gender==='female' ? t('女声') : request.vocal_gender==='default' ? t('默认') : undefined;
    const parameters: [string,unknown][]=request.import_source==='suno-library'?[
        [t('来源工作区'),request.workspace],
        [t('分类'),Array.isArray(request.categories)?request.categories.join(', '):undefined],
        [t('纯音乐'),request.instrumental===true?t('是'):request.instrumental===false?t('否'):undefined],
    ]:[
        [t('随机种子'),seed],
        [t('乐谱规划'),plan],
        [t('人声偏好'),voice],
        [t('生成数量'),request.count],
        [t('采样步数'),request.steps],
        [t('引导系数 CFG'),request.cfg],
        [t('目标时长 / 分钟'),typeof request.max_duration==='number' ? Number((request.max_duration/60).toFixed(2)) : undefined],
        [t('LoRA 方案'),request.lora_provider==='none' ? t('不使用 LoRA · 基础模型') : request.lora_provider],
    ];
    if (request.acoustic_lora) parameters.push([t('声学 LoRA'),request.acoustic_lora],[t('声学 LoRA 权重'),request.acoustic_strength]);
    if (request.planner_lora) parameters.push([t('规划 LoRA'),request.planner_lora],[t('规划 LoRA 权重'),request.planner_strength]);
    async function copy(text:string) {
        try {
            await navigator.clipboard.writeText(text);
            setCopyError(false);
            setCopyStatus(t('已复制'));
        } catch {
            setCopyError(true);
            setCopyStatus(t('复制失败，请重试。'));
        }
    }
    return <section className="panel song-details-panel" aria-label={t('歌曲详情')} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();onClose();}}}>
        <div className="song-details-header"><h2>{t('歌曲详情')}</h2><button type="button" className="icon-button" title={t('关闭歌曲详情')} aria-label={t('关闭歌曲详情')} onClick={onClose}><X size={18}/></button></div>
        <div className="song-details-body">
            <h3 className="song-details-title">{title}</h3>
            {file?<div className="actions"><button type="button" className="button light" onClick={onPlay}><PlaybackMark source={file.url} label={t('播放')}/></button></div>:job.request.import_source==='suno-library'&&<div className="actions"><button type="button" className="button light" disabled><Play size={14}/>{t('播放')}</button><span className="muted">{t('未找到本地音频，无法播放或 Cover')}</span></div>}
            <SongTiming created={job.created} duration={songDuration(file?.duration,request.source_duration)} fileTime={request.source_time_kind==='file_modified'} className="song-details-meta"/>
            {(job.result?.model || sourceJob?.result?.model) && <p className="song-details-model">{job.result?.model || sourceJob?.result?.model}</p>}
            {request.import_source==='suno-library'&&<p className="muted">SUNO Library{file?' · '+t('音频引用原文件'): ' · '+t('仅歌曲信息')}</p>}
            {isStem && <p className="muted">{t('来源：{0}',String(job.request.source_title || ''))}</p>}
            {isCover&&<section className="song-details-section" aria-label={t('Cover 来源歌曲')}><h3>{t('Cover 来源歌曲')}</h3>
                {sourceLoading?<p className="muted">{t('正在加载…')}</p>:sourceError?<p className="song-error" role="alert">{sourceError}</p>:coverSource?<>
                    <p className="song-details-text">{coverSource.title||t('上传的参考音频')}</p>
                    {coverSource.group&&<p className="muted">{t('来源工作区')} · {coverSource.group}</p>}
                    {typeof coverSource.created==='number'&&<SongTiming created={coverSource.created} duration={coverSource.duration} fileTime={coverSource.time_kind==='file_modified'}/>}
                    {coverSource.model&&<p className="song-details-model">{coverSource.model}</p>}
                    {coverSource.kind==='upload'&&!coverSource.original_name_saved&&<p className="muted">{t('原始文件名未保存')}</p>}
                    {coverSource.url?<button type="button" className="button light" onClick={()=>onPlaySource(coverSource.url!,coverSource.title||t('上传的参考音频'))}><PlaybackMark source={coverSource.url} label={t('播放来源歌曲')}/></button>:coverSource.available===false&&<p className="muted">{t('来源歌曲已移除或音频不可用')}</p>}
                    {(coverSource.style||coverSource.lyrics)&&<details><summary>{t('来源提示词与歌词')}</summary>{coverSource.style&&<p className="song-details-text">{coverSource.style}</p>}{coverSource.lyrics&&<p className="song-details-text song-details-lyrics">{coverSource.lyrics}</p>}</details>}
                </>:<p className="muted">{t('未保存来源歌曲信息')}</p>}
            </section>}
            {copyStatus && <p className={copyError ? 'song-error' : 'muted'} role={copyError ? 'alert' : 'status'}>{copyStatus}</p>}
            <section className="song-details-section"><div className="song-details-section-heading"><h3>{t('提示词')}</h3><button type="button" className="icon-button" disabled={!style} title={t('复制提示词')} aria-label={t('复制提示词')} onClick={()=>copy(style)}><Copy size={16}/></button></div><p className={'song-details-text'+(!style?' muted':'')}>{style || t('未保存提示词')}</p></section>
            {typeof request.description_prompt==='string'&&request.description_prompt&&<section className="song-details-section"><div className="song-details-section-heading"><h3>{t('生成描述')}</h3><button type="button" className="icon-button" title={t('复制')} onClick={()=>copy(String(request.description_prompt))}><Copy size={16}/></button></div><p className="song-details-text">{request.description_prompt}</p></section>}
            <section className="song-details-section"><div className="song-details-section-heading"><h3>{t('歌词')}</h3><button type="button" className="icon-button" disabled={!lyrics} title={t('复制歌词')} aria-label={t('复制歌词')} onClick={()=>copy(lyrics)}><Copy size={16}/></button></div><p className={'song-details-text song-details-lyrics'+(!lyrics?' muted':'')}>{lyrics || t('未保存歌词')}</p></section>
            <section className="song-details-section"><h3>{t('生成参数')}</h3><dl className="song-details-parameters">{parameters.map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value===undefined || value===null || value==='' ? t('未保存') : String(value)}</dd></div>)}</dl></section>
        </div>
    </section>;
}
