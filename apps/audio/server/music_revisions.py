"""Transactional change counters for the music views shared by desktop and mobile."""


def init_music_revisions(db):
    db.execute('''CREATE TABLE IF NOT EXISTS music_revisions (
        id INTEGER PRIMARY KEY CHECK(id=1), catalog INTEGER NOT NULL, covers INTEGER NOT NULL,
        lyrics INTEGER NOT NULL, models INTEGER NOT NULL, recordings INTEGER NOT NULL)''')
    db.execute('INSERT OR IGNORE INTO music_revisions VALUES (1,0,0,0,0,0)')
    # Triggers also cover batch imports, worker completions and independent API processes.
    for table, fields, service in (
        ('jobs', ('catalog', 'recordings', 'lyrics'), 'music'),
        ('jobs', ('catalog', 'lyrics'), 'lyrics'),
        ('music_metadata', ('catalog',), None),
        ('music_annotations', ('catalog',), None),
        ('music_playbacks', ('catalog',), None),
        ('music_song_languages', ('catalog',), None),
        ('music_album_songs', ('catalog',), None),
        ('music_collection_annotations', ('catalog',), None),
        ('music_workspaces', ('catalog', 'covers'), None),
        ('music_song_covers', ('catalog', 'covers'), None),
        ('music_trash', ('catalog', 'recordings'), None),
        ('music_song_trash', ('catalog', 'recordings'), None),
        ('music_lyric_translations', ('lyrics',), None),
        ('music_generation_models', ('models',), None),
        ('music_song_models', ('models',), None),
    ):
        increments = ','.join(f'{field}={field}+1' for field in fields)
        for action in ('INSERT', 'UPDATE', 'DELETE'):
            row = 'OLD' if action == 'DELETE' else 'NEW'
            condition = f"WHEN {row}.service='{service}'" if service else ''
            db.execute(f'''CREATE TRIGGER IF NOT EXISTS rev_{table}_{service or 'all'}_{action}
                AFTER {action} ON {table} {condition} BEGIN
                    UPDATE music_revisions SET {increments} WHERE id=1;
                END''')


def music_revisions(db):
    return dict(db.execute('SELECT catalog,covers,lyrics,models,recordings FROM music_revisions WHERE id=1').fetchone())
