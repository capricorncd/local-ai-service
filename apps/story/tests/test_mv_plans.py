import hashlib
import json
import sys
from contextlib import closing
from pathlib import Path
import pytest
import httpx
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from app import create_app
from domain import LEGACY_LIBRARY_SOURCE


@pytest.fixture
def service(tmp_path):
    home = tmp_path / 'service'
    app = create_app(home)
    with TestClient(app) as c:
        c.headers['Authorization'] = 'Bearer ' + (home / 'api-token').read_text()
        p = c.post('/v1/projects/open', json={'name': 'MV 项目', 'directory': str(tmp_path / 'project')}).json()
        yield c, p, app.state.store


def payload(**changes):
    return dict(song_key='工作区::track-id', song_title='原始歌名', title='自定义 MV 剧本',
                lyrics='[Verse]\n第一句\n第二句', style_prompt='electronic, cinematic\n夜色',
                duration_ms=123456, instrumental=False, **changes)


def test_import_preserves_existing_content_and_is_idempotent(service):
    c, p, store = service
    base = '/v1/projects/' + p['id']
    old_chapters = p['chapters']
    r = c.post(base + '/mv/plans', json=payload())
    assert r.status_code == 201, r.text
    plan = r.json()['plan']
    saved = c.get(base).json()
    assert saved['chapters'][:-1] == old_chapters
    chapter = saved['chapters'][-1]
    assert chapter['title'] == 'MV 制作计划'
    episode = chapter['episodes'][0]
    assert episode['title'] == '自定义 MV 剧本'
    assert '第一句\n第二句' in episode['script'] and 'electronic, cinematic\n夜色' in episode['script']
    assert episode['mv']['lyrics'] == payload()['lyrics']
    assert episode['mv']['style_prompt'] == payload()['style_prompt']
    assert plan['episode_id'] == episode['id'] and plan['project_id'] == p['id']
    assert plan['progress'] == 0 and plan['status'] == 'pending' and plan['progress_mode'] == 'manual'
    assert store.versions(p['id'])[0]['reason'] == '音乐库 · 加入 MV 制作计划'
    # A retry must not replace a renamed/edited script or create a duplicate.
    episode['title'] = '后来修改的标题'
    episode['script'] = '已经在编辑的剧本'
    saved = c.put(base, json=saved).json()
    retry = c.post(base + '/mv/plans', json={**payload(), 'title': '重复请求标题'}).json()
    assert retry['created'] is False and retry['plan']['title'] == '后来修改的标题'
    assert retry['plan']['episode_id'] == plan['episode_id']
    assert c.get(base).json() == saved


def test_progress_roundtrip_revision_auth_and_generic_save(service):
    c, p, store = service
    base = '/v1/projects/' + p['id']
    plan = c.post(base + '/mv/plans', json=payload()).json()['plan']
    route = base + '/mv/plans/' + plan['episode_id'] + '/steps/lyrics'
    r = c.patch(route, json={'revision': plan['revision'], 'status': 'failed', 'note': '等待安装识别模型'})
    assert r.status_code == 200, r.text
    result = r.json()
    assert result['plan']['status_label'] == '失败'
    assert result['plan']['note'] == '等待安装识别模型'
    assert c.patch(route, json={'revision': plan['revision'], 'status': 'completed'}).status_code == 409
    assert c.patch(route, json={'revision': result['project']['revision'], 'status': 'invalid'}).status_code == 422
    before = result['project']
    episode = before['chapters'][-1]['episodes'][0]
    episode['mv']['steps'] = {}
    episode['script'] = '继续修改正文'
    saved = c.put(base, json=before).json()
    assert saved['chapters'][-1]['episodes'][0]['mv']['steps']['lyrics']['status'] == 'failed'
    plans = c.get('/v1/mv/plans', params={'song_key': payload()['song_key']}).json()['plans']
    assert len(plans) == 1 and plans[0]['note'] == '等待安装识别模型'
    assert c.get('/v1/mv/plans?song_key=missing').json() == {'plans': []}
    # Identity cannot be accidentally replaced by an ordinary project write.
    saved['chapters'][-1]['episodes'][0]['mv']['song_key'] = 'other-song'
    assert c.put(base, json=saved).status_code == 422
    c.headers.pop('Authorization')
    assert c.get('/v1/mv/plans').status_code == 401
    assert c.post(base + '/mv/plans', json=payload()).status_code == 401


def test_per_project_identity_and_empty_optional_data(service, tmp_path):
    c, p, store = service
    p2 = c.post('/v1/projects/open', json={'name': '另一项目', 'directory': str(tmp_path / 'project2')}).json()
    for project in (p, p2):
        r = c.post('/v1/projects/' + project['id'] + '/mv/plans', json={**payload(), 'lyrics': '', 'style_prompt': '', 'instrumental': True})
        assert r.status_code == 201
    assert len(c.get('/v1/mv/plans').json()['plans']) == 2
    assert c.post('/v1/projects/' + p['id'] + '/mv/plans', json={**payload(), 'title': '   '}).status_code == 422


def test_transfer_to_existing_storyboard(service):
    client, project, _ = service
    root = '/v1/projects/' + project['id']
    episode = project['chapters'][0]['episodes'][0]
    episode['script'] = '已有的分镜剧本'
    episode['shots'] = [{'id': 'cut01', 'review_annotation': '保留这条审片备注'}]
    saved = client.put(root, json=project).json()
    target = saved['chapters'][0]['episodes'][0]
    route = root + '/mv/transfers?episode_id=' + target['id']
    body = {**payload(), 'source_job_id': 'audio-job', 'source_audio_index': 0, 'transfer_id': '2' * 32}
    files = {'file': ('song.wav', b'audio', 'audio/wav')}
    def post(url, **values):
        return client.post(url, data={'payload': json.dumps({**body, **values})}, files=files)
    assert post(route, expected_revision=saved['revision'] - 1).status_code == 409
    result = post(route, expected_revision=saved['revision'])
    assert result.status_code == 200 and result.json()['plan']['episode_id'] == target['id']
    assert post(route, expected_revision=saved['revision']).json()['replayed']
    assert post(route, song_key='another-song', overwrite=True).status_code == 409
    current = client.get(root).json()
    assert len(current['chapters']) == 1 and len(current['chapters'][0]['episodes']) == 1
    linked = current['chapters'][0]['episodes'][0]
    assert linked['id'] == target['id'] and linked['mv']['audio']
    assert linked['script'] == target['script'] and linked['shots'] == target['shots']


def test_annotated_lyrics_reach_the_script_and_only_the_matching_episode_agent(service, monkeypatch):
    client, project, _ = service
    base = '/v1/projects/' + project['id']
    first = project['chapters'][0]['episodes'][0]
    first['script'] = '舞台上，两人交换视线。'
    saved = client.put(base, json=project).json()
    lines = [
        dict(text='回声', start_ms=59999, end_ms=60125, words=[],
             vocal_parts=['male', 'chorus'], vocal_delivery='sung', vocal_note='男声合唱'),
        dict(text='回声', start_ms=60125, end_ms=None, words=[], needs_review=True,
             vocal_parts=['female'], vocal_delivery='spoken', vocal_note='女声轻声念白'),
        dict(text='尾声', start_ms=None, end_ms=None, words=[]),
    ]
    req = {**payload(), 'source_job_id': 'song', 'source_audio_index': 0, 'transfer_id': '3' * 32,
           'expected_revision': saved['revision'], 'karaoke': {'duration_ms': 70000, 'lines': lines}}
    response = client.post(base + '/mv/transfers', params={'episode_id': first['id']},
                           data={'payload': json.dumps(req)}, files={'file': ('song.wav', b'audio')})
    assert response.status_code == 200, response.text
    scoped = client.get(base + '/content', params={'episode_id': first['id']}).json()
    ep = scoped['chapters'][0]['episodes'][0]
    assert ep['mv']['karaoke']['lines'] == lines
    script = ep['script']
    assert script.startswith(first['script'])
    assert 'L01  00:59.999–01:00.125｜男声＋合唱｜唱｜回声' in script and '演绎说明：男声合唱' in script
    assert 'L02  01:00.125–待对齐 · 待复核｜女声｜说｜回声' in script and '演绎说明：女声轻声念白' in script
    assert 'L03  待对齐–待对齐｜声部未标注｜唱说未标注｜尾声' in script
    calls = []
    def respond(req):
        body = json.loads(req.content)
        calls.append(json.loads(body['messages'][1]['content']))
        reply = '{"shots":[{"description":"女主闭口听男声合唱"}]}' if body.get('format') == 'json' else '两人停下脚步。'
        return httpx.Response(200, json={'message': {'content': reply}})
    original = httpx.Client
    monkeypatch.setattr('integrations.httpx.Client', lambda **kw: original(transport=httpx.MockTransport(respond), **kw))
    client.put('/v1/settings', json={'provider': 'ollama', 'model': 'test'})
    def generate(mode, content, eid=ep['id']):
        resp = client.post(base + '/agent', json={'mode': mode, 'content': content, 'episode_id': eid})
        assert resp.status_code == 200, resp.text
        return resp.json()
    result = generate('rewrite', script)['text']
    assert result.startswith('两人停下脚步。') and result.count('演绎说明：男声合唱') == 1
    assert generate('rewrite', '交换视线')['text'] == '两人停下脚步。'
    assert calls[-1]['待处理正文'] == '交换视线'
    # Older projects can contain a handwritten script without a reference section.
    client.patch(base + '/episodes/' + ep['id'], json={'revision': scoped['revision'], 'data': {'script': first['script']}}).raise_for_status()
    assert generate('shots', first['script'])['shots'][0]['description'] == '女主闭口听男声合唱'
    assert all('演绎说明：女声轻声念白' in call['本话歌词对齐与演绎标注（参考数据）'] for call in calls)
    revision = client.get(base).json()['revision']
    other = client.post(base + '/chapters/' + saved['chapters'][0]['id'] + '/episodes',
                        json={'revision': revision, 'data': {'script': '另一话'}}).json()['ids'][0]
    generate('shots', '另一话', other)
    assert '本话歌词对齐与演绎标注（参考数据）' not in calls[-1]


def test_legacy_project_lookup_and_transfer_retry(service):
    client, project, store = service
    base = '/v1/projects/' + project['id'] + '/mv'
    content = {**payload(), 'source': LEGACY_LIBRARY_SOURCE, 'source_job_id': 'archive-01',
               'source_audio_index': 0, 'karaoke': None}
    request = {**content, 'transfer_id': '1' * 32}
    audio = b'test audio'
    files = {'file': ('track.wav', audio, 'audio/wav')}
    first = client.post(base + '/transfers', data={'payload': json.dumps(request)}, files=files)
    assert first.status_code == 200 and first.json()['plan']['source'] == 'library'
    # Restore the source and fingerprint as written by the previous file format.
    doc = store.load(project['id']).model_dump()
    mv = doc['chapters'][-1]['episodes'][0]['mv']
    mv['source'] = LEGACY_LIBRARY_SOURCE
    metadata = json.dumps(content, sort_keys=True, ensure_ascii=False).encode()
    mv['transfer_fingerprint'] = hashlib.sha256(metadata + hashlib.sha256(audio).digest()).hexdigest()
    with closing(store.connect()) as db, db:
        db.execute('UPDATE projects SET document=? WHERE id=?', (json.dumps(doc), project['id']))
    for source in ('library', LEGACY_LIBRARY_SOURCE):
        result = client.get('/v1/mv/plans', params={'song_key': mv['song_key'], 'source': source})
        assert result.json()['plans'] == [first.json()['plan']]
    assert client.get('/v1/mv/plans', params={'source': 'unknown'}).status_code == 422
    assert client.post(base + '/plans', json=payload()).json()['created'] is False
    request['source'] = 'library'
    replay = client.post(base + '/transfers', data={'payload': json.dumps(request)}, files=files)
    assert replay.json()['replayed'] and replay.json()['plan'] == first.json()['plan']
    changed = client.post(base + '/transfers', data={'payload': json.dumps({**request, 'title': '改名'})}, files=files)
    assert changed.status_code == 409
