"""Record removal and recycling of a song's dedicated on-disk directory."""
import json
from pathlib import Path
import time

from fastapi import HTTPException

from . import recycle
from .core import connect, inside
from .music_workspace_dates import sync_workspace_updates


def song_directory(manager, job, index):
    result = job['result'] or {}
    files = result.get('files', [])
    request = job['request']
    if request.get('import_source'):
        root = Path(request.get('source_root') or '')
        if files:
            entry = Path(files[index]['path'])
        else:
            sources = [root / item['path'] for item in request.get('source_files', []) if item.get('path')]
            if not sources or len({p.parent for p in sources}) != 1:
                raise HTTPException(409, '无法确定这首歌的独立目录，可选择删除记录')
            entry = sources[0]
    else:
        entry = Path(files[index]['path'])
        job_id = job['id']
        roots = (Path(manager.active.music.output_dir), Path(manager.config.music.output_dir))
        root = next((r for r in roots if entry.is_relative_to(r / job_id)), None)
        if not root or len(job_id) != 32 or any(ch not in '0123456789abcdef' for ch in job_id):
            raise HTTPException(409, '歌曲文件与生成目录不匹配')
    if not root.is_absolute() or not entry.is_relative_to(root):
        raise HTTPException(409, '歌曲目录不在已登记的音频目录内')
    relative = entry.relative_to(root)
    if len(relative.parts) < 2 or '..' in relative.parts:
        raise HTTPException(409, '这首歌没有独立目录，可选择删除记录')
    path = root
    for part in relative.parts:
        path = path / part
        if path.is_symlink() or path.is_junction():
            raise HTTPException(409, '歌曲路径包含链接，无法回收目录')
    directory = entry.parent.resolve()
    resolved_root = root.resolve()
    if not directory.is_dir() or not directory.is_relative_to(resolved_root) or directory == resolved_root:
        raise HTTPException(409, '歌曲目录不存在或路径无效')
    siblings = [f for i, f in enumerate(files) if i != index]
    siblings.extend(s for s in result.get('scores', []) if s.get('audio_index') != index)
    if any(inside(f['path'], directory) for f in siblings):
        raise HTTPException(409, '该目录由多首歌曲共用，可选择删除记录')
    return directory


def other_song_files(db, manager, job_id):
    # Imports can reference an existing song folder from another job, including
    # through a sidecar or a relocated library. Record-only removals retain ownership.
    roots = {}
    refs = db.execute("""SELECT json_extract(j.request,'$.source_root'), json_extract(f.value,'$.path')
        FROM jobs j, json_each(j.result,'$.files') f WHERE j.service='music' AND j.id<>?
        UNION ALL
        SELECT json_extract(j.request,'$.source_root'), json_extract(f.value,'$.path')
        FROM jobs j, json_each(j.request,'$.source_files') f WHERE j.service='music' AND j.id<>?""", (job_id, job_id))
    for saved_root, value in refs:
        if not value:
            continue
        path = Path(value)
        if saved_root:
            if saved_root not in roots:
                old_root = Path(saved_root)
                roots[saved_root] = (old_root, manager.import_root_overrides.get(old_root, old_root).resolve())
            old_root, current_root = roots[saved_root]
            if path.is_relative_to(old_root):
                path = path.relative_to(old_root)
            path = current_root / path
        yield path


def check_directory_references(db, manager, job_id, index, directory):
    for row in db.execute("SELECT request FROM jobs WHERE status IN ('queued','running')"):
        request = json.loads(row['request'])
        same_song = request.get('source_job_id') == job_id and request.get('source_audio_index') in (None, index)
        if same_song or any(request.get(k) and inside(request[k], directory) for k in ('reference_audio_path','input_path')):
            raise HTTPException(409, '其他任务正在使用歌曲目录，请在任务结束后重试')
    if any(path.is_relative_to(directory) for path in other_song_files(db, manager, job_id)):
        raise HTTPException(409, '该目录包含其他歌曲使用的文件，可选择删除记录')


def remove_song_entry(manager, job, index, *, recycle_files):
    directory = song_directory(manager, job, index) if recycle_files else None
    with connect(manager.db_path) as db:
        db.execute('BEGIN IMMEDIATE')
        if directory is not None:
            check_directory_references(db, manager, job['id'], index, directory)
        db.execute('INSERT INTO music_song_trash VALUES (?,?,?,?)',
                   (job['id'], index, str(directory) if directory else '', time.time()))
        sync_workspace_updates(db)
        if directory is not None:
            try:
                recycle.recycle_directory(directory)
            except Exception as error:
                # Exiting the transaction rolls back both the marker and workspace date.
                raise HTTPException(409, f'无法移入回收站：{error}') from error
