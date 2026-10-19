import asyncio
import json
import uuid
from pathlib import Path
from unittest.mock import Mock

import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager, connect
from server import recycle


def batch(manager):
    job_id = uuid.uuid4().hex
    folder = Path(manager.active.music.output_dir) / job_id
    folder.mkdir(parents=True)
    files, scores = [], []
    for index in range(2):
        audio, score = folder / f'song-{index}.wav', folder / f'song-{index}.abc'
        audio.write_bytes(b'audio')
        score.write_text('X:1\nK:C\nC|', 'utf-8')
        files.append({'path': str(audio), 'url': f'/v1/jobs/{job_id}/files/{index}', 'title': f'Song {index}', 'seed': 10+index})
        scores.append({'path': str(score), 'url': f'/v1/jobs/{job_id}/scores/{index}', 'audio_index': index, 'mode': 'full'})
    (folder / 'worker.log').write_text('keep', 'utf-8')
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)', (job_id, 'music', 'succeeded', 0, 0, json.dumps({'seed': 10, 'count': 2}), json.dumps({'files': files, 'scores': scores}), None))
    return job_id, folder


@pytest.mark.parametrize('index', [0, 1])
def test_delete_only_selected_song_and_keep_sibling_urls(tmp_path, monkeypatch, index):
    monkeypatch.setenv('LOCAL_AI_DESKTOP', '1')
    with TestClient(create_app(tmp_path / 'app', token='secret')) as client:
        manager = client.app.state.manager
        job_id, folder = batch(manager)
        sibling = 1-index
        manager.annotate_music(job_id, sibling, 5, True)
        original = manager.job(job_id)['result']
        recycled = tmp_path / 'recycled'
        monkeypatch.setattr(recycle, 'recycle_directory', lambda directory: directory.rename(recycled))
        endpoint = f'/internal/music/jobs/{job_id}/songs/{index}'
        assert client.delete(endpoint).status_code == 403
        client.headers.update({'Authorization': 'Bearer secret', 'X-Desktop-Key': (tmp_path / 'app/desktop-token').read_text()})
        response = client.delete(endpoint)
        assert response.status_code == 200
        assert response.json()['deleted_indices'] == [index]
        assert sorted(path.name for path in recycled.iterdir()) == [f'song-{index}.abc', f'song-{index}.wav']
        assert sorted(path.name for path in folder.iterdir()) == [f'song-{sibling}.abc', f'song-{sibling}.wav', 'worker.log']
        job = client.get(f'/v1/jobs/{job_id}').json()
        assert job['result'] == original
        assert job['song_annotations'][str(sibling)] == {'rating': 5, 'favorite': True}
        for kind in ['files', 'scores']:
            assert client.get(f'/v1/jobs/{job_id}/{kind}/{index}').status_code == 404
            assert client.get(f'/v1/jobs/{job_id}/{kind}/{sibling}').status_code == 200
        assert client.delete(endpoint).status_code == 404
        assert client.post(f'/v1/music/jobs/{job_id}/songs/{index}/played').status_code == 404
        assert client.get(f'/v1/music/jobs/{job_id}/songs/{index}/lyrics').status_code == 404
    assert Manager(tmp_path / 'app').job(job_id)['deleted_indices'] == [index]


@pytest.mark.parametrize('scenario', ['failure', 'outside', 'shared', 'dependency', 'running'])
def test_single_delete_refuses_unsafe_paths_and_rolls_back_failure(tmp_path, monkeypatch, scenario):
    manager = Manager(tmp_path / 'app')
    job_id, folder = batch(manager)
    job = manager.job(job_id)
    if scenario == 'outside':
        job['result']['files'][0]['path'] = str(tmp_path / 'outside.wav')
    if scenario == 'shared':
        job['result']['files'][1]['path'] = job['result']['files'][0]['path']
    manager.update(job_id, 'running' if scenario == 'running' else 'succeeded', job['result'])
    if scenario == 'dependency':
        with connect(manager.db_path) as db:
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,NULL,NULL)', ('dependent', 'music', 'queued', 0, 0, json.dumps({'source_job_id': job_id, 'source_audio_index': 0})))
    operation = Mock(side_effect=OSError('Recycle Bin unavailable'))
    monkeypatch.setattr(recycle, 'recycle_directory', operation)
    with pytest.raises(HTTPException) as error:
        asyncio.run(manager.trash_music_song(job_id, 0))
    assert error.value.status_code == 409
    assert operation.call_count == (1 if scenario == 'failure' else 0)
    assert sorted(path.name for path in folder.iterdir()) == ['song-0.abc', 'song-0.wav', 'song-1.abc', 'song-1.wav', 'worker.log']
    assert manager.job(job_id)['deleted_indices'] == []


def test_active_sibling_does_not_block_selected_song_deletion(tmp_path, monkeypatch):
    manager = Manager(tmp_path / 'app')
    job_id, folder = batch(manager)
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,NULL,NULL)', ('dependent', 'music', 'queued', 0, 0, json.dumps({'source_job_id': job_id, 'source_audio_index': 1, 'input_path': str(folder / 'song-1.wav')})))
    monkeypatch.setattr(recycle, 'recycle_directory', lambda directory: directory.rename(tmp_path / 'recycled'))
    assert asyncio.run(manager.trash_music_song(job_id, 0))['trashed']
    assert (folder / 'song-1.wav').is_file()
