import json

from fastapi.testclient import TestClient
from server.app import create_app
from server.core import connect


def test_global_and_track_model_persistence(tmp_path):
    home = tmp_path / 'models'
    app = create_app(home, token='test')
    client = TestClient(app, headers={'Authorization': 'Bearer test'})
    catalog = '/v1/music/generation-models'
    batch = '/v1/music/jobs/batch/songs/'
    track = batch+'0/generation-model'
    sibling = batch+'1/generation-model'
    missing = '/v1/music/jobs/import/songs/0/generation-model'
    stem = '/v1/music/jobs/stem/songs/0/generation-model'
    fixtures = [
        ('batch', {}, 'SUNO V6', [{'path': 'track.wav'}, {'path': 'other.wav'}]),
        ('import', {'import_source': 'external'}, 'Imported audio', []),
        ('legacy', {'import_source': 'archive-library'}, 'Vocal V4.5+', []),
        ('placeholder', {'import_source': 'archive-library'}, 'Archive Library', []),
        ('stem', {'operation': 'separate', 'source_job_id': 'batch', 'source_audio_index': 0}, 'separator', [{'path': 'vocals.wav'}]),
        ('cover', {'source_job_id': 'batch', 'source_audio_index': 0}, 'YuE2', [{'path': 'cover.wav'}]),
    ]
    with connect(app.state.manager.db_path) as db:
        db.execute("INSERT INTO music_generation_models(source_name,name) VALUES ('Older V3','Older V3')")
        for job_id, request, model, files in fixtures:
            db.execute('INSERT INTO jobs VALUES (?, ?, ?, 1, 1, ?, ?, NULL)',
                       (job_id, 'music', 'succeeded', json.dumps(request), json.dumps({'model': model, 'files': files})))
    names = {model['name']: model['id'] for model in client.get(catalog).json()}
    assert 'Vocal v4.5+' in names and 'Older v3' in names
    assert 'separator' not in names and 'Imported audio' not in names
    assert 'Archive Library' not in names
    assert client.get(missing).json()['model_id'] is None
    assert client.get(track).json()['model_id'] == names['SUNO v6']
    added = client.post(catalog, json={'name': '  New preset V2  '})
    assert added.status_code == 201
    model_id = added.json()['id']
    assert added.json()['name'] == 'New preset v2'
    assert client.post(catalog, json={'name': 'new preset v2'}).status_code == 409
    assert client.patch(f'{catalog}/{model_id}', json={'name': '   '}).status_code == 422
    for route in (track, missing):
        assert client.put(route, json={'model_id': model_id}).json()['model_id'] == model_id
    assert client.put(track, json={'model_id': 99999}).status_code == 404
    assert client.put(batch+'2/generation-model', json={'model_id': model_id}).status_code == 404
    assert client.get(sibling).json()['model_id'] == names['SUNO v6']
    assert client.get(stem).json()['model_id'] == model_id
    assert client.patch(f'{catalog}/{model_id}', json={'name': 'Studio V7'}).json()['name'] == 'Studio v7'
    assert client.get('/v1/music/jobs/cover/source').json()['model'] == 'Studio v7'
    assert client.patch(f"{catalog}/{names['SUNO v6']}", json={'name': 'Suno 6'}).status_code == 200
    reopened = TestClient(create_app(home, token='test'), headers=client.headers)
    selected = reopened.get(missing).json()
    assert selected['model_id'] == model_id
    assert {m['id']: m['name'] for m in selected['models']}[model_id] == 'Studio v7'
    assert reopened.get(sibling).json()['model_id'] == names['SUNO v6']
    assert 'SUNO v6' not in [m['name'] for m in reopened.get(catalog).json()]
    assert reopened.put(track, json={'model_id': None}).json()['model_id'] == names['SUNO v6']
    assert reopened.put(missing, json={'model_id': None}).json()['model_id'] is None
