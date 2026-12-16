"""Local, optimistic audio edits. Render first, then atomically replace the source."""
import hashlib
import json
import math
import os
from pathlib import Path
from typing import Annotated
import subprocess
import shutil
import asyncio
import uuid
from contextlib import ExitStack
from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool
from pydantic import BaseModel, Field, ConfigDict
from .audio_edit_lyrics import sync_edit_lyrics
from .core import connect
from .music_playback_versions import file_key

GainDb = Annotated[float, Field(ge=-24, le=24)]

class Clip(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    start: float = Field(ge=0)
    end: float = Field(gt=0)
    gain_db: GainDb = 0
    muted: bool = False

class AudioEdit(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    revision: str
    clips: list[Clip] = Field(min_length=1, max_length=200)
    fade_in: float = Field(default=0, ge=0, le=60)
    fade_out: float = Field(default=0, ge=0, le=60)
    gain_db: GainDb = 0
    muted: bool = False
    overwrite: bool = False

def revision(path, *, stat=None):
    stat = stat or path.stat()
    return hashlib.sha256(f'{path}:{stat.st_size}:{stat.st_mtime_ns}'.encode()).hexdigest()

def probe(ffmpeg, path):
    sibling = Path(ffmpeg).with_name('ffprobe.exe' if os.name == 'nt' else 'ffprobe')
    tool = str(sibling) if sibling.is_file() else shutil.which('ffprobe')
    if not tool:raise OSError('需要 FFprobe（放在 FFmpeg 同目录或 PATH 中）')
    r = subprocess.run([tool, '-v', 'error', '-select_streams', 'a:0', '-show_entries', 'format=duration:stream=sample_rate,channels', '-of', 'json', str(path)], capture_output=True, timeout=30, check=True, creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0)
    data=json.loads(r.stdout);stream=data['streams'][0]
    return {'duration':float(data['format']['duration']), 'sample_rate':int(stream['sample_rate']), 'channels':stream['channels']}

def edit_filters(edit, duration):
    previous=0
    for clip in edit.clips:
        if clip.start < previous or clip.end <= clip.start or clip.end > duration + .02:
            raise HTTPException(422, '片段必须按时间顺序排列且不能重叠或超出音频')
        previous=clip.end
    total=sum(c.end-c.start for c in edit.clips)
    if total < .05 or edit.fade_in+edit.fade_out > total:
        raise HTTPException(422, '保留音频过短，或淡入淡出总时长超过音频时长')
    filters = []
    for i, clip in enumerate(edit.clips):
        chain = f'[0:a:0]atrim=start={clip.start}:end={clip.end},asetpts=PTS-STARTPTS'
        if clip.muted:
            chain += ',volume=0'
        elif clip.gain_db:
            chain += f',volume={clip.gain_db}dB'
        filters.append(f'{chain}[c{i}]')
    filters.append(''.join(f'[c{i}]' for i in range(len(edit.clips)))+f'concat=n={len(edit.clips)}:v=0:a=1[joined]')
    tail=['volume=0' if edit.muted else f'volume={edit.gain_db}dB']
    if edit.fade_in:tail.append(f'afade=t=in:st=0:d={edit.fade_in}')
    if edit.fade_out:tail.append(f'afade=t=out:st={total-edit.fade_out}:d={edit.fade_out}')
    filters.append('[joined]'+(','.join(tail) if tail else 'anull')+'[out]')
    return ';'.join(filters)

def measure_loudness(ffmpeg, path, graph):
    # loudnorm reports its input measurements separately from its output.
    result = subprocess.run(
        [ffmpeg, '-nostdin', '-hide_banner', '-nostats', '-i', str(path),
         '-filter_complex', graph + 'loudnorm=print_format=json[measured]',
         '-map', '[measured]', '-f', 'null', '-'],
        capture_output=True, check=True, timeout=600,
        creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
    )
    log = result.stderr.decode('utf-8', errors='replace')
    stats, _ = json.JSONDecoder().raw_decode(log[log.rfind('{'):])
    def reading(key):
        value = float(stats[key])
        return value if math.isfinite(value) else None
    return {'integrated_lufs': reading('input_i'), 'true_peak_dbtp': reading('input_tp')}

def render(ffmpeg, source, target, edit, duration):
    graph = edit_filters(edit, duration)
    codecs={'.wav':['-c:a','pcm_s24le'],'.mp3':['-c:a','libmp3lame','-q:a','2'],'.flac':['-c:a','flac'],'.m4a':['-c:a','aac','-b:a','256k'],'.ogg':['-c:a','libvorbis','-q:a','6']}
    if source.suffix.lower() not in codecs:raise HTTPException(422,'当前编辑支持 WAV、MP3、FLAC、M4A、OGG')
    subprocess.run([ffmpeg,'-nostdin','-v','error','-y','-i',str(source),'-filter_complex',graph,'-map','[out]','-map_metadata','0',*codecs[source.suffix.lower()],str(target)],check=True,capture_output=True,timeout=600,creationflags=subprocess.CREATE_NO_WINDOW if os.name=='nt' else 0)

def register_audio_editor(app, manager, secured, lyrics_lock):
    lock=asyncio.Lock()
    def source(job_id,index):
        job=manager.job(job_id);files=(job.get('result') or {}).get('files',[])
        if job['service']!='music' or job['status']!='succeeded' or index<0 or index>=len(files) or index in job.get('deleted_indices',[]):raise HTTPException(404,'歌曲不存在')
        path=Path(files[index]['path'])
        if not path.is_file():raise HTTPException(404,'音频文件不存在')
        if path.suffix.lower() not in {'.wav','.mp3','.flac','.m4a','.ogg'}:raise HTTPException(422,'当前编辑支持 WAV、MP3、FLAC、M4A、OGG')
        return job,path
    @app.get('/v1/music/jobs/{job_id}/songs/{index}/audio-edit',dependencies=secured)
    def info(job_id:str,index:int):
        _,path=source(job_id,index)
        try:return {**probe(manager.active.music.ffmpeg,path),'revision':revision(path)}
        except (OSError,subprocess.SubprocessError,ValueError,KeyError):raise HTTPException(422,'无法读取音频，请检查 FFmpeg 配置')
    @app.post('/v1/music/jobs/{job_id}/songs/{index}/audio-edit/loudness', dependencies=secured)
    def loudness(job_id: str, index: int, edit: AudioEdit):
        _, path = source(job_id, index)
        try:
            if revision(path) != edit.revision:
                raise HTTPException(409, '源音频已变化，请重新打开编辑器')
            ffmpeg = manager.active.music.ffmpeg
            duration = probe(ffmpeg, path)['duration']
            graph = edit_filters(edit, duration)
            original = measure_loudness(ffmpeg, path, '[0:a:0]')
            clip = edit.clips[0]
            unchanged = (len(edit.clips) == 1 and clip.start == 0 and abs(clip.end - duration) < 1e-6
                         and not (clip.muted or clip.gain_db or edit.fade_in or edit.fade_out or edit.gain_db or edit.muted))
            edited = original if unchanged else measure_loudness(ffmpeg, path, graph + ';[out]')
            if revision(path) != edit.revision:
                raise HTTPException(409, '源音频已变化，请重新打开编辑器')
            return {'original': original, 'edited': edited}
        except (OSError, subprocess.SubprocessError, ValueError, KeyError):
            raise HTTPException(422, '无法测量响度，请检查 FFmpeg 配置')
    @app.post('/v1/music/jobs/{job_id}/songs/{index}/audio-edit',dependencies=secured)
    async def save(job_id:str,index:int,edit:AudioEdit):
        if lock.locked():raise HTTPException(409,'其他音频正在保存，请稍后重试')
        async with lock, lyrics_lock:
            return await run_in_threadpool(save_audio, job_id, index, edit)

    def save_audio(job_id, index, edit):
        temp=None;backup=None;replaced=False
        exports_rollback = ExitStack()
        try:
            job,path=source(job_id,index)
            if revision(path)!=edit.revision:raise HTTPException(409,'源音频已变化，请重新打开编辑器')
            ffmpeg=manager.active.music.ffmpeg
            meta=probe(ffmpeg,path)
            temp=path.with_name('.'+path.stem+'.editing-'+uuid.uuid4().hex+path.suffix)
            render(ffmpeg,path,temp,edit,meta['duration'])
            output=probe(ffmpeg,temp)
            if revision(path)!=edit.revision:raise HTTPException(409,'保存期间源文件已变化，请重新打开编辑器')
            backup=path.with_name(path.stem+'_original_'+uuid.uuid4().hex[:10]+path.suffix)
            # Roll back the file if database persistence fails. With overwrite,
            # this temporary rollback copy is removed after successful commit.
            with connect(manager.db_path) as db:
                db.execute('BEGIN IMMEDIATE')
                row=db.execute('SELECT result FROM jobs WHERE id=?',(job_id,)).fetchone()
                result=json.loads(row['result']);file=result['files'][index]
                old_key=file_key(path)
                os.replace(path,backup)
                try:os.replace(temp,path)
                except BaseException:
                    os.replace(backup,path);backup=None;raise
                replaced=True
                file.update(duration=output['duration'],sample_rate=output['sample_rate'],audio_revision=revision(path))
                file.setdefault('audio_edits',[]).append({**edit.model_dump(), 'backup':None if edit.overwrite else str(backup)})
                db.execute('UPDATE jobs SET result=? WHERE id=?',(json.dumps(result,ensure_ascii=False),job_id))
                previous = sync_edit_lyrics(db, manager, job_id, index, path, old_key,
                                            [(clip.start, clip.end) for clip in edit.clips],
                                            meta['duration'], output['duration'], exports_rollback)
                db.execute("UPDATE jobs SET request=json_set(request,'$.source_audio_stale',1) WHERE service='music' AND json_extract(request,'$.operation')='analyze' AND json_extract(request,'$.source_job_id')=? AND json_extract(request,'$.source_audio_index')=?",(job_id,index))
            exports_rollback.pop_all()
            replaced=False
            if edit.overwrite:backup.unlink()
            from .lyrics_versions import sync_song_versions
            sync_song_versions(manager, job_id, index, previous=previous)
            return {'saved':True,'duration':output['duration'],'backup':None if edit.overwrite else str(backup),'job':manager.job(job_id)}
        except HTTPException:raise
        except (OSError,subprocess.SubprocessError,ValueError,KeyError) as e:raise HTTPException(409,'保存失败：'+str(e))
        finally:
            try:
                if replaced and backup and backup.exists():os.replace(backup,path)
                if temp and temp.exists():temp.unlink()
            finally:
                exports_rollback.close()
