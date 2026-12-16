import json
import wave
import pytest
from fastapi import HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError

from fastapi.testclient import TestClient

from server.app import create_app
from server.core import connect


def build_app(tmp_path, monkeypatch):
    monkeypatch.setenv('LOCAL_AI_WEB_DIST', str(tmp_path / 'web'))
    web = tmp_path / 'web'
    (web / 'assets').mkdir(parents=True)
    (web / 'mobile.html').write_text('<html>Mobile music</html>', 'utf-8')
    (web / 'assets' / 'mobile.js').write_text('console.log("music")', 'utf-8')
    app = create_app(tmp_path / 'home', token='admin-secret')
    manager = app.state.manager
    audio = tmp_path / 'song.wav'
    with wave.open(str(audio), 'wb') as wav:
        wav.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
        wav.writeframes(b'\0\0' * 8000)
    with connect(manager.db_path) as db:
        for index in range(205):
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)', (
                f'song-{index}', 'music', 'succeeded', index, index,
                json.dumps({'title': f'Song {index}', 'workspace': '测试 专辑', 'private_prompt': 'never expose'}),
                json.dumps({'files': [{'path': str(audio), 'duration': 1}]})))
        for job_id, service, status, operation in [('speech', 'tts', 'succeeded', ''), ('pending', 'music', 'queued', ''), ('analysis', 'music', 'succeeded', 'analyze')]:
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)', (job_id, service, status, 0, 0,
                json.dumps({'operation': operation}), json.dumps({'files': [{'path': str(audio)}]})))
        db.execute('INSERT INTO music_song_trash VALUES (?,?,?,?)', ('song-1', 0, '', 0))
        db.execute('INSERT INTO music_trash VALUES (?,?,?)', ('song-2', '', 0))
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)', ('import-missing', 'music', 'succeeded', 0, 0,
            json.dumps({'title': 'Missing import', 'import_source': 'library', 'source_group': ''}), '{"files":[]}'))
    manager.create_music_workspace('测试 专辑')
    manager.create_music_workspace('Empty')
    manager.edit_song('song-0', 0, 'Renamed', '测试 专辑')
    manager.set_music_album_song('测试 专辑', 'song-0', 0, included=True)
    return app, manager


def fixture(tmp_path, monkeypatch):
    app, manager = build_app(tmp_path, monkeypatch)
    admin = TestClient(app, headers={'Authorization': 'Bearer admin-secret'})
    access = admin.post('/v1/music/mobile-access').json()
    mobile = TestClient(app, headers={'Authorization': 'Bearer ' + access['token']})
    return manager, admin, mobile, access


def test_mobile_direct_contracts_without_network(tmp_path, monkeypatch):
    """Also runnable in environments whose loopback socketpair is unavailable."""
    from server.music_mobile import MobileAnnotation, MobileQR
    app, manager = build_app(tmp_path, monkeypatch)
    routes = {r.path: r for r in app.routes if hasattr(r, 'endpoint')}
    endpoint = lambda path: routes[path].endpoint
    monkeypatch.setattr('server.music_mobile.socket.getaddrinfo', lambda *args: [(None,None,None,None,('192.168.1.10',0))])
    request = Request({'type':'http','scheme':'http','server':('localhost',19876),'path':'/','headers':[]})
    access = endpoint('/v1/music/mobile-access')(request)
    assert access['urls'] == ['http://192.168.1.10:19876/mobile/']
    auth = routes['/mobile/api/library'].dependant.dependencies[0].call
    credentials = HTTPAuthorizationCredentials(scheme='Bearer', credentials=access['token'])
    auth(credentials)
    with pytest.raises(HTTPException) as error:
        auth(HTTPAuthorizationCredentials(scheme='Bearer', credentials='admin-secret'))
    assert error.value.status_code == 401
    library = endpoint('/mobile/api/library')()
    revision = library['music_revision']
    assert endpoint('/v1/status')()['music_revision'] == revision
    assert endpoint('/mobile/api/library')(since=revision['catalog']) == {'music_revision': revision}
    manager.edit_song('song-0', 0, track_number=27)
    changed = endpoint('/mobile/api/library')(since=revision['catalog'])
    assert changed['music_revision']['catalog'] > revision['catalog']
    assert next(s for s in changed['songs'] if s['job_id']=='song-0')['track_number'] == 27
    with pytest.raises(RuntimeError), connect(manager.db_path) as db:
        db.execute('UPDATE music_metadata SET track_number=13')
        raise RuntimeError('rollback')
    assert endpoint('/v1/status')()['music_revision'] == changed['music_revision']
    assert len(library['songs']) == 204
    assert {w['name']:w['count'] for w in library['workspaces']} == {'测试 专辑':203,'Empty':0,'':1}
    assert str(tmp_path) not in json.dumps(library)
    assert next(s for s in library['songs'] if s['job_id']=='song-0')['in_album']
    annotate = endpoint('/mobile/api/songs/{job_id}/{index}/annotation')
    assert annotate('song-0',0,MobileAnnotation(rating=5)) == {'rating':5,'favorite':False}
    assert annotate('song-0',0,MobileAnnotation(favorite=True)) == {'rating':5,'favorite':True}
    assert annotate('song-0',0,MobileAnnotation(rating=0)) == {'rating':0,'favorite':True}
    assert manager.job('song-0')['song_annotations']['0'] == {'rating':0,'favorite':True}
    for job in ['song-1','song-2','pending','speech','missing']:
        with pytest.raises(HTTPException) as error:
            annotate(job,0,MobileAnnotation(rating=1))
        assert error.value.status_code == 404
    qr = endpoint('/v1/music/mobile-access/qr')(MobileQR(url=access['urls'][0]))
    assert qr['url'].endswith('#access='+access['token'])
    assert len(qr['matrix']) > 20
    for url in ['javascript:alert(1)','http://host/','http://host/mobile/#x']:
        with pytest.raises(HTTPException):
            endpoint('/v1/music/mobile-access/qr')(MobileQR(url=url))
    playback = endpoint('/mobile/api/songs/{job_id}/{index}/playback')('song-0',0)
    ticket = playback['url'].split('/')[-1]
    assert endpoint('/mobile/stream/{ticket}')(ticket).path == tmp_path/'song.wav'
    endpoint('/mobile/api/songs/{job_id}/{index}/played')('song-0',0)
    assert manager.job('song-0')['played_indices'] == [0]
    replacement = endpoint('/v1/music/mobile-access/reset')(request)
    assert replacement['token'] != access['token']
    with pytest.raises(HTTPException):
        auth(credentials)
    with pytest.raises(HTTPException):
        endpoint('/mobile/stream/{ticket}')(ticket)
    assert endpoint('/mobile/')().path == tmp_path/'web'/'mobile.html'


@pytest.mark.parametrize('value', [{'rating':-1},{'rating':6},{'rating':True},{'rating':'5'},{'rating':2.5},{'favorite':'true'},{'title':'oops'}])
def test_mobile_direct_annotation_validation(value):
    from server.music_mobile import MobileAnnotation
    with pytest.raises(ValidationError):
        MobileAnnotation(**value)


def test_mobile_scope_full_library_and_shared_annotations(tmp_path, monkeypatch):
    manager, admin, mobile, access = fixture(tmp_path, monkeypatch)
    assert mobile.get('/v1/config').status_code == 401
    assert mobile.get('/v1/jobs').status_code == 401
    assert mobile.post('/v1/music/mobile-access/reset').status_code == 401
    assert admin.get('/mobile/api/library').status_code == 401
    library = mobile.get('/mobile/api/library')
    assert library.status_code == 200
    assert str(tmp_path) not in library.text and 'private_prompt' not in library.text
    library = library.json()
    assert len(library['songs']) == 204  # includes history beyond 200 and missing imports
    by_id = {s['job_id']: s for s in library['songs']}
    assert by_id['song-0']['title'] == 'Renamed'
    assert by_id['song-0']['in_album'] is True
    assert not by_id['import-missing']['playable']
    counts = {w['name']: w['count'] for w in library['workspaces']}
    assert counts == {'测试 专辑': 203, 'Empty': 0, '': 1}
    url = '/mobile/api/songs/song-0/0/annotation'
    assert mobile.patch(url, json={'rating': 5}).json() == {'rating': 5, 'favorite': False}
    assert mobile.patch(url, json={'favorite': True}).json() == {'rating': 5, 'favorite': True}
    assert manager.job('song-0')['song_annotations']['0'] == {'rating': 5, 'favorite': True}
    assert mobile.patch(url, json={'rating': 0}).json() == {'rating': 0, 'favorite': True}
    for value in [-1, 6, True, '5', 2.5]:
        assert mobile.patch(url, json={'rating': value}).status_code == 422
    for value in [{}, {'favorite': 'true'}, {'title': 'oops'}, {'rating': None}]:
        assert mobile.patch(url, json=value).status_code == 422
    for job in ['song-1', 'song-2', 'pending', 'speech', 'missing']:
        assert mobile.patch(f'/mobile/api/songs/{job}/0/annotation', json={'rating': 1}).status_code == 404
    assert mobile.patch('/mobile/api/songs/song-0/-1/annotation', json={'rating': 1}).status_code == 404
    assert mobile.post('/mobile/api/songs/song-0/0/played').status_code == 200
    assert manager.job('song-0')['played_indices'] == [0]
    # Restart preserves the distinct mobile credential and shared annotations.
    restarted = TestClient(create_app(tmp_path / 'home', token='admin-secret'), headers={'Authorization': 'Bearer '+access['token']})
    assert restarted.get('/mobile/api/library').status_code == 200


def test_mobile_qr_ranges_revocation_and_static_routes(tmp_path, monkeypatch):
    manager, admin, mobile, access = fixture(tmp_path, monkeypatch)
    qr = admin.post('/v1/music/mobile-access/qr', json={'url': 'http://192.168.1.10:19876/mobile/'}).json()
    assert qr['url'].endswith('#access=' + access['token'])
    assert len(qr['matrix']) > 20 and all(len(row) == len(qr['matrix']) for row in qr['matrix'])
    assert qr['matrix'][0] == [False] * len(qr['matrix'])
    for url in ['javascript:alert(1)', 'https://example.com/', 'http://user:secret@host/mobile/', 'http://host/mobile/#x', 'http://host/mobile/?secret=x']:
        assert admin.post('/v1/music/mobile-access/qr', json={'url': url}).status_code == 422
    assert admin.get('/mobile').status_code == 200
    assert 'Mobile music' in admin.get('/mobile/').text
    assert admin.get('/mobile/assets/mobile.js').status_code == 200
    assert admin.get('/mobile/assets/../../api-token').status_code == 404
    assert mobile.post('/mobile/api/songs/import-missing/0/playback').status_code == 404
    assert mobile.post('/mobile/api/songs/speech/0/playback').status_code == 404
    playback = mobile.post('/mobile/api/songs/song-0/0/playback').json()['url']
    anonymous = TestClient(admin.app)
    result = anonymous.get(playback, headers={'Range': 'bytes=0-3'})
    assert result.status_code == 206 and result.content == b'RIFF'
    assert result.headers['content-range'].startswith('bytes 0-3/')
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO music_song_trash VALUES (?,?,?,?)', ('song-0', 0, '', 0))
    assert anonymous.get(playback).status_code == 404
    second = mobile.post('/mobile/api/songs/song-3/0/playback').json()['url']
    replacement = admin.post('/v1/music/mobile-access/reset').json()
    assert replacement['token'] != access['token']
    assert mobile.get('/mobile/api/library').status_code == 401
    assert anonymous.get(second).status_code == 404
    mobile.headers['Authorization'] = 'Bearer ' + replacement['token']
    assert mobile.get('/mobile/api/library').status_code == 200
