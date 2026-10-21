"""Import a SUNO Library scan into the music list without copying media.

Uses stable source keys, a single transaction and a SQLite backup. Does not start
Manager or inference, and never changes existing jobs, audio or source metadata.
"""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import sqlite3
import time
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server.music_duration import AudioDurations, positive_duration


def import_library(source, downloads, database, backup_dir, apply=False):
    downloads = Path(downloads).resolve(strict=True)
    database = Path(database).resolve(strict=True)
    payload = json.loads(Path(source).read_text('utf-8'))
    if payload.get('warnings'):
        raise ValueError('Source scan has warnings; resolve them before importing')
    songs = payload['songs']
    if len({song['key'] for song in songs}) != len(songs):
        raise ValueError('Duplicate source keys')
    now = time.time()
    records = []
    durations = AudioDurations()
    skipped_no_audio = 0
    for song in songs:
        key = song['key']
        job_id = 'suno-' + hashlib.sha256((str(downloads).casefold() + '\0' + key).encode()).hexdigest()[:32]
        created = datetime.fromisoformat(song['createdAt'].replace('Z', '+00:00'))
        if created.tzinfo is None:
            raise ValueError(f'Ambiguous timestamp: {key}')
        request = {
            'operation': 'import', 'import_source': 'suno-library',
            'source_key': key, 'source_root': str(downloads),
            'title': song['title'], 'song_titles': [song['title']],
            'source_group': song['workspace'], 'workspace': song['workspace'],
            'style': song['prompt'], 'lyrics': song['lyrics'],
            'description_prompt': song['descriptionPrompt'],
            'source_created_at': song['createdAt'],
            'source_time_kind': 'file_modified' if '::file:' in key else 'generated',
            'source_duration': song['duration'], 'instrumental': song['instrumental'],
            'categories': song['categories'], 'count': 1,
            'source_files': song['files'],
        }
        candidates = []
        for entry in song['files']:
            path = (downloads / entry['path']).resolve(strict=True)
            if not path.is_relative_to(downloads) or not path.is_file():
                raise ValueError(f'Invalid source file: {entry["path"]}')
            if entry['format'] in ('wav', 'mp3') and path.suffix.lower() == '.' + entry['format']:
                candidates.append(path)
        candidates.sort(key=lambda path: (path.suffix.lower() != '.wav', str(path)))
        if not candidates:
            skipped_no_audio += 1
            continue
        files = []
        if candidates:
            audio = candidates[0]
            duration = song['duration'] if positive_duration(song['duration']) else durations.read(audio)
            request['source_duration'] = duration
            files.append({'path': str(audio), 'url': f'/v1/jobs/{job_id}/files/0',
                          'title': song['title'], 'duration': duration,
                          'external': True})
        result = {'model': 'SUNO ' + song['model'] if song['model'] else 'SUNO Library', 'files': files, 'scores': []}
        records.append((job_id, created.timestamp(), request, result, song))
    with closing(sqlite3.connect(str(database), timeout=30)) as db:
        db.execute('PRAGMA query_only=ON')
        existing = {row[0] for row in db.execute('SELECT id FROM jobs')}
        active = db.execute("SELECT COUNT(*) FROM jobs WHERE status IN ('queued','running')").fetchone()[0]
    pending = [record for record in records if record[0] not in existing]
    report = {'source_songs': len(songs), 'skipped_no_audio': skipped_no_audio, 'added': len(pending), 'already_present': len(records)-len(pending),
              'workspaces': len({record[4]['workspace'] for record in records}),
              'audio_references': sum(bool(record[3]['files']) for record in records),
              'metadata_only': sum(not record[3]['files'] for record in records),
              'copied_audio_files': 0, 'active_jobs': active, 'applied': False,
              'database': str(database)}
    if not apply or not pending:
        return report
    backup_dir = Path(backup_dir)
    backup_dir.mkdir(parents=True, exist_ok=True)
    backup = backup_dir / ('jobs-before-suno-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.sqlite3')
    with closing(sqlite3.connect(database, timeout=30)) as db:
        with closing(sqlite3.connect(backup)) as dest:
            db.backup(dest)
        with db:
            db.execute('BEGIN IMMEDIATE')
            for job_id, created, request, result, song in pending:
                db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)', (job_id, 'music', 'succeeded', created, now,
                           json.dumps(request, ensure_ascii=False), json.dumps(result, ensure_ascii=False), None))
                db.execute('INSERT INTO music_metadata VALUES (?,?,?,?)', (job_id, 0, song['title'], song['workspace']))
                db.execute('INSERT OR IGNORE INTO music_workspaces VALUES (?,?)', (song['workspace'], now))
                db.execute('INSERT INTO music_annotations VALUES (?,?,?,?)', (job_id, 0, song['rating'], 0))
        for job_id, created, request, result, song in pending:
            saved = db.execute('SELECT created,request,result FROM jobs WHERE id=?', (job_id,)).fetchone()
            if saved is None or saved[0] != created or json.loads(saved[1]) != request or json.loads(saved[2]) != result:
                raise ValueError(f'Import verification failed: {song["key"]}')
    report.update(applied=True, backup=str(backup), verified_songs=len(pending))
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True)
    parser.add_argument('--downloads', required=True)
    parser.add_argument('--database', required=True)
    parser.add_argument('--backup-dir', required=True)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--report')
    args = parser.parse_args()
    report = import_library(args.source, args.downloads, args.database, args.backup_dir, args.apply)
    if args.report:
        Path(args.report).write_text(json.dumps(report, ensure_ascii=False, indent=2), 'utf-8')
    print(json.dumps(report, ensure_ascii=False, indent=2))
