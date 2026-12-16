"""Portable, per-recording copies of the committed karaoke timeline."""
import hashlib
import json
import re
import threading
from contextlib import suppress
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool

from .core import ALIGNED_TRACKS_SQL, connect
from .lyrics_worker import corrected_timeline
from .music_lyric_text import commit_alignment, latest_alignment
from .music_playback_versions import PlaybackDefault, file_key, playback_versions
from .song_lyrics_files import publish_bytes


_lock = threading.Lock()
_owner = 'local-ai-service'
_metadata = {'generated_by', 'audio_file', 'title'}


def _timeline(document):
    return {key: value for key, value in document.items() if key not in _metadata}


def _read(path):
    if path.is_symlink() or not path.is_file() or path.stat().st_size > 32 * 1024 * 1024:
        return None
    try:
        value = json.loads(path.read_text(encoding='utf-8-sig'))
    except (ValueError, RecursionError):
        return None
    return value if isinstance(value, dict) else None


def _current(audio):
    # Never replace unrelated JSON or the sidecar of a same-stem MP3/WAV.
    available = None
    for path in (audio.with_suffix('.karaoke.json'), audio.with_name(audio.name + '.karaoke.json')):
        if not path.exists() and not path.is_symlink():
            available = available or path
            continue
        data = _read(path)
        if data and data.get('generated_by') == _owner and data.get('audio_file') == audio.name:
            return path, data
    if available:
        return available, None
    raise FileExistsError(f'同名歌词文件已存在，未覆盖：{audio.name}')


def _write(path, data, *, replace=False):
    content = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) + '\n'
    publish_bytes(path, content.encode('utf-8'), replace=replace)


def _archive(current, data, when):
    # A few saves can land in the same second. Keep the suffix sortable and unique.
    while True:
        target = current.with_name(f'{current.stem}_{when:%Y%m%d_%H%M%S}.json')
        try:
            _write(target, data)
            return target
        except FileExistsError:
            when += timedelta(seconds=1)


def _replace_current(current, old, new, *, previous=None):
    archived = None
    snapshot = old or previous
    if snapshot and _timeline(snapshot) != _timeline(new):
        archived = _archive(current, snapshot, datetime.now())
    try:
        _write(current, new, replace=old is not None)
    except Exception:
        if archived:
            archived.unlink(missing_ok=True)
        raise
    return archived


def _publish(audio, title, records, previous=None):
    current, old = _current(audio)
    metadata = {'generated_by': _owner, 'audio_file': audio.name, 'title': title}

    def document(row):
        return {**json.loads(row['result'])['karaoke'], **metadata}

    new = document(records[0])
    if old == new:
        return current
    if old is None and len(records) > 1 and not any(_history(current)):
        # Existing installations may already have several whole-song alignment jobs.
        for record in reversed(records[1:]):
            _archive(current, document(record), datetime.fromtimestamp(record['updated']))
    # An edit can finish before the startup backfill reaches this recording.
    prior = (previous or {}).get(records[0]['id'])
    _replace_current(current, old, new, previous={**prior, **metadata} if prior else None)
    return current


def _history(current):
    pattern = re.compile(re.escape(current.stem) + r'_[0-9]{8}_[0-9]{6}\.json')
    return (p for p in current.parent.iterdir() if pattern.fullmatch(p.name) and not p.is_symlink() and p.is_file())


def _recordings(manager, song_id, index):
    song = manager.job(song_id)
    versions, default = playback_versions(manager, song_id, index, job=song)
    paths = {file_key(p): p for p in versions.values()}
    primary = versions.get('primary')
    title = song['result']['files'][index].get('title') or song['request'].get('title')
    by_audio = {}
    with connect(manager.db_path) as db:
        rows = db.execute("""SELECT id,request,result,updated FROM jobs
            WHERE service='lyrics' AND status='succeeded' AND COALESCE(json_extract(request,'$.source_audio_stale'),0)=0
            AND json_type(result,'$.karaoke')='object'
            AND json_extract(request,'$.source_job_id')=? AND json_extract(request,'$.source_audio_index')=?
            ORDER BY created DESC, rowid DESC""", (song_id, index))
        for row in rows:
            origin = json.loads(row['request'])
            if origin.get('source_audio_file_id'):
                audio = paths.get(origin['source_audio_file_id'])
            elif origin.get('input_path'):
                audio = Path(origin['input_path']).resolve()
                if audio not in paths.values():
                    continue
            else:
                audio = primary
            if audio:
                by_audio.setdefault(audio, []).append(row)
    return versions.get(default), title, by_audio


def sync_song_versions(manager, song_id, index, *, previous=None):
    """Publish only successful, committed song alignments, never line drafts or upload previews."""
    if not song_id or index is None:
        return
    try:
        with _lock:
            _, title, recordings = _recordings(manager, song_id, index)
            for audio, records in recordings.items():
                try:
                    _publish(audio, title or audio.stem, records, previous)
                except (OSError, ValueError) as exc:
                    with suppress(OSError):
                        manager.log(f'无法同步歌词对齐文件 {audio.name}: {exc}')
    except Exception as exc:
        # A mirror export failure cannot undo a committed job or audio edit.
        with suppress(OSError):
            manager.log(f'无法读取歌词对齐音频 {song_id}/{index}: {exc}')


def sync_existing_versions(manager):
    with connect(manager.db_path) as db:
        songs = db.execute(ALIGNED_TRACKS_SQL.format(source_filter="json_extract(request,'$.source_job_id') IS NOT NULL")).fetchall()
    for song in songs:
        sync_song_versions(manager, song['job_id'], song['song_index'])


def _compatible(data, active):
    if (data.get('time_unit') != 'ms' or data.get('version') != 1
            or data.get('duration_ms') != active.get('duration_ms')
            or not isinstance(data.get('lines'), list) or not data['lines']):
        return False
    try:
        for line in data['lines']:
            if not isinstance(line.get('text'), str) or not all(isinstance(w.get('text'), str) for w in line['words']):
                return False
            for entry in (line, *line['words']):
                start, end = entry['start_ms'], entry['end_ms']
                if any(v is not None and (type(v) is not int or not 0 <= v <= data['duration_ms']) for v in (start, end)):
                    return False
                if start is not None and end is not None and start >= end:
                    return False
            if 'edit_from_text' in line:
                return False
        corrected_timeline(data, data)
        return True
    except (ValueError, TypeError, AttributeError, KeyError):
        return False


def _versions(current, audio, active):
    for path in sorted(_history(current), reverse=True):
        data = _read(path)
        if not data or data.get('audio_file', audio.name) != audio.name:
            continue
        version = hashlib.sha256(f'{path}:{path.stat().st_mtime_ns}'.encode()).hexdigest()
        karaoke = _timeline(data)
        yield {'id': version, 'name': path.name, 'can_restore': active is not None and _compatible(karaoke, active)}, karaoke


def _restore(manager, song_id, index, record, current, karaoke):
    with connect(manager.db_path) as db:
        db.execute('BEGIN IMMEDIATE')
        row = latest_alignment(db, song_id, index)
        if not row or row['id'] != record['id'] or row['updated'] != record['updated']:
            raise HTTPException(409, '歌词对齐已变化，请刷新后重试')
        old = _read(current)
        if not old or old.get('generated_by') != _owner or _timeline(old) != json.loads(row['result'])['karaoke']:
            raise HTTPException(409, '歌词对齐已变化，请刷新后重试')
        if _timeline(old) == karaoke:
            return
        new = {**karaoke, **{key: old[key] for key in _metadata}}
        archived = _replace_current(current, old, new)
        try:
            commit_alignment(db, row['id'], json.loads(row['result']), karaoke)
        except Exception:
            _write(current, old, replace=True)
            archived.unlink(missing_ok=True)
            raise


def _list(manager, song_id, index, *, restore=None):
    with _lock:
        audio, title, recordings = _recordings(manager, song_id, index)
        records = recordings.get(audio)
        empty = {'default': None, 'versions': []}
        if not records:
            if restore is not None:
                raise HTTPException(409, '当前播放音频没有可用的歌词对齐')
            return empty
        try:
            current = _publish(audio, title or audio.stem, records)
            active = json.loads(records[0]['result'])['karaoke']
            with connect(manager.db_path) as db:
                latest = latest_alignment(db, song_id, index)
            if not latest or latest['id'] != records[0]['id']:
                if restore is not None:
                    raise HTTPException(409, '歌词对齐已变化，请刷新后重试')
                active = None
            if restore is not None and restore != 'current':
                for item, karaoke in _versions(current, audio, active):
                    if item['id'] != restore:
                        continue
                    if not item['can_restore']:
                        raise HTTPException(409, '歌词版本格式或时长与当前音频不匹配')
                    _restore(manager, song_id, index, records[0], current, karaoke)
                    active = karaoke
                    break
                else:
                    raise HTTPException(404, '歌词版本不存在，请刷新后重试')
            versions = [{'id': 'current', 'name': current.name, 'can_restore': False}]
            versions.extend(item for item, _ in _versions(current, audio, active))
            return {'default': 'current', 'versions': versions}
        except (OSError, ValueError) as exc:
            manager.log(f'无法刷新歌词对齐版本 {song_id}/{index}: {exc}')
            if restore is not None:
                raise HTTPException(409, '无法读写音频目录中的歌词对齐文件') from exc
            return {**empty, 'warning': '无法读写音频目录中的歌词对齐文件'}


def register_lyrics_versions(app, manager, secured, lyrics_lock):
    route = '/v1/music/jobs/{job_id}/songs/{index}/lyrics-versions'

    @app.get(route, dependencies=secured)
    @app.post(route + '/refresh', dependencies=secured)
    def list_lyrics_versions(job_id: str, index: int):
        return _list(manager, job_id, index)

    @app.put(route + '/default', dependencies=secured)
    async def set_lyrics_default(job_id: str, index: int, value: PlaybackDefault):
        async with lyrics_lock:
            return await run_in_threadpool(_list, manager, job_id, index, restore=value.version)
