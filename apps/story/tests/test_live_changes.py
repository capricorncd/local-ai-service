import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'server'))
from agent_api import Mutation
from app import OpenProject, create_app
from reviews import Annotation, ImportReview
from storage import atomic_json
from test_reviews import make_page


def test_api_writes_invalidate_the_visible_data(tmp_path):
    app = create_app(tmp_path / 'service')
    routes = {route.name: route.endpoint for route in app.routes if hasattr(route, 'endpoint')}
    changes = routes['changes']
    before = changes()
    project = routes['open_project'](OpenProject(name='Live sync'))
    pid = project.id
    eid = project.chapters[0].episodes[0].id
    opened = changes(pid)
    assert opened['projects'] > before['projects']
    update = Mutation(revision=project.revision, data={'title': 'API 更新的话名'})
    routes['update'](pid, 'episodes', eid, update)
    edited = changes(pid)
    assert edited['projects'] > opened['projects']
    assert routes['get_project'](pid).chapters[0].episodes[0].title == 'API 更新的话名'
    with pytest.raises(HTTPException):
        routes['update'](pid, 'episodes', eid, update)
    assert changes(pid) == edited

    store = app.state.store
    page, _ = make_page(tmp_path)
    imported = routes['ingest'](pid, eid, ImportReview(path=str(page)))
    version = imported[0]['id']
    row = routes['report'](pid, eid, version)['shots'][0]
    after_import = changes(pid)
    assert after_import['reviews'] > edited['reviews']
    routes['annotate'](pid, eid, version, row['n'], Annotation(revision=0, annotation='新批注'))
    reviewed = changes(pid)
    assert reviewed['reviews'] > after_import['reviews']
    assert reviewed['projects'] == edited['projects']
    routes['put_settings'](routes['get_settings']())
    assert changes(pid)['settings'] != reviewed['settings']
    atomic_json(store.root(pid) / 'jobs' / 'example.json', {'status': 'queued'})
    assert changes(pid)['jobs'] != reviewed['jobs']
    assert changes()['jobs'] == ''
    assert create_app(store.home).state.store.change_counts() == store.change_counts()
