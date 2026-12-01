"""Workspace activity is derived from visible song creation dates, not edit time."""
import json


def sync_workspace_updates(db):
    if not db.in_transaction:
        db.execute('BEGIN IMMEDIATE')
    metadata = {(r['job_id'], r['song_index']): r['group_name']
                for r in db.execute('SELECT job_id,song_index,group_name FROM music_metadata')}
    deleted = {(r['job_id'], r['song_index'])
               for r in db.execute('SELECT job_id,song_index FROM music_song_trash')}
    dates, first_dates = {}, {}
    rows = db.execute("""SELECT id,created,request,result FROM jobs WHERE service='music'
        AND id NOT IN (SELECT job_id FROM music_trash)
        AND COALESCE(json_extract(request,'$.operation'),'') NOT IN ('analyze','transcribe')""")
    for row in rows:
        request = json.loads(row['request'])
        files = (json.loads(row['result'] or '{}') or {}).get('files', [])
        count = len(files) or request.get('count') or 1
        created = row['created']
        if created is None:
            continue
        for index in range(count):
            if (row['id'], index) in deleted:
                continue
            name = metadata.get((row['id'], index), request.get('source_group', request.get('workspace', '')))
            dates[name] = max(dates.get(name, created), created)
            first_dates[name] = min(first_dates.get(name, created), created)
    # Recover legacy groups that have songs but no workspace row yet.
    db.executemany('INSERT OR IGNORE INTO music_workspaces (name,created) VALUES (?,?)',
                   ((name, created) for name, created in first_dates.items() if name))
    existing = db.execute('SELECT name,updated FROM music_workspaces').fetchall()
    changes = [(dates.get(r['name']), r['name']) for r in existing if r['updated'] != dates.get(r['name'])]
    db.executemany('UPDATE music_workspaces SET updated=? WHERE name=?', changes)
    return dates
