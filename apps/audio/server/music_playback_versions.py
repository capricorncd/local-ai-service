"""Desktop playback choices belonging to a single recording."""
import hashlib
import json
import os
from collections import Counter
from pathlib import Path

from fastapi import HTTPException
from pydantic import Field

from .core import AUDIO_EXTENSIONS, connect
from .models import StrictModel
from .music_song_directory import other_song_files, song_directory


class PlaybackDefault(StrictModel):
    version: str = Field(min_length=1, max_length=120)


def file_key(path):
    stat = path.stat()
    identity = f'{stat.st_dev}:{stat.st_ino}' if stat.st_ino else str(path)
    return 'file-' + hashlib.sha256(identity.encode()).hexdigest()


def playback_versions(manager, job_id, index, *, job=None):
    job = job or manager.job(job_id)
    files = (job['result'] or {}).get('files', [])
    if job['service'] != 'music' or job['status'] != 'succeeded' or not 0 <= index < len(files) or index in job.get('deleted_indices', []):
        raise HTTPException(404, '歌曲不存在')
    request = job['request']
    versions = {}
    paths = set()

    def add(key, path):
        path = Path(path).resolve()
        if path not in paths and path.suffix.lower() in AUDIO_EXTENSIONS and path.is_file():
            paths.add(path)
            versions[key or file_key(path)] = path

    with connect(manager.db_path) as db:
        if db.execute('SELECT 1 FROM music_trash WHERE job_id=?', (job_id,)).fetchone():
            raise HTTPException(404, '歌曲已删除')
        stems = db.execute("""SELECT id,result FROM jobs WHERE service='music' AND status='succeeded'
            AND json_extract(request,'$.operation')='separate' AND json_extract(request,'$.source_job_id')=?
            AND json_extract(request,'$.source_audio_index')=? AND id NOT IN (SELECT job_id FROM music_trash)
            ORDER BY created,id""", (job_id, index)).fetchall()
        deleted = {(row[0], row[1]) for stem in stems for row in db.execute(
            'SELECT job_id,song_index FROM music_song_trash WHERE job_id=?', (stem['id'],))}
    primary = Path(files[index]['path'])
    add('primary', primary)
    scan = request.get('desktop_audio_scans', {}).get(str(index), {})
    for entry in scan.get('files', []):
        relative = Path(entry['name'])
        candidate = (primary.parent / relative).resolve()
        if not relative.is_absolute() and candidate.is_relative_to(primary.parent.resolve()) and candidate.is_file():
            key = file_key(candidate)
            add('primary' if 'primary' not in versions and key == scan.get('primary') else None, candidate)
    if request.get('import_source') and request.get('source_root') and len(files) == 1:
        root = Path(request['source_root']).resolve()
        for item in request.get('source_files', []):
            relative = Path(item['path'])
            if relative.is_absolute() or relative.drive or '..' in relative.parts or relative.suffix.lower() not in AUDIO_EXTENSIONS:
                continue
            path = (root / relative).resolve()
            if path.is_relative_to(root):
                add(None, path)
    for stem in stems:
        for i, file in enumerate(json.loads(stem['result'])['files']):
            if (stem['id'], i) not in deleted:
                add(None, file['path'])
    preferred = (request.get('desktop_playback_defaults') or {}).get(str(index))
    fallback = 'primary' if 'primary' in versions else next(iter(versions), None)
    return versions, preferred if preferred in versions else fallback


def version_path(manager, job_id, index, version, *, job=None):
    versions, default = playback_versions(manager, job_id, index, job=job)
    path = versions.get(default if version == 'default' else version)
    if not path:
        raise HTTPException(404, '播放文件不存在')
    return path


def audio_duration_ms(manager, path):
    seconds = manager.audio_durations.read(path, manager.config.music.ffmpeg)
    return round(seconds * 1000) if seconds else None


def register_playback_versions(app, manager, secured):
    route = '/v1/music/jobs/{job_id}/songs/{index}/playback-versions'

    @app.get(route, dependencies=secured)
    def list_versions(job_id: str, index: int):
        versions, default = playback_versions(manager, job_id, index)
        names = Counter(path.name.casefold() for path in versions.values())
        return {'versions': [{'id': key, 'name': path.name if names[path.name.casefold()] == 1 else
                              f'{path.parent.name}/{path.name}'} for key, path in versions.items()], 'default': default}

    @app.post(route + '/refresh', dependencies=secured)
    def refresh_versions(job_id: str, index: int):
        versions, _ = playback_versions(manager, job_id, index)
        job = manager.job(job_id)
        directory = Path(job['result']['files'][index]['path']).parent.resolve()
        if not directory.is_dir():
            raise HTTPException(404, '歌曲目录不存在')
        old = job['request'].get('desktop_audio_scans', {}).get(str(index), {})
        primary = file_key(versions['primary']) if 'primary' in versions else old.get('primary')
        known = {entry['key'] for entry in old.get('files', [])}
        known.update(file_key(path) for path in versions.values())
        known.add(job['request'].get('desktop_playback_defaults', {}).get(str(index)))
        known.add(primary)
        with connect(manager.db_path) as db:
            siblings = {Path(f['path']).resolve() for i, f in enumerate(job['result']['files']) if i != index}
            others = siblings | {p for p in other_song_files(db, manager, job_id) if p.is_relative_to(directory)}
            try:
                directory = song_directory(manager, job, index)
                dedicated = not (others - set(versions.values()))
            except HTTPException:
                dedicated = False
            found = []
            for folder, children, names in os.walk(directory):
                parent = Path(folder)
                children[:] = sorted(name for name in children if dedicated and
                                     not (parent/name).is_symlink() and not (parent/name).is_junction())
                for name in sorted(names):
                    path = parent/name
                    if path.suffix.lower() not in AUDIO_EXTENSIONS or path.is_symlink() or not path.is_file():
                        continue
                    key = file_key(path)
                    if path not in others or key in known:
                        found.append({'name': path.relative_to(directory).as_posix(), 'key': key})
            db.execute('BEGIN IMMEDIATE')
            request = json.loads(db.execute('SELECT request FROM jobs WHERE id=?', (job_id,)).fetchone()[0])
            request.setdefault('desktop_audio_scans', {})[str(index)] = {'primary': primary, 'files': found}
            db.execute('UPDATE jobs SET request=? WHERE id=?', (json.dumps(request, ensure_ascii=False), job_id))
        return list_versions(job_id, index)

    @app.put(route + '/default', dependencies=secured)
    def set_default(job_id: str, index: int, value: PlaybackDefault):
        if value.version == 'default':
            raise HTTPException(422, '请选择具体的播放文件')
        path = version_path(manager, job_id, index, value.version)
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            row = db.execute('SELECT request FROM jobs WHERE id=?', (job_id,)).fetchone()
            request = json.loads(row['request'])
            defaults = request.setdefault('desktop_playback_defaults', {})
            if value.version == 'primary':
                defaults.pop(str(index), None)
                scan = request.setdefault('desktop_audio_scans', {}).setdefault(str(index), {})
                scan['primary'] = file_key(path)
            else:
                defaults[str(index)] = value.version
            db.execute('UPDATE jobs SET request=? WHERE id=?', (json.dumps(request, ensure_ascii=False), job_id))
        return {'default': value.version}
