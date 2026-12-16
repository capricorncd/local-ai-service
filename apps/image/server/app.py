import asyncio
import io
import json
import os
import secrets
import sqlite3
from contextlib import closing
import subprocess
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Depends, HTTPException, UploadFile, Header
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from PIL import Image, ImageOps
from domain import Config, Adapter, Generate, Project, ImageDescription, inspect_models, inspect_lora, build_prompt, face_roles
import png_metadata
from recents import RecentStore
from image_recycle import recycle_directory
from model_catalog import discover

Image.MAX_IMAGE_PIXELS = 20_000_000

def create_app(home: Path, cors_origins: list[str] | None = None):
    home.mkdir(parents=True, exist_ok=True)
    uploads, outputs = home / 'uploads', home / 'outputs'
    uploads.mkdir(exist_ok=True)
    outputs.mkdir(exist_ok=True)
    token_path = home / 'api-token'
    if not token_path.exists():
        token_path.write_text(secrets.token_urlsafe(32))
    token = token_path.read_text().strip()
    config_path = home / 'config.json'
    lock = threading.RLock()
    pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix='image-jobs')
    processes = {}
    stopping = threading.Event()
    db_path = home / 'images.sqlite3'
    recents = RecentStore(db_path)

    def sql(query, params=(), fetch=False):
        with closing(sqlite3.connect(db_path)) as db, db:
            db.row_factory = sqlite3.Row
            cur = db.execute(query, params)
            return [dict(row) for row in cur.fetchall()] if fetch else None

    sql('CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, created REAL, status TEXT, request TEXT, error TEXT, progress INTEGER DEFAULT 0)')
    with closing(sqlite3.connect(db_path)) as db, db:
        columns = {col[1] for col in db.execute('PRAGMA table_info(jobs)')}
        for field in ('started_at', 'finished_at'):
            if field not in columns:
                db.execute(f'ALTER TABLE jobs ADD COLUMN {field} REAL')
    sql('CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT, updated REAL)')
    projects_dir = home / 'projects'
    projects_dir.mkdir(exist_ok=True)
    sql("UPDATE jobs SET status='failed',error='Application stopped before completion' WHERE status IN ('queued','running')")

    def config():
        return Config.model_validate_json(config_path.read_text('utf-8')) if config_path.exists() else Config()

    def uploaded(id):
        if len(id) != 32 or any(c not in '0123456789abcdef' for c in id):
            raise HTTPException(404, 'Image not found')
        path = uploads / f'{id}.png'
        if not path.is_file():
            raise HTTPException(404, 'Image not found')
        return path

    def row(id):
        rows = sql('SELECT * FROM jobs WHERE id=?', (id,), True)
        if not rows:
            raise HTTPException(404, 'Job not found')
        result = rows[0]
        result['request'] = json.loads(result['request'])
        result['file'] = str(outputs / id / 'image.png') if result['status'] == 'completed' else None
        if result['file'] and not result['finished_at']:
            # Old jobs lack timestamps. Use the original output creation time, not later metadata edits.
            try:
                start = (outputs / id / 'input.json').stat().st_mtime
                stat = Path(result['file']).stat()
                finish = getattr(stat, 'st_birthtime', stat.st_mtime)
                if result['created'] <= start <= finish:
                    result.update(started_at=start, finished_at=finish, estimated=True)
            except OSError:
                pass
        return result

    def run(id, req, cfg):
        with lock:
            if stopping.is_set() or row(id)['status'] != 'queued':
                return
            sql("UPDATE jobs SET status='running',started_at=? WHERE id=?", (time.time(),id))
        try:
            directory = outputs / id
            directory.mkdir(exist_ok=True)
            payload = {'request': req.model_dump(), 'config': cfg.model_dump(), 'prompt': build_prompt(req), 'face_roles':face_roles(req),
                       'references': [str(uploaded(i)) for i in req.references],
                       'mask': str(uploaded(req.mask)) if req.mask else None, 'output': str(directory / 'image.png')}
            (directory / 'input.json').write_text(json.dumps(payload, ensure_ascii=False), 'utf-8')
            with (directory / 'worker.log').open('w', encoding='utf-8') as log:
                with lock:
                    if row(id)['status'] == 'cancelled' or stopping.is_set():
                        return
                    proc = subprocess.Popen([cfg.python, str(Path(__file__).with_name('worker.py')), str(directory / 'input.json')],
                        stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                        env={**os.environ, 'PYTHONUTF8':'1', 'PYTHONUNBUFFERED':'1'},
                        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
                    processes[id] = proc
                while proc.poll() is None:
                    try:
                        progress = json.loads((directory / 'progress.json').read_text())['progress']
                        sql('UPDATE jobs SET progress=? WHERE id=?', (progress, id))
                    except (OSError, ValueError, KeyError):
                        pass
                    time.sleep(.5)
                if proc.returncode != 0:
                    raise RuntimeError((directory / 'worker.log').read_text('utf-8')[-4000:])
                if not (directory / 'image.png').is_file():
                    raise RuntimeError('Inference exited without an image')
            with lock:
                if row(id)['status'] != 'cancelled':
                    sql("UPDATE jobs SET status='completed',progress=100,finished_at=? WHERE id=?", (time.time(),id))
        except Exception as e:
            with lock:
                if row(id)['status'] != 'cancelled':
                    sql("UPDATE jobs SET status='failed',error=?,finished_at=? WHERE id=?", (str(e),time.time(),id))
        finally:
            with lock:
                processes.pop(id, None)

    @asynccontextmanager
    async def lifespan(app):
        yield
        stopping.set()
        with lock:
            for proc in processes.values():
                proc.terminate()
        pool.shutdown(wait=True, cancel_futures=True)

    app = FastAPI(title='Local AI Image', lifespan=lifespan)
    app.add_middleware(CORSMiddleware, allow_origins=['http://127.0.0.1:1421', 'http://localhost:1421', 'http://tauri.localhost', 'tauri://localhost', *(cors_origins or [])], allow_methods=['GET','POST','PUT'], allow_headers=['Authorization','Content-Type'])

    def auth(authorization: str = Header(default='')):
        if not secrets.compare_digest(authorization, f'Bearer {token}'):
            raise HTTPException(401, 'Unauthorized')

    @app.middleware('http')
    async def body_limit(request, call_next):
        # Bound streamed bodies too; a forged Content-Length must not bypass limits.
        if request.method in ('POST','PUT'):
            from starlette.responses import JSONResponse
            total = 0
            body = bytearray()
            async for chunk in request.stream():
                total += len(chunk)
                if total > 200 * 1024 * 1024:
                    return JSONResponse({'detail':'Request exceeds 200 MB'}, status_code=413)
                body.extend(chunk)
            request._body = bytes(body)
        return await call_next(request)

    @app.get('/health')
    def health():
        return {'status': 'ready', 'app':'local-ai-image', 'version':'0.1.0'}

    @app.get('/v1/recents', dependencies=[Depends(auth)])
    def recent_list():
        return recents.list()

    @app.post('/v1/recents', dependencies=[Depends(auth)])
    def recent_save(project: Project):
        return recents.save(project)

    @app.get('/v1/recents/{id}', dependencies=[Depends(auth)])
    def recent_open(id: str):
        value = recents.get(id)
        if value is None:
            raise HTTPException(404, 'Operation record not found')
        return value

    @app.get('/v1/config', dependencies=[Depends(auth)])
    def get_config():
        cfg = config()
        catalog = discover(cfg)
        return {'config': {**cfg.model_dump(), **{k:v for k,v in catalog['defaults'].items() if not getattr(cfg,k)}},
                'catalog':catalog, 'models': inspect_models(cfg) + [{**m,'role':'krea2_'+m['role']} for m in inspect_models(cfg,'krea2')],
                'runtime_checks': {'python':Path(cfg.python).is_file(), 'core':(Path(cfg.core) / 'comfy/text_encoders/qwen_image21.py').is_file()},
                'runtime_ready': Path(cfg.python).is_file() and (Path(cfg.core) / 'comfy/text_encoders/qwen_image21.py').is_file()}

    @app.put('/v1/config', dependencies=[Depends(auth)])
    def save_config(cfg: Config):
        temp = config_path.with_suffix('.tmp')
        with lock:
            temp.write_text(cfg.model_dump_json(indent=2), 'utf-8')
            temp.replace(config_path)
        return get_config()

    @app.post('/v1/images', dependencies=[Depends(auth)])
    async def upload(file: UploadFile):
        data = await file.read(32 * 1024 * 1024 + 1)
        await file.close()
        if len(data) > 32 * 1024 * 1024:
            raise HTTPException(413, 'Image exceeds 32 MB')
        try:
            with Image.open(io.BytesIO(data)) as source:
                if source.width * source.height > 20_000_000:
                    raise ValueError('Image exceeds 20 megapixels')
                image = ImageOps.exif_transpose(source).convert('RGBA')
                id = uuid.uuid4().hex
                image.save(uploads / f'{id}.png')
            return {'id': id, 'width': image.width, 'height': image.height, 'name': file.filename}
        except (OSError, ValueError, Image.DecompressionBombError) as e:
            raise HTTPException(400, str(e)) from e

    @app.get('/v1/images/{id}', dependencies=[Depends(auth)])
    def get_image(id: str):
        return FileResponse(uploaded(id), media_type='image/png')

    @app.post('/v1/jobs', status_code=202, dependencies=[Depends(auth)])
    def generate(req: Generate):
        cfg = config()
        catalog = discover(cfg)
        if req.model_file and Path(req.model_file) not in [Path(m['path']) for m in catalog[req.engine]]:
            raise HTTPException(409, 'Selected model is not in the configured model list; refresh Settings')
        if req.engine == 'krea2':
            cfg = cfg.model_copy(update={k:v for k,v in catalog['defaults'].items() if k.startswith('krea2_')})
            if req.model_file:
                cfg = cfg.model_copy(update={'krea2_model':req.model_file})
            checks = inspect_models(cfg, 'krea2')
        else:
            if req.model_file:
                cfg = cfg.model_copy(update={'model':req.model_file})
            checks = inspect_models(cfg)
        missing = [m['role'] for m in checks if not m['ready']]
        if missing:
            raise HTTPException(409, f'Model files missing or incomplete: {", ".join(missing)}')
        model_name = cfg.paths(req.engine)['model'].name.lower()
        steps, guidance = (52, 3.5) if req.engine == 'krea2' and 'raw' in model_name else (
            (8, 1) if req.engine == 'krea2' or 'turbo' in model_name else (25, 1))
        if 'steps' not in req.model_fields_set:
            req.steps = steps
        if 'cfg' not in req.model_fields_set:
            req.cfg = guidance
        adapters = req.loras or ([Adapter(path=req.lora, strength=req.lora_strength)] if req.lora else [])
        for item in adapters:
            if not item.strength:
                continue
            adapter = inspect_lora(item.path)
            if not adapter['ready']:
                raise HTTPException(409, f"LoRA {Path(item.path).name} unavailable: {adapter['error']}")
            if item.trigger is None:
                item.trigger = adapter.get('trigger', '')
        req = req.model_copy(update={'loras':adapters})
        encoder_module = 'krea2.py' if req.engine == 'krea2' else 'qwen_image21.py'
        if not Path(cfg.python).is_file() or not (Path(cfg.core) / 'comfy/text_encoders' / encoder_module).is_file():
            raise HTTPException(409, 'Install the image runtime first: apps/image/scripts/setup.ps1')
        for ref in req.references:
            uploaded(ref)
        if req.mask:
            with Image.open(uploaded(req.mask)) as mask, Image.open(uploaded(req.references[0])) as source:
                if mask.size != source.size:
                    raise HTTPException(422, 'Mask dimensions must match the first reference image')
                if mask.convert('L').getextrema()[1] == 0:
                    raise HTTPException(422, 'Mask is empty')
        if req.seed == -1:
            req = req.model_copy(update={'seed': secrets.randbelow(2**32)})
        id = uuid.uuid4().hex
        record = req.model_dump()
        roles = face_roles(req)
        if roles:
            with Image.open(uploaded(req.references[roles[0]])) as target:
                record['output_size'] = target.size
        sql('INSERT INTO jobs(id,created,status,request) VALUES(?,?,?,?)', (id,time.time(),'queued',json.dumps(record,ensure_ascii=False)))
        pool.submit(run, id, req, cfg)
        return row(id)

    @app.get('/v1/jobs', dependencies=[Depends(auth)])
    def jobs():
        with lock:
            return [row(r['id']) for r in sql('SELECT id FROM jobs ORDER BY created DESC LIMIT 100', fetch=True)]

    @app.get('/v1/jobs/{id}', dependencies=[Depends(auth)])
    def get_job(id: str):
        return row(id)

    @app.post('/v1/jobs/{id}/cancel', dependencies=[Depends(auth)])
    def cancel(id: str):
        with lock:
            if row(id)['status'] in ('queued', 'running'):
                sql("UPDATE jobs SET status='cancelled',finished_at=? WHERE id=?", (time.time(),id))
                proc = processes.get(id)
                if proc and proc.poll() is None:
                    proc.terminate()
        return row(id)

    @app.delete('/v1/jobs/{id}', dependencies=[Depends(auth)])
    def delete_result(id: str):
        if len(id)!=32 or any(ch not in '0123456789abcdef' for ch in id):
            raise HTTPException(400, '无效的生成任务 ID')
        directory = outputs / id
        with lock:
            records = sql('SELECT status FROM jobs WHERE id=?', (id,), True)
            if not records:
                if directory.exists():
                    raise HTTPException(409, '无法确认生成目录归属，文件已保留。')
                return {'deleted':id}
            if records[0]['status'] in ('queued','running') or id in processes:
                raise HTTPException(409, '任务尚未结束，请先取消生成并等待进程退出。')
            if directory.is_symlink() or getattr(directory,'is_junction',lambda:False)() or directory.resolve()!=outputs.resolve()/id:
                raise HTTPException(409, '生成目录路径异常，已停止删除。')
            if directory.exists():
                if not directory.is_dir():
                    raise HTTPException(409, '生成目录无效。')
                try:
                    recycle_directory(directory)
                except Exception as exc:
                    raise HTTPException(409, f'无法移入回收站，已保留生成记录。{exc}') from exc
            sql('DELETE FROM jobs WHERE id=?', (id,))
        return {'deleted':id}

    @app.get('/v1/jobs/{id}/image', dependencies=[Depends(auth)])
    def result(id: str):
        job = row(id)
        if not job['file'] or not Path(job['file']).is_file():
            raise HTTPException(404, 'Image unavailable')
        return FileResponse(job['file'], media_type='image/png', filename=f'{id}.png')

    @app.put('/v1/jobs/{id}/metadata', dependencies=[Depends(auth)])
    def describe_image(id: str, description: ImageDescription):
        job = row(id)
        if job['status'] != 'completed' or not job['file'] or not Path(job['file']).is_file():
            raise HTTPException(409, 'Image is not ready')
        path = Path(job['file'])
        try:
            with lock:
                record = png_metadata.read(path)
                if record is None:
                    # Never turn a reconstructed prompt into an original prompt.
                    record = {'schema_version':1, 'generation_prompt':None, 'generation_prompt_status':'unavailable',
                              'generation_prompt_source':'No verified generation prompt embedded in this image',
                              'generation_mode':'unknown', 'reference_images':[]}
                record.update(description.model_dump())
                record['asset_name'] = description.asset_name.strip() or id
                record['description_source'] = '用户根据保存预览确认的画面描述'
                record.setdefault('observed_differences', '')
                result = png_metadata.write(path, record, path.parent / 'metadata-backups')
                verified = png_metadata.read(path)
                if verified != record:
                    raise ValueError('Image metadata read-back mismatch')
            return {'metadata':verified, 'pixel_data_sha256':result['pixel_data_sha256']}
        except (OSError, ValueError, TypeError, KeyError) as error:
            raise HTTPException(500, f'Metadata could not be saved: {error}') from error

    @app.post('/v1/jobs/{id}/reference', dependencies=[Depends(auth)])
    def reuse(id: str):
        job = row(id)
        if not job['file']:
            raise HTTPException(409, 'Image is not ready')
        import shutil
        new_id = uuid.uuid4().hex
        shutil.copyfile(job['file'], uploads / f'{new_id}.png')
        with Image.open(job['file']) as im:
            return {'id':new_id,'width':im.width,'height':im.height,'name':f'{id}.png'}

    def project_path(id):
        if len(id) != 32 or any(c not in '0123456789abcdef' for c in id):
            raise HTTPException(404, 'Project not found')
        return projects_dir / f'{id}.laimage'

    def store_project(id, project):
        import base64
        # Decode for validation only; retain exact original bytes in project data.
        for source in [s for l in project.layers for s in (l.source,l.originalSource,l.maskSource) if s] + ([project.mask] if project.mask else []):
            try:
                raw = base64.b64decode(source.split(',',1)[1], validate=True)
                with Image.open(io.BytesIO(raw)) as im:
                    if im.width*im.height > 20_000_000:
                        raise ValueError('Image pixel limit exceeded')
                    im.verify()
            except (ValueError,OSError,Image.DecompressionBombError) as e:
                raise HTTPException(422, 'Invalid embedded image') from e
        path = project_path(id)
        with lock:
            temp = path.with_suffix('.tmp')
            temp.write_text(project.model_dump_json(), 'utf-8')
            temp.replace(path)
            sql('INSERT OR REPLACE INTO projects(id,name,updated) VALUES(?,?,?)', (id,project.name,time.time()))
        return {'id':id,'name':project.name}

    @app.post('/v1/projects', status_code=201, dependencies=[Depends(auth)])
    def create_project(project: Project):
        return store_project(uuid.uuid4().hex, project)

    @app.put('/v1/projects/{id}', dependencies=[Depends(auth)])
    def update_project(id: str, project: Project):
        if not project_path(id).is_file():
            raise HTTPException(404, 'Project not found')
        return store_project(id, project)

    @app.get('/v1/projects', dependencies=[Depends(auth)])
    def projects():
        return sql('SELECT * FROM projects ORDER BY updated DESC', fetch=True)

    @app.get('/v1/projects/{id}', dependencies=[Depends(auth)])
    def get_project(id: str):
        path = project_path(id)
        if not path.is_file():
            raise HTTPException(404, 'Project not found')
        return FileResponse(path, media_type='application/json', filename=f'{id}.laimage')

    @app.post('/v1/projects/{id}/generate', status_code=202, dependencies=[Depends(auth)])
    def generate_project(id: str):
        import base64
        path = project_path(id)
        if not path.is_file():
            raise HTTPException(404, 'Project not found')
        project = Project.model_validate_json(path.read_text('utf-8'))
        layers = [l for l in project.layers if l.visible and l.reference]
        if len(layers) > 10:
            raise HTTPException(422, 'Select no more than 10 reference layers')
        def decode(data):
            with Image.open(io.BytesIO(base64.b64decode(data.split(',',1)[1]))) as im:
                return im.convert('RGBA')
        def persist(image):
            image_id = uuid.uuid4().hex
            image.save(uploads / f'{image_id}.png')
            return image_id
        references = []
        for layer in layers:
            canvas = Image.new('RGBA', (project.width,project.height))
            image = decode(layer.source)
            if layer.maskSource:
                from PIL import ImageChops
                mask_image = decode(layer.maskSource).resize(image.size)
                image.putalpha(ImageChops.multiply(image.getchannel('A'),mask_image.getchannel('A')))
            import math
            from PIL import ImageEnhance, ImageFilter, ImageOps
            size = (max(1,round(layer.width*layer.scale)),max(1,round(layer.height*(layer.scaleY or layer.scale))))
            # Crop through a bounded affine transform rather than allocating huge scaled layers.
            angle = math.radians(layer.rotation or 0)
            cos, sin = math.cos(angle), math.sin(angle)
            cx, cy = layer.x + size[0]/2, layer.y + size[1]/2
            sx, sy = image.width/size[0], image.height/size[1]
            image = image.transform(canvas.size, Image.Transform.AFFINE,
                (cos*sx,sin*sx,image.width/2-(cos*cx+sin*cy)*sx,-sin*sy,cos*sy,image.height/2+(sin*cx-cos*cy)*sy),
                resample=Image.Resampling.BICUBIC)
            if layer.filters:
                f = layer.filters
                alpha = image.getchannel('A')
                rgb = image.convert('RGB')
                rgb = rgb.point([round(min(255,max(0,i*f.brightness/100))) for i in range(256)]*3)
                rgb = rgb.point([round(min(255,max(0,(i-127.5)*f.contrast/100+127.5))) for i in range(256)]*3)
                rgb = ImageEnhance.Color(rgb).enhance(f.saturate/100)
                rgb = Image.blend(rgb, ImageOps.grayscale(rgb).convert('RGB'), f.grayscale/100)
                sepia = rgb.convert('RGB',(.393,.769,.189,0,.349,.686,.168,0,.272,.534,.131,0))
                rgb = Image.blend(rgb,sepia,f.sepia/100)
                rgb = Image.blend(rgb,ImageOps.invert(rgb),f.invert/100)
                image = rgb.convert('RGBA')
                image.putalpha(alpha)
                if f.blur:
                    image = image.filter(ImageFilter.GaussianBlur(f.blur))
            image.putalpha(image.getchannel('A').point(lambda value:round(value*layer.opacity)))
            canvas.alpha_composite(image)
            references.append(persist(canvas))
        mask_id = None
        if project.mode in ('brush','circle','mask') and project.mask:
            mask = decode(project.mask)
            if mask.size != (project.width,project.height):
                raise HTTPException(422,'Mask dimensions must match the canvas')
            black = Image.new('RGBA',mask.size,(0,0,0,255))
            black.alpha_composite(mask)
            mask_id = persist(black)
        try:
            ratio = min(1,2048/project.width,2048/project.height,(2097152/(project.width*project.height))**.5)
            width,height = [max(256,min(2048,round(n*ratio/32)*32)) for n in (project.width,project.height)]
            while width*height>2097152:
                if width>=height: width-=32
                else: height-=32
            req = Generate(**{key:getattr(project,key) for key in ('mode','prompt','negative','steps','cfg','seed','lora','lora_strength','loras')},width=width,height=height,references=references,mask=mask_id)
        except ValueError as e:
            raise HTTPException(422,str(e)) from e
        return generate(req)
    return app
