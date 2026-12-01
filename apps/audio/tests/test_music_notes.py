import json
import sqlite3

import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError

from server.app import create_app
from server.core import Manager, connect
from server.models import SongMetadata


def test_notes_migrate_existing_database_without_changing_metadata(tmp_path):
    database = tmp_path / 'jobs.sqlite3'
    with sqlite3.connect(database) as db:
        db.execute('CREATE TABLE music_metadata (job_id TEXT, song_index INTEGER, title TEXT, group_name TEXT, PRIMARY KEY(job_id,song_index))')
        db.execute("INSERT INTO music_metadata VALUES ('legacy',0,'Old title','Album')")
    Manager(tmp_path)
    Manager(tmp_path)  # Migration is idempotent.
    with connect(database) as db:
        row = dict(db.execute('SELECT * FROM music_metadata').fetchone())
    assert row == {'job_id': 'legacy', 'song_index': 0, 'title': 'Old title', 'group_name': 'Album', 'notes': ''}


def test_notes_api_persists_long_multiline_text_and_preserves_on_rename(tmp_path):
    # Exceeds the 100000-character cap used by other description fields.
    notes = '  创作说明 🎵\n' + '中文・日本語・English\n' * 10000 + '\n尾行  '
    # Invoke the registered route and its validation/authentication dependencies
    # directly, without starting model workers or opening local sockets.
    app = create_app(tmp_path, token='secret')
    manager = app.state.manager
    route = next(r for r in app.routes if r.path == '/v1/music/jobs/{job_id}/songs/{index}' and 'PUT' in r.methods)
    auth = route.dependant.dependencies[0].call
    with pytest.raises(HTTPException) as error:
        auth(None)
    assert error.value.status_code == 401
    auth(HTTPAuthorizationCredentials(scheme='Bearer', credentials='secret'))
    def edit(job_id, index, payload):
        return route.endpoint(job_id, index, SongMetadata.model_validate(payload))
    with connect(manager.db_path) as db:
        for job_id, request, result in [
            ('native', {'title': 'Song', 'count': 2}, {'files': [{}, {}]}),
            ('imported', {'title': 'Import', 'import_source': 'test', 'source_group': 'Album'}, {'files': []}),
        ]:
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
                       (job_id, 'music', 'succeeded', 1, 1, json.dumps(request), json.dumps(result)))
    payload = {'title': 'Song', 'group': 'Album', 'notes': notes}
    assert edit('native', 0, payload)['song_metadata']['0']['notes'] == notes
    assert manager.jobs()[0]['song_metadata']['0']['notes'] == notes
    edit('native', 1, {**payload, 'notes': '第二首'})
    # Older clients and workspace moves must never erase notes.
    renamed = edit('native', 0, {'title': 'Renamed', 'group': 'Moved'})
    assert renamed['song_metadata']['0'] == {'title': 'Renamed', 'group': 'Moved', 'notes': notes}
    assert renamed['song_metadata']['1']['notes'] == '第二首'
    assert edit('native', 0, {'title': 'Renamed', 'group': 'Moved', 'notes': None})['song_metadata']['0']['notes'] == notes
    edit('imported', 0, payload)
    imports = next(r.endpoint for r in app.routes if r.path == '/v1/music/imports' and 'GET' in r.methods)
    assert imports()[0]['song_metadata']['0']['notes'] == notes
    for value in [3, [], {}]:
        with pytest.raises(ValidationError):
            edit('native', 0, {**payload, 'notes': value})
    for job_id, index in [('native', -1), ('native', 2), ('missing', 0)]:
        with pytest.raises(HTTPException) as error:
            edit(job_id, index, payload)
        assert error.value.status_code == 404
    properties = app.openapi()['components']['schemas']['SongMetadata']['properties']
    assert 'maxLength' not in properties['notes']['anyOf'][0]
    restored = Manager(tmp_path)
    assert restored.job('native')['song_metadata']['0']['notes'] == notes
    assert restored.imported_music()[0]['song_metadata']['0']['notes'] == notes
    cleared = restored.edit_song('native', 0, 'Renamed', 'Moved', '')
    assert cleared['song_metadata']['0']['notes'] == ''
    assert cleared['song_metadata']['1']['notes'] == '第二首'
