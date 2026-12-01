"""Independent workspace/album annotations; song annotations are untouched."""
import time
from typing import Literal

from fastapi import HTTPException
from pydantic import Field, StrictBool

from .core import connect
from .models import StrictModel


class CollectionAnnotation(StrictModel):
    name: str = Field(max_length=60)
    rating: int | None = Field(default=None,strict=True,ge=0,le=5)
    favorite: StrictBool | None = None


def register_collection_annotations(app,manager,secured):
    @app.get('/v1/music/collections/annotations',dependencies=secured)
    def collection_annotations():
        with connect(manager.db_path) as db:
            return {'annotations':[{'kind':r['kind'],'name':r['workspace_name'],'rating':r['rating'],'favorite':bool(r['favorite'])}
                    for r in db.execute('SELECT * FROM music_collection_annotations ORDER BY kind,workspace_name')]}

    @app.patch('/v1/music/collections/{kind}/annotation',dependencies=secured)
    def annotate_collection(kind:Literal['workspace','album'],value:CollectionAnnotation):
        if kind not in ('workspace','album'):
            raise HTTPException(422,'无效的集合类型')
        if value.rating is None and value.favorite is None:
            raise HTTPException(422,'请提供评分或收藏状态')
        with connect(manager.db_path) as db:
            db.execute('BEGIN IMMEDIATE')
            if not (kind=='workspace' and value.name=='') and not db.execute('SELECT 1 FROM music_workspaces WHERE name=?',(value.name,)).fetchone():
                raise HTTPException(404,'工作区或专辑不存在')
            db.execute('INSERT OR IGNORE INTO music_collection_annotations VALUES (?,?,0,0,?)',(kind,value.name,time.time()))
            if value.rating is not None:
                db.execute('UPDATE music_collection_annotations SET rating=?,updated=? WHERE kind=? AND workspace_name=?',(value.rating,time.time(),kind,value.name))
            if value.favorite is not None:
                db.execute('UPDATE music_collection_annotations SET favorite=?,updated=? WHERE kind=? AND workspace_name=?',(int(value.favorite),time.time(),kind,value.name))
            row=db.execute('SELECT rating,favorite FROM music_collection_annotations WHERE kind=? AND workspace_name=?',(kind,value.name)).fetchone()
        return {'rating':row['rating'],'favorite':bool(row['favorite'])}
