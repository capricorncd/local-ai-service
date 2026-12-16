"""LAN music library with a separate, revocable listening credential."""
import ipaddress
import json
import math
import os
import secrets
import socket
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import Depends, HTTPException, Request
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field, StrictBool

from .lyrics_text_edits import recording_lyrics
from .core import AUDIO_EXTENSIONS, connect


class MobileAnnotation(BaseModel):
    model_config = ConfigDict(extra='forbid')
    rating: int | None = Field(default=None, strict=True, ge=0, le=5)
    favorite: StrictBool | None = None


class MobileQR(BaseModel):
    url: str = Field(max_length=512)


def register_music_mobile(app, manager, secured):
    token_path = manager.home / 'mobile-token'
    lock = threading.RLock()
    tickets = {}
    mobile_token = token_path.read_text('utf-8').strip() if token_path.exists() else ''
    bearer = HTTPBearer(auto_error=False)

    def mobile_auth(credentials: HTTPAuthorizationCredentials | None = Depends(bearer)):
        with lock:
            if not mobile_token or not credentials or not secrets.compare_digest(credentials.credentials.encode('utf-8'), mobile_token.encode('utf-8')):
                raise HTTPException(401, '手机访问链接已失效，请在电脑端重新扫码')

    def access(request):
        addresses = set()
        try:
            for result in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
                address = ipaddress.ip_address(result[4][0])
                if address.is_private and not address.is_loopback and not address.is_link_local:
                    addresses.add(str(address))
        except OSError:
            pass
        port = request.url.port or (443 if request.url.scheme == 'https' else 80)
        return {'token': mobile_token, 'urls': [f'http://{host}:{port}/mobile/' for host in sorted(addresses)],
                'local_url': f'http://127.0.0.1:{port}/mobile/'}

    @app.post('/v1/music/mobile-access', dependencies=secured)
    def mobile_access(request: Request):
        nonlocal mobile_token
        with lock:
            if not mobile_token:
                mobile_token = secrets.token_urlsafe(32)
                token_path.write_text(mobile_token, 'utf-8')
            return access(request)

    @app.post('/v1/music/mobile-access/reset', dependencies=secured)
    def reset_mobile_access(request: Request):
        nonlocal mobile_token
        with lock:
            mobile_token = secrets.token_urlsafe(32)
            token_path.write_text(mobile_token, 'utf-8')
            tickets.clear()
            return access(request)

    @app.post('/v1/music/mobile-access/qr', dependencies=secured)
    def mobile_qr(value: MobileQR):
        try:
            url = urlsplit(value.url)
            _ = url.port
        except ValueError:
            raise HTTPException(422, '手机访问地址无效')
        if url.scheme not in ('http', 'https') or not url.hostname or url.username or url.password or url.query or url.fragment or url.path != '/mobile/':
            raise HTTPException(422, '请输入以 /mobile/ 结尾的手机访问地址')
        try:
            import qrcode
        except ImportError:
            raise HTTPException(503, '请更新 API 运行环境：缺少 qrcode 依赖')
        with lock:
            if not mobile_token:
                raise HTTPException(409, '请先创建手机访问入口')
            target = value.url + '#access=' + mobile_token
        qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, border=4)
        qr.add_data(target)
        qr.make(fit=True)
        return {'url': target, 'matrix': qr.get_matrix()}

    mobile_secured = [Depends(mobile_auth)]

    @app.get('/mobile/api/library', dependencies=mobile_secured)
    def library(since: int | None = None):
        # Bulk reads include older generated jobs and imports without the desktop's
        # 200-job limit. Never send local paths, prompts or service configuration.
        from .music_workspace_dates import sync_workspace_updates
        from .music_revisions import music_revisions
        with connect(manager.db_path) as db:
            revision = music_revisions(db)
            if since == revision['catalog']:
                return {'music_revision': revision}
            workspace_updates = sync_workspace_updates(db)
            # The full response and its revision must describe the same SQLite snapshot.
            revision = music_revisions(db)
            rows = db.execute("""SELECT id,created,request,result FROM jobs WHERE service='music'
                AND status='succeeded' AND id NOT IN (SELECT job_id FROM music_trash)
                ORDER BY created DESC,id""").fetchall()
            metadata = {(r['job_id'], r['song_index']): dict(r) for r in db.execute('SELECT * FROM music_metadata')}
            annotations = {(r['job_id'], r['song_index']): dict(r) for r in db.execute('SELECT * FROM music_annotations')}
            deleted = {(r['job_id'], r['song_index']) for r in db.execute('SELECT job_id,song_index FROM music_song_trash')}
            albums = [dict(r) for r in db.execute("SELECT name,title,description,genre,created,updated,cover IS NOT NULL AS has_cover FROM music_workspaces ORDER BY created,name")]
            collection_marks = {(r['kind'],r['workspace_name']):{'rating':r['rating'],'favorite':bool(r['favorite'])} for r in db.execute('SELECT * FROM music_collection_annotations')}
            memberships = {(r['job_id'], r['song_index']): dict(r) for r in db.execute('SELECT * FROM music_album_songs')}
            covers = {(r['job_id'], r['song_index']): r['id'] for r in db.execute('SELECT id,job_id,song_index FROM music_song_covers WHERE selected=1 AND deleted_at IS NULL')}
            languages = {(r['job_id'], r['song_index']): r['language'] for r in db.execute('SELECT job_id,song_index,language FROM music_song_languages')}
        songs = []
        for row in rows:
            request = json.loads(row['request'])
            if request.get('operation') in ('analyze', 'transcribe'):
                continue
            files = json.loads(row['result'] or '{}').get('files', [])
            for index in range(len(files) or (1 if request.get('import_source') else 0)):
                key = (row['id'], index)
                if key in deleted:
                    continue
                file = files[index] if index < len(files) else {}
                meta, annotation = metadata.get(key, {}), annotations.get(key, {})
                titles = request.get('song_titles') or []
                member = memberships.get(key)
                songs.append({'job_id': row['id'], 'index': index,
                              'title': meta.get('title') or file.get('title') or (titles[index] if index < len(titles) else request.get('title')) or f'歌曲 {row["id"][:8]}_{index+1}',
                              'workspace': meta.get('group_name', request.get('source_group', request.get('workspace', ''))),
                              'duration': file.get('duration') or request.get('source_duration') or 0,
                              'playable': bool(file.get('path')),
                              'rating': annotation.get('rating', 0), 'favorite': bool(annotation.get('favorite', False)),
                              'cover_id': covers.get(key), 'track_number': meta.get('track_number', 0),
                              'language': languages.get(key, 'und'), 'created': row['created'],
                              'in_album': bool(member), 'position': member['position'] if member else None})
        known = {a['name'] for a in albums}
        for name in sorted({s['workspace'] for s in songs} - known):
            albums.append({'name': name, 'title': '', 'description': '', 'genre': '', 'has_cover': False, 'created':0})
        for album in albums:
            album['album_count'] = sum(s['workspace'] == album['name'] and s['in_album'] for s in songs)
            annotation=collection_marks.get(('album',album['name']),{})
            album['has_album'] = bool(album['album_count'] or album['title'] or album['description'] or album['genre'] or album['has_cover'] or annotation.get('rating') or annotation.get('favorite'))
            album['title'] = album['title'] or album['name'] or '未分组'
            album['count'] = sum(s['workspace'] == album['name'] for s in songs)
        return {'music_revision': revision, 'workspaces': [{**album,'updated':workspace_updates.get(album['name']),**collection_marks.get(('workspace',album['name']),{'rating':0,'favorite':False})} for album in albums],
                'albums': [{**{k:v for k,v in album.items() if k != 'updated'},'count':album['album_count'],**collection_marks.get(('album',album['name']),{'rating':0,'favorite':False})} for album in albums if album['has_album']], 'songs': songs}

    @app.get('/v1/music/albums', dependencies=secured)
    def album_catalog():
        with connect(manager.db_path) as db:
            rows = db.execute("""SELECT w.name,w.title,w.description,w.genre,w.created,w.cover IS NOT NULL AS has_cover,
                COALESCE(m.rating,0) AS rating,COALESCE(m.favorite,0) AS favorite,
                (SELECT COUNT(*) FROM music_album_songs a JOIN jobs j ON j.id=a.job_id
                 WHERE a.workspace_name=w.name AND j.service='music' AND j.status='succeeded'
                 AND a.song_index<COALESCE(json_array_length(j.result,'$.files'),0)
                 AND j.id NOT IN (SELECT job_id FROM music_trash)
                 AND NOT EXISTS (SELECT 1 FROM music_song_trash t WHERE t.job_id=a.job_id AND t.song_index=a.song_index)) AS count
                FROM music_workspaces w LEFT JOIN music_collection_annotations m ON m.kind='album' AND m.workspace_name=w.name
                ORDER BY w.created,w.name""").fetchall()
        return [{**dict(row),'title':row['title'] or row['name'],'favorite':bool(row['favorite'])} for row in rows
                if row['count'] or row['title'] or row['description'] or row['genre'] or row['has_cover'] or row['rating'] or row['favorite']]

    @app.get('/mobile/api/cover', dependencies=mobile_secured)
    def cover(name: str):
        from fastapi.responses import Response
        with connect(manager.db_path) as db:
            row = db.execute('SELECT cover,cover_mime FROM music_workspaces WHERE name=?', (name,)).fetchone()
        if not row or not row['cover']:
            raise HTTPException(404, '暂无封面')
        return Response(row['cover'], media_type=row['cover_mime'], headers={'Cache-Control': 'private, no-store'})

    def song_file(job_id, index):
        job = manager.job(job_id)
        files = (job['result'] or {}).get('files', [])
        if job['service'] != 'music' or job['status'] != 'succeeded' or index < 0 or index >= len(files) or index in job.get('deleted_indices', []):
            raise HTTPException(404, '歌曲不存在')
        path = Path(files[index].get('path', ''))
        if not path.is_file() or path.suffix.lower() not in AUDIO_EXTENSIONS:
            raise HTTPException(404, '找不到本地音频文件')
        return path

    @app.get('/mobile/api/songs/{job_id}/{index}/cover', dependencies=mobile_secured)
    def song_cover(job_id: str, index: int):
        from fastapi.responses import Response
        from .music_song_covers import song_cover_images
        selected, album = song_cover_images(manager, job_id, index)
        if selected:
            image, mime = selected['image'], selected['mime']
        elif album and album['cover']:
            image, mime = album['cover'], album['cover_mime']
        else:
            raise HTTPException(404, '暂无封面')
        return Response(image, media_type=mime, headers={'Cache-Control':'private, no-store'})

    @app.get('/mobile/api/songs/{job_id}/{index}/lyrics', dependencies=mobile_secured)
    def song_lyrics(job_id: str, index: int):
        song = manager.job(job_id)
        count = len((song.get('result') or {}).get('files', [])) or (1 if song['request'].get('import_source') else 0)
        if song['service'] != 'music' or song['status'] != 'succeeded' or song['request'].get('operation') in ('analyze','transcribe') or not 0 <= index < count or index in song.get('deleted_indices', []):
            raise HTTPException(404, '歌曲不存在')
        with connect(manager.db_path) as db:
            # Match desktop selection: do not reuse timing made for replaced audio,
            # or silently fall back to an older result while a new job is pending.
            aligned = db.execute("""SELECT status,result FROM jobs WHERE service='lyrics'
                AND COALESCE(json_extract(request, '$.source_audio_stale'),0)=0
                AND json_extract(request, '$.source_job_id')=?
                AND json_extract(request, '$.source_audio_index')=?
                ORDER BY created DESC LIMIT 1""", (job_id, index)).fetchone()
            translations = [dict(row) for row in db.execute("""SELECT language,lyrics FROM music_lyric_translations
                WHERE job_id=? AND song_index=? AND deleted_at IS NULL ORDER BY created,language""", (job_id, index))]
        karaoke = (json.loads(aligned['result'] or '{}').get('karaoke') or {}) if aligned and aligned['status'] == 'succeeded' else {}
        lines = []
        for line in karaoke.get('lines', []):
            start, end = line.get('start_ms'), line.get('end_ms')
            valid = (type(start) in (int, float) and type(end) in (int, float)
                     and math.isfinite(start) and math.isfinite(end) and 0 <= start < end)
            public_line = {'text': str(line.get('text') or ''),
                           'start_ms': start if valid else None, 'end_ms': end if valid else None}
            words = []
            for word in line.get('words', []) if isinstance(line.get('words'), list) else []:
                if not isinstance(word, dict) or not isinstance(word.get('text'), str):
                    continue
                a, b = word.get('start_ms'), word.get('end_ms')
                timed = (valid and type(a) in (int, float) and type(b) in (int, float)
                         and math.isfinite(a) and math.isfinite(b) and start <= a < b <= end)
                words.append({'text': word['text'], 'start_ms': a if timed else None,
                              'end_ms': b if timed else None})
            if words:
                public_line['words'] = words
            parts = line.get('vocal_parts')
            if isinstance(parts, list):
                selected = [part for part in ('male', 'female', 'chorus') if part in parts]
                if selected:
                    public_line['vocal_parts'] = selected
            lines.append(public_line)
        return {'lyrics': recording_lyrics(song['request'], index), 'lines': lines, 'translations': translations,
                'vocal_colors': manager.config.vocal_colors.model_dump()}

    @app.patch('/mobile/api/songs/{job_id}/{index}/annotation', dependencies=mobile_secured)
    def annotate(job_id: str, index: int, value: MobileAnnotation):
        if value.rating is None and value.favorite is None:
            raise HTTPException(422, '请提供评分或收藏状态')
        job = manager.job(job_id)
        count = len((job['result'] or {}).get('files', [])) or (1 if job['request'].get('import_source') else 0)
        if job['service'] != 'music' or job['status'] != 'succeeded' or index < 0 or index >= count or index in job.get('deleted_indices', []):
            raise HTTPException(404, '歌曲不存在')
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            db.execute('INSERT OR IGNORE INTO music_annotations VALUES (?,?,0,0)', (job_id, index))
            if value.rating is not None:
                db.execute('UPDATE music_annotations SET rating=? WHERE job_id=? AND song_index=?', (value.rating, job_id, index))
            if value.favorite is not None:
                db.execute('UPDATE music_annotations SET favorite=? WHERE job_id=? AND song_index=?', (int(value.favorite), job_id, index))
            result = db.execute('SELECT rating,favorite FROM music_annotations WHERE job_id=? AND song_index=?', (job_id, index)).fetchone()
        return {'rating': result['rating'], 'favorite': bool(result['favorite'])}

    @app.post('/mobile/api/songs/{job_id}/{index}/playback', dependencies=mobile_secured)
    def playback(job_id: str, index: int):
        song_file(job_id, index)
        ticket = secrets.token_urlsafe(32)
        now = time.monotonic()
        with lock:
            for key in list(tickets):
                if tickets[key][2] <= now:
                    del tickets[key]
            if len(tickets) >= 256:
                del tickets[next(iter(tickets))]
            tickets[ticket] = (job_id, index, now + 21600)
        return {'url': '/mobile/stream/' + ticket}

    @app.get('/mobile/stream/{ticket}')
    def stream(ticket: str):
        with lock:
            entry = tickets.get(ticket)
        if not entry or entry[2] <= time.monotonic():
            raise HTTPException(404, '播放链接已过期，请重新点击歌曲')
        return FileResponse(song_file(entry[0], entry[1]), headers={'Cache-Control': 'private, no-store'})

    @app.post('/mobile/api/songs/{job_id}/{index}/played', dependencies=mobile_secured)
    def played(job_id: str, index: int):
        return manager.mark_music_played(job_id, index)

    web = Path(os.environ.get('LOCAL_AI_WEB_DIST', str(Path(__file__).resolve().parents[1] / 'dist')))

    @app.get('/mobile', include_in_schema=False)
    def mobile_redirect():
        return RedirectResponse('/mobile/')

    @app.get('/mobile/', include_in_schema=False)
    def mobile_page():
        if not (web / 'mobile.html').is_file():
            raise HTTPException(503, '手机页面尚未构建，请运行 npm run build')
        return FileResponse(web / 'mobile.html', headers={'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'})

    # Mount last so the scoped API and stream routes always take precedence.
    app.mount('/mobile/assets', StaticFiles(directory=web / 'assets', check_dir=False), name='mobile-assets')
