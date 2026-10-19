import sys
from pathlib import Path
import pytest
from pydantic import ValidationError
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'server'))
from domain import Project
from recents import RecentStore

def test_extended_document_roundtrip(tmp_path):
    image='data:image/png;base64,aGVsbG8='
    text=dict(content='中文\nLogo',fontFamily='Arial',fontSize=48,color='#123456',bold=True,italic=False,underline=True,align='center',lineHeight=1.4)
    layer=dict(id='a',name='文字',source=image,width=200,height=100,x=-5,y=12,scale=1.5,opacity=.5,visible=True,locked=False,reference=True,rotation=35,scaleY=2,blend='multiply',text=text,filters=dict(brightness=120,contrast=80,saturate=50,blur=4,grayscale=20,sepia=0,invert=0),originalSource=image,maskSource=image)
    p=Project(format='local-ai-image',version=1,name='文档',width=3840,height=2160,layers=[layer],active='a',mask=image,prompt='',negative='',mode='mask',steps=30,cfg=4,seed=-1)
    store=RecentStore(tmp_path/'editor.sqlite3')
    saved=store.save(p)['id']
    assert store.get(saved)==p.model_dump()
    assert store.get(saved)['layers'][0]['text']['content']=='中文\nLogo'
    assert Project.model_validate(store.get(saved)).width==3840
    for bad in (dict(width=5000,height=5000),dict(width=0),dict(width=20001)):
        with pytest.raises(ValidationError):Project.model_validate({**p.model_dump(),**bad})
    for bad in (dict(rotation=361),dict(scaleY=0),dict(blend='invalid'),dict(filters={**layer['filters'],'blur':51})):
        with pytest.raises(ValidationError):Project.model_validate({**p.model_dump(),'layers':[{**layer,**bad}]})

@pytest.mark.parametrize('origin,allowed', [('http://127.0.0.1:1421', True), ('http://localhost:1421', True), ('http://127.0.0.1:1423', False), ('http://localhost:1423', False)])
def test_image_cors(tmp_path, origin, allowed):
    from app import create_app
    from fastapi.testclient import TestClient
    with TestClient(create_app(tmp_path)) as client:
        r=client.options('/v1/jobs',headers={'Origin':origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'})
        assert r.status_code==(200 if allowed else 400)
        assert r.headers.get('access-control-allow-origin')==(origin if allowed else None)
