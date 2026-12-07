"""Generative-video provider layer: shape parsing, validation and failover.

No network calls: provider HTTP clients are replaced with httpx.MockTransport.
"""
import asyncio
import os

import httpx
import pytest

os.environ.setdefault('DB_PATH', '/tmp/mf-unit-tests.db')

from app.config import settings
from app.services.video import providers as P
from app.services.video import generative as G


def mp4(payload=b'\x00' * 2000):
    return b'\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00mp42isom' + payload


# ── shape helpers ──────────────────────────────────────────────────────────
def test_video_url_reads_many_provider_shapes():
    assert P.video_url('https://x/v.mp4') == 'https://x/v.mp4'
    assert P.video_url({'output': 'https://x/v.mp4'}) == 'https://x/v.mp4'
    assert P.video_url([{'video': {'url': 'https://x/v.mp4'}}]) == 'https://x/v.mp4'
    assert P.video_url({'video': {'url': 'https://x/v.mp4'}}) == 'https://x/v.mp4'
    assert P.video_url('http://insecure/v.mp4') is None
    assert P.video_url({'nope': 1}) is None
    assert P.video_url(None) is None


def test_validate_rejects_non_video():
    assert P.validate(mp4())  # ok, returns None and does not raise
    with pytest.raises(ValueError):
        P.validate(b'short')
    with pytest.raises(ValueError):
        P.validate(b'y' * 5000)  # large but no ftyp box


# ── provider selection order ───────────────────────────────────────────────
def test_video_providers_order_and_availability(monkeypatch):
    for attr in ('zai_api_key', 'magic_hour_api_key', 'replicate_api_token', 'fal_key',
                 'pollinations_api_key', 'hf_video_token'):
        monkeypatch.setattr(settings, attr, None)
    assert settings.video_providers == []
    monkeypatch.setattr(settings, 'pollinations_api_key', 'p')
    monkeypatch.setattr(settings, 'fal_key', 'f')
    monkeypatch.setattr(settings, 'zai_api_key', 'z')
    # Preferred order puts the free-tier providers (Z.ai, Magic Hour) first.
    assert settings.video_providers == ['zai', 'fal', 'pollinations']


# ── failover ───────────────────────────────────────────────────────────────
def _clear_provider_keys(monkeypatch):
    """Never let keys from a real backend/.env leak into a test."""
    for attr in ('zai_api_key', 'magic_hour_api_key', 'replicate_api_token', 'fal_key',
                 'pollinations_api_key', 'hf_video_token'):
        monkeypatch.setattr(settings, attr, None)


def test_provider_clip_fails_over_to_next(monkeypatch):
    called = []

    async def bad(client, prompt, progress):
        called.append('bad')
        raise P.ProviderError('replicate', 'boom')

    async def good(client, prompt, progress):
        called.append('good')
        return mp4()

    _clear_provider_keys(monkeypatch)
    monkeypatch.setattr(settings, 'replicate_api_token', 'r')
    monkeypatch.setattr(settings, 'fal_key', 'f')
    # _provider_clip resolves providers from its own module namespace.
    monkeypatch.setattr(G, 'PROVIDERS', {**P.PROVIDERS, 'replicate': bad, 'fal': good})
    path = asyncio.run(G._provider_clip(httpx.AsyncClient(), 'a calm blue circle', lambda *a: None))
    try:
        assert called == ['bad', 'good']
        assert path.endswith('.mp4') and os.path.getsize(path) > 1000
    finally:
        if path and os.path.exists(path):
            os.remove(path)


def test_provider_clip_reports_all_failures(monkeypatch):
    async def bad(client, prompt, progress):
        raise P.ProviderError('replicate', 'boom')

    _clear_provider_keys(monkeypatch)
    monkeypatch.setattr(settings, 'replicate_api_token', 'r')
    monkeypatch.setattr(P, 'PROVIDERS', {**P.PROVIDERS, 'replicate': bad})
    with pytest.raises(G.ClipError) as exc:
        asyncio.run(G._provider_clip(httpx.AsyncClient(), 'a calm blue circle', lambda *a: None))
    assert 'Replicate' in str(exc.value)


def test_no_provider_configured_raises(monkeypatch):
    _clear_provider_keys(monkeypatch)
    with pytest.raises(G.ClipError):
        asyncio.run(G._provider_clip(httpx.AsyncClient(), 'x', lambda *a: None))


# ── one provider end to end over a mock transport ──────────────────────────
def test_replicate_adapter_polls_and_downloads(monkeypatch):
    calls = {'created': False}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == 'POST':
            calls['created'] = True
            return httpx.Response(201, json={'status': 'starting', 'urls': {'get': 'https://api.replicate.com/v1/predictions/1'}})
        if request.url.path.endswith('/predictions/1'):
            return httpx.Response(200, json={'status': 'succeeded', 'output': 'https://delivery/v.mp4'})
        return httpx.Response(200, content=mp4())

    monkeypatch.setattr(settings, 'replicate_api_token', 'r')
    monkeypatch.setattr(P, 'POLL_INTERVAL', 0.01)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    try:
        data = asyncio.run(P.replicate(client, 'a calm blue circle', lambda *a: None))
        assert data[:8] and b'ftyp' in data[:64]
        assert calls['created']
    finally:
        asyncio.run(client.aclose())


def test_zai_adapter_polls_and_downloads(monkeypatch):
    calls = {'polls': 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == 'POST':
            return httpx.Response(200, json={'id': 'task-1', 'task_status': 'PROCESSING'})
        if 'async-result' in request.url.path:
            calls['polls'] += 1
            return httpx.Response(200, json={'task_status': 'SUCCESS', 'video_result': [{'url': 'https://cdn.z.ai/v.mp4'}]})
        return httpx.Response(200, content=mp4())

    monkeypatch.setattr(settings, 'zai_api_key', 'z')
    monkeypatch.setattr(P, 'POLL_INTERVAL', 0.01)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    try:
        data = asyncio.run(P.zai(client, 'a calm blue circle', lambda *a: None))
        assert b'ftyp' in data[:64]
        assert calls['polls'] >= 1
    finally:
        asyncio.run(client.aclose())


def test_magichour_adapter_polls_and_downloads(monkeypatch):
    calls = {'polls': 0}

    def handler(request: httpx.Request) -> httpx.Response:
        if request.method == 'POST':
            return httpx.Response(200, json={'id': 'job-1', 'status': 'queued', 'credits_charged': 120})
        if 'video-projects' in request.url.path:
            calls['polls'] += 1
            return httpx.Response(200, json={'id': 'job-1', 'status': 'complete', 'downloads': [{'url': 'https://storage.magichour.ai/v.mp4'}]})
        return httpx.Response(200, content=mp4())

    monkeypatch.setattr(settings, 'magic_hour_api_key', 'mhk_test')
    monkeypatch.setattr(P, 'POLL_INTERVAL', 0.01)
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    try:
        data = asyncio.run(P.magichour(client, 'a calm blue circle', lambda *a: None))
        assert b'ftyp' in data[:64]
        assert calls['polls'] >= 1
    finally:
        asyncio.run(client.aclose())


# ── anonymous LTX fallback guard ───────────────────────────────────────────
def test_safe_media_url_only_allows_the_ltx_host():
    ok = 'https://lightricks-ltx-video-distilled.hf.space/gradio_api/file=/tmp/x.mp4'
    assert G.safe_media_url(ok) == ok
    for bad in ('https://evil.com/gradio_api/file=/x.mp4',
                'http://lightricks-ltx-video-distilled.hf.space/gradio_api/file=/x.mp4',
                'https://lightricks-ltx-video-distilled.hf.space/other/x.mp4',
                None):
        with pytest.raises(G.ClipError):
            G.safe_media_url(bad)


def test_generate_clip_prefers_keyed_provider(monkeypatch):
    calls = {'provider': 0, 'anonymous': 0}

    async def provider(client, prompt, progress):
        calls['provider'] += 1
        return mp4()

    async def anonymous(client, prompt, progress):
        calls['anonymous'] += 1
        return mp4()

    _clear_provider_keys(monkeypatch)
    monkeypatch.setattr(settings, 'replicate_api_token', 'r')
    monkeypatch.setattr(G, 'PROVIDERS', {**G.PROVIDERS, 'replicate': provider})
    monkeypatch.setattr(G, '_anonymous_ltx_clip', anonymous)
    path = asyncio.run(G.generate_clip('a calm blue circle', lambda *a: None))
    try:
        assert calls == {'provider': 1, 'anonymous': 0}
    finally:
        if path and os.path.exists(path):
            os.remove(path)


def test_generate_clip_falls_back_to_anonymous_demo_after_providers_fail(monkeypatch):
    calls = {'provider': 0, 'anonymous': 0}

    async def bad(client, prompt, progress):
        calls['provider'] += 1
        raise P.ProviderError('replicate', 'boom')

    async def anonymous(client, prompt, progress):
        calls['anonymous'] += 1
        return mp4()

    _clear_provider_keys(monkeypatch)
    monkeypatch.setattr(settings, 'replicate_api_token', 'r')
    monkeypatch.setattr(G, 'PROVIDERS', {**G.PROVIDERS, 'replicate': bad})
    monkeypatch.setattr(G, '_anonymous_ltx_clip', anonymous)
    path = asyncio.run(G.generate_clip('a calm blue circle', lambda *a: None))
    try:
        assert calls == {'provider': 1, 'anonymous': 1}
    finally:
        if path and os.path.exists(path):
            os.remove(path)


def test_generate_clip_reports_provider_and_demo_failures(monkeypatch):
    async def bad(client, prompt, progress):
        raise P.ProviderError('replicate', 'boom')

    async def demo_bad(client, prompt, progress):
        raise G.ClipError('the shared demo quota is exhausted')

    _clear_provider_keys(monkeypatch)
    monkeypatch.setattr(settings, 'replicate_api_token', 'r')
    monkeypatch.setattr(G, 'PROVIDERS', {**G.PROVIDERS, 'replicate': bad})
    monkeypatch.setattr(G, '_anonymous_ltx_clip', demo_bad)
    with pytest.raises(G.ClipError) as exc:
        asyncio.run(G.generate_clip('a calm blue circle', lambda *a: None))
    assert 'Replicate' in str(exc.value)
    assert 'shared demo quota is exhausted' in str(exc.value)


def test_pollinations_adapter_returns_bytes(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, content=mp4(), headers={'content-type': 'video/mp4'})

    monkeypatch.setattr(settings, 'pollinations_api_key', 'p')
    client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
    try:
        data = asyncio.run(P.pollinations(client, 'a calm blue circle', lambda *a: None))
        assert b'ftyp' in data[:64]
    finally:
        asyncio.run(client.aclose())
