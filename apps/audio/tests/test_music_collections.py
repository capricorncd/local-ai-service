import json
import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from server.app import create_app
from server.core import Manager,connect
from server.music_collections import CollectionAnnotation


def test_collection_marks_are_independent_and_follow_rename_direct(tmp_path):
    app=create_app(tmp_path,token='secret');manager=app.state.manager
    manager.create_music_workspace('Workspace');manager.create_music_workspace('Empty')
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',('song','music','succeeded',1,1,json.dumps({'workspace':'Workspace'}),json.dumps({'files':[{},{}]})))
    manager.set_music_album_song('Workspace','song',0,included=True)
    routes={r.path:r for r in app.routes if hasattr(r,'endpoint')}
    marks=routes['/v1/music/collections/{kind}/annotation']
    with pytest.raises(HTTPException):marks.dependant.dependencies[0].call(None)
    patch=marks.endpoint
    assert patch('workspace',CollectionAnnotation(name='Workspace',rating=5))=={'rating':5,'favorite':False}
    assert patch('workspace',CollectionAnnotation(name='Workspace',favorite=True))=={'rating':5,'favorite':True}
    assert patch('album',CollectionAnnotation(name='Workspace',rating=2,favorite=False))=={'rating':2,'favorite':False}
    assert manager.job('song')['song_annotations']=={}
    library=routes['/mobile/api/library'].endpoint()
    w=next(w for w in library['workspaces'] if w['name']=='Workspace')
    a=next(a for a in library['albums'] if a['name']=='Workspace')
    assert (w['count'],w['rating'],w['favorite'])==(2,5,True)
    assert (a['count'],a['rating'],a['favorite'])==(1,2,False)
    assert [a['name'] for a in library['albums']]==['Workspace']
    catalog=routes['/v1/music/albums'].endpoint()
    assert catalog[0]['count']==1 and catalog[0]['rating']==2
    assert patch('workspace',CollectionAnnotation(name='Workspace',rating=0))=={'rating':0,'favorite':True}
    assert patch('workspace',CollectionAnnotation(name='Workspace',favorite=False))=={'rating':0,'favorite':False}
    manager.rename_music_workspace('Workspace','Renamed')
    values=routes['/v1/music/collections/annotations'].endpoint()['annotations']
    assert {v['name'] for v in values}=={'Renamed'}
    assert next(v for v in values if v['kind']=='album')['rating']==2
    Manager(tmp_path)
    assert routes['/v1/music/collections/annotations'].endpoint()['annotations']==values
    for value in [{'rating':6},{'rating':True},{'favorite':'false'}]:
        with pytest.raises(ValidationError):CollectionAnnotation(name='Renamed',**value)
    for name in ['missing','']:
        with pytest.raises(HTTPException):patch('album',CollectionAnnotation(name=name,rating=1))
    with pytest.raises(HTTPException):patch('workspace',CollectionAnnotation(name='Renamed'))
    assert patch('workspace',CollectionAnnotation(name='',favorite=True))['favorite'] is True
    manager.edit_song('song',0,'Moved','Elsewhere')
    assert routes['/v1/music/albums'].endpoint()[0]['count']==0 # Marked albums remain available, even when emptied.
    patch('album',CollectionAnnotation(name='Renamed',rating=0))
    assert not routes['/v1/music/albums'].endpoint()


def test_complete_generated_library_is_not_limited_to_recent_jobs_direct(tmp_path):
    app=create_app(tmp_path,token='secret');manager=app.state.manager
    with connect(manager.db_path) as db:
        for index in range(205):
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',(f'song-{index}','music','succeeded',index,index,'{}','{"files":[{}]}'))
        db.execute("INSERT INTO jobs VALUES ('import','music','succeeded',1,1,'{\"import_source\":\"test\",\"title\":\"import\"}','{\"files\":[]}',NULL)")
        db.execute("INSERT INTO music_trash VALUES ('song-0','',0)")
    route=next(r for r in app.routes if r.path=='/v1/music/library')
    with pytest.raises(HTTPException):route.dependant.dependencies[0].call(None)
    songs=route.endpoint()
    assert len(songs)==204
    assert songs[0]['id']=='song-204' and songs[-1]['id']=='song-1'
