"""Portable, millisecond-based music analysis data and readable storyboard exports."""
import copy
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

KINDS = ('beat', 'downbeat', 'drum_hit', 'instrument', 'vocal', 'lyric', 'tempo', 'section', 'note')


class AnalysisOptions(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    separate_drums: bool = True
    detect_instruments: bool = True
    event_threshold: float = Field(.25, ge=.05, le=.95)


class SongAnalysisRequest(AnalysisOptions):
    force: bool = False


class UploadAnalysisRequest(AnalysisOptions):
    upload_id: str = Field(min_length=1, max_length=160)
    title: str = Field('', max_length=200)


class TimelineEvent(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    id: str = Field(min_length=1, max_length=100)
    kind: Literal['beat', 'downbeat', 'drum_hit', 'instrument', 'vocal', 'lyric', 'tempo', 'section', 'note']
    label: str = Field(min_length=1, max_length=1000)
    start_ms: int = Field(ge=0, strict=True)
    end_ms: int = Field(ge=0, strict=True)
    duration_ms: int | None = Field(None, ge=0)
    source: str = Field('manual', max_length=200)
    score: float | None = Field(None, ge=0, le=1)
    confirmed: bool = False
    note: str = Field('', max_length=2000)
    value: float | None = None
    @model_validator(mode='after')
    def ordered(self):
        if self.end_ms < self.start_ms or (self.end_ms == self.start_ms and self.kind not in ('beat', 'downbeat', 'drum_hit', 'note')):
            raise ValueError('区间结束时间必须晚于开始时间；节拍、重拍、鼓点可为时间点')
        return self


class TimelineEdit(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    revision: int = Field(ge=0)
    bpm: float | None = Field(None, ge=20, le=400)
    events: list[TimelineEvent] = Field(max_length=30000)


def apply_edit(original, edit):
    result = copy.deepcopy(original)
    ids = set()
    previous = {e['id']: e for e in original['events']}
    events = []
    for item in edit.events:
        event = item.model_dump()
        if item.id in ids or item.end_ms > original['duration_ms']:
            raise ValueError('事件 ID 必须唯一，起止时间不能超过完整音频长度')
        ids.add(item.id)
        old = previous.get(item.id)
        # Clients can correct evidence, but cannot manufacture model scores/provenance.
        changed = old is None or any(event.get(k) != old.get(k) for k in ('kind', 'label', 'start_ms', 'end_ms', 'value'))
        event['source'] = 'manual' if changed else old['source']
        event['score'] = None if changed else old.get('score')
        event['duration_ms'] = item.end_ms - item.start_ms
        events.append(event)
    result['events'] = sorted(events, key=lambda e: (e['start_ms'], e['end_ms'], e['id']))
    if result['tempo']['bpm'] != edit.bpm:
        result['tempo'].update(bpm=edit.bpm, source='manual')
    result['review_status'] = 'reviewed' if events and all(e['confirmed'] for e in events) else 'pending'
    return result


def stamp(ms):
    minutes, rest = divmod(int(ms), 60000)
    seconds, millis = divmod(rest, 1000)
    return f'{minutes:02}:{seconds:02}.{millis:03}'


def timeline_text(data):
    names = dict(zip(KINDS, ('节拍', '重拍', '鼓点', '乐器', '人声', '歌词', '局部 BPM', '段落', '备注')))
    bpm = data['tempo'].get('bpm')
    lines = [data.get('title') or '音乐分析时间轴', f'完整音频：{stamp(data["duration_ms"])}',
             f'BPM：{bpm if bpm is not None else "未确定"}（来源：{data["tempo"].get("source", "unknown")}）',
             f'版本：{data.get("revision", 0)} · 审阅：{data.get("review_status", "pending")}',
             '同一时间允许多个乐器／人声重叠；模型分数不是已校准置信度。']
    lines += ['提示：' + w for w in data.get('warnings', [])]
    for e in sorted(data['events'], key=lambda e: (e['start_ms'], e['end_ms'])):
        score = '' if e.get('score') is None else f' · 分数 {e["score"]:.3f}'
        lines.append(f'[{stamp(e["start_ms"])}–{stamp(e["end_ms"])}] {names[e["kind"]]}｜{e["label"]} '
                     f'· 持续 {(e["end_ms"]-e["start_ms"])/1000:.3f}s · {e["source"]}{score}'
                     f' · {"已确认" if e.get("confirmed") else "待确认"}' + (f' · {e["note"]}' if e.get('note') else ''))
    return '\n'.join(lines) + '\n'


def lyric_events(karaoke, supplied_lyrics, duration):
    """Only transfer explicit singer labels when the actual lyric text matches."""
    normalize = lambda s: re.sub(r'[\W_]+', '', s).lower()
    annotated = []
    for line in supplied_lyrics.splitlines():
        match = re.match(r'^\s*(男|女|合|男声|女声|合唱)\s*[：:]\s*(.+)', line)
        if match:
            annotated.append((normalize(match[2]), {'男': '男声', '女': '女声', '合': '合唱'}.get(match[1], match[1])))
    events, cursor = [], 0
    for index, line in enumerate((karaoke or {}).get('lines', [])):
        start, end = line.get('start_ms'), line.get('end_ms')
        if not isinstance(start, int) or not isinstance(end, int) or not 0 <= start < end <= duration:
            continue
        text = str(line.get('text') or '')
        event = {'id': f'lyric-{index}', 'kind': 'lyric', 'label': text or '歌词', 'start_ms': start, 'end_ms': end,
                 'source': 'karaoke', 'score': None, 'confirmed': False, 'note': ''}
        events.append(event)
        key = normalize(re.sub(r'^\s*(男声|女声|合唱|男|女|合)\s*[：:]', '', text))
        voice = '人声（声部待确认）'
        for pos in range(cursor, len(annotated)):
            if key and key == annotated[pos][0]:
                voice = annotated[pos][1]; cursor = pos + 1
                break
        events.append({**event, 'id': f'vocal-lyric-{index}', 'kind': 'vocal', 'label': voice,
                       'source': 'karaoke+lyric_annotation' if voice != '人声（声部待确认）' else 'karaoke'})
    return events
