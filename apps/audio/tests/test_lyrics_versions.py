from copy import deepcopy
import json
import re

import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.core import Manager, connect
from server.lyrics_versions import sync_existing_versions
from server.lyrics_worker import exports, timeline
from server.music_playback_versions import file_key


SONG = '/v1/music/jobs/song/songs/0'
VERSIONS = SONG + '/lyrics-versions'


@pytest.fixture
def library(tmp_path, monkeypatch):
    async def start(self, *, background=False):
        pass
    monkeypatch.setattr(Manager, 'start', start)
    app = create_app(tmp_path / 'app', token='test')
    manager = app.state.manager
    audio = tmp_path / '晚风.01.wav'
    audio.write_bytes(b'audio')
    with connect(manager.db_path) as db:
        db.execute("INSERT INTO jobs VALUES ('song','music','succeeded',1,1,'{}',?,NULL)",
                   (json.dumps({'files': [{'path': str(audio), 'title': '晚风'}]}),))
    with TestClient(app) as client:
        client.headers['Authorization'] = 'Bearer test'
        yield client, manager, audio


def align(manager, audio, number, *, legacy=False, word='晚风'):
    task = f'lyrics-{number}'
    data = timeline([{'words': [{'word': word, 'start': number / 10, 'end': 1}]}], 'zh', 3, True)
    data['lines'][0].update(vocal_parts=['male', 'chorus'], vocal_note='男声合唱')
    output = manager.home / task
    output.mkdir()
    result = {'files': exports(data, output), 'karaoke': data}
    origin = {'source_job_id': 'song', 'source_audio_index': 0, 'input_path': str(audio),
              'source_audio_file_id': file_key(audio)}
    with connect(manager.db_path) as db:
        db.execute("INSERT INTO jobs VALUES (?,'lyrics',?,?,?,?,?,NULL)",
                   (task, 'succeeded' if legacy else 'running', number, number, json.dumps(origin),
                    json.dumps(result) if legacy else None))
    if not legacy:
        manager.update(task, 'succeeded', result)
    return data


def test_refresh_restore_and_duplicate_timestamp(library, monkeypatch):
    from datetime import datetime
    class Clock(datetime):
        @classmethod
        def now(cls):
            return cls(2026, 12, 16, 17, 20, 10)
    monkeypatch.setattr('server.lyrics_versions.datetime', Clock)
    c, manager, audio = library
    assert c.get(VERSIONS).json() == {'versions': [], 'default': None}
    first = align(manager, audio, 1)
    align(manager, audio, 2)
    third = align(manager, audio, 3)
    current = audio.with_suffix('.karaoke.json')
    listing = c.get(VERSIONS).json()
    assert listing['versions'][0]['id'] == listing['default']
    assert [v['name'] for v in listing['versions']] == [
        current.name, '晚风.01.karaoke_20261216_172011.json', '晚风.01.karaoke_20261216_172010.json']
    manager.edit_song('song', 0, title='新标题')
    assert c.post(VERSIONS + '/refresh').json() == listing
    assert c.put(VERSIONS + '/default', json={'version': '../other.json'}).status_code == 404
    response = c.put(VERSIONS + '/default', json={'version': listing['versions'][-1]['id']})
    assert response.status_code == 200, response.text
    assert len(response.json()['versions']) == 4
    assert c.get(SONG+'/lyrics').json()['job']['result']['karaoke'] == first
    assert json.loads((manager.home/'lyrics-3'/'karaoke.json').read_text('utf-8')) == first
    latest = json.loads(current.read_text('utf-8'))
    assert latest['title'] == '新标题' and latest['lines'] == first['lines']
    assert json.loads((audio.parent / response.json()['versions'][1]['name']).read_text('utf-8'))['lines'] == third['lines']
    assert '00:00:00,100' in (manager.home/'lyrics-3'/'karaoke.srt').read_text('utf-8')
    assert '男声合唱' in current.read_text('utf-8') and str(manager.home) not in current.read_text('utf-8')


def test_failed_restore_preserves_current(library, monkeypatch):
    c, manager, audio = library
    align(manager, audio, 1)
    latest = align(manager, audio, 2)
    choice = c.get(VERSIONS).json()['versions'][1]
    before = {p.name: p.read_bytes() for p in audio.parent.glob('*.json')}

    def fail(*args):
        raise OSError('commit failed')

    monkeypatch.setattr('server.lyrics_versions.commit_alignment', fail)
    assert c.put(VERSIONS+'/default', json={'version': choice['id']}).status_code == 409
    assert before == {p.name: p.read_bytes() for p in audio.parent.glob('*.json')}
    assert c.get(SONG+'/lyrics').json()['job']['result']['karaoke'] == latest


def test_manual_edit_before_backfill_preserves_previous(library):
    c, manager, audio = library
    original = align(manager, audio, 1, legacy=True)
    edit = deepcopy(original)
    edit['lines'][0]['vocal_note'] = '男声独唱'
    c.put('/v1/lyrics/jobs/lyrics-1/timing', json=edit).raise_for_status()
    current, previous = c.get(VERSIONS).json()['versions']
    assert json.loads((audio.parent/current['name']).read_bytes())['lines'][0]['vocal_note'] == '男声独唱'
    assert json.loads((audio.parent/previous['name']).read_bytes())['lines'] == original['lines']


def test_first_sync_legacy_jobs_and_refresh_directory(library):
    c, manager, audio = library
    align(manager, audio, 1, legacy=True)
    current = align(manager, audio, 2, legacy=True)
    sync_existing_versions(manager)
    sync_existing_versions(manager)
    versions = c.get(VERSIONS).json()['versions']
    assert len(versions) == 2 and re.fullmatch(r'晚风\.01\.karaoke_\d{8}_\d{6}\.json', versions[1]['name'])
    assert json.loads(audio.with_suffix('.karaoke.json').read_text('utf-8'))['lines'] == current['lines']
    (audio.parent/versions[1]['name']).unlink()
    invalid = audio.with_suffix('.karaoke_20261216_164255.json')
    invalid.write_text(json.dumps({**current, 'duration_ms': 1000}), encoding='utf-8')
    (audio.parent/'other.karaoke_20261216_164255.json').write_text(json.dumps(current), encoding='utf-8')
    items = c.post(VERSIONS+'/refresh').json()['versions']
    assert len(items) == 2 and items[1]['name'] == invalid.name and not items[1]['can_restore']
    assert c.put(VERSIONS+'/default', json={'version': items[1]['id']}).status_code == 409
    c.headers.pop('Authorization')
    assert c.get(VERSIONS).status_code == 401


def test_respects_custom_files_and_separate_playback_versions(library):
    c, manager, audio = library
    other = audio.with_suffix('.mp3')
    other.write_bytes(b'other')
    user_file = audio.with_suffix('.karaoke.json')
    user_file.write_text('unrelated file', encoding='utf-8')
    a = align(manager, audio, 1)
    c.post(SONG+'/playback-versions/refresh').raise_for_status()
    c.put(SONG+'/playback-versions/default', json={'version': file_key(other)}).raise_for_status()
    b = align(manager, other, 2)
    assert user_file.read_text('utf-8') == 'unrelated file'
    for path, data in [(audio, a), (other, b)]:
        doc = json.loads(path.with_name(path.name + '.karaoke.json').read_text('utf-8'))
        assert doc['audio_file'] == path.name and doc['lines'] == data['lines']
    assert c.get(VERSIONS).json()['versions'][0]['name'] == other.name + '.karaoke.json'


def test_generation_and_lyrics_text_updates_without_alignment(library):
    c, manager, audio = library
    lyrics = '[Verse]\r\n晚风\r\n\r\n[Chorus]\r\n又见晚风'
    with connect(manager.db_path) as db:
        db.execute("UPDATE jobs SET request=? WHERE id='song'", (json.dumps({'lyrics': lyrics}),))
    manager.update('song', 'succeeded', manager.job('song')['result'])
    text = audio.with_suffix('.lyrics.txt')
    assert text.read_bytes() == lyrics.encode('utf-8')
    assert not audio.with_suffix('.karaoke.json').exists()
    before = c.get(SONG+'/lyrics/text').json()
    edited = lyrics.replace('晚风', '星光')
    c.put(SONG+'/lyrics/text', json={'expected_lyrics_sha256': before['sha256'], 'lyrics': edited}).raise_for_status()
    assert text.read_bytes() == edited.encode('utf-8')
    data = align(manager, audio, 1, word='星光')
    draft = deepcopy(data)
    row = draft['lines'][0]
    row.update(text='明月', edit_from_text='星光')
    row['words'][0]['text'] = '明月'
    c.put('/v1/lyrics/jobs/lyrics-1/timing', json=draft).raise_for_status()
    assert text.read_bytes() == c.get(SONG+'/lyrics/text').json()['lyrics'].encode('utf-8')
    assert '明月' in text.read_text('utf-8')
