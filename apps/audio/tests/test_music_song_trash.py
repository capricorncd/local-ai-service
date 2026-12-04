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


def imported_song(manager, root, job_id, audio=None, attachments=()):
    request = {'import_source':'archive-library','source_key':job_id,'source_root':str(root),
               'source_duration':3,'source_files':[{'path':p} for p in attachments]}
    files = [] if not audio else [{'path':str(root/audio),'duration':3,'url':f'/v1/jobs/{job_id}/files/0'}]
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)', (job_id,'music','succeeded',0,0,
                   json.dumps(request),json.dumps({'files':files})))


@pytest.mark.parametrize('with_audio', [True, False])
@pytest.mark.parametrize('mode', ['record','directory'])
def test_imported_song_removal_modes(tmp_path, monkeypatch, with_audio, mode):
    manager = Manager(tmp_path/'app')
    root = tmp_path/'album'
    folder = root/'one'
    folder.mkdir(parents=True)
    (root/'neighbor.txt').write_text('keep')
    for name in ['info.json','cover.png','notes.txt']:
        (folder/name).touch()
    if with_audio:
        (folder/'audio.wav').touch()
    imported_song(manager, root, 'selected', 'one/audio.wav' if with_audio else None, ['one/info.json'])
    recycled = tmp_path/'recycled'
    def move(directory):
        assert directory == folder
        directory.rename(recycled)
    operation = Mock(side_effect=move)
    monkeypatch.setattr(recycle,'recycle_directory',operation)
    assert asyncio.run(manager.trash_music_song('selected',0,mode))['deleted_indices'] == [0]
    assert manager.imported_music() == []
    assert (root/'neighbor.txt').is_file()
    assert operation.call_count == int(mode=='directory')
    location = recycled if mode=='directory' else folder
    assert (location/'cover.png').exists() and (location/'notes.txt').exists()
    assert folder.exists() == (mode=='record')


def test_generated_directory_and_record_modes(tmp_path,monkeypatch):
    manager = Manager(tmp_path/'app')
    job_id, folder = batch(manager)
    operation = Mock(side_effect=lambda d: d.rename(tmp_path/'recycled'))
    monkeypatch.setattr(recycle,'recycle_directory',operation)
    with pytest.raises(HTTPException,match='共用'):
        asyncio.run(manager.trash_music_song(job_id,0,'directory'))
    assert asyncio.run(manager.trash_music_song(job_id,1,'record'))['deleted_indices'] == [1]
    assert (folder/'song-1.wav').exists()
    with pytest.raises(HTTPException,match='共用'):
        asyncio.run(manager.trash_music_song(job_id,0,'directory'))
    operation.assert_not_called()
    single_id = uuid.uuid4().hex
    single = folder.parent/single_id
    single.mkdir()
    (single/'audio.wav').touch()
    (single/'extra').mkdir()
    (single/'extra'/'cover.jpg').touch()
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)', (single_id,'music','succeeded',0,0,'{}',
                   json.dumps({'files':[{'path':str(single/'audio.wav')}]})))
    assert asyncio.run(manager.trash_music_song(single_id,0,'directory'))['deleted_indices'] == [0]
    assert (tmp_path/'recycled'/'extra'/'cover.jpg').is_file()


@pytest.mark.parametrize('scenario', ['root','outside','shared','busy','failed'])
def test_directory_refusal_keeps_record_and_files(tmp_path,monkeypatch,scenario):
    manager = Manager(tmp_path/'app')
    root = tmp_path/'source'
    folder = root if scenario=='root' else tmp_path/'outside' if scenario=='outside' else root/'song'
    root.mkdir()
    folder.mkdir(exist_ok=True)
    audio = folder/'track.wav'
    audio.touch()
    imported_song(manager,root,'selected',str(audio))
    if scenario=='shared':
        imported_song(manager,root,'neighbor',attachments=['song/cover.jpg'])
    if scenario=='busy':
        with connect(manager.db_path) as db:
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,NULL,NULL)', ('pending','lyrics','running',0,0,json.dumps({'input_path':str(audio)})))
    operation=Mock(side_effect=OSError('Recycle Bin unavailable'))
    monkeypatch.setattr(recycle,'recycle_directory',operation)
    with pytest.raises(HTTPException) as exc:
        asyncio.run(manager.trash_music_song('selected',0,'directory'))
    assert exc.value.status_code==409
    assert operation.call_count==int(scenario=='failed')
    assert manager.job('selected')['deleted_indices']==[]
    assert audio.is_file()


def test_desktop_delete_choices_after_import_root_move(tmp_path,monkeypatch):
    monkeypatch.setenv('LOCAL_AI_DESKTOP','1')
    app=create_app(tmp_path/'app',token='secret')
    manager=app.state.manager
    old, relocated=tmp_path/'old',tmp_path/'relocated'
    manager.import_root_overrides={old:relocated}
    for name in ('first','second'):
        folder=relocated/name
        folder.mkdir(parents=True)
        (folder/'track.wav').touch()
        imported_song(manager,old,name,name+'/track.wav')
    monkeypatch.setattr(recycle,'recycle_directory',lambda d:d.rename(tmp_path/'recycled'))
    with TestClient(app) as client:
        endpoint='/internal/music/jobs/first/songs/0'
        assert client.delete(endpoint+'/directory').status_code==403
        client.headers['X-Desktop-Key']=(manager.home/'desktop-token').read_text()
        assert client.delete(endpoint+'/unknown').status_code==422
        assert client.delete(endpoint+'/record').json()['deleted_indices']==[0]
        assert (relocated/'first'/'track.wav').is_file()
        assert client.delete('/internal/music/jobs/second/songs/0/directory').json()['deleted_indices']==[0]
        assert (tmp_path/'recycled'/'track.wav').is_file() and not (relocated/'second').exists()
