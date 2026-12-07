"""POST /api/video/generate against a metadata-only repository snapshot.

Tree-only imports (the current online importer) store no file text. The
endpoint used to read selected['text'] directly, so every repository
workspace returned HTTP 500 with "Internal Server Error". This test keeps
the endpoint honest: it must ground the clip through the online fetch path
and return a job id, or fail with a real status — never an unhandled 500.

The render/TTS/script modules exist only in the full hosted Space source,
so lightweight stubs stand in for them here.
"""
import asyncio
import os
import sys
import types
import uuid

os.environ.setdefault('DB_PATH', '/tmp/mf-unit-tests.db')


def _stub_module(name, **attrs):
    module = types.ModuleType(name)
    for key, value in attrs.items():
        setattr(module, key, value)
    sys.modules[name] = module


class VideoRenderError(Exception):
    pass


async def _fake_generate_script(**kwargs):
    return [{'title': 'intro', 'script': 'A calm blue circle', 'visual': 'A calm blue circle'}]


async def _fake_render(**kwargs):
    return '/tmp/mindflow-fake-render.mp4'


class _ProviderError(Exception):
    pass


_stub_module('app.services.script_generator', generate_script=_fake_generate_script)
_stub_module('app.services.video.renderer', render_explainer_video=_fake_render, VideoRenderError=VideoRenderError)
_stub_module('app.services.tts', VOICE_OPTIONS=['narrator', 'friendly', 'calm'])
_stub_module('app.services.ai_router', ProviderError=_ProviderError)

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import repository as r
from app.routers import video as V


FILES = {
    'src/chat.py': 'import app.store\n\ndef send_chat(message):\n    app.store.save_message(message)\n    return message\n',
    'app/store.py': 'def save_message(message):\n    return message\n',
}


class RawResponse:
    def __init__(self, status_code, text=''):
        self.status_code = status_code
        self.content = text.encode('utf-8')
    def json(self):
        return {'items': []}


class JsonResponse:
    def __init__(self, status_code, body):
        self.status_code = status_code
        self._body = body
    def json(self):
        return self._body


class FakeClient:
    """Serves code search and raw file text from FILES, no network."""

    def __init__(self, **kwargs):
        self.fetched = []
    async def __aenter__(self):
        return self
    async def __aexit__(self, *args):
        return False
    async def get(self, url, params=None, headers=None):
        if 'search/code' in url:
            return JsonResponse(200, {'items': [{'path': p} for p in FILES]})
        for path, text in FILES.items():
            if url.endswith('/' + 'a' * 40 + '/' + path):
                self.fetched.append(path)
                return RawResponse(200, text)
        return RawResponse(404, '')


def _metadata_only_snapshot():
    """Paths and sizes only, exactly what the online tree importer stores."""
    files = [{'path': p, 'lines': 0, 'bytes': len(t.encode()), 'language': 'py'} for p, t in FILES.items()]
    return {
        'id': str(uuid.uuid4()), 'repository': 'owner/repo', 'sha': 'a' * 40,
        'url': 'https://github.com/owner/repo', 'files': files, 'omitted': [], 'edges': [],
        'coverage': {'indexed_files': len(files), 'indexed_bytes': sum(f['bytes'] for f in files)},
    }


def _client():
    app = FastAPI()
    app.include_router(V.router)
    return TestClient(app)


def test_generate_video_on_a_metadata_only_snapshot_returns_a_job(monkeypatch):
    data = _metadata_only_snapshot()
    r.save(data)
    fake = FakeClient()
    monkeypatch.setattr(r.httpx, 'AsyncClient', lambda **kw: fake)
    with _client() as http:
        response = http.post('/api/video/generate', json={
            'project_id': data['id'], 'section_id': 'src/chat.py', 'voice': 'narrator',
        })
    # Before the fix this was a 500: selected['text'] does not exist on a
    # tree-only snapshot. The clip must now ground online and enqueue a job.
    assert response.status_code == 200, response.text
    assert response.json().get('job_id')
    assert 'src/chat.py' in fake.fetched
    r.clear_file_cache(data['id'])


def test_generate_video_reports_a_fetch_failure_instead_of_a_500(monkeypatch):
    data = _metadata_only_snapshot()
    data['files'].append({'path': 'app/missing.py', 'lines': 0, 'bytes': 10, 'language': 'py'})
    r.save(data)
    monkeypatch.setattr(r.httpx, 'AsyncClient', lambda **kw: FakeClient())  # serves 404 for unknown paths
    with _client() as http:
        response = http.post('/api/video/generate', json={
            'project_id': data['id'], 'section_id': 'app/missing.py', 'voice': 'narrator',
        })
    assert response.status_code == 502
    assert 'could not be fetched' in response.json()['detail']
    r.clear_file_cache(data['id'])