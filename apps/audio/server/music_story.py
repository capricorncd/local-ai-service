"""Authenticated, local audio-to-story handoff. The browser never receives service credentials."""
import json
import math
import os
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field
from .music_sources import song_snapshot


class SendSong(BaseModel):
    model_config = ConfigDict(extra='forbid')
    project_id: str = Field(pattern=r'^[a-f0-9]{32}$')
    title: str = Field(min_length=1, max_length=200)
    transfer_id: UUID
    allow_without_karaoke: bool = False
    overwrite: bool = False
    expected_revision: int | None = Field(default=None, ge=0)


def connection():
    root = Path(os.environ.get('LOCAL_AI_ROOT', str(Path(__file__).resolve().parents[3])))
    home = Path(os.environ.get('STORY_SERVICE_HOME', str(root / 'data/story')))
    try:
        port = json.loads((home / 'runtime.json').read_text('utf-8')).get('port', 19878)
    except (OSError, ValueError):
        port = 19878
    base = os.environ.get('STORY_SERVICE_URL', f'http://127.0.0.1:{port}').rstrip('/')
    parsed = urlparse(base)
    if parsed.scheme not in ('http', 'https') or parsed.hostname not in ('127.0.0.1', 'localhost', '::1') or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path:
        raise HTTPException(422, '分镜服务地址必须是本机 HTTP(S) 地址')
    token = os.environ.get('STORY_SERVICE_TOKEN', '')
    if not token:
        try:
            token = (home / 'api-token').read_text('utf-8').strip()
        except OSError:
            pass
    if not token:
        raise HTTPException(503, '请先启动【剧本分镜管理 APP】再发送')
    return base, {'Authorization': f'Bearer {token}'}


async def story_request(method, path, **kwargs):
    base, headers = connection()
    try:
        async with httpx.AsyncClient(timeout=120, trust_env=False, follow_redirects=False) as client:
            response = await client.request(method, base + path, headers=headers, **kwargs)
    except httpx.HTTPError:
        raise HTTPException(503, '无法连接【剧本分镜管理 APP】，请启动应用后重试')
    if not response.is_success:
        if response.status_code == 401:
            raise HTTPException(502, '分镜服务认证失败，请检查 Token 配置')
        try:
            detail = response.json().get('detail')
        except ValueError:
            detail = None
        if response.status_code == 409 and isinstance(detail, dict):
            raise HTTPException(409, detail)
        raise HTTPException(response.status_code if response.status_code in (404, 413, 422) else 502,
                            detail if isinstance(detail, str) else f'分镜服务返回 {response.status_code}，请检查服务版本')
    return response.json()


def identity(song, index):
    request = song['request']
    origin = request.get('import_source') or ''
    if (origin == 'library' or origin.endswith('-library')) and request.get('source_key'):
        return 'library', request['source_key']
    return 'audio', f'{song["id"]}:{index}'


def karaoke_data(job):
    data = (job.get('result') or {}).get('karaoke') if job and job['status'] == 'succeeded' else None
    return data if isinstance(data, dict) and isinstance(data.get('lines'), list) else None


def register_music_story(app, manager, secured, song_source, latest_lyrics):
    route = '/v1/music/jobs/{job_id}/songs/{index}/story'

    @app.get(route, dependencies=secured, tags=['MV'])
    async def prepare(job_id: str, index: int):
        song, file = song_source(job_id, index)
        source, key = identity(song, index)
        projects = await story_request('GET', '/v1/projects')
        result = await story_request('GET', '/v1/mv/plans', params={'source': source, 'song_key': key})
        if result.get('unavailable_projects'):
            raise HTTPException(409, '存在无法读取的分镜项目，请先修复项目后再检查发送记录')
        return {'projects': projects, 'plans': result['plans'], 'karaoke_ready': karaoke_data(latest_lyrics(job_id, index)) is not None,
                'title': song_snapshot(song, index)['title']}

    @app.post(route, dependencies=secured, tags=['MV'])
    async def send(job_id: str, index: int, req: SendSong):
        song, file = song_source(job_id, index)
        karaoke = karaoke_data(latest_lyrics(job_id, index))
        if karaoke is None and not req.allow_without_karaoke:
            raise HTTPException(409, {'code': 'karaoke_missing', 'message': '还没有 Karaoke 歌词，请先对齐或确认继续发送'})
        path = Path(file['path'])
        if path.suffix.lower() not in ('.wav', '.mp3', '.flac', '.ogg', '.m4a'):
            raise HTTPException(422, 'MV 音频支持 WAV、MP3、FLAC、OGG、M4A')
        if path.stat().st_size > 95 * 1024 * 1024:
            raise HTTPException(413, 'MV 音频超过 95 MB，请先转换为 MP3')
        snapshot = song_snapshot(song, index)
        duration = file.get('duration') or song['request'].get('source_duration') or 0
        if not isinstance(duration, (int, float)) or not math.isfinite(duration):
            duration = 0
        source, key = identity(song, index)
        style = '\n\n'.join(str(v) for v in (snapshot.get('style'), song['request'].get('description_prompt')) if v)
        payload = {'source': source, 'song_key': key, 'song_title': snapshot['title'], 'title': req.title.strip(),
                   'lyrics': snapshot.get('lyrics') or '', 'style_prompt': style,
                   'duration_ms': max(0, round(duration * 1000)), 'instrumental': bool(song['request'].get('instrumental')),
                   'source_job_id': job_id, 'source_audio_index': index, 'karaoke': karaoke,
                   'transfer_id': str(req.transfer_id), 'overwrite': req.overwrite, 'expected_revision': req.expected_revision}
        with path.open('rb') as audio:
            return await story_request('POST', f'/v1/projects/{req.project_id}/mv/transfers',
                                       data={'payload': json.dumps(payload, ensure_ascii=False)}, files={'file': (path.name, audio, 'application/octet-stream')})
