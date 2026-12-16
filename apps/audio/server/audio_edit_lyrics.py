"""Carry saved lyric timings through edits to their source recording."""
import json
import os
import shutil
import subprocess
import time
import uuid
from contextlib import ExitStack
from pathlib import Path
from fastapi import HTTPException

from .lyrics_worker import exports
from .music_playback_versions import file_key


def remap_timeline(karaoke, clips, duration_ms):
    # Round the cumulative cut once per clip. Every timestamp inside a retained
    # clip shifts by exactly the same integer number of milliseconds.
    spans = []
    retained = 0.0
    for start, end in clips:
        spans.append((start * 1000, end * 1000, round((start - retained) * 1000), round(retained * 1000)))
        retained += end - start

    def position(ms):
        if ms is None:
            return None
        for start, end, removed_ms, retained_ms in spans:
            if ms < start:
                return min(duration_ms, retained_ms)
            if ms < end:
                return min(duration_ms, max(retained_ms, ms - removed_ms))
        return duration_ms

    for line in karaoke['lines']:
        for item in [line, *line['words']]:
            start, end = item['start_ms'], item['end_ms']
            mapped_start, mapped_end = position(start), position(end)
            if mapped_start is None and mapped_end == 0:
                mapped_end = None
            if mapped_start is not None and (mapped_start == mapped_end or mapped_start >= duration_ms):
                mapped_start = mapped_end = None
            if start is not None and end is not None and (mapped_start is None or mapped_end - mapped_start < end - start):
                item['needs_review'] = True
            item.update(start_ms=mapped_start, end_ms=mapped_end)
    karaoke['duration_ms'] = duration_ms
    karaoke['review_count'] = sum(bool(w.get('needs_review')) for line in karaoke['lines'] for w in line['words'])


def publish_alignment(db, manager, row, result, source, rollback):
    """Publish new exports as one job, keeping the previous job and its files intact."""
    new_id = uuid.uuid4().hex
    output = Path(manager.active.lyrics.output_dir) / new_id
    output.mkdir(parents=True)
    rollback.callback(shutil.rmtree, output)
    data = result['karaoke']
    files = exports(data, output)
    if any(f.get('kind') == 'audio' for f in result['files']):
        preview = output / 'source.wav'
        subprocess.run([manager.active.music.ffmpeg, '-nostdin', '-v', 'error', '-i', str(source),
                        '-map', '0:a:0', '-vn', '-ar', '16000', '-ac', '1', str(preview)],
                       check=True, capture_output=True, timeout=600,
                       creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
        files.append({'path': str(preview), 'kind': 'audio', 'format': 'wav',
                      'sample_rate': 16000, 'duration': data['duration_ms'] / 1000})
    for index, file in enumerate(files):
        file['url'] = f'/v1/jobs/{new_id}/files/{index}'
    origin = json.loads(row['request'])
    origin.pop('source_audio_stale', None)
    origin.update(input_path=str(source), source_audio_file_id=file_key(source), edited_from_alignment=row['id'])
    # Keep this alignment's rank relative to alignments of other playback versions.
    db.execute('INSERT INTO jobs (id,service,status,created,updated,request,result) VALUES (?,?,?,?,?,?,?)',
               (new_id, 'lyrics', 'succeeded', row['created'], time.time(), json.dumps(origin, ensure_ascii=False),
                json.dumps({**result, 'files': files}, ensure_ascii=False)))
    return new_id


def has_timing_cut(clips, source_duration, output_duration):
    # Compressed containers can report encoder padding after the decoded waveform.
    # A full-length render with identical duration must keep the saved timeline.
    removed_before_tail = clips[0][0] + sum(start - end for (_, end), (start, _) in zip(clips, clips[1:]))
    return (round(removed_before_tail * 1000) > 0 or
            (round(source_duration * 1000) != round(output_duration * 1000) and
             round((source_duration - clips[-1][1]) * 1000) > 0))


def sync_edit_lyrics(db, manager, job_id, index, path, old_key, clips, source_duration, output_duration, rollback):
    rows = db.execute("""SELECT id,status,created,request,result FROM jobs WHERE service='lyrics'
        AND json_extract(request,'$.source_job_id')=? AND json_extract(request,'$.source_audio_index')=?
        AND COALESCE(json_extract(request,'$.source_audio_stale'),0)=0 ORDER BY created DESC""",
                      (job_id, index)).fetchall()
    cuts_time = has_timing_cut(clips, source_duration, output_duration)
    previous = {}
    for row in rows:
        origin = json.loads(row['request'])
        if origin.get('source_audio_file_id'):
            if origin['source_audio_file_id'] != old_key:
                continue
        elif origin.get('input_path') and Path(origin['input_path']).resolve() != path.resolve():
            continue
        if not cuts_time:
            db.execute("UPDATE jobs SET request=json_set(request,'$.source_audio_file_id',?) WHERE id=?",
                       (file_key(path), row['id']))
            continue
        db.execute("UPDATE jobs SET request=json_set(request,'$.source_audio_stale',1) WHERE id=?", (row['id'],))
        if previous or row['status'] != 'succeeded' or not row['result']:
            continue
        result = json.loads(row['result'])
        if result.get('karaoke'):
            kept_duration = sum(end - start for start, end in clips)
            remap_timeline(result['karaoke'], clips, round(min(kept_duration, output_duration) * 1000))
            new_id = publish_alignment(db, manager, row, result, path, rollback)
            previous[new_id] = json.loads(row['result'])['karaoke']
    return previous


def recover_backed_up_edits(manager):
    """Recover legacy invalidations only when the original and edited files can both be verified."""
    from .audio_editor import probe, revision
    from .core import connect
    from .music_lyric_text import latest_alignment

    with connect(manager.db_path) as db:
        rows = db.execute("""SELECT id,created,request FROM jobs WHERE service='lyrics' AND status='succeeded'
            AND json_extract(request,'$.source_audio_stale')=1 AND json_type(result,'$.karaoke')='object'
            ORDER BY created DESC""").fetchall()
    seen = set()
    for row in rows:
        origin = json.loads(row['request'])
        song = (origin['source_job_id'], origin['source_audio_index'])
        if song in seen:
            continue
        seen.add(song)
        try:
            with ExitStack() as rollback:
                with connect(manager.db_path) as db:
                    if latest_alignment(db, *song):
                        continue
                    track = manager.job(song[0])
                    file = track['result']['files'][song[1]]
                    edits = file.get('audio_edits', [])
                    # Older overwrites lack the file identity needed to establish
                    # which side of a cut these historical timings belong to.
                    if len(edits) != 1 or not edits[0].get('backup') or song[1] in track.get('deleted_indices', []):
                        continue
                    path, backup = Path(file['path']), Path(edits[0]['backup'])
                    if (not path.is_file() or not backup.is_file() or revision(path) != file.get('audio_revision')
                            or revision(path, stat=backup.stat()) != edits[0]['revision']):
                        continue
                    if origin.get('source_audio_file_id'):
                        if origin['source_audio_file_id'] != file_key(backup):
                            continue
                    elif not origin.get('input_path') or Path(origin['input_path']).resolve() != path.resolve():
                        continue
                    if row['created'] >= path.stat().st_mtime:
                        continue
                    source_duration = probe(manager.active.music.ffmpeg, backup)['duration']
                    db.execute('BEGIN IMMEDIATE')
                    if latest_alignment(db, *song) or revision(path) != file['audio_revision']:
                        continue
                    db.execute("UPDATE jobs SET request=json_remove(request,'$.source_audio_stale') WHERE id=?",
                               (row['id'],))
                    sync_edit_lyrics(db, manager, *song, path, file_key(backup),
                                     [(c['start'], c['end']) for c in edits[0]['clips']],
                                     source_duration, file['duration'], rollback)
                rollback.pop_all()
        except (OSError, subprocess.SubprocessError, HTTPException, KeyError, IndexError, ValueError) as exc:
            manager.log(f'Could not recover lyrics {row["id"]}: {exc}')
