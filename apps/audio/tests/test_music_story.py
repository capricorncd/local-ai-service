import importlib.util
import json
import sys
import uuid
import wave
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager, connect
from server.lyrics_worker import exports, timeline
from server import music_story


@pytest.fixture
def handoff(tmp_path, monkeypatch):
    async def noop(self, **kwargs):
        pass
    monkeypatch.setattr(Manager, 'start', noop)
    monkeypatch.setattr(Manager, 'close', noop)
    story_server = Path(__file__).resolve().parents[2] / 'story/server'
    sys.path.insert(0, str(story_server))
    try:
        spec = importlib.util.spec_from_file_location('handoff_story', story_server / 'app.py')
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        home = tmp_path / 'story'
        remote = module.create_app(home)
    finally:
        sys.path.remove(str(story_server))
    story_token = (home / 'api-token').read_text().strip()
    with TestClient(remote) as recipient:
        recipient.headers['Authorization'] = 'Bearer ' + story_token
        project = recipient.post('/v1/projects/open', json={'name': 'MV', 'directory': str(tmp_path / 'project')}).json()

        async def request(method, path, **kwargs):
            async with httpx.AsyncClient(transport=httpx.ASGITransport(app=remote), base_url='http://test', headers={'Authorization': 'Bearer ' + story_token}) as client:
                response = await client.request(method, path, **kwargs)
            if not response.is_success:
                from fastapi import HTTPException
                raise HTTPException(response.status_code, response.json()['detail'])
            return response.json()
        monkeypatch.setattr(music_story, 'story_request', request)
        audio = tmp_path / 'original.wav'
        with wave.open(str(audio), 'wb') as stream:
            stream.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
            stream.writeframes(b'\0\0' * 24000)
        app = create_app(tmp_path / 'audio', token='audio-test')
        manager = app.state.manager
        with connect(manager.db_path) as db:
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)', ('music-song', 'music', 'succeeded', 1, 1,
                       json.dumps({'style': 'Cinematic rock', 'lyrics': 'Hello\nWorld', 'title': '歌曲', 'count': 1}),
                       json.dumps({'files': [{'path': str(audio), 'duration': 3, 'url': '/v1/jobs/music-song/files/0'}]}), None))
        with TestClient(app) as sender:
            sender.headers['Authorization'] = 'Bearer audio-test'
            yield sender, recipient, manager, remote.state.store, project, audio


def send_payload(project, **changes):
    return {'project_id': project['id'], 'title': 'MV 剧本', 'transfer_id': str(uuid.uuid4()), **changes}


def add_karaoke(manager):
    data = timeline([{'words': [{'word': 'Hello', 'start': .5, 'end': 1}, {'word': ' World', 'start': 1.2, 'end': 2}]}], 'en', 3, False)
    output = Path(manager.db_path).parent / 'alignment'
    output.mkdir()
    files = exports(data, output)
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)', ('alignment', 'lyrics', 'succeeded', 2, 2,
                   json.dumps({'source_job_id': 'music-song', 'source_audio_index': 0}), json.dumps({'karaoke': data, 'files': files}), None))
    return data


ROUTE = '/v1/music/jobs/music-song/songs/0/story'


def test_missing_karaoke_requires_explicit_bypass_and_transfers_real_audio(handoff):
    sender, recipient, manager, store, project, audio = handoff
    prepared = sender.get(ROUTE)
    assert prepared.status_code == 200
    assert not prepared.json()['karaoke_ready'] and prepared.json()['plans'] == []
    payload = send_payload(project)
    blocked = sender.post(ROUTE, json=payload)
    assert blocked.status_code == 409 and blocked.json()['detail']['code'] == 'karaoke_missing'
    assert recipient.get('/v1/mv/plans').json()['plans'] == []
    payload['allow_without_karaoke'] = True
    result = sender.post(ROUTE, json=payload)
    assert result.status_code == 200, result.text
    assert result.json()['created']
    saved = store.load(project['id'])
    episode = saved.chapters[-1].episodes[0]
    assert episode.mv.source == 'audio' and episode.mv.song_key == 'music-song:0'
    assert store.media(project['id'], episode.mv.audio).read_bytes() == audio.read_bytes()
    assert episode.mv.karaoke is None and 'Hello\nWorld' in episode.script
    assert sender.get(ROUTE).json()['plans'][0]['has_audio']
    assert sender.get(ROUTE, headers={'Authorization': ''}).status_code == 401
    assert sender.get('/v1/music/jobs/music-song/songs/9/story').status_code == 404


def test_karaoke_duplicate_confirmation_new_version_history_and_retry(handoff):
    sender, recipient, manager, store, project, audio = handoff
    karaoke = add_karaoke(manager)
    edits = json.loads(json.dumps(karaoke))
    edits['lines'][0].update(vocal_parts=['male', 'chorus'], vocal_delivery='sung', vocal_note='男声合唱')
    update = sender.put('/v1/lyrics/jobs/alignment/timing', json={'lines': edits['lines']})
    assert update.status_code == 200, update.text
    karaoke = update.json()['result']['karaoke']
    assert sender.get(ROUTE).json()['karaoke_ready']
    first_payload = send_payload(project)
    first = sender.post(ROUTE, json=first_payload).json()
    assert first['plan']['import_version'] == 1
    assert sender.post(ROUTE, json=first_payload).json()['replayed']
    saved = store.load(project['id'])
    episode = saved.chapters[-1].episodes[0]
    old_audio = episode.mv.audio
    assert episode.mv.karaoke == karaoke
    assert '男声＋合唱｜唱' in episode.script and '演绎说明：男声合唱' in episode.script
    assert episode.mv.steps['lyrics'].status == 'needs_review'
    episode.script = '人工修改的剧本'
    from domain import Shot
    episode.shots.append(Shot(title='现有镜头', description='保持人物动作'))
    saved = store.save(project['id'], saved)
    payload = send_payload(project)
    duplicate = sender.post(ROUTE, json=payload)
    assert duplicate.status_code == 409 and duplicate.json()['detail']['code'] == 'already_sent'
    payload.update(overwrite=True, expected_revision=first['plan']['revision'])
    assert sender.post(ROUTE, json=payload).json()['detail']['code'] == 'revision_conflict'
    payload['expected_revision'] = saved.revision
    second = sender.post(ROUTE, json=payload)
    assert second.status_code == 200, second.text
    assert second.json()['overwritten'] and second.json()['plan']['import_version'] == 2
    assert second.json()['plan']['episode_id'] == first['plan']['episode_id']
    current = store.load(project['id']).chapters[-1].episodes[0]
    assert current.shots[0].title == '现有镜头'
    assert current.script.count('## 歌词对齐与演绎标注') == 1
    assert current.mv.audio != old_audio
    historical = store.history(project['id'], f'{saved.revision:08}')['project']
    old = historical['chapters'][-1]['episodes'][0]
    assert old['script'] == '人工修改的剧本' and old['mv']['import_version'] == 1
    assert store.media(project['id'], old_audio).read_bytes() == audio.read_bytes()
    revision = store.load(project['id']).revision
    assert sender.post(ROUTE, json=payload).json()['replayed']
    assert store.load(project['id']).revision == revision


def test_imported_song_matches_prior_library_handoff(handoff):
    sender, recipient, manager, store, project, audio = handoff
    with connect(manager.db_path) as db:
        request = json.loads(db.execute('SELECT request FROM jobs WHERE id=?', ('music-song',)).fetchone()[0])
        request.update(import_source='archive-library', source_key='workspace::track-id', source_duration=3)
        db.execute('UPDATE jobs SET request=? WHERE id=?', (json.dumps(request), 'music-song'))
    original = recipient.post(f'/v1/projects/{project["id"]}/mv/plans', json={'song_key': 'workspace::track-id', 'song_title': 'Song', 'title': '旧计划'}).json()
    plans = sender.get(ROUTE).json()['plans']
    assert plans[0]['episode_id'] == original['plan']['episode_id']
    payload = send_payload(project, allow_without_karaoke=True)
    assert sender.post(ROUTE, json=payload).json()['detail']['code'] == 'already_sent'


def test_receiver_rejects_invalid_karaoke_without_new_media(handoff):
    sender, recipient, manager, store, project, audio = handoff
    payload = {'song_key': 'bad', 'song_title': 'Song', 'title': 'Song', 'source_job_id': 'music-song', 'source_audio_index': 0,
               'transfer_id': str(uuid.uuid4()), 'karaoke': {'duration_ms': 3000, 'lines': [{'text': 'A', 'start_ms': 2000, 'end_ms': 1000, 'words': []}]}}
    response = recipient.post(f'/v1/projects/{project["id"]}/mv/transfers', data={'payload': json.dumps(payload)}, files={'file': ('song.wav', audio.read_bytes())})
    assert response.status_code == 422
    assert list((store.root(project['id']) / 'media').iterdir()) == []
    assert recipient.get('/v1/mv/plans').json()['plans'] == []
