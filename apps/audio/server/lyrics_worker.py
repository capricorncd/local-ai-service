"""Local lyric recognition/alignment. Timestamps are model estimates, never evenly split."""
import json
from difflib import SequenceMatcher
import unicodedata
import math
import os
import re
import subprocess
import shutil
from pathlib import Path


def check_models(cfg):
    root = Path(cfg['model_dir'])
    required = ('model.bin', 'config.json', 'tokenizer.json', 'preprocessor_config.json')
    return [] if all((root / f).is_file() for f in required) else ['需要完整的 faster-whisper 本地模型目录（model.bin、tokenizer.json、config.json、preprocessor_config.json）']


def parse_lyrics_file(content, filename):
    if len(content) > 100000:
        raise ValueError('歌词文件不得超过 100 KB')
    suffix = Path(filename or '').suffix.lower()
    if suffix not in ('.txt', '.lrc', '.json'):
        raise ValueError('歌词文件仅支持 UTF-8 TXT、LRC 或 JSON')
    try:
        text = content.decode('utf-8-sig')
        if suffix == '.json':
            obj = json.loads(text)
            text = obj.get('lyrics') if isinstance(obj, dict) else None
            if not isinstance(text, str):
                raise ValueError('JSON 必须包含字符串 lyrics 字段')
    except (UnicodeDecodeError, json.JSONDecodeError) as error:
        raise ValueError('歌词文件不是有效的 UTF-8 文本或 JSON') from error
    if len(text) > 20000:
        raise ValueError('歌词最多 20000 字符')
    return text


def clean_lyrics(text):
    # Strip common structural tags and LRC timestamps, preserving repeated lines.
    lines = []
    for line in text.splitlines():
        line = re.sub(r'\[\d+:\d+(?:[.:]\d+)?\]|<\d+:\d+(?:[.:]\d+)?>', '', line).strip()
        if not line or re.fullmatch(r'\[[^\]]+\]', line):
            continue
        lines.append(line)
    return '\n'.join(lines)


def anchor_lines(text, segments, normalize=lambda value: value):
    """Match provided lines to recognized words monotonically; unmatched text stays unknown."""
    def key(value):
        return ''.join(c for c in unicodedata.normalize('NFKC', normalize(value)).casefold() if c.isalnum())
    observed, timing = '', []
    for segment in segments:
        for word in segment.get('words', []):
            a, b = word.get('start'), word.get('end')
            if a is None or b is None or not math.isfinite(a) or not math.isfinite(b) or b <= a:
                continue
            token = key(word['word'])
            observed += token
            timing.extend([(float(a), float(b))] * len(token))
    lines = text.splitlines()
    keys = [key(line) for line in lines]
    mapping = {}
    for block in SequenceMatcher(None, ''.join(keys), observed, autojunk=False).get_matching_blocks():
        for offset in range(block.size):
            mapping[block.a + offset] = block.b + offset
    offset = 0
    anchors = []
    previous_end = 0.0
    for line, normalized in zip(lines, keys):
        matches = [mapping[i] for i in range(offset, offset + len(normalized)) if i in mapping]
        offset += len(normalized)
        coverage = len(matches) / max(1, len(normalized))
        if not matches or coverage < .55:
            anchors.append(None)
            continue
        # Recognition can match two lines to overlapping words. Only the
        # search window is constrained here; the aligner still estimates timing.
        start = max(previous_end, timing[matches[0]][0])
        end = timing[matches[-1]][1]
        if end <= start:
            anchors.append(None)
            continue
        anchors.append({'text': line, 'start': start, 'end': end})
        previous_end = end
    return anchors


def timeline(segments, language, duration, supplied):
    language = {'chinese':'zh','english':'en','japanese':'ja','korean':'ko','german':'de','french':'fr','spanish':'es','italian':'it','portuguese':'pt','russian':'ru'}.get(str(language).lower(), language)
    duration_ms = round(duration * 1000)
    lines = []
    last_end = 0
    review = 0
    for segment in segments:
        words = []
        suspicious = not supplied and bool(re.search(r'作词|作曲|编曲|字幕|MING PAO|subscribe|subtitles', segment.get('text', ''), re.I))
        for item in segment.get('words', []):
            text = item.get('word', '')
            if not text.strip():
                continue
            a, b, probability = item.get('start'), item.get('end'), item.get('probability')
            valid = (isinstance(a, (int, float)) and isinstance(b, (int, float)) and
                     math.isfinite(a) and math.isfinite(b) and 0 <= a < b <= duration + .02)
            start, end = (round(a * 1000), min(duration_ms, round(b * 1000))) if valid else (None, None)
            if valid and (start < last_end or end <= start):
                valid = False
                start = end = None
            if valid:
                last_end = end
            probability = probability if isinstance(probability, (int, float)) and math.isfinite(probability) and 0 <= probability <= 1 else None
            probability = float(probability) if probability is not None else None
            needs_review = bool(suspicious or not valid or (probability is not None and probability < .5) or (valid and end-start > 3000))
            review += int(needs_review)
            words.append({'text': text, 'start_ms': start, 'end_ms': end,
                          'probability': probability, 'needs_review': needs_review})
        if words:
            timed = [w for w in words if w['start_ms'] is not None]
            lines.append({'text': ''.join(w['text'] for w in words).strip(),
                          'vocal_delivery': 'sung',
                          'start_ms': timed[0]['start_ms'] if timed else None,
                          'end_ms': timed[-1]['end_ms'] if timed else None,
                          'needs_review': any(w['needs_review'] for w in words), 'words': words})
    warnings = ['时间点为模型估计；拖长音、合唱、重复副歌需试听校正。']
    if review:
        warnings.append(f'{review} 个字词需要校正；无法对齐的时间为 null，未伪造时间。')
    if not lines:
        warnings.append('未识别到可用歌词；音频可能为纯音乐或人声不清晰。')
    return {'version': 1, 'time_unit': 'ms', 'language': language, 'duration_ms': duration_ms,
            'source': 'supplied' if supplied else 'recognized', 'timing_method': 'whisper_cross_attention_dtw',
            'granularity': 'model_word', 'review_count': review, 'warnings': warnings, 'lines': lines}


def original_word_texts(source, tokens):
    """Use the proposed word boundaries, copying every character from the saved lyrics."""
    if not tokens or any(not isinstance(token, str) or not token.strip() for token in tokens):
        return None
    joined = ''.join(tokens)
    if joined == source:
        return tokens
    if ''.join(joined.split()) != ''.join(source.split()):
        return None
    # A tokenizer can emit standalone whitespace or normalize it. Keep separators
    # with the following word, and preserve leading and trailing whitespace too.
    character_ends = [i + 1 for i, char in enumerate(source) if not char.isspace()]
    parts = []
    start = consumed = 0
    for token in tokens[:-1]:
        consumed += sum(not char.isspace() for char in token)
        end = character_ends[consumed - 1]
        parts.append(source[start:end])
        start = end
    return [*parts, source[start:]]


def corrected_timeline(original, edits):
    """Apply verified timing, text and performance edits to a saved timeline."""
    import copy
    data = copy.deepcopy(original)
    lines = edits.get('lines') if isinstance(edits, dict) else None
    if not isinstance(lines, list) or len(lines) != len(data['lines']):
        raise ValueError('歌词行数不匹配')
    duration = data['duration_ms']
    for index, (line, edit) in enumerate(zip(data['lines'], lines)):
        if not isinstance(edit, dict) or not isinstance(edit.get('words'), list) or not edit['words']:
            raise ValueError('歌词字词数不匹配')
        if 'edit_from_text' in edit:
            text = edit.get('text')
            if not isinstance(text, str) or not text.strip() or len(text.splitlines()) != 1 or len(text) > 20000 or clean_lyrics(text) != text:
                raise ValueError(f'第 {index+1} 行请输入单行歌词')
            if line['text'] not in (edit['edit_from_text'], text):
                raise ValueError(f'第 {index+1} 行歌词已被修改，请重新打开后再编辑')
            tokens = [w.get('text') if isinstance(w, dict) else None for w in edit['words']]
            if any(not isinstance(token, str) or not token for token in tokens) or ''.join(tokens) != text:
                raise ValueError(f'第 {index+1} 行字词与修改后的歌词不匹配')
            if line['text'] != text:
                line['text'] = text
                line['words'] = [{'text': token, 'start_ms': None, 'end_ms': None, 'probability': None,
                                  'needs_review': True} for token in tokens]
        elif 'text' in edit and edit['text'] != line['text']:
            raise ValueError(f'第 {index+1} 行歌词已被修改，请重新打开后再编辑')
        if 'vocal_parts' in edit:
            parts = edit['vocal_parts']
            allowed = ('male', 'female', 'chorus')
            if not isinstance(parts, list) or len(parts) > 3 or any(not isinstance(part, str) or part not in allowed for part in parts):
                raise ValueError('声部标记仅支持男、女、合，且必须为数组')
            line['vocal_parts'] = [part for part in allowed if part in parts]
        delivery = edit.get('vocal_delivery', line.get('vocal_delivery', 'sung'))
        if delivery not in ('sung', 'spoken'):
            raise ValueError('演绎方式必须是唱（sung）或说（spoken）')
        line['vocal_delivery'] = delivery
        if 'vocal_note' in edit:
            if not isinstance(edit['vocal_note'], str):
                raise ValueError('演绎补充说明必须是文本')
            line['vocal_note'] = edit['vocal_note']
        # Forced alignment may split words differently. Allow only an exact,
        # lossless regrouping of the saved text, never replacement lyrics.
        if len(edit['words']) != len(line['words']) or any(
                isinstance(word, dict) and word.get('text', old['text']) != old['text']
                for word, old in zip(edit['words'], line['words'])):
            parts = original_word_texts(''.join(word['text'] for word in line['words']),
                                        [word.get('text') if isinstance(word, dict) else None for word in edit['words']])
            if parts is not None:
                line['words'] = [{'text': part, 'start_ms': None, 'end_ms': None,
                                  'probability': None, 'needs_review': True} for part in parts]
            elif len(edit['words']) != len(line['words']):
                raise ValueError(f'第 {index+1} 行重新对齐的字词与原歌词不匹配')
        cursor = 0
        for word, timing in zip(line['words'], edit['words']):
            if not isinstance(timing, dict):
                raise ValueError('无效字词时间')
            start, end = timing.get('start_ms'), timing.get('end_ms')
            if start is None and end is None:
                word.update(start_ms=None, end_ms=None, needs_review=True)
                continue
            if type(start) is not int or type(end) is not int or not 0 <= start < end <= duration or start < cursor:
                raise ValueError('字词时间必须按顺序排列、开始早于结束，且在音频时长内；未知时间需同时留空')
            changed = start != word['start_ms'] or end != word['end_ms']
            word.update(start_ms=start, end_ms=end, needs_review=bool(timing.get('needs_review', False)) if changed else word['needs_review'])
            cursor = end
        timed = [w for w in line['words'] if w['start_ms'] is not None]
        start, end = edit.get('start_ms'), edit.get('end_ms')
        if (type(start) is int and start >= duration) or (type(end) is int and end > duration):
            raise ValueError(f'第 {index+1} 行时间超出当前音频时长')
        if 'start_ms' in edit and start is None and 'end_ms' in edit:
            if end is not None and (type(end) is not int or not 0 < end <= duration or (timed and timed[-1]['end_ms'] > end)):
                raise ValueError('歌词行结束时间无效、超出音频时长或早于字词结束时间')
            # Explicitly cleared bounds stay unset even when words still have timing.
            line.update(start_ms=None, end_ms=end, needs_review=True)
            continue
        if 'end_ms' in edit and end is None and start is not None:
            if type(start) is not int or not 0 <= start < duration or (timed and start > timed[0]['start_ms']):
                raise ValueError('歌词行开始时间无效、超出音频时长或晚于字词开始时间')
            # An unfinished row remains editable; preview fallback is never saved.
            line.update(start_ms=start, end_ms=None, needs_review=True)
            continue
        keep_range = (type(start) is int and type(end) is int and 0 <= start < end <= duration and
                      (not timed or (start <= timed[0]['start_ms'] and end >= timed[-1]['end_ms'])))
        line.update(start_ms=start if keep_range else timed[0]['start_ms'] if timed else None,
                    end_ms=end if keep_range else timed[-1]['end_ms'] if timed else None,
                    needs_review=any(w['needs_review'] for w in line['words']))
    previous = 0
    previous_index = None
    for index, line in enumerate(data['lines']):
        if line['start_ms'] is not None:
            if line['start_ms'] < previous:
                raise ValueError(f'第 {index+1} 行开始时间早于第 {previous_index+1} 行结束时间；请调整标红行或使用自动纠正时间')
        if line['end_ms'] is not None:
            previous = line['end_ms']
            previous_index = index
    data['review_count'] = sum(w['needs_review'] for l in data['lines'] for w in l['words'])
    data['manually_edited'] = True
    return data


def stamp(ms, kind='srt'):
    if kind == 'lrc':
        cs = ms // 10
        return f'{cs//6000:02d}:{cs//100%60:02d}.{cs%100:02d}'
    if kind == 'ass':
        cs = ms // 10
        return f'{cs//360000}:{cs//6000%60:02d}:{cs//100%60:02d}.{cs%100:02d}'
    return f'{ms//3600000:02d}:{ms//60000%60:02d}:{ms//1000%60:02d},{ms%1000:03d}'


def exports(data, output):
    files = []
    # Text exports omit whole lines with unknown timing, preserving JSON for correction.
    timed = [line for line in data['lines'] if line['start_ms'] is not None and line['end_ms'] is not None
             and line['words'] and all(w['start_ms'] is not None and w['end_ms'] is not None for w in line['words'])]
    srt = '\n\n'.join(f"{i+1}\n{stamp(l['start_ms'])} --> {stamp(l['end_ms'])}\n{l['text']}" for i,l in enumerate(timed))
    lrc = '\n'.join(f"[{stamp(l['start_ms'],'lrc')}]{l['text']}\n[{stamp(l['end_ms'],'lrc')}]" for l in timed)
    ass = '[Script Info]\nScriptType: v4.00+\nPlayResX: 1920\nPlayResY: 1080\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Microsoft YaHei,56,&H0000FFFF,&H00FFFFFF,&H00101010,&H80000000,0,0,0,0,100,100,0,0,1,2,0,2,70,70,70,1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
    for line in timed:
        cursor = line['start_ms'] // 10
        text = ''
        for word in line['words']:
            start, end = word['start_ms']//10, word['end_ms']//10
            if start > cursor:
                text += '{\\k'+str(start-cursor)+'}\\h'
            safe = word['text'].replace('\\', '＼').replace('{', '｛').replace('}', '｝').replace('\n', ' ')
            text += '{\\kf'+str(max(0,end-start))+'}'+safe
            cursor = end
        ass += f"Dialogue: 0,{stamp(line['start_ms'],'ass')},{stamp(line['end_ms'],'ass')},Default,,0,0,0,,{text}\n"
    for extension, content in [('json', json.dumps(data, ensure_ascii=False, indent=2)), ('lrc', lrc), ('srt', srt), ('ass', ass)]:
        path = output / ('karaoke.'+extension)
        path.write_text(content, encoding='utf-8')
        files.append({'path': str(path), 'format': extension, 'kind': 'lyrics'})
    return files


def load_realign_model(cfg):
    import stable_whisper
    return stable_whisper.load_faster_whisper(cfg['model_dir'], device=cfg['device'],
                    compute_type='int8' if cfg['device']=='cpu' else 'float16', local_files_only=True)


def align_line_words(cfg, request, output, model):
    """Force the saved line text against only its selected audio, returning draft timing."""
    import soundfile as sf
    import numpy as np
    start, end = request['start_ms'], request['end_ms']
    if not 0 <= start < end or (end-start)/1000 > cfg['max_duration']:
        raise RuntimeError('重新对齐区间无效或超过最大处理时长')
    normalized = output / 'line-normalized.wav'
    try:
        subprocess.run([cfg['ffmpeg'], '-nostdin', '-v', 'error', '-y', '-i', request['input_path'],
                        '-ss', str(start/1000), '-t', str((end-start)/1000), '-map', '0:a:0',
                        '-vn', '-ar', '16000', '-ac', '1', str(normalized)],
                       check=True, timeout=300, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        audio, rate = sf.read(str(normalized), dtype='float32')
        if not len(audio) or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 1e-5:
            raise RuntimeError('该音频区间没有可对齐的人声信号')
        duration = len(audio)/rate
        if abs(duration-(end-start)/1000) > .05:
            raise RuntimeError('音频区间超出实际音频时长')
        language = request.get('language')
        if language in (None, 'auto', 'und'):
            language = model.transcribe(audio, word_timestamps=False, vad=False, verbose=False).to_dict().get('language')
        if not language:
            raise RuntimeError('无法确定歌词语言')
        text = request['lyrics']
        aligned = model.align_words(audio, [{'text': text, 'start': 0, 'end': duration}],
                                    language=language, normalize_text=False, regroup=False, verbose=False)
        words = [dict(word) for segment in aligned.to_dict().get('segments', []) for word in segment.get('words', [])]
        words = [word for word in words if word.get('word', '').strip()]
        parts = original_word_texts(text, [word['word'] for word in words])
        if parts is None:
            raise RuntimeError('重新对齐结果与原歌词不匹配，原时间已保留')
        for word, part in zip(words, parts):
            word['word'] = part
        data = timeline([{'words': words}], language, min(duration, (end-start)/1000), True)
        if not data['lines'] or not any(word['start_ms'] is not None for word in data['lines'][0]['words']):
            raise RuntimeError('未返回有效字词时间，原时间已保留')
        line = data['lines'][0]
        # A word-alignment result must not override a saved spoken/sung tag.
        line.pop('vocal_delivery', None)
        for word in line['words']:
            if word['start_ms'] is not None:
                word['start_ms'] += start
                word['end_ms'] += start
        line.update(text=request['line_text'], start_ms=start, end_ms=end)
        return line
    finally:
        normalized.unlink(missing_ok=True)


def realign_line(cfg, request, output):
    model = load_realign_model(cfg)
    result = {'alignment_job_id': request['alignment_job_id'], 'model': 'faster-whisper / stable-ts'}
    if request.get('operation') == 'realign_lines':
        lines, errors = [], []
        for item in request['lines']:
            index = item['line_index']
            try:
                line = align_line_words(cfg, {**item, 'input_path': request['input_path'],
                                              'language': request.get('language')}, output, model)
                lines.append({'line_index': index, 'line': line})
            except (RuntimeError, ValueError, subprocess.SubprocessError) as error:
                errors.append({'line_index': index, 'error': str(error)})
        result.update(lines=lines, errors=errors)
    else:
        result.update(line=align_line_words(cfg, request, output, model), line_index=request['line_index'])
    artifact = output / 'line-alignment.json'
    artifact.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    return {**result, 'files': [{'path': str(artifact), 'kind': 'alignment', 'format': 'json'}]}


def restore_line_annotations(lines, annotations):
    for line, saved in zip(lines, annotations):
        if ''.join(line['text'].split()) == ''.join(saved['text'].split()):
            for key in ('vocal_parts', 'vocal_delivery', 'vocal_note'):
                if key in saved:
                    line[key] = saved[key]


def generate(cfg, request, output):
    issues = check_models(cfg)
    if issues:
        raise RuntimeError('; '.join(issues))
    if request.get('operation') in ('realign_line','realign_lines'):
        return realign_line(cfg, request, output)
    import soundfile as sf
    import stable_whisper
    import numpy as np
    normalized = output / 'input-normalized.wav'
    subprocess.run([cfg['ffmpeg'], '-nostdin', '-v', 'error', '-y', '-i', request['input_path'],
                    '-map', '0:a:0', '-vn', '-t', str(cfg['max_duration']+1), '-ar', '16000', '-ac', '1', str(normalized)],
                   check=True, timeout=300, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    try:
        audio, rate = sf.read(str(normalized), dtype='float32')
        duration = len(audio) / rate
        if duration > cfg['max_duration']:
            raise RuntimeError('音频超过配置的最大处理时长；请缩短音频或修改配置')
        if not len(audio) or not np.isfinite(audio).all():
            raise RuntimeError('音频为空或包含无效采样')
        text = clean_lyrics(request.get('lyrics', ''))
        if request.get('lyrics', '').strip() and not text:
            raise RuntimeError('提供的歌词只有结构标签或时间戳，请填写实际演唱文本')
        if np.max(np.abs(audio)) < 1e-5:
            raise RuntimeError('音频没有可识别的人声信号')
        language = request.get('language', 'auto')
        language = None if language == 'auto' else language
        print('加载本地识别与对齐模型', flush=True)
        model = stable_whisper.load_faster_whisper(cfg['model_dir'], device=cfg['device'],
                    compute_type='int8' if cfg['device']=='cpu' else 'float16', local_files_only=True)
        print('识别演唱段落与时间', flush=True)
        recognized = model.transcribe(audio, language=language, word_timestamps=True,
                                     vad=False, condition_on_previous_text=False, verbose=False)
        raw = recognized.to_dict()
        language = raw.get('language') or language or 'und'
        if text:
            from opencc import OpenCC
            normalizer = OpenCC('t2s').convert
            anchors = anchor_lines(text, raw.get('segments', []), normalizer)
            candidates = [dict(anchor) for anchor in anchors if anchor]
            print(f'定位到 {len(candidates)}/{len(anchors)} 行，按演唱区间对齐', flush=True)
            if candidates:
                aligned = model.align_words(audio, candidates, language=language,
                                            regroup=False, verbose=False)
                results = iter(aligned.to_dict()['segments'])
            else:
                results = iter([])
            segments = []
            for line, anchor in zip(text.splitlines(), anchors):
                result = next(results, None) if anchor else None
                segments.append(result or {'words': [{'word': line, 'start': None, 'end': None}]})
            raw = {'segments': segments, 'language': language}
        data = timeline(raw.get('segments', []), raw.get('language') or language or 'und', duration, bool(text))
        restore_line_annotations(data['lines'], request.get('line_annotations', []))
        data['input_lyrics'] = text or None
        if text and not data['lines']:
            raise RuntimeError('未返回任何歌词时间，请检查歌词是否与音频匹配')
        files = exports(data, output)
        preview = output / 'source.wav'
        shutil.copyfile(normalized, preview)
        files.append({'path': str(preview), 'kind': 'audio', 'format': 'wav', 'duration': duration, 'sample_rate': 16000})
        return {'files': files, 'karaoke': data, 'model': 'faster-whisper / stable-ts'}
    finally:
        normalized.unlink(missing_ok=True)
