"""Versioned, episode-scoped review of finished films."""
import hashlib
import hmac
import json
import os
import secrets
import tempfile
import time
from contextlib import closing
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

from fastapi import HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from domain import Project, uid
from storage import atomic_json


class ImportReview(BaseModel):
    path: str = Field(min_length=1, max_length=4096)
    name: str = Field(default='', max_length=200)


class Annotation(BaseModel):
    revision: int = Field(ge=0)
    annotation: str = Field(max_length=20000)


class ShotRow(BaseModel):
    n: int = Field(gt=0)
    t: float = Field(ge=0, allow_inf_nan=False)
    e: float = Field(gt=0, allow_inf_nan=False)
    title: str = Field(min_length=1)
    action: str = ''
    roles: str = ''
    flags: list[str] = Field(default_factory=list)
    count: list[int] = Field(default_factory=list)
    note: str = ''
    source_shot_id: str = ''
    clip_ids: list[str] = Field(default_factory=list)
    redo: bool = False


class ReviewPage(HTMLParser):
    """Only consume declarative JSON and a relative media URL; never execute HTML."""
    def __init__(self):
        super().__init__()
        self.blocks = {}
        self.active = ''
        self.video = ''

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'script':
            key = attrs.get('id')
            if attrs.get('type') == 'application/json' and key in ('data', 'report'):
                self.active = key
                self.blocks[key] = ''
        elif tag == 'video' and attrs.get('src'):
            self.video = attrs['src']

    def handle_data(self, data):
        if self.active:
            self.blocks[self.active] += data

    def handle_endtag(self, tag):
        if tag == 'script':
            self.active = ''


def normalized(rows):
    if not isinstance(rows, list) or not 0 < len(rows) <= 10000:
        raise ValueError('审片版本需要 1 至 10000 个镜头')
    end = 0
    seen = set()
    result = []
    for item in rows:
        shot = ShotRow.model_validate(item)
        if shot.n in seen or shot.t < end - 0.001 or shot.e <= shot.t:
            raise ValueError('镜号重复或镜头起止时间无效')
        seen.add(shot.n)
        end = shot.e
        result.append(shot.model_dump())
    return result


def page_movie(page, raw):
    url = urlsplit(raw)
    rel = Path(unquote(url.path))
    if url.scheme or url.netloc or url.query or url.fragment or rel.anchor or ':' in str(rel):
        raise ValueError('审片页需要关联相对路径的本地 MP4')
    # The single-version exporter stores its page in previews/ next to renders/.
    base = page.parent.parent if page.parent.name.lower() == 'previews' else page.parent
    path = (page.parent / rel).resolve()
    if not path.is_relative_to(base) or path.suffix.lower() != '.mp4' or not path.is_file():
        raise ValueError('找不到审片页关联的本地 MP4')
    return path



def timeline_rows(movie):
    """Read cut IDs only from a local timeline whose completed output is this movie."""
    root = movie.parent.parent
    completion, board = root/'completion.json', root/'timeline'/'storyboard.json'
    if movie.parent.name.lower() != 'renders' or not completion.is_file() or not board.is_file():
        return []
    try:
        if max(completion.stat().st_size, board.stat().st_size) > 16*1024*1024:
            return []
        published = Path(json.loads(completion.read_text('utf-8-sig'))['hd_path'])
        if not published.is_absolute() or published.resolve() != movie:
            return []
        rows = []
        for i, s in enumerate(json.loads(board.read_text('utf-8-sig'))['shots'], 1):
            title = s['title']
            number = title.partition('·')[0].strip()
            start = s['start_ms']/1000
            rows.append(dict(n=int(number) if number.isdecimal() else i, t=start, e=start+s['duration'],
                             title=title, action=s.get('description',''), roles=s.get('speaker',''),
                             source_shot_id=s['id'], clip_ids=s.get('clip_ids',[])))
        return normalized(rows)
    except (ValueError, TypeError, AttributeError, KeyError, OSError):
        return []


def page_source(name, movie, rows):
    shots = normalized(rows)
    native = timeline_rows(movie)
    if len(shots)==len(native):
        for s, original in zip(shots,native):
            if (s['title']==original['title'] and abs(s['t']-original['t'])<.002
                    and abs(s['e']-original['e'])<.002):
                s.update(source_shot_id=original['source_shot_id'], clip_ids=original['clip_ids'])
    return name, movie, shots


def import_sources(req, ep):
    path = Path(req.path.strip().strip('"'))
    if not path.is_absolute() or str(path).startswith(('\\\\', '//')):
        raise ValueError('请选择本机文件的绝对路径')
    path = path.resolve(strict=True)
    label = req.name.strip()
    if path.suffix.lower() == '.mp4':
        native = timeline_rows(path)
        if native:
            return [(label or path.stem, path, native)]
        rows, end = [], 0
        for n, s in enumerate(ep.shots, 1):
            if s.disabled:
                continue
            rows.append(dict(n=n, t=end, e=end+s.duration, title=s.title or f'第 {n} 镜',
                             source_shot_id=s.id, action=s.description, roles=s.speaker))
            end += s.duration
        return [(label or path.stem, path, normalized(rows))]
    if path.suffix.lower() not in ('.html', '.htm') or path.stat().st_size > 16*1024*1024:
        raise ValueError('请选择逐镜审片 HTML 或成片 MP4')
    page = ReviewPage()
    page.feed(path.read_text('utf-8-sig'))
    if 'data' in page.blocks:
        versions = json.loads(page.blocks['data'])
        if not isinstance(versions, dict) or not 0 < len(versions) <= 50:
            raise ValueError('审片页没有有效的版本列表')
        labels = {'3d': '横屏 3D', '2d': '横屏 2D', 'v': '3D 竖屏副歌'}
        sources = []
        for key, v in versions.items():
            name = labels.get(key, key)
            name = f'{label} · {name}' if label and len(versions)>1 else label or name
            sources.append(page_source(name, page_movie(path, v['video']), v['shots']))
        return sources
    if 'report' in page.blocks and page.video:
        raw = json.loads(page.blocks['report'])
        if not isinstance(raw, list):
            raise ValueError('镜头列表格式无效')
        rows = [dict(r, n=i, roles=r.get('ref',''), flags=[r.get('status') or '待复核'] if r.get('issue') else [])
                for i, r in enumerate(raw, 1)]
        movie = page_movie(path, page.video)
        return [page_source(label or movie.stem, movie, rows)]
    raise ValueError('没有找到可导入的逐镜审片数据')


def snapshot(movie, folder):
    # Stream once into a temporary file next to the immutable content-addressed copy.
    sha = hashlib.sha256()
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as out:
        tmp = Path(out.name)
        try:
            with movie.open('rb') as source:
                if source.read(8)[4:] != b'ftyp':
                    raise ValueError('文件不是可识别的 MP4 容器')
                source.seek(0)
                while chunk := source.read(1024*1024):
                    sha.update(chunk)
                    out.write(chunk)
            if not out.tell():
                raise ValueError('成片文件为空')
        except BaseException:
            out.close()
            tmp.unlink(missing_ok=True)
            raise
    digest = sha.hexdigest()
    target = folder / (digest+'.mp4')
    try:
        if not target.is_file():
            os.replace(tmp, target)
    finally:
        tmp.unlink(missing_ok=True)
    return digest


def register_reviews(app, store, secured, episode):
    with closing(store.connect()) as db, db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS film_reviews (
          id TEXT PRIMARY KEY, project TEXT NOT NULL, episode TEXT NOT NULL,
          name TEXT NOT NULL, movie TEXT NOT NULL, shots TEXT NOT NULL,
          fingerprint TEXT NOT NULL, created TEXT NOT NULL,
          UNIQUE(project, episode, fingerprint));
        CREATE TABLE IF NOT EXISTS film_annotations (
          version TEXT NOT NULL, shot INTEGER NOT NULL, annotation TEXT NOT NULL,
          revision INTEGER NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(version, shot));
        """)
        store.track_changes(db, 'film_reviews', 'reviews')
        store.track_changes(db, 'film_annotations', 'reviews')
    route = '/v1/projects/{pid}/episodes/{eid}/reviews'
    ticket_key = secrets.token_bytes(32)

    def lookup(db, pid, eid, vid):
        row = db.execute('SELECT name,movie,shots,created FROM film_reviews WHERE project=? AND episode=? AND id=?',
                         (pid,eid,vid)).fetchone()
        if not row:
            raise HTTPException(404, '找不到这个审片版本')
        return row

    board_route = '/v1/projects/{pid}/episodes/{eid}/storyboard-review'

    def rounds_folder(pid, eid):
        # Imported episode IDs may contain characters unsuitable for file names.
        return store.root(pid)/'storyboard-versions'/hashlib.sha256(eid.encode()).hexdigest()

    def round_files(pid, eid):
        return sorted(rounds_folder(pid,eid).glob('[0-9]*-*.json'), reverse=True)

    def round_info(path):
        number, stamp = path.stem.split('-')
        return dict(number=int(number), stamp=stamp)

    @app.get(board_route+'/rounds', dependencies=secured, tags=['Review','Agent'])
    def list_rounds(pid: str, eid: str):
        episode(store.load(pid), eid)
        return [round_info(path) for path in round_files(pid,eid)]

    @app.post(board_route+'/rounds', dependencies=secured, tags=['Review','Agent'])
    def finish_round(pid: str, eid: str, revision: int):
        with store.lock, closing(store.connect()) as db:
            db.execute('BEGIN IMMEDIATE')
            project = store.load(pid)
            if project.revision != revision:
                raise HTTPException(409, '分镜已更新，请刷新后再完成本轮')
            ep = episode(project,eid)
            if not ep.shots:
                raise HTTPException(422, '请先添加分镜')
            report = storyboard_report(pid,eid,preview=True)
            previous = round_files(pid,eid)
            if previous:
                last = json.loads(previous[0].read_text('utf8'))
                if last['preview'] == report['preview'] and last['episode_title'] == ep.title:
                    return round_info(previous[0])
            number = round_info(previous[0])['number']+1 if previous else 1
            stamp = datetime.now().strftime('%Y%m%d%H%M%S')
            report.update(version_id=str(number),version_name=f'版本 {number}（{stamp}）')
            path = rounds_folder(pid,eid)/f'{number:08d}-{stamp}.json'
            atomic_json(path,report)
            db.execute('UPDATE story_changes SET reviews=reviews+1 WHERE id=1')
            db.commit()
            return round_info(path)

    @app.get('/v1/projects/{pid}/episodes/{eid}/storyboard-review/versions', dependencies=secured, tags=['Review','Agent'])
    def storyboard_versions(pid: str, eid: str):
        episode(store.load(pid), eid)
        with closing(store.connect()) as db:
            rows = db.execute("""
                SELECT h.revision FROM history h
                WHERE h.project_id=? AND EXISTS (
                    SELECT 1 FROM json_each(h.document,'$.chapters') c, json_each(c.value,'$.episodes') ep
                    WHERE json_extract(ep.value,'$.id')=? AND json_array_length(ep.value,'$.shots')>0)
                ORDER BY h.revision DESC
            """, (pid,eid))
            return [row[0] for row in rows]

    @app.get('/v1/projects/{pid}/episodes/{eid}/storyboard-review', dependencies=secured, tags=['Review','Agent'])
    def storyboard_report(pid: str, eid: str, revision: int | None = None, preview: bool = False, round_number: int | None = None):
        if round_number is not None:
            path = next((p for p in round_files(pid,eid) if round_info(p)['number']==round_number), None)
            if path is None:
                raise HTTPException(404, '分镜版本不存在')
            report = json.loads(path.read_text('utf8'))
            if not preview:
                report.pop('preview')
            return report
        project = store.load(pid)
        if revision is not None and revision != project.revision:
            project = Project.model_validate(store.history(pid, f'{revision:08d}')['project'])
        ep = episode(project, eid)
        shots = []
        end = 0.0
        for index, shot in enumerate(ep.shots, 1):
            start = end
            end += shot.duration
            shots.append(dict(n=index, source_shot_id=shot.id, title=shot.title, t=start, e=end,
                              disabled=shot.disabled, annotation=shot.review_annotation))
        report = dict(schema_version=1, kind='storyboard', project_id=pid, project_name=project.name,
                      project_revision=project.revision, episode_id=eid, episode_title=ep.title, shots=shots)
        if preview:
            report['preview'] = dict(shots=[s.model_dump() for s in ep.shots],
                                     plan=ep.mv.model_dump() if ep.mv else None,
                                     width=project.width, height=project.height, fps=project.fps,
                                     prompt_prefix=project.prompt_prefix,prompt_suffix=project.prompt_suffix,
                                     style=project.style,assets=[a.model_dump() for a in project.assets])
        return report

    @app.get(route, dependencies=secured, tags=['Review'])
    def versions(pid: str, eid: str):
        episode(store.load(pid),eid)
        with closing(store.connect()) as db:
            rows = db.execute('SELECT id,name,created FROM film_reviews WHERE project=? AND episode=? ORDER BY created,rowid',
                              (pid,eid))
            return [dict(id=i,name=n,created=c) for i,n,c in rows]

    @app.post(route+'/import', dependencies=secured, tags=['Review'])
    def ingest(pid: str, eid: str, req: ImportReview):
        ep = episode(store.load(pid),eid)
        try:
            sources = import_sources(req,ep)
            # Serialize with project renaming and imports. All versions appear together.
            with store.lock, closing(store.connect()) as db, db:
                episode(store.load(pid),eid)
                folder = store.root(pid)/'review-media'
                folder.mkdir(exist_ok=True)
                result = []
                for name, path, shots in sources:
                    digest = snapshot(path,folder)
                    data = json.dumps(shots,ensure_ascii=False,sort_keys=True)
                    signature = hashlib.sha256(json.dumps([name,digest,data],ensure_ascii=False).encode()).hexdigest()
                    now = datetime.now(timezone.utc).isoformat()
                    db.execute('INSERT OR IGNORE INTO film_reviews VALUES (?,?,?,?,?,?,?,?)',
                               (uid(),pid,eid,name,digest,data,signature,now))
                    vid = db.execute('SELECT id FROM film_reviews WHERE project=? AND episode=? AND fingerprint=?',
                                     (pid,eid,signature)).fetchone()[0]
                    result.append(dict(id=vid,name=name))
                return result
        except (ValueError, KeyError, TypeError, AttributeError, OSError) as exc:
            raise HTTPException(422, f'审片导入失败：{exc}') from exc

    @app.get(route+'/{vid}', dependencies=secured, tags=['Review','Agent'])
    def report(pid: str, eid: str, vid: str):
        project = store.load(pid)
        ep = episode(project,eid)
        with closing(store.connect()) as db:
            db.execute('BEGIN')
            name,digest,data,created = lookup(db,pid,eid,vid)
            annotations = {n:(a,r,u) for n,a,r,u in db.execute(
                'SELECT shot,annotation,revision,updated FROM film_annotations WHERE version=?',(vid,))}
        shots = json.loads(data)
        for s in shots:
            s['annotation'],s['revision'],s['updated'] = annotations.get(s['n'],('',0,''))
        return dict(schema_version=1,project_id=pid,project_name=project.name,episode_id=eid,episode_title=ep.title,
                    version_id=vid,version_name=name,created=created,video_sha256=digest,shots=shots)

    @app.put(route+'/{vid}/shots/{number}/annotation', dependencies=secured, tags=['Review'])
    def annotate(pid: str,eid: str,vid: str,number: int,req: Annotation):
        episode(store.load(pid),eid)
        with closing(store.connect()) as db, db:
            db.execute('BEGIN IMMEDIATE')
            _,_,data,_ = lookup(db,pid,eid,vid)
            if not any(s['n']==number for s in json.loads(data)):
                raise HTTPException(404,'找不到这个镜头')
            old,rev,updated = db.execute('SELECT annotation,revision,updated FROM film_annotations WHERE version=? AND shot=?',
                                         (vid,number)).fetchone() or ('',0,'')
            if old==req.annotation:
                return dict(annotation=old,revision=rev,updated=updated)
            if rev!=req.revision:
                raise HTTPException(409, '此镜批注已被其他窗口修改，请核对后再保存')
            updated = datetime.now(timezone.utc).isoformat()
            db.execute('INSERT OR REPLACE INTO film_annotations VALUES (?,?,?,?,?)',(vid,number,req.annotation,rev+1,updated))
            return dict(annotation=req.annotation,revision=rev+1,updated=updated)

    def signature(pid,eid,vid,expiry):
        return hmac.digest(ticket_key,f'{pid}/{eid}/{vid}/{expiry}'.encode(),'sha256').hex()

    @app.post(route+'/{vid}/playback', dependencies=secured, tags=['Review'])
    def playback(pid: str,eid: str,vid: str):
        episode(store.load(pid),eid)
        with closing(store.connect()) as db:
            lookup(db,pid,eid,vid)
        expiry = int(time.time())+12*3600
        return {'query':f'expires={expiry}&ticket={signature(pid,eid,vid,expiry)}'}

    @app.get(route+'/{vid}/video', tags=['Review'])
    def video(pid: str,eid: str,vid: str,expires: int,ticket: str):
        if expires < time.time() or not ticket.isascii() or not hmac.compare_digest(signature(pid,eid,vid,expires),ticket):
            raise HTTPException(403,'播放凭证已失效，请重新打开版本')
        with closing(store.connect()) as db:
            digest = lookup(db,pid,eid,vid)[1]
        path = store.root(pid)/'review-media'/(digest+'.mp4')
        if not path.is_file():
            raise HTTPException(404,'这个版本的成片文件不存在')
        return FileResponse(path,media_type='video/mp4',headers={'Cache-Control':'private, no-store'})
