import asyncio
from copy import deepcopy
from datetime import datetime
import json
import wave

from fastapi.testclient import TestClient
import pytest

from server import core
from server.app import create_app


def source(tmp_path):
    root = tmp_path / 'media'
    root.mkdir()
    audio = root / 'test.wav'
    with wave.open(str(audio), 'wb') as wav:
        wav.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
        wav.writeframes(b'\0\0' * 10000)
    (root / 'lyrics.txt').write_text('Original lyrics', 'utf-8')
    return dict(root_directory=str(root), songs=[dict(
        source_key='collection:track-1', title='Test song', workspace='Album',
        audio_path='test.wav', attachments=['lyrics.txt'],
        style='Acoustic', lyrics='啊，喔，鹅', description='Original generation notes',
        created_at='2026-10-26T22:43:00+09:00', model='External model',
    )])


def client_for(tmp_path):
    app = create_app(tmp_path / 'app', token='secret')
    return app, TestClient(app, headers={'Authorization': 'Bearer secret'})


def test_import_api_preserves_metadata_audio_translation_and_skips_existing(tmp_path):
    data = source(tmp_path)
    app, client = client_for(tmp_path)
    assert client.post('/v1/music/imports', json=data, headers={'Authorization': ''}).status_code == 401
    response = client.post('/v1/music/imports', json=data)
    assert response.status_code == 200, response.text
    report = response.json()
    assert report['added'] == 1
    song = client.get('/v1/music/imports').json()[0]
    assert song['song_metadata']['0'] == {'title': 'Test song', 'group': 'Album', 'notes': '', 'track_number': 0, 'song_type': 'original'}
    assert song['request']['lyrics'] == '啊，喔，鹅'
    assert song['request']['style'] == 'Acoustic'
    assert song['created'] == datetime.fromisoformat(data['songs'][0]['created_at']).timestamp()
    assert song['result']['files'][0]['duration'] == 1.25
    assert client.get('/v1/jobs').json() == []
    assert client.get('/v1/music/workspaces').json() == ['Album']
    audio = client.get(song['result']['files'][0]['url'], headers={'Range': 'bytes=0-3'})
    assert audio.status_code == 206 and audio.content == b'RIFF'
    route = f'/v1/music/jobs/{song["id"]}/songs/0/lyric-translations'
    assert client.post(route, json={'language': 'zh-Latn-pinyin', 'lyrics': 'a，o，e'}).status_code == 201
    assert client.get(route).json()['translations'][0]['lyrics'] == 'a，o，e'
    edited = deepcopy(data)
    edited['songs'][0]['lyrics'] = 'Should not overwrite'
    retry = client.post('/v1/music/imports', json=edited).json()
    assert retry['added'] == 0 and retry['skipped'] == 1
    assert client.get('/v1/music/imports').json()[0]['request']['lyrics'] == '啊，喔，鹅'
    assert len(list((tmp_path / 'app' / 'import-backups').glob('*.sqlite3'))) == 1
    # Removing an imported record never moves/deletes externally owned media.
    asyncio.run(app.state.manager.trash_music_song(song['id'], 0))
    assert (tmp_path / 'media' / 'test.wav').is_file()
    assert client.get('/v1/music/imports').json() == []
    retry = client.post('/v1/music/imports', json=data).json()
    assert retry['songs'][0]['status'] == 'deleted' and retry['added'] == 0
    assert client.get('/v1/music/imports').json() == []


def test_imported_audio_uses_relocated_directory_for_playback(tmp_path, monkeypatch):
    monkeypatch.setattr(core, 'ROOT', tmp_path)
    payload = source(tmp_path)
    _, client = client_for(tmp_path)
    response = client.post('/v1/music/imports', json=payload)
    assert response.status_code == 200, response.text
    song_id = response.json()['songs'][0]['id']
    old = tmp_path / 'media'
    new = old.rename(tmp_path / '移动后')
    settings = tmp_path / 'data'
    settings.mkdir()
    (settings / 'audio-import-roots.json').write_text(json.dumps({str(old): str(new)}), 'utf-8')

    _, client = client_for(tmp_path)
    imported = client.get('/v1/music/imports').json()[0]
    assert imported['id'] == song_id
    assert imported['request']['source_root'] == str(new)
    assert [item['path'] for item in imported['request']['source_files']] == ['test.wav', 'lyrics.txt']
    assert imported['result']['files'][0]['path'] == str(new / 'test.wav')

    playback = client.post('/v1/playback', json={'source': imported['result']['files'][0]['url']})
    assert playback.status_code == 200, playback.text
    audio = client.get(playback.json()['url'], headers={'Range': 'bytes=0-3'})
    assert audio.status_code == 206 and audio.content == b'RIFF'


@pytest.mark.parametrize('fault', ['escape', 'absolute', 'missing', 'not_audio', 'attachment', 'duplicate', 'naive_time'])
def test_invalid_batch_is_rejected_before_writes(tmp_path, fault):
    data = source(tmp_path)
    original = deepcopy(data['songs'][0])
    invalid = deepcopy(original)
    invalid['source_key'] = 'collection:bad'
    if fault == 'escape': invalid['audio_path'] = '../outside.wav'
    elif fault == 'absolute': invalid['audio_path'] = str(tmp_path / 'media' / 'test.wav')
    elif fault == 'missing': invalid['audio_path'] = 'missing.wav'
    elif fault == 'not_audio': invalid['audio_path'] = 'lyrics.txt'
    elif fault == 'attachment': invalid['attachments'] = ['../outside.txt']
    elif fault == 'duplicate': invalid['source_key'] = original['source_key']
    elif fault == 'naive_time': invalid['created_at'] = '2026-10-26T22:43:00'
    data['songs'].append(invalid)
    _, client = client_for(tmp_path)
    response = client.post('/v1/music/imports', json=data)
    assert response.status_code == 422, response.text
    assert client.get('/v1/music/imports').json() == []
    assert not (tmp_path / 'app' / 'import-backups').exists()


def test_symlink_escape_is_rejected(tmp_path):
    data = source(tmp_path)
    outside = tmp_path / 'outside.wav'
    outside.write_bytes((tmp_path / 'media' / 'test.wav').read_bytes())
    link = tmp_path / 'media' / 'link.wav'
    try:
        link.symlink_to(outside)
    except OSError:
        pytest.skip('Creating symlinks unavailable')
    data['songs'][0]['audio_path'] = 'link.wav'
    _, client = client_for(tmp_path)
    assert client.post('/v1/music/imports', json=data).status_code == 422
    assert client.get('/v1/music/imports').json() == []
