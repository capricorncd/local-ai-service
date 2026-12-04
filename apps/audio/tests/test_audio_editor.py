import json
import math
import struct
import wave
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager, connect
from server.audio_editor import probe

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

def test_render_failure_preserves_original(editor,monkeypatch):
    c,path,original,_=editor;route='/v1/music/jobs/song/songs/0/audio-edit';rev=c.get(route).json()['revision']
    def fail(*args):raise OSError('render failed')
    monkeypatch.setattr('server.audio_editor.render',fail)
    assert c.post(route,json={'revision':rev,'clips':[{'start':0,'end':1}]}).status_code==409
    assert path.read_bytes()==original and not list(path.parent.glob('*original*'))

def test_gain_fades_are_rendered(editor):
    import array,subprocess
    c,path,_,m=editor;route='/v1/music/jobs/song/songs/0/audio-edit';rev=c.get(route).json()['revision']
    response=c.post(route,json={'revision':rev,'clips':[{'start':0,'end':1}],'fade_in':.1,'fade_out':.1,'gain_db':-6})
    assert response.status_code==200,response.text
    raw=subprocess.run([m.active.music.ffmpeg,'-v','error','-i',str(path),'-f','f32le','-'],capture_output=True,check=True).stdout
    samples=array.array('f');samples.frombytes(raw)
    assert max(abs(x) for x in samples)==pytest.approx(.2*10**(-6/20),abs=.001)
    assert max(abs(x) for x in samples[:80])<.012
    assert max(abs(x) for x in samples[-80:])<.012

def test_database_failure_rolls_back_audio(editor,monkeypatch):
    from contextlib import contextmanager
    from server.audio_editor import connect as original_connect
    c,path,original,m=editor;route='/v1/music/jobs/song/songs/0/audio-edit';rev=c.get(route).json()['revision']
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
