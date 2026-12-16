import json
import math
import struct
import subprocess
import wave
from array import array
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager, connect
from server.audio_editor import probe
from server.audio_edit_lyrics import recover_backed_up_edits
from server.lyrics_worker import timeline, exports
from server.music_playback_versions import file_key

@pytest.fixture
def editor(tmp_path,monkeypatch):
    async def start(self, *, background=False):pass
    monkeypatch.setattr(Manager,'start',start)
    app=create_app(tmp_path/'app',token='edit-test');manager=app.state.manager
    path=tmp_path/'song.wav'
    with wave.open(str(path),'wb') as f:
        f.setparams((1,2,8000,0,'NONE','not compressed'))
        f.writeframes(b''.join(struct.pack('<h',int(.2*32767*math.sin(2*math.pi*440*i/8000))) for i in range(16000)))
    original=path.read_bytes()
    result={'files':[{'path':str(path),'duration':2,'sample_rate':8000}]}
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)',('song','music','succeeded',1,1,'{}',json.dumps(result),None))
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)',('lyrics','lyrics','succeeded',1,1,json.dumps({'source_job_id':'song','source_audio_index':0}),json.dumps({'files':[]}),None))
    with TestClient(app) as client:
        client.headers['Authorization']='Bearer edit-test'
        yield client,path,original,manager

def test_save_backup_default_and_overwrite(editor):
    c,path,original,m=editor;route='/v1/music/jobs/song/songs/0/audio-edit'
    info=c.get(route);assert info.status_code==200,info.text
    r=c.post(route,json={'revision':info.json()['revision'],'clips':[{'start':.2,'end':.8},{'start':1.2,'end':1.8}],'fade_in':.1,'fade_out':.1,'gain_db':-6})
    assert r.status_code==200,r.text
    saved=r.json();assert Path(saved['backup']).read_bytes()==original
    assert saved['duration']==pytest.approx(1.2,abs=.002)
    assert saved['job']['result']['files'][0]['path']==str(path)
    assert m.job('lyrics')['request']['source_audio_stale'] == 1
    assert c.post(route,json={'revision':info.json()['revision'],'clips':[{'start':0,'end':.5}]}).status_code==409
    info=c.get(route).json()
    before=set(path.parent.glob('*original*'))
    r=c.post(route,json={'revision':info['revision'],'clips':[{'start':0,'end':.5}],'overwrite':True})
    assert r.status_code==200,r.text
    assert r.json()['backup'] is None and set(path.parent.glob('*original*'))==before
    assert probe(m.active.music.ffmpeg,path)['duration']==pytest.approx(.5,abs=.002)

def test_validation_does_not_change_source(editor):
    c,path,original,_=editor;route='/v1/music/jobs/song/songs/0/audio-edit';rev=c.get(route).json()['revision']
    for body in [{'clips':[]},{'clips':[{'start':1,'end':.5}]},{'clips':[{'start':0,'end':3}]},{'clips':[{'start':0,'end':1},{'start':.5,'end':1.5}]},{'clips':[{'start':0,'end':1}],'fade_in':2},{'clips':[{'start':0,'end':1}],'gain_db':25}]:
        assert c.post(route,json={'revision':rev,**body}).status_code==422
        assert path.read_bytes()==original
    assert c.get(route,headers={'Authorization':''}).status_code==401
    assert c.get('/v1/music/jobs/song/songs/-1/audio-edit').status_code==404

def test_rejects_invalid_clip_controls(editor):
    client, path, original, _ = editor
    route = '/v1/music/jobs/song/songs/0/audio-edit'
    rev = client.get(route).json()['revision']
    for invalid in ({'gain_db': -25}, {'gain_db': 25}, {'muted': 'unknown'}):
        body = {'revision': rev, 'clips': [{'start': 0, 'end': 2, **invalid}]}
        assert client.post(route, json=body).status_code == 422
        assert path.read_bytes() == original

def test_loudness_compares_actual_edits_without_writing(editor):
    client,path,original,_ = editor
    route = '/v1/music/jobs/song/songs/0/audio-edit'
    rev = client.get(route).json()['revision']
    edit = {'revision':rev, 'clips':[{'start':0,'end':2}], 'gain_db':-6}
    response = client.post(route+'/loudness', json=edit)
    assert response.status_code == 200, response.text
    before, after = (response.json()[key] for key in ('original','edited'))
    assert before['true_peak_dbtp'] == pytest.approx(20*math.log10(.2), abs=.1)
    for key in before:
        assert after[key]-before[key] == pytest.approx(-6, abs=.15)
    edit.update(gain_db=0, fade_out=1.5)
    assert client.post(route+'/loudness', json=edit).json()['edited']['integrated_lufs'] < before['integrated_lufs'] - 1
    assert client.post(route+'/loudness', json={**edit,'revision':'stale'}).status_code == 409
    assert path.read_bytes() == original and not list(path.parent.glob('*original*'))

def test_loudness_of_silence_is_nullable(editor):
    client,path,_,_ = editor
    with wave.open(str(path),'wb') as out:
        out.setparams((1,2,48000,0,'NONE','not compressed'))
        out.writeframes(bytes(96000))
    route = '/v1/music/jobs/song/songs/0/audio-edit'
    edit = {'revision':client.get(route).json()['revision'], 'clips':[{'start':0,'end':1}]}
    result = client.post(route+'/loudness', json=edit)
    assert result.status_code == 200, result.text
    assert result.json()['original'] == result.json()['edited'] == {'integrated_lufs':None,'true_peak_dbtp':None}

def test_loudness_applies_clip_controls_even_without_a_cut(editor):
    client, path, original, _ = editor
    route = '/v1/music/jobs/song/songs/0/audio-edit'
    clip = {'start': 0, 'end': 2, 'gain_db': -6}
    body = {'revision': client.get(route).json()['revision'], 'clips': [clip]}
    result = client.post(route+'/loudness', json=body).json()
    for key in result['original']:
        assert result['edited'][key] - result['original'][key] == pytest.approx(-6, abs=.15)
    clip['muted'] = True
    result = client.post(route+'/loudness', json=body).json()
    assert result['edited'] == {'integrated_lufs': None, 'true_peak_dbtp': None}
    assert path.read_bytes() == original

def test_zero_track_volume_preserves_duration(editor):
    client, path, _, manager = editor
    route = '/v1/music/jobs/song/songs/0/audio-edit'
    body = {'revision': client.get(route).json()['revision'], 'clips': [{'start': 0, 'end': 2}], 'muted': True}
    measured = client.post(route+'/loudness', json=body).json()
    assert measured['original']['true_peak_dbtp'] is not None
    assert measured['edited'] == {'integrated_lufs': None, 'true_peak_dbtp': None}
    body['clips'][0]['gain_db'] = 6
    response = client.post(route, json=body)
    assert response.status_code == 200, response.text
    samples = read_samples(manager.active.music.ffmpeg, path)
    assert len(samples) == 16000 and not any(samples)

def test_render_failure_preserves_original(editor,monkeypatch):
    c,path,original,_=editor;route='/v1/music/jobs/song/songs/0/audio-edit';rev=c.get(route).json()['revision']
    def fail(*args):raise OSError('render failed')
    monkeypatch.setattr('server.audio_editor.render',fail)
    assert c.post(route,json={'revision':rev,'clips':[{'start':0,'end':1}]}).status_code==409
    assert path.read_bytes()==original and not list(path.parent.glob('*original*'))

def read_samples(ffmpeg, path):
    raw = subprocess.run([ffmpeg, '-v', 'error', '-i', str(path), '-f', 'f32le', '-'],
                         capture_output=True, check=True).stdout
    return array('f', raw)

def test_gain_fades_are_rendered(editor):
    c,path,_,m=editor;route='/v1/music/jobs/song/songs/0/audio-edit';rev=c.get(route).json()['revision']
    response=c.post(route,json={'revision':rev,'clips':[{'start':0,'end':1}],'fade_in':.1,'fade_out':.1,'gain_db':-6})
    assert response.status_code==200,response.text
    samples = read_samples(m.active.music.ffmpeg, path)
    assert max(abs(x) for x in samples)==pytest.approx(.2*10**(-6/20),abs=.001)
    assert max(abs(x) for x in samples[:80])<.012
    assert max(abs(x) for x in samples[-80:])<.012

def test_clip_gain_and_mute_are_local_and_stack_with_track_edits(editor):
    client, path, _, manager = editor
    route = '/v1/music/jobs/song/songs/0/audio-edit'
    clips = [{'start': 0, 'end': .5},
             {'start': .5, 'end': 1, 'gain_db': 6},
             {'start': 1, 'end': 1.5, 'gain_db': 12, 'muted': True},
             {'start': 1.5, 'end': 2, 'gain_db': -6}]
    body = {'revision': client.get(route).json()['revision'], 'clips': clips,
            'gain_db': -3, 'fade_in': .1, 'fade_out': .1}
    measured = client.post(route+'/loudness', json=body).json()['edited']
    response = client.post(route, json=body)
    assert response.status_code == 200, response.text
    saved = response.json()['job']['result']['files'][0]
    assert saved['audio_edits'][-1]['clips'][2] == clips[2]
    samples = read_samples(manager.active.music.ffmpeg, path)
    assert len(samples) == 16000
    peaks = [max(map(abs, samples[i:i+4000])) for i in range(0, 16000, 4000)]
    assert peaks == pytest.approx([.2*10**(-3/20), .2*10**(3/20), 0, .2*10**(-9/20)], abs=.001)
    assert max(map(abs, samples[:80])) < .015
    assert max(map(abs, samples[-80:])) < .008
    full = {'revision': saved['audio_revision'], 'clips': [{'start': 0, 'end': 2}]}
    rendered = client.post(route+'/loudness', json=full).json()['original']
    assert rendered == pytest.approx(measured, abs=.1)

def test_database_failure_rolls_back_audio(editor,monkeypatch):
    from contextlib import contextmanager
    from server.audio_editor import connect as original_connect
    c,path,original,m=editor;route='/v1/music/jobs/song/songs/0/audio-edit';rev=c.get(route).json()['revision']
    aligned = saved_alignment(m, path)
    sidecar = path.with_suffix('.karaoke.json')
    before = json.dumps({**aligned, 'title': 'Song', 'audio_file': path.name}).encode()
    sidecar.write_bytes(before)
    @contextmanager
    def fail(path):
        with original_connect(path) as db:
            yield db
            raise OSError('database commit failed')
    monkeypatch.setattr('server.audio_editor.connect',fail)
    r=c.post(route,json={'revision':rev,'clips':[{'start':0,'end':1}]})
    assert r.status_code==409
    assert path.read_bytes()==original and not list(path.parent.glob('*original*'))
    assert m.job('song')['result']['files'][0]['duration']==2
    assert m.job('lyrics')['result']['karaoke']==aligned
    assert sidecar.read_bytes() == before
    assert 'source_audio_stale' not in m.job('lyrics')['request']
    assert [d.name for d in Path(m.active.lyrics.output_dir).iterdir()]==['lyrics']


def saved_alignment(manager, path):
    data = timeline([{'words': [{'word': 'Head', 'start': 0, 'end': .1}]},
                     {'words': [{'word': 'One', 'start': .4, 'end': .65},
                                {'word': ' two', 'start': .75, 'end': 1.25}]},
                     {'words': [{'word': 'Tail', 'start': 1.5, 'end': 1.95}]}], 'en', 2, True)
    data['manually_edited'] = True
    data['lines'][1].update(vocal_note='duet', vocal_parts=['male','female'], vocal_delivery='spoken')
    folder = Path(manager.active.lyrics.output_dir) / 'lyrics'
    folder.mkdir(parents=True)
    files = exports(data, folder) + [{'kind': 'audio', 'path': str(path)}]
    with connect(manager.db_path) as db:
        db.execute("UPDATE jobs SET request=json_set(request,'$.input_path',?,'$.source_audio_file_id',?),result=? WHERE id='lyrics'",
                   (str(path), file_key(path), json.dumps({'karaoke': data, 'files': files})))
    return data


def test_full_length_edits_keep_the_same_alignment(editor):
    client, path, _, manager = editor
    data = saved_alignment(manager, path)
    route = '/v1/music/jobs/song/songs/0'
    old_files = manager.job('lyrics')['result']['files']
    response = client.post(route+'/audio-edit', json={'revision':client.get(route+'/audio-edit').json()['revision'],
        'clips':[{'start':0,'end':1,'muted':True},{'start':1,'end':2,'gain_db':3}], 'gain_db':-4, 'fade_out':.2})
    assert response.status_code == 200, response.text
    current = client.get(route+'/lyrics').json()['job']
    assert current['id'] == 'lyrics' and current['result'] == {'karaoke': data, 'files': old_files}
    assert current['request']['source_audio_file_id'] == file_key(path)
    assert client.post(route+'/lyrics').json()['id'] == 'lyrics'
    assert response.json()['job']['lyrics_indices'] == [0]


def test_cuts_remap_lines_and_words_and_keep_manual_annotations(editor):
    client, path, _, manager = editor
    original = saved_alignment(manager, path)
    route = '/v1/music/jobs/song/songs/0'
    def cut(clips):
        response = client.post(route+'/audio-edit', json={'revision':client.get(route+'/audio-edit').json()['revision'],
            'clips':[{'start':start,'end':end} for start, end in clips]})
        assert response.status_code == 200, response.text
        assert response.json()['job']['lyrics_indices'] == [0]
        job = client.get(route+'/lyrics').json()['job']
        karaoke = job['result']['karaoke']
        exported = json.loads(path.with_suffix('.karaoke.json').read_text(encoding='utf-8'))
        assert exported['audio_file'] == path.name
        assert {key: exported[key] for key in karaoke} == karaoke
        return job
    job = cut([(.2, .9), (1, 1.8)])
    current, previous = client.get(route+'/lyrics-versions').json()['versions']
    assert not previous['can_restore']
    assert json.loads((path.parent/previous['name']).read_bytes())['lines'] == original['lines']
    karaoke = job['result']['karaoke']
    head, line, tail = karaoke['lines']
    assert job['id'] != 'lyrics' and karaoke['duration_ms'] == 1500
    assert head['text'] == 'Head' and head['start_ms'] is head['end_ms'] is None
    assert [(w['start_ms'], w['end_ms']) for w in line['words']] == [(200, 450), (550, 950)]
    assert (line['start_ms'], line['end_ms'], tail['start_ms'], tail['end_ms']) == (200, 950, 1200, 1500)
    for field in ('text', 'vocal_note', 'vocal_parts', 'vocal_delivery'):
        assert line[field] == original['lines'][1][field]
    assert karaoke['manually_edited'] and line['words'][1]['needs_review'] and tail['needs_review']
    files = {f['format']:Path(f['path']) for f in job['result']['files']}
    assert json.loads(files['json'].read_text(encoding='utf-8')) == karaoke
    assert '00:00:00,200 --> 00:00:00,950' in files['srt'].read_text(encoding='utf-8')
    assert probe(manager.active.music.ffmpeg, files['wav'])['duration'] == pytest.approx(1.5)
    after = cut([(0, 1.35)])['result']['karaoke']
    assert after['lines'][1] == line
    assert after['lines'][2]['end_ms'] == 1350
    assert manager.job('lyrics')['result']['karaoke'] == original


def test_recovers_verified_legacy_edit_only_once(editor, monkeypatch):
    client, path, _, manager = editor
    data = saved_alignment(manager, path)
    route = '/v1/music/jobs/song/songs/0/audio-edit'
    def old_save(db, *args):
        db.execute("UPDATE jobs SET request=json_set(request,'$.source_audio_stale',1) WHERE id='lyrics'")
    monkeypatch.setattr('server.audio_editor.sync_edit_lyrics', old_save)
    response = client.post(route, json={'revision':client.get(route).json()['revision'], 'clips':[{'start':.125,'end':2}]})
    assert response.status_code == 200, response.text
    assert response.json()['job']['lyrics_indices'] == []
    recover_backed_up_edits(manager)
    current = client.get('/v1/music/jobs/song/songs/0/lyrics').json()['job']
    assert current['result']['karaoke']['lines'][1]['start_ms'] == data['lines'][1]['start_ms']-125
    recover_backed_up_edits(manager)
    assert client.get('/v1/music/jobs/song/songs/0/lyrics').json()['job']['id'] == current['id']


def test_editing_primary_preserves_alignment_of_another_playback_version(editor):
    client, path, _, manager = editor
    saved_alignment(manager, path)
    alternate = path.with_name('vocals.wav')
    alternate.write_bytes(path.read_bytes())
    with connect(manager.db_path) as db:
        db.execute("""INSERT INTO jobs SELECT 'vocals',service,status,created+1,updated,
            json_set(request,'$.input_path',?,'$.source_audio_file_id',?),result,error FROM jobs WHERE id='lyrics'""",
                   (str(alternate), file_key(alternate)))
    previous = manager.job('vocals')
    route = '/v1/music/jobs/song/songs/0/audio-edit'
    response = client.post(route, json={'revision':client.get(route).json()['revision'], 'clips':[{'start':.4,'end':2}]})
    assert response.status_code == 200, response.text
    assert manager.job('vocals') == previous
    assert client.get('/v1/music/jobs/song/songs/0/lyrics').json()['job']['id'] == 'vocals'
