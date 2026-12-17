import json
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager
from server.lyrics_worker import clean_lyrics, timeline, exports

def test_cleanup():
    assert clean_lyrics('[Verse]\n[00:12.30]你好\n你好\n[Chorus]') == '你好\n你好'

def test_invalid_timing(tmp_path):
    data=timeline([{'words':[{'word':'A','start':0,'end':1},{'word':'B','start':.5,'end':.5},{'word':'C','start':.7,'end':1.1},{'word':'D','start':float('nan'),'end':2}]}],'en',3,True)
    assert data['review_count']==3
    assert all(w['start_ms'] is None for w in data['lines'][0]['words'][1:])
    assert len(exports(data,tmp_path))==4
    assert (tmp_path/'karaoke.srt').read_text(encoding='utf-8')==''
    assert len(json.loads((tmp_path/'karaoke.json').read_text(encoding='utf-8'))['lines'][0]['words'])==4

def test_exports(tmp_path):
    data=timeline([{'words':[{'word':'{A}\\N','start':1,'end':1.25},{'word':' B','start':2,'end':2.75}]}],'en',3,False)
    exports(data,tmp_path)
    ass=(tmp_path/'karaoke.ass').read_text(encoding='utf-8')
    assert '{\\kf25}' in ass and '{\\k75}\\h' in ass and '{\\kf75}' in ass
    assert '{A}' not in ass and '\\N' not in ass
    assert '00:00:01,000 --> 00:00:02,750' in (tmp_path/'karaoke.srt').read_text(encoding='utf-8')


def test_manual_correction_validation():
    from copy import deepcopy
    from server.lyrics_worker import corrected_timeline
    original = timeline([{'words':[{'word':'A','start':1,'end':2},{'word':' B','start':2,'end':3}]}], 'en', 10, False)
    edits = deepcopy(original)
    edits['lines'][0]['words'][0].update(text='untrusted replacement', start_ms=1500, end_ms=2500)
    edits['lines'][0]['words'][1].update(start_ms=3000, end_ms=4000)
    corrected = corrected_timeline(original, edits)
    assert corrected['lines'][0]['text'] == original['lines'][0]['text']
    assert corrected['lines'][0]['words'][0]['text'] == 'A'
    assert corrected['lines'][0]['start_ms'] == 1500 and corrected['lines'][0]['end_ms'] == 4000
    assert original['lines'][0]['start_ms'] == 1000
    for start, end in [(-1, 2000), (1000, 1000), (1000, 10001), (None, 2000), (True, 2000), (1000.5, 2000), (3500, 4500)]:
        bad = deepcopy(edits)
        bad['lines'][0]['words'][0].update(start_ms=start, end_ms=end)
        with pytest.raises(ValueError): corrected_timeline(original, bad)


def test_save_timing_persists_exports_and_song_indicator(client, tmp_path):
    from copy import deepcopy
    from server.core import connect
    c, _ = client
    manager = c.app.state.manager
    output = tmp_path/'output'; output.mkdir()
    data = timeline([{'words':[{'word':'Hello','start':1,'end':2}]}], 'en', 10, False)
    files = exports(data, output)
    for i, file in enumerate(files): file['url'] = f'/v1/jobs/aligned/files/{i}'
    preview = output/'source.wav'; preview.write_bytes(b'RIFF')
    files.append({'path':str(preview), 'url':'/v1/jobs/aligned/files/4', 'kind':'audio'})
    source = tmp_path/'source.wav'; source.write_bytes(b'RIFF')
    song = {'files': [{'path': str(source), 'url': '/v1/jobs/song/files/0', 'title': '初稿'}]}
    origin = {'source_job_id': 'song', 'source_audio_index': 0, 'input_path': str(source)}
    with connect(manager.db_path) as db:
        db.execute("INSERT INTO jobs VALUES ('song','music','succeeded',1,1,'{}',?,NULL)", (json.dumps(song),))
        db.execute("INSERT INTO jobs VALUES ('aligned','lyrics','running',1,1,?,NULL,NULL)", (json.dumps(origin),))
    sidecar = tmp_path/'source.karaoke.json'
    def check_sidecar(karaoke, title):
        exported = json.loads(sidecar.read_text(encoding='utf-8'))
        assert exported['title'] == title and exported['audio_file'] == source.name
        assert {key: exported[key] for key in karaoke} == karaoke

    manager.update('aligned', 'succeeded', result={'files': files, 'karaoke': data})
    check_sidecar(data, '初稿')
    assert not (output/'source.karaoke.json').exists()
    sidecar_before = sidecar.read_bytes()
    route = '/v1/lyrics/jobs/aligned/timing'
    assert c.put(route, json=data, headers={'Authorization':''}).status_code == 401
    edits = deepcopy(data); edits['lines'][0]['words'][0].update(start_ms=30500, end_ms=31000)
    before = (output/'karaoke.json').read_bytes()
    assert c.put(route, json=edits).status_code == 422
    assert (output/'karaoke.json').read_bytes() == before
    assert sidecar.read_bytes() == sidecar_before
    edits['lines'][0]['words'][0].update(start_ms=3500, end_ms=4500)
    edits['lines'][0].update(vocal_parts=['female'], vocal_delivery='spoken', vocal_note='轻声独白')
    saved = c.put(route, json=edits)
    assert saved.status_code == 200
    assert saved.json()['result']['files'] == files
    corrected = saved.json()['result']['karaoke']
    assert corrected['manually_edited']
    for field in ('vocal_parts', 'vocal_delivery', 'vocal_note'):
        assert corrected['lines'][0][field] == edits['lines'][0][field]
    check_sidecar(corrected, '初稿')
    manager.edit_song('song', 0, title='新歌名')
    check_sidecar(corrected, '新歌名')
    assert list(tmp_path.glob('*.karaoke.json')) == [sidecar]
    assert source.is_file()
    assert manager.job('aligned')['result']['karaoke']['lines'][0]['start_ms'] == 3500
    assert '00:00:03,500 --> 00:00:04,500' in (output/'karaoke.srt').read_text(encoding='utf-8')
    assert '[00:03.50]Hello' in (output/'karaoke.lrc').read_text(encoding='utf-8')
    assert '{\\kf100}Hello' in (output/'karaoke.ass').read_text(encoding='utf-8')
    assert json.loads((output/'karaoke.json').read_text(encoding='utf-8'))['lines'][0]['end_ms'] == 4500
    assert c.get('/v1/jobs/song').json()['lyrics_indices'] == [0]
    assert c.put('/v1/lyrics/jobs/song/timing', json=edits).status_code == 409

def test_word_editor_merge_then_resplit_persists_text_timing_and_annotations(client, tmp_path):
    from server.core import connect
    c, _ = client
    manager = c.app.state.manager
    audio = tmp_path/'song.wav'
    audio.write_bytes(b'RIFF')
    output = tmp_path/'aligned'
    output.mkdir()
    data = timeline([{'words': [{'word': '晚风', 'start': 1, 'end': 3}]}], 'zh', 5, True)
    annotations = {'vocal_parts': ['male', 'chorus'], 'vocal_delivery': 'spoken', 'vocal_note': '男声合唱'}
    data['lines'][0].update(annotations)
    origin = {'input_path': str(audio), 'source_job_id': 'song', 'source_audio_index': 0}
    with connect(manager.db_path) as db:
        db.execute("INSERT INTO jobs VALUES ('song','music','succeeded',1,1,?,?,NULL)",
                   (json.dumps({'lyrics': '[Verse]\n晚风'}), json.dumps({'files': [{'path': str(audio)}]})))
        db.execute("INSERT INTO jobs VALUES ('aligned','lyrics','running',1,1,?,NULL,NULL)", (json.dumps(origin),))
    manager.update('aligned', 'succeeded', result={'files': exports(data, output), 'karaoke': data})
    route = '/v1/lyrics/jobs/aligned/timing'
    text = '晚风，  Hello_world！'

    def save(parts, **changes):
        words = [{'text': token, 'start_ms': start, 'end_ms': end} for token, start, end in parts]
        line = {'text': text, 'start_ms': 1000, 'end_ms': 3000, 'words': words, **changes}
        response = c.put(route, json={'lines': [line]})
        assert response.status_code == 200, response.text
        saved = c.get('/v1/music/jobs/song/songs/0/lyrics').json()['job']['result']['karaoke']['lines'][0]
        assert saved == json.loads(audio.with_suffix('.karaoke.json').read_bytes())['lines'][0]
        assert saved == json.loads((output/'karaoke.json').read_bytes())['lines'][0]
        assert [(w['text'], w['start_ms'], w['end_ms']) for w in saved['words']] == parts
        assert (saved['text'], saved['start_ms'], saved['end_ms']) == (text, 1000, 3000)
        assert {k: saved[k] for k in annotations} == annotations
        assert audio.with_suffix('.lyrics.txt').read_bytes() == ('[Verse]\n'+text).encode()
        return saved

    save([('晚风，', 1000, 1600), ('  Hello_world！', 1700, 3000)], edit_from_text='晚风')
    save([(text, 1000, 3000)])
    split = save([('晚', 1000, 1300), ('风，  Hello', None, None), ('_world！', 2050, 3000)])
    assert split['words'][1]['needs_review']
    save([('晚风，', 1000, 1500), ('  Hello_', 1500, 2050), ('world！', 2050, 3000)])
    assert r'{\kf50}晚风，{\kf55}  Hello_{\kf95}world！' in (output/'karaoke.ass').read_text(encoding='utf-8')


def test_imported_song_alignment_badge_uses_current_successful_result(tmp_path):
    from server.core import connect
    manager = Manager(tmp_path)
    song_ids = ['aligned-import', 'stale-import', 'pending-import', 'plain-import']
    with connect(manager.db_path) as db:
        def insert(job_id, service, status, request, result):
            db.execute('INSERT INTO jobs (id,service,status,created,updated,request,result,error) VALUES (?,?,?,?,?,?,?,?)',
                       (job_id, service, status, 1, 1, json.dumps(request), json.dumps(result), None))
        for song_id in song_ids:
            insert(song_id, 'music', 'succeeded', {'title': song_id, 'import_source': 'archive-library', 'lyrics': 'Hello'}, {'files': []})
        for song_id, status, stale in [('aligned-import', 'succeeded', False), ('stale-import', 'succeeded', True), ('pending-import', 'running', False)]:
            insert('lyrics-'+song_id, 'lyrics', status, {'source_job_id': song_id, 'source_audio_index': 0, 'source_audio_stale': stale},
                   {'karaoke': {'lines': []}} if status=='succeeded' else None)
    expected = {song_id: [0] if song_id=='aligned-import' else [] for song_id in song_ids}
    assert {song['id']: song['lyrics_indices'] for song in manager.imported_music()} == expected
    for song_id, indices in expected.items():
        assert manager.job(song_id)['lyrics_indices'] == indices

def test_config_migration(tmp_path):
    m=Manager(tmp_path);cfg=m.config.model_dump();cfg.pop('lyrics')
    (tmp_path/'config.json').write_text(json.dumps(cfg))
    assert Manager(tmp_path).config.lyrics.output_dir==str(tmp_path/'lyrics')

@pytest.fixture
def client(tmp_path,monkeypatch):
    async def start(self, *, background=False):self.states['lyrics']={'status':'ready','message':'test'}
    monkeypatch.setattr(Manager,'start',start)
    app=create_app(tmp_path/'app',token='lyrics-test');captured=[]
    async def submit(name,params):
        captured.append((name,params))
        return {'id':'job123','service':name,'status':'queued','request':params,'result':None,'error':None}
    monkeypatch.setattr(app.state.manager,'submit',submit)
    with TestClient(app) as c:
        c.headers['Authorization']='Bearer lyrics-test'
        yield c,captured

def test_contract(client):
    c,captured=client
    r=c.post('/v1/lyrics/align/file',files={'file':('song.wav',b'RIFF audio')},data={'lyrics':'hello\nworld','language':'en'})
    assert r.status_code==202 and r.headers['location']=='/v1/jobs/job123'
    name,p=captured[-1]
    assert name=='lyrics' and p['lyrics']=='hello\nworld'
    assert Path(p['input_path']).read_bytes()==b'RIFF audio'
    assert c.post('/v1/lyrics/align',json={'upload_id':p['upload_id']}).status_code==202
    assert captured[-1][1]['lyrics']==''

def test_invalid_and_auth(client):
    c,captured=client
    assert c.post('/v1/lyrics/align',json={'upload_id':'../secret.wav'}).status_code==404
    assert c.post('/v1/lyrics/align/file',files={'file':('x.wav',b'x')},data={'language':'invalid'}).status_code==422
    assert c.post('/v1/lyrics/align/file',files={'file':('x.txt',b'x')}).status_code==415
    assert c.post('/v1/lyrics/align/file',files={'file':('x.wav',b'')}).status_code==400
    assert c.post('/v1/lyrics/align',json={'upload_id':'x'},headers={'Authorization':''}).status_code==401
    assert c.post('/v1/lyrics/align',json={'upload_id':'x','lyrics':'x'*20001}).status_code==422
    assert not captured

def test_lyrics_json_import(client):
    c,captured=client
    metadata=json.dumps({'lyrics':'你好\n你好','prompt':'not lyrics','url':'not fetched'},ensure_ascii=False).encode('utf-8')
    r=c.post('/v1/lyrics/align/file',files={'file':('song.wav',b'RIFF'), 'lyrics_file':('song.json',metadata,'application/json')})
    assert r.status_code==202
    assert captured[-1][1]['lyrics']=='你好\n你好'
    assert c.post('/v1/lyrics/align/file',files={'file':('song.wav',b'RIFF'), 'lyrics_file':('song.json',b'[]')}).status_code==422
    assert c.post('/v1/lyrics/align/file',data={'lyrics':'x'},files={'file':('song.wav',b'RIFF'), 'lyrics_file':('song.txt',b'y')}).status_code==422

def test_line_anchors_skip_instrumental_hallucinations_and_keep_repeats():
    from server.lyrics_worker import anchor_lines
    segments=[{'words':[{'word':'Hello','start':1,'end':2},{'word':'world','start':2,'end':3},
                        {'word':'subtitle credits','start':20,'end':22},
                        {'word':'Hello','start':50,'end':51},{'word':'world','start':51,'end':52}]}]
    anchors=anchor_lines('Hello world\nHello world',segments)
    assert anchors==[{'text':'Hello world','start':1.,'end':3.},{'text':'Hello world','start':50.,'end':52.}]
    assert anchor_lines('unrelated missing lyrics',segments)==[None]

def test_line_anchors_are_non_overlapping_for_alignment():
    from server.lyrics_worker import anchor_lines
    segments = [{'words': [
        {'word': 'Hello', 'start': 1.0, 'end': 2.0},
        {'word': 'world', 'start': 1.8, 'end': 3.0},
        {'word': 'again', 'start': 2.8, 'end': 3.0},
    ]}]
    assert anchor_lines('Hello\nworld\nagain', segments) == [
        {'text': 'Hello', 'start': 1.0, 'end': 2.0},
        {'text': 'world', 'start': 2.0, 'end': 3.0},
        None,
    ]

def test_song_alignment_link(tmp_path, monkeypatch):
    from server.core import connect
    async def start(self, *, background=False): self.states['lyrics']={'status':'ready'}
    monkeypatch.setattr(Manager,'start',start)
    app=create_app(tmp_path/'app',token='test')
    m=app.state.manager
    source=tmp_path/'song.wav';source.write_bytes(b'RIFF')
    def insert(id,service,status,request,result,created=1):
        with connect(m.db_path) as db:
            db.execute('INSERT INTO jobs (id,service,status,created,updated,request,result,error) VALUES (?,?,?,?,?,?,?,?)',(id,service,status,created,created,json.dumps(request),json.dumps(result) if result else None,None))
    insert('song','music','succeeded',{'lyrics':'[Verse]\nHello\nHello'},{'files':[{'path':str(source),'url':'/v1/jobs/song/files/0'}]})
    calls=[]
    async def submit(name,params):
        calls.append(params);id='align'+str(len(calls));insert(id,name,'queued',params,None,len(calls)+1);return m.job(id)
    monkeypatch.setattr(m,'submit',submit)
    with TestClient(app) as c:
        route='/v1/music/jobs/song/songs/0/lyrics'
        assert c.post(route).status_code==401
        c.headers['Authorization']='Bearer test'
        assert c.get(route).json()=={'job':None}
        first=c.post(route);assert first.status_code==202
        assert calls[0]['lyrics']=='Hello\nHello' and calls[0]['input_path']==str(source)
        assert c.post(route).json()['id']==first.json()['id'] and len(calls)==1
        assert c.get(route).json()['job']['id']==first.json()['id']
        saved_line={'text':'Hello','start_ms':120,'end_ms':950,'vocal_delivery':'spoken','vocal_parts':['female'],'vocal_note':'清唱'}
        saved_result={'files':[],'karaoke':{'lines':[saved_line,{'text':'Hello'}]}}
        m.update(first.json()['id'],'succeeded',saved_result)
        assert c.post(route).json()['status']=='succeeded' and len(calls)==1
        with connect(m.db_path) as db:
            db.execute("UPDATE jobs SET request='{}' WHERE id='song'")
        rerun=c.post(route,params={'force':True})
        assert rerun.status_code==202 and rerun.json()['id']=='align2'
        assert calls[1]['input_path']==str(source) and calls[1]['lyrics']=='Hello\nHello'
        assert calls[1]['line_annotations'][0]=={key:saved_line[key] for key in ('text','vocal_delivery','vocal_parts','vocal_note')}
        assert c.post(route,params={'force':True}).json()['id']=='align2' and len(calls)==2
        assert c.get(route).json()['job']['id']=='align2'
        assert m.job('align1')['result']['karaoke']==saved_result['karaoke']
        m.update('align2','failed',error='failed')
        assert c.post(route).json()['id']=='align3' and calls[2]==calls[1]
        assert c.post('/v1/music/jobs/song/songs/-1/lyrics').status_code==404
        assert c.post('/v1/music/jobs/song/songs/2/lyrics').status_code==404
        assert c.post('/v1/music/jobs/align1/songs/0/lyrics').status_code==404
        source.unlink()
        assert c.post(route).status_code==404

def test_realign_restores_only_matching_vocal_annotations():
    from server.lyrics_worker import restore_line_annotations
    lines=[{'text':'Sing along','start_ms':200},{'text':'Another line','vocal_delivery':'sung'}]
    old=[{'text':'Sing  along','start_ms':90,'vocal_parts':['male'],'vocal_delivery':'spoken','vocal_note':'轻声'},
         {'text':'Old line','vocal_delivery':'spoken'}]
    restore_line_annotations(lines,old)
    assert lines==[{'text':'Sing along','start_ms':200,'vocal_parts':['male'],'vocal_delivery':'spoken','vocal_note':'轻声'},
                   {'text':'Another line','vocal_delivery':'sung'}]
