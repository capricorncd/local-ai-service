"""Submit a bounded, forced alignment without changing the saved whole-song timeline."""
from pathlib import Path
import hashlib
import json
from fastapi import HTTPException
from .models import LyricsBatchRealignRequest, LyricsLineRealignRequest
from .music_playback_versions import audio_duration_ms, version_path


def register_lyrics_realign(app, manager, secured, response_for):
    @app.get('/v1/lyrics/jobs/{job_id}/draft', dependencies=secured)
    def recovered_lyrics_draft(job_id: str):
        job = manager.job(job_id)
        karaoke = (job.get('result') or {}).get('karaoke')
        if job['service'] != 'lyrics' or not karaoke:
            raise HTTPException(409, '歌词任务尚未完成')
        root = Path(__file__).resolve().parents[1] / 'data' / 'karaoke-recovery'
        path = root / ('recovered-' + hashlib.sha256(job_id.encode()).hexdigest() + '.json')
        if not path.is_file():
            return {'draft': None}
        record = json.loads(path.read_text(encoding='utf-8'))
        signature = hashlib.sha256(json.dumps(karaoke, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        if record.get('job_id') != job_id or record.get('source_signature') != signature:
            return {'draft': None}
        return {'draft': record['draft']}

    def alignment_source(job_id):
        job = manager.job(job_id)
        result = job.get('result') or {}
        karaoke = result.get('karaoke') or {}
        if job['service'] != 'lyrics' or job['status'] != 'succeeded' or not karaoke:
            raise HTTPException(409, '只有已完成的歌词任务可以重新对齐')
        if job['request'].get('source_audio_stale'):
            raise HTTPException(409, '音频已修改，请先重新执行整曲歌词对齐')
        origin = job['request']
        if origin.get('source_job_id') and origin.get('source_audio_index') is not None:
            path = version_path(manager, origin['source_job_id'], origin['source_audio_index'], 'default')
            karaoke = {**karaoke, 'duration_ms': audio_duration_ms(manager, path) or karaoke['duration_ms']}
        else:
            source = next((file for file in result.get('files', []) if file.get('kind') == 'audio'), None)
            if not source or not Path(source['path']).is_file():
                raise HTTPException(404, '歌词原音频不存在')
            path = Path(source['path'])
        return karaoke, {'alignment_job_id': job_id, 'input_path': str(path),
                        'language': karaoke.get('language', 'auto')}

    def line_params(karaoke, index, request):
        if index < 0 or index >= len(karaoke['lines']):
            raise HTTPException(404, '歌词行不存在')
        if request.end_ms > karaoke['duration_ms']:
            raise HTTPException(422, '结束时间超出音频时长')
        line = karaoke['lines'][index]
        text = request.replacement_text or ''.join(word['text'] for word in line['words'])
        if not text.strip():
            raise HTTPException(422, '该行没有可对齐的歌词')
        return {'line_index': index, 'lyrics': text, 'line_text': request.replacement_text or line['text'],
                'start_ms': request.start_ms, 'end_ms': request.end_ms}

    @app.post('/v1/lyrics/jobs/{job_id}/lines/{index}/realign', dependencies=secured)
    async def realign_lyrics_line(job_id: str, index: int, request: LyricsLineRealignRequest):
        karaoke, source = alignment_source(job_id)
        params = {'operation': 'realign_line', **source, **line_params(karaoke, index, request)}
        return await response_for(await manager.submit('lyrics', params), False)

    @app.post('/v1/lyrics/jobs/{job_id}/lines/realign', dependencies=secured)
    async def realign_lyrics_lines(job_id: str, request: LyricsBatchRealignRequest):
        karaoke, source = alignment_source(job_id)
        if len({line.line_index for line in request.lines}) != len(request.lines):
            raise HTTPException(422, '同一行只能提交一次')
        lines = [line_params(karaoke, line.line_index, line) for line in request.lines]
        params = {'operation': 'realign_lines', **source, 'lines': lines}
        return await response_for(await manager.submit('lyrics', params), False)
