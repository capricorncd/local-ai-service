"""Song imports and manually recorded MV progress; no generation is scheduled here."""
from datetime import datetime, timezone
import hashlib
import json
import math
import os
import re
import tempfile
from pathlib import Path
from typing import Literal

from fastapi import HTTPException, Response, UploadFile, File, Form
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from domain import Chapter, Episode, LEGACY_LIBRARY_SOURCE, MVPlan, MVSource, MVStep, uid

STAGES = {
    'lyrics': '歌词对齐', 'script': '剧本设计', 'storyboard': '分镜设计',
    'assets': '设定图', 'images': '分镜图', 'review': '最终确认', 'export': '工程导出',
}
STATUS_LABELS = {'pending': '待开始', 'in_progress': '进行中', 'needs_review': '待确认', 'completed': '已完成', 'failed': '失败'}


class ImportSong(BaseModel):
    model_config = ConfigDict(extra='forbid')
    song_key: str = Field(min_length=1, max_length=500)
    song_title: str = Field(min_length=1, max_length=500)
    title: str = Field(min_length=1, max_length=200)
    lyrics: str = Field(default='', max_length=20000)
    style_prompt: str = Field(default='', max_length=20000)
    duration_ms: int = Field(default=0, ge=0, le=3600000)
    instrumental: bool = False


class ProgressUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    revision: int = Field(ge=0)
    status: Literal['pending', 'in_progress', 'needs_review', 'completed', 'failed']
    note: str = Field(default='', max_length=2000)


class AudioTransfer(ImportSong):
    source: MVSource = 'audio'
    source_job_id: str = Field(min_length=1, max_length=200)
    source_audio_index: int = Field(ge=0)
    karaoke: dict | None = None
    transfer_id: str = Field(pattern=r'^[a-f0-9-]{32,36}$')
    overwrite: bool = False
    expected_revision: int | None = Field(default=None, ge=0)


def fenced_text(text):
    longest = max((len(run) for run in re.findall(r'`+', text)), default=0)
    fence = '`' * max(3, longest + 1)
    return f'{fence}text\n{text}\n{fence}'


def song_script(title, lyrics, style):
    return f'# {title}\n\n## 歌词\n{fenced_text(lyrics or "（暂无歌词）")}\n\n## 风格提示词\n{style or "（暂无风格提示词）"}'


def lyric_reference(karaoke):
    """Readable line cues shared by the script and the episode-scoped writing prompt."""
    def timecode(ms):
        if type(ms) is not int or ms < 0:
            return '待对齐'
        minutes, rest = divmod(ms, 60000)
        return f'{minutes:02}:{rest // 1000:02}.{rest % 1000:03}'

    labels = {'male': '男声', 'female': '女声', 'chorus': '合唱'}
    rows = []
    for index, line in enumerate((karaoke or {}).get('lines') or [], 1):
        if not isinstance(line, dict):
            continue
        parts = line.get('vocal_parts')
        voices = '＋'.join(labels.get(p, p) for p in parts if isinstance(p, str)) if isinstance(parts, list) else ''
        delivery = line.get('vocal_delivery')
        delivery = {'sung': '唱', 'spoken': '说'}.get(delivery, delivery) if isinstance(delivery, str) else None
        start, end = timecode(line.get('start_ms')), timecode(line.get('end_ms'))
        review = ' · 待复核' if line.get('needs_review') else ''
        rows.append(f'L{index:02}  {start}–{end}{review}｜{voices or "声部未标注"}｜{delivery or "唱说未标注"}｜{line.get("text", "")}')
        note = line.get('vocal_note')
        if isinstance(note, str) and note.strip():
            rows.append(f'  演绎说明：{note}')
    return '## 歌词对齐与演绎标注\n' + fenced_text('\n'.join(rows)) if rows else ''


def summary(project, episode):
    mv = episode.mv
    steps = [{'id': key, 'label': label, **mv.steps.get(key, MVStep()).model_dump()}
             for key, label in STAGES.items()]
    current = next((s for s in steps if s['status'] in ('in_progress', 'failed', 'needs_review')), None)
    current = current or next((s for s in steps if s['status'] != 'completed'), steps[-1])
    done = sum(s['status'] == 'completed' for s in steps)
    return {
        'source': mv.source, 'song_key': mv.song_key, 'song_title': mv.song_title,
        'project_id': project.id, 'project_name': project.name,
        'episode_id': episode.id, 'title': episode.title, 'revision': project.revision,
        'stage': current['id'], 'stage_label': current['label'], 'status': current['status'],
        'status_label': STATUS_LABELS[current['status']], 'note': current['note'],
        'progress': round(done / len(steps) * 100), 'completed_steps': done, 'steps': steps,
        'updated': project.updated, 'progress_mode': 'manual',
        'import_version': mv.import_version, 'has_audio': bool(mv.audio), 'has_karaoke': bool(mv.karaoke),
    }


def register_mv_api(app, store, secured):
    @app.get('/v1/mv/plans', dependencies=secured, tags=['MV'])
    def list_plans(song_key: str | None = None, source: MVSource | None = None):
        plans, unavailable = [], []
        for pid in store.roots:
            try:
                p = store.load(pid)
            except HTTPException:
                unavailable.append(pid)
                continue
            for c in p.chapters:
                for e in c.episodes:
                    if e.mv and (song_key is None or e.mv.song_key == song_key) and (source is None or e.mv.source == source):
                        plans.append(summary(p, e))
        result = {'plans': plans}
        if unavailable:
            result['unavailable_projects'] = unavailable
        return result

    @app.post('/v1/projects/{id}/mv/plans', dependencies=secured, tags=['MV'])
    def import_song(id: str, req: ImportSong, response: Response):
        title = req.title.strip()
        if not title or not req.song_key.strip() or not req.song_title.strip():
            raise HTTPException(422, '歌曲标识、歌名和剧本名不能为空')
        with store.lock:
            p = store.load(id)
            for c in p.chapters:
                for e in c.episodes:
                    if e.mv and e.mv.source == 'library' and e.mv.song_key == req.song_key:
                        return {'created': False, 'plan': summary(p, e)}
            chapter = next((c for c in p.chapters if c.title == 'MV 制作计划'), None)
            if chapter is None:
                chapter = Chapter(title='MV 制作计划')
                p.chapters.append(chapter)
            mv = MVPlan(**req.model_dump(exclude={'title'}))
            script = '\n\n'.join([f'# {title}', '## 歌词\n' + (req.lyrics or '（暂无歌词）'),
                                   '## 风格提示词\n' + (req.style_prompt or '（暂无风格提示词）')])
            e = Episode(title=title, script=script, mv=mv)
            chapter.episodes.append(e)
            p = store.save(id, p, '音乐库 · 加入 MV 制作计划', mv_control=True)
            response.status_code = 201
            return {'created': True, 'plan': summary(p, e)}

    @app.post('/v1/projects/{id}/mv/transfers', dependencies=secured, tags=['MV'])
    async def transfer_audio(id: str, payload: str = Form(...), file: UploadFile = File(...), episode_id: str | None = None):
        try:
            req = AudioTransfer.model_validate_json(payload)
        except ValidationError:
            raise HTTPException(422, '音频发送数据格式无效')
        if not req.title.strip() or not req.song_key.strip() or not req.song_title.strip():
            raise HTTPException(422, '歌曲标识、歌名和剧本名不能为空')
        if req.karaoke is not None:
            data = req.karaoke
            duration = data.get('duration_ms')
            if not isinstance(data.get('lines'), list) or type(duration) not in (int, float) or not math.isfinite(duration) or not 0 < duration <= 3600000:
                raise HTTPException(422, 'Karaoke 歌词数据格式无效')
            for line in data['lines']:
                if not isinstance(line, dict) or not isinstance(line.get('text'), str) or not isinstance(line.get('words'), list):
                    raise HTTPException(422, 'Karaoke 歌词行格式无效')
                for item in [line, *line['words']]:
                    if not isinstance(item, dict) or not isinstance(item.get('text'), str):
                        raise HTTPException(422, 'Karaoke 字词格式无效')
                    times = [item.get('start_ms'), item.get('end_ms')]
                    if any(value is not None and (type(value) is not int or not 0 <= value <= duration) for value in times):
                        raise HTTPException(422, 'Karaoke 时间必须为有效毫秒值或 null')
                    if all(value is not None for value in times) and times[1] <= times[0]:
                        raise HTTPException(422, 'Karaoke 结束时间必须晚于开始时间')
            try:
                encoded = json.dumps(data, ensure_ascii=False, allow_nan=False)
            except (ValueError, TypeError):
                raise HTTPException(422, 'Karaoke 数据包含无效数值')
            if len(encoded) > 2_000_000:
                raise HTTPException(422, 'Karaoke 歌词数据过大')
        extension = Path(file.filename or '').suffix.lower()
        if extension not in ('.wav', '.mp3', '.flac', '.ogg', '.m4a'):
            raise HTTPException(422, 'MV 音频支持 WAV、MP3、FLAC、OGG、M4A')
        # Stage the stream outside the project lock. Commit media and document together.
        fd, filename = tempfile.mkstemp(dir=store.home, suffix='.transfer')
        temporary = Path(filename)
        audio_digest = hashlib.sha256()
        total = 0
        target = None
        try:
            with os.fdopen(fd, 'wb') as stream:
                while chunk := await file.read(1024 * 1024):
                    total += len(chunk)
                    if total > 95 * 1024 * 1024:
                        raise HTTPException(413, 'MV 音频超过 95 MB，请先转换为 MP3')
                    stream.write(chunk)
                    audio_digest.update(chunk)
            if not total:
                raise HTTPException(422, '音频文件为空')
            content = req.model_dump(exclude={'overwrite', 'expected_revision', 'transfer_id'})
            def fingerprint(source):
                metadata = json.dumps({**content, 'source': source}, sort_keys=True, ensure_ascii=False, allow_nan=False)
                return hashlib.sha256(metadata.encode() + audio_digest.digest()).hexdigest()

            digest = fingerprint(req.source)
            with store.lock:
                p = store.load(id)
                e = next((e for c in p.chapters for e in c.episodes if e.mv and (e.mv.source, e.mv.song_key) == (req.source, req.song_key)), None)
                destination = None
                if episode_id is not None:
                    destination = next((ep for c in p.chapters for ep in c.episodes if ep.id == episode_id), None)
                    if destination is None:
                        raise HTTPException(404, '找不到要关联原曲的分集')
                    if (e is not None and destination.id != e.id) or (e is None and destination.mv is not None):
                        raise HTTPException(409, '歌曲或分集已有其他关联')
                if e and e.mv.transfer_id == req.transfer_id:
                    if e.mv.transfer_fingerprint != digest and not (
                        req.source == 'library' and e.mv.transfer_fingerprint == fingerprint(LEGACY_LIBRARY_SOURCE)
                    ):
                        raise HTTPException(409, '相同发送标识不能用于不同内容，请重新发起发送')
                    return {'created': False, 'overwritten': False, 'replayed': True, 'plan': summary(p, e)}
                if e and not req.overwrite:
                    raise HTTPException(409, {'code': 'already_sent', 'message': '这首歌曲已经发送过，请确认是否覆盖为新版本', 'plan': summary(p, e)})
                if (e or destination) and req.expected_revision != p.revision:
                    detail = {'code': 'revision_conflict', 'message': '分镜项目已修改，请检查最新版本后再次确认'}
                    if e is not None:
                        detail['plan'] = summary(p, e)
                    raise HTTPException(409, detail)
                created = e is None
                if created and destination is not None:
                    e = destination
                elif created:
                    chapter = next((c for c in p.chapters if c.title == 'MV 制作计划'), None)
                    if chapter is None:
                        chapter = Chapter(title='MV 制作计划')
                        p.chapters.append(chapter)
                    e = Episode()
                    chapter.episodes.append(e)
                version = 1 if created else e.mv.import_version + 1
                relative = f'media/{uid()}{extension}'
                target = store.root(id) / relative
                temporary.replace(target)
                e.title = req.title.strip()
                if not (created and destination is not None and e.script):
                    e.script = song_script(e.title, req.lyrics, req.style_prompt)
                reference = lyric_reference(req.karaoke)
                if reference and reference not in e.script:
                    e.script += '\n\n' + reference
                # Retain storyboard work for comparison; source-dependent progress resets.
                e.mv = MVPlan(**{k: v for k, v in content.items() if k != 'title'},
                              audio=relative, import_version=version, transfer_id=req.transfer_id, transfer_fingerprint=digest)
                if req.karaoke:
                    e.mv.steps['lyrics'] = MVStep(status='needs_review', actor='audio', note='已附 Karaoke 歌词，请试听确认', updated_at=datetime.now(timezone.utc).isoformat())
                p = store.save(id, p, f'音频 APP · {"发送" if created else "覆盖发送"} MV · v{version}', mv_control=True)
                target = None
                return {'created': created, 'overwritten': not created, 'plan': summary(p, e)}
        finally:
            temporary.unlink(missing_ok=True)
            if target is not None:
                target.unlink(missing_ok=True)

    @app.patch('/v1/projects/{id}/mv/plans/{eid}/steps/{stage}', dependencies=secured, tags=['MV'])
    def update_progress(id: str, eid: str, stage: str, req: ProgressUpdate):
        if stage not in STAGES:
            raise HTTPException(422, '未知 MV 阶段')
        with store.lock:
            p = store.load(id)
            if p.revision != req.revision:
                raise HTTPException(409, '项目已修改，请刷新后再登记进度')
            e = next((e for c in p.chapters for e in c.episodes if e.id == eid and e.mv), None)
            if e is None:
                raise HTTPException(404, 'MV 计划不存在')
            e.mv.steps[stage] = MVStep(status=req.status, note=req.note, actor='manual',
                                     updated_at=datetime.now(timezone.utc).isoformat())
            p = store.save(id, p, f'手动登记 MV 进度 · {STAGES[stage]} · {STATUS_LABELS[req.status]}', mv_control=True)
            return {'project': p, 'plan': summary(p, e)}
