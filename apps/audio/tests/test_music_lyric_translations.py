"""Exercise the real synchronous routes without starting model workers or sockets."""
import json

import pytest
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError

from server.app import create_app
from server.core import connect
from server.music_lyric_translations import NewTranslation, TranslationText


def seed(manager):
    with connect(manager.db_path) as db:
        for job_id, service, status, request, files in [
            ('song', 'music', 'succeeded', {'lyrics': '[Verse]\nOriginal lyrics', 'count': 2}, [{}, {}]),
            ('other', 'music', 'succeeded', {'lyrics': 'Another song'}, [{}]),
            ('import', 'music', 'succeeded', {'import_source': 'archive-library', 'lyrics': 'Imported lyrics'}, []),
            ('pending', 'music', 'queued', {}, [{}]),
            ('speech', 'tts', 'succeeded', {}, [{}]),
            ('no-songs', 'music', 'succeeded', {}, []),
        ]:
            db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,NULL)',
                       (job_id, service, status, 0, 0, json.dumps(request), json.dumps({'files': files})))


def endpoints(app):
    return {method: route.endpoint for route in app.routes
            if '/lyric-translations' in getattr(route, 'path', '')
            for method in route.methods}


@pytest.fixture
def store(tmp_path):
    app = create_app(tmp_path / 'app', token='secret')
    seed(app.state.manager)
    return app.state.manager, endpoints(app)


def test_translations_crud_unique_language_and_restart(store):
    manager, routes = store
    assert routes['GET']('song', 0) == {'translations': []}
    original = manager.job('song')
    text = '[Verse]\n第一行翻译\n\n[Chorus]\n第二行翻译'
    saved = routes['POST']('song', 0, NewTranslation(language='ZH_CN', lyrics=text))
    assert saved['language'] == 'zh-cn'
    assert saved['lyrics'] == text
    with pytest.raises(HTTPException) as duplicate:
        routes['POST']('song', 0, NewTranslation(language='zh-CN', lyrics='replacement'))
    assert duplicate.value.status_code == 409
    routes['POST']('song', 0, NewTranslation(language='ja', lyrics='日本語の歌詞'))
    assert [item['language'] for item in routes['GET']('song', 0)['translations']] == ['zh-cn', 'ja']
    assert routes['GET']('song', 1) == {'translations': []}
    assert routes['GET']('other', 0) == {'translations': []}
    sibling = routes['POST']('song', 1, NewTranslation(language='zh-cn', lyrics='Another track'))
    assert sibling['lyrics'] == 'Another track'
    routes['POST']('import', 0, NewTranslation(language='en', lyrics='No audio needed'))
    updated = routes['PUT']('song', 0, 'ZH-cn', TranslationText(lyrics='  新翻译\n保留换行  '))
    assert updated['created'] == saved['created']
    assert updated['updated'] >= saved['updated']
    assert updated['lyrics'] == '  新翻译\n保留换行  '
    assert routes['DELETE']('song', 0, 'JA')['deleted'] is True
    with pytest.raises(HTTPException) as missing:
        routes['DELETE']('song', 0, 'ja')
    assert missing.value.status_code == 404
    with connect(manager.db_path) as db:
        stored = db.execute('SELECT lyrics,deleted_at FROM music_lyric_translations WHERE job_id=? AND song_index=? AND language=?', ('song', 0, 'ja')).fetchone()
        assert stored['lyrics'] and stored['deleted_at'] is not None
    assert [item['language'] for item in routes['GET']('song', 0)['translations']] == ['zh-cn']
    with pytest.raises(HTTPException) as missing:
        routes['PUT']('song', 0, 'ja', TranslationText(lyrics='missing'))
    assert missing.value.status_code == 404
    # Translation edits must leave generation requests and results untouched.
    assert manager.job('song') == original
    restored = endpoints(create_app(manager.home, token='secret'))
    rows = restored['GET']('song', 0)['translations']
    assert len(rows) == 1
    assert rows[0]['lyrics'] == '  新翻译\n保留换行  '
    assert restored['GET']('song', 1)['translations'][0]['lyrics'] == 'Another track'
    assert restored['GET']('import', 0)['translations'][0]['lyrics'] == 'No audio needed'
    restored['DELETE']('song', 0, 'zh-CN')
    assert restored['GET']('song', 0) == {'translations': []}
    revived = restored['POST']('song', 0, NewTranslation(language='zh-cn', lyrics='Restored translation'))
    assert revived['lyrics'] == 'Restored translation'
    assert restored['GET']('song', 0)['translations'][0]['lyrics'] == 'Restored translation'
    with connect(manager.db_path) as db:
        assert db.execute('SELECT COUNT(*) FROM music_lyric_translations WHERE job_id=? AND song_index=?', ('song', 0)).fetchone()[0] == 2


@pytest.mark.parametrize('payload', [
    {'language': 'zh-cn', 'lyrics': ''},
    {'language': 'zh-cn', 'lyrics': ' \n\t'},
    {'language': 'zh-cn', 'lyrics': 'x' * 20001},
    {'language': '', 'lyrics': 'text'},
    {'language': '中文', 'lyrics': 'text'},
    {'language': '../en', 'lyrics': 'text'},
    {'language': 'en-@', 'lyrics': 'text'},
    {'language': 'en', 'lyrics': 'text', 'extra': True},
])
def test_translation_validation(payload):
    with pytest.raises(ValidationError):
        NewTranslation.model_validate(payload)
    if payload.get('language') == 'zh-cn':
        with pytest.raises(ValidationError):
            TranslationText(lyrics=payload['lyrics'])


def test_missing_unfinished_and_deleted_songs_are_unavailable(store):
    manager, routes = store
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO music_song_trash VALUES (?,?,?,?)', ('song', 1, '', 0))
        db.execute('INSERT INTO music_trash VALUES (?,?,?)', ('other', '', 0))
    for job, index in [('song', -1), ('song', 2), ('song', 1), ('import', 1),
                       ('pending', 0), ('speech', 0), ('no-songs', 0), ('missing', 0), ('other', 0)]:
        for method, args in [
            ('GET', ()),
            ('POST', (NewTranslation(language='en', lyrics='text'),)),
            ('PUT', ('en', TranslationText(lyrics='text'))),
            ('DELETE', ('en',)),
        ]:
            with pytest.raises(HTTPException) as missing:
                routes[method](job, index, *args)
            assert missing.value.status_code == 404


def test_all_translation_routes_require_bearer_auth(store):
    manager, _ = store
    app = create_app(manager.home, token='secret')
    routes = [route for route in app.routes if '/lyric-translations' in getattr(route, 'path', '')]
    assert len(routes) == 4
    for route in routes:
        assert len(route.dependencies) == 1
        auth = route.dependencies[0].dependency
        for credentials in [None, HTTPAuthorizationCredentials(scheme='Bearer', credentials='wrong')]:
            with pytest.raises(HTTPException) as unauthorized:
                auth(credentials)
            assert unauthorized.value.status_code == 401
        assert auth(HTTPAuthorizationCredentials(scheme='Bearer', credentials='secret')) is None


def test_translation_openapi_documents_create_and_update(store):
    manager, _ = store
    schema = create_app(manager.home, token='secret').openapi()
    route = '/v1/music/jobs/{job_id}/songs/{index}/lyric-translations'
    post = schema['paths'][route]['post']
    put = schema['paths'][route + '/{language}']['put']
    assert post['summary'] == 'Add a lyric translation'
    assert put['summary'] == 'Update a lyric translation'
    assert '201' in post['responses'] and '409' in post['responses']
    for operation, fields in [(post, {'language', 'lyrics'}), (put, {'lyrics'})]:
        assert operation['security'] == [{'HTTPBearer': []}]
        reference = operation['requestBody']['content']['application/json']['schema']['$ref']
        model = schema['components']['schemas'][reference.rsplit('/', 1)[-1]]
        assert set(model['required']) == fields
    assert schema['paths'][route]['get']['responses']['200']['content']['application/json']['schema']['$ref'].endswith('/LyricTranslationList')
