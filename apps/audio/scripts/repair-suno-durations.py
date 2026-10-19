"""Backfill imported audio durations, preserving media and all other metadata."""
import argparse
from datetime import datetime, timezone
import json
import math
from pathlib import Path
import sqlite3
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from server.music_duration import AudioDurations, fill_import_duration


def repair(database, backup_dir, apply=False, ffmpeg=''):
    reader = AudioDurations()
    with sqlite3.connect(database, timeout=30) as db:
        rows = db.execute("""SELECT id,request,result FROM jobs
            WHERE json_extract(request,'$.import_source')='suno-library'
            AND json_array_length(result,'$.files')>0
            AND (COALESCE(json_extract(result,'$.files[0].duration'),0)<=0
                 OR COALESCE(json_extract(request,'$.source_duration'),0)<=0)""").fetchall()
        recovered = []
        for job_id, request, result in rows:
            song = {'request': json.loads(request), 'result': json.loads(result)}
            duration = fill_import_duration(song, reader, ffmpeg)
            if duration is not None:
                recovered.append((duration, duration, job_id))
        report = {'checked': len(rows), 'recovered': len(recovered), 'unavailable': len(rows)-len(recovered), 'applied': False}
        if apply and recovered:
            backup_dir = Path(backup_dir)
            backup_dir.mkdir(parents=True, exist_ok=True)
            backup = backup_dir / ('jobs-before-duration-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.sqlite3')
            with sqlite3.connect(backup) as dest:
                db.backup(dest)
            with db:
                db.executemany("UPDATE jobs SET result=json_set(result,'$.files[0].duration',?),request=json_set(request,'$.source_duration',?) WHERE id=?", recovered)
            for duration, _, job_id in recovered:
                saved = db.execute("SELECT json_extract(result,'$.files[0].duration'),json_extract(request,'$.source_duration') FROM jobs WHERE id=?", (job_id,)).fetchone()
                if any(value is None or not math.isclose(value, duration, rel_tol=1e-12, abs_tol=1e-6) for value in saved):
                    raise ValueError(f'Duration verification failed: {job_id}')
            report.update(applied=True, backup=str(backup), verified=len(recovered))
        return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--database', required=True)
    parser.add_argument('--backup-dir', required=True)
    parser.add_argument('--ffmpeg', default='')
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--report')
    args = parser.parse_args()
    report = repair(args.database, args.backup_dir, args.apply, args.ffmpeg)
    if args.report:
        Path(args.report).write_text(json.dumps(report, indent=2), 'utf-8')
    print(json.dumps(report, indent=2))
