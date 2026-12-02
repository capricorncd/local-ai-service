from copy import deepcopy
import json
import wave

import pytest
from fastapi import HTTPException

from server.app import create_app
from server.core import connect
from server.lyrics_worker import exports, timeline
from server.music_lyric_text import LyricTextEdit, digest
from server.music_playback_versions import PlaybackDefault
from server.models import LyricsBatchRealignRequest, LyricsLineRealignRequest


def route(app, method, path):
    return next(r.endpoint for r in app.routes if getattr(r, 'path', '') == path and method in r.methods)


def put_job(db, job_id, service, request, result):
    db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
               (job_id, service, 'succeeded', 1, 1, json.dumps(request), json.dumps(result)))


def test_existing_lyrics_use_selected_audio_for_preview_alignment_and_save(tmp_path, monkeypatch):
    app = create_app(tmp_path/'app', token='test')
    manager = app.state.manager
    primary, alternate = tmp_path/'original.wav', tmp_path/'vocals.wav'
    for path, seconds in [(primary, 3), (alternate, 8)]:
        with wave.open(str(path), 'wb') as out:
            out.setparams((1, 1, 8000, 0, 'NONE', ''))
            out.writeframes(bytes(8000 * seconds))
    music_request = {'import_source':'local-files','source_root':str(tmp_path),
                     'source_files':[{'path':alternate.name}], 'lyrics':'Hello'}
    karaoke = timeline([{'words':[{'word':'Hello','start':1,'end':2}]}], 'en', 3, True)
    with connect(manager.db_path) as db:
        put_job(db,'song','music',music_request,{'files':[{'path':str(primary),'duration':3}]})
        put_job(db,'aligned','lyrics',{'source_job_id':'song','source_audio_index':0,'input_path':str(primary)},
                {'files':exports(karaoke,tmp_path)+[{'path':str(primary),'kind':'audio'}],'karaoke':karaoke})
    song = '/v1/music/jobs/{job_id}/songs/{index}'
    versions = route(app,'GET',song+'/playback-versions')('song',0)
    alternate_id = next(v['id'] for v in versions['versions'] if v['name']==alternate.name)
    route(app,'PUT',song+'/playback-versions/default')('song',0,PlaybackDefault(version=alternate_id))
    primary.unlink()
    existing = route(app,'GET',song+'/lyrics')('song',0)['job']
    assert existing['id']=='aligned' and existing['result']['karaoke']==karaoke
    preview = route(app,'POST','/v1/playback')({'source':'/v1/music/jobs/song/songs/0/playback-versions/default',
                                               'include_duration':True})
    assert preview['duration_ms']==8000
    assert str(route(app,'GET','/v1/playback/{ticket}')(preview['url'].split('/')[-1]).path)==str(alternate)
    calls = []
    async def submit(service, params):
        calls.append(params)
        return {'id':'task','status':'queued'}
    monkeypatch.setattr(manager, 'submit', submit)
    async def exercise():
        bounds = {'start_ms':5000,'end_ms':7000}
        await route(app,'POST','/v1/lyrics/jobs/{job_id}/lines/{index}/realign')(
            'aligned',0,LyricsLineRealignRequest(**bounds))
        await route(app,'POST','/v1/lyrics/jobs/{job_id}/lines/realign')(
            'aligned',LyricsBatchRealignRequest(lines=[{'line_index':0,**bounds}]))
        draft=deepcopy(karaoke)
        draft['lines'][0].update(bounds)
        draft['lines'][0]['words'][0].update(bounds)
        saved=await route(app,'PUT','/v1/lyrics/jobs/{job_id}/timing')('aligned',draft)
        assert saved['result']['karaoke']['duration_ms']==8000
        assert saved['result']['karaoke']['lines'][0]['end_ms']==7000
        await route(app,'POST',song+'/lyrics')('song',0)
        assert [p['input_path'] for p in calls]==[str(alternate)] * 3
        with wave.open(str(primary),'wb') as out:
            out.setparams((1,1,8000,0,'NONE',''))
            out.writeframes(bytes(8000 * 3))
        route(app,'PUT',song+'/playback-versions/default')('song',0,PlaybackDefault(version='primary'))
        draft['lines'][0]['words'][0].update(start_ms=None,end_ms=None)
        with pytest.raises(HTTPException,match='第 1 行') as failed:
            await route(app,'PUT','/v1/lyrics/jobs/{job_id}/timing')('aligned',draft)
        assert failed.value.status_code==422
        assert manager.job('aligned')['result']['karaoke']['lines'][0]['end_ms']==7000
    with pytest.raises(StopIteration):
        exercise().send(None)


def test_edit_text_and_timing_in_both_directions(tmp_path):
    app = create_app(tmp_path/'app', token='test')
    raw = '[Verse]\r\n[00:01.00]Hello\r\n\r\nAgain'
    original = timeline([{'words': [{'word': 'Hello', 'start': 1, 'end': 3}]},
                         {'words': [{'word': 'Again', 'start': 5, 'end': 7}]}], 'en', 9, True)
    original['lines'][0].update(vocal_parts=['female'], vocal_note='清唱')
    with connect(app.state.manager.db_path) as db:
        put_job(db, 'song', 'music', {'lyrics': raw}, {'files': [{'path':str(tmp_path/f'{i}.wav')} for i in range(2)]})
        put_job(db, 'aligned', 'lyrics', {'source_job_id':'song','source_audio_index':1},
                {'karaoke':original,'files':exports(original,tmp_path)})
    path = '/v1/music/jobs/{job_id}/songs/{index}/lyrics/text'
    get = route(app, 'GET', path)
    put = route(app, 'PUT', path)
    timing = route(app, 'PUT', '/v1/lyrics/jobs/{job_id}/timing')

    async def run():
        draft = deepcopy(original)
        draft['lines'][0].update(text='你好', edit_from_text='Hello')
        draft['lines'][0]['words'][0]['text'] = '你好'
        result = await timing('aligned', draft)
        line = result['result']['karaoke']['lines'][0]
        assert (line['start_ms'],line['end_ms'],line['vocal_note']) == (1000,3000,'清唱')
        assert 'edit_from_text' not in line
        text = get('song',1)
        assert text['lyrics'] == raw.replace('Hello','你好')
        assert get('song',0)['lyrics'] == raw
        revised = text['lyrics'].replace('你好','您好') + '\r\nNew line'
        await put('song',1,LyricTextEdit(lyrics=revised, recording_only=True, expected_lyrics_sha256=text['sha256']))
        actual = json.loads((tmp_path/'karaoke.json').read_text('utf-8'))['lines']
        assert actual[1] == result['result']['karaoke']['lines'][1]
        assert actual[0]['text'] == '您好' and actual[0]['vocal_parts'] == ['female']
        assert actual[2]['text'] == 'New line' and actual[2]['start_ms'] is None
        assert get('song',0)['lyrics'] == raw and get('song',1)['lyrics'] == revised
        assert '您好' in (tmp_path/'karaoke.srt').read_text('utf8')
        with pytest.raises(HTTPException) as conflict:
            await put('song',1,LyricTextEdit(lyrics='stale',recording_only=True,expected_lyrics_sha256=digest(raw)))
        assert conflict.value.status_code == 409
        with pytest.raises(HTTPException):
            await timing('aligned',draft)
        assert get('song',1)['lyrics'] == revised

    with pytest.raises(StopIteration):
        run().send(None)


def test_desktop_versions_refresh_rename_default_and_scope(tmp_path):
    app = create_app(tmp_path/'app', token='test')
    folder = tmp_path/'album'/'song'
    folder.mkdir(parents=True)
    main, alternate = folder/'mix.wav', folder/'mix.mp3'
    main.write_bytes(b'wav'); alternate.write_bytes(b'mp3')
    (folder/'lyrics.txt').write_text('words')
    other = folder/'different-song.wav'
    other.write_bytes(b'other')
    stem = tmp_path/'vocal.wav'
    stem.write_bytes(b'stem')
    files = [{'path':str(main),'duration':3}]
    with connect(app.state.manager.db_path) as db:
        put_job(db,'song','music',{'import_source':'local-files','source_root':str(folder.parent),
                'source_files':[{'path':'song/mix.wav'},{'path':'song/mix.mp3'}]}, {'files':files})
        put_job(db,'other','music',{}, {'files':[{'path':str(other)}]})
        put_job(db,'stem','music',{'operation':'separate','source_audio_index':0,'source_job_id':'song'},
                {'files':[{'path':str(stem)}]})
    path = '/v1/music/jobs/{job_id}/songs/{index}/playback-versions'
    get, refresh = route(app,'GET',path), route(app,'POST',path+'/refresh')
    choose = route(app,'PUT',path+'/default')
    ticket = route(app,'POST','/v1/playback')
    stream = route(app,'GET','/v1/playback/{ticket}')
    current = get('song',0)
    assert {v['name'] for v in current['versions']} == {'mix.wav','mix.mp3','vocal.wav'}
    assert current['default'] == 'primary'
    mp3 = next(v['id'] for v in current['versions'] if v['name']=='mix.mp3')
    choose('song',0,PlaybackDefault(version=mp3))
    renamed = folder/'release.mp3'
    alternate.rename(renamed)
    (folder/'piano.wav').write_bytes(b'keys')
    updated = refresh('song',0)
    assert {v['name'] for v in updated['versions']} == {'mix.wav','release.mp3','piano.wav','vocal.wav'}
    assert updated['default'] == mp3 and get('song',0) == updated
    vocal = next(v['id'] for v in updated['versions'] if v['name']=='vocal.wav')
    for source,path in [({'source':'/v1/jobs/song/files/0','song_default':True},renamed),
                        ({'source':'/v1/jobs/song/files/0'},main),
                        ({'source':'/v1/music/jobs/song/songs/0/playback-versions/'+vocal},stem)]:
        url = ticket(source)['url']
        assert str(stream(url.rsplit('/',1)[1]).path) == str(path)
    choose('song',0,PlaybackDefault(version='primary'))
    main.rename(folder/'Z new mix.wav')
    rescanned = refresh('song',0)
    assert rescanned['default'] == 'primary'
    assert next(v['name'] for v in rescanned['versions'] if v['id']=='primary') == 'Z new mix.wav'
    with pytest.raises(HTTPException):
        choose('other',0,PlaybackDefault(version=mp3))
