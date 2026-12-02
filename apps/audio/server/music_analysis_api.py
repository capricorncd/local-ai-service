"""Public authenticated analysis jobs, revisioned corrections, and export endpoints."""
import asyncio
import json
import time
from pathlib import Path
from typing import Literal

from fastapi import File, Form, HTTPException, UploadFile
from fastapi.responses import Response

from .lyrics_text_edits import recording_lyrics
from .audio_editor import revision as audio_revision
from .core import connect
from .music_analysis_schema import (SongAnalysisRequest, UploadAnalysisRequest, TimelineEdit, apply_edit, timeline_text)
from .music_sources import song_snapshot, upload_snapshot


def register_music_analysis(app, manager, secured, song_source, latest_lyrics, upload_path, upload):
    lock = asyncio.Lock()
    with connect(manager.db_path) as db:
        db.execute('''CREATE TABLE IF NOT EXISTS music_analysis_edits (
            analysis_id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL,
            updated REAL NOT NULL, PRIMARY KEY(analysis_id, revision))''')

    def check_job(analysis_id):
        job = manager.job(analysis_id)
        if job['service'] != 'music' or job['request'].get('operation') != 'analyze':
            raise HTTPException(404, '音乐分析任务不存在')
        return job

    def stale(job):
        try:
            return bool(job['request'].get('source_audio_stale')) or audio_revision(Path(job['request']['input_path'])) != job['request']['source_revision']
        except OSError:
            return True

    def read(job):
        data = (job.get('result') or {}).get('analysis')
        with connect(manager.db_path) as db:
            row = db.execute('SELECT revision,data FROM music_analysis_edits WHERE analysis_id=? ORDER BY revision DESC LIMIT 1', (job['id'],)).fetchone()
        if row:
            data = json.loads(row['data'])
        return {'job': job, 'timeline': data, 'revision': row['revision'] if row else 0, 'stale': stale(job)}

    def latest(job_id, index):
        with connect(manager.db_path) as db:
            row = db.execute("""SELECT * FROM jobs WHERE service='music' AND json_extract(request,'$.operation')='analyze'
                AND json_extract(request,'$.source_job_id')=? AND json_extract(request,'$.source_audio_index')=?
                AND id NOT IN (SELECT job_id FROM music_trash) ORDER BY created DESC LIMIT 1""", (job_id, index)).fetchone()
        return manager.job_dict(row) if row else None

    @app.get('/v1/music/analysis', dependencies=secured, tags=['Music analysis'])
    def history():
        with connect(manager.db_path) as db:
            rows = db.execute("""SELECT id,status,created,error,request FROM jobs WHERE service='music'
                AND json_extract(request,'$.operation')='analyze' AND id NOT IN (SELECT job_id FROM music_trash)
                ORDER BY created DESC LIMIT 200""").fetchall()
        return [{'id': r['id'], 'status': r['status'], 'created': r['created'], 'error': r['error'],
                 'title': json.loads(r['request']).get('title', '')} for r in rows]

    route = '/v1/music/jobs/{job_id}/songs/{index}/analysis'

    @app.get(route, dependencies=secured, tags=['Music analysis'])
    def song_analysis(job_id: str, index: int):
        song_source(job_id, index)
        job = latest(job_id, index)
        return read(job) if job else {'job': None, 'timeline': None, 'revision': 0, 'stale': False}

    @app.post(route, dependencies=secured, status_code=202, tags=['Music analysis'])
    async def analyze_song(job_id: str, index: int, options: SongAnalysisRequest = SongAnalysisRequest()):
        async with lock:
            song, file = song_source(job_id, index)
            previous = latest(job_id, index)
            if previous and (previous['status'] in ('queued', 'running') or
                             (previous['status'] == 'succeeded' and not stale(previous) and not options.force)):
                return previous
            lyrics_job = latest_lyrics(job_id, index)
            karaoke = (lyrics_job.get('result') or {}).get('karaoke') if lyrics_job and lyrics_job['status'] == 'succeeded' else None
            params = {**options.model_dump(exclude={'force'}), 'operation': 'analyze', 'input_path': file['path'],
                      'source_revision': audio_revision(Path(file['path'])), 'source_job_id': job_id, 'source_audio_index': index,
                      'title': song_snapshot(song, index)['title'], 'lyrics': recording_lyrics(song['request'], index),
                      'karaoke': karaoke, 'karaoke_job_id': lyrics_job['id'] if karaoke else None}
            return await manager.submit('music', params)

    @app.post('/v1/music/analyze', dependencies=secured, status_code=202, tags=['Music analysis'])
    async def analyze_upload(options: UploadAnalysisRequest):
        async with lock:
            path = upload_path(options.upload_id)
            title = options.title.strip() or upload_snapshot(path).get('title') or '上传音频'
            return await manager.submit('music', {**options.model_dump(exclude={'upload_id'}), 'operation': 'analyze',
                'input_path': path, 'title': title, 'source_job_id': 'upload:' + options.upload_id,
                'source_audio_index': 0, 'source_revision': audio_revision(Path(path))})

    @app.post('/v1/music/analyze/file', dependencies=secured, status_code=202, tags=['Music analysis'])
    async def analyze_file(file: UploadFile = File(...), title: str = Form('', max_length=200),
                           separate_drums: bool = Form(True), detect_instruments: bool = Form(True),
                           event_threshold: float = Form(.25, ge=.05, le=.95)):
        uploaded = await upload(file)
        return await analyze_upload(UploadAnalysisRequest(upload_id=uploaded['upload_id'], title=title,
            separate_drums=separate_drums, detect_instruments=detect_instruments, event_threshold=event_threshold))

    @app.get('/v1/music/analysis/{analysis_id}', dependencies=secured, tags=['Music analysis'])
    def get_analysis(analysis_id: str):
        return read(check_job(analysis_id))

    @app.put('/v1/music/analysis/{analysis_id}/timeline', dependencies=secured, tags=['Music analysis'])
    async def save_analysis(analysis_id: str, edit: TimelineEdit):
        async with lock:
            job = check_job(analysis_id)
            current = read(job)
            if job['status'] != 'succeeded' or not current['timeline']:
                raise HTTPException(409, '请等待分析完成后再修改')
            if current['stale']:
                raise HTTPException(409, '源音频已变化，请重新分析')
            try:
                data = apply_edit(current['timeline'], edit)
            except ValueError as error:
                raise HTTPException(422, str(error)) from error
            next_revision = edit.revision + 1
            data.update(revision=next_revision, updated=time.time())
            with connect(manager.db_path) as db:
                db.execute('BEGIN IMMEDIATE')
                row = db.execute('SELECT MAX(revision) AS revision FROM music_analysis_edits WHERE analysis_id=?', (analysis_id,)).fetchone()
                if (row['revision'] or 0) != edit.revision:
                    raise HTTPException(409, '时间轴已被其他窗口更新，请重新加载后修改')
                db.execute('INSERT INTO music_analysis_edits VALUES (?,?,?,?)',
                           (analysis_id, next_revision, json.dumps(data, ensure_ascii=False, allow_nan=False), time.time()))
            return {**current, 'timeline': data, 'revision': next_revision}

    @app.get('/v1/music/analysis/{analysis_id}/export', dependencies=secured, tags=['Music analysis'])
    def export_analysis(analysis_id: str, format: Literal['json', 'txt'] = 'json', revision: int | None = None):
        current = read(check_job(analysis_id))
        if revision is not None:
            if revision == 0:
                current['timeline'] = (current['job'].get('result') or {}).get('analysis')
            else:
                with connect(manager.db_path) as db:
                    row = db.execute('SELECT data FROM music_analysis_edits WHERE analysis_id=? AND revision=?', (analysis_id, revision)).fetchone()
                if not row:
                    raise HTTPException(404, '时间轴版本不存在')
                current['timeline'] = json.loads(row['data'])
        if not current['timeline']:
            raise HTTPException(409, '分析数据尚未生成')
        data = {**current['timeline'], 'source_audio_stale': current['stale']}
        text = json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False) if format == 'json' else timeline_text(data) + ('提示：源音频已变化，本数据仅供历史参考。\n' if current['stale'] else '')
        return Response(text, media_type='application/json' if format == 'json' else 'text/plain',
            headers={'Content-Disposition': f'attachment; filename="music-analysis-{analysis_id}.{format}"'})
