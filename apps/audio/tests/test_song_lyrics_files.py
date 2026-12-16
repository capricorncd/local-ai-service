import json
import stat
from pathlib import Path

from server.core import Manager, connect
from server.song_lyrics_files import sync_existing_text, sync_song_text


def save_job(manager, audio, request, *, name='song', status='succeeded', service='music'):
    result = {'files': [{'path': str(path)} for path in audio]}
    with connect(manager.db_path) as db:
        db.execute('INSERT OR REPLACE INTO jobs VALUES (?,?,?,1,1,?,?,NULL)',
                   (name, service, status, json.dumps(request), json.dumps(result)))


def test_text_keeps_original_bytes_and_recording_scope_without_alignment(tmp_path):
    manager = Manager(tmp_path / 'app')
    audio = [tmp_path / '夜.1.wav', tmp_path / '夜.2.wav']
    for path in audio:
        path.touch()
    first, second = [path.with_suffix('.lyrics.txt') for path in audio]
    raw = ' [Verse]\r\n[00:01.00]手心  \r\n\r\n[Chorus]\n再见\n'
    other = '  另一版\n'
    save_job(manager, audio, {'lyrics': raw, 'lyrics_by_index': {'1': other}})
    sync_song_text(manager, 'song', index=1)
    assert not first.exists() and second.read_bytes() == other.encode()
    sync_song_text(manager, 'song')
    assert first.read_bytes() == raw.encode()
    save_job(manager, audio, {'lyrics': '新版\n'})
    sync_song_text(manager, 'song', previous={0: raw, 1: other}, index=1)
    assert first.read_bytes() == raw.encode() and second.read_bytes() == '新版\n'.encode()
    sync_song_text(manager, 'song', previous={0: raw, 1: '新版\n'})
    assert first.read_bytes() == second.read_bytes() == '新版\n'.encode()


def test_startup_backfills_only_missing_active_generated_recordings(tmp_path):
    manager = Manager(tmp_path / 'app')
    audio = [tmp_path / f'{i}.wav' for i in range(6)]
    for path in audio[:-1]:
        path.touch()
    save_job(manager, audio, {'lyrics': 'shared', 'lyrics_by_index': {
        '1': '  [Instrumental]\n', '2': ' \n', '3': '[Verse]\n[Chorus]'}})
    for name, kwargs in [('import', {'request': {'import_source': 'local-files'}}),
                         ('stems', {'request': {'operation': 'separate'}}),
                         ('transcribe', {'request': {'operation': 'transcribe'}}),
                         ('analysis', {'request': {'operation': 'analyze'}}),
                         ('queued', {'status': 'queued'}), ('other', {'service': 'tts'}), ('trash', {})]:
        path = tmp_path / f'{name}.wav'
        path.touch()
        save_job(manager, [path], {'lyrics': 'skip', **kwargs.pop('request', {})}, name=name, **kwargs)
    with connect(manager.db_path) as db:
        db.execute("INSERT INTO music_song_trash VALUES ('song',4,'',1)")
        db.execute("INSERT INTO music_trash VALUES ('trash','',1)")
    sync_existing_text(manager)
    target = tmp_path / '0.lyrics.txt'
    assert list(tmp_path.glob('*.lyrics.txt')) == [target] and target.read_bytes() == b'shared'
    target.write_bytes(b'my own lyrics')
    sync_existing_text(manager)
    assert target.read_bytes() == b'my own lyrics'


def test_read_only_changed_and_failed_exports_preserve_existing_files(tmp_path, monkeypatch):
    manager = Manager(tmp_path / 'app')
    audio = [tmp_path / f'{i}.wav' for i in range(4)]
    paths = [path.with_suffix('.lyrics.txt') for path in audio]
    for path in audio:
        path.touch()
    save_job(manager, audio, {'lyrics': 'new'})
    paths[0].write_bytes(b'old\r\n')
    paths[1].write_bytes(b'old\n')
    paths[2].write_bytes(b'old\n')
    paths[1].chmod(stat.S_IREAD)
    messages = []
    attempted = []
    monkeypatch.setattr(manager, 'log', messages.append)

    def fail_replace(self, destination):
        attempted.append(destination)
        raise OSError('locked')

    monkeypatch.setattr(Path, 'replace', fail_replace)
    try:
        sync_song_text(manager, 'song', previous=dict.fromkeys(range(4), 'old\n'))
        assert [p.read_bytes() for p in paths] == [b'old\r\n', b'old\n', b'old\n', b'new']
        assert attempted == [paths[2]]
        assert any('locked' in message for message in messages)
        assert not list(tmp_path.glob('*.tmp'))
    finally:
        paths[1].chmod(stat.S_IWRITE | stat.S_IREAD)


def test_no_symlinked_audio_directory_or_text(tmp_path, monkeypatch):
    manager = Manager(tmp_path / 'app')
    real = tmp_path / 'real.wav'
    real.touch()
    outside = tmp_path / 'private.txt'
    outside.write_bytes(b'old')
    alias = tmp_path / 'alias.wav'
    linked = tmp_path / 'linked'
    folder = tmp_path / 'original'
    folder.mkdir()
    target = real.with_suffix('.lyrics.txt')
    try:
        alias.symlink_to(real)
        linked.symlink_to(folder, target_is_directory=True)
        target.symlink_to(outside)
    except OSError as exc:
        if getattr(exc, 'winerror', None) != 1314:
            raise
        # Windows without Developer Mode needs elevation to create symlinks.
        alias.touch()
        linked.mkdir()
        target.write_bytes(b'old')
        monkeypatch.setattr(Path, 'is_symlink', lambda path: path in (alias, linked, target))
    (linked / 'second.wav').touch()
    save_job(manager, [real, alias, linked / 'second.wav'], {'lyrics': 'new'})
    sync_song_text(manager, 'song', previous={0: 'old'})
    assert target.is_symlink() and target.read_bytes() == outside.read_bytes() == b'old'
    assert not (tmp_path / 'alias.lyrics.txt').exists()
    assert not (linked / 'second.lyrics.txt').exists()
