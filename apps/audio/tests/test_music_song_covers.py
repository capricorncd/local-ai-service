import base64
import json

import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials

from server.app import create_app
from server.core import Manager, connect
from server.models import MusicWorkspaceDetailsRequest
from server.music_song_covers import NewSongCover, SongCoverSelection

PNG = base64.b64decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGPoygj8DwAFBgJDZOIdAQAAAABJRU5ErkJggg==')


def test_song_cover_versions_and_album_fallback_direct(tmp_path):
    app = create_app(tmp_path, token='secret')
    manager = app.state.manager
    with connect(manager.db_path) as db:
        for job_id in ['one','two']:
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)', (job_id,'music','succeeded',1,1,json.dumps({'title':job_id,'workspace':'Album'}),json.dumps({'files':[{},{}]})))
    manager.create_music_workspace('Album')
    manager.update_music_workspace_details('Album',MusicWorkspaceDetailsRequest(title='Album',cover_base64=base64.b64encode(PNG).decode(),cover_mime='image/png'))
    routes={(r.path,method):r for r in app.routes if hasattr(r,'endpoint') for method in r.methods}
    base='/v1/music/jobs/{job_id}/songs/{index}/covers'
    listing=routes[base,'GET'].endpoint
    upload=routes[base,'POST'].endpoint
    choose=routes[base+'/selection','PUT'].endpoint
    read=routes[base+'/{cover_id}','GET'].endpoint
    remove=routes[base+'/{cover_id}','DELETE'].endpoint
    mobile=routes['/mobile/api/songs/{job_id}/{index}/cover','GET'].endpoint
    with pytest.raises(HTTPException):routes[base,'POST'].dependant.dependencies[0].call(None)
    routes[base,'POST'].dependant.dependencies[0].call(HTTPAuthorizationCredentials(scheme='Bearer',credentials='secret'))
    assert listing('one',0)['effective_source']=='album'
    assert mobile('one',0).body==PNG
    first=upload('one',0,NewSongCover(name='First',cover_base64=base64.b64encode(PNG).decode(),cover_mime='image/png'))['id']
    # The original bytes, including any embedded image metadata, are never re-encoded.
    second_bytes=PNG+b'original-metadata-preserved'
    second=upload('one',0,NewSongCover(name='Second',cover_base64=base64.b64encode(second_bytes).decode(),cover_mime='image/png'))['id']
    assert listing('one',0)['effective_source']=='album'  # Uploading does not silently select.
    assert len(listing('one',0)['covers'])==2
    assert choose('one',0,SongCoverSelection(cover_id=first))['selected_id']==first
    assert choose('one',0,SongCoverSelection(cover_id=second))['selected_id']==second
    assert mobile('one',0).body==second_bytes
    assert base64.b64decode(read('one',0,second)['cover'].split(',')[1])==second_bytes
    for job,index in [('one',1),('two',0)]:
        with pytest.raises(HTTPException):choose(job,index,SongCoverSelection(cover_id=second))
    assert listing('one',0)['selected_id']==second  # Invalid selection rolls back.
    assert choose('one',0,SongCoverSelection(cover_id=None))['effective_source']=='album'
    assert mobile('one',0).body==PNG
    choose('one',0,SongCoverSelection(cover_id=second))
    assert remove('one',0,second)['effective_source']=='album'
    with connect(manager.db_path) as db:
        row=db.execute('SELECT image,deleted_at FROM music_song_covers WHERE id=?',(second,)).fetchone()
        assert row['image']==second_bytes and row['deleted_at'] is not None
    assert len(listing('one',0)['covers'])==1
    with pytest.raises(HTTPException):read('one',0,second)
    choose('one',0,SongCoverSelection(cover_id=first))
    assert Manager(tmp_path).db_path==manager.db_path
    assert listing('one',0)['selected_id']==first
    for payload,status in [({'cover_base64':'bad!','cover_mime':'image/png'},422),({'cover_base64':base64.b64encode(b'not png').decode(),'cover_mime':'image/png'},415),({'cover_base64':'','cover_mime':'image/png'},413)]:
        with pytest.raises(HTTPException) as error:upload('one',0,NewSongCover(**payload))
        assert error.value.status_code==status
    manager.edit_song('one',0,'Moved','Elsewhere')
    assert mobile('one',0).body==PNG  # Selected song artwork survives workspace moves.
    choose('one',0,SongCoverSelection(cover_id=None))
    assert listing('one',0)['effective_source']=='none'
    with pytest.raises(HTTPException):mobile('one',0)
    with connect(manager.db_path) as db:db.execute('INSERT INTO music_song_trash VALUES (?,?,?,?)',('one',0,'',0))
    with pytest.raises(HTTPException):listing('one',0)
