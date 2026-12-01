"""Platform-independent API for referencing existing local music files."""
import asyncio
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3
import time

from fastapi import HTTPException
from pydantic import AwareDatetime, Field, field_validator, model_validator

from .core import AUDIO_EXTENSIONS, connect
from .models import StrictModel


class ImportedSong(StrictModel):
    source_key: str = Field(min_length=1, max_length=1000)
    title: str = Field(min_length=1, max_length=300)
    workspace: str = Field(default='', max_length=60)
    audio_path: str = Field(min_length=1, max_length=2000)
    attachments: list[str] = Field(default_factory=list, max_length=100)
    style: str = Field(default='', max_length=20000)
    lyrics: str = Field(default='', max_length=20000)
    description: str = Field(default='', max_length=20000)
    created_at: AwareDatetime
    model: str = Field(default='', max_length=300)
    instrumental: bool = False
    categories: list[str] = Field(default_factory=list, max_length=100)

    @field_validator('source_key', 'title', 'workspace')
    @classmethod
    def trim_label(cls, value, info):
        value = value.strip()
        if not value and info.field_name != 'workspace':
            raise ValueError('标识和歌名不能为空')
        return value


class MusicImportRequest(StrictModel):
    root_directory: str = Field(min_length=1, max_length=2000)
    songs: list[ImportedSong] = Field(min_length=1, max_length=1000)

    @model_validator(mode='after')
    def unique_sources(self):
        if len({s.source_key for s in self.songs}) != len(self.songs):
            raise ValueError('同一请求不能含有重复的来源标识')
        return self


def import_music(manager, payload):
    root = Path(payload.root_directory)
    if not root.is_absolute():
        raise HTTPException(422, 'root_directory 必须是绝对目录')
    try:
        root = root.resolve(strict=True)
    except (OSError, ValueError) as error:
        raise HTTPException(422, '音频根目录不存在') from error
    if not root.is_dir():
        raise HTTPException(422, '音频根目录不存在')

    def source_file(value):
        rel = Path(value)
        if not value or len(value) > 2000 or rel.is_absolute() or rel.drive or '..' in rel.parts:
            raise HTTPException(422, '文件必须使用根目录内的相对路径')
        try:
            path = (root / rel).resolve(strict=True)
        except (OSError, ValueError) as error:
            raise HTTPException(422, '引用的文件不存在：' + value) from error
        if not path.is_relative_to(root) or not path.is_file():
            raise HTTPException(422, '文件不能超出根目录：' + value)
        return path

    with connect(manager.db_path) as db:
        rows = db.execute("""SELECT id, request,
            id IN (SELECT job_id FROM music_trash) OR id IN
            (SELECT job_id FROM music_song_trash WHERE song_index=0) AS deleted
            FROM jobs WHERE service='music' AND COALESCE(json_extract(request,'$.import_source'),'') != ''""").fetchall()
    known = {}
    for row in rows:
        key = json.loads(row['request']).get('source_key')
        if key:
            known.setdefault(key, []).append((row['id'], bool(row['deleted'])))

    # Validate the entire batch before creating any records or backups.
    ready, outcomes = [], []
    for song in payload.songs:
        matches = known.get(song.source_key, [])
        if len(matches) > 1:
            raise HTTPException(409, '来源标识已对应多首歌曲：' + song.source_key)
        if matches:
            job_id, deleted = matches[0]
            outcomes.append(dict(source_key=song.source_key, id=job_id,
                                 status='deleted' if deleted else 'existing'))
            continue
        audio = source_file(song.audio_path)
        if audio.suffix.lower() not in AUDIO_EXTENSIONS:
            raise HTTPException(422, '不支持的音频格式')
        duration = manager.audio_durations.read(audio, manager.config.music.ffmpeg)
        if not duration:
            raise HTTPException(422, '无法读取有效音频：' + song.audio_path)
        paths = [audio] + [source_file(p) for p in song.attachments]
        files = [dict(path=p.relative_to(root).as_posix(), format=p.suffix.lstrip('.').lower(),
                      size=p.stat().st_size) for p in dict.fromkeys(paths)]
        job_id = 'import-' + hashlib.sha256(song.source_key.encode('utf-8')).hexdigest()[:32]
        request = dict(operation='import', import_source='local-files', source_key=song.source_key,
                       source_root=str(root), title=song.title, song_titles=[song.title],
                       workspace=song.workspace, source_group=song.workspace, style=song.style,
                       lyrics=song.lyrics, description_prompt=song.description,
                       source_created_at=song.created_at.isoformat(), source_time_kind='generated',
                       source_duration=duration, instrumental=song.instrumental,
                       categories=song.categories, count=1, source_files=files)
        result = dict(model=song.model or 'Imported audio', scores=[], files=[
            dict(path=str(audio), url=f'/v1/jobs/{job_id}/files/0', title=song.title,
                 duration=duration, external=True)])
        ready.append((song, job_id, request, result))

    backup = None
    if ready:
        directory = manager.home / 'import-backups'
        directory.mkdir(parents=True, exist_ok=True)
        backup = directory / ('before-music-import-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.sqlite3')
        with connect(manager.db_path) as db:
            with closing(sqlite3.connect(backup)) as dest:
                db.backup(dest)
            db.execute('BEGIN IMMEDIATE')
            for song, job_id, request, result in ready:
                # Keep retries/concurrent imports idempotent, including removed songs.
                existing = db.execute("""SELECT id FROM jobs WHERE service='music'
                    AND COALESCE(json_extract(request,'$.import_source'),'') != ''
                    AND json_extract(request,'$.source_key')=?""", (song.source_key,)).fetchall()
                if existing:
                    raise HTTPException(409, '歌曲数据刚刚改变，请重新查询后重试')
                now = time.time()
                db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
                           (job_id, 'music', 'succeeded', song.created_at.timestamp(), now,
                            json.dumps(request, ensure_ascii=False), json.dumps(result, ensure_ascii=False)))
                db.execute('INSERT INTO music_metadata (job_id,song_index,title,group_name) VALUES (?,?,?,?)', (job_id, 0, song.title, song.workspace))
                if song.workspace:
                    db.execute('INSERT OR IGNORE INTO music_workspaces (name, created) VALUES (?,?)', (song.workspace, now))
                outcomes.append(dict(source_key=song.source_key, id=job_id, status='added'))
            from .music_languages import seed_languages
            seed_languages(db)
            from .music_workspace_dates import sync_workspace_updates
            sync_workspace_updates(db)
    return dict(added=len(ready), skipped=len(payload.songs)-len(ready),
                songs=outcomes, backup=str(backup) if backup else None)


def register_music_imports(app, manager, secured):
    @app.post('/v1/music/imports', dependencies=secured, tags=['Music imports'],
              summary='Import local audio references and song metadata')
    async def add_imports(payload: MusicImportRequest):
        """Source adapters stay outside the APP. Existing source keys are skipped,
        including deleted songs; this endpoint never restores or overwrites them.
        Media is referenced in place. All paths must stay under root_directory.
        """
        async with manager.control_lock:
            return await asyncio.to_thread(import_music, manager, payload)
