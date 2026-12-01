"""Versioned song artwork; original image bytes and metadata are retained."""
import base64
import binascii
import time
import uuid
from typing import Literal
from urllib.parse import quote

from fastapi import HTTPException
from pydantic import Field

from .core import connect
from .models import StrictModel


class NewSongCover(StrictModel):
    name: str = Field(default='', max_length=200)
    cover_base64: str = Field(max_length=8_000_000)
    cover_mime: Literal['image/png', 'image/jpeg', 'image/webp']


class SongCoverSelection(StrictModel):
    cover_id: str | None = Field(..., max_length=64)


def require_song(manager, job_id, index):
    song = manager.job(job_id)
    count = len((song.get('result') or {}).get('files', [])) or (1 if song['request'].get('import_source') else 0)
    if song['service'] != 'music' or song['status'] != 'succeeded' or song['request'].get('operation') in ('analyze','transcribe') or not 0 <= index < count or index in song.get('deleted_indices', []):
        raise HTTPException(404, '歌曲不存在')
    return song


def song_cover_images(manager, job_id, index):
    song = require_song(manager, job_id, index)
    workspace = song.get('song_metadata', {}).get(str(index), {}).get('group', song['request'].get('source_group', song['request'].get('workspace', '')))
    with connect(manager.db_path) as db:
        selected = db.execute('SELECT id,image,mime FROM music_song_covers WHERE job_id=? AND song_index=? AND selected=1 AND deleted_at IS NULL', (job_id, index)).fetchone()
        album = db.execute('SELECT cover,cover_mime FROM music_workspaces WHERE name=?', (workspace,)).fetchone()
    return selected, album


def data_url(image, mime):
    return 'data:' + mime + ';base64,' + base64.b64encode(image).decode('ascii')


def register_song_covers(app, manager, secured):
    route = '/v1/music/jobs/{job_id}/songs/{index}/covers'

    @app.get(route, dependencies=secured)
    def list_song_covers(job_id: str, index: int):
        selected, album = song_cover_images(manager, job_id, index)
        with connect(manager.db_path) as db:
            rows = db.execute('SELECT id,name,created,selected FROM music_song_covers WHERE job_id=? AND song_index=? AND deleted_at IS NULL ORDER BY created,id', (job_id, index)).fetchall()
        base = f'/v1/music/jobs/{quote(job_id, safe="")}/songs/{index}/covers/'
        album_cover = data_url(album['cover'], album['cover_mime']) if album and album['cover'] else None
        return {'covers': [{'id':r['id'], 'name':r['name'], 'created':r['created'], 'is_selected':bool(r['selected']), 'url':base+r['id']} for r in rows],
                'selected_id':selected['id'] if selected else None, 'album_cover':album_cover,
                'effective_source':'song' if selected else 'album' if album_cover else 'none'}

    @app.post(route, dependencies=secured, status_code=201)
    def add_song_cover(job_id: str, index: int, cover: NewSongCover):
        require_song(manager, job_id, index)
        try:
            image = base64.b64decode(cover.cover_base64, validate=True)
        except (ValueError, binascii.Error):
            raise HTTPException(422, '封面数据无效')
        if not image or len(image) > 5 * 1024 * 1024:
            raise HTTPException(413, '封面图片不能超过 5 MB')
        signatures = {'image/png':image.startswith(b'\x89PNG\r\n\x1a\n'), 'image/jpeg':image.startswith(b'\xff\xd8\xff'),
                      'image/webp':image.startswith(b'RIFF') and image[8:12] == b'WEBP'}
        if not signatures[cover.cover_mime]:
            raise HTTPException(415, '封面格式无效')
        cover_id = uuid.uuid4().hex
        with connect(manager.db_path) as db:
            db.execute('INSERT INTO music_song_covers (id,job_id,song_index,name,image,mime,created) VALUES (?,?,?,?,?,?,?)',
                       (cover_id,job_id,index,cover.name.strip() or '封面 '+cover_id[:8],image,cover.cover_mime,time.time()))
        return {'id':cover_id, **list_song_covers(job_id,index)}

    @app.put(route + '/selection', dependencies=secured)
    def select_song_cover(job_id: str, index: int, value: SongCoverSelection):
        require_song(manager, job_id, index)
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            if value.cover_id is not None and not db.execute('SELECT 1 FROM music_song_covers WHERE id=? AND job_id=? AND song_index=? AND deleted_at IS NULL', (value.cover_id,job_id,index)).fetchone():
                raise HTTPException(404, '封面版本不存在')
            db.execute('UPDATE music_song_covers SET selected=0 WHERE job_id=? AND song_index=?', (job_id,index))
            if value.cover_id is not None:
                db.execute('UPDATE music_song_covers SET selected=1 WHERE id=?', (value.cover_id,))
        return list_song_covers(job_id,index)

    @app.get(route + '/{cover_id}', dependencies=secured)
    def read_song_cover(job_id: str, index: int, cover_id: str):
        require_song(manager, job_id,index)
        with connect(manager.db_path) as db:
            row = db.execute('SELECT image,mime FROM music_song_covers WHERE id=? AND job_id=? AND song_index=? AND deleted_at IS NULL', (cover_id,job_id,index)).fetchone()
        if not row:
            raise HTTPException(404, '封面版本不存在')
        return {'cover':data_url(row['image'],row['mime'])}

    @app.delete(route + '/{cover_id}', dependencies=secured)
    def remove_song_cover(job_id: str, index: int, cover_id: str):
        require_song(manager,job_id,index)
        with connect(manager.db_path) as db:
            if not db.execute('UPDATE music_song_covers SET deleted_at=?,selected=0 WHERE id=? AND job_id=? AND song_index=? AND deleted_at IS NULL', (time.time(),cover_id,job_id,index)).rowcount:
                raise HTTPException(404, '封面版本不存在')
        return list_song_covers(job_id,index)
