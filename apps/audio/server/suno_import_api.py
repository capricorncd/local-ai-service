"""Authenticated local SUNO import endpoint implementation."""
import importlib.util
import json
from pathlib import Path
import tempfile
import threading

from fastapi import HTTPException

_lock = threading.Lock()


def import_music_payload(manager, payload):
    root = payload.get('downloads')
    songs = payload.get('songs')
    if not isinstance(root, str) or not Path(root).is_absolute():
        raise HTTPException(422, 'downloads must be an absolute directory')
    if not isinstance(songs, list) or not 1 <= len(songs) <= 1000:
        raise HTTPException(422, 'Provide between 1 and 1000 songs')
    script = Path(__file__).resolve().parents[1] / 'scripts/import-suno-library.py'
    spec = importlib.util.spec_from_file_location('suno_library_import', script)
    importer = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(importer)
    try:
        with _lock, tempfile.TemporaryDirectory(prefix='suno-import-') as temp:
            manifest = Path(temp) / 'manifest.json'
            manifest.write_text(json.dumps({'songs': songs, 'warnings': payload.get('warnings', [])}), 'utf-8')
            return importer.import_library(manifest, root, manager.db_path,
                                           manager.home / 'import-backups', apply=True)
    except (ValueError, KeyError, TypeError, OSError) as error:
        raise HTTPException(422, str(error)) from error
