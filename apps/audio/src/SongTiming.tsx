import {t, locale} from './i18n';

export function songDuration(duration: number | undefined, fallback: unknown) {
    if (typeof duration==='number' && Number.isFinite(duration) && duration>0) return duration;
    if (typeof fallback==='number' && Number.isFinite(fallback) && fallback>0) return fallback;
    return duration!==undefined || fallback!==undefined ? 0 : undefined;
}

function formatDuration(seconds:number) {
    if (!Number.isFinite(seconds) || seconds<=0) return '—';
    const milliseconds=Math.round(seconds*1000);
    const minutes=Math.floor(milliseconds/60000);
    const remainder=Math.floor(milliseconds/1000)%60;
    return `${String(minutes).padStart(2,'0')}:${String(remainder).padStart(2,'0')}.${String(milliseconds%1000).padStart(3,'0')}`;
}

export function SongTiming({created,duration,className='',fileTime=false,showCreated=true}:{created:number;duration?:number;className?:string;fileTime?:boolean;showCreated?:boolean}) {
    const date=new Date(created*1000);
    return <div className={'song-timing '+className}>
        {showCreated&&<span className="song-created-meta"><span className="song-timing-label">{t(fileTime?'文件时间':'生成时间')}</span><time dateTime={Number.isFinite(date.getTime())?date.toISOString():undefined}>{date.toLocaleString(locale())}</time></span>}
        {duration!==undefined && <span className="song-duration-meta" aria-label={t('歌曲时长')}><strong>{formatDuration(duration)}</strong></span>}
    </div>;
}
