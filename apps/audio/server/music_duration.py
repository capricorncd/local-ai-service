"""Read audio headers for imported songs without decoding or changing media."""
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import wave


def positive_duration(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value) and value > 0


class AudioDurations:
    def __init__(self):
        self.cache = {}

    def read(self, filename, ffmpeg=''):
        path = Path(filename)
        try:
            stat = path.stat()
        except OSError:
            return None
        key = (str(path), str(ffmpeg), stat.st_size, stat.st_mtime_ns)
        if key in self.cache:
            return self.cache[key]
        duration = None
        if path.suffix.lower() == '.wav':
            try:
                with wave.open(str(path), 'rb') as audio:
                    duration = audio.getnframes() / audio.getframerate()
            except (OSError, EOFError, wave.Error, ZeroDivisionError):
                pass
        if not positive_duration(duration):
            sibling = Path(ffmpeg).with_name('ffprobe.exe' if os.name == 'nt' else 'ffprobe') if ffmpeg else None
            probe = str(sibling) if sibling and sibling.is_file() else shutil.which('ffprobe')
            if probe:
                try:
                    result = subprocess.run([probe, '-v', 'error', '-show_entries', 'format=duration:stream=codec_type,duration',
                                             '-of', 'json', str(path.resolve())], capture_output=True, timeout=15,
                                            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
                    if result.returncode == 0:
                        data = json.loads(result.stdout)
                        # Prefer the audio stream, never a longer video stream.
                        values = [s.get('duration') for s in data.get('streams', []) if s.get('codec_type') == 'audio']
                        values.append(data.get('format', {}).get('duration'))
                        for value in values:
                            try:
                                seconds = float(value)
                            except (TypeError, ValueError):
                                continue
                            if positive_duration(seconds):
                                duration = seconds
                                break
                except (OSError, ValueError, subprocess.TimeoutExpired):
                    pass
        duration = duration if positive_duration(duration) else None
        self.cache[key] = duration
        return duration


def fill_import_duration(job, reader, ffmpeg=''):
    """Fill missing import metadata; return the recovered seconds for persistence."""
    if job['request'].get('import_source') != 'suno-library':
        return None
    files = (job.get('result') or {}).get('files', [])
    if not files:
        return None
    file = files[0]
    source = job['request'].get('source_duration')
    if positive_duration(file.get('duration')) and positive_duration(source):
        return None
    duration = file.get('duration') if positive_duration(file.get('duration')) else source
    if not positive_duration(duration):
        duration = reader.read(file['path'], ffmpeg)
    if positive_duration(duration):
        file['duration'] = job['request']['source_duration'] = duration
        return duration
    return None
