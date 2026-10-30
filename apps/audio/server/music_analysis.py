"""Music timing worker. Heavy models run sequentially in the disposable music process."""
import gc
import json
import os
from pathlib import Path
import subprocess

from music_analysis_schema import lyric_events, timeline_text

EVENT_MODEL = 'PANNs-Cnn14-DecisionLevelMax-mAP0.385'
BEAT_CHECKPOINT = 'https://cloud.cp.jku.at/public.php/dav/files/7ik4RrBKTS273gp/final0.ckpt'

# AudioSet does not have a pipa class. Do not relabel a generic plucked string as pipa.
EVENT_LABELS = {
    'Guitar': ('instrument', '吉他'), 'Zither': ('instrument', '筝类（待确认）'),
    'Mandolin': ('instrument', '曼陀林类（待确认）'), 'Sitar': ('instrument', '西塔琴类（待确认）'),
    'Electric guitar': ('instrument', '电吉他'), 'Acoustic guitar': ('instrument', '木吉他'),
    'Bass guitar': ('instrument', '贝斯'), 'Piano': ('instrument', '钢琴'),
    'Electric piano': ('instrument', '电钢琴'), 'Synthesizer': ('instrument', '合成器'),
    'Violin, fiddle': ('instrument', '小提琴'), 'String section': ('instrument', '弦乐组'),
    'Drum kit': ('instrument', '架子鼓'), 'Drum': ('instrument', '鼓'),
    'Cymbal': ('instrument', '镲片'), 'Flute': ('instrument', '长笛'),
    'Plucked string instrument': ('instrument', '弹拨弦乐（具体乐器待确认）'),
    'Male singing': ('vocal', '男声候选'), 'Female singing': ('vocal', '女声候选'),
    'Singing': ('vocal', '演唱候选'), 'Choir': ('vocal', '合唱团候选'),
}


def event(kind, label, start, end, source, score=None, **extra):
    return {'kind': kind, 'label': label, 'start_ms': round(start), 'end_ms': round(end),
            'source': source, 'score': score, 'confirmed': False, 'note': '', **extra}


def release():
    import torch
    gc.collect()
    if torch.cuda.is_available():
        torch.cuda.empty_cache()


def onsets(audio, rate):
    """Spectral-flux transients, not a synthetic beat grid or semantic drum classification."""
    import numpy as np
    from scipy import signal
    if len(audio) < 1024 or float(np.max(np.abs(audio))) < 1e-7:
        return []
    _, times, spec = signal.stft(audio, fs=rate, nperseg=1024, noverlap=768)
    magnitude = np.log1p(np.abs(spec) * 100)
    flux = np.maximum(np.diff(magnitude, axis=1, prepend=magnitude[:, :1]), 0).mean(axis=0)
    if not float(flux.max()):
        return []
    distance = max(1, round(.10 * rate / 256))
    indices, _ = signal.find_peaks(flux, distance=distance,
        prominence=max(float(np.percentile(flux, 75)) * .35, float(flux.max()) * .025),
        height=float(np.percentile(flux, 65)))
    return [(round(float(times[i]) * 1000), round(float(flux[i] / flux.max()), 4)) for i in indices]


def tempo_data(beats):
    import numpy as np
    intervals = np.diff(beats)
    valid = intervals[(intervals >= .15) & (intervals <= 3)]
    if len(valid) < 3:
        return {'bpm': None, 'candidates': [], 'source': 'BeatThis-final0', 'stability': None}, []
    bpm = float(60 / np.median(valid))
    spread = float(np.median(np.abs(valid-np.median(valid))) / np.median(valid))
    tempo = {'bpm': round(bpm, 2), 'candidates': [round(x, 2) for x in (bpm/2, bpm, bpm*2) if 20 <= x <= 400],
             'source': 'BeatThis-final0', 'stability': round(max(0, 1-spread), 4)}
    segments = []
    for start in range(0, len(beats)-4, 16):
        times = beats[start:start+17]
        delta = np.diff(times)
        value = round(float(60 / np.median(delta)), 2)
        if 20 <= value <= 400:
            segments.append(event('tempo', f'{value} BPM', times[0]*1000, times[-1]*1000,
                                  'BeatThis-final0', value=value))
    return tempo, segments


def detect_beats(mono, rate, device, model_dir):
    import numpy as np
    import torch
    from beat_this.inference import Audio2Beats
    checkpoint = model_dir / 'beat-this-final0.ckpt'
    if not checkpoint.exists():
        print('下载官方 Beat This! 节拍模型…', flush=True)
        partial = checkpoint.with_suffix('.part')
        torch.hub.download_url_to_file(BEAT_CHECKPOINT, str(partial))
        torch.load(partial, map_location='cpu', weights_only=True)
        partial.replace(checkpoint)
    predictor = Audio2Beats(checkpoint_path=str(checkpoint), device=device, dbn=False)
    beats, downbeats = predictor(mono, rate)
    beats = np.asarray(beats, dtype=float)
    downbeats = np.asarray(downbeats, dtype=float)
    maximum = len(mono)/rate
    beats = np.unique(beats[np.isfinite(beats) & (beats >= 0) & (beats < maximum)])
    downbeats = np.unique(downbeats[np.isfinite(downbeats) & (downbeats >= 0) & (downbeats < maximum)])
    tempo, segments = tempo_data(beats)
    events = [event('beat', '节拍', b*1000, b*1000, 'BeatThis-final0') for b in beats]
    events += [event('downbeat', '重拍', b*1000, b*1000, 'BeatThis-final0') for b in downbeats]
    del predictor
    return tempo, events + segments


def semantic_events(mono, rate, device, model_dir, threshold, vocal_audio=None):
    import numpy as np
    import torch
    from scipy.signal import resample_poly
    from scipy.ndimage import median_filter
    from panns_backend import load_panns
    from math import gcd
    divisor = gcd(rate, 32000)
    audio = resample_poly(mono, 32000//divisor, rate//divisor).astype('float32')
    vocals = resample_poly(vocal_audio, 32000//divisor, rate//divisor).astype('float32') if vocal_audio is not None else None
    model, labels = load_panns(model_dir, device)
    targets = {index: EVENT_LABELS[label] for index, label in labels.items() if label in EVENT_LABELS}
    indices = list(targets)
    duration = len(audio)/32000
    # Infer eight-second cores with one-second context; store a 100 ms score grid.
    # The network interpolates coarse (~320 ms) features; 10 ms output is not 10 ms accuracy.
    bins = int(np.ceil(duration*10))
    scores = np.zeros((bins, len(indices)), dtype='float32')
    for start in range(0, bins, 80):
        end = min(bins, start+80)
        left = max(0, start-10); right = min(bins, end+10)
        chunk = audio[left*3200:min(len(audio), right*3200)]
        if len(chunk) < 64000:
            chunk = np.pad(chunk, (0, 64000-len(chunk)))
        with torch.inference_mode():
            output = model(torch.from_numpy(chunk).unsqueeze(0).to(device))['framewise_output'][0].cpu().numpy()
            if vocals is not None:
                vocal_chunk = vocals[left*3200:min(len(vocals), right*3200)]
                vocal_chunk = np.pad(vocal_chunk, (0, max(0, len(chunk)-len(vocal_chunk))))
                vocal_output = model(torch.from_numpy(vocal_chunk).unsqueeze(0).to(device))['framewise_output'][0].cpu().numpy()
                vocal_indices = [i for i in indices if targets[i][0] == 'vocal']
                output[:, vocal_indices] = vocal_output[:, vocal_indices]
        for bin_index in range(start, end):
            first = (bin_index-left)*10
            values = output[first:min(first+10, len(output)), indices]
            if len(values): scores[bin_index] = values.mean(axis=0)
        print(f'乐器／人声候选分析 {min(end/10,duration):.1f}/{duration:.1f}s', flush=True)
    events = []
    for column, index in enumerate(indices):
        kind, label = targets[index]
        smooth = median_filter(scores[:, column], size=5, mode='nearest')
        active = smooth >= threshold
        runs = []
        start = None
        for bin_index in range(bins+1):
            if bin_index < bins and active[bin_index] and start is None:
                start = bin_index
            if start is not None and (bin_index == bins or not active[bin_index]):
                if runs and start-runs[-1][1] <= 4: runs[-1][1] = bin_index
                else: runs.append([start, bin_index])
                start = None
        for start, end in runs:
            if end-start < 4: continue
            events.append(event(kind, label, start*100, min(end*100, duration*1000),
                'PANNs-Cnn14-DecisionLevelMax' + ('+HDemucs-vocals' if kind == 'vocal' and vocals is not None else ''), round(float(scores[start:end,column].mean()),4),
                note='帧级候选，以 100ms 网格汇总；边界仍可能相差约 0.5–1 秒或更多。不是乐器主导程度或歌手身份识别'))
    del model
    return events


def drum_events(cfg, audio, rate, output, device):
    import numpy as np
    import torch
    from torchaudio.models import hdemucs_high
    from scipy.signal import resample_poly
    from music_stems import separate_chunks
    checkpoint = Path(cfg['stems_model_path'])
    checkpoint.parent.mkdir(parents=True, exist_ok=True)
    if not checkpoint.is_file():
        print('下载官方 HDemucs 歌曲分离模型…', flush=True)
        temporary = checkpoint.with_suffix('.part')
        torch.hub.download_url_to_file('https://download.pytorch.org/torchaudio/models/hdemucs_high_trained.pt', str(temporary))
        torch.load(temporary, map_location='cpu', weights_only=True)
        temporary.replace(checkpoint)
    waveform = torch.from_numpy(audio.T.copy())
    mean = waveform.mean(0).mean()
    std = waveform.mean(0).std(unbiased=False).clamp_min(1e-8)
    model = hdemucs_high(sources=['drums', 'bass', 'other', 'vocals'])
    model.load_state_dict(torch.load(checkpoint, map_location='cpu', weights_only=True))
    model.to(device).eval()
    stems = separate_chunks(model, (waveform-mean)/std, rate, device) * std
    drums = stems[0].mean(0).numpy().copy()
    vocals = stems[3].mean(0).numpy().copy()
    # No second full set of audio files is saved; the original remains the playback source.
    del stems, waveform, model
    hits = onsets(resample_poly(drums, 1, 2), rate//2)
    events = [event('drum_hit', '鼓瞬态候选', ms, ms, 'HDemucs-drums+spectral-flux', score,
                  note='鼓分轨瞬态检测，可能漏检、串音或误检；分数是相对瞬态强度') for ms, score in hits]
    events.extend(vocal_activity(vocals, audio.mean(axis=1), rate))
    return events, vocals


def vocal_activity(vocals, mixture, rate):
    """Activity on the separated vocal, without guessing gender from pitch."""
    import numpy as np
    from scipy.ndimage import median_filter
    hop = max(1, round(rate*.1))
    pairs = [(vocals[i:i+hop], mixture[i:i+hop]) for i in range(0, len(vocals), hop)]
    voice = np.array([np.sqrt(np.mean(v*v)) for v, _ in pairs])
    mix = np.array([np.sqrt(np.mean(m*m)) for _, m in pairs])
    floor = max(float(voice.max())*.08, 1e-5)
    active = median_filter((voice >= floor) & (voice >= mix*.15), size=5, mode='nearest')
    runs, start = [], None
    for i in range(len(active)+1):
        if i < len(active) and active[i] and start is None: start = i
        if start is not None and (i == len(active) or not active[i]):
            if runs and start-runs[-1][1] <= 3: runs[-1][1] = i
            else: runs.append([start, i])
            start = None
    return [event('vocal', '人声活动（声部待确认）', start*100, min(end*100, len(vocals)/rate*1000),
        'HDemucs-vocals+energy', note='人声分轨活动估计，可能包含串音；性别、合唱及具体演唱者需人工或歌词声部标注确认')
        for start, end in runs if end-start >= 4]


def analyze_music(cfg, request, output):
    import numpy as np
    import soundfile as sf
    import torch
    from scipy.signal import resample_poly
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    model_dir = Path(cfg['stems_model_path']).parent.parent / 'MusicAnalysis'
    model_dir.mkdir(parents=True, exist_ok=True)
    source = output / 'source.wav'
    subprocess.run([cfg['ffmpeg'], '-nostdin', '-v', 'error', '-y', '-i', request['input_path'],
        '-map', '0:a:0', '-vn', '-ar', '44100', '-ac', '2', '-t', '901', str(source)],
        check=True, timeout=300, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    audio, rate = sf.read(source, dtype='float32', always_2d=True)
    duration = round(len(audio)/rate*1000)
    if not len(audio) or duration > 900000 or not np.isfinite(audio).all():
        raise ValueError('音乐分析支持最长 15 分钟的有效音频；不会自动截取歌曲')
    mono = audio.mean(axis=1)
    device = cfg['device']
    if device == 'cuda' and not torch.cuda.is_available():
        raise RuntimeError('当前音乐运行环境不支持 CUDA，可在音乐配置中改用 CPU')
    warnings = ['所有自动事件默认待确认；节拍不等于实际鼓点。',
                '半速／倍速 BPM 均可能合理，请结合原曲试听。']
    stages = {}
    events = []
    vocal_audio = None
    print('分析节拍、重拍和局部 BPM…', flush=True)
    # Beat model failures are explicit job failures rather than fabricated constant grids.
    tempo, beat_events = detect_beats(mono, rate, device, model_dir)
    events.extend(beat_events)
    stages['beats'] = 'succeeded'
    release()
    if request.get('separate_drums', True):
        print('分离鼓分轨并检测真实瞬态…', flush=True)
        try:
            stem_events, vocal_audio = drum_events(cfg, audio, rate, output, device)
            events.extend(stem_events)
            stages['drums'] = 'succeeded'
        except Exception as error:
            stages['drums'] = 'failed'; warnings.append('鼓点分析未完成：' + str(error)[:400])
        release()
    else:
        stages['drums'] = 'skipped'; warnings.append('本次未运行鼓分轨分析。')
    if request.get('detect_instruments', True):
        print('分析乐器及男女声候选（首次运行下载官方 PANNs 模型）…', flush=True)
        try:
            events.extend(semantic_events(mono, rate, device, model_dir, request.get('event_threshold', .25), vocal_audio))
            stages['instruments_vocals'] = 'succeeded'
        except Exception as error:
            stages['instruments_vocals'] = 'failed'; warnings.append('乐器／男女声候选分析未完成：' + str(error)[:400])
        release()
        warnings += ['乐器／声部使用帧级检测，以 100ms 网格汇总；边界仍可能有约 0.5–1 秒或更大误差，需听辨校正。',
                     '此模型不含琵琶专类；弹拨弦乐不能直接认定为琵琶。男女声候选重叠不能直接认定为二人合唱。']
    else:
        stages['instruments_vocals'] = 'skipped'; warnings.append('本次未运行乐器／男女声候选分析。')
    lyrics = lyric_events(request.get('karaoke'), request.get('lyrics', ''), duration)
    events.extend(lyrics)
    if not lyrics:
        warnings.append('没有可复用的 Karaoke 时间轴。可先做歌词对齐，再重新分析；没有自动虚构歌词时间。')
    peaks = []
    for chunk in np.array_split(mono, min(1600, len(mono))):
        peaks.append(round(float(np.max(np.abs(chunk))), 4))
    for index, e in enumerate(events):
        e.setdefault('id', f'auto-{index}')
        e['duration_ms'] = e['end_ms']-e['start_ms']
    analysis = {'schema_version': 1, 'time_unit': 'ms', 'title': request.get('title', ''),
        'duration_ms': duration, 'revision': 0, 'review_status': 'pending', 'tempo': tempo,
        'events': sorted(events, key=lambda e: (e['start_ms'], e['end_ms'], e['id'])),
        'waveform_peaks': peaks, 'warnings': warnings, 'stages': stages,
        'source': {'job_id': request['source_job_id'], 'audio_index': request.get('source_audio_index', 0),
                   'audio_revision': request['source_revision'], 'karaoke_job_id': request.get('karaoke_job_id')},
        'models': {'beat': 'BeatThis-final0', 'drums': 'HDemucs', 'events': EVENT_MODEL},
        'options': {key: request.get(key) for key in ('separate_drums', 'detect_instruments', 'event_threshold')}}
    (output / 'analysis.raw.json').write_text(json.dumps(analysis, ensure_ascii=False, indent=2, allow_nan=False), 'utf-8')
    (output / 'analysis.raw.txt').write_text(timeline_text(analysis), 'utf-8')
    # A normalized full-length audio copy supports native playback tickets including uploaded video sources.
    return {'operation': 'analyze', 'model': 'BeatThis+HDemucs+PANNs', 'analysis': analysis,
            'files': [{'path': str(source), 'kind': 'audio', 'title': request.get('title', ''),
                       'duration': duration/1000, 'sample_rate': rate}]}
