"""Workspace activity is derived from visible song creation dates, not edit time."""
def workspace_stats(db):
    metadata = {(r['job_id'], r['song_index']): r['group_name']
                for r in db.execute('SELECT job_id,song_index,group_name FROM music_metadata')}
    deleted = {(r['job_id'], r['song_index'])
               for r in db.execute('SELECT job_id,song_index FROM music_song_trash')}
    stats = {}
    rows = db.execute("""SELECT id,created,
        COALESCE(NULLIF(json_array_length(result,'$.files'),0),NULLIF(json_extract(request,'$.count'),0),1) AS tracks,
        COALESCE(NULLIF(json_extract(request,'$.source_group'),''),json_extract(request,'$.workspace'),'') AS workspace
        FROM jobs WHERE service='music'
        AND id NOT IN (SELECT job_id FROM music_trash)
        AND COALESCE(json_extract(request,'$.operation'),'') NOT IN ('analyze','transcribe')""")
    for row in rows:
        created = row['created']
        if created is None:
            continue
        for index in range(row['tracks']):
            if (row['id'], index) in deleted:
                continue
            name = metadata.get((row['id'], index), row['workspace'])
            first, last, count = stats.get(name, (created, created, 0))
            stats[name] = (min(first, created), max(last, created), count + 1)
    return stats


def workspace_summary(db):
    stats = workspace_stats(db)
    names = {r['name'] for r in db.execute('SELECT name FROM music_workspaces')} | stats.keys() | {''}
    return [{'name': name, 'updated': stats[name][1] if name in stats else None,
             'count': stats[name][2] if name in stats else 0} for name in sorted(names)]


def sync_workspace_updates(db):
    if not db.in_transaction:
        db.execute('BEGIN IMMEDIATE')
    stats = workspace_stats(db)
    dates = {name: last for name, (_, last, _) in stats.items()}
    # Recover legacy groups that have songs but no workspace row yet.
    db.executemany('INSERT OR IGNORE INTO music_workspaces (name,created) VALUES (?,?)',
                   ((name, first) for name, (first, _, _) in stats.items() if name))
    existing = db.execute('SELECT name,updated FROM music_workspaces').fetchall()
    changes = [(dates.get(r['name']), r['name']) for r in existing if r['updated'] != dates.get(r['name'])]
    db.executemany('UPDATE music_workspaces SET updated=? WHERE name=?', changes)
    return dates
