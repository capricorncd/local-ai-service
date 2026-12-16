import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'server'))
from app import create_app


@pytest.fixture
def review(tmp_path):
    home = tmp_path/'service'
    with TestClient(create_app(home)) as client:
        client.headers['Authorization'] = 'Bearer '+(home/'api-token').read_text()
        project = client.post('/v1/projects/open',json={'name':'审片测试','directory':str(tmp_path/'project')}).json()
        eid = project['chapters'][0]['episodes'][0]['id']
        yield client, f"/v1/projects/{project['id']}/episodes/{eid}/reviews"


def make_page(tmp):
    media = tmp/'renders'
    media.mkdir()
    movie = media/'film.mp4'
    movie.write_bytes(b'\x00\x00\x00\x18ftypisom'+bytes(range(80)))
    (tmp/'completion.json').write_text(json.dumps({'hd_path':str(movie)}))
    timeline = tmp/'timeline'
    timeline.mkdir()
    (timeline/'storyboard.json').write_text(json.dumps({'shots':[
        dict(id='sid',title='048 · 重逢',start_ms=0,duration=2,clip_ids=['clip-v-048'])]}),'utf8')
    data = dict(video='renders/film.mp4',shots=[dict(n=48,t=0,e=2,title='048 · 重逢',note='原审片说明')])
    page = tmp/'逐镜审片.html'
    page.write_text('<script type="application/json" id="data">'+json.dumps({'3d':data,'v':data})+'</script>','utf8')
    return page,movie


def test_versions_export_concurrency_and_media(review,tmp_path):
    client,base = review
    page,movie = make_page(tmp_path)
    def ingest():
        result=client.post(base+'/import',json={'path':str(page)})
        assert result.status_code==200,result.text
        return result.json()
    versions=ingest()
    assert len(versions)==2 and ingest()==versions
    assert [v['id'] for v in client.get(base).json()]==[v['id'] for v in versions]
    first,second = [base+'/'+v['id'] for v in versions]
    route = first+'/shots/48/annotation'
    def put(rev,text):
        return client.put(route,json={'revision':rev,'annotation':text})
    result=put(0,'核对右手').json()
    assert result['revision']==1 and put(0,'核对右手').json()==result
    assert put(0,'旧窗口').status_code==409
    shot=client.get(first).json()['shots'][0]
    assert (shot['n'],shot['note'],shot['annotation'],shot['clip_ids'])==(48,'原审片说明','核对右手',['clip-v-048'])
    assert client.get(second).json()['shots'][0]['annotation']==''
    assert client.get(first.replace('/episodes/','/episodes/unknown') ).status_code==404
    assert client.put(first+'/shots/999/annotation',json={'revision':0,'annotation':'无'}).status_code==404
    assert put(1,'').json()['revision']==2
    query=client.post(first+'/playback').json()['query']
    payload=movie.read_bytes()
    movie.unlink()
    client.headers.pop('Authorization')
    assert client.get(first).status_code==401
    assert client.get(second+'/video?'+query).status_code==403
    res=client.get(first+'/video?'+query,headers={'Range':'bytes=4-11'})
    assert res.status_code==206 and res.content==payload[4:12]


def test_legacy_and_atomic_import(review,tmp_path):
    client,base=review
    page,movie=make_page(tmp_path)
    directory=tmp_path/'previews'
    directory.mkdir()
    single=directory/'人物一致性逐镜审片.html'
    single.write_text('<video src="../renders/film.mp4"></video><script type="application/json" id="report">'+
        json.dumps([dict(t=0,e=2,title='048 · 重逢',issue=True,status='疑点',note='查姿态',redo=True,ref='Mio')])+'</script>','utf8')
    response=client.post(base+'/import',json={'path':str(single),'name':'第2版'})
    assert response.status_code==200,response.text
    url=base+'/'+response.json()[0]['id']
    s=client.get(url).json()['shots'][0]
    assert s['roles']=='Mio' and s['flags']==['疑点'] and s['note']=='查姿态' and s['redo']
    assert client.get(base+'/'+client.post(base+'/import',json={'path':str(movie)}).json()[0]['id']).json()['shots'][0]['n']==48
    before=client.get(base).json()
    page.write_text(page.read_text().replace('"v": {"video": "renders/film.mp4"', '"v": {"video": "../absent.mp4"'))
    assert client.post(base+'/import',json={'path':str(page)}).status_code==422
    assert client.get(base).json()==before


def test_complete_round_keeps_whole_episode_and_ignores_intermediate_saves(review):
    client, base = review
    project_url = base.split('/episodes/')[0]
    board = base.removesuffix('/reviews')+'/storyboard-review'
    project = client.get(project_url).json()
    project['prompt_prefix'] = '暖光'
    project['prompt_suffix'] = '浅景深'
    project['chapters'][0]['episodes'][0]['shots'] = [{'prompt':'推近'}, {'prompt':'转身'}]
    project = client.put(project_url,json=project).json()
    def publish():
        return client.post(board+'/rounds',params={'revision':project['revision']})
    assert client.get(board+'/rounds').json()==[]
    first = publish().json()
    assert first['number']==1 and len(first['stamp'])==14
    assert publish().json()==first
    for i in range(2):
        project['chapters'][0]['episodes'][0]['shots'][i].update(prompt='跟拍',review_annotation='调整焦点')
        project = client.put(project_url,json=project).json()
    assert client.get(board+'/rounds').json()==[first]
    assert publish().json()['number']==2
    assert client.post(board+'/rounds?revision=0').status_code==409
    old = client.get(board+'?round_number=1&preview=true').json()['preview']
    assert [s['prompt'] for s in old['shots']]==['推近','转身']
    assert old['prompt_prefix']=='暖光' and old['prompt_suffix']=='浅景深'
    assert client.get(board+'?round_number=2').json()['shots'][1]['annotation']=='调整焦点'
