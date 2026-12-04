"""Persist and resolve descriptive music provenance without copying audio."""
import json
from pathlib import Path
from fastapi import HTTPException
from .lyrics_text_edits import recording_lyrics
from .music_generation_models import snapshot_model


def song_snapshot(job, index, db_path=None):
    request = job['request']
    file = (job.get('result') or {}).get('files', [])[index]
    metadata = job.get('song_metadata', {}).get(str(index), {})
    titles = request.get('song_titles', [])
    title = metadata.get('title') or file.get('title') or (titles[index] if index < len(titles) else request.get('title')) or Path(file['path']).stem
    return {'kind': 'song', 'job_id': job['id'], 'audio_index': index,
            'title': title, 'group': metadata.get('group', request.get('source_group', request.get('workspace', ''))),
            'created': job['created'], 'duration': file.get('duration'),
            'time_kind': request.get('source_time_kind', 'generated'),
            'model': snapshot_model(db_path, job, index) if db_path else (job.get('result') or {}).get('model'),
            'style': request.get('style', ''), 'lyrics': recording_lyrics(request, index)}


def upload_snapshot(path):
    path = Path(path)
    metadata = path.with_name(path.name + '.metadata.json')
    try:
        saved = json.loads(metadata.read_text('utf-8'))
        name = saved.get('original_name')
    except (OSError, ValueError):
        name = None
    return {'kind': 'upload', 'title': name if isinstance(name, str) and name else None,
            'original_name_saved': bool(name)}


def cover_source(manager, job_id):
    job = manager.job(job_id)
    request = job['request']
    source = dict(request.get('source_song') or {})
    source_id = request.get('source_job_id')
    if source_id:
        try:
            original = manager.job(source_id)
            index = int(request.get('source_audio_index') or 0)
            files = (original.get('result') or {}).get('files', [])
            if original['service'] == 'music' and 0 <= index < len(files):
                source = song_snapshot(original, index, manager.db_path)
                available = index not in original.get('deleted_indices', []) and Path(files[index]['path']).is_file()
                source['available'] = available
                if available:
                    source['url'] = f'/v1/jobs/{source_id}/files/{index}'
                return source
        except HTTPException as error:
            if error.status_code != 404:
                raise
        if source:
            source['available'] = False
            return source
        return {'kind': 'song', 'job_id': source_id,
                'audio_index': request.get('source_audio_index', 0),
                'title': request.get('source_title'), 'available': False}
    path = request.get('reference_audio_path')
    if path:
        if not source:
            source = upload_snapshot(path)
        source['available'] = Path(path).is_file()
        if source['available'] and Path(path).resolve().is_relative_to((manager.home / 'uploads').resolve()):
            source['url'] = f'/v1/music/jobs/{job_id}/reference-audio'
        return source
    return source or None
