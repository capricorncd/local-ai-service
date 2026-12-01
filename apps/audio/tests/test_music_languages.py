import json

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from server.app import create_app
from server.core import Manager, connect
from server.music_languages import SongLanguageRequest, infer_language


@pytest.mark.parametrize('text,instrumental,expected',[
    ('[Verse]\n星光照亮漫长的夜晚\n我在这里等你回来',False,'zh'),
    ('[Verse 1]\n夏の風に揺れる花\n君の声が聞こえる',False,'ja'),
    ('[Chorus]\n별빛 아래 너를 기다려\n함께 노래해',False,'ko'),
    ('[Verse]\nOne more replay\nI want to hear you say',False,'en'),
    ('This is my beautiful world\n这是我的美丽世界这是我的美丽世界',False,'mul'),
    ('[Intro]\n[Instrumental]\n[Outro]',False,'zxx'),
    ('',True,'zxx'),('',False,'und'),('123 !?',False,'und'),
])
def test_language_inference_direct(text,instrumental,expected):
    assert infer_language(text,instrumental)==expected


def test_language_backfill_all_tracks_and_manual_override_direct(tmp_path):
    app=create_app(tmp_path,token='secret')
    manager=app.state.manager
    with connect(manager.db_path) as db:
        for index in range(205):
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',(f'song-{index}','music','succeeded',index,index,json.dumps({'lyrics':'春の日差しが暖かいね'}),json.dumps({'files':[{},{}]})))
        db.execute("INSERT INTO music_song_trash VALUES ('song-0',1,'',0)")
        db.execute("INSERT INTO music_trash VALUES ('song-1','',0)")
    routes={r.path:r for r in app.routes if hasattr(r,'endpoint')}
    backfill=routes['/v1/music/languages/backfill']
    with pytest.raises(HTTPException):backfill.dependant.dependencies[0].call(None)
    result=backfill.endpoint()
    assert result=={'updated':407,'languages':{'ja':407}}
    assert manager.job('song-204')['song_languages']=={'0':'ja','1':'ja'}
    update=routes['/v1/music/jobs/{job_id}/songs/{index}/language'].endpoint
    assert update('song-204',0,SongLanguageRequest(language='zh'))=={'language':'zh','source':'manual'}
    assert backfill.endpoint()['updated']==0
    assert manager.job('song-204')['song_languages']['0']=='zh'
    assert update('song-204',0,SongLanguageRequest(language=None))=={'language':'ja','source':'lyrics'}
    for value in ['wrong','Japanese',True]:
        with pytest.raises(ValidationError):SongLanguageRequest(language=value)
    for job,index in [('song-0',1),('song-1',0),('missing',0),('song-204',-1),('song-204',2)]:
        with pytest.raises(HTTPException):update(job,index,SongLanguageRequest(language='en'))
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',('new','music','running',300,300,json.dumps({'lyrics':'I can hear your voice'}),'{}'))
    manager.update('new','succeeded',{'files':[{}]})
    assert manager.job('new')['song_languages']['0']=='en'
    restored=Manager(tmp_path) # The existing library is also backfilled at startup.
    assert restored.job('song-204')['song_languages']['0']=='ja'
    assert restored.job('new')['song_languages']['0']=='en'
