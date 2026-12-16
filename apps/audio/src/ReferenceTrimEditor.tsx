import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Dialog} from '@local-ai/ui';
import {Play} from 'lucide-react';
import {isPlaybackSpace} from './exclusivePlayback';
import {t} from './i18n';
import {renderEditedWav} from './audioEditTimeline';
import {waveformPeaks, WAVE_COLORS} from './audioWaveform';
import {useWaveformZoom, MAX_WAVE_ZOOM, wavePlotWidth} from './useWaveformZoom';
import {InfoTip} from './InfoTip';
import './AudioEditor.css';

export type ReferenceTrim = {startMs: number; endMs: number; audio: Blob};
export type TrimControl = {value: ReferenceTrim | null; onChange: (value: ReferenceTrim | null) => void};
const minMs = 3000, maxMs = 30000;

export function ReferenceTrimEditor({source, sourceUrl, value, onApply, onClose}: {
  source: Blob; sourceUrl: string; value: ReferenceTrim | null; onApply: (trim: ReferenceTrim) => void; onClose: () => void;
}) {
  const [buffer, setBuffer] = useState<AudioBuffer | null>(null);
  const {scroll, zoom, setZoom} = useWaveformZoom(1, 0, !!buffer);
  const [start, setStart] = useState(String((value?.startMs ?? 0) / 1000));
  const [end, setEnd] = useState(value ? String(value.endMs / 1000) : '');
  const [preview, setPreview] = useState<ReferenceTrim | null>(null);
  const [error, setError] = useState('');
  const canvas = useRef<HTMLCanvasElement>(null);
  const editor = useRef<HTMLDivElement>(null);
  const player = useRef<HTMLAudioElement>(null);
  const playhead = useRef<HTMLSpanElement>(null);
  const gesture = useRef<{x: number; time: number; dragging: boolean} | null>(null);
  const auditionRange = useRef<{start: number; end: number} | null>(null);
  const stopTimer = useRef<number | undefined>(undefined);
  const durationMs = Math.floor((buffer?.duration ?? 0) * 1000);
  const startMs = start === '' ? NaN : Math.round(Number(start) * 1000);
  const endMs = end === '' ? NaN : Math.round(Number(end) * 1000);
  const lengthMs = endMs - startMs;
  const canAudition = startMs >= 0 && endMs <= durationMs && lengthMs > 0;
  const valid = canAudition && lengthMs >= minMs && lengthMs <= maxMs;
  const current = valid && preview?.startMs === startMs && preview.endMs === endMs ? preview : null;
  const peaks = useMemo(() => buffer && waveformPeaks(buffer), [buffer]);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      const bytes = await source.arrayBuffer();
      controller.signal.throwIfAborted();
      const context = new AudioContext({sampleRate: 24000});
      try {
        const decoded = await context.decodeAudioData(bytes);
        if (controller.signal.aborted) return;
        setBuffer(decoded);
        setEnd(String((value?.endMs ?? Math.min(maxMs, Math.floor(decoded.duration * 1000))) / 1000));
      } finally {
        await context.close();
      }
    }
    load().catch(e => { if (!controller.signal.aborted) setError(String(e)); });
    return () => controller.abort();
  }, [source, value]);

  useEffect(() => {
    if (!buffer || !valid) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const audio = await renderEditedWav(buffer, {
          clips: [{start: startMs / 1000, end: endMs / 1000}], fadeIn: 0, fadeOut: 0, gain: 0,
        }, controller.signal);
        if (controller.signal.aborted) return;
        setPreview({startMs, endMs, audio});
        setError('');
      } catch (e) {
        if (!controller.signal.aborted) setError(String(e));
      }
    }, 120);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [buffer, valid, startMs, endMs]);

  useLayoutEffect(() => {
    const view = scroll.current, el = canvas.current;
    if (!view || !el || !peaks || !durationMs) return;
    function draw() {
      if (!view || !el || !peaks) return;
      const width = el.width = Math.max(1, view.clientWidth), height = el.height;
      el.style.width = width + 'px';
      const trackWidth = wavePlotWidth(width, zoom), left = view.scrollLeft;
      const ctx = el.getContext('2d');
      if (!ctx) return;
      ctx.fillStyle = WAVE_COLORS.plot;
      ctx.fillRect(0, 0, width, height);
      for (let x = 0; x < width; x += 3) {
        let peak = 0;
        const first = Math.floor((left + x) / trackWidth * peaks.length);
        const last = Math.min(peaks.length, Math.ceil((left + x + 3) / trackWidth * peaks.length));
        for (let i = first; i < last; i++) peak = Math.max(peak, peaks[i]);
        const bar = Math.max(1, Math.sqrt(peak) * (height - 28));
        ctx.fillStyle = WAVE_COLORS.bar;
        ctx.fillRect(x, height - 6 - bar, 2, bar);
      }
      if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
        const x1 = startMs / durationMs * trackWidth - left, x2 = endMs / durationMs * trackWidth - left;
        ctx.fillStyle = '#b5e6ff38';
        ctx.fillRect(x1, 0, x2 - x1, height);
        ctx.fillStyle = '#b5e6ff';
        ctx.fillRect(x1, 0, 2, height);
        ctx.fillRect(x2 - 2, 0, 2, height);
      }
      ctx.fillStyle = '#bdd8ea';
      ctx.font = '11px sans-serif';
      for (let x = Math.floor(left / 95) * 95; x < left + width; x += 95) {
        ctx.fillText((durationMs * x / trackWidth / 1000).toFixed(2) + ' s', x - left + 4, 14);
      }
    }
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(view);
    view.addEventListener('scroll', draw, {passive: true});
    return () => { observer.disconnect(); view.removeEventListener('scroll', draw); };
  }, [scroll, peaks, durationMs, startMs, endMs, zoom]);

  function pointerMs(event: React.PointerEvent<HTMLCanvasElement>) {
    const view = scroll.current!;
    const x = event.clientX - view.getBoundingClientRect().left + view.scrollLeft;
    return Math.round(Math.max(0, Math.min(1, x / wavePlotWidth(view.clientWidth, zoom))) * durationMs);
  }
  function syncPlayback() {
    window.clearTimeout(stopTimer.current);
    const audio = player.current;
    if (!audio) return;
    const range = auditionRange.current;
    if (range && !audio.paused && !audio.seeking) {
      const remaining = range.end - audio.currentTime;
      if (remaining <= 0) {
        audio.pause();
        audio.currentTime = range.end;
      } else {
        stopTimer.current = window.setTimeout(syncPlayback, Math.max(20, remaining * 1000 / audio.playbackRate));
      }
    }
    if (playhead.current && audio.duration > 0) {
      playhead.current.style.left = 'min(' + audio.currentTime / audio.duration * 100 + '%, calc(100% - 2px))';
    }
  }
  function playAudio() {
    const audio = player.current;
    if (!audio) return;
    void audio.play().catch(e => { if (e.name !== 'AbortError') setError(String(e)); });
  }
  function seekSelection(from: number, to: number) {
    const audio = player.current;
    if (!audio) return;
    audio.pause();
    auditionRange.current = null;
    if (from >= 0 && from < to && to <= durationMs) {
      auditionRange.current = {start: from / 1000, end: to / 1000};
      audio.currentTime = from / 1000;
    }
    syncPlayback();
  }
  useEffect(() => {
    const audio = player.current;
    function handleSpace(event: KeyboardEvent) {
      const dialog = editor.current?.closest('dialog[open]');
      if (!isPlaybackSpace(event) || !(event.target instanceof Node) || !dialog?.contains(event.target)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.type !== 'keydown' || event.repeat || !audio) return;
      if (audio.paused) playAudio();
      else audio.pause();
    }
    window.addEventListener('keydown', handleSpace, true);
    window.addEventListener('keyup', handleSpace, true);
    return () => {
      window.removeEventListener('keydown', handleSpace, true);
      window.removeEventListener('keyup', handleSpace, true);
      window.clearTimeout(stopTimer.current);
      audio?.pause();
    };
  }, []);

  function updateGesture(event: React.PointerEvent<HTMLCanvasElement>, finish: boolean) {
    const drag = gesture.current;
    if (!drag || !event.isPrimary) return;
    const time = pointerMs(event);
    if (!drag.dragging && Math.abs(event.clientX - drag.x) >= 4) {
      drag.dragging = true;
      player.current?.pause();
      auditionRange.current = null;
    }
    if (drag.dragging) {
      const from = Math.min(time, drag.time), to = Math.max(time, drag.time);
      setStart(String(from / 1000));
      setEnd(String(to / 1000));
      if (finish) seekSelection(from, to);
    } else if (finish && player.current) {
      auditionRange.current = null;
      player.current.currentTime = time / 1000;
      syncPlayback();
    }
    if (finish) gesture.current = null;
  }
  return <Dialog wide title={t('裁剪参考音频')} onClose={onClose} footer={<>
    <button className="button light" onClick={onClose}>{t('取消')}</button>
    <button className="button primary" disabled={!current} onClick={() => {
      if (current) onApply({startMs, endMs, audio: current.audio});
    }}>{t('使用选区')}</button>
  </>}>
    <div ref={editor} className="audio-editor reference-trim">
      {error && <p role="alert" className="song-error">{error}</p>}
      {!buffer && !error && <p role="status">{t('加载音频')}…</p>}
      {buffer && <>
        <p>{t('单击波形定位，拖动选择片段。空格键播放或暂停。')}</p>
        <div className="audio-wave-scroll" ref={scroll}>
          <div className="audio-wave-track" style={{width: zoom * 100 + '%'}}>
            <canvas ref={canvas} height={120} tabIndex={0} aria-label={t('音频波形，拖动选择片段')}
              onPointerDown={event => {
                if (!event.isPrimary || event.button !== 0) return;
                event.currentTarget.focus({preventScroll:true});
                event.currentTarget.setPointerCapture(event.pointerId);
                gesture.current = {x:event.clientX, time:pointerMs(event), dragging:false};
              }}
              onPointerMove={event => updateGesture(event,false)}
              onPointerUp={event => updateGesture(event,true)}
              onLostPointerCapture={() => { gesture.current = null; }}/>
            <span ref={playhead} className="reference-trim-playhead" aria-hidden="true"/>
          </div>
        </div>
        <div className="audio-editor-tools">
          <label>{t('波形缩放')}<input type="range" min="1" max={MAX_WAVE_ZOOM} step=".01" value={zoom} onChange={e => setZoom(e.target.valueAsNumber)}/>{zoom}×
            <InfoTip text={t('Ctrl 或 Ctrl＋Alt 配合滚轮，以指针为中心缩放波形。Alt＋滚轮横向移动。')}/>
          </label>
          <label>{t('开始（秒）')}<input type="number" min={0} max={durationMs / 1000} step=".001" value={start} onChange={e => {setStart(e.target.value);seekSelection(Math.round(e.target.valueAsNumber*1000), endMs);}}/></label>
          <label>{t('结束（秒）')}<input type="number" min={0} max={durationMs / 1000} step=".001" value={end} onChange={e => {setEnd(e.target.value);seekSelection(startMs, Math.round(e.target.valueAsNumber*1000));}}/></label>
          <span>{t('原长')} {(durationMs / 1000).toFixed(3)} s · {t('选区')} {Number.isFinite(lengthMs) ? (Math.max(0, lengthMs) / 1000).toFixed(3) : '—'} s</span>
          <button type="button" className="button light" disabled={!canAudition} onClick={() => {seekSelection(startMs,endMs);playAudio();}}><Play size={15}/>{t('试听选区')}</button>
        </div>
        {!valid && <p role="status" className="inline-note">{t('请在音频范围内选择 3–30 秒的片段。')}</p>}
      </>}
      <audio ref={player} controls preload="auto" src={sourceUrl} aria-label={t('原音频')}
        onLoadedMetadata={e => { if (value) {
          auditionRange.current = {start:value.startMs/1000, end:value.endMs/1000};
          e.currentTarget.currentTime = value.startMs/1000;
        } syncPlayback(); }}
        onPlay={e => {const range=auditionRange.current; if (range && (e.currentTarget.currentTime >= range.end || e.currentTarget.currentTime < range.start)) e.currentTarget.currentTime=range.start;}}
        onPlaying={syncPlayback} onTimeUpdate={syncPlayback} onPause={syncPlayback} onSeeked={syncPlayback} onRateChange={syncPlayback}
        onSeeking={e => {const range=auditionRange.current; if (range && (e.currentTarget.currentTime < range.start || e.currentTarget.currentTime > range.end)) auditionRange.current=null; syncPlayback();}}
        onError={() => setError(t('音频预览失败，可尝试其他格式'))}/>
    </div>
  </Dialog>;
}
