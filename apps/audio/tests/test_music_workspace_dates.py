import json

from server.app import create_app
from server.core import Manager, connect
from server.models import MusicRequest


def run_sync(coroutine):
    # These uncontended paths complete without I/O; no socket-based event loop is needed.
    try:
        coroutine.send(None)
    except StopIteration as result:
        return result.value
    finally:
        coroutine.close()
    raise AssertionError('Unexpected asynchronous I/O in direct test')


def add_song(db, job_id, created, workspace='A', *, service='music', operation='', count=1, imported=False):
    request = {'workspace': workspace, 'count': count, 'operation': operation, 'title': job_id}
    if imported:
        request['import_source'] = 'test'
        request['source_group'] = workspace
        request['source_duration'] = 60
    db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
               (job_id, service, 'succeeded', created, 999999,
                json.dumps(request), json.dumps({'files': [{'duration': 60} for _ in range(count)]})))


def dates(manager):
    with connect(manager.db_path) as db:
        return {r['name']: r['updated'] for r in db.execute('SELECT name,updated FROM music_workspaces')}


def test_workspace_dates_backfill_migration_and_follow_song_changes_direct(tmp_path):
    manager = Manager(tmp_path)
    for name in ['A', 'B', 'Empty']:
        manager.create_music_workspace(name)
    with connect(manager.db_path) as db:
        created_before = {r['name']: r['created'] for r in db.execute('SELECT name,created FROM music_workspaces')}
        # Simulate an existing database from before the updated column was added.
        db.execute('ALTER TABLE music_workspaces DROP COLUMN updated')
        add_song(db, 'old', 10)
        add_song(db, 'batch', 30, count=2)
        db.execute("INSERT INTO music_metadata (job_id,song_index,title,group_name) VALUES ('batch',1,'Second','B')")
        add_song(db, 'import', 20, imported=True)
        add_song(db, 'trashed', 900)
        db.execute("INSERT INTO music_trash VALUES ('trashed','',0)")
        add_song(db, 'deleted', 200)
        db.execute("INSERT INTO music_song_trash VALUES ('deleted',0,'',0)")
        add_song(db, 'analysis', 999, operation='analyze')
        add_song(db, 'transcript', 998, operation='transcribe')
        add_song(db, 'speech', 1000, service='asr')
        add_song(db, 'legacy', 25, workspace='Legacy')
    manager = Manager(tmp_path)
    assert dates(manager) == {'A': 30, 'B': 30, 'Empty': None, 'Legacy': 25}
    with connect(manager.db_path) as db:
        for r in db.execute('SELECT name,created FROM music_workspaces'):
            if r['name'] in created_before:
                assert r['created'] == created_before[r['name']]
    manager.edit_song('batch', 0, 'Moved', 'B')
    assert dates(manager)['A'] == 20
    assert dates(manager)['B'] == 30
    run_sync(manager.trash_music_song('import', 0))
    assert dates(manager)['A'] == 10
    with connect(manager.db_path) as db:
        add_song(db, 'new', 50, workspace='B')
    # Reconcile external/legacy writes when reading the catalog, including date corrections.
    assert next(w for w in manager.music_workspaces(details=True) if w['name'] == 'B')['updated'] == 50
    manager.edit_song('new', 0, 'Moved again', 'A')
    assert dates(manager)['A'] == 50 and dates(manager)['B'] == 30
    manager.edit_song('new', 0, 'Title and notes only', 'A', 'Note edit must not use wall-clock time')
    assert dates(manager)['A'] == 50
    manager.rename_music_workspace('A', 'Renamed')
    assert manager.music_workspace_details('Renamed')['updated'] == 50
    with connect(manager.db_path) as db:
        db.execute("INSERT INTO music_trash VALUES ('new','',0)")
    assert manager.music_workspace_details('Renamed')['updated'] == 10
    app = create_app(tmp_path, token='secret')
    routes = {r.path: r for r in app.routes if hasattr(r, 'endpoint')}
    workspace_route = next(r for r in app.routes if r.path == '/v1/music/workspaces' and 'GET' in r.methods)
    detailed = workspace_route.endpoint(details=True)
    assert next(w for w in detailed if w['name'] == 'Renamed')['updated'] == 10
    assert all(isinstance(name, str) for name in workspace_route.endpoint())
    library = routes['/mobile/api/library'].endpoint()
    mobile_dates = {w['name']: w['updated'] for w in library['workspaces']}
    assert mobile_dates == dates(app.state.manager)
    assert app.state.manager.music_workspace_details('Empty')['updated'] is None


def test_submitted_songs_update_workspace_using_creation_not_finish_time_direct(tmp_path, monkeypatch):
    manager = Manager(tmp_path)
    monkeypatch.setattr(manager, 'require', lambda name: None)
    job = run_sync(manager.submit('music', MusicRequest(workspace='New', count=2).model_dump()))
    assert dates(manager)['New'] == job['created']
    manager.update(job['id'], 'succeeded', {'files': [{}, {}]})
    assert dates(manager)['New'] == job['created']
    assert manager.music_workspace_details('New')['updated'] == job['created']


def test_desktop_workspace_lists_and_counts_direct(tmp_path, monkeypatch):
    app = create_app(tmp_path, token='test')
    manager = app.state.manager
    manager.create_music_workspace('Empty')
    with connect(manager.db_path) as db:
        add_song(db, 'batch', 10, count=2)
        db.execute("INSERT INTO music_metadata(job_id,song_index,title,group_name) VALUES ('batch',1,'Second','B')")
        add_song(db, 'import', 20, workspace='B', imported=True)
        db.execute("""UPDATE jobs SET request=json_remove(request,'$.source_duration'),
                   result='{"files":[{"path":"missing.wav"}]}' WHERE id='import'""")
        add_song(db, 'ungrouped', 30, workspace='', imported=True)
        add_song(db, 'trashed', 40, workspace='B', imported=True)
        db.execute("INSERT INTO music_song_trash VALUES ('trashed',0,'',0)")
    routes = {r.path: r.endpoint for r in app.routes if 'GET' in getattr(r, 'methods', ())}
    summary = routes['/v1/music/workspaces'](summary=True)
    assert {r['name']:r['count'] for r in summary} == {'A':1, 'B':2, 'Empty':0, '':1}
    def unexpected_probe(*args):
        raise AssertionError('Listing a workspace must not probe audio files')
    monkeypatch.setattr(manager.audio_durations, 'read', unexpected_probe)
    imports = routes['/v1/music/imports']
    assert [s['id'] for s in imports(workspace='B', metadata_only=True)] == ['import']
    assert [s['id'] for s in imports(workspace='', metadata_only=True)] == ['ungrouped']
    library = routes['/v1/music/library']
    assert [s['id'] for s in library(workspace='B')] == ['batch']
    assert library(workspace='Empty') == []
