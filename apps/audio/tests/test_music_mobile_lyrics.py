import json

import pytest
from fastapi import HTTPException

from server.app import create_app
from server.core import connect
from server.models import Config, VocalColors


def test_mobile_lyrics_projection_and_latest_timing_direct(tmp_path):
    app=create_app(tmp_path,token='secret')
    manager=app.state.manager
    original='[Verse]\nOriginal one\nOriginal two'
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',('song','music','succeeded',0,0,json.dumps({'lyrics':original,'import_source':'test'}),'{"files":[]}'))
        for language,deleted in [('zh-cn',None),('ja',None),('en',123)]:
            db.execute('INSERT INTO music_lyric_translations VALUES (?,?,?,?,?,?,?)',('song',0,language,'第一行\n第二行',1,1,deleted))
        for job_id,created,stale in [('aligned',1,False),('stale',2,True)]:
            request={'source_job_id':'song','source_audio_index':0,'source_audio_stale':stale}
            result={'files':[{'path':str(tmp_path/'private.json')}],'karaoke':{'lines':[{'text':'Original one','start_ms':1000,'end_ms':2000,'words':[{'text':'Original one','start_ms':1000,'end_ms':2000,'private_path':'never expose'},{'text':'?','start_ms':False,'end_ms':True}]},{'text':'Original two','start_ms':3000,'end_ms':4000,'private_path':'never expose','vocal_parts':['female','chorus','private']},{'text':'Unknown','start_ms':False,'end_ms':True}]}}
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',(job_id,'lyrics','succeeded',created,created,json.dumps(request),json.dumps(result)))
    route=next(r for r in app.routes if r.path=='/mobile/api/songs/{job_id}/{index}/lyrics')
    with pytest.raises(HTTPException) as error:route.dependant.dependencies[0].call(None)
    assert error.value.status_code==401
    data=route.endpoint('song',0)
    assert data['lyrics']==original
    assert [t['language'] for t in data['translations']]==['ja','zh-cn']
    assert data['lines'][0]=={'text':'Original one','start_ms':1000,'end_ms':2000,'words':[{'text':'Original one','start_ms':1000,'end_ms':2000},{'text':'?','start_ms':None,'end_ms':None}]}
    assert data['lines'][1]['vocal_parts']==['female','chorus']
    assert data['vocal_colors']==VocalColors().model_dump()
    assert data['lines'][2]['start_ms'] is None
    assert 'private' not in json.dumps(data)
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',('pending','lyrics','queued',3,3,json.dumps({'source_job_id':'song','source_audio_index':0}),'{}'))
    assert route.endpoint('song',0)['lines']==[]
    assert route.endpoint('song',0)['lyrics']==original
    for job,index in [('song',1),('song',-1),('missing',0),('aligned',0)]:
        with pytest.raises(HTTPException) as error:route.endpoint(job,index)
        assert error.value.status_code==404
    with connect(manager.db_path) as db:db.execute('INSERT INTO music_song_trash VALUES (?,?,?,?)',('song',0,'',0))
    with pytest.raises(HTTPException):route.endpoint('song',0)


def test_shared_vocal_colors_survive_restart_and_legacy_config_save(tmp_path):
    app = create_app(tmp_path, token='secret')
    manager = app.state.manager
    legacy_config = manager.config.model_dump(exclude={'vocal_colors'})
    put_colors = next(r.endpoint for r in app.routes if r.path == '/v1/config/vocal-colors')
    put_config = next(r.endpoint for r in app.routes if r.path == '/v1/config' and 'PUT' in r.methods)
    colors = VocalColors(male='#08577e', female='#c2495b')
    with pytest.raises(StopIteration) as saved:
        put_colors(colors).send(None)
    assert saved.value.value == colors
    assert manager.config.model_dump(exclude={'vocal_colors'}) == legacy_config
    with pytest.raises(StopIteration):
        put_config(Config.model_validate(legacy_config)).send(None)
    assert create_app(tmp_path, token='secret').state.manager.config.vocal_colors == colors
    with pytest.raises(ValueError):
        VocalColors(male='transparent')
