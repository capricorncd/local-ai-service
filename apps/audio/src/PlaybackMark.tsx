import {createContext, useContext} from 'react';
import {Play, Loader2} from 'lucide-react';
import {recordingSource} from './playbackQueue';
import {t} from './i18n';

export const PlaybackContext = createContext<string|null>(null);

export const PlaybackLoadingContext = createContext<string|null>(null);

// Includes imported songs, which live outside the recent generation job list.
export const PlaybackHistoryContext = createContext<ReadonlySet<string>>(new Set());

export function PlaybackMark({source, label, size=14, recording=false}: {source:string;label?:string;size?:number;recording?:boolean}) {
  const loading=useContext(PlaybackLoadingContext)===source;
  const playing=useContext(PlaybackContext);
  const active=(recording&&playing?recordingSource(playing):playing)===source;
  const text=loading?label:active?t('播放中'):label;
  return <><span className="playback-mark-icon" style={{width:Math.max(size,16),height:Math.max(size,16)}} title={loading?t('正在加载音频…'):undefined} aria-label={loading?t('正在加载音频…'):undefined}>{loading ? <Loader2 size={size} className="spin"/> : active ? <span className="playing-wave" role="img" aria-label={t('播放中')} title={t('播放中')}><i/><i/><i/><i/></span> : <Play size={size}/>}</span>{label !== undefined && <span className="playback-mark-label"><span aria-hidden="true" className="playback-mark-reserve">{label}</span><span aria-hidden="true" className="playback-mark-reserve">{t('播放中')}</span><span>{text}</span></span>}</>;
}
