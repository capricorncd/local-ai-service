"""Transactional local-library relocation with authenticated route in app.py."""
import json
import os
from pathlib import Path
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from fastapi import HTTPException


def relocate_music_files(manager, payload):
    root_value = payload.get('downloads')
    entries = payload.get('moves')
    if not isinstance(root_value, str) or not Path(root_value).is_absolute():
        raise HTTPException(422, 'downloads must be absolute')
    if not isinstance(entries, list) or not 1 <= len(entries) <= 20000:
        raise HTTPException(422, 'Provide 1 to 20000 file moves')
    root = Path(root_value).resolve(strict=True)
    dry_run = payload.get('dry_run', True)
    if not isinstance(dry_run, bool):
        raise HTTPException(422, 'dry_run must be boolean')
    def key(p):
        return os.path.normcase(str(p)).replace('\\', '/')
    def safe(value):
        if not isinstance(value, str) or not value or Path(value).is_absolute() or '..' in Path(value).parts:
            raise HTTPException(422, 'Paths must be relative within downloads')
        lexical = root / value
        p = lexical.resolve()
        if not p.is_relative_to(root) or p == root:
            raise HTTPException(422, 'Path escapes downloads')
        for ancestor in [lexical, *lexical.parents]:
            if ancestor == root:
                break
            if ancestor.is_symlink() or (hasattr(ancestor, 'is_junction') and ancestor.is_junction()):
                raise HTTPException(422, 'Links are not relocation targets')
        return p
    moves = []
    absolute, relative = {}, {}
    sources, targets = set(), set()
    for item in entries:
        if not isinstance(item, dict):
            raise HTTPException(422, 'Invalid move')
        src, dst = safe(item.get('from')), safe(item.get('to'))
        a, b = key(src), key(dst)
        if a == b or a in sources or b in targets or src.suffix.lower() != dst.suffix.lower():
            raise HTTPException(422, 'Duplicate, unchanged or incompatible paths')
        sources.add(a); targets.add(b)
        if not src.is_file() or dst.exists():
            raise HTTPException(409, 'Source missing or destination already exists: ' + item['from'])
        if src.stat().st_size != item.get('size'):
            raise HTTPException(409, 'Source changed: ' + item['from'])
        moves.append((src, dst))
        absolute[a] = str(dst)
        relative[key(Path(item['from']))] = dst.relative_to(root).as_posix()
    if sources & targets:
        raise HTTPException(422, 'Move chains are not supported')
    def rewrite(value, rel=False):
        if isinstance(value, dict):
            return {k: rewrite(v, rel) for k, v in value.items()}
        if isinstance(value, list):
            return [rewrite(v, rel) for v in value]
        if isinstance(value, str):
            normalized = key(Path(value)) if len(value) < 32000 and '\n' not in value else ''
            return absolute.get(normalized, relative.get(normalized, value) if rel else value)
        return value
    stamp = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup_dir = manager.home / 'import-backups'
    with closing(sqlite3.connect(str(manager.db_path), timeout=30)) as db:
        rows = db.execute('SELECT id, status, request, result FROM jobs').fetchall()
        registered = any(key(Path(json.loads(r[2]).get('source_root', ''))) == key(root) for r in rows)
        if not registered:
            raise HTTPException(422, 'downloads must be an existing imported library root')
        changes = []
        for jid, status, request, result in rows:
            req = json.loads(request)
            res = json.loads(result) if result else None
            same_root = key(Path(req.get('source_root', ''))) == key(root)
            nr, ns = rewrite(req, same_root), rewrite(res)
            if nr != req or ns != res:
                if status in ('queued', 'running'):
                    raise HTTPException(409, 'An active job uses these files')
                changes.append((json.dumps(nr, ensure_ascii=False), json.dumps(ns, ensure_ascii=False) if ns is not None else None, jid, request, result))
        report = {'files': len(moves), 'changed_jobs': len(changes), 'dry_run': dry_run}
        if dry_run:
            return report
        backup_dir.mkdir(parents=True, exist_ok=True)
        backup = backup_dir / ('jobs-before-relocation-' + stamp + '.sqlite3')
        journal = backup_dir / ('relocation-' + stamp + '.json')
        with closing(sqlite3.connect(backup)) as dest:
            db.backup(dest)
        journal.write_text(json.dumps({'downloads': str(root), 'moves': entries, 'status': 'prepared'}, ensure_ascii=False), 'utf-8')
        moved = []
        try:
            db.execute('BEGIN IMMEDIATE')
            # Reject concurrent changes to any affected row rather than overwrite them.
            for _, _, jid, old_req, old_res in changes:
                if db.execute('SELECT request,result FROM jobs WHERE id=?', (jid,)).fetchone() != (old_req, old_res):
                    raise RuntimeError('A job changed during relocation')
            for src, dst in moves:
                dst.parent.mkdir(parents=True, exist_ok=True)
                if dst.exists():
                    raise FileExistsError(str(dst))
                src.rename(dst)
                moved.append((src, dst))
            for req, res, jid, _, _ in changes:
                db.execute('UPDATE jobs SET request=?, result=? WHERE id=?', (req, res, jid))
            db.commit()
        except Exception:
            db.rollback()
            for src, dst in reversed(moved):
                if dst.exists() and not src.exists():
                    src.parent.mkdir(parents=True, exist_ok=True)
                    dst.rename(src)
            raise
        journal.write_text(json.dumps({'downloads': str(root), 'moves': entries, 'status': 'committed'}, ensure_ascii=False), 'utf-8')
        return {**report, 'backup': str(backup), 'journal': str(journal), 'applied': True}


def restore_imported_music(manager, payload):
    keys = payload.get('source_keys')
    if not isinstance(keys, list) or not 1 <= len(keys) <= 1000 or any(not isinstance(k,str) for k in keys) or len(set(keys)) != len(keys):
        raise HTTPException(422, 'Provide unique imported source keys')
    dry_run=payload.get('dry_run',True)
    if not isinstance(dry_run,bool):raise HTTPException(422,'dry_run must be boolean')
    allow_metadata_only=payload.get('allow_metadata_only',False)
    if not isinstance(allow_metadata_only,bool):raise HTTPException(422,'allow_metadata_only must be boolean')
    replacements=payload.get('audio_songs',[])
    if not isinstance(replacements,list) or any(not isinstance(s,dict) or s.get('key') not in keys for s in replacements):raise HTTPException(422,'Invalid audio replacements')
    replacement_map={s['key']:s for s in replacements}
    with closing(sqlite3.connect(str(manager.db_path),timeout=30)) as db:
        selected=[];found=set();missing=[];patches=[]
        for jid,request,result in db.execute('SELECT id,request,result FROM jobs'):
            req=json.loads(request)
            if req.get('source_key') not in keys or req.get('import_source')!='suno-library':continue
            found.add(req['source_key'])
            if not db.execute('SELECT 1 FROM music_song_trash WHERE job_id=? AND song_index=0',(jid,)).fetchone():continue
            res=json.loads(result) if result else {}
            replacement=replacement_map.get(req['source_key'])
            if replacement:
                root=Path(req['source_root']).resolve(strict=True)
                entries=replacement.get('files',[]);audio=[]
                for entry in entries:
                    rel=entry.get('path','');path=(root/rel).resolve()
                    if Path(rel).is_absolute() or not path.is_relative_to(root) or not path.is_file():raise HTTPException(422,'Invalid audio replacement path')
                    if entry.get('format') in ('wav','mp3') and path.suffix.lower()=='.'+entry['format']:audio.append(path)
                if not audio:raise HTTPException(422,'Replacement must contain audio')
                audio.sort(key=lambda p:(p.suffix.lower()!='.wav',str(p)))
                req['source_files']=entries;req['source_duration']=replacement.get('duration',0)
                for field,source in (('style','prompt'),('lyrics','lyrics'),('description_prompt','descriptionPrompt')):
                    if not req.get(field):req[field]=replacement.get(source,'')
                res['files']=[{'path':str(audio[0]),'url':f'/v1/jobs/{jid}/files/0','title':req['title'],'duration':req['source_duration'],'external':True}]
                patches.append((json.dumps(req,ensure_ascii=False),json.dumps(res,ensure_ascii=False),jid))
            files=res.get('files',[])
            if not files or any(not Path(f['path']).is_file() for f in files):
                missing.append(req['source_key'])
                if not allow_metadata_only:continue
            selected.append(jid)
        if found!=set(keys):raise HTTPException(404,'Some imported songs were not found')
        report={'songs_to_restore':len(selected),'missing_audio':missing,'audio_repaired':len(patches),'dry_run':dry_run}
        if missing and not dry_run and not allow_metadata_only:raise HTTPException(409,report)
        if dry_run or not selected:return report
        backup_dir=manager.home/'import-backups';backup_dir.mkdir(parents=True,exist_ok=True)
        backup=backup_dir/('jobs-before-restore-'+datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')+'.sqlite3')
        with closing(sqlite3.connect(backup)) as dest:db.backup(dest)
        with db:
            db.executemany('UPDATE jobs SET request=?,result=? WHERE id=?',patches)
            db.executemany('DELETE FROM music_song_trash WHERE job_id=? AND song_index=0',[(jid,) for jid in selected])
        return {**report,'restored':len(selected),'backup':str(backup),'applied':True}
