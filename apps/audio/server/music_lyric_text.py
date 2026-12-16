"""Platform-independent, conflict-checked edits to saved song lyric text."""
import hashlib
import json
import re
import shutil
import tempfile
import time
from pathlib import Path
from fastapi import HTTPException
from pydantic import Field
from .core import connect
from .models import StrictModel
from .lyrics_text_edits import recording_lyrics, apply_full_lyrics
from .lyrics_worker import clean_lyrics, exports


def digest(text):
    return hashlib.sha256(text.encode('utf-8')).hexdigest()


class LyricTextEdit(StrictModel):
    lyrics: str = Field(min_length=1, max_length=20000)
    expected_lyrics_sha256: str = Field(pattern=r'^[a-f0-9]{64}$')
    apply_to_all_recordings: bool = False
    recording_only: bool = False


def same_structure(before, after):
    old, new = before.split('\n'), after.split('\n')
    if len(old) != len(new):
        return False
    for a, b in zip(old, new):
        if not a.strip() or a.lstrip().startswith('['):
            if a != b:
                return False
        elif not b.strip() or re.findall(r'\[[^\]]*\]', a) != re.findall(r'\[[^\]]*\]', b):
            return False
    return True


def saved_recording_lyrics(db, request, index):
    text = recording_lyrics(request, index)
    if text or request.get('operation') != 'separate' or not request.get('source_job_id'):
        return text
    parent = db.execute('SELECT request FROM jobs WHERE id=?', (request['source_job_id'],)).fetchone()
    return recording_lyrics(json.loads(parent[0]), request.get('source_audio_index', 0)) if parent else ''


def write_recording_text(db, song_id, index, request, lyrics, file_count):
    old = recording_lyrics(request, index)
    if old == lyrics:
        return
    if file_count > 1:
        request.setdefault('lyrics_by_index', {})[str(index)] = lyrics
    else:
        request['lyrics'] = lyrics
        request.get('lyrics_by_index', {}).pop(str(index), None)
    db.execute('UPDATE jobs SET request=?,updated=? WHERE id=?',
               (json.dumps(request, ensure_ascii=False), time.time(), song_id))
    from .music_languages import seed_languages
    seed_languages(db, song_id)


def latest_alignment(db, song_id, index):
    return db.execute("""SELECT * FROM jobs WHERE service='lyrics'
        AND COALESCE(json_extract(request,'$.source_audio_stale'),0)=0
        AND json_extract(request,'$.source_job_id')=? AND json_extract(request,'$.source_audio_index')=?
        ORDER BY created DESC LIMIT 1""", (song_id, index)).fetchone()


def commit_alignment(db, job_id, result, karaoke):
    files = [f for f in result['files'] if f.get('kind') == 'lyrics']
    if not files:
        raise HTTPException(409, '歌词输出文件不存在')
    output = Path(files[0]['path']).parent
    # Finish rendering every format before publishing the new text and timing.
    with tempfile.TemporaryDirectory(dir=output) as staging:
        staged = exports(karaoke, Path(staging))
        published = []
        try:
            for item in staged:
                file = Path(item['path'])
                destination = output / file.name
                backup = file.with_suffix('.previous' + file.suffix) if destination.exists() else None
                if backup:
                    shutil.copyfile(destination, backup)
                file.replace(destination)
                published.append((destination, backup))
            db.execute('UPDATE jobs SET result=?,updated=? WHERE id=?',
                       (json.dumps({**result, 'karaoke': karaoke}, ensure_ascii=False), time.time(), job_id))
            db.commit()
        except Exception:
            for destination, backup in reversed(published):
                if backup:
                    backup.replace(destination)
                else:
                    destination.unlink(missing_ok=True)
            raise


def require_lyric_song(db, job_id, index):
    row = db.execute("SELECT * FROM jobs WHERE id=? AND service='music' AND status='succeeded'", (job_id,)).fetchone()
    if not row:
        raise HTTPException(404, '歌曲不存在或尚未完成')
    if db.execute('SELECT 1 FROM music_trash WHERE job_id=?', (job_id,)).fetchone() or db.execute(
        'SELECT 1 FROM music_song_trash WHERE job_id=? AND song_index=?', (job_id, index)
    ).fetchone():
        raise HTTPException(404, '歌曲已删除')
    result = json.loads(row['result'] or '{}')
    files = result.get('files') or []
    if not 0 <= index < (len(files) or int(bool(json.loads(row['request']).get('import_source')))):
        raise HTTPException(404, '歌曲不存在')
    return row


def register_lyric_text(app, manager, secured):
    route = '/v1/music/jobs/{job_id}/songs/{index}/lyrics/text'

    @app.get(route, dependencies=secured, tags=['Music lyric text'])
    def get_text(job_id: str, index: int):
        with connect(manager.db_path) as db:
            row = require_lyric_song(db, job_id, index)
            lyrics = saved_recording_lyrics(db, json.loads(row['request']), index)
            return {'lyrics': lyrics, 'sha256': digest(lyrics)}

    @app.put(route, dependencies=secured, tags=['Music lyric text'])
    async def edit_text(job_id: str, index: int, edit: LyricTextEdit):
        if not edit.lyrics.strip():
            raise HTTPException(422, '歌词不能为空')
        async with manager.control_lock:
            with connect(manager.db_path) as db:
                db.execute('BEGIN IMMEDIATE')
                row = require_lyric_song(db, job_id, index)
                files = json.loads(row['result'] or '{}').get('files') or []
                if len(files) > 1 and not (edit.apply_to_all_recordings or edit.recording_only):
                    raise HTTPException(409, '该任务的多个录音共享歌词，请明确整组修改范围')
                # The request stores shared lyric text. An explicitly scoped
                # edit from a visible recording never changes trash state.
                request = json.loads(row['request'])
                old = saved_recording_lyrics(db, request, index)
                if digest(old) != edit.expected_lyrics_sha256:
                    raise HTTPException(409, '歌词已改变，请重新读取后再修改')
                if not edit.recording_only and not same_structure(old, edit.lyrics):
                    raise HTTPException(422, '此接口仅修改歌词用字，须保留行数、空行和段落标签')
                if old == edit.lyrics and (edit.recording_only or not request.get('lyrics_by_index')):
                    return {'changed': False, 'sha256': digest(old), 'lyrics': old, 'timing_unchanged': True}
                db.execute('''CREATE TABLE IF NOT EXISTS music_lyric_text_revisions (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, job_id TEXT NOT NULL, song_index INTEGER NOT NULL,
                    before_lyrics TEXT NOT NULL, after_lyrics TEXT NOT NULL,
                    before_sha256 TEXT NOT NULL, after_sha256 TEXT NOT NULL, created REAL NOT NULL)''')
                now = time.time()
                revision = db.execute('''INSERT INTO music_lyric_text_revisions
                    (job_id,song_index,before_lyrics,after_lyrics,before_sha256,after_sha256,created)
                    VALUES (?,?,?,?,?,?,?)''',
                    (job_id, index, old, edit.lyrics, digest(old), digest(edit.lyrics), now)).lastrowid
                updated = False
                if edit.recording_only:
                    aligned = latest_alignment(db, job_id, index)
                    if aligned and aligned['status'] in ('queued','running'):
                        raise HTTPException(409, '歌词正在对齐，请在完成后保存')
                    previous = {index: old}
                    write_recording_text(db, job_id, index, request, edit.lyrics, len(files))
                    if aligned and aligned['status'] == 'succeeded' and clean_lyrics(old) != clean_lyrics(edit.lyrics):
                        result = json.loads(aligned['result'] or '{}')
                        if result.get('karaoke'):
                            karaoke = apply_full_lyrics(result['karaoke'], edit.lyrics)
                            if karaoke['lines'] != result['karaoke']['lines']:
                                commit_alignment(db, aligned['id'], result, karaoke)
                                updated = True
                else:
                    previous = {i: recording_lyrics(request, i) for i in range(len(files))}
                    request['lyrics'] = edit.lyrics
                    request.pop('lyrics_by_index', None)
                    db.execute('UPDATE jobs SET request=?,updated=? WHERE id=?',
                               (json.dumps(request, ensure_ascii=False), now, job_id))
            if updated:
                from .lyrics_versions import sync_song_versions
                sync_song_versions(manager, job_id, index, previous={aligned['id']: result['karaoke']})
            from .song_lyrics_files import sync_song_text
            sync_song_text(manager, job_id, index=index if edit.recording_only else None, previous=previous)
            return {'changed': True, 'revision_id': revision, 'sha256': digest(edit.lyrics),
                    'lyrics': edit.lyrics, 'timing_unchanged': not updated}
