import asyncio
import re
import threading
import base64
import subprocess
import tempfile
from typing import Literal
import contextlib
import os
import secrets
import time
import uuid
import json
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Depends, File, Form, Header, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

from .core import Manager, connect, inside
from .lyrics_text_edits import apply_line_edits
from .music_lyric_text import commit_alignment, latest_alignment, require_lyric_song, saved_recording_lyrics, write_recording_text
from .models import LyricsRequest, Config, VocalColors, AukRequest, ScoreEditRequest, MusicVariationRequest, MusicRequest, DenoiseRequest, SeparationRequest, SfxRequest, TtsRequest, VcRequest
from .voices import VOICES, VOICE_IDS
from .models import MusicTranscribeRequest, MusicAudioReferenceRequest, MusicSeparateRequest, MusicUploadSeparateRequest, ROOT
from .breeze_download import BreezeDownload
from .breeze_worker import check_breeze

def create_app(home: Path | None = None, token: str | None = None, cors_origins: list[str] | None = None):
    home = home or Path(os.environ.get('LOCAL_AI_DATA', str(Path(__file__).resolve().parents[1] / 'data')))
    manager = Manager(home)
    breeze_download = BreezeDownload(ROOT / "runtimes/models/Breeze-TTS-2")
    token_path = home / 'api-token'
    if token is None:
        if not token_path.exists():
            token_path.write_text(secrets.token_urlsafe(32), 'utf-8')
        token = token_path.read_text('utf-8').strip()

    @asynccontextmanager
    async def lifespan(app):
        await manager.start(background=True)
        yield
        breeze_download.cancelled.set()
        await manager.close()

    app = FastAPI(title='Local AI Service', version='0.1.0', lifespan=lifespan, description='本地音频 AI 服务。所有业务接口使用 Bearer API Key；模型按任务加载并释放。')
    app.state.manager = manager
    app.add_middleware(CORSMiddleware, allow_origins=['http://127.0.0.1:1420', 'http://localhost:1420', 'http://tauri.localhost', 'https://tauri.localhost', 'tauri://localhost', *(cors_origins or [])], allow_methods=['GET', 'POST', 'PUT', 'PATCH', 'DELETE'], allow_headers=['Authorization', 'Content-Type', 'X-Desktop-Key'])
    bearer = HTTPBearer(auto_error=False)

    def auth(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        if not credentials or not secrets.compare_digest(credentials.credentials, token):
            raise HTTPException(401, '需要有效的 Bearer API Key')

    secured = [Depends(auth)]
    from .music_song_covers import register_song_covers
    register_song_covers(app, manager, secured)
    from .music_languages import register_music_languages
    register_music_languages(app, manager, secured)
    from .music_generation_models import register_generation_models
    register_generation_models(app, manager, secured)
    from .music_collections import register_collection_annotations
    register_collection_annotations(app, manager, secured)
    from .music_mobile import register_music_mobile
    register_music_mobile(app, manager, secured)
    desktop_key = secrets.token_urlsafe(32) if os.environ.get('LOCAL_AI_DESKTOP') == '1' else None
    if desktop_key:
        (home / 'desktop-token').write_text(desktop_key, 'utf-8')

    def desktop_auth(x_desktop_key: str = Header(default='')):
        if not desktop_key:
            raise HTTPException(403, '此功能仅限桌面应用使用')
        if not secrets.compare_digest(x_desktop_key, desktop_key):
            raise HTTPException(403, '桌面连接已失效，请重新连接或重启应用')

    @app.delete('/internal/tts/jobs/{job_id}', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def trash_tts_job(job_id: str):
        return await manager.trash_generated_job(job_id, 'tts')

    async def remove_music_song(job_id, index, mode):
        result = await manager.trash_music_song(job_id, index, mode)
        with playback_lock:
            for ticket, (path, _) in list(playback_tickets.items()):
                if not path.is_file():
                    playback_tickets.pop(ticket, None)
        return result

    @app.delete('/internal/music/jobs/{job_id}/songs/{index}/{mode}', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def remove_music_song_by_mode(job_id: str, index: int, mode: Literal['record', 'directory']):
        return await remove_music_song(job_id, index, mode)

    @app.delete('/internal/music/jobs/{job_id}/songs/{index}', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def trash_music_song(job_id: str, index: int):
        return await remove_music_song(job_id, index, None)

    @app.delete('/internal/music/jobs/{job_id}', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def trash_music_job(job_id: str):
        result = await manager.trash_music_job(job_id)
        with playback_lock:
            for ticket, (path, _) in list(playback_tickets.items()):
                if not path.is_file():
                    playback_tickets.pop(ticket, None)
        return result

    @app.post('/internal/music/regenerate', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def regenerate_score(edit: ScoreEditRequest):
        from .music_lora import prepare_loras
        original = manager.job(edit.job_id)
        scores = (original['result'] or {}).get('scores', [])
        if original['service'] != 'music' or original['status'] != 'succeeded' or edit.score_index >= len(scores):
            raise HTTPException(404, '原曲谱不存在')
        score = scores[edit.score_index]
        if score['audio_index'] in original.get('deleted_indices', []):
            raise HTTPException(404, '原曲谱不存在')
        params = {key:value for key,value in original['request'].items() if key in MusicRequest.model_fields}
        params.update(count=1, seed=min(int(params.get('seed',42))+score['audio_index'], 2**32-2), mode=score['mode'], generate_score=True, planner_lora=None)
        params['workspace'] = edit.workspace.strip()
        if not params.get('acoustic_lora'):
            params['lora_provider'] = 'none'
        params = MusicRequest(**params).model_dump()
        params = prepare_loras(manager.active.music.lora_dir, params)
        params['abc'] = edit.abc
        return await response_for(await manager.submit('music', params), False)


    @app.post('/internal/music/variation', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def music_variation(edit: MusicVariationRequest):
        from .music_lora import prepare_loras
        manager.require('music')
        original = manager.job(edit.job_id)
        files = (original['result'] or {}).get('files', [])
        if original['service'] != 'music' or original['status'] != 'succeeded' or edit.audio_index >= len(files) or edit.audio_index in original.get('deleted_indices', []):
            raise HTTPException(404, '原歌曲不存在或尚未完成')
        params = prepare_loras(manager.active.music.lora_dir, edit.music.model_dump())
        params['source_job_id'] = edit.job_id
        params['source_audio_index'] = edit.audio_index
        from .music_sources import song_snapshot
        params['source_song'] = song_snapshot(original, edit.audio_index, manager.db_path)
        params['source_title'] = params['source_song']['title']
        params['reference'] = edit.reference
        if edit.action:
            params['variation_action'] = edit.action
        if edit.reference == 'audio':
            if not Path(manager.active.music.encoder_path).is_file():
                raise HTTPException(409, '请配置 SheetSage2 文件并重启音乐服务')
            path = Path(files[edit.audio_index]['path'])
            if not path.is_file():
                raise HTTPException(404, '原音频文件已不存在')
            params['reference_audio_path'] = str(path)
        else:
            score = next((s for s in (original['result'] or {}).get('scores', []) if s['audio_index'] == edit.audio_index), None)
            if not score:
                raise HTTPException(404, '原歌曲没有保存曲谱，请改用原音频参考')
            if edit.abc is not None:
                params['abc'] = edit.abc
            else:
                path = Path(score['path'])
                if not path.is_file() or path.stat().st_size > 1024 * 1024:
                    raise HTTPException(404, '原曲谱文件不存在或过大')
                params['abc'] = path.read_text('utf-8')
        return await response_for(await manager.submit('music', params), False)

    @app.post('/internal/music/separate', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def separate_song(edit: MusicSeparateRequest):
        original = manager.job(edit.job_id)
        files = (original['result'] or {}).get('files', [])
        if original['service'] != 'music' or original['status'] != 'succeeded' or edit.audio_index >= len(files) or edit.audio_index in original.get('deleted_indices', []):
            raise HTTPException(404, '原歌曲不存在或尚未完成')
        if original['request'].get('operation') == 'separate':
            raise HTTPException(422, '请选择原曲进行人声分离')
        path = Path(files[edit.audio_index]['path'])
        if not path.is_file():
            raise HTTPException(404, '原音频文件已不存在')
        # Persist source linkage; titles/groups remain independent editable metadata.
        meta = original.get('song_metadata', {}).get(str(edit.audio_index), {})
        titles = original['request'].get('song_titles', [])
        title = meta.get('title') or files[edit.audio_index].get('title') or (titles[edit.audio_index] if edit.audio_index < len(titles) else original['request'].get('title')) or f'歌曲 {edit.job_id[:8]}_{edit.audio_index+1}'
        return await response_for(await manager.submit('music', {
            'operation': 'separate', 'source_job_id': edit.job_id, 'source_audio_index': edit.audio_index,
            'source_title': title, 'source_group': meta.get('group', ''), 'input_path': str(path),
            'count': 2, 'title': title, 'song_titles': [title + ' · 人声', title + ' · 伴奏']
        }), False)

    @app.exception_handler(Exception)
    async def internal_error(_, error):
        manager.log(f'API 错误: {error}')
        return JSONResponse(status_code=500, content={'detail': str(error)})

    @app.get('/health')
    def health():
        return {'status': 'ok', 'app': 'local-ai-service', 'version': '0.1.0'}

    @app.get('/v1/status', dependencies=secured)
    def status():
        from .music_revisions import music_revisions
        with connect(manager.db_path) as db:
            revision = music_revisions(db)
        return {'services': manager.status(), 'gpu_policy': '串行推理 · 每任务结束释放模型', 'current_job': manager.current, 'queued': manager.queue.qsize(), 'music_revision': revision}

    @app.get('/v1/config', dependencies=secured)
    def config():
        return manager.config

    @app.put('/v1/config', dependencies=secured)
    async def save_config(config: Config):
        async with manager.control_lock:
            if 'vocal_colors' not in config.model_fields_set:
                config.vocal_colors = manager.config.vocal_colors
            manager.save(config)
        return {'saved': True, 'message': '配置已保存，需手动重启对应服务生效'}

    @app.put('/v1/config/vocal-colors', dependencies=secured)
    async def save_vocal_colors(colors: VocalColors):
        async with manager.control_lock:
            manager.save(manager.config.model_copy(update={'vocal_colors': colors}))
        return colors

    @app.post('/v1/services/{name}/restart', dependencies=secured)
    async def restart(name: str):
        return await manager.restart(name)

    @app.get('/v1/jobs', dependencies=secured)
    def jobs():
        return manager.jobs()

    @app.get('/v1/music/imports', dependencies=secured)
    def imported_music(workspace: str | None = None, metadata_only: bool = False):
        return manager.imported_music(workspace=workspace, metadata_only=metadata_only)

    @app.get('/v1/music/library', dependencies=secured)
    def music_library(workspace: str | None = None):
        return manager.music_library(workspace=workspace)

    from .music_imports import register_music_imports
    register_music_imports(app, manager, secured)

    @app.get('/v1/music/jobs/{job_id}/source', dependencies=secured)
    def music_cover_source(job_id: str):
        from .music_sources import cover_source
        return cover_source(manager, job_id)

    @app.get('/v1/music/jobs/{job_id}/reference-audio', dependencies=secured)
    def music_reference_audio(job_id: str):
        job = manager.job(job_id)
        path = Path(job['request'].get('reference_audio_path', ''))
        if job['service'] != 'music' or not inside(path, manager.home / 'uploads') or not path.is_file():
            raise HTTPException(404, '参考音频不存在')
        return FileResponse(path, filename=path.name)

    @app.get('/v1/jobs/{job_id}', dependencies=secured)
    def job(job_id: str):
        return manager.job(job_id)

    @app.delete('/v1/jobs/{job_id}', dependencies=secured)
    async def cancel(job_id: str):
        return await manager.cancel(job_id)

    @app.get('/v1/jobs/{job_id}/files/{index}', dependencies=secured)
    def result_file(job_id: str, index: int):
        job = manager.job(job_id)
        files = (job['result'] or {}).get('files', [])
        if index < 0 or index >= len(files) or index in job.get('deleted_indices', []) or not Path(files[index]['path']).is_file():
            raise HTTPException(404, '结果文件不存在')
        return FileResponse(files[index]['path'], filename=Path(files[index]['path']).name)

    # Short-lived, file-scoped playback URLs support native audio Range requests.
    playback_tickets = {}
    playback_lock = threading.Lock()
    from .music_playback_versions import audio_duration_ms, file_key, register_playback_versions, version_path
    register_playback_versions(app, manager, secured)

    @app.post('/v1/playback', dependencies=secured)
    def create_playback(source: dict):
        url = source.get('source', '')
        if not isinstance(url, str):
            raise HTTPException(422, 'Invalid audio source')
        match = re.fullmatch(r'/v1/jobs/([^/]+)/files/(\d+)', url)
        if match:
            if source.get('song_default') is True:
                path = version_path(manager, match[1], int(match[2]), 'default')
            else:
                path = Path(result_file(match[1], int(match[2])).path)
        elif version := re.fullmatch(r'/v1/music/jobs/([^/]+)/songs/(\d+)/playback-versions/([\w-]+)', url):
            path = version_path(manager, version[1], int(version[2]), version[3])
        elif re.fullmatch(r'/v1/sounds/[^/]+/audio', url):
            path = manager.sound_path(url.split('/')[3])
        elif re.fullmatch(r'/v1/voices/[^/]+/audio', url):
            path = Path(voice_path(url.split('/')[3]))
        elif re.fullmatch(r'/v1/music/jobs/[^/]+/reference-audio', url):
            path = Path(music_reference_audio(url.split('/')[4]).path)
        else:
            raise HTTPException(422, 'Invalid audio source')
        ticket = secrets.token_urlsafe(32)
        now = time.monotonic()
        with playback_lock:
            for key in list(playback_tickets):
                if playback_tickets[key][1] <= now:
                    del playback_tickets[key]
            if len(playback_tickets) >= 256:
                del playback_tickets[next(iter(playback_tickets))]
            playback_tickets[ticket] = (path, now + 21600)
        link = {'url': '/v1/playback/' + ticket}
        if source.get('include_duration') is True:
            link['duration_ms'] = audio_duration_ms(manager, path)
        return link

    @app.get('/v1/playback/{ticket}')
    def stream_playback(ticket: str):
        with playback_lock:
            entry = playback_tickets.get(ticket)
        if not entry or entry[1] <= time.monotonic() or not entry[0].is_file():
            raise HTTPException(404, 'Playback link expired or file missing')
        return FileResponse(entry[0], headers={'Cache-Control': 'private, no-store'})

    @app.get('/v1/jobs/{job_id}/scores/{index}', dependencies=secured)
    def result_score(job_id: str, index: int, download: bool = False):
        job = manager.job(job_id)
        scores = (job['result'] or {}).get('scores', [])
        if index < 0 or index >= len(scores) or scores[index]['audio_index'] in job.get('deleted_indices', []):
            raise HTTPException(404, '曲谱不存在')
        path = Path(scores[index]['path'])
        if not path.is_file() or path.suffix != '.abc' or path.stat().st_size > 1024 * 1024:
            raise HTTPException(404, '曲谱文件不存在或无效')
        if download:
            return FileResponse(path, filename=path.name, media_type='text/plain; charset=utf-8')
        return {'abc': path.read_text('utf-8'), 'format': 'abc', 'audio_index': scores[index]['audio_index'], 'mode': scores[index]['mode']}

    async def response_for(job, wait):
        if not wait:
            return JSONResponse(status_code=202, content=job, headers={'Location': f'/v1/jobs/{job["id"]}'})
        while job['status'] in ('queued', 'running'):
            await asyncio.sleep(0.5)
            job = manager.job(job['id'])
        if job['status'] != 'succeeded':
            return JSONResponse(status_code=500, content=job)
        return {'id': job['id'], 'status': job['status'], **job['result']}

    @app.post('/v1/music/generate', dependencies=secured)
    async def music(request: MusicRequest, wait: bool = True):
        from .music_lora import prepare_loras
        manager.require('music')
        params = prepare_loras(manager.active.music.lora_dir, request.model_dump())
        return await response_for(await manager.submit('music', params), wait)

    @app.get('/v1/music/lora-options', dependencies=secured)
    def lora_options():
        from .music_lora import catalog
        return catalog(manager.active.music.lora_dir)

    from .models import SongMetadata, SongMetadataPatch, MusicWorkspaceRequest, MusicWorkspaceRenameRequest, MusicWorkspaceDetailsRequest, MusicWorkspaceDetailsPatch, MusicAnnotationRequest

    @app.put('/v1/music/jobs/{job_id}/songs/{index}/annotation', dependencies=secured)
    def annotate_music(job_id: str, index: int, annotation: MusicAnnotationRequest):
        return manager.annotate_music(job_id, index, annotation.rating, annotation.favorite)

    @app.get('/v1/music/workspaces', dependencies=secured)
    def music_workspaces(details: bool = False, summary: bool = False):
        if summary:
            from .music_workspace_dates import workspace_summary
            with connect(manager.db_path) as db:
                return workspace_summary(db)
        return manager.music_workspaces(details=details)

    @app.post('/v1/music/workspaces', dependencies=secured, status_code=201)
    def create_music_workspace(request: MusicWorkspaceRequest):
        return manager.create_music_workspace(request.name)

    @app.post('/v1/music/workspaces/rename', dependencies=secured)
    def rename_music_workspace(request: MusicWorkspaceRenameRequest):
        return manager.rename_music_workspace(request.old_name, request.new_name)

    @app.get('/v1/music/workspaces/{name}/details', dependencies=secured)
    def music_workspace_details(name: str):
        return manager.music_workspace_details(name)

    @app.put('/v1/music/workspaces/{name}/details', dependencies=secured)
    def update_music_workspace_details(name: str, request: MusicWorkspaceDetailsRequest):
        return manager.update_music_workspace_details(name, request)

    @app.patch('/v1/music/workspaces/{name}/details', dependencies=secured)
    def patch_music_workspace_details(name: str, request: MusicWorkspaceDetailsPatch):
        return manager.update_music_workspace_details(name, request, partial=True)

    @app.get('/v1/music/workspaces/{name}/songs', dependencies=secured)
    def music_album_songs(name: str):
        return manager.music_album_songs(name)

    @app.post('/v1/music/workspaces/{name}/songs/{job_id}/{index}', dependencies=secured)
    def add_music_album_song(name: str, job_id: str, index: int):
        return manager.set_music_album_song(name, job_id, index, included=True)

    @app.delete('/v1/music/workspaces/{name}/songs/{job_id}/{index}', dependencies=secured)
    def remove_music_album_song(name: str, job_id: str, index: int):
        return manager.set_music_album_song(name, job_id, index, included=False)

    @app.put('/v1/music/workspaces/{name}/songs/{job_id}/{index}/lead', dependencies=secured)
    def set_music_album_lead(name: str, job_id: str, index: int):
        return manager.lead_music_album_song(name, job_id, index)

    @app.delete('/v1/music/workspaces/{name}/lead', dependencies=secured)
    def clear_music_album_lead(name: str):
        return manager.clear_music_album_lead(name)

    @app.put('/v1/music/jobs/{job_id}/songs/{index}', dependencies=secured)
    def edit_song(job_id: str, index: int, metadata: SongMetadata):
        return manager.edit_song(job_id, index, **metadata.model_dump())

    @app.patch('/v1/music/jobs/{job_id}/songs/{index}', dependencies=secured)
    def patch_song(job_id: str, index: int, metadata: SongMetadataPatch):
        return manager.edit_song(job_id, index, **metadata.model_dump(exclude_none=True))

    @app.post('/v1/music/jobs/{job_id}/songs/{index}/played', dependencies=secured)
    def mark_music_played(job_id: str, index: int):
        return manager.mark_music_played(job_id, index)

    @app.post('/v1/sfx/generate', dependencies=secured)
    async def sfx(request: SfxRequest, wait: bool = True):
        """Generate 48 kHz mono sound effects with local MOSS-SoundEffect v2.0."""
        return await response_for(await manager.submit('sfx', request.model_dump()), wait)

    @app.post('/v1/uploads', dependencies=secured)
    async def upload(file: UploadFile = File(...)):
        extension = Path(file.filename or '').suffix.lower()
        if extension not in {'.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.mp4', '.mov', '.mkv', '.webm', '.avi'}:
            raise HTTPException(415, '不支持的音频或视频格式')
        upload_id = uuid.uuid4().hex + extension
        directory = manager.home / 'uploads'
        directory.mkdir(exist_ok=True)
        path = directory / upload_id
        size = 0
        try:
            with path.open('wb') as target:
                while chunk := await file.read(1024 * 1024):
                    size += len(chunk)
                    if size > 512 * 1024 * 1024:
                        raise HTTPException(413, '单个上传文件不得超过 512 MB')
                    target.write(chunk)
            if size == 0:
                raise HTTPException(400, '上传文件为空')
        except BaseException:
            path.unlink(missing_ok=True)
            raise
        finally:
            await file.close()
        path.with_name(path.name + '.metadata.json').write_text(json.dumps({'original_name': Path(file.filename or '').name}, ensure_ascii=False), 'utf-8')
        return {'upload_id': upload_id, 'size': size}

    def upload_path(upload_id):
        path = manager.home / 'uploads' / upload_id
        if not upload_id or Path(upload_id).name != upload_id or '/' in upload_id or '\\' in upload_id or not inside(path, manager.home / 'uploads') or not path.is_file():
            raise HTTPException(404, '上传文件不存在')
        return str(path.resolve())

    preview_lock = asyncio.Semaphore(1)

    @app.post('/v1/uploads/{upload_id}/audio-preview', dependencies=secured)
    async def audio_preview(upload_id: str, service: Literal['music', 'tts', 'vc', 'auk', 'denoise', 'separation', 'lyrics', 'asr'] = 'music'):
        source = upload_path(upload_id)
        ffmpeg = getattr(manager.active, service).ffmpeg

        def extract():
            with tempfile.TemporaryDirectory(prefix='audio-preview-') as directory:
                target = Path(directory) / 'preview.wav'
                try:
                    subprocess.run([ffmpeg, '-nostdin', '-v', 'error', '-y', '-i', source,
                                    '-map', '0:a:0', '-vn', '-t', '900', '-ar', '24000', '-ac', '1',
                                    '-c:a', 'pcm_s16le', str(target)], check=True, capture_output=True,
                                   timeout=120, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
                except FileNotFoundError:
                    raise HTTPException(409, '请配置 FFmpeg 并重启对应服务')
                except subprocess.TimeoutExpired:
                    raise HTTPException(422, '音轨提取超时，请尝试较短的视频')
                except subprocess.CalledProcessError:
                    raise HTTPException(422, '无法提取音轨，请确认文件包含可解码的音频')
                if not target.is_file() or target.stat().st_size <= 44:
                    raise HTTPException(422, '无法提取音轨，请确认文件包含可解码的音频')
                return {'audio_base64': base64.b64encode(target.read_bytes()).decode('ascii')}

        async with preview_lock:
            return await asyncio.to_thread(extract)

    @app.post('/internal/music/separate-upload', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def separate_uploaded_music(request: MusicUploadSeparateRequest):
        path = upload_path(request.upload_id)
        title = request.title.strip() or '音频'
        return await response_for(await manager.submit('music', {
            'operation': 'separate', 'source_job_id': 'upload:' + request.upload_id, 'source_audio_index': 0,
            'source_title': title, 'source_group': '', 'input_path': path,
            'count': 2, 'title': title, 'song_titles': [title + ' · 人声', title + ' · 伴奏']
        }), False)

    @app.post('/internal/music/transcribe', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def transcribe_reference(edit: MusicTranscribeRequest):
        manager.require('music')
        path = upload_path(edit.upload_id)
        if not Path(manager.active.music.encoder_path).is_file():
            raise HTTPException(409, '请配置 SheetSage2 文件并重启音乐服务')
        params = edit.model_dump(exclude={'upload_id'})
        params.update(workspace=edit.workspace.strip(), operation='transcribe', count=1,
                      generate_score=True, reference_audio_path=path, reference='audio')
        return await response_for(await manager.submit('music', params), False)

    @app.post('/internal/music/reference', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def music_audio_reference(edit: MusicAudioReferenceRequest):
        from .music_lora import prepare_loras
        manager.require('music')
        path = upload_path(edit.upload_id)
        if not Path(manager.active.music.encoder_path).is_file():
            raise HTTPException(409, '请配置 SheetSage2 文件并重启音乐服务')
        params = prepare_loras(manager.active.music.lora_dir, edit.music.model_dump())
        params.update(reference_audio_path=path, reference='audio', variation_action='cover')
        from .music_sources import upload_snapshot
        params['source_song'] = upload_snapshot(path)
        return await response_for(await manager.submit('music', params), False)

    @app.post('/v1/audio/edit', dependencies=secured)
    async def audio_edit(request: AukRequest, wait: bool = True):
        params = request.model_dump()
        if request.upload_id:
            params['input_path'] = upload_path(request.upload_id)
        return await response_for(await manager.submit('auk', params), wait)

    def voice_path(voice_id):
        if voice_id not in VOICE_IDS:
            raise HTTPException(404, '音色不存在')
        root = Path(manager.active.vc.voices_dir)
        path = root / (voice_id + '.wav')
        if not manager.active.vc.voices_dir or not inside(path, root) or not path.is_file():
            raise HTTPException(503, '该预设音色参考尚未准备，请生成参考或上传自己的音频')
        return path.resolve()

    @app.get('/v1/voices', dependencies=secured)
    def voices():
        result = []
        for voice in VOICES:
            try:
                voice_path(voice['id'])
                available = True
            except HTTPException:
                available = False
            result.append({**voice, 'vc_available':available, 'preview_url':f'/v1/voices/{voice["id"]}/audio' if available else None})
        return result

    @app.get('/v1/voices/{voice_id}/audio', dependencies=secured)
    def preview_voice(voice_id: str):
        return FileResponse(voice_path(voice_id), filename=voice_id + '.wav')

    @app.get('/v1/tts/models', dependencies=secured)
    def tts_models():
        issues = check_breeze(manager.active.tts.model_dump())
        return {'models': [
            {'id': 'qwen3-tts', 'status': manager.states.get('tts', {}).get('status', 'checking'), 'modes': ['preset', 'clone'], 'speakers': list(VOICE_IDS)},
            {'id': 'breeze-tts2', 'status': 'stopped' if not manager.active.tts.enabled else 'needs_config' if issues else 'ready', 'modes': ['design', 'clone', 'direction'], 'languages': ['Auto', 'Chinese', 'English'], 'speakers': [], 'message': '；'.join(issues)}],
            'download': breeze_download.snapshot()}

    @app.post('/internal/tts/breeze/download', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    async def download_breeze():
        async def complete(path):
            async with manager.control_lock:
                updated = manager.config.model_copy(deep=True)
                updated.tts.breeze_model_dir = path
                manager.save(updated)
        return breeze_download.start(complete)

    @app.delete('/internal/tts/breeze/download', dependencies=[Depends(desktop_auth)], include_in_schema=False)
    def cancel_breeze_download():
        breeze_download.cancelled.set()
        return breeze_download.snapshot()

    @app.post('/v1/tts/generate', dependencies=secured)
    async def tts(request: TtsRequest, wait: bool = True):
        if request.model == 'qwen3-tts':
            manager.require('tts')
        params = request.model_dump()
        if request.reference_upload_id:
            params['reference_path'] = upload_path(request.reference_upload_id)
        return await response_for(await manager.submit('tts', params), wait)

    @app.post('/v1/voice/convert', dependencies=secured)
    async def voice_convert(request: VcRequest, wait: bool = True):
        manager.require('vc')
        params = request.model_dump()
        params['input_path'] = upload_path(request.source_upload_id)
        params['reference_path'] = upload_path(request.reference_upload_id) if request.reference_upload_id else str(voice_path(request.target_voice))
        return await response_for(await manager.submit('vc', params), wait)

    song_lyrics_lock = asyncio.Lock()
    from .lyrics_versions import register_lyrics_versions, sync_song_versions
    register_lyrics_versions(app, manager, secured, song_lyrics_lock)

    def song_lyrics_source(job_id, index):
        song = manager.job(job_id)
        files = (song.get('result') or {}).get('files', [])
        if song['service'] != 'music' or song['status'] != 'succeeded' or index < 0 or index >= len(files) or index in song.get('deleted_indices', []):
            raise HTTPException(404, '歌曲不存在')
        if not Path(files[index]['path']).is_file():
            raise HTTPException(404, '音频文件不存在')
        return song, files[index]

    def latest_song_lyrics(job_id, index):
        with connect(manager.db_path) as db:
            row = latest_alignment(db, job_id, index)
        return manager.job_dict(row) if row else None

    def matches_alignment_audio(job, path):
        origin = job['request']
        if origin.get('source_audio_file_id'):
            return origin['source_audio_file_id'] == file_key(path)
        return bool(origin.get('input_path')) and Path(origin['input_path']).resolve() == path

    @app.get('/v1/music/jobs/{job_id}/songs/{index}/lyrics', dependencies=secured)
    def get_song_lyrics(job_id: str, index: int):
        path = version_path(manager, job_id, index, 'default')
        latest = latest_song_lyrics(job_id, index)
        if latest and latest['status'] in ('queued', 'running') and not matches_alignment_audio(latest, path):
            latest = None
        return {'job': latest}

    @app.post('/v1/music/jobs/{job_id}/songs/{index}/lyrics', dependencies=secured)
    async def align_song_lyrics(job_id: str, index: int, force: bool = False):
        async with song_lyrics_lock:
            song = manager.job(job_id)
            path = version_path(manager, job_id, index, 'default', job=song)
            previous = latest_song_lyrics(job_id, index)
            if previous and matches_alignment_audio(previous, path):
                if previous['status'] in ('queued', 'running') or (previous['status'] == 'succeeded' and not force):
                    return await response_for(previous, False)
            from .lyrics_worker import clean_lyrics
            with connect(manager.db_path) as db:
                lyrics = clean_lyrics(saved_recording_lyrics(db, song['request'], index))
            params = {'input_path': str(path), 'lyrics': lyrics,
                      'language': 'auto', 'source_job_id': job_id, 'source_audio_index': index,
                      'source_audio_file_id': file_key(path), 'source_title': song['result']['files'][index].get('title', '')}
            if force and previous and previous['status'] == 'succeeded':
                lines = ((previous.get('result') or {}).get('karaoke') or {}).get('lines', [])
                if not lyrics:
                    params['lyrics'] = '\n'.join(line['text'] for line in lines)
                params['line_annotations'] = [
                    {key: line[key] for key in ('text', 'vocal_parts', 'vocal_delivery', 'vocal_note') if key in line}
                    for line in lines
                ]
            elif previous and previous['status'] in ('failed', 'cancelled') and 'line_annotations' in previous['request']:
                params['line_annotations'] = previous['request']['line_annotations']
                params['lyrics'] = lyrics or previous['request']['lyrics']
            return await response_for(await manager.submit('lyrics', params), False)

    @app.put('/v1/lyrics/jobs/{job_id}/timing', dependencies=secured)
    async def save_lyrics_timing(job_id: str, edits: dict):
        async with song_lyrics_lock:
            from .lyrics_worker import corrected_timeline
            origin = manager.job(job_id)['request']
            duration = None
            if origin.get('source_job_id') and origin.get('source_audio_index') is not None and not origin.get('source_audio_stale'):
                try:
                    path = version_path(manager, origin['source_job_id'], origin['source_audio_index'], 'default')
                    duration = audio_duration_ms(manager, path)
                except HTTPException as exc:
                    if exc.status_code != 404:
                        raise
            with connect(manager.db_path) as db:
                db.execute('BEGIN IMMEDIATE')
                row = db.execute('SELECT service,status,request,result FROM jobs WHERE id=?', (job_id,)).fetchone()
                if not row:
                    raise HTTPException(404, '任务不存在')
                result = json.loads(row['result'] or '{}')
                if row['service'] != 'lyrics' or row['status'] != 'succeeded' or not result.get('karaoke'):
                    raise HTTPException(409, '只有已完成的歌词任务可以校正')
                try:
                    karaoke = result['karaoke']
                    data = corrected_timeline({**karaoke, 'duration_ms': duration or karaoke['duration_ms']}, edits)
                except ValueError as exc:
                    raise HTTPException(422, str(exc)) from exc
                origin = json.loads(row['request'])
                source_id = origin.get('source_job_id')
                previous_text = None
                if source_id and any('edit_from_text' in line for line in edits['lines']):
                    index = origin['source_audio_index']
                    latest = latest_alignment(db, source_id, index)
                    if not latest or latest['id'] != job_id:
                        raise HTTPException(409, '歌曲已重新对齐，请打开最新的歌词对齐记录')
                    source = require_lyric_song(db, source_id, index)
                    request = json.loads(source['request'])
                    raw = saved_recording_lyrics(db, request, index)
                    previous_text = {index: raw}
                    lyrics = apply_line_edits(raw, [r['text'] for r in result['karaoke']['lines']],
                                              [r['text'] for r in data['lines']])
                    if len(lyrics) > 20000:
                        raise HTTPException(422, '歌词最多 20000 字符')
                    write_recording_text(db, source_id, index, request, lyrics,
                                         len(json.loads(source['result'] or '{}').get('files', [])))
                commit_alignment(db, job_id, result, data)
            sync_song_versions(manager, source_id, origin.get('source_audio_index'), previous={job_id: karaoke})
            if previous_text:
                from .song_lyrics_files import sync_song_text
                sync_song_text(manager, source_id, index=index, previous=previous_text)
            return manager.job(job_id)

    from .lyrics_realign import register_lyrics_realign
    register_lyrics_realign(app, manager, secured, response_for)

    from .asr_api import register_asr
    register_asr(app, manager, secured, upload_path, upload, response_for)

    @app.post('/v1/lyrics/align', dependencies=secured)
    async def align_lyrics(request: LyricsRequest, wait: bool = False):
        """Recognize lyrics or align supplied text; timestamps use milliseconds."""
        params = request.model_dump()
        params['input_path'] = upload_path(request.upload_id)
        return await response_for(await manager.submit('lyrics', params), wait)

    @app.post('/v1/lyrics/align/file', dependencies=secured)
    async def align_lyrics_file(file: UploadFile = File(...), lyrics: str = Form('', max_length=20000),
                                lyrics_file: UploadFile | None = File(None),
                                language: Literal['auto', 'zh', 'en', 'ja', 'ko', 'de', 'fr', 'es', 'it', 'pt', 'ru'] = Form('auto'),
                                wait: bool = False):
        manager.require('lyrics')
        if lyrics_file is not None:
            try:
                if lyrics.strip():
                    raise HTTPException(422, 'lyrics 与 lyrics_file 只能提供一个')
                from .lyrics_worker import parse_lyrics_file
                lyrics = parse_lyrics_file(await lyrics_file.read(100001), lyrics_file.filename)
            except ValueError as error:
                raise HTTPException(422, str(error)) from error
            finally:
                await lyrics_file.close()
        uploaded = await upload(file)
        return await align_lyrics(LyricsRequest(upload_id=uploaded['upload_id'], lyrics=lyrics, language=language), wait)

    @app.post('/v1/denoise', dependencies=secured)
    async def denoise(request: DenoiseRequest, wait: bool = True):
        return await submit_audio('denoise', request, wait)

    async def submit_audio(service, request, wait):
        upload_id = request.upload_id
        if Path(upload_id).name != upload_id or '/' in upload_id or '\\' in upload_id or not (manager.home / 'uploads' / upload_id).is_file():
            raise HTTPException(404, '上传文件不存在')
        params = request.model_dump(exclude_none=True)
        params['input_path'] = str(manager.home / 'uploads' / upload_id)
        return await response_for(await manager.submit(service, params), wait)

    @app.post('/v1/denoise/file', dependencies=secured)
    async def denoise_file(file: UploadFile = File(...), segment_seconds: float | None = Form(None, ge=4, le=120), max_duration: int | None = Form(None, ge=1, le=7200), wait: bool = True):
        manager.require('denoise')
        uploaded = await upload(file)
        return await denoise(DenoiseRequest(upload_id=uploaded['upload_id'], segment_seconds=segment_seconds, max_duration=max_duration), wait)

    @app.post('/v1/separate', dependencies=secured)
    async def separate(request: SeparationRequest, wait: bool = True):
        """Separate speakers, vocals/accompaniment, or queue both modes."""
        path = upload_path(request.upload_id)
        services = ['separation', 'music'] if request.mode == 'both' else ['music' if request.mode == 'music' else 'separation']
        for service in services:
            manager.require(service)
        if manager.queue.maxsize - manager.queue.qsize() < len(services):
            raise HTTPException(429, '任务队列已满（32），请稍后重试')
        jobs = []
        for service in services:
            if service == 'music':
                title = request.title.strip() or '音频'
                params = {'operation': 'separate', 'source_job_id': 'upload:' + request.upload_id,
                          'source_audio_index': 0, 'source_title': title, 'source_group': '',
                          'input_path': path, 'count': 2, 'title': title,
                          'song_titles': [title + ' · 人声', title + ' · 伴奏']}
            else:
                params = request.model_dump(exclude_none=True, exclude={'mode', 'title'})
                params['input_path'] = path
            try:
                jobs.append(await manager.submit(service, params))
            except HTTPException as error:
                if not jobs:
                    raise
                return JSONResponse(status_code=error.status_code, content={'detail': error.detail, 'status': 'partial', 'jobs': jobs})
        if request.mode != 'both':
            return await response_for(jobs[0], wait)
        if not wait:
            return JSONResponse(status_code=202, content={'mode': 'both', 'jobs': jobs})
        results = await asyncio.gather(*(response_for(job, True) for job in jobs))
        finished = [manager.job(job['id']) for job in jobs]
        failed = any(isinstance(result, JSONResponse) for result in results)
        return JSONResponse(status_code=500 if failed else 200, content={
            'mode': 'both', 'status': 'failed' if failed else 'succeeded', 'jobs': finished,
            'files': [file for job in finished for file in (job['result'] or {}).get('files', [])]})

    @app.post('/v1/separate/file', dependencies=secured)
    async def separate_file(file: UploadFile = File(...), mode: Literal['speakers', 'music', 'both'] = Form('speakers'), title: str = Form('', max_length=120), segment_seconds: float | None = Form(None, ge=2, le=120), max_duration: int | None = Form(None, ge=1, le=7200), wait: bool = True):
        uploaded = await upload(file)
        return await separate(SeparationRequest(upload_id=uploaded['upload_id'], mode=mode, title=title, segment_seconds=segment_seconds, max_duration=max_duration), wait)

    @app.get('/v1/sounds', dependencies=secured)
    def sounds(category: str = '', q: str = '', limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0)):
        return manager.sounds(category, q, limit, offset)

    @app.get('/v1/categories', dependencies=secured)
    def categories():
        manager.require('library')
        root = str(Path(manager.active.library.directory).resolve())
        with connect(manager.active.library.database) as db:
            return [dict(row) for row in db.execute('SELECT category, count(*) AS count FROM sounds WHERE root=? GROUP BY category ORDER BY category', (root,))]

    @app.post('/v1/sounds/scan', dependencies=secured)
    async def scan():
        manager.require('library')
        if manager.scan_lock.locked():
            raise HTTPException(409, '正在扫描中')
        async with manager.scan_lock:
            return await asyncio.to_thread(manager.scan_sync)

    @app.get('/v1/sounds/{sound_id}/audio', dependencies=secured)
    def sound_file(sound_id: str):
        path = manager.sound_path(sound_id)
        return FileResponse(path, filename=path.name)

    @app.get('/v1/logs', dependencies=secured)
    def logs():
        path = manager.home / 'service.log'
        if not path.exists():
            return []
        with path.open('rb') as f:
            f.seek(max(0, path.stat().st_size - 64000))
            return f.read().decode('utf-8', errors='replace').splitlines()[-200:]

    from .audio_editor import register_audio_editor
    register_audio_editor(app, manager, secured, song_lyrics_lock)
    from .music_lyric_translations import register_lyric_translations
    register_lyric_translations(app, manager, secured)
    from .music_lyric_text import register_lyric_text
    register_lyric_text(app, manager, secured)
    from .music_story import register_music_story
    register_music_story(app, manager, secured, song_lyrics_source, latest_song_lyrics)
    from .music_analysis_api import register_music_analysis
    register_music_analysis(app, manager, secured, song_lyrics_source, latest_song_lyrics, upload_path, upload)
    return app
