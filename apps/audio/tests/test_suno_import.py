import asyncio
from datetime import datetime
import importlib.util
import json
from pathlib import Path

from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager, connect

spec = importlib.util.spec_from_file_location('suno_import', Path(__file__).resolve().parents[1] / 'scripts/import-suno-library.py')
importer = importlib.util.module_from_spec(spec)
spec.loader.exec_module(importer)


def source(tmp_path, count=203, audio_count=202):
    downloads = tmp_path / 'downloads'
    downloads.mkdir()
    audio = downloads / 'original.mp3'
    audio.write_bytes(b'original audio must stay here')
    songs = [dict(key=f'workspace::{index}', title=f'Song {index}', workspace='Original workspace',
                  prompt='Style\n音乐', lyrics='[Verse]\n歌词', descriptionPrompt='Original description',
                  createdAt='2025-10-14T12:28:18.304Z', duration=189.72, model='v5', instrumental=False,
                  files=[dict(path='original.mp3', format='mp3', size=audio.stat().st_size)] if index < audio_count else [],
                  rating=4, categories=['Category']) for index in range(count)]
    manifest = tmp_path / 'source.json'
    manifest.write_text(json.dumps({'songs': songs, 'warnings': []}), 'utf-8')
    return manifest, downloads, audio


def test_all_imports_preserve_metadata_link_audio_and_do_not_displace_generation_history(tmp_path):
    manager = Manager(tmp_path / 'home')
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)', ('native', 'music', 'succeeded', 1, 1, '{}', '{"files":[]}', None))
    manifest, downloads, audio = source(tmp_path)
    args = (manifest, downloads, manager.db_path, tmp_path / 'backup')
    report = importer.import_library(*args, apply=False)
    assert report['added'] == 202
    assert report['skipped_no_audio'] == 1
    assert manager.imported_music() == []
    report = importer.import_library(*args, apply=True)
    assert report['verified_songs'] == 202
    assert report['audio_references'] == 202
    assert report['metadata_only'] == 0
    assert Path(report['backup']).is_file()
    assert importer.import_library(*args, apply=True)['added'] == 0
    imported = manager.imported_music()
    assert len(imported) == 202
    assert [job['id'] for job in manager.jobs()] == ['native']
    assert manager.existing_music_titles() >= {'Song 0', 'Song 201'}
    assert 'Song 202' not in manager.existing_music_titles()
    song = next(job for job in imported if job['request']['source_key'] == 'workspace::0')
    request = song['request']
    assert request['style'] == 'Style\n音乐' and request['lyrics'] == '[Verse]\n歌词'
    assert request['description_prompt'] == 'Original description'
    assert song['created'] == datetime.fromisoformat('2025-10-14T12:28:18.304+00:00').timestamp()
    assert song['result']['model'] == 'SUNO v5'
    assert song['result']['files'][0]['path'] == str(audio.resolve())
    assert song['song_annotations']['0']['rating'] == 4
    assert song['song_metadata']['0']['group'] == 'Original workspace'
    assert not list(manager.home.rglob('*.mp3'))
    assert audio.read_bytes() == b'original audio must stay here'


def test_import_api_and_removal_preserve_external_audio_and_skip_metadata_only_entries(tmp_path, monkeypatch):
    manifest, downloads, audio = source(tmp_path, count=2, audio_count=1)
    with TestClient(create_app(tmp_path / 'home', token='secret')) as client:
        manager = client.app.state.manager
        importer.import_library(manifest, downloads, manager.db_path, tmp_path / 'backup', apply=True)
        assert client.get('/v1/music/imports').status_code == 401
        client.headers.update({'Authorization': 'Bearer secret'})
        imports = client.get('/v1/music/imports').json()
        assert len(imports) == 1
        linked = next(job for job in imports if job['result']['files'])
        assert client.get(linked['result']['files'][0]['url']).content == audio.read_bytes()
        for job in imports:
            manager.edit_song(job['id'], 0, 'Renamed', 'Moved')
            manager.annotate_music(job['id'], 0, 5, True)
        assert all(job['song_metadata']['0']['title'] == 'Renamed' and job['song_annotations']['0']['favorite'] for job in manager.imported_music())
        for job in imports:
            assert asyncio.run(manager.trash_music_song(job['id'], 0))['trashed']
        assert manager.imported_music() == []
        assert audio.read_bytes() == b'original audio must stay here'
        assert client.get(linked['result']['files'][0]['url']).status_code == 404


def test_new_manual_import_reads_audio_instead_of_saving_zero(tmp_path):
    from test_music_duration import wav
    manager = Manager(tmp_path / 'home')
    manifest, downloads, _ = source(tmp_path, count=1, audio_count=1)
    audio = wav(downloads / '手动歌曲.wav')
    payload = json.loads(manifest.read_text('utf-8'))
    payload['songs'][0].update(duration=0, files=[dict(path=audio.name, format='wav', size=audio.stat().st_size)])
    manifest.write_text(json.dumps(payload), 'utf-8')
    importer.import_library(manifest, downloads, manager.db_path, tmp_path / 'backup', apply=True)
    with connect(manager.db_path) as db:
        row = db.execute('SELECT request,result FROM jobs').fetchone()
        assert json.loads(row['request'])['source_duration'] == 1.25
        assert json.loads(row['result'])['files'][0]['duration'] == 1.25
