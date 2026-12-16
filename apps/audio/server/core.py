import asyncio
import base64
import binascii
import contextlib
import json
import os
import secrets
import sqlite3
import shutil
import subprocess
import time
import uuid
from pathlib import Path

from fastapi import HTTPException
from .models import Config, ROOT
from .process_tree import ProcessTree
from .music_duration import AudioDurations, fill_import_duration
from .music_workspace_dates import sync_workspace_updates
from .music_names import inferred_song_type

CREATE_NO_WINDOW = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
AUDIO_EXTENSIONS = {'.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac', '.opus', '.aiff', '.wma'}

ALIGNED_TRACKS_SQL = """
    SELECT DISTINCT json_extract(request, '$.source_job_id') AS job_id,
                    json_extract(request, '$.source_audio_index') AS song_index
    FROM jobs WHERE service='lyrics' AND status='succeeded' AND {source_filter}
      AND COALESCE(json_extract(request, '$.source_audio_stale'), 0)=0
      AND json_type(result, '$.karaoke')='object'
"""

@contextlib.contextmanager
def connect(path):
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    # UNC paths cannot reliably share SQLite WAL memory across connections.
    normalized = str(path).replace(chr(92), '/')
    unc = normalized.startswith('//') and (not normalized.startswith('//?/') or normalized.startswith('//?/UNC/'))
    db.execute('PRAGMA journal_mode=' + ('DELETE' if unc else 'WAL'))
    try:
        with db:
            yield db
    finally:
        db.close()

def inside(path, root):
    try:
        return Path(path).resolve().is_relative_to(Path(root).resolve())
    except (OSError, ValueError):
        return False

class Manager:
    def __init__(self, home: Path):
        self.home = home.resolve()
        self.home.mkdir(parents=True, exist_ok=True)
        self.import_root_overrides = self.load_import_root_overrides()
        self.config_path = self.home / 'config.json'
        if self.config_path.exists():
            previous = json.loads(self.config_path.read_text('utf-8'))
            self.config = Config.model_validate(previous)
            for service in ('tts', 'vc', 'auk', 'lyrics', 'asr'):
                if service not in previous:
                    getattr(self.config, service).output_dir = str(self.home / service)
                    self.save(self.config)
            if 'sfx' not in previous:
                self.config.sfx.output_dir = str(self.home / 'sfx')
                self.save(self.config)
            if 'separation' not in previous:
                self.config.separation.output_dir = str(self.home / 'separation')
                self.save(self.config)
        else:
            self.config = Config()
            self.config.asr.output_dir = str(self.home / 'asr')
            self.config.lyrics.output_dir = str(self.home / 'lyrics')
            self.config.auk.output_dir = str(self.home / 'auk')
            self.config.tts.output_dir = str(self.home / 'tts')
            self.config.vc.output_dir = str(self.home / 'vc')
            self.config.sfx.output_dir = str(self.home / 'sfx')
            self.config.music.output_dir = str(self.home / 'music')
            self.config.denoise.output_dir = str(self.home / 'denoise')
            self.config.separation.output_dir = str(self.home / 'separation')
            self.config.library.database = str(self.home / 'library.sqlite3')
            self.save(self.config)
        self.active = self.config.model_copy(deep=True)
        self.states = {}
        self.queue = asyncio.Queue(maxsize=32)
        self.process = None
        self.current = None
        self.worker_task = None
        self.startup_task = None
        self.scan_lock = asyncio.Lock()
        self.control_lock = asyncio.Lock()
        self.audio_durations = AudioDurations()
        self.db_path = self.home / 'jobs.sqlite3'
        with connect(self.db_path) as db:
            db.execute('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, service TEXT, status TEXT, created REAL, updated REAL, request TEXT, result TEXT, error TEXT)')
            db.execute("""CREATE INDEX IF NOT EXISTS jobs_aligned_source ON jobs
                (json_extract(request,'$.source_job_id'),json_extract(request,'$.source_audio_index'))
                WHERE service='lyrics' AND status='succeeded' AND COALESCE(json_extract(request,'$.source_audio_stale'),0)=0
                AND json_type(result,'$.karaoke')='object'""")
            db.execute("""CREATE INDEX IF NOT EXISTS jobs_recent_native ON jobs(created DESC)
                WHERE COALESCE(json_extract(request,'$.import_source'),'')=''""")
            db.execute('CREATE TABLE IF NOT EXISTS music_trash (job_id TEXT PRIMARY KEY, directory TEXT NOT NULL, trashed_at REAL NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS music_song_trash (job_id TEXT, song_index INTEGER, directory TEXT NOT NULL, trashed_at REAL NOT NULL, PRIMARY KEY(job_id,song_index))')
            db.execute('CREATE TABLE IF NOT EXISTS music_metadata (job_id TEXT, song_index INTEGER, title TEXT, group_name TEXT, PRIMARY KEY(job_id,song_index))')
            from .music_generation_models import init_generation_models
            init_generation_models(db)
            metadata_columns = {column['name'] for column in db.execute('PRAGMA table_info(music_metadata)')}
            for column, definition in (('notes', "TEXT NOT NULL DEFAULT ''"),
                                       ('track_number', 'INTEGER NOT NULL DEFAULT 0 CHECK(track_number BETWEEN 0 AND 999)'),
                                       ('song_type', "TEXT CHECK(song_type IN ('original','cover'))")):
                if column not in metadata_columns:
                    db.execute(f'ALTER TABLE music_metadata ADD COLUMN {column} {definition}')
            db.execute('CREATE TABLE IF NOT EXISTS music_workspaces (name TEXT PRIMARY KEY, created REAL NOT NULL)')
            db.execute('CREATE TABLE IF NOT EXISTS music_album_songs (workspace_name TEXT NOT NULL, job_id TEXT NOT NULL, song_index INTEGER NOT NULL, position INTEGER NOT NULL, is_lead INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(workspace_name,job_id,song_index))')
            db.execute('CREATE UNIQUE INDEX IF NOT EXISTS music_album_one_lead ON music_album_songs(workspace_name) WHERE is_lead=1')
            workspace_columns = {column['name'] for column in db.execute('PRAGMA table_info(music_workspaces)')}
            for column, definition in (
                ('updated', 'REAL'),
                ('title', "TEXT NOT NULL DEFAULT ''"),
                ('description', "TEXT NOT NULL DEFAULT ''"),
                ('genre', "TEXT NOT NULL DEFAULT ''"),
                ('cover', 'BLOB'),
                ('cover_mime', 'TEXT'),
            ):
                if column not in workspace_columns:
                    db.execute(f'ALTER TABLE music_workspaces ADD COLUMN {column} {definition}')
            db.execute('CREATE TABLE IF NOT EXISTS music_playbacks (job_id TEXT, song_index INTEGER, played_at REAL NOT NULL, PRIMARY KEY(job_id,song_index))')
            db.execute('CREATE TABLE IF NOT EXISTS music_annotations (job_id TEXT, song_index INTEGER, rating INTEGER NOT NULL DEFAULT 0, favorite INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(job_id,song_index))')
            db.execute('''CREATE TABLE IF NOT EXISTS music_collection_annotations (
                kind TEXT NOT NULL, workspace_name TEXT NOT NULL, rating INTEGER NOT NULL DEFAULT 0,
                favorite INTEGER NOT NULL DEFAULT 0, updated REAL NOT NULL,
                PRIMARY KEY(kind,workspace_name))''')
            db.execute('CREATE TABLE IF NOT EXISTS music_song_languages (job_id TEXT, song_index INTEGER, language TEXT NOT NULL, source TEXT NOT NULL, updated REAL NOT NULL, PRIMARY KEY(job_id,song_index))')
            db.execute('''CREATE TABLE IF NOT EXISTS music_song_covers (
                id TEXT PRIMARY KEY, job_id TEXT NOT NULL, song_index INTEGER NOT NULL,
                name TEXT NOT NULL, image BLOB NOT NULL, mime TEXT NOT NULL, created REAL NOT NULL,
                selected INTEGER NOT NULL DEFAULT 0, deleted_at REAL)''')
            db.execute('CREATE UNIQUE INDEX IF NOT EXISTS music_song_one_cover ON music_song_covers(job_id,song_index) WHERE selected=1 AND deleted_at IS NULL')
            db.execute('CREATE TABLE IF NOT EXISTS music_lyric_translations (job_id TEXT NOT NULL, song_index INTEGER NOT NULL, language TEXT NOT NULL COLLATE NOCASE, lyrics TEXT NOT NULL, created REAL NOT NULL, updated REAL NOT NULL, PRIMARY KEY(job_id,song_index,language))')
            if 'deleted_at' not in {column['name'] for column in db.execute('PRAGMA table_info(music_lyric_translations)')}:
                db.execute('ALTER TABLE music_lyric_translations ADD COLUMN deleted_at REAL')
            db.execute("INSERT OR IGNORE INTO music_workspaces (name, created) SELECT DISTINCT group_name, ? FROM music_metadata WHERE group_name != ''", (time.time(),))
            db.execute("UPDATE jobs SET status='failed', error='程序退出，任务已中断；请重新提交' WHERE status IN ('queued','running')")
            from .music_languages import seed_languages
            seed_languages(db, missing_only=True)
            sync_workspace_updates(db)
            from .music_revisions import init_music_revisions
            init_music_revisions(db)

    def save(self, config):
        temp = self.config_path.with_suffix('.tmp')
        temp.write_text(config.model_dump_json(indent=2), 'utf-8')
        temp.replace(self.config_path)
        self.config = config

    def log(self, message):
        with (self.home / 'service.log').open('a', encoding='utf-8') as out:
            out.write(f'{time.strftime("%Y-%m-%d %H:%M:%S")} {message}\n')

    def load_import_root_overrides(self):
        path = ROOT / 'data' / 'audio-import-roots.json'
        try:
            mappings = json.loads(path.read_text('utf-8'))
            if not isinstance(mappings, dict):
                raise ValueError('应为旧目录到新目录的映射')
            roots = {Path(old): Path(new) for old, new in mappings.items()}
            if any(not old.is_absolute() or not new.is_absolute() or '..' in old.parts or '..' in new.parts
                   for old, new in roots.items()):
                raise ValueError('请使用不含上级目录段的绝对路径')
            return roots
        except FileNotFoundError:
            return {}
        except (OSError, ValueError, TypeError) as error:
            self.log(f'无法读取导入音频目录映射：{error}')
            return {}

    def apply_import_root_override(self, job):
        request = job['request']
        if not self.import_root_overrides or not request.get('import_source') or not request.get('source_root'):
            return
        old = Path(request['source_root'])
        new = self.import_root_overrides.get(old)
        if new is None:
            return
        request['source_root'] = str(new)
        for file in (job['result'] or {}).get('files', []):
            if not file.get('path'):
                continue
            saved = Path(file['path'])
            if saved.is_relative_to(old):
                relative = saved.relative_to(old)
                if '..' not in relative.parts:
                    file['path'] = str(new / relative)

    async def start(self, *, background=False):
        names = ('music', 'denoise', 'separation', 'sfx', 'tts', 'vc', 'auk', 'lyrics', 'asr', 'library')
        self.states = {name: {'status': 'checking', 'message': '正在检查配置'} for name in names}
        async def initialize():
            from .audio_edit_lyrics import recover_backed_up_edits
            try:
                await asyncio.to_thread(recover_backed_up_edits, self)
            except Exception as error:
                self.log(f'Could not check historical lyric alignments: {error}')
            for name in names:
                started = time.monotonic()
                try:
                    await self.restart(name)
                except Exception as error:
                    self.states[name] = {'status': 'needs_config', 'message': str(error)}
                self.log(f'startup check {name}: {time.monotonic() - started:.3f}s')
            # The library may be on a network share. Keep model readiness independent of export time.
            from .lyrics_versions import sync_existing_versions
            from .song_lyrics_files import sync_existing_text
            for sync in (sync_existing_versions, sync_existing_text):
                try:
                    await asyncio.to_thread(sync, self)
                except Exception as error:
                    self.log(f'Could not sync song files ({sync.__name__}): {error}')
        self.worker_task = asyncio.create_task(self.work())
        if background:
            # Publish the API before environment probes so the library is usable.
            self.startup_task = asyncio.create_task(initialize())
        else:
            await initialize()

    async def close(self):
        if self.startup_task:
            self.startup_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self.startup_task
        if self.worker_task:
            self.worker_task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self.worker_task
        if self.process and self.process.returncode is None:
            self.process.kill()
            await self.process.wait()

    async def restart(self, name):
        if name not in ('music', 'denoise', 'separation', 'sfx', 'tts', 'vc', 'auk', 'lyrics', 'asr', 'library'):
            raise HTTPException(404, '服务不存在')
        async with self.control_lock:
            if any(j['service'] == name and j['status'] in ('queued', 'running') for j in self.jobs()):
                raise HTTPException(409, '该服务仍有任务，请等待或取消后重启')
            if name == 'library' and self.scan_lock.locked():
                raise HTTPException(409, '正在扫描，请稍后重启')
            cfg = getattr(self.config, name).model_copy(deep=True)
            setattr(self.active, name, cfg)
            self.states[name] = {'status': 'checking', 'message': '正在检查配置'}
            issues = []
            if not cfg.enabled:
                self.states[name] = {'status': 'stopped', 'message': '服务已停用'}
                return self.states[name]
            try:
                if name == 'library':
                    if not cfg.directory or not Path(cfg.directory).is_dir():
                        issues.append('请选择存在的音效目录')
                    if not cfg.database:
                        issues.append('请配置 SQLite 数据库路径')
                    else:
                        Path(cfg.database).parent.mkdir(parents=True, exist_ok=True)
                        with connect(cfg.database) as db:
                            db.execute('CREATE TABLE IF NOT EXISTS sounds (id TEXT PRIMARY KEY, root TEXT, path TEXT, name TEXT, category TEXT, size INTEGER, modified REAL, UNIQUE(root,path))')
                else:
                    if not Path(cfg.python).is_file():
                        issues.append('Python 解释器不存在')
                    if not cfg.output_dir:
                        issues.append('请配置输出目录')
                    else:
                        Path(cfg.output_dir).mkdir(parents=True, exist_ok=True)
                    if name == 'music':
                        if not Path(cfg.model_path).is_file():
                            issues.append('YuE2 权重文件不存在')
                        if not (Path(cfg.runtime_dir) / 'comfy_extras' / 'nodes_yue2.py').is_file():
                            issues.append('运行目录缺少 YuE2 支持，请使用新版 ComfyUI 运行代码')
                    elif name == 'asr':
                        from .asr_worker import check_models
                        issues.extend(check_models(cfg.model_dump()))
                    elif name == 'lyrics':
                        from .lyrics_worker import check_models
                        issues.extend(check_models(cfg.model_dump()))
                    elif name == 'auk':
                        from .auk_worker import check_models
                        issues.extend(check_models(cfg.model_dump()))
                    elif name in ('tts', 'vc'):
                        from .voice_validation import check_models
                        issues.extend(check_models(name, cfg.model_dump()))
                    elif name == 'sfx':
                        root = Path(cfg.model_dir)
                        required = ['model_index.json', 'transformer', 'vae', 'text_encoder', 'tokenizer', 'scheduler']
                        if not cfg.model_dir or any(not (root / item).exists() for item in required):
                            issues.append('需要完整的 MOSS-SoundEffect v2.0 模型目录（含文本编码器和 VAE）')
                        else:
                            required_files = ['transformer/config.json', 'transformer/diffusion_pytorch_model.safetensors',
                                'scheduler/scheduler_config.json', 'text_encoder/config.json',
                                'tokenizer/tokenizer.json', 'tokenizer/tokenizer_config.json']
                            index = root / 'text_encoder/model.safetensors.index.json'
                            if index.is_file():
                                shards = set(json.loads(index.read_text('utf-8'))['weight_map'].values())
                                required_files += ['text_encoder/' + shard for shard in shards]
                            else:
                                required_files += ['text_encoder/model.safetensors']
                            if any(not inside(root / item, root) or not (root / item).is_file() for item in required_files):
                                issues.append('MOSS-SoundEffect 模型文件不完整，请完成下载')
                            if not any((root / 'vae' / item).is_file() for item in ('vae_128d_48k.pth', 'diffusion_pytorch_model.safetensors')):
                                issues.append('缺少 MOSS-SoundEffect 音频解码器权重')
                    else:
                        marker = Path(cfg.model_dir) / 'last_best_checkpoint'
                        if not cfg.model_dir or not marker.is_file():
                            issues.append('模型目录缺少 last_best_checkpoint 和配套权重')
                        else:
                            checkpoint = marker.read_text('utf-8').strip().splitlines()[0]
                            if not inside(Path(cfg.model_dir) / checkpoint, cfg.model_dir) or not (Path(cfg.model_dir) / checkpoint).is_file():
                                issues.append('last_best_checkpoint 指向的权重不存在或越界')
                    if not issues:
                        probe = await asyncio.create_subprocess_exec(cfg.python, str(Path(__file__).with_name('worker.py')), '--probe', name, json.dumps(cfg.model_dump()), stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE, creationflags=CREATE_NO_WINDOW)
                        try:
                            out, err = await asyncio.wait_for(probe.communicate(), 45)
                        except asyncio.CancelledError:
                            if probe.returncode is None:
                                probe.kill()
                            await probe.wait()
                            raise
                        except asyncio.TimeoutError:
                            probe.kill()
                            await probe.wait()
                            issues.append('运行环境检查超时')
                        else:
                            if probe.returncode:
                                issues.append((err or out).decode('utf-8', errors='replace')[-2000:])
            except Exception as error:
                issues.append(str(error))
            self.states[name] = {'status': 'needs_config' if issues else 'ready', 'message': '；'.join(issues) if issues else '就绪 · 按需运行'}
            self.log(f'{name}: {self.states[name]["message"]}')
            return self.states[name]

    def status(self):
        return {name: {**state, 'pending_restart': getattr(self.config, name) != getattr(self.active, name), 'busy': bool(self.current and self.current['service'] == name)} for name, state in self.states.items()}

    def require(self, name):
        if self.states.get(name, {}).get('status') != 'ready':
            raise HTTPException(503, self.states.get(name, {}).get('message', '服务尚未就绪'))

    def jobs(self):
        with connect(self.db_path) as db:
            rows = db.execute("SELECT * FROM jobs WHERE id NOT IN (SELECT job_id FROM music_trash) AND COALESCE(json_extract(request, '$.import_source'), '') = '' ORDER BY created DESC LIMIT 200").fetchall()
            return [self.job_dict(row, db=db) for row in rows]

    def music_library(self, workspace=None):
        sql = """SELECT j.* FROM jobs j WHERE j.service='music'
            AND COALESCE(json_extract(j.request,'$.import_source'),'')=''
            AND COALESCE(json_extract(j.request,'$.operation'),'') NOT IN ('analyze','transcribe')
            AND j.id NOT IN (SELECT job_id FROM music_trash)"""
        params = ()
        if workspace is not None:
            sql += """ AND (COALESCE(NULLIF(json_extract(j.request,'$.source_group'),''),json_extract(j.request,'$.workspace'),'')=?
                OR EXISTS (SELECT 1 FROM music_metadata m WHERE m.job_id=j.id AND m.group_name=?))"""
            params = (workspace, workspace)
        with connect(self.db_path) as db:
            jobs = [self.job_dict(row, db=db) for row in db.execute(sql + ' ORDER BY j.created DESC,j.id', params)]
        if workspace is None:
            return jobs
        selected = []
        for job in jobs:
            request = job['request']
            default_group = request.get('source_group') or request.get('workspace') or ''
            count = len((job['result'] or {}).get('files', [])) or request.get('count') or 1
            if any(i not in job['deleted_indices'] and job['song_metadata'].get(str(i), {}).get('group', default_group) == workspace
                   for i in range(count)):
                selected.append(job)
        return selected

    def imported_music(self, workspace=None, metadata_only=False):
        # Load the library separately from the frequently polled generation queue.
        # Join annotations in bulk; thousands of imports must not open a DB per song.
        with connect(self.db_path) as db:
            sql = """SELECT j.*, m.title AS saved_title, m.group_name, m.notes, m.track_number, m.song_type,
                a.rating, a.favorite, p.played_at, l.language AS saved_language FROM jobs j
                LEFT JOIN music_metadata m ON m.job_id=j.id AND m.song_index=0
                LEFT JOIN music_annotations a ON a.job_id=j.id AND a.song_index=0
                LEFT JOIN music_playbacks p ON p.job_id=j.id AND p.song_index=0
                LEFT JOIN music_song_languages l ON l.job_id=j.id AND l.song_index=0
                WHERE j.service='music' AND COALESCE(json_extract(j.request, '$.import_source'), '') != ''
                AND j.id NOT IN (SELECT job_id FROM music_trash)
                AND j.id NOT IN (SELECT job_id FROM music_song_trash WHERE song_index=0)"""
            params = ()
            if workspace is not None:
                sql += " AND COALESCE(m.group_name,json_extract(j.request,'$.source_group'),'')=?"
                params = (workspace,)
            rows = db.execute(sql + ' ORDER BY j.created DESC, j.id', params).fetchall()
            aligned_imports = {row['job_id'] for row in db.execute(
                ALIGNED_TRACKS_SQL.format(source_filter="json_extract(request, '$.source_audio_index')=0"))}
        songs = []
        recovered = []
        for row in rows:
            obj = {key: row[key] for key in ('id', 'service', 'status', 'created', 'updated', 'error')}
            obj['request'] = json.loads(row['request'])
            obj['result'] = json.loads(row['result']) if row['result'] else None
            self.apply_import_root_override(obj)
            obj['song_metadata'] = {'0': {'title': row['saved_title'] or obj['request']['title'], 'group': row['group_name'] if row['group_name'] is not None else obj['request'].get('source_group', ''), 'notes': row['notes'] or '',
                                          'track_number': row['track_number'] or 0, 'song_type': row['song_type'] or inferred_song_type(obj['request'], 0)}}
            obj['song_annotations'] = {'0': {'rating': row['rating'] or 0, 'favorite': bool(row['favorite'])}}
            obj['played_indices'] = [0] if row['played_at'] else []
            obj['lyrics_indices'] = [0] if obj['id'] in aligned_imports else []
            from .music_languages import infer_language
            obj['song_languages'] = {'0':row['saved_language'] or infer_language(obj['request'].get('lyrics'),obj['request'].get('instrumental',False))}
            duration = None if metadata_only else fill_import_duration(obj, self.audio_durations, self.config.music.ffmpeg)
            if duration is not None:
                recovered.append((obj['id'], duration))
            songs.append(obj)
        self.save_import_durations(recovered)
        return songs

    def save_import_durations(self, recovered):
        if recovered:
            with connect(self.db_path) as db:
                for job_id, duration in recovered:
                    # Patch only duration fields; keep concurrent title/rating edits.
                    db.execute("UPDATE jobs SET result=json_set(result, '$.files[0].duration', ?), request=json_set(request, '$.source_duration', ?) WHERE id=?",
                               (duration, duration, job_id))

    def job_dict(self, row, db=None):
        obj = dict(row)
        obj['request'] = json.loads(obj['request'])
        obj['result'] = json.loads(obj['result']) if obj['result'] else None
        self.apply_import_root_override(obj)
        duration = fill_import_duration(obj, self.audio_durations, self.config.music.ffmpeg)
        if duration is not None:
            self.save_import_durations([(obj['id'], duration)])
        if obj['service'] == 'music':
            with (connect(self.db_path) if db is None else contextlib.nullcontext(db)) as db:
                metadata = db.execute('SELECT song_index,title,group_name,notes,track_number,song_type FROM music_metadata WHERE job_id=?', (obj['id'],)).fetchall()
                obj['deleted_indices'] = [r['song_index'] for r in db.execute('SELECT song_index FROM music_song_trash WHERE job_id=? ORDER BY song_index', (obj['id'],))]
                obj['played_indices'] = [r['song_index'] for r in db.execute('SELECT song_index FROM music_playbacks WHERE job_id=?', (obj['id'],))]
                obj['lyrics_indices'] = [r['song_index'] for r in db.execute(
                    ALIGNED_TRACKS_SQL.format(source_filter="json_extract(request, '$.source_job_id')=?") + " ORDER BY song_index", (obj['id'],))]
                obj['song_annotations'] = {str(r['song_index']): {'rating': r['rating'], 'favorite': bool(r['favorite'])} for r in db.execute('SELECT song_index,rating,favorite FROM music_annotations WHERE job_id=?', (obj['id'],))}
                obj['song_languages'] = {str(r['song_index']): r['language'] for r in db.execute('SELECT song_index,language FROM music_song_languages WHERE job_id=?', (obj['id'],))}
            obj['song_metadata'] = {str(m['song_index']): {'title':m['title'], 'group':m['group_name'], 'notes':m['notes'],
                                     'track_number':m['track_number'], 'song_type':m['song_type'] or inferred_song_type(obj['request'], m['song_index'])} for m in metadata}
            for m in metadata:
                result = obj['result'] or {}
                files = result.get('files', [])
                if m['song_index'] < len(files):
                    files[m['song_index']]['title'] = m['title']
                for score in result.get('scores', []):
                    if score['audio_index'] == m['song_index']:
                        score['title'] = m['title']
        return obj

    def annotate_music(self, job_id, index, rating, favorite):
        job = self.job(job_id)
        files = (job['result'] or {}).get('files', [])
        count = len(files) or (1 if bool(job['request'].get('import_source')) else 0)
        if job['service'] != 'music' or job['status'] != 'succeeded' or index < 0 or index >= count or index in job.get('deleted_indices', []):
            raise HTTPException(404, '歌曲不存在或尚未完成')
        with connect(self.db_path) as db:
            db.execute('INSERT INTO music_annotations VALUES (?,?,?,?) ON CONFLICT(job_id,song_index) DO UPDATE SET rating=excluded.rating,favorite=excluded.favorite', (job_id, index, rating, int(favorite)))
        return {'rating': rating, 'favorite': favorite}

    def mark_music_played(self, job_id, index):
        job = self.job(job_id)
        files = (job['result'] or {}).get('files', [])
        if job['service'] != 'music' or job['status'] != 'succeeded' or index < 0 or index >= len(files) or index in job.get('deleted_indices', []):
            raise HTTPException(404, '歌曲不存在或尚未完成')
        with connect(self.db_path) as db:
            db.execute('INSERT OR IGNORE INTO music_playbacks VALUES (?,?,?)', (job_id, index, time.time()))
        return {'played_indices': self.job(job_id)['played_indices']}

    def music_workspaces(self, *, details=False):
        with connect(self.db_path) as db:
            sync_workspace_updates(db)
            rows = db.execute('SELECT name,created,updated FROM music_workspaces ORDER BY created,name').fetchall()
        return [dict(row) if details else row['name'] for row in rows]

    def create_music_workspace(self, name):
        name = name.strip()
        if not name or len(name) > 60:
            raise HTTPException(422, '工作区名称需为 1–60 个字符')
        with connect(self.db_path) as db:
            if db.execute('SELECT 1 FROM music_workspaces WHERE name=?', (name,)).fetchone():
                raise HTTPException(409, '工作区已存在')
            db.execute('INSERT INTO music_workspaces (name, created) VALUES (?,?)', (name, time.time()))
        return {'name': name}

    def rename_music_workspace(self, old_name, new_name):
        old_name, new_name = old_name.strip(), new_name.strip()
        if not old_name or not new_name or len(new_name) > 60:
            raise HTTPException(422, '工作区名称应为 1～60 个字符')
        with connect(self.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            if not db.execute('SELECT 1 FROM music_workspaces WHERE name=?', (old_name,)).fetchone():
                raise HTTPException(404, '工作区不存在')
            if old_name == new_name:
                return {'name': new_name}
            if db.execute('SELECT 1 FROM music_workspaces WHERE name=?', (new_name,)).fetchone():
                raise HTTPException(409, '工作区名称已存在')
            db.execute('UPDATE music_workspaces SET name=? WHERE name=?', (new_name, old_name))
            db.execute('UPDATE music_album_songs SET workspace_name=? WHERE workspace_name=?', (new_name, old_name))
            db.execute('UPDATE music_collection_annotations SET workspace_name=? WHERE workspace_name=?', (new_name, old_name))
            db.execute('UPDATE music_metadata SET group_name=? WHERE group_name=?', (new_name, old_name))
            for field in ('workspace', 'source_group'):
                db.execute("UPDATE jobs SET request=json_set(request, '$." + field + "', ?) WHERE json_extract(request, '$." + field + "')=?", (new_name, old_name))
        return {'name': new_name}

    def music_workspace_details(self, name):
        with connect(self.db_path) as db:
            sync_workspace_updates(db)
            row = db.execute('SELECT name,title,description,genre,cover,cover_mime,created,updated FROM music_workspaces WHERE name=?', (name,)).fetchone()
        if row is None:
            raise HTTPException(404, '工作区不存在')
        cover = ('data:' + row['cover_mime'] + ';base64,' + base64.b64encode(row['cover']).decode('ascii')) if row['cover'] else None
        return {'name': row['name'], 'title': row['title'] or row['name'],
                'description': row['description'], 'genre': row['genre'], 'cover': cover,
                'created': row['created'], 'updated': row['updated']}

    def update_music_workspace_details(self, name, details, *, partial=False):
        if partial and not (details.model_fields_set & {'title', 'description', 'genre', 'cover_base64', 'remove_cover'}):
            raise HTTPException(422, '至少提供一个需要修改的字段')
        cover = None
        if details.cover_base64 is not None:
            if not details.cover_mime or details.remove_cover:
                raise HTTPException(422, '封面数据无效')
            try:
                cover = base64.b64decode(details.cover_base64, validate=True)
            except (ValueError, binascii.Error):
                raise HTTPException(422, '封面数据无效')
            if not cover or len(cover) > 5 * 1024 * 1024:
                raise HTTPException(413, '封面图片不能超过 5 MB')
            signatures = {'image/png': cover.startswith(b'\x89PNG\r\n\x1a\n'),
                          'image/jpeg': cover.startswith(b'\xff\xd8\xff'),
                          'image/webp': cover.startswith(b'RIFF') and cover[8:12] == b'WEBP'}
            if not signatures[details.cover_mime]:
                raise HTTPException(415, '封面格式无效')
        with connect(self.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            existing = db.execute('SELECT title,description,genre FROM music_workspaces WHERE name=?', (name,)).fetchone()
            if existing is None:
                raise HTTPException(404, '工作区不存在')
            title = (existing['title'] or name) if partial and details.title is None else details.title.strip()
            description = existing['description'] if partial and details.description is None else details.description.strip()
            genre = existing['genre'] if partial and details.genre is None else details.genre.strip()
            if not title:
                raise HTTPException(422, '专辑标题不能为空')
            if cover is not None:
                db.execute('UPDATE music_workspaces SET title=?,description=?,genre=?,cover=?,cover_mime=? WHERE name=?',
                           (title, description, genre, cover, details.cover_mime, name))
            elif details.remove_cover:
                db.execute('UPDATE music_workspaces SET title=?,description=?,genre=?,cover=NULL,cover_mime=NULL WHERE name=?',
                           (title, description, genre, name))
            else:
                db.execute('UPDATE music_workspaces SET title=?,description=?,genre=? WHERE name=?',
                           (title, description, genre, name))
        return self.music_workspace_details(name)

    def music_album_songs(self, name):
        with connect(self.db_path) as db:
            if not db.execute('SELECT 1 FROM music_workspaces WHERE name=?', (name,)).fetchone():
                raise HTTPException(404, '工作区不存在')
            entries = db.execute('SELECT job_id,song_index,position,is_lead FROM music_album_songs WHERE workspace_name=? ORDER BY position,job_id,song_index', (name,)).fetchall()
        result = []
        for entry in entries:
            try:
                job = self.job(entry['job_id'])
            except HTTPException:
                continue
            index = entry['song_index']
            files = (job['result'] or {}).get('files', [])
            if index in job.get('deleted_indices', []) or index >= len(files):
                continue
            titles = job['request'].get('song_titles') or []
            title = (job.get('song_metadata') or {}).get(str(index), {}).get('title') or files[index].get('title') or (titles[index] if index < len(titles) else job['request'].get('title')) or job['id']
            result.append({'job_id': job['id'], 'song_index': index, 'title': title, 'position': entry['position'],
                           'track_number': job['song_metadata'].get(str(index), {}).get('track_number', 0), 'is_lead': bool(entry['is_lead'])})
        return result

    def set_music_album_song(self, name, job_id, index, *, included):
        job = self.job(job_id)
        files = (job['result'] or {}).get('files', [])
        group = (job.get('song_metadata') or {}).get(str(index), {}).get('group', job['request'].get('source_group', job['request'].get('workspace', '')))
        if job['service'] != 'music' or job['status'] != 'succeeded' or index < 0 or index >= len(files) or index in job.get('deleted_indices', []) or group != name:
            raise HTTPException(404, '当前工作区中没有这首歌曲')
        with connect(self.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            if not db.execute('SELECT 1 FROM music_workspaces WHERE name=?', (name,)).fetchone():
                raise HTTPException(404, '工作区不存在')
            if included:
                db.execute('INSERT OR IGNORE INTO music_album_songs (workspace_name,job_id,song_index,position) VALUES (?,?,?,(SELECT COALESCE(MAX(position),-1)+1 FROM music_album_songs WHERE workspace_name=?))', (name, job_id, index, name))
            else:
                db.execute('DELETE FROM music_album_songs WHERE workspace_name=? AND job_id=? AND song_index=?', (name, job_id, index))
        return self.music_album_songs(name)

    def lead_music_album_song(self, name, job_id, index):
        if not any(song['job_id'] == job_id and song['song_index'] == index for song in self.music_album_songs(name)):
            raise HTTPException(404, '专辑中没有这首歌曲')
        with connect(self.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            if not db.execute('SELECT 1 FROM music_album_songs WHERE workspace_name=? AND job_id=? AND song_index=?', (name, job_id, index)).fetchone():
                raise HTTPException(404, '专辑中没有这首歌曲')
            db.execute('UPDATE music_album_songs SET is_lead=0 WHERE workspace_name=?', (name,))
            db.execute('UPDATE music_album_songs SET is_lead=1 WHERE workspace_name=? AND job_id=? AND song_index=?', (name, job_id, index))
        return self.music_album_songs(name)

    def clear_music_album_lead(self, name):
        with connect(self.db_path) as db:
            if not db.execute('SELECT 1 FROM music_workspaces WHERE name=?', (name,)).fetchone():
                raise HTTPException(404, '工作区不存在')
            db.execute('UPDATE music_album_songs SET is_lead=0 WHERE workspace_name=?', (name,))
        return self.music_album_songs(name)

    def edit_song(self, job_id, index, title=None, group=None, notes=None, track_number=None, song_type=None):
        job = self.job(job_id)
        update_title = title is not None and index in job.get('lyrics_indices', [])
        count = len((job['result'] or {}).get('files', [])) or job['request'].get('count') or 1
        if job['service'] != 'music' or index < 0 or index >= count or index in job.get('deleted_indices', []):
            raise HTTPException(404, '歌曲不存在')
        with connect(self.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            current = db.execute('SELECT title, group_name FROM music_metadata WHERE job_id=? AND song_index=?', (job_id, index)).fetchone()
            request = job['request']
            previous = current['group_name'] if current else request.get('source_group', request.get('workspace', ''))
            if group is None:
                group = previous
            if title is None:
                files = (job['result'] or {}).get('files', [])
                titles = request.get('song_titles') or []
                title = (current['title'] if current else None) or (files[index].get('title') if index < len(files) else None) or (titles[index] if index < len(titles) else request.get('title')) or f'歌曲 {job_id[:8]}_{index+1}'
            if previous != group:
                db.execute('DELETE FROM music_album_songs WHERE workspace_name=? AND job_id=? AND song_index=?', (previous, job_id, index))
            db.execute('''INSERT INTO music_metadata (job_id,song_index,title,group_name,notes,track_number,song_type) VALUES (?,?,?,?,?,?,?)
                ON CONFLICT(job_id,song_index) DO UPDATE SET title=excluded.title,group_name=excluded.group_name,
                notes=COALESCE(?,music_metadata.notes),track_number=COALESCE(?,music_metadata.track_number),
                song_type=COALESCE(excluded.song_type,music_metadata.song_type)''',
                (job_id,index,title,group,notes or '',track_number or 0,song_type,notes,track_number))
            if group:
                db.execute('INSERT OR IGNORE INTO music_workspaces (name, created) VALUES (?,?)', (group, time.time()))
            sync_workspace_updates(db)
        if update_title:
            from .lyrics_versions import sync_song_versions
            sync_song_versions(self, job_id, index)
        return self.job(job_id)

    async def trash_music_song(self, job_id, index, mode=None):
        from .recycle import recycle_directory
        async with self.control_lock:
            job = self.job(job_id)
            files = (job['result'] or {}).get('files', [])
            count = len(files) or int(bool(job['request'].get('import_source')))
            if job['service'] != 'music' or not 0 <= index < count or index in job.get('deleted_indices', []):
                raise HTTPException(404, '歌曲不存在')
            if job['status'] != 'succeeded':
                raise HTTPException(409, '请等待生成任务结束后再删除')
            if mode is not None or job['request'].get('import_source'):
                from .music_song_directory import remove_song_entry
                if mode == 'directory':
                    await asyncio.to_thread(remove_song_entry, self, job, index, recycle_files=True)
                else:
                    remove_song_entry(self, job, index, recycle_files=False)
                return {'job_id': job_id, 'audio_index': index, 'trashed': True,
                        'deleted_indices': sorted([*job.get('deleted_indices', []), index])}
            if len(job_id) != 32 or any(c not in '0123456789abcdef' for c in job_id):
                raise HTTPException(409, '生成目录标识无效')
            roots = {Path(self.active.music.output_dir).resolve(), Path(self.config.music.output_dir).resolve()}
            candidates = [root / job_id for root in roots if (root / job_id).is_dir()]
            if len(candidates) != 1:
                raise HTTPException(409, '找不到唯一的生成目录，请检查歌曲输出目录配置')
            directory = candidates[0]
            if directory.is_symlink() or directory.is_junction() or directory.resolve().parent not in roots:
                raise HTTPException(409, '生成目录路径无效')
            scores = (job['result'] or {}).get('scores', [])
            entries = [files[index]] + [score for score in scores if score['audio_index'] == index]
            targets = {Path(entry['path']) for entry in entries}
            if any(path.is_symlink() or path.resolve().parent != directory.resolve() or not path.is_file() for path in targets):
                raise HTTPException(409, '歌曲文件与生成目录不匹配或文件不存在')
            other_entries = [file for i, file in enumerate(files) if i != index] + [score for score in scores if score['audio_index'] != index]
            if any(Path(entry['path']).resolve() in {path.resolve() for path in targets} for entry in other_entries):
                raise HTTPException(409, '其他歌曲共用这些文件，无法单独删除')
            with connect(self.db_path) as db:
                pending = db.execute("SELECT request FROM jobs WHERE status IN ('queued','running')").fetchall()
            for row in pending:
                request = json.loads(row['request'])
                same_song = request.get('source_job_id') == job_id and request.get('source_audio_index') in (None, index)
                same_file = any(request.get(key) and Path(request[key]).resolve() in {path.resolve() for path in targets} for key in ('reference_audio_path', 'input_path'))
                if same_song or same_file:
                    raise HTTPException(409, '其他任务正在使用这首歌曲，请等待任务结束后再删除')
            # Recycle a folder containing only this song. Keep the shared batch directory
            # and original result indices intact so sibling URLs and references stay valid.
            staging = directory / (f'.trash-song-{index}-' + uuid.uuid4().hex)
            moved = []
            try:
                staging.mkdir()
                for path in sorted(targets):
                    destination = staging / path.name
                    path.rename(destination)
                    moved.append((path, destination))
                await asyncio.to_thread(recycle_directory, staging)
            except Exception as error:
                for original, staged in reversed(moved):
                    if staged.exists():
                        staged.rename(original)
                if staging.exists() and not any(staging.iterdir()):
                    staging.rmdir()
                raise HTTPException(409, f'无法移入回收站：{error}') from error
            with connect(self.db_path) as db:
                db.execute('INSERT INTO music_song_trash VALUES (?,?,?,?)', (job_id, index, str(staging), time.time()))
                sync_workspace_updates(db)
            return {'job_id': job_id, 'audio_index': index, 'trashed': True, 'deleted_indices': self.job(job_id)['deleted_indices']}

    async def trash_music_job(self, job_id):
        return await self.trash_generated_job(job_id, 'music')

    async def trash_generated_job(self, job_id, service):
        from .recycle import recycle_directory
        async with self.control_lock:
            job = self.job(job_id)
            if service not in ('tts', 'music') or job['service'] != service:
                raise HTTPException(404, '任务不存在')
            if job['status'] not in ('succeeded', 'failed', 'cancelled') or (self.current and self.current['id'] == job_id):
                raise HTTPException(409, '请等待生成任务结束后再删除')
            if len(job_id) != 32 or any(c not in '0123456789abcdef' for c in job_id):
                raise HTTPException(409, '生成目录标识无效')
            entries = (job['result'] or {}).get('files', []) + (job['result'] or {}).get('scores', [])
            if service == 'tts' and entries:
                # The recorded output still identifies this job after a model output folder changes.
                directory = Path(entries[0]['path']).absolute().parent
                if directory.name != job_id or any(Path(entry['path']).absolute().parent != directory for entry in entries):
                    raise HTTPException(409, '生成文件与目录不匹配')
                if not directory.parent.is_dir():
                    raise HTTPException(409, '无法访问任务的输出目录')
            else:
                field = 'breeze_output_dir' if service == 'tts' and job['request'].get('model') == 'breeze-tts2' else 'output_dir'
                roots = {Path(getattr(getattr(cfg, service), field)).resolve() for cfg in (self.active, self.config)}
                candidates = [root / job_id for root in roots if os.path.lexists(root / job_id)]
                if len(candidates) > 1 or (service == 'music' and not candidates):
                    raise HTTPException(409, '找不到唯一的生成目录，请检查输出目录配置')
                # A job cancelled before inference has no directory to recycle.
                directory = candidates[0] if candidates else None
            if directory and (directory.is_symlink() or directory.is_junction() or
                              (directory.exists() and not directory.is_dir())):
                raise HTTPException(409, '生成目录路径无效')
            for entry in entries:
                if not inside(entry['path'], directory):
                    raise HTTPException(409, '生成文件与目录不匹配')
            with connect(self.db_path) as db:
                pending = db.execute("SELECT request FROM jobs WHERE status IN ('queued','running')").fetchall()
            for row in pending:
                request = json.loads(row['request'])
                if request.get('source_job_id') == job_id or (directory and any(request.get(key) and inside(request[key], directory) for key in ('reference_audio_path', 'input_path', 'reference_path'))):
                    raise HTTPException(409, '其他任务正在使用此目录，请等待任务结束后再删除')
            def recycle_and_hide():
                with connect(self.db_path) as db:
                    # The marker becomes visible only after the OS confirms the move.
                    db.execute('INSERT INTO music_trash VALUES (?,?,?)', (job_id, str(directory) if directory else '', time.time()))
                    if service == 'music':
                        sync_workspace_updates(db)
                    if directory and directory.exists():
                        try:
                            recycle_directory(directory)
                        except Exception as error:
                            raise HTTPException(409, f'无法移入回收站：{error}') from error
            await asyncio.to_thread(recycle_and_hide)
            return {'job_id': job_id, 'trashed': True}

    def job(self, job_id):
        with connect(self.db_path) as db:
            row = db.execute('SELECT * FROM jobs WHERE id=? AND id NOT IN (SELECT job_id FROM music_trash)', (job_id,)).fetchone()
        if not row:
            raise HTTPException(404, '任务不存在')
        return self.job_dict(row)

    def update(self, job_id, status, result=None, error=None):
        completed = None
        with connect(self.db_path) as db:
            db.execute('UPDATE jobs SET status=?,updated=?,result=?,error=? WHERE id=?', (status, time.time(), json.dumps(result) if result is not None else None, error, job_id))
            if status == 'succeeded':
                row = db.execute('SELECT service,request FROM jobs WHERE id=?',(job_id,)).fetchone()
                if row and row['service'] in ('music','lyrics'):
                    from .music_languages import seed_languages
                    completed = row['service']
                    origin = json.loads(row['request'])
                    source = origin.get('source_job_id') if completed == 'lyrics' else job_id
                    if source: seed_languages(db,source)
            if db.execute("SELECT 1 FROM jobs WHERE id=? AND service='music'", (job_id,)).fetchone():
                sync_workspace_updates(db)
        if completed == 'lyrics' and (result or {}).get('karaoke'):
            from .lyrics_versions import sync_song_versions
            sync_song_versions(self, source, origin.get('source_audio_index'))
        elif completed == 'music' and (result or {}).get('files'):
            from .song_lyrics_files import sync_song_text
            sync_song_text(self, job_id)

    def existing_music_titles(self):
        # Include queued submissions and the full history, beyond the UI's 200-job limit.
        with connect(self.db_path) as db:
            rows = db.execute("SELECT id,request,result FROM jobs WHERE service='music' AND status IN ('queued','running','succeeded') AND id NOT IN (SELECT job_id FROM music_trash)").fetchall()
            metadata = {(row['job_id'], row['song_index']): row['title'] for row in db.execute('SELECT job_id,song_index,title FROM music_metadata')}
            deleted = {(row['job_id'], row['song_index']) for row in db.execute('SELECT job_id,song_index FROM music_song_trash')}
        titles = set()
        for row in rows:
            request = json.loads(row['request'])
            if request.get('operation') in ('transcribe', 'analyze'):
                continue
            files = json.loads(row['result'] or '{}').get('files', [])
            saved = request.get('song_titles', [])
            for index in range(len(files) or len(saved) or request.get('count') or 1):
                if (row['id'], index) in deleted:
                    continue
                title = metadata.get((row['id'], index)) or (files[index].get('title') if index < len(files) else None) or (saved[index] if index < len(saved) else request.get('title'))
                if title:
                    titles.add(str(title))
        return titles

    async def submit(self, name, request):
        async with self.control_lock:
            analysis = name == 'music' and request.get('operation') == 'analyze'
            if analysis:
                with connect(self.db_path) as db:
                    row = db.execute("""SELECT * FROM jobs WHERE service='music' AND status IN ('queued','running')
                        AND json_extract(request,'$.operation')='analyze' AND json_extract(request,'$.source_job_id')=?
                        AND json_extract(request,'$.source_audio_index')=? ORDER BY created DESC LIMIT 1""",
                        (request['source_job_id'], request['source_audio_index'])).fetchone()
                if row:
                    return self.job_dict(row)
            if name == 'music' and request.get('operation') == 'separate':
                # One in-flight separation per original track, including rapid double-clicks.
                for job in self.jobs():
                    if job['status'] in ('queued', 'running') and job['request'].get('operation') == 'separate' and job['request'].get('source_job_id') == request['source_job_id'] and job['request'].get('source_audio_index') == request['source_audio_index']:
                        return job
            breeze = name == 'tts' and request.get('model') == 'breeze-tts2'
            if breeze:
                from .breeze_worker import check_breeze
                issues = check_breeze(self.active.tts.model_dump())
                if not self.active.tts.enabled or issues:
                    raise HTTPException(503, '；'.join(issues) or '文字转语音服务已停用')
            elif analysis:
                # Analysis does not require a YuE2 checkpoint or a ready generation service.
                cfg = self.active.music
                if not cfg.enabled or not Path(cfg.python).is_file() or not (Path(cfg.ffmpeg).is_file() or shutil.which(cfg.ffmpeg)):
                    raise HTTPException(503, '请配置音乐 Python 和 FFmpeg，并启用音乐服务后再分析')
            else:
                self.require(name)
            if self.queue.full():
                raise HTTPException(429, '任务队列已满（32），请稍后重试')
            job_id = uuid.uuid4().hex
            cfg = getattr(self.active, name).model_dump()
            if breeze:
                cfg['output_dir'] = cfg['breeze_output_dir']
                cfg['device'] = 'cuda'
                request['cfg_scale'] = request.get('cfg_scale') or cfg['breeze_cfg_scale']
            if name == 'auk':
                for key in ('steps', 'cfg'):
                    if request.get(key) is None:
                        request[key] = cfg[key]
            if name in ('tts', 'vc') and not breeze:
                keys = ('language', 'temperature', 'max_new_tokens') if name == 'tts' else ('diffusion_steps', 'inference_cfg_rate', 'length_adjust')
                for key in keys:
                    if request.get(key) is None:
                        request[key] = cfg[key]
                if name == 'tts' and not request.get('reference_upload_id'):
                    request['speaker'] = request.get('speaker') or cfg['speaker']
            if name == 'sfx':
                for key in ('seconds', 'num_inference_steps', 'cfg_scale', 'sigma_shift'):
                    if request.get(key) is None:
                        request[key] = cfg[key]
                request['count'] = request.get('count') or cfg['default_count']
            if name == 'music' and request.get('operation') not in ('separate', 'analyze'):
                if request.get('seed') == -1:
                    request['seed'] = secrets.randbelow(2**32-1)
                from .music_names import song_titles
                for key in ('steps', 'cfg', 'max_duration'):
                    if request.get(key) is None:
                        request[key] = cfg[key]
                request['count'] = request.get('count') or cfg['default_count']
                request['song_titles'] = song_titles(request.get('title', ''), request['count'], self.existing_music_titles())
            with connect(self.db_path) as db:
                db.execute('INSERT INTO jobs VALUES (?,?,?,?,?,?,NULL,NULL)', (job_id, name, 'queued', time.time(), time.time(), json.dumps(request)))
                if name == 'music' and request.get('operation') not in ('separate', 'analyze') and request.get('workspace'):
                    group = request['workspace']
                    db.execute('INSERT OR IGNORE INTO music_workspaces (name, created) VALUES (?,?)', (group, time.time()))
                    for index, title in enumerate(request['song_titles']):
                        db.execute('INSERT INTO music_metadata (job_id,song_index,title,group_name) VALUES (?,?,?,?)', (job_id, index, title, group))
                if name == 'music':
                    sync_workspace_updates(db)
            self.queue.put_nowait((job_id, name, request, cfg))
            self.log(f'{name} 任务已排队 {job_id}')
            return self.job(job_id)

    async def cancel(self, job_id):
        job = self.job(job_id)
        if job['status'] not in ('queued', 'running'):
            raise HTTPException(409, '任务已经结束')
        self.update(job_id, 'cancelled', error='用户取消')
        if self.current and self.current['id'] == job_id and self.process and self.process.returncode is None:
            self.process.kill()
            await self.process.wait()
        return self.job(job_id)

    async def work(self):
        while True:
            job_id, name, request, cfg = await self.queue.get()
            tree = None
            try:
                # Cancelled queue entries can already be hidden from the public job list.
                with connect(self.db_path) as db:
                    queued = db.execute('SELECT status FROM jobs WHERE id=?', (job_id,)).fetchone()
                if not queued or queued['status'] != 'queued':
                    continue
                self.current = {'id': job_id, 'service': name}
                self.update(job_id, 'running')
                workdir = Path(cfg['output_dir']) / job_id
                workdir.mkdir(parents=True, exist_ok=True)
                payload = workdir / 'request.json'
                payload.write_text(json.dumps({'service': name, 'config': cfg, 'request': request, 'output': str(workdir)}, ensure_ascii=False), 'utf-8')
                with (workdir / 'worker.log').open('wb') as log:
                    env = {**os.environ, 'PYTHONUTF8':'1', 'PYTHONUNBUFFERED':'1'}
                    self.process = await asyncio.create_subprocess_exec(cfg['python'], str(Path(__file__).with_name('worker.py')), str(payload), stdout=log, stderr=log, creationflags=CREATE_NO_WINDOW, env=env)
                    tree = ProcessTree(self.process.pid)
                    if self.job(job_id)['status'] == 'cancelled':
                        self.process.kill()
                    await asyncio.wait_for(self.process.wait(), cfg['timeout_seconds'])
                if self.job(job_id)['status'] == 'cancelled':
                    continue
                if self.process.returncode:
                    raise RuntimeError((workdir / 'worker.log').read_text('utf-8', errors='replace')[-6000:])
                result = json.loads((workdir / 'result.json').read_text('utf-8'))
                if name == 'music' and request.get('operation') == 'transcribe':
                    if not result.get('scores'):
                        raise RuntimeError('推理进程没有返回曲谱')
                elif not result.get('files'):
                    raise RuntimeError('推理进程没有返回音频')
                for idx, file in enumerate(result['files']):
                    if not inside(file['path'], workdir) or not Path(file['path']).is_file():
                        raise RuntimeError('推理结果路径无效')
                    file['url'] = f'/v1/jobs/{job_id}/files/{idx}'
                for idx, score in enumerate(result.get('scores', [])):
                    path = Path(score['path'])
                    if not inside(path, workdir) or not path.is_file() or path.suffix != '.abc' or path.stat().st_size > 1024 * 1024:
                        raise RuntimeError('曲谱结果路径或大小无效')
                    score['url'] = f'/v1/jobs/{job_id}/scores/{idx}'
                self.update(job_id, 'succeeded', result=result)
                self.log(f'{name} 任务完成 {job_id}')
            except asyncio.CancelledError:
                if self.process and self.process.returncode is None:
                    self.process.kill()
                    await self.process.wait()
                self.update(job_id, 'failed', error='服务关闭，任务中断')
                raise
            except Exception as error:
                if self.process and self.process.returncode is None:
                    self.process.kill()
                    await self.process.wait()
                if self.job(job_id)['status'] != 'cancelled':
                    self.update(job_id, 'failed', error=str(error) or '推理超时，进程已释放')
                self.log(f'{name} 任务失败 {job_id}: {error}')
            finally:
                if tree:
                    tree.close()
                self.current = None
                self.process = None
                self.queue.task_done()

    def scan_sync(self):
        cfg = self.active.library
        root = Path(cfg.directory).resolve(strict=True)
        entries = []
        for directory, dirs, files in os.walk(root, followlinks=False, onerror=lambda e: (_ for _ in ()).throw(e)):
            dirs[:] = [d for d in dirs if not Path(directory, d).is_symlink() and inside(Path(directory, d), root)]
            for name in files:
                path = Path(directory, name)
                if path.suffix.lower() not in AUDIO_EXTENSIONS or not inside(path, root):
                    continue
                relative = path.relative_to(root)
                category = str(relative.parent).replace('\\', '/') if relative.parent != Path('.') else '未分类'
                stat = path.stat()
                sound_id = uuid.uuid5(uuid.NAMESPACE_URL, str(path.resolve())).hex
                entries.append((sound_id, str(root), str(relative), name, category, stat.st_size, stat.st_mtime))
        with connect(cfg.database) as db:
            db.execute('DELETE FROM sounds WHERE root=?', (str(root),))
            db.executemany('INSERT INTO sounds VALUES (?,?,?,?,?,?,?)', entries)
        self.log(f'音效扫描完成：{len(entries)} 个文件')
        return {'count': len(entries)}

    def sounds(self, category='', q='', limit=50, offset=0):
        self.require('library')
        root = str(Path(self.active.library.directory).resolve())
        where = 'root=? AND (?="" OR category=?) AND instr(lower(name),lower(?))>0'
        args = (root, category, category, q)
        with connect(self.active.library.database) as db:
            total = db.execute(f'SELECT count(*) FROM sounds WHERE {where}', args).fetchone()[0]
            rows = db.execute(f'SELECT * FROM sounds WHERE {where} ORDER BY name LIMIT ? OFFSET ?', (*args, limit, offset)).fetchall()
        return {'total': total, 'items': [{**dict(row), 'url': f'/v1/sounds/{row["id"]}/audio'} for row in rows]}

    def sound_path(self, sound_id):
        self.require('library')
        root = Path(self.active.library.directory).resolve()
        with connect(self.active.library.database) as db:
            row = db.execute('SELECT path FROM sounds WHERE id=? AND root=?', (sound_id, str(root))).fetchone()
        if not row:
            raise HTTPException(404, '音效不存在')
        path = root / row['path']
        if not inside(path, root) or not path.is_file():
            raise HTTPException(404, '文件不存在或已移出音效目录')
        return path
