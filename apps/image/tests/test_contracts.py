import base64
import io
import json
import sys
from pathlib import Path
import pytest
from fastapi.testclient import TestClient
from PIL import Image
from pydantic import ValidationError

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from app import create_app
from domain import Generate, Config, inspect_models, inspect_lora, build_prompt

@pytest.fixture
def client(tmp_path):
    app = create_app(tmp_path)
    with TestClient(app) as c:
        c.headers['Authorization'] = 'Bearer ' + (tmp_path / 'api-token').read_text()
        yield c

def png():
    b = io.BytesIO()
    Image.new('RGBA',(32,32),(1,2,3,128)).save(b,format='PNG')
    return b.getvalue()

def test_mode_contracts():
    for mode in ('continue','extract','fidelity','brush','circle','mask','alpha','multi'):
        with pytest.raises(ValidationError):
            Generate(mode=mode,prompt='edit')
    with pytest.raises(ValidationError):
        Generate(prompt='   ')
    with pytest.raises(ValidationError):
        Generate(prompt='test',width=2048,height=2048)
    with pytest.raises(ValidationError):
        Generate(prompt='test',references=['a']*11)
    with pytest.raises(ValidationError):
        Generate(prompt='test',lora='relative.safetensors')
    with pytest.raises(ValidationError):
        Generate(prompt='test',lora_strength=2.1)
    req=Generate(mode='mask',prompt='make it blue',references=['a'],mask='b')
    assert 'white' in build_prompt(req) and build_prompt(req).endswith('make it blue')

def test_auth_and_upload(client):
    assert client.get('/v1/jobs',headers={'Authorization':'wrong'}).status_code==401
    bad=client.post('/v1/images',files={'file':('x.png',b'not an image')})
    assert bad.status_code==400
    r=client.post('/v1/images',files={'file':('x.png',png())})
    assert r.status_code==200
    image=client.get('/v1/images/'+r.json()['id'])
    assert image.status_code==200
    with Image.open(io.BytesIO(image.content)) as im:
        assert im.getpixel((0,0))==(1,2,3,128)
    assert client.get('/v1/images/not-a-valid-id').status_code==404

def test_project_roundtrip(client):
    data='data:image/png;base64,'+base64.b64encode(png()).decode()
    project={'format':'local-ai-image','version':1,'name':'日本語 中文','width':1024,'height':1024,
             'layers':[{'id':'a','name':'layer','source':data,'width':32,'height':32,'x':5,'y':-4,'scale':2,'opacity':.5,'visible':True,'locked':True,'reference':False}],
             'active':'a','mask':data,'prompt':'hello','negative':'','mode':'brush','steps':30,'cfg':4,'seed':-1,'lora':'','lora_strength':0.8}
    r=client.post('/v1/projects',json=project)
    assert r.status_code==201,r.text
    id=r.json()['id']
    assert client.get('/v1/projects/'+id).json()==project
    project['name']='changed'
    assert client.put('/v1/projects/'+id,json=project).status_code==200
    assert client.get('/v1/projects').json()[0]['name']=='changed'
    assert client.get('/v1/projects/'+id).json()['layers'][0]['source']==data
    project['version']=100
    assert client.post('/v1/projects',json=project).status_code==422

def test_missing_models_and_cancel_unknown(client,tmp_path):
    cfg=Config(model_dir=str(tmp_path/'missing')).model_dump()
    assert client.put('/v1/config',json=cfg).status_code==200
    assert client.post('/v1/jobs',json={'prompt':'a flower'}).status_code==409
    assert client.post('/v1/jobs/unknown/cancel').status_code==404

def test_restart_marks_interrupted_jobs(tmp_path):
    import sqlite3
    app=create_app(tmp_path)
    with sqlite3.connect(tmp_path/'images.sqlite3') as db:
        db.execute('INSERT INTO jobs(id,created,status,request) VALUES(?,?,?,?)',('job',1,'running','{}'))
    create_app(tmp_path)
    with sqlite3.connect(tmp_path/'images.sqlite3') as db:
        assert db.execute('SELECT status FROM jobs').fetchone()[0]=='failed'

def test_generate_project_uses_only_enabled_visible_layers(client,tmp_path,monkeypatch):
    import app as module
    import time
    import subprocess
    captured=[]
    core=tmp_path/'core/comfy/text_encoders'
    core.mkdir(parents=True)
    (core/'qwen_image21.py').write_text('')
    cfg=Config(python=sys.executable,core=str(tmp_path/'core')).model_dump()
    client.put('/v1/config',json=cfg)
    monkeypatch.setattr(module,'inspect_models',lambda _:[])
    lora=tmp_path/'portrait.safetensors'
    header=json.dumps({'transformer.block.attn.to_q.lora_A.weight': {'dtype':'F32','shape':[1],'data_offsets':[0,4]},'transformer.block.attn.to_q.lora_B.weight': {'dtype':'F32','shape':[1],'data_offsets':[4,8]}}).encode()
    lora.write_bytes(__import__('struct').pack('<Q',len(header))+header+bytes(8))
    class FakeWorker:
        returncode=0
        def __init__(self,args,**kwargs):
            payload=json.loads(Path(args[-1]).read_text('utf-8'))
            captured.append(payload)
            Path(payload['output']).write_bytes(png())
        def poll(self): return 0
    monkeypatch.setattr(subprocess,'Popen',FakeWorker)
    data='data:image/png;base64,'+base64.b64encode(png()).decode()
    layer={'id':'a','name':'a','source':data,'width':32,'height':32,'x':16,'y':16,'scale':1,'opacity':.5,'visible':True,'locked':False,'reference':True}
    project={'format':'local-ai-image','version':1,'name':'test','width':256,'height':256,
        'layers':[layer,{**layer,'id':'hidden','visible':False},{**layer,'id':'excluded','reference':False}],
        'active':'a','mask':None,'prompt':'edit','negative':'','mode':'continue','steps':1,'cfg':1,'seed':-1,'lora':str(lora),'lora_strength':0.7}
    id=client.post('/v1/projects',json=project).json()['id']
    response=client.post('/v1/projects/'+id+'/generate')
    assert response.status_code==202,response.text
    job=response.json()['id']
    for _ in range(30):
        state=client.get('/v1/jobs/'+job).json()
        if state['status'] in ('failed','completed'):break
        time.sleep(.01)
    assert state['status']=='completed',state
    assert 0<=state['request']['seed']<2**32
    assert len(captured[0]['references'])==1
    assert captured[0]['request']['lora']==str(lora)
    assert captured[0]['request']['lora_strength']==0.7
    with Image.open(captured[0]['references'][0]) as im:
        assert im.size==(256,256)
        assert im.getpixel((0,0))[3]==0
        assert im.getpixel((20,20))[3]==64
    assert client.get('/v1/jobs/'+job+'/image').status_code==200
    assert client.post('/v1/jobs/'+job+'/reference').status_code==200


def test_model_paths_require_explicit_selection(tmp_path, monkeypatch):
    import struct
    header=json.dumps({'weight': {'dtype': 'F32', 'shape': [1], 'data_offsets': [0, 4]}}).encode()
    for name in ('qwen_image_2.1_bf16.safetensors', 'qwen_image_2.1_vae_bf16.safetensors', 'qwen3vl_8b_bf16.safetensors'):
        (tmp_path/name).write_bytes(struct.pack('<Q', len(header))+header+bytes(4))
    monkeypatch.chdir(tmp_path)
    assert all(not row['ready'] for row in inspect_models(Config()))
    assert all(row['ready'] for row in inspect_models(Config(model_dir=str(tmp_path))))
    selected=Config(**{key: str(tmp_path/name) for key,name in {
        'model': 'qwen_image_2.1_bf16.safetensors', 'vae': 'qwen_image_2.1_vae_bf16.safetensors', 'encoder': 'qwen3vl_8b_bf16.safetensors'
    }.items()})
    assert all(row['ready'] for row in inspect_models(selected))

def test_lora_file_validation(tmp_path):
    import struct
    lora=tmp_path/'portrait.safetensors'
    header=json.dumps({'transformer.block.attn.to_q.lora_A.weight': {'dtype':'F32','shape':[1],'data_offsets':[0,4]},'transformer.block.attn.to_q.lora_B.weight': {'dtype':'F32','shape':[1],'data_offsets':[4,8]}}).encode()
    lora.write_bytes(struct.pack('<Q',len(header))+header+bytes(8))
    assert inspect_lora(str(lora))['ready']
    assert not inspect_lora('relative.safetensors')['ready']
    lora.write_bytes(b'broken')
    assert not inspect_lora(str(lora))['ready']


def test_krea_catalog_job_selection_and_config_snapshot(client,tmp_path,monkeypatch):
    import time
    import app as module
    from model_catalog import discover
    root=tmp_path/'models'
    def weight(path):
        path.parent.mkdir(parents=True,exist_ok=True)
        header=json.dumps({'weight':{'dtype':'F32','shape':[1],'data_offsets':[0,4]}}).encode()
        path.write_bytes(__import__('struct').pack('<Q',len(header))+header+bytes(4))
        return str(path)
    qwen=weight(root/'diffusion_models/qwen_image_2.1_bf16.safetensors')
    default=weight(root/'diffusion_models/Krea2/krea2_turbo_bf16.safetensors')
    selected=weight(root/'diffusion_models/Krea2/muse.safetensors')
    encoder=weight(root/'text_encoders/qwen3vl_4b_bf16.safetensors')
    vae=weight(root/'vae/qwen_image_vae.safetensors')
    lora=root/'loras/Krea2/style.safetensors';lora.parent.mkdir(parents=True)
    header=json.dumps({'transformer.img_in.lora_A.weight':{'dtype':'F32','shape':[1],'data_offsets':[0,4]},'transformer.img_in.lora_B.weight':{'dtype':'F32','shape':[1],'data_offsets':[4,8]}}).encode()
    lora.write_bytes(__import__('struct').pack('<Q',len(header))+header+bytes(8))
    core=tmp_path/'core/comfy/text_encoders';core.mkdir(parents=True);(core/'krea2.py').write_text('')
    cfg=Config(model=qwen,python=sys.executable,core=str(tmp_path/'core'))
    response=client.put('/v1/config',json=cfg.model_dump())
    assert response.status_code==200
    assert response.json()['config']['model']==qwen
    assert response.json()['config']['krea2_model']==default
    assert len(response.json()['catalog']['krea2'])==2
    captured=[]
    class FakeWorker:
        returncode=0
        def __init__(self,args,**kwargs):
            payload=json.loads(Path(args[-1]).read_text('utf-8'));captured.append(payload)
            Path(payload['output']).write_bytes(png())
        def poll(self):return 0
    monkeypatch.setattr(module.subprocess,'Popen',FakeWorker)
    # A Qwen file cannot accidentally be submitted as Krea2.
    assert client.post('/v1/jobs',json={'prompt':'hello','engine':'krea2','model_file':qwen}).status_code==409
    response=client.post('/v1/jobs',json={'prompt':'hello','engine':'krea2','model_file':selected,'steps':8,'cfg':1,'lora':str(lora),'lora_strength':0.75})
    assert response.status_code==202,response.text
    job=response.json()['id']
    for _ in range(50):
        state=client.get('/v1/jobs/'+job).json()
        if state['status'] in ('completed','failed'):break
        time.sleep(.01)
    assert state['status']=='completed',state
    assert state['created'] <= state['started_at'] <= state['finished_at']
    snapshot=captured[0]
    assert snapshot['request']['engine']=='krea2'
    assert snapshot['request']['lora']==str(lora)
    assert snapshot['request']['lora_strength']==0.75
    assert snapshot['config']['krea2_model']==selected
    assert snapshot['config']['krea2_encoder']==encoder
    assert snapshot['config']['krea2_vae']==vae
    # Selecting a model for a task does not overwrite saved defaults.
    assert client.get('/v1/config').json()['config']['krea2_model']==default


def test_saved_metadata_is_lossless_and_timeline_compatible(client,tmp_path):
    import sqlite3
    import png_metadata
    from PIL.PngImagePlugin import PngInfo
    job='metadata-test'
    directory=tmp_path/'outputs'/job;directory.mkdir(parents=True)
    path=directory/'image.png'
    record={'schema_version':1,'asset_name':job,'asset_type':'image','generation_prompt':'实际提交的完整提示词\nexact original prompt',
            'generation_prompt_status':'exact','generation_prompt_source':'Test job input','generation_mode':'external','reference_images':[],
            'parameters':{'seed':42,'steps':8,'cfg':1,'width':32,'height':32,'lora':'style.safetensors','lora_strength':0.8},
            'model_engine':'krea2','model_files':{'model':'krea2_turbo_bf16.safetensors'}}
    info=PngInfo();info.add_itxt('ImageAssetMetadata',json.dumps(record,ensure_ascii=False))
    info.add_itxt('GenerationPrompt',record['generation_prompt']);info.add_itxt('prompt','{"native":1}');info.add_itxt('workflow','{"nodes":[]}')
    with Image.open(io.BytesIO(png())) as image:image.save(path,pnginfo=info,icc_profile=b'test color profile')
    before=path.read_bytes();pixel_digest=png_metadata.image_digest(before)
    with sqlite3.connect(tmp_path/'images.sqlite3') as db:
        db.execute('INSERT INTO jobs(id,created,status,request) VALUES(?,?,?,?)',(job,1,'completed','{}'))
    body={'asset_name':'人物素材','asset_type':'character','setting_description':'年轻人物，红色短发，穿白色外套，站在浅灰背景前。','consistency_constraints':['保持红色短发和白色外套']}
    assert client.put(f'/v1/jobs/{job}/metadata',json={**body,'setting_description':'   '}).status_code==422
    response=client.put(f'/v1/jobs/{job}/metadata',json=body)
    assert response.status_code==200,response.text
    assert response.json()['pixel_data_sha256']==pixel_digest
    updated=png_metadata.read(path)
    assert updated['generation_prompt']==record['generation_prompt']
    assert updated['parameters']==record['parameters']
    assert updated['setting_description']==body['setting_description']
    with Image.open(path) as saved:
        saved.load()
        assert saved.info['Description']==updated['setting_description']
        assert saved.info['GenerationPrompt']==record['generation_prompt']
        assert saved.info['prompt']=='{"native":1}' and saved.info['workflow']=='{"nodes":[]}'
        assert saved.info['icc_profile']==b'test color profile'
        assert saved.mode=='RGBA' and saved.getpixel((0,0))==(1,2,3,128)
    assert png_metadata.image_digest(path.read_bytes())==pixel_digest
    assert any(backup.read_bytes()==before for backup in (directory/'metadata-backups').glob('*.png'))
    downloaded=client.get(f'/v1/jobs/{job}/image').content
    assert downloaded==path.read_bytes()
    # Exercise the actual installed Timeline reader when supplied by the integration run.
    import os,ast
    reader=os.environ.get('IMAGE_TEST_TIMELINE_READER')
    if reader:
        tree=ast.parse(Path(reader).read_text(encoding='utf-8'))
        functions=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name in ('_json_value','_text','read_image_metadata')]
        namespace={'Image':Image,'ExifTags':__import__('PIL.ExifTags',fromlist=['ExifTags']),'json':json,'base64':base64}
        exec(compile(ast.Module(body=functions,type_ignores=[]),reader,'exec'),namespace)
        timeline=namespace['read_image_metadata'](path)
        assert timeline['prompt']==record['generation_prompt']
        assert timeline['description']==body['setting_description']
        raw_record=json.loads(timeline['raw'])['info']['ImageAssetMetadata']
        if isinstance(raw_record,str):raw_record=json.loads(raw_record)
        assert raw_record['parameters']['seed']==42


def test_model_directories_and_catalog_survive_service_restart(client,tmp_path):
    root=tmp_path/'library'
    def weight(path):
        path.parent.mkdir(parents=True,exist_ok=True)
        header=json.dumps({'weight':{'dtype':'F32','shape':[1],'data_offsets':[0,4]}}).encode()
        path.write_bytes(__import__('struct').pack('<Q',len(header))+header+bytes(4))
        return str(path)
    selected=weight(root/'diffusion_models/Krea2/selected.safetensors')
    weight(root/'loras/Krea2/selected-lora.safetensors')
    cfg=Config(krea2_model_dir=str(root/'diffusion_models/Krea2'),krea2_model=selected,
               krea2_vae=weight(root/'vae/qwen_image_vae.safetensors'),
               krea2_encoder=weight(root/'text_encoders/qwen3vl_4b_bf16.safetensors'),
               krea2_lora_dir=str(root/'loras/Krea2'))
    first=client.put('/v1/config',json=cfg.model_dump()).json()
    app=create_app(tmp_path)
    with TestClient(app) as restarted:
        restarted.headers['Authorization']=client.headers['Authorization']
        restored=restarted.get('/v1/config').json()
    assert restored['config']==first['config']
    assert restored['catalog']==first['catalog']
    assert restored['catalog']['krea2'][0]['path']==selected
    assert len(restored['catalog']['loras']['krea2'])==1

def test_adapter_stack_and_triggers(tmp_path):
    from domain import read_triggers
    first = tmp_path / 'one.safetensors'
    second = tmp_path / 'two.safetensors'
    first.with_suffix('.civitai.info').write_text(json.dumps({'trainedWords':['ocean','Blue']}))
    assert read_triggers(first,{}) == 'ocean, Blue'
    assert read_triggers(second,{'__metadata__':{'trigger_words':'light'}}) == 'light'
    assert read_triggers(second,{'__metadata__':{'ss_tag_frequency':'{"1_mio":{"mio":1}}'}}) == 'mio'
    assert read_triggers(second,{'__metadata__':{'ss_tag_frequency':'{"img":{"tree":2}}'}}) == ''
    stack = [{'path':str(first),'trigger':'ocean, Blue'}, {'path':str(second),'trigger':'blue, light'}]
    req = Generate(prompt='ocean portrait',loras=stack)
    assert build_prompt(req) == 'Blue, light, ocean portrait'
    req.loras[1].strength=0
    assert build_prompt(req) == 'Blue, ocean portrait'
    with pytest.raises(ValidationError):
        Generate(prompt='portrait',loras=stack*2)
    assert '<image1>' in build_prompt(Generate(mode='multi',references=['x','y'],prompt='edit'))


def test_job_timing_upgrade_and_cancel(tmp_path):
    import sqlite3
    with sqlite3.connect(tmp_path/'images.sqlite3') as db:
        db.execute('CREATE TABLE jobs (id TEXT PRIMARY KEY, created REAL, status TEXT, request TEXT, error TEXT, progress INTEGER DEFAULT 0)')
    app=create_app(tmp_path)
    with sqlite3.connect(tmp_path/'images.sqlite3') as db:
        db.execute('INSERT INTO jobs(id,created,status,request) VALUES(?,?,?,?)',('waiting',10,'queued','{}'))
    with TestClient(app) as c:
        c.headers['Authorization']='Bearer '+(tmp_path/'api-token').read_text()
        result=c.post('/v1/jobs/waiting/cancel').json()
        assert result['started_at'] is None and result['finished_at']>10
        assert c.get('/v1/jobs/waiting').json()['finished_at']==result['finished_at']

@pytest.mark.parametrize('text,roles',[
    ('替换人物Picture 1 的脸为 Picture 2', (0,1)),
    ('替换人物<image2> 的脸为 <image1>', (1,0)),
    ('用 Picture 2 的脸替换 Picture 1 的脸', (0,1)),
    ('把图1的脸换成图2的脸', (0,1)),
    ('不要换脸，把图1的脸换成图2的脸', None),
    ('把图1和图2拼接成一张对比图', None),
    ('图1的人物穿上图2的裙子', None),
])
def test_face_roles(text,roles):
    from domain import face_roles
    req=Generate(engine='krea2',mode='multi',references=['a','b'],prompt=text)
    assert face_roles(req)==roles
    assert ('solely for facial identity' in build_prompt(req)) == bool(roles)
    assert face_roles(req.model_copy(update={'mask':'mask'})) is None

def test_recycle_only_selected_result(client,tmp_path,monkeypatch):
    import app,sqlite3
    job='b'*32
    folder=tmp_path/'outputs'/job
    folder.mkdir()
    (folder/'image.png').write_bytes(png())
    upload=tmp_path/'uploads'/'keep.png'
    upload.write_bytes(png())
    with sqlite3.connect(tmp_path/'images.sqlite3') as db:
        db.execute("INSERT INTO jobs(id,created,status,request) VALUES(?,?,?,?)",(job,1,'running','{}'))
    path='/v1/jobs/'+job
    assert client.delete(path).status_code==409
    with sqlite3.connect(tmp_path/'images.sqlite3') as db:
        db.execute("UPDATE jobs SET status='completed' WHERE id=?",(job,))
    def blocked(directory):
        raise OSError('busy')
    monkeypatch.setattr(app,'recycle_directory',blocked)
    assert client.delete(path).status_code==409
    assert client.get(path+'/image').status_code==200
    dest=tmp_path/'simulated-trash'
    monkeypatch.setattr(app,'recycle_directory',lambda directory: directory.rename(dest))
    assert client.delete(path).status_code==200
    assert (dest/'image.png').read_bytes()==upload.read_bytes()
    assert client.get(path).status_code==404
    assert client.delete(path).status_code==200
    assert client.delete('/v1/jobs/invalid').status_code==400
