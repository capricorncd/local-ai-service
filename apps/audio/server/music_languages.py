"""Per-track language, inferred from original lyrics with manual overrides."""
import json
import re
import time
import unicodedata
from collections import Counter
from typing import Literal

from fastapi import HTTPException
from pydantic import Field

from .lyrics_text_edits import recording_lyrics
from .core import connect
from .models import StrictModel

Language = Literal['zh','ja','en','ko','fr','de','es','it','pt','ru','ar','hi','th','vi','id','mul','zxx','und']


class SongLanguageRequest(StrictModel):
    language: Language | None = Field(..., description='语言代码；null 表示恢复按原歌词自动识别')


def infer_language(lyrics, instrumental=False):
    text = re.sub(r'\[[^\]\n]*\]|<\d+:[\d.:]+>', '', str(lyrics or ''))
    counts = Counter()
    for char in text:
        n = ord(char)
        if 0x3040 <= n <= 0x30ff or 0x31f0 <= n <= 0x31ff or 0xff66 <= n <= 0xff9f:
            counts['kana'] += 1
        elif 0xac00 <= n <= 0xd7af or 0x1100 <= n <= 0x11ff or 0x3130 <= n <= 0x318f:
            counts['ko'] += 1
        elif 0x3400 <= n <= 0x9fff or 0x20000 <= n <= 0x3134f:
            counts['han'] += 1
        elif char.isalpha():
            if char.isascii(): counts['en'] += 1
            else: counts['other'] += 1
    if not sum(counts.values()):
        return 'zxx' if instrumental or re.search(r'\[instrumental\]', str(lyrics), re.I) else 'und'
    if counts['kana']:
        counts['ja'] = counts.pop('kana') + counts.pop('han', 0)
    elif counts['ko']:
        counts['ko'] += counts.pop('han', 0)
    else:
        counts['zh'] = counts.pop('han', 0)
    # Multiple scripts with substantial lyric content are kept as multilingual;
    # short English interjections/names do not relabel a whole Japanese song.
    total = sum(counts.values())
    major = [code for code, count in counts.items() if count >= 8 and count / total >= .2]
    if len(major) > 1 and any(code != 'other' for code in major): return 'mul'
    language, _ = counts.most_common(1)[0]
    return language if language != 'other' else 'und'


def seed_languages(db, job_id=None, *, missing_only=False):
    query = "SELECT j.id,j.request,j.result FROM jobs j WHERE j.service='music' AND j.status='succeeded'"
    if missing_only:
        # On startup only inspect songs with an active track that has never been classified.
        query += """ AND j.id NOT IN (SELECT job_id FROM music_trash)
            AND COALESCE(json_extract(j.request,'$.operation'),'') NOT IN ('analyze','transcribe')
            AND EXISTS (SELECT 1 FROM json_each(CASE
                WHEN json_array_length(j.result,'$.files')>0 THEN json_extract(j.result,'$.files')
                WHEN COALESCE(json_extract(j.request,'$.import_source'),'')!='' THEN '[null]' ELSE '[]' END) f
                WHERE NOT EXISTS (SELECT 1 FROM music_song_languages l WHERE l.job_id=j.id AND l.song_index=f.key)
                AND NOT EXISTS (SELECT 1 FROM music_song_trash t WHERE t.job_id=j.id AND t.song_index=f.key))"""
    rows = db.execute(query + (' AND j.id=?' if job_id else ''), (job_id,) if job_id else ()).fetchall()
    if not rows:
        return {'updated':0,'languages':{}}
    existing = {(r['job_id'], r['song_index']): dict(r) for r in db.execute('SELECT job_id,song_index,language,source FROM music_song_languages')}
    deleted = {(r['job_id'], r['song_index']) for r in db.execute('SELECT job_id,song_index FROM music_song_trash')}
    trashed = {r['job_id'] for r in db.execute('SELECT job_id FROM music_trash')}
    recognized = {}
    for row in db.execute("""SELECT request,result FROM jobs WHERE service='lyrics' AND status='succeeded'
        AND COALESCE(json_extract(request,'$.source_audio_stale'),0)=0 ORDER BY created DESC"""):
        request = json.loads(row['request'])
        key = (request.get('source_job_id'), request.get('source_audio_index'))
        if key not in recognized:
            recognized[key] = '\n'.join(str(line.get('text') or '') for line in (json.loads(row['result'] or '{}').get('karaoke') or {}).get('lines', []))
    updated = Counter()
    for row in rows:
        if row['id'] in trashed: continue
        request = json.loads(row['request'])
        if request.get('operation') in ('analyze','transcribe'): continue
        files = json.loads(row['result'] or '{}').get('files', [])
        lyrics = request.get('lyrics') or ''
        if not lyrics and request.get('source_job_id'):
            parent = db.execute('SELECT request FROM jobs WHERE id=?',(request['source_job_id'],)).fetchone()
            if parent: lyrics = recording_lyrics(json.loads(parent['request']), request.get('source_audio_index', 0))
        for index in range(len(files) or (1 if request.get('import_source') else 0)):
            key = (row['id'],index)
            if key in deleted or existing.get(key,{}).get('source') == 'manual' or (missing_only and key in existing): continue
            file = files[index] if index < len(files) else {}
            instrumental = file.get('tag') == 'instrumental' or (not file.get('tag') and request.get('operation') == 'separate' and index == 1)
            language = 'zxx' if instrumental else infer_language(recording_lyrics(request, index) or lyrics or recognized.get(key,''),request.get('instrumental',False))
            if existing.get(key,{}).get('language') == language: continue
            db.execute("""INSERT INTO music_song_languages VALUES (?,?,?,?,?) ON CONFLICT(job_id,song_index)
                DO UPDATE SET language=excluded.language,source=excluded.source,updated=excluded.updated""", (row['id'],index,language,'lyrics',time.time()))
            updated[language] += 1
    return {'updated':sum(updated.values()),'languages':dict(updated)}


def register_music_languages(app,manager,secured):
    @app.put('/v1/music/jobs/{job_id}/songs/{index}/language', dependencies=secured)
    def set_song_language(job_id:str,index:int,value:SongLanguageRequest):
        from .music_song_covers import require_song
        require_song(manager,job_id,index)
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            if value.language is None:
                db.execute('DELETE FROM music_song_languages WHERE job_id=? AND song_index=?',(job_id,index))
                seed_languages(db,job_id)
            else:
                db.execute("""INSERT INTO music_song_languages VALUES (?,?,?,?,?) ON CONFLICT(job_id,song_index)
                    DO UPDATE SET language=excluded.language,source=excluded.source,updated=excluded.updated""",(job_id,index,value.language,'manual',time.time()))
            row=db.execute('SELECT language,source FROM music_song_languages WHERE job_id=? AND song_index=?',(job_id,index)).fetchone()
        return dict(row)

    @app.post('/v1/music/languages/backfill', dependencies=secured)
    def backfill_song_languages():
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            return seed_languages(db)
