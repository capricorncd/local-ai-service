import asyncio
import json
from pathlib import Path

from fastapi.testclient import TestClient
from server.app import create_app
from server.core import connect
from server.music_sources import song_snapshot


def add(manager, job_id, request, files, model='YuE2', created=123):
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
                   (job_id, 'music', 'succeeded', created, created, json.dumps(request), json.dumps({'files': files, 'model': model})))


def test_cover_source_resolves_exact_batch_track_beyond_recent_history_and_keeps_snapshot(tmp_path):
    with TestClient(create_app(tmp_path / 'app', token='secret')) as client:
        manager = client.app.state.manager
        audio = tmp_path / 'original.wav'
        audio.write_bytes(b'original')
        files = [{'path': str(audio), 'title': 'First song', 'duration': 12}, {'path': str(audio), 'title': 'Second song', 'duration': 34}]
        add(manager, 'source', {'style': 'original style', 'lyrics': 'original lyrics'}, files, created=1)
        manager.edit_song('source', 1, 'Renamed source', 'Workspace')
        snapshot = song_snapshot(manager.job('source'), 1)
        add(manager, 'cover', {'variation_action': 'cover', 'source_job_id': 'source', 'source_audio_index': 1, 'source_song': snapshot}, [], created=2)
        with connect(manager.db_path) as db:
            for index in range(201):
                db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)', (f'recent{index}', 'sfx', 'succeeded', 1000+index, 0, '{}', '{}'))
        assert 'source' not in {job['id'] for job in manager.jobs()}
        endpoint = '/v1/music/jobs/cover/source'
        assert client.get(endpoint).status_code == 401
        client.headers['Authorization'] = 'Bearer secret'
        source = client.get(endpoint).json()
        assert source['title'] == 'Renamed source' and source['audio_index'] == 1
        assert source['group'] == 'Workspace' and source['duration'] == 34
        assert source['style'] == 'original style' and source['lyrics'] == 'original lyrics'
        assert client.get(source['url']).content == b'original'
        with connect(manager.db_path) as db:
            db.execute('INSERT INTO music_trash VALUES (?,?,?)', ('source', '', 0))
        source = client.get(endpoint).json()
        assert source['title'] == 'Renamed source' and source['available'] is False
        assert 'url' not in source


def test_uploaded_cover_retains_original_filename_and_streams_reference_without_new_copy(tmp_path):
    with TestClient(create_app(tmp_path / 'app', token='secret')) as client:
        manager = client.app.state.manager
        client.headers['Authorization'] = 'Bearer secret'
        upload = client.post('/v1/uploads', files={'file': ('My original song.mp3', b'original audio')}).json()['upload_id']
        path = manager.home / 'uploads' / upload
        add(manager, 'cover', {'variation_action': 'cover', 'reference_audio_path': str(path)}, [])
        source = client.get('/v1/music/jobs/cover/source').json()
        assert source['title'] == 'My original song.mp3' and source['original_name_saved']
        assert client.get(source['url']).content == b'original audio'
        playback = client.post('/v1/playback', json={'source': source['url']}).json()['url']
        response = client.get(playback, headers={'Range': 'bytes=0-3'})
        assert response.status_code == 206 and response.content == b'orig'
        assert list((manager.home / 'uploads').glob('*.mp3')) == [path]
        path.with_name(path.name + '.metadata.json').unlink()
        source = client.get('/v1/music/jobs/cover/source').json()
        assert source['title'] is None and not source['original_name_saved']


def test_imported_cover_without_recorded_parent_does_not_guess_by_title(tmp_path):
    with TestClient(create_app(tmp_path / 'app', token='secret')) as client:
        add(client.app.state.manager, 'imported', {'import_source': 'archive-library', 'title': 'Song-cover-01'}, [])
        assert client.get('/v1/music/jobs/imported/source', headers={'Authorization': 'Bearer secret'}).json() is None
