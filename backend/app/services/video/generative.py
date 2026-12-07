"""Generative video clips from a visual prompt.

Provider order:
  1. Every key-based provider configured on the backend (Z.ai, Magic Hour,
     Replicate, fal.ai, Pollinations, Hugging Face Inference), free-tier
     providers first. Keys are Space secrets and are never sent to the
     browser or attached to the prompt.
  2. The publisher's public ZeroGPU LTX demo as an anonymous last resort,
     including after every keyed provider failed. It is frequently
     rate-limited per IP, so it is tried last.

An honest error is raised when no provider returns a clip. A substitute
animation is never presented as model-generated footage.
"""
import json
import os
import uuid
from urllib.parse import urlparse

import httpx

from app.config import settings
from app.services.video.providers import LABELS, PROVIDERS, ProviderError

LTX_HOST = 'https://lightricks-ltx-video-distilled.hf.space'
MAX_VIDEO = 20_000_000
VIDEO_DIR = '/tmp/mindflow_videos'


class ClipError(Exception):
    pass


def safe_media_url(value):
    if not isinstance(value, str):
        raise ClipError('The shared video demo returned no video.')
    url = urlparse(value)
    if (url.scheme != 'https' or url.netloc != 'lightricks-ltx-video-distilled.hf.space'
            or not url.path.startswith('/gradio_api/file=') or url.username or url.password):
        raise ClipError('The shared demo returned an unexpected video location. Nothing was downloaded.')
    return value


def _store(data: bytes) -> str:
    os.makedirs(VIDEO_DIR, exist_ok=True)
    path = os.path.join(VIDEO_DIR, str(uuid.uuid4()) + '.mp4')
    with open(path, 'wb') as out:
        out.write(data)
    return path


async def _provider_clip(client, prompt, progress):
    """Try each configured provider in order; return on the first clip."""
    providers = settings.video_providers
    if not providers:
        raise ClipError('No keyed video provider is configured.')
    errors = []
    for name in providers:
        label = LABELS.get(name, name)
        try:
            data = await PROVIDERS[name](client, prompt, progress)
            progress(f'Downloading the clip from {label}', 0.9)
            return _store(data)
        except (ProviderError, httpx.HTTPError, ValueError, KeyError, TypeError) as exc:
            errors.append(f'{label}: {exc}' if str(exc) else label)
            progress(f'{label} was unavailable, trying the next provider', 0.3)
    raise ClipError('No configured video provider could return a clip. ' + ' | '.join(errors))


async def _anonymous_ltx_clip(client, prompt, progress):
    """Public Lightricks LTX demo. No token; subject to shared per-IP quota."""
    progress('Joining the shared LTX video queue', 0.05)
    response = await client.post(LTX_HOST + '/gradio_api/call/text_to_video', json={'data': [
        prompt, 'blurry, distorted, low quality, text, watermark', None, None,
        384, 512, 'text-to-video', 2.0, 9, 42, False, 1.0, False,
    ]})
    if response.status_code != 200:
        raise ClipError('The shared LTX demo is unavailable or its free quota is exhausted. No paid fallback was used.')
    event_id = response.json().get('event_id')
    if (not isinstance(event_id, str) or len(event_id) != 32
            or any(c not in '0123456789abcdef' for c in event_id)):
        raise ClipError('The shared video queue returned an invalid job.')
    result, event = None, ''
    progress('Generating actual neural video frames with LTX', 0.2)
    async with client.stream('GET', LTX_HOST + '/gradio_api/call/text_to_video/' + event_id) as stream:
        if stream.status_code != 200:
            raise ClipError('The shared video result is unavailable. Please try again later.')
        async for line in stream.aiter_lines():
            if line.startswith('event:'):
                event = line[6:].strip()
            elif line.startswith('data:') and event in {'complete', 'error'}:
                data = json.loads(line[5:])
                if event == 'error':
                    raise ClipError('The shared LTX demo could not generate this clip. It may require sign-in, have a full queue, or have exhausted its free quota. No paid fallback was used.')
                result = data
                break
    if not isinstance(result, list) or not result:
        raise ClipError('The shared demo finished without a usable video.')
    url = safe_media_url(result[0].get('video', {}).get('url'))
    progress('Downloading the generated MP4', 0.85)
    async with client.stream('GET', url) as media:
        if media.status_code != 200:
            raise ClipError('The generated video could not be downloaded.')
        chunks, size = [], 0
        async for block in media.aiter_bytes():
            size += len(block)
            if size > MAX_VIDEO:
                raise ClipError('The shared demo returned an oversized video.')
            chunks.append(block)
    data = b''.join(chunks)
    if size < 1000 or b'ftyp' not in data[:64]:
        raise ClipError('The shared demo returned a non-video response.')
    return _store(data)


async def generate_clip(prompt: str, progress):
    timeout = httpx.Timeout(240, connect=20)
    async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
        provider_error = None
        if settings.video_providers:
            try:
                return await _provider_clip(client, prompt, progress)
            except ClipError as exc:
                provider_error = exc
                progress('Every configured provider failed, trying the shared free LTX demo', 0.15)
        try:
            return await _anonymous_ltx_clip(client, prompt, progress)
        except ClipError as demo_error:
            if provider_error is None:
                raise demo_error
            raise ClipError(f'{provider_error} The shared free demo was then also tried and failed: {demo_error}')
