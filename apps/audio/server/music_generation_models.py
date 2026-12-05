import re

from fastapi import HTTPException
from pydantic import Field

from .core import connect
from .models import StrictModel
from .music_song_covers import require_song


DEFAULT_MODELS = ('SUNO v4.5', 'SUNO v4.5+', 'SUNO v5', 'SUNO v5.5', 'SUNO v6', 'YuE', 'YuE2', '妙音')


def normalize_model_version(name: str) -> str:
    return re.sub(r'V(?=[0-9])', 'v', name)


class ModelName(StrictModel):
    name: str = Field(min_length=1, max_length=300)


class SongModel(StrictModel):
    model_id: int | None = Field(..., gt=0)


def init_generation_models(db):
    db.execute('''CREATE TABLE IF NOT EXISTS music_generation_models (
        id INTEGER PRIMARY KEY, source_name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE)''')
    db.execute('''CREATE TABLE IF NOT EXISTS music_song_models (
        job_id TEXT NOT NULL, song_index INTEGER NOT NULL, model_id INTEGER NOT NULL,
        PRIMARY KEY(job_id, song_index))''')
    db.executemany('INSERT OR IGNORE INTO music_generation_models(source_name,name) VALUES (?,?)',
                   [(name, name) for name in DEFAULT_MODELS])


def model_by_name(db, name):
    return db.execute('SELECT id,name FROM music_generation_models WHERE source_name=? OR name=?',
                      (name, name)).fetchone()


def imported_model(db, name, origin):
    name = normalize_model_version(name.strip()) if isinstance(name, str) else ''
    if not name or name.lower() == 'imported audio':
        return None
    if isinstance(origin, str) and origin.endswith('-library') and name.lower() == origin.lower().replace('-', ' '):
        return None
    model = model_by_name(db, name)
    if model is None:
        db.execute('INSERT INTO music_generation_models(source_name,name) VALUES (?,?)', (name, name))
        model = model_by_name(db, name)
    return model


def assigned_model(db, job_id, index):
    return db.execute('''SELECT m.id,m.name FROM music_song_models s
        JOIN music_generation_models m ON m.id=s.model_id WHERE s.job_id=? AND s.song_index=?''',
                      (job_id, index)).fetchone()


def original_model(db, job):
    request = job['request']
    if request.get('operation') == 'separate':
        source_id = request.get('source_job_id')
        source_index = request.get('source_audio_index') or 0
        assigned = assigned_model(db, source_id, source_index)
        if assigned is not None:
            return assigned
        row = db.execute("SELECT json_extract(result,'$.model'),json_extract(request,'$.import_source') FROM jobs WHERE id=? AND service='music'",
                         (source_id,)).fetchone()
        return imported_model(db, *row) if row else None
    return imported_model(db, (job.get('result') or {}).get('model'), request.get('import_source'))


def catalog(db):
    return [{'id': row['id'], 'name': normalize_model_version(row['name'])}
            for row in db.execute('SELECT id,name FROM music_generation_models ORDER BY name COLLATE NOCASE')]


def song_selection(db, job, index):
    original = original_model(db, job)
    selected = assigned_model(db, job['id'], index) or original
    return {'models': catalog(db), 'model_id': selected['id'] if selected else None,
            'original_id': original['id'] if original else None}


def snapshot_model(db_path, job, index):
    with connect(db_path) as db:
        db.execute('BEGIN IMMEDIATE')
        model = assigned_model(db, job['id'], index) or original_model(db, job)
        return normalize_model_version(model['name']) if model else None


def register_generation_models(app, manager, secured):
    presets = '/v1/music/generation-models'
    song_route = '/v1/music/jobs/{job_id}/songs/{index}/generation-model'

    @app.get(presets, dependencies=secured)
    def list_models():
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            # Discover names from older imports when managing presets, outside the startup path.
            rows = db.execute("""SELECT DISTINCT json_extract(result,'$.model'),json_extract(request,'$.import_source') FROM jobs
                WHERE service='music' AND status='succeeded' AND json_type(result,'$.model')='text'
                AND coalesce(json_extract(request,'$.operation'),'') NOT IN ('separate','transcribe','analyze')""")
            for row in rows:
                imported_model(db, *row)
            return catalog(db)

    def save_name(value, model_id=None):
        name = normalize_model_version(value.name.strip())
        if not name or name.lower() == 'imported audio':
            raise HTTPException(422, '请输入有效的模型名称')
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            existing = model_by_name(db, name)
            if existing and existing['id'] != model_id:
                raise HTTPException(409, '模型名称已存在')
            if model_id is None:
                model_id = db.execute('INSERT INTO music_generation_models(source_name,name) VALUES (?,?)',
                                      (name, name)).lastrowid
            elif not db.execute('UPDATE music_generation_models SET name=? WHERE id=?', (name, model_id)).rowcount:
                raise HTTPException(404, '模型不存在')
            return {'id': model_id, 'name': name}

    @app.post(presets, dependencies=secured, status_code=201)
    def add_model(value: ModelName):
        return save_name(value)

    @app.patch(presets+'/{model_id}', dependencies=secured)
    def rename_model(model_id: int, value: ModelName):
        return save_name(value, model_id)

    @app.get(song_route, dependencies=secured)
    def get_song_model(job_id: str, index: int):
        job = require_song(manager, job_id, index)
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            return song_selection(db, job, index)

    @app.put(song_route, dependencies=secured)
    def set_song_model(job_id: str, index: int, value: SongModel):
        job = require_song(manager, job_id, index)
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            if value.model_id is None:
                db.execute('DELETE FROM music_song_models WHERE job_id=? AND song_index=?', (job_id, index))
            else:
                if not db.execute('SELECT 1 FROM music_generation_models WHERE id=?', (value.model_id,)).fetchone():
                    raise HTTPException(404, '模型不存在')
                db.execute('''INSERT INTO music_song_models(job_id,song_index,model_id) VALUES (?,?,?)
                    ON CONFLICT(job_id,song_index) DO UPDATE SET model_id=excluded.model_id''', (job_id, index, value.model_id))
            return song_selection(db, job, index)
