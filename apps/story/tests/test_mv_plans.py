import hashlib
import json
import sys
from contextlib import closing
from pathlib import Path
import pytest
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
