import asyncio
import copy
import json
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager, connect
from server.audio_editor import revision
from server.music_analysis_schema import TimelineEdit, apply_edit, lyric_events


def baseline():
    return {'schema_version': 1, 'title': 'Test', 'duration_ms': 10000, 'revision': 0,
        'time_unit': 'ms', 'review_status': 'pending', 'warnings': [], 'waveform_peaks': [],
        'tempo': {'bpm': 120, 'source': 'BeatThis-final0', 'candidates': [60, 120, 240]},
        'events': [{'id': 'a', 'kind': 'instrument', 'label': '电吉他', 'start_ms': 1000,
            'end_ms': 5000, 'duration_ms': 4000, 'source': 'AST', 'score': .7, 'note': '', 'confirmed': False}]}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(Manager, 'start', AsyncMock())
    app = create_app(tmp_path, token='test-key')
    manager = app.state.manager
    source = tmp_path / 'original.wav'; source.write_bytes(b'RIFF-original-audio')
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)', ('song', 'music', 'succeeded', 1, 1,
            json.dumps({'lyrics': '女：春天到了'}), json.dumps({'files': [{'path': str(source), 'title': 'Test', 'duration': 10}]}), None))
    manager.active.music.python = str(source)  # Queue contract only; no inference process launched.
    manager.active.music.ffmpeg = str(source)
    with TestClient(app) as c:
        c.headers['Authorization'] = 'Bearer test-key'
        yield c


def finish(client, job_id, source_id='song'):
    manager = client.app.state.manager
    job = manager.job(job_id)
    source = Path(job['request']['input_path'])
    manager.update(job_id, 'succeeded', {'analysis': baseline(), 'files': [{'path': str(source), 'url': f'/v1/jobs/{job_id}/files/0', 'duration': 10}]})


def test_public_song_analysis_reuse_and_queue_dedup(client):
    path = '/v1/music/jobs/song/songs/0/analysis'
    assert client.get(path).json()['job'] is None
    first = client.post(path, json={})
    assert first.status_code == 202
    job_id = first.json()['id']
    assert first.json()['request']['operation'] == 'analyze'
    assert 'steps' not in first.json()['request'] and 'song_titles' not in first.json()['request']
    assert client.post(path, json={'force': True}).json()['id'] == job_id
    assert client.app.state.manager.queue.qsize() == 1
    finish(client, job_id)
    assert client.post(path, json={}).json()['id'] == job_id
    second = client.post(path, json={'force': True}).json()
    assert second['id'] != job_id
    assert client.get('/v1/music/analysis').json()[0]['id'] == second['id']
    assert client.post('/v1/music/jobs/song/songs/3/analysis', json={}).status_code == 404


def test_revision_conflict_exports_bounds_and_immutable_raw(client):
    job_id = client.post('/v1/music/jobs/song/songs/0/analysis', json={}).json()['id']
    finish(client, job_id)
    endpoint = f'/v1/music/analysis/{job_id}'
    initial = client.get(endpoint).json()
    event = {**initial['timeline']['events'][0], 'start_ms': 1500, 'source': 'invented-model', 'score': .99, 'confirmed': True}
    edit = {'revision': 0, 'bpm': 60, 'events': [event]}
    response = client.put(endpoint+'/timeline', json=edit)
    assert response.status_code == 200
    data = response.json()['timeline']
    assert data['revision'] == 1 and data['tempo']['source'] == 'manual'
    assert data['events'][0]['source'] == 'manual' and data['events'][0]['score'] is None
    assert data['events'][0]['duration_ms'] == 3500
    assert client.put(endpoint+'/timeline', json=edit).status_code == 409
    assert client.get(endpoint+'/export?format=json').json()['revision'] == 1
    assert client.get(endpoint+'/export?format=json&revision=0').json()['events'][0]['start_ms'] == 1000
    assert '00:01.500' in client.get(endpoint+'/export?format=txt').text
    assert client.get(endpoint+'/export?revision=99').status_code == 404
    edit['revision'] = 1; edit['events'][0]['end_ms'] = 10001
    assert client.put(endpoint+'/timeline', json=edit).status_code == 422
    edit['events'][0]['end_ms'] = 5000;edit['events'].append(copy.deepcopy(edit['events'][0]))
    assert client.put(endpoint+'/timeline', json=edit).status_code == 422
    assert client.app.state.manager.job(job_id)['result']['analysis'] == baseline()


def test_stale_source_blocks_edits_but_keeps_history(client):
    path = '/v1/music/jobs/song/songs/0/analysis'
    job = client.post(path, json={}).json();finish(client, job['id'])
    Path(job['request']['input_path']).write_bytes(b'RIFF-edited')
    endpoint = f'/v1/music/analysis/{job["id"]}'
    assert client.get(endpoint).json()['stale']
    assert client.put(endpoint+'/timeline', json={'revision': 0, 'bpm': 120, 'events': []}).status_code == 409
    assert client.get(endpoint+'/export').json()['source_audio_stale']
    assert client.post(path, json={}).json()['id'] != job['id']


def test_upload_auth_validation_and_openapi(client):
    endpoints = ['/v1/music/analysis', '/v1/music/analysis/anything', '/v1/music/jobs/song/songs/0/analysis']
    for endpoint in endpoints:
        assert client.get(endpoint, headers={'Authorization': 'Bearer wrong'}).status_code == 401
    assert client.post('/v1/music/analyze/file', files={'file': ('song.wav', b'RIFF')}, headers={'Authorization': 'Bearer wrong'}).status_code == 401
    response = client.post('/v1/music/analyze/file', files={'file': ('song.wav', b'RIFF')}, data={'separate_drums': 'false'})
    assert response.status_code == 202
    job = response.json()
    assert job['request']['title'] == 'song.wav' and job['request']['separate_drums'] is False
    assert client.post('/v1/music/analyze', json={'upload_id': '../private'}).status_code == 404
    assert client.post('/v1/music/analyze', json={'upload_id': 'anything', 'input_path': 'C:/private'}).status_code == 422
    assert client.post('/v1/music/analyze/file', files={'file': ('song.exe', b'MZ')}).status_code == 415
    assert client.post('/v1/music/analyze/file', files={'file': ('song.wav', b'')}).status_code == 400
    assert client.get('/v1/music/analysis/song').status_code == 404
    for path in ('/v1/music/analyze', '/v1/music/analyze/file', '/v1/music/analysis/{analysis_id}/timeline'):
        assert path in client.get('/openapi.json').json()['paths']


def test_annotation_transfer_never_guesses_voice_from_pitch():
    karaoke = {'lines': [{'text': '春天到了', 'start_ms': 200, 'end_ms': 900},
                         {'text': '没有标注', 'start_ms': 1000, 'end_ms': 1700},
                         {'text': '未知时间', 'start_ms': None, 'end_ms': None}]}
    data = lyric_events(karaoke, '女：春天到了\n男：其他歌词', 2000)
    vocals = [e for e in data if e['kind'] == 'vocal']
    assert len(vocals) == 2
    assert vocals[0]['label'] == '女声' and vocals[0]['source'] == 'karaoke+lyric_annotation'
    assert vocals[1]['label'] == '人声（声部待确认）'
    assert all(not e['confirmed'] for e in data)
