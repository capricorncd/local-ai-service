import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager
from server.asr_worker import transcript, exports, timeline_project


def test_preserves_uncertain_text_without_fake_timestamps(tmp_path):
    rows = [dict(text='Bonjour', start=.12, end=1.9, avg_logprob=-.1),
            dict(text='こんにちは', start=2, end=3, avg_logprob=-.9),
            dict(text='unknown', start=float('nan'), end=4),
            dict(text='overlap', start=2.5, end=3.5),
            dict(text='past end', start=8, end=11)]
    data = transcript(rows, 10, 'fr,ja')
    assert data['review_count'] == 4
    assert [line['text'] for line in data['lines']] == [row['text'] for row in rows]
    assert [line['start_ms'] for line in data['lines']] == [120, 2000, None, None, None]
    files = exports(data, tmp_path)
    assert len(files) == 4
    srt = (tmp_path/'transcript.srt').read_text(encoding='utf-8')
    assert '00:00:00,120 --> 00:00:01,900' in srt
    assert 'unknown' not in srt
    assert 'unknown' in (tmp_path/'transcript.txt').read_text(encoding='utf-8')
    project = json.loads((tmp_path/'project.json').read_text(encoding='utf-8'))
    assert project['media'] == []
    assert project['tracks'][1]['type'] == 'media' and project['tracks'][1]['clips'] == []
    clips = project['tracks'][0]['clips']
    assert [clip['text'] for clip in clips] == ['Bonjour', 'こんにちは']
    assert clips[0]['start_ms'] == 125


def test_subframe_and_adjacent_boundaries():
    data = {'lines':[dict(text='A',start_ms=0,end_ms=42), dict(text='B',start_ms=42,end_ms=83),
                     dict(text='too short',start_ms=100,end_ms=101)]}
    project = timeline_project(data)
    clips = project['tracks'][0]['clips']
    assert len(clips) == 2
    assert clips[0]['start_ms']+clips[0]['duration_ms'] == clips[1]['start_ms']
    assert timeline_project(data)['id'] != project['id']


def test_model_numeric_timestamp_scalars():
    # Whisper's word alignment can return NumPy numeric scalar subclasses.
    class Timestamp(float):
        pass
    data = transcript([dict(text='real model timing', start=Timestamp(.1), end=Timestamp(1.2),
                            words=[dict(word='real', start=Timestamp(.1), end=Timestamp(.5))])], 2, 'en')
    assert data['lines'][0]['start_ms'] == 100
    assert data['lines'][0]['words'][0]['end_ms'] == 500
    assert len(timeline_project(data)['tracks'][0]['clips']) == 1


def test_config_migration_preserves_lyrics(tmp_path):
    m = Manager(tmp_path)
    cfg = m.config.model_dump()
    cfg.pop('asr')
    cfg['lyrics']['device'] = 'cpu'
    (tmp_path/'config.json').write_text(json.dumps(cfg), encoding='utf-8')
    migrated = Manager(tmp_path)
    assert migrated.config.asr.output_dir == str(tmp_path/'asr')
    assert migrated.config.asr.max_duration == 1800
    assert migrated.config.lyrics.model_dump() == cfg['lyrics']


@pytest.fixture
def client(tmp_path, monkeypatch):
    async def start(self):
        self.states['asr'] = {'status':'ready','message':'test'}
    monkeypatch.setattr(Manager, 'start', start)
    app = create_app(tmp_path/'app', token='asr-test')
    captured = []
    async def submit(name, params):
        captured.append((name,params))
        return {'id':'asr123','service':name,'status':'queued','request':params,'result':None,'error':None}
    monkeypatch.setattr(app.state.manager, 'submit', submit)
    with TestClient(app) as c:
        c.headers['Authorization'] = 'Bearer asr-test'
        yield c,captured


def test_authenticated_upload_contract_and_language(client):
    c,captured = client
    r = c.post('/v1/audio/transcribe/file',files={'file':('dialogue.mp3',b'audio')},
               data={'language':'fr','multilingual':'false'})
    assert r.status_code == 202 and r.headers['location'] == '/v1/jobs/asr123'
    name, params = captured[-1]
    assert name == 'asr' and params['language'] == 'fr' and params['multilingual'] is False
    assert Path(params['input_path']).read_bytes() == b'audio'
    assert c.post('/v1/audio/transcribe',json={'upload_id':params['upload_id']}).status_code == 202
    assert captured[-1][1]['multilingual'] is True
    assert c.post('/v1/audio/transcribe',json={'upload_id':'../private'}).status_code == 404
    assert c.post('/v1/audio/transcribe/file',files={'file':('bad.txt',b'x')}).status_code == 415
    assert c.post('/v1/audio/transcribe/file',files={'file':('empty.mp3',b'')}).status_code == 400
    assert c.post('/v1/audio/transcribe/file',files={'file':('bad.mp3',b'x')},data={'language':'invalid'}).status_code == 422
    assert c.post('/v1/audio/transcribe',json={'upload_id':'x'},headers={'Authorization':''}).status_code == 401
    assert c.post('/v1/audio/transcribe',json={'upload_id':'x','translation':'zh'}).status_code == 422


def test_not_ready_does_not_accept_file(client):
    c,captured = client
    c.app.state.manager.states['asr'] = {'status':'needs_config','message':'missing model'}
    assert c.post('/v1/audio/transcribe/file',files={'file':('a.mp3',b'x')}).status_code == 503
    assert captured == []
