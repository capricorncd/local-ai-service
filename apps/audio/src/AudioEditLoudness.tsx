import {useEffect, useRef, useState} from 'react';
import {Dialog} from '@local-ai/ui';
import {t} from './i18n';
import type {EditState} from './audioEditTimeline';

type Levels = {integrated_lufs: number | null; true_peak_dbtp: number | null};
type Comparison = {original: Levels; edited: Levels};

export function AudioEditLoudness({api, endpoint, revision, edit, onClose}: {
 api: (path: string, options: RequestInit) => Promise<Comparison>;
 endpoint: string; revision: string; edit: EditState; onClose: () => void;
}) {
 const [comparison, setComparison] = useState<Comparison | null>(null);
 const [error, setError] = useState('');
 const apiRef = useRef(api);
 apiRef.current = api;
 useEffect(() => {
  const controller = new AbortController();
  const body = {revision, clips: edit.clips, fade_in: edit.fadeIn, fade_out: edit.fadeOut, gain_db: edit.gain};
  apiRef.current(endpoint + '/loudness', {method: 'POST', body: JSON.stringify(body), signal: controller.signal})
   .then(result => {if (!controller.signal.aborted) setComparison(result);})
   .catch(reason => {if (!controller.signal.aborted) setError(String(reason));});
  return () => controller.abort();
 }, [endpoint, revision, edit]);
 const format = (value: number | null) => value === null ? '—' : value.toFixed(1);
 return <Dialog title={t('测量响度')} onClose={onClose}>
  <div className="audio-loudness">
   {error ? <p role="alert">{error}</p> : !comparison ? <p role="status">{t('正在测量整首音频…')}</p> :
    <table><thead><tr><th></th><th>{t('综合响度')} (LUFS)</th><th>{t('真峰值')} (dBTP)</th></tr></thead>
     <tbody>{(['original','edited'] as const).map(key => <tr key={key}>
      <th scope="row">{t(key === 'original' ? '原音频' : '修改结果')}</th>
      <td>{format(comparison[key].integrated_lufs)}</td><td>{format(comparison[key].true_peak_dbtp)}</td>
     </tr>)}</tbody></table>}
   <p>{t('比较专辑中各首歌的综合响度。修改结果按当前剪辑、淡入淡出和增益测量，数值为编码前电平。')}</p>
  </div>
 </Dialog>;
}
