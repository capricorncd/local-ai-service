"""Export original lyrics alongside generated recordings, independently of alignment."""
import os
import stat
import threading
import uuid
from contextlib import suppress
from pathlib import Path

from .core import AUDIO_EXTENSIONS, connect
from .lyrics_text_edits import recording_lyrics
from .lyrics_worker import clean_lyrics


_lock = threading.Lock()


def _publish(audio, text, previous):
    if audio.suffix.lower() not in AUDIO_EXTENSIONS or not clean_lyrics(text):
        return
    for part in (*reversed(audio.parents), audio):
        if part.is_symlink() or (os.name == 'nt' and part.is_junction()):
            return
    if not audio.is_file():
        return
    path = audio.with_suffix('.lyrics.txt')
    existing = os.path.lexists(path)
    if existing and (not previous or previous == text or path.is_symlink()):
        return

    publish_bytes(path, text.encode('utf-8'), expected=previous.encode('utf-8') if existing else None)


def publish_bytes(path, content, *, expected=None, replace=False):
    """Atomically publish a complete file. By default an existing file wins."""
    temp = path.with_name('.' + uuid.uuid4().hex + '.tmp')
    stream = temp.open('xb')
    try:
        with stream:
            stream.write(content)
        if expected is not None:
            # Only replace a writable copy that still contains the pre-edit bytes.
            info = path.lstat()
            if not stat.S_ISREG(info.st_mode) or not info.st_mode & 0o222 or not os.access(path, os.W_OK):
                raise PermissionError(f'歌词文件不可写：{path}')
            if info.st_size != len(expected) or path.read_bytes() != expected:
                raise FileExistsError(f'歌词文件已被修改，未覆盖：{path}')
            replace = True
        if replace:
            temp.replace(path)
        elif os.name == 'nt':
            temp.rename(path)  # Windows rename fails if another writer won the race.
        else:
            os.link(temp, path)  # Publish atomically without replacing a new file.
    finally:
        temp.unlink(missing_ok=True)


def _log(manager, message):
    with suppress(OSError):  # The service log may be on the same read-only disk.
        manager.log(message)


def sync_song_text(manager, song_id, *, previous=None, index=None):
    """Fill missing files, updating only copies matching a pre-edit recording."""
    try:
        with _lock:
            song = manager.job(song_id)
            request = song['request']
            if (song['service'] != 'music' or song['status'] != 'succeeded' or request.get('import_source')
                    or request.get('operation') not in (None, '', 'generate')):
                return
            for i, file in enumerate((song['result'] or {}).get('files', [])):
                if (index is not None and i != index) or i in song.get('deleted_indices', []):
                    continue
                try:
                    _publish(Path(file['path']), recording_lyrics(request, i), (previous or {}).get(i))
                except Exception as exc:
                    _log(manager, f'无法同步歌词文本 {song_id}/{i}: {exc}')
    except Exception as exc:
        _log(manager, f'无法读取歌曲歌词 {song_id}: {exc}')


def sync_existing_text(manager):
    """Backfill all successful native generations, including older jobs outside the queue."""
    try:
        with connect(manager.db_path) as db:
            rows = db.execute("""SELECT id FROM jobs WHERE service='music' AND status='succeeded'
                AND COALESCE(json_extract(request,'$.import_source'),'')=''
                AND COALESCE(json_extract(request,'$.operation'),'') IN ('','generate')
                AND id NOT IN (SELECT job_id FROM music_trash)""").fetchall()
        for row in rows:
            sync_song_text(manager, row['id'])
    except Exception as exc:
        _log(manager, f'无法补齐歌词文本：{exc}')
