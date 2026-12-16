import asyncio
from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager, connect
from server.models import MusicRequest


def test_empty_workspaces_persist_and_validate(tmp_path):
    with TestClient(create_app(tmp_path, token='secret')) as client:
        assert client.get('/v1/music/workspaces').status_code == 401
        client.headers['Authorization'] = 'Bearer secret'
        assert client.post('/v1/music/workspaces', json={'name': '  BGM  '}).status_code == 201
        assert client.get('/v1/music/workspaces').json() == ['BGM']
        assert client.post('/v1/music/workspaces', json={'name': 'BGM'}).status_code == 409
        assert client.post('/v1/music/workspaces', json={'name': '   '}).status_code == 422
        assert client.post('/v1/music/workspaces', json={'name': 'x' * 61}).status_code == 422
    assert Manager(tmp_path).music_workspaces() == ['BGM']


def test_generation_assigns_every_song_and_preserves_edits(tmp_path, monkeypatch):
    manager = Manager(tmp_path)
    monkeypatch.setattr(manager, 'require', lambda name: None)
    request = MusicRequest(workspace='BGM', title='Test', count=2).model_dump()
    job = asyncio.run(manager.submit('music', request))
    assert [m['group'] for m in job['song_metadata'].values()] == ['BGM', 'BGM']
    manager.edit_song(job['id'], 0, 'Renamed', 'New group')
    manager.update(job['id'], 'succeeded', {'files': [{'title': 'Old'}, {'title': 'Old 2'}]})
    restored = Manager(tmp_path)
    song = restored.job(job['id'])
    assert song['song_metadata']['0'] == {'title': 'Renamed', 'group': 'New group', 'notes': '', 'track_number': 0, 'song_type': 'original'}
    assert song['song_metadata']['1']['group'] == 'BGM'
    assert set(restored.music_workspaces()) == {'BGM', 'New group'}
    plain = asyncio.run(manager.submit('music', MusicRequest(count=1).model_dump()))
    assert not plain['song_metadata']
    # Existing group metadata is imported without modifying its songs.
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO music_metadata (job_id,song_index,title,group_name) VALUES (?,?,?,?)', (plain['id'], 0, 'Legacy song', 'Legacy group'))
    assert 'Legacy group' in Manager(tmp_path).music_workspaces()


def test_rename_workspace_updates_song_membership_and_persists(tmp_path):
    manager = Manager(tmp_path)
    manager.create_music_workspace('Old')
    manager.create_music_workspace('Taken')
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
                   ('a', 'music', 'succeeded', 1, 1,
                    '{"workspace":"Old","source_group":"Old","count":2}',
                    '{"files":[{},{}]}'))
        db.execute('INSERT INTO music_metadata (job_id,song_index,title,group_name) VALUES (?,?,?,?)', ('a', 0, 'First', 'Old'))
        db.execute('INSERT INTO music_metadata (job_id,song_index,title,group_name) VALUES (?,?,?,?)', ('a', 1, 'Second', 'Taken'))
    assert manager.rename_music_workspace('Old', '  New  ') == {'name': 'New'}
    job = Manager(tmp_path).job('a')
    assert job['song_metadata']['0'] == {'title': 'First', 'group': 'New', 'notes': '', 'track_number': 0, 'song_type': 'original'}
    assert job['song_metadata']['1']['group'] == 'Taken'
    assert job['request']['workspace'] == job['request']['source_group'] == 'New'
    assert Manager(tmp_path).music_workspaces() == ['New', 'Taken']
    from fastapi import HTTPException
    import pytest
    for old, new, status in [('Missing', 'Other', 404), ('New', 'Taken', 409), ('New', ' ', 422)]:
        with pytest.raises(HTTPException) as exc:
            manager.rename_music_workspace(old, new)
        assert exc.value.status_code == status
    assert manager.music_workspaces() == ['New', 'Taken']


def test_rename_workspace_route_is_authenticated(tmp_path):
    from fastapi import HTTPException
    from fastapi.security import HTTPAuthorizationCredentials
    import pytest
    from server.models import MusicWorkspaceRenameRequest

    app = create_app(tmp_path, token='secret')
    app.state.manager.create_music_workspace('Old')
    route = next(route for route in app.routes if getattr(route, 'path', '') == '/v1/music/workspaces/rename')
    auth = route.dependencies[0].dependency
    with pytest.raises(HTTPException) as unauthorized:
        auth(None)
    assert unauthorized.value.status_code == 401
    auth(HTTPAuthorizationCredentials(scheme='Bearer', credentials='secret'))
    assert route.endpoint(MusicWorkspaceRenameRequest(old_name='Old', new_name='New')) == {'name': 'New'}
    assert app.state.manager.music_workspaces() == ['New']


def test_workspace_details_migrate_and_persist_large_description_cover(tmp_path):
    import base64
    import sqlite3
    from fastapi import HTTPException
    import pytest
    from server.models import MusicWorkspaceDetailsRequest

    tmp_path.mkdir(exist_ok=True)
    with sqlite3.connect(tmp_path / 'jobs.sqlite3') as db:
        db.execute('CREATE TABLE music_workspaces (name TEXT PRIMARY KEY, created REAL NOT NULL)')
        db.execute('INSERT INTO music_workspaces VALUES (?,?)', ('Album', 1))
    manager = Manager(tmp_path)
    assert manager.music_workspace_details('Album')['title'] == 'Album'
    png = b'\x89PNG\r\n\x1a\n' + b'cover-data'
    description = '一段很长的专辑介绍。' * 150
    saved = manager.update_music_workspace_details('Album', MusicWorkspaceDetailsRequest(
        title='专辑', description=description, genre='民谣',
        cover_base64=base64.b64encode(png).decode(), cover_mime='image/png'))
    assert saved['description'] == description
    assert saved['cover'] == 'data:image/png;base64,' + base64.b64encode(png).decode()
    assert Manager(tmp_path).music_workspace_details('Album') == saved
    manager.rename_music_workspace('Album', 'Renamed')
    assert manager.music_workspace_details('Renamed')['title'] == '专辑'
    updated = manager.update_music_workspace_details('Renamed', MusicWorkspaceDetailsRequest(
        title='专辑 2', description=description, genre='摇滚'))
    assert updated['cover'] == saved['cover']
    assert manager.update_music_workspace_details('Renamed', MusicWorkspaceDetailsRequest(
        title='专辑 2', remove_cover=True))['cover'] is None
    with pytest.raises(HTTPException) as invalid:
        manager.update_music_workspace_details('Renamed', MusicWorkspaceDetailsRequest(
            title='专辑 2', cover_base64=base64.b64encode(b'not an image').decode(), cover_mime='image/png'))
    assert invalid.value.status_code == 415


def test_workspace_details_routes_require_authentication(tmp_path):
    from fastapi import HTTPException
    import pytest
    from server.models import MusicWorkspaceDetailsRequest, MusicWorkspaceDetailsPatch

    app = create_app(tmp_path, token='secret')
    app.state.manager.create_music_workspace('A')
    for method in ('GET', 'PUT', 'PATCH'):
        route = next(route for route in app.routes if getattr(route, 'path', '') == '/v1/music/workspaces/{name}/details' and method in route.methods)
        with pytest.raises(HTTPException) as unauthorized:
            route.dependencies[0].dependency(None)
        assert unauthorized.value.status_code == 401
        if method == 'GET':
            assert route.endpoint('A')['title'] == 'A'
        elif method == 'PUT':
            assert route.endpoint('A', MusicWorkspaceDetailsRequest(title='Title'))['title'] == 'Title'
        else:
            result = route.endpoint('A', MusicWorkspaceDetailsPatch(genre='电子'))
            assert result['title'] == 'Title'
            assert result['genre'] == '电子'


def test_workspace_details_patch_changes_only_supplied_fields(tmp_path):
    import base64
    import pytest
    from fastapi import HTTPException
    from server.models import MusicWorkspaceDetailsRequest, MusicWorkspaceDetailsPatch

    manager = Manager(tmp_path)
    manager.create_music_workspace('Album')
    cover = base64.b64encode(b'\x89PNG\r\n\x1a\ncover').decode()
    saved = manager.update_music_workspace_details('Album', MusicWorkspaceDetailsRequest(
        title='专辑标题', genre='民谣', description='介绍' * 200,
        cover_base64=cover, cover_mime='image/png'))
    result = manager.update_music_workspace_details('Album', MusicWorkspaceDetailsPatch(genre='电子'), partial=True)
    assert result == {**saved, 'genre': '电子'}
    cleared = manager.update_music_workspace_details('Album', MusicWorkspaceDetailsPatch(description=''), partial=True)
    assert cleared['description'] == '' and cleared['cover'] == saved['cover']
    with pytest.raises(HTTPException) as missing:
        manager.update_music_workspace_details('Album', MusicWorkspaceDetailsPatch(), partial=True)
    assert missing.value.status_code == 422
    with pytest.raises(HTTPException) as empty_title:
        manager.update_music_workspace_details('Album', MusicWorkspaceDetailsPatch(title=' '), partial=True)
    assert empty_title.value.status_code == 422
    assert Manager(tmp_path).music_workspace_details('Album') == cleared


def test_album_membership_order_slot_and_single_lead_persist(tmp_path):
    import pytest
    from fastapi import HTTPException

    manager = Manager(tmp_path)
    manager.create_music_workspace('Album')
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
                   ('song-job', 'music', 'succeeded', 1, 1,
                    '{"workspace":"Album","count":2}', '{"files":[{"title":"First"},{"title":"Second"}]}'))
    first = manager.set_music_album_song('Album', 'song-job', 0, included=True)
    assert first == [{'job_id':'song-job', 'song_index':0, 'title':'First', 'position':0, 'track_number':0, 'is_lead':False}]
    assert manager.set_music_album_song('Album', 'song-job', 0, included=True) == first
    joined = manager.set_music_album_song('Album', 'song-job', 1, included=True)
    assert [item['position'] for item in joined] == [0, 1]
    assert [item['is_lead'] for item in manager.lead_music_album_song('Album', 'song-job', 0)] == [True, False]
    assert [item['is_lead'] for item in manager.lead_music_album_song('Album', 'song-job', 1)] == [False, True]
    manager.rename_music_workspace('Album', 'Renamed')
    assert [item['song_index'] for item in Manager(tmp_path).music_album_songs('Renamed')] == [0, 1]
    assert [item['is_lead'] for item in manager.clear_music_album_lead('Renamed')] == [False, False]
    manager.lead_music_album_song('Renamed', 'song-job', 0)
    assert manager.set_music_album_song('Renamed', 'song-job', 0, included=False)[0]['is_lead'] is False
    manager.edit_song('song-job', 1, 'Second', 'Other')
    assert manager.music_album_songs('Renamed') == []
    with pytest.raises(HTTPException) as wrong_workspace:
        manager.set_music_album_song('Renamed', 'song-job', 1, included=True)
    assert wrong_workspace.value.status_code == 404


def test_album_song_routes_are_authenticated(tmp_path):
    import pytest
    from fastapi import HTTPException

    app = create_app(tmp_path, token='secret')
    app.state.manager.create_music_workspace('Album')
    with connect(app.state.manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
                   ('song-job', 'music', 'succeeded', 1, 1,
                    '{"workspace":"Album","count":1}', '{"files":[{"title":"First"}]}'))
    def route(method, path):
        result = next(item for item in app.routes if getattr(item, 'path', '') == path and method in item.methods)
        with pytest.raises(HTTPException) as unauthorized:
            result.dependencies[0].dependency(None)
        assert unauthorized.value.status_code == 401
        return result.endpoint
    root = '/v1/music/workspaces/{name}'
    add = route('POST', root+'/songs/{job_id}/{index}')
    remove = route('DELETE', root+'/songs/{job_id}/{index}')
    list_songs = route('GET', root+'/songs')
    lead = route('PUT', root+'/songs/{job_id}/{index}/lead')
    clear = route('DELETE', root+'/lead')
    assert add('Album', 'song-job', 0)[0]['position'] == 0
    assert list_songs('Album')[0]['title'] == 'First'
    assert lead('Album', 'song-job', 0)[0]['is_lead']
    assert not clear('Album')[0]['is_lead']
    assert remove('Album', 'song-job', 0) == []
