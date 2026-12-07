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

import pytest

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


async def _no_free_route(prompt, system=''):
    """Default model stub: the free route is down, so deterministic paths run."""
    raise _ProviderError('No OpenRouter key configured. No paid fallback was used.')


_stub_module('app.services.script_generator', generate_script=_fake_generate_script)
_stub_module('app.services.video.renderer', render_explainer_video=_fake_render, VideoRenderError=VideoRenderError)
_stub_module('app.services.tts', VOICE_OPTIONS=['narrator', 'friendly', 'calm'])
_stub_module('app.services.ai_router', ProviderError=_ProviderError, generate=_no_free_route)

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.routers import repository as r
from app.routers import video as V


FILES = {
    'src/chat.py': 'import app.store\n\ndef send_chat(message):\n    app.store.save_message(message)\n    return message\n',
    'app/store.py': 'def save_message(message):\n    return message\n',
    'README.md': '# Chat demo\n\nA tiny chat service that saves and returns messages across a shared store.\n\n## Install\n',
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
    files = [
        {'path': p, 'lines': 0, 'bytes': len(t.encode()), 'language': 'md' if p.endswith(('.md', '.mdx')) else 'py'}
        for p, t in FILES.items()
    ]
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


# ── narration harness: one bounded retry for transient free-route failures ──
def _section():
    from app.services.store import Section
    return Section(id='src/chat.py', title='src/chat.py', level=1, content='x' * 10000,
                   code_blocks=['def send_chat(): pass'], concepts={'app/store.py'})


def test_write_beats_retries_a_transient_empty_script(monkeypatch):
    calls = {'n': 0}

    async def flaky_script(**kwargs):
        calls['n'] += 1
        if calls['n'] == 1:
            raise _ProviderError('The free model returned no answer, possibly after using its reasoning budget. Please try again. No paid fallback was used.')
        return [{'narration': 'It saves the message.', 'visual': 'title', 'emphasis': 'chat'}]

    monkeypatch.setattr(V, 'generate_script', flaky_script)
    beats = asyncio.run(V.write_beats(_section()))
    assert calls['n'] == 2
    assert beats[0]['narration'] == 'It saves the message.'


def test_write_beats_fails_fast_on_configuration_errors(monkeypatch):
    calls = {'n': 0}

    async def no_key(**kwargs):
        calls['n'] += 1
        raise _ProviderError('No OpenRouter key configured. No paid fallback was used.')

    monkeypatch.setattr(V, 'generate_script', no_key)
    with pytest.raises(_ProviderError):
        asyncio.run(V.write_beats(_section()))
    assert calls['n'] == 1


def test_write_beats_trims_the_evidence_sent_to_the_model(monkeypatch):
    seen = {}

    async def script(**kwargs):
        seen.update(kwargs)
        return [{'narration': 'ok', 'visual': 'summary', 'emphasis': ''}]

    monkeypatch.setattr(V, 'generate_script', script)
    asyncio.run(V.write_beats(_section()))
    assert len(seen['content']) <= 6000
    assert seen['code_excerpt'] == 'def send_chat(): pass'


# ── the clip scene: the question first, the repository when nothing was asked ─
def test_scene_prompt_prefers_the_users_own_scene():
    req = V.ClipRequest(prompt='A slow orbit around a glowing data sphere.',
                        question='How does caching work?')
    assert asyncio.run(V.scene_prompt(req)) == 'A slow orbit around a glowing data sphere.'


def test_scene_prompt_visualizes_the_question_with_the_model_rewrite(monkeypatch):
    async def nice_scene(prompt, system=''):
        assert 'How does send_chat save a message?' in prompt
        return {'text': 'A glowing envelope folding itself into a labeled wooden index drawer, dust motes in warm light.'}

    monkeypatch.setattr(V, 'generate', nice_scene)
    req = V.ClipRequest(question='How does send_chat save a message?',
                        answer='send_chat calls app.store.save_message.', file='src/chat.py', repo='owner/repo')
    scene = asyncio.run(V.scene_prompt(req))
    assert scene.startswith('A glowing envelope')
    assert 'no on-screen text' in scene


def test_scene_prompt_keeps_the_deterministic_scene_when_the_model_is_down():
    req = V.ClipRequest(question='How does send_chat save a message?', file='src/chat.py')
    scene = asyncio.run(V.scene_prompt(req))  # V.generate raises by default
    assert 'How does send_chat save a message?' in scene
    assert 'src/chat.py' in scene
    assert 'no on-screen text' in scene


def test_scene_prompt_shows_what_the_repository_does_when_no_question(monkeypatch):
    data = _metadata_only_snapshot()
    r.save(data)
    monkeypatch.setattr(r.httpx, 'AsyncClient', lambda **kw: FakeClient())

    async def nice_scene(prompt, system=''):
        assert 'saves and returns messages' in prompt
        return {'text': 'Paper messages streaming into a warm library of tiny drawers, soft light, slow dolly.'}

    monkeypatch.setattr(V, 'generate', nice_scene)
    req = V.ClipRequest(file='src/chat.py', repo='owner/repo', project_id=data['id'])
    scene = asyncio.run(V.scene_prompt(req))
    assert scene.startswith('Paper messages')
    r.clear_file_cache(data['id'])


def test_generate_clip_endpoint_derives_the_prompt_from_the_question(monkeypatch):
    from app.services.video import generative as GEN
    captured = {}

    async def fake_generate_clip(prompt, progress):
        captured['prompt'] = prompt
        return '/tmp/mindflow-fake-clip.mp4'

    async def nice_scene(prompt, system=''):
        return {'text': 'A river of index cards flowing into a sorting machine, warm light, slow pan.'}

    monkeypatch.setattr(GEN, 'generate_clip', fake_generate_clip)
    monkeypatch.setattr(V, 'generate', nice_scene)
    with _client() as http:
        start = http.post('/api/video/generate-clip', json={
            'question': 'How does send_chat save a message?',
            'answer': 'send_chat calls app.store.save_message.',
            'file': 'src/chat.py', 'repo': 'owner/repo',
        })
        assert start.status_code == 200, start.text
        job_id = start.json()['job_id']
        final = {}
        for _ in range(20):
            status = http.get(f'/api/video/status/{job_id}').json()
            final = status
            if status['status'] in ('done', 'error'):
                break
        assert final['status'] == 'done', final
        assert 'river of index cards' in captured['prompt']
        assert 'no on-screen text' in captured['prompt']


def test_generate_clip_rejects_requests_with_nothing_to_show():
    with _client() as http:
        response = http.post('/api/video/generate-clip', json={'prompt': 'tiny'})
    assert response.status_code == 400
    assert 'nothing to show' in response.json()['detail']