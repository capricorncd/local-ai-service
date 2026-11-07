"""Exercise the three real API entrypoints without opening sockets or workers."""
import os
from pathlib import Path
import subprocess
import sys

import pytest


ROOT = Path(__file__).resolve().parents[2]

CHECK_ENTRYPOINT = r'''
import os
from pathlib import Path
import runpy
import sys

import uvicorn
from starlette.middleware.cors import CORSMiddleware

root, name, scratch, port = sys.argv[1:]
server = Path(root) / 'apps' / name / 'server'
sys.path.insert(0, str(server.parent if name == 'audio' else server))
os.environ['LOCAL_AI_ROOT'] = str(server.parent)
os.environ.pop('LOCAL_AI_DESKTOP', None)
calls = []
uvicorn.run = lambda app, **options: calls.append((app, options))

def preflight(options, origin):
    messages = []
    async def send(message):
        messages.append(message)
    async def receive():
        raise AssertionError('Preflight must not read a body')
    async def downstream(*args):
        raise AssertionError('Preflight must not reach business endpoints')
    middleware = CORSMiddleware(downstream, **options)
    request = middleware(
        {'type': 'http', 'method': 'OPTIONS', 'path': '/v1/jobs',
         'headers': [(b'origin', origin.encode()),
                     (b'access-control-request-method', b'GET'),
                     (b'access-control-request-headers', b'authorization')]},
        receive, send)
    # CORS preflight responds synchronously through the ASGI send callback.
    # This avoids creating an event loop/socketpair on restricted Windows hosts.
    try:
        request.send(None)
    except StopIteration:
        pass
    else:
        request.close()
        raise AssertionError('Preflight unexpectedly required an event loop')
    return messages[0]

for index, (environment, arguments, host, origins) in enumerate([
    ({}, [], '127.0.0.1', []),
    ({'LOCAL_AI_HOST': '0.0.0.0',
      'LOCAL_AI_CORS_ORIGINS': ' http://client.test:3000, ,http://client.test:5173 '},
     [], '0.0.0.0', ['http://client.test:3000', 'http://client.test:5173']),
    ({'LOCAL_AI_HOST': '127.0.0.1', 'LOCAL_AI_CORS_ORIGINS': 'http://client.test:3000'},
     ['--host', '0.0.0.0', '--port', '21000',
      '--cors-origin', 'http://other.test:3000', '--cors-origin', 'http://other.test:5173'],
     '0.0.0.0', ['http://client.test:3000', 'http://other.test:3000', 'http://other.test:5173']),
]):
    for key in ('LOCAL_AI_HOST', 'LOCAL_AI_CORS_ORIGINS'):
        os.environ.pop(key, None)
    os.environ.update(environment)
    sys.argv = [str(server / 'run.py'), '--data-dir', str(Path(scratch) / str(index)), *arguments]
    runpy.run_path(str(server / 'run.py'), run_name='__main__')
    app, options = calls[-1]
    assert options['host'] == host, options
    assert options['port'] == (21000 if index == 2 else int(port)), options
    cors = next(m for m in app.user_middleware if m.cls is CORSMiddleware)
    allowed = cors.kwargs['allow_origins']
    assert all(origin in allowed for origin in origins), allowed
    assert len(allowed) == (5 if name == 'audio' else 4) + len(origins), allowed
    origin = origins[-1] if origins else allowed[0]
    response = preflight(cors.kwargs, origin)
    assert response['status'] == 200, response
    assert dict(response['headers'])[b'access-control-allow-origin'] == origin.encode()
    response = preflight(cors.kwargs, 'http://unlisted.test:3000')
    assert response['status'] == 400, response
    assert b'access-control-allow-origin' not in dict(response['headers'])
'''


@pytest.mark.parametrize(('name', 'port'), [('audio', 19876), ('image', 19877), ('story', 19878)])
def test_bind_options_and_cors_preflight(name, port, tmp_path):
    result = subprocess.run(
        [sys.executable, '-c', CHECK_ENTRYPOINT, str(ROOT), name, str(tmp_path), str(port)],
        capture_output=True, text=True, encoding='utf-8', timeout=60,
        env={**os.environ, 'PYTHONIOENCODING': 'utf-8'},
    )
    assert result.returncode == 0, result.stdout + result.stderr
