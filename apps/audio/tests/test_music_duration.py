import json
import importlib.util
from pathlib import Path
import shutil
import subprocess
import wave

import pytest

from server.core import Manager, connect
from server.music_duration import AudioDurations, positive_duration


def wav(path):
    with wave.open(str(path), 'wb') as audio:
        audio.setparams((1, 2, 8000, 0, 'NONE', 'not compressed'))
        audio.writeframes(b'\0\0' * 10000)
    return path


def test_wav_headers_and_missing_or_invalid_audio(tmp_path):
    reader = AudioDurations()
    path = wav(tmp_path / 'song.wav')
    assert reader.read(path) == 1.25
    assert reader.read(tmp_path / 'missing.mp3') is None
    bad = tmp_path / 'bad.wav'
    bad.write_bytes(b'not audio')
    assert reader.read(bad) is None
    wav(bad)  # A previously unreadable/replaced file must be retried.
    assert reader.read(bad) == 1.25
    assert all(not positive_duration(value) for value in [None, 0, -1, float('inf'), float('nan'), True, '12'])


def test_mp3_duration_from_real_audio(tmp_path):
    ffmpeg = shutil.which('ffmpeg')
    if not ffmpeg or not shutil.which('ffprobe'):
        pytest.skip('FFmpeg tools unavailable')
    source = wav(tmp_path / '原始音频.wav')
    target = tmp_path / '手动添加.mp3'
    subprocess.run([ffmpeg, '-v', 'error', '-i', str(source), str(target)], check=True)
    assert AudioDurations().read(target, ffmpeg) == pytest.approx(1.25, abs=.2)


@pytest.mark.parametrize('read_single', [False, True])
def test_saved_zero_import_is_repaired_persisted_and_original_untouched(tmp_path, read_single):
    manager = Manager(tmp_path / 'home')
    audio = wav(tmp_path / 'manual.wav')
    original = audio.read_bytes()
    request = {'import_source': 'suno-library', 'title': 'Manual', 'source_duration': 0, 'source_time_kind': 'file_modified'}
    result = {'files': [{'path': str(audio), 'duration': 0, 'external': True}], 'model': 'SUNO Library'}
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)', ('manual', 'music', 'succeeded', 123, 123, json.dumps(request), json.dumps(result), None))
    song = manager.job('manual') if read_single else manager.imported_music()[0]
    assert song['result']['files'][0]['duration'] == 1.25
    assert song['request']['source_duration'] == 1.25
    assert song['created'] == 123 and song['updated'] == 123
    with connect(manager.db_path) as db:
        row = db.execute('SELECT request,result FROM jobs WHERE id=?', ('manual',)).fetchone()
        assert json.loads(row['request'])['source_duration'] == 1.25
        assert json.loads(row['result'])['files'][0]['duration'] == 1.25
    reopened = Manager(manager.home)
    reopened.audio_durations.read = lambda *args: pytest.fail('A recovered duration should not probe again')
    assert reopened.imported_music()[0]['result']['files'][0]['duration'] == 1.25
    assert audio.read_bytes() == original


def test_repair_script_backs_up_and_preserves_precise_duration(tmp_path):
    spec = importlib.util.spec_from_file_location('repair_durations', Path(__file__).resolve().parents[1] / 'scripts/repair-suno-durations.py')
    repairer = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(repairer)
    manager = Manager(tmp_path / 'home')
    request = {'import_source': 'suno-library', 'title': 'Manual', 'source_duration': 181.12345678901234}
    result = {'files': [{'path': 'missing.wav', 'duration': 0, 'title': 'Keep title'}]}
    with connect(manager.db_path) as db:
        db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?)', ('manual', 'music', 'succeeded', 123, 123, json.dumps(request), json.dumps(result), None))
    report = repairer.repair(manager.db_path, tmp_path / 'backup', apply=True)
    assert report['verified'] == 1 and report['unavailable'] == 0
    with connect(report['backup']) as db:
        assert json.loads(db.execute('SELECT result FROM jobs').fetchone()[0]) == result
    with connect(manager.db_path) as db:
        saved = json.loads(db.execute('SELECT result FROM jobs').fetchone()[0])
        assert saved['files'][0]['duration'] == pytest.approx(request['source_duration'])
        assert saved['files'][0]['title'] == 'Keep title'
    assert repairer.repair(manager.db_path, tmp_path / 'backup', apply=True)['checked'] == 0
