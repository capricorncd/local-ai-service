"""Offline dialogue transcription. Model inference runs only in the task process."""
import hashlib
import json
import math
import os
from pathlib import Path
import secrets
import subprocess
import sys
import sysconfig
from dataclasses import asdict
from numbers import Real
from datetime import datetime, timezone, timedelta


def check_models(cfg):
    root = Path(cfg['model_dir'])
    required = ('model.bin', 'config.json', 'tokenizer.json', 'preprocessor_config.json')
    return [] if all((root / name).is_file() for name in required) else ['model_dir: 需要完整的本地 faster-whisper 模型目录']


def transcript(segments, duration, language):
    """Retain uncertain text, but never invent or proportionally divide timestamps."""
    duration_ms = round(duration * 1000)
    lines = []
    previous_end = 0
    for segment in segments:
        text = str(segment.get('text', '')).strip()
        if not text:
            continue
        a, b = segment.get('start'), segment.get('end')
        valid = (isinstance(a, Real) and isinstance(b, Real) and not isinstance(a, bool) and not isinstance(b, bool)
                 and math.isfinite(a) and math.isfinite(b) and 0 <= a < b <= duration + .02)
        start, end = (round(a * 1000), min(duration_ms, round(b * 1000))) if valid else (None, None)
        if valid and (start < previous_end or end <= start):
            start = end = None
        if end is not None:
            previous_end = end
        score = segment.get('avg_logprob')
        silence = segment.get('no_speech_prob', 0)
        review = (start is None or (isinstance(score, (int, float)) and score < -.7)
                  or (isinstance(silence, (int, float)) and silence > .6))
        words = []
        for word in segment.get('words', []):
            wa, wb = word.get('start'), word.get('end')
            good = (start is not None and isinstance(wa, Real) and isinstance(wb, Real)
                    and not isinstance(wa, bool) and not isinstance(wb, bool)
                    and math.isfinite(wa) and math.isfinite(wb) and a <= wa < wb <= b + .02)
            words.append({'text': str(word.get('word', '')), 'start_ms': round(wa * 1000) if good else None,
                          'end_ms': min(end, round(wb * 1000)) if good else None})
        lines.append({'text': text, 'start_ms': start, 'end_ms': end,
                      'language': segment.get('language', language), 'needs_review': bool(review), 'words': words})
    return {'version': 1, 'time_unit': 'ms', 'language': language, 'duration_ms': duration_ms,
            'timing_method': 'whisper_model', 'review_count': sum(line['needs_review'] for line in lines),
            'warnings': ['台词与时间均为模型估计；音乐、重叠说话及语言切换需试听核对。'], 'lines': lines}


def timeline_project(data, fps=24):
    now = datetime.now(timezone(timedelta(hours=9)))
    identifier = now.strftime('%Y%m%d') + '-' + hashlib.sha256(secrets.token_bytes(32)).hexdigest()[:8]
    def snap(ms):
        return math.floor(math.floor(ms * fps / 1000 + .5) * 1000 / fps + .5)
    clips = []
    previous_end = 0
    for line in data['lines']:
        if line['start_ms'] is None or line['end_ms'] is None:
            continue
        start, end = snap(line['start_ms']), snap(line['end_ms'])
        if end <= start or start < previous_end:
            continue
        previous_end = end
        clips.append({'id': f'subtitle-{len(clips)+1:04}', 'type': 'subtitle', 'enabled': True,
                      'visible': True, 'start_ms': start, 'duration_ms': end-start,
                      'text': line['text'], 'character_media_id': '', 'speech_prompt': ''})
    tracks = []
    for order, (kind, name, rows) in enumerate([('subtitle', '台词字幕', clips), ('media', '媒体', [])]):
        tracks.append({'id': f'{kind}-track-001', 'type': kind, 'role': kind, 'name': name, 'order': order,
                       'enabled': True, 'visible': True, 'locked': False, 'muted': False,
                       'auto_arrange': False, 'clips': rows})
    return {'schema_version': 4, 'project_version': '0.17.32', 'id': identifier,
            'created_at': now.isoformat(timespec='seconds'), 'created_at_source': 'new_project',
            'name': '语音识别 · 台词字幕', 'media': [], 'tracks': tracks,
            'settings': {'fps': fps, 'width': 1344, 'height': 768, 'prepend_prompt': '', 'append_prompt': '',
                         'timeline_zoom': 1.2, 'current_time': 0, 'timeline_scroll_left': 0, 'timeline_scroll_top': 0}}


def exports(data, output):
    try:
        from .lyrics_worker import stamp
    except ImportError:
        from lyrics_worker import stamp
    timed = [line for line in data['lines'] if line['start_ms'] is not None and line['end_ms'] is not None]
    srt = '\n\n'.join(f"{i+1}\n{stamp(line['start_ms'])} --> {stamp(line['end_ms'])}\n{line['text']}" for i, line in enumerate(timed))
    contents = [('transcript.json', json.dumps(data, ensure_ascii=False, indent=2), 'json'),
                ('transcript.txt', '\n'.join(line['text'] for line in data['lines']), 'txt'),
                ('transcript.srt', srt, 'srt'),
                ('project.json', json.dumps(timeline_project(data), ensure_ascii=False, indent=2), 'timeline')]
    files = []
    for filename, content, fmt in contents:
        path = output / filename
        path.write_text(content, encoding='utf-8')
        files.append({'path': str(path), 'kind': 'transcript', 'format': fmt})
    return files


def generate(cfg, request, output):
    issues = check_models(cfg)
    if issues:
        raise RuntimeError('; '.join(issues))
    # Load GPU DLLs from the configured environment, without importing Torch.
    handles = []
    if os.name == 'nt' and cfg['device'] == 'cuda':
        packages = Path(sysconfig.get_path('purelib'))
        for path in [packages / 'torch/lib', *packages.glob('nvidia/*/bin')]:
            if path.is_dir():
                handles.append(os.add_dll_directory(str(path)))
                os.environ['PATH'] = str(path) + os.pathsep + os.environ.get('PATH', '')
    import numpy as np
    from faster_whisper import WhisperModel
    import soundfile as sf
    normalized = output / 'source.wav'
    try:
        subprocess.run([cfg['ffmpeg'], '-nostdin', '-v', 'error', '-y', '-i', request['input_path'],
                        '-map', '0:a:0', '-vn', '-t', str(cfg['max_duration'] + 1),
                        '-ar', '16000', '-ac', '1', str(normalized)], check=True, timeout=300,
                       creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        audio, rate = sf.read(str(normalized), dtype='float32')
        if rate != 16000 or audio.ndim != 1:
            raise RuntimeError('音频标准化格式无效')
        duration = len(audio) / 16000
        if duration > cfg['max_duration']:
            raise RuntimeError('音频超过最大处理时长，请修改语音识别配置或缩短音频')
        if not len(audio) or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 1e-5:
            raise RuntimeError('音频为空或没有可识别的声音')
        print('加载本地语音识别模型', flush=True)
        model = WhisperModel(cfg['model_dir'], device=cfg['device'],
                             compute_type='int8' if cfg['device'] == 'cpu' else 'float16', local_files_only=True)
        language = request.get('language', 'auto')
        language = None if language == 'auto' else language
        mixed = request.get('multilingual', True)
        rows = []
        detected = set()
        # Short independent windows allow language switching and prevent a long
        # music section or decoder repetition from swallowing the rest of a file.
        window = 20 * 16000
        for offset in range(0, len(audio), window):
            chunk = audio[offset:offset + window]
            if np.max(np.abs(chunk)) < 1e-5:
                continue
            segments, info = model.transcribe(chunk, language=language, multilingual=mixed and language is None,
                beam_size=5, word_timestamps=True, vad_filter=False, condition_on_previous_text=False)
            detected.add(info.language)
            if language is None and not mixed:
                language = info.language
            for segment in segments:
                row = asdict(segment)
                row['start'] += offset / 16000
                row['end'] += offset / 16000
                row['language'] = info.language
                row['words'] = [dict(asdict(word), start=word.start + offset/16000,
                                     end=word.end + offset/16000) for word in segment.words or []]
                rows.append(row)
            print(f'识别进度 {min(offset + window, len(audio)) / len(audio):.0%}', flush=True)
        data = transcript(rows, duration, ','.join(sorted(detected)) or 'und')
        if not data['lines']:
            data['warnings'].append('未识别到台词；请检查原音频。')
        files = exports(data, output)
        files.append({'path': str(normalized), 'kind': 'audio', 'format': 'wav',
                      'duration': duration, 'sample_rate': 16000})
        return {'files': files, 'transcript': data, 'model': 'faster-whisper'}
    except BaseException:
        normalized.unlink(missing_ok=True)
        raise
