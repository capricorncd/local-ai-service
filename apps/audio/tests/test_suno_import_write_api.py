import json
from fastapi.testclient import TestClient
from server.app import create_app
from test_suno_import import source


def test_authenticated_import_is_idempotent_and_preserves_metadata(tmp_path):
    manifest, downloads, audio = source(tmp_path, count=1, audio_count=1)
    payload = json.loads(manifest.read_text('utf-8'))
    payload['downloads'] = str(downloads)
    with TestClient(create_app(tmp_path / 'home', token='secret')) as client:
        assert client.post('/v1/music/imports', json=payload).status_code == 401
        client.headers['Authorization'] = 'Bearer secret'
        response = client.post('/v1/music/imports', json=payload)
        assert response.status_code == 200, response.text
        assert response.json()['verified_songs'] == 1
        assert client.post('/v1/music/imports', json=payload).json()['added'] == 0
        item = client.get('/v1/music/imports').json()[0]
        assert item['request']['lyrics'] == payload['songs'][0]['lyrics']
        assert item['song_metadata']['0']['group'] == 'Original workspace'
        assert item['result']['files'][0]['path'] == str(audio.resolve())
        assert client.post('/v1/music/imports', json={'downloads': str(downloads), 'songs': []}).status_code == 422


def test_import_rejects_path_escape_without_writes(tmp_path):
    manifest, downloads, audio = source(tmp_path, count=1, audio_count=1)
    outside = tmp_path / 'outside.mp3'
    outside.write_bytes(b'audio')
    payload = json.loads(manifest.read_text('utf-8'))
    payload['downloads'] = str(downloads)
    payload['songs'][0]['files'][0]['path'] = '../outside.mp3'
    with TestClient(create_app(tmp_path / 'home', token='secret')) as client:
        client.headers['Authorization'] = 'Bearer secret'
        assert client.post('/v1/music/imports', json=payload).status_code == 422
        assert client.get('/v1/music/imports').json() == []
