"""Per-song lyric translations, independent of generation prompts and timing."""
import re
import time

from fastapi import HTTPException
from pydantic import Field, field_validator

from .core import connect
from .models import StrictModel


def normalize_language(value):
    value = value.strip().replace('_', '-').lower()
    if len(value) > 35 or not re.fullmatch(r'[a-z]{2,8}(?:-[a-z0-9]{1,8})*', value):
        raise ValueError('请选择有效的翻译语言')
    return value


class TranslationText(StrictModel):
    lyrics: str = Field(min_length=1, max_length=20000)

    @field_validator('lyrics')
    @classmethod
    def nonempty_lyrics(cls, value):
        if not value.strip():
            raise ValueError('翻译歌词不能为空')
        return value


class NewTranslation(TranslationText):
    language: str = Field(min_length=2, max_length=35)

    @field_validator('language')
    @classmethod
    def valid_language(cls, value):
        return normalize_language(value)


class LyricTranslation(NewTranslation):
    created: float
    updated: float


class LyricTranslationList(StrictModel):
    translations: list[LyricTranslation]


class DeletedTranslation(StrictModel):
    deleted: bool
    language: str


def register_lyric_translations(app, manager, secured):
    route = '/v1/music/jobs/{job_id}/songs/{index}/lyric-translations'

    def require_song(job_id, index):
        song = manager.job(job_id)
        count = len((song.get('result') or {}).get('files', []))
        if not count and song['request'].get('import_source'):
            count = 1
        if (song['service'] != 'music' or song['status'] != 'succeeded'
                or not 0 <= index < count or index in song.get('deleted_indices', [])):
            raise HTTPException(404, '歌曲不存在或尚未完成')

    def language_key(language):
        try:
            return normalize_language(language)
        except ValueError as error:
            raise HTTPException(422, str(error)) from error

    @app.get(route, dependencies=secured, tags=['Music lyric translations'], summary='List lyric translations', response_model=LyricTranslationList)
    def list_translations(job_id: str, index: int):
        require_song(job_id, index)
        with connect(manager.db_path) as db:
            rows = db.execute('SELECT language,lyrics,created,updated FROM music_lyric_translations WHERE job_id=? AND song_index=? AND deleted_at IS NULL ORDER BY created,language', (job_id, index))
            return {'translations': [dict(row) for row in rows]}

    @app.post(route, dependencies=secured, status_code=201, tags=['Music lyric translations'], summary='Add a lyric translation', response_model=LyricTranslation,
              responses={404: {'description': 'Song not found'}, 409: {'description': 'This language already has a translation'}})
    def add_translation(job_id: str, index: int, translation: NewTranslation):
        require_song(job_id, index)
        now = time.time()
        with connect(manager.db_path) as db:
            row = db.execute('''INSERT INTO music_lyric_translations (job_id,song_index,language,lyrics,created,updated,deleted_at)
                VALUES (?,?,?,?,?,?,NULL)
                ON CONFLICT(job_id,song_index,language) DO UPDATE SET
                    lyrics=excluded.lyrics, updated=excluded.updated, deleted_at=NULL
                WHERE music_lyric_translations.deleted_at IS NOT NULL
                RETURNING language,lyrics,created,updated''',
                (job_id, index, translation.language, translation.lyrics, now, now)).fetchone()
            if row is None:
                raise HTTPException(409, 'This language already has a translation')
        return dict(row)

    @app.put(route + '/{language}', dependencies=secured, tags=['Music lyric translations'], summary='Update a lyric translation', response_model=LyricTranslation,
             responses={404: {'description': 'Song or translation not found'}})
    def edit_translation(job_id: str, index: int, language: str, translation: TranslationText):
        require_song(job_id, index)
        language = language_key(language)
        with connect(manager.db_path) as db:
            # A single statement returns the committed row without a read/write race.
            row = db.execute('UPDATE music_lyric_translations SET lyrics=?,updated=? WHERE job_id=? AND song_index=? AND language=? AND deleted_at IS NULL RETURNING language,lyrics,created,updated',
                             (translation.lyrics, time.time(), job_id, index, language)).fetchone()
            if not row:
                raise HTTPException(404, '歌词翻译不存在')
        return dict(row)

    @app.delete(route + '/{language}', dependencies=secured, tags=['Music lyric translations'], summary='Hide a lyric translation', response_model=DeletedTranslation,
                responses={404: {'description': 'Song or translation not found'}})
    def delete_translation(job_id: str, index: int, language: str):
        require_song(job_id, index)
        language = language_key(language)
        with connect(manager.db_path) as db:
            deleted = db.execute('UPDATE music_lyric_translations SET deleted_at=? WHERE job_id=? AND song_index=? AND language=? AND deleted_at IS NULL', (time.time(), job_id, index, language)).rowcount
            if not deleted:
                raise HTTPException(404, '歌词翻译不存在')
        return {'deleted': True, 'language': language}
