import asyncio
import threading

from fastapi.testclient import TestClient
from server.app import create_app
from server.core import Manager


def test_library_available_during_service_checks(tmp_path, monkeypatch):
    checking = threading.Event()
    cancelled = threading.Event()

    async def slow_restart(self, name):
        checking.set()
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()

    monkeypatch.setattr(Manager, 'restart', slow_restart)
    app = create_app(tmp_path / 'app', token='test')
    with TestClient(app) as client:
        client.headers['Authorization'] = 'Bearer test'
        assert checking.wait(2)
        states = client.get('/v1/status').json()['services']
        assert len(states) == 10
        assert all(state['status'] == 'checking' for state in states.values())
        for endpoint in ['/v1/jobs', '/v1/music/workspaces', '/v1/music/imports']:
            response = client.get(endpoint)
            assert response.status_code == 200
            assert response.json() == []
        assert client.post('/v1/music/generate', json={'lyrics':'test','style':'pop'}).status_code == 503
    assert cancelled.is_set()
    assert app.state.manager.worker_task.done()
    assert app.state.manager.startup_task.done()


def test_service_check_failure_does_not_stop_other_checks(tmp_path, monkeypatch):
    async def run():
        manager = Manager(tmp_path)
        async def restart(name):
            if name == 'music':
                raise RuntimeError('test configuration failure')
            manager.states[name] = {'status':'ready', 'message':'ready'}
        monkeypatch.setattr(manager, 'restart', restart)
        await manager.start(background=True)
        await manager.startup_task
        assert manager.states['music']['status'] == 'needs_config'
        assert manager.states['library']['status'] == 'ready'
        await manager.close()
    asyncio.run(run())
