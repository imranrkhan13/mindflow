"""Key-based generative video providers behind one interface.

Each provider is called only when its API key is configured on the backend
(Space secrets). Keys never reach the browser and are never mixed into the
visual prompt. Every provider returns raw MP4 bytes; the caller validates the
container before it is stored or served.

Adding a provider is one function plus an entry in PROVIDERS and a key on the
settings object. Failed providers are skipped so the next one can be tried.
"""
import asyncio
from urllib.parse import quote

import httpx

from app.config import settings

MAX_VIDEO = 20_000_000
POLL_TIMEOUT = 420        # seconds to wait for one async job
POLL_INTERVAL = 3


class ProviderError(Exception):
    """One provider could not return a video. Failover continues."""

    def __init__(self, provider: str, message: str):
        self.provider = provider
        super().__init__(message)


def video_url(value):
    """Find a downloadable URL in the many output shapes providers use."""
    if isinstance(value, str):
        return value if value.startswith('https://') else None
    if isinstance(value, list):
        for item in value:
            found = video_url(item)
            if found:
                return found
        return None
    if isinstance(value, dict):
        for key in ('url', 'video', 'output', 'file', 'href', 'video_url'):
            if key in value:
                found = video_url(value[key])
                if found:
                    return found
    return None


def validate(data: bytes):
    """Reject anything that is not a plausible MP4 so a bad result never ships."""
    if not isinstance(data, (bytes, bytearray)) or len(data) < 1000 or b'ftyp' not in bytes(data[:64]):
        raise ValueError('not an mp4')
    return True


async def _download(client: httpx.AsyncClient, url):
    if not isinstance(url, str) or not url.startswith('https://'):
        raise ProviderError('download', 'The provider returned an unexpected video location.')
    async with client.stream('GET', url) as response:
        if response.status_code != 200:
            raise ProviderError('download', f'The generated video could not be downloaded ({response.status_code}).')
        chunks, size = [], 0
        async for block in response.aiter_bytes():
            size += len(block)
            if size > MAX_VIDEO:
                raise ProviderError('download', 'The provider returned an oversized video.')
            chunks.append(block)
    data = b''.join(chunks)
    validate(data)
    return data


async def _poll(get, is_done, is_failed, label):
    """Shared async-job loop. ``get`` is a no-arg coroutine returning a status response."""
    loop = asyncio.get_running_loop()
    deadline = loop.time() + POLL_TIMEOUT
    while loop.time() < deadline:
        await asyncio.sleep(POLL_INTERVAL)
        payload = (await get()).json()
        if is_failed(payload):
            raise ProviderError(label, f'{label} could not generate this clip.')
        if is_done(payload):
            return payload
    raise ProviderError(label, f'{label} did not finish the clip in time.')


# ── Z.ai / Zhipu (api.z.ai) ─────────────────────────────────────────────────
# cogvideox-flash is listed as a free video generation model. The video is
# created asynchronously; poll the async-result endpoint until SUCCESS/FAIL.
ZAI_API_BASE = 'https://api.z.ai/api/paas/v4'


async def zai(client: httpx.AsyncClient, prompt: str, progress):
    key = settings.zai_api_key
    model = settings.video_zai_model
    headers = {'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'}
    progress('Submitting the prompt to Z.ai', 0.1)
    created = await client.post(
        f'{ZAI_API_BASE}/videos/generations',
        headers=headers,
        # The video prompt is capped at 512 characters by the API; the visual
        # description stays intact for anything the backend allows (<=900).
        json={'model': model, 'prompt': prompt[:500]},
    )
    if created.status_code != 200:
        raise ProviderError('zai', f'Z.ai rejected the request ({created.status_code}).')
    task_id = created.json().get('id')
    if not task_id:
        raise ProviderError('zai', 'Z.ai returned no task id.')

    async def get():
        return await client.get(f'{ZAI_API_BASE}/async-result/{task_id}', headers={'Authorization': f'Bearer {key}'})

    job = await _poll(
        get,
        is_done=lambda p: p.get('task_status') == 'SUCCESS',
        is_failed=lambda p: p.get('task_status') == 'FAIL',
        label='Z.ai',
    )
    return await _download(client, video_url(job.get('video_result')))


# ── Magic Hour (api.magichour.ai) ──────────────────────────────────────────
# Free signup credits; on the free plan the "default" model resolves to
# ltx-2.5 at 480p. The project is polled until its status is complete.
async def magichour(client: httpx.AsyncClient, prompt: str, progress):
    key = settings.magic_hour_api_key
    model = settings.video_magichour_model
    headers = {'Authorization': f'Bearer {key}', 'Content-Type': 'application/json'}
    progress('Submitting the prompt to Magic Hour', 0.1)
    created = await client.post(
        'https://api.magichour.ai/v1/text-to-video',
        headers=headers,
        json={
            'end_seconds': 5,
            'aspect_ratio': '16:9',
            'style': {'prompt': prompt},
            'model': model,
            # 480p with audio off is the free-plan configuration.
            'resolution': '480p',
            'audio': False,
        },
    )
    if created.status_code not in (200, 201):
        raise ProviderError('magichour', f'Magic Hour rejected the request ({created.status_code}).')
    project_id = created.json().get('id')
    if not project_id:
        raise ProviderError('magichour', 'Magic Hour returned no project id.')

    async def get():
        return await client.get(
            f'https://api.magichour.ai/v1/video-projects/{project_id}',
            headers={'Authorization': f'Bearer {key}'},
        )

    job = await _poll(
        get,
        is_done=lambda p: p.get('status') == 'complete',
        is_failed=lambda p: p.get('status') in ('error', 'canceled'),
        label='Magic Hour',
    )
    return await _download(client, video_url(job.get('downloads')))


# ── Replicate (api.replicate.com) ──────────────────────────────────────────
# Wrapped community/official models are created asynchronously and polled.
async def replicate(client: httpx.AsyncClient, prompt: str, progress):
    token = settings.replicate_api_token
    model = settings.video_replicate_model
    headers = {'Authorization': f'Bearer {token}', 'Content-Type': 'application/json'}
    progress('Submitting the prompt to Replicate', 0.1)
    created = await client.post(
        f'https://api.replicate.com/v1/models/{model}/predictions',
        headers=headers, json={'input': {'prompt': prompt}},
    )
    if created.status_code not in (200, 201):
        raise ProviderError('replicate', f'Replicate rejected the request ({created.status_code}).')
    job = created.json()
    get_url = (job.get('urls') or {}).get('get')
    if not get_url:
        raise ProviderError('replicate', 'Replicate returned no status URL.')

    async def get():
        return await client.get(get_url, headers={'Authorization': f'Bearer {token}'})

    job = await _poll(
        get,
        is_done=lambda p: p.get('status') == 'succeeded',
        is_failed=lambda p: p.get('status') in ('failed', 'canceled'),
        label='Replicate',
    )
    return await _download(client, video_url(job.get('output')))


# ── fal.ai (queue.fal.run) ─────────────────────────────────────────────────
# Returns a status URL and a response URL; the result carries a video object.
async def fal(client: httpx.AsyncClient, prompt: str, progress):
    key = settings.fal_key
    model = settings.video_fal_model
    headers = {'Authorization': f'Key {key}', 'Content-Type': 'application/json'}
    progress('Submitting the prompt to fal.ai', 0.1)
    created = await client.post(f'https://queue.fal.run/{model}', headers=headers, json={'prompt': prompt})
    if created.status_code not in (200, 201):
        raise ProviderError('fal', f'fal.ai rejected the request ({created.status_code}).')
    job = created.json()
    status_url, response_url = job.get('status_url'), job.get('response_url')
    if not status_url or not response_url:
        raise ProviderError('fal', 'fal.ai returned no status URL.')

    async def get():
        return await client.get(status_url, headers={'Authorization': f'Key {key}'})

    await _poll(
        get,
        is_done=lambda p: p.get('status') == 'COMPLETED',
        is_failed=lambda p: p.get('status') in ('FAILED', 'ERROR'),
        label='fal.ai',
    )
    result = await client.get(response_url, headers={'Authorization': f'Key {key}'})
    return await _download(client, video_url(result.json()))


# ── Pollinations (gen.pollinations.ai) ─────────────────────────────────────
# Synchronous MP4 response for the requested model.
async def pollinations(client: httpx.AsyncClient, prompt: str, progress):
    key = settings.pollinations_api_key
    model = settings.video_pollinations_model
    progress('Submitting the prompt to Pollinations', 0.1)
    response = await client.get(
        'https://gen.pollinations.ai/video/' + quote(prompt, safe=''),
        params={'model': model, 'duration': 2},
        headers={'Authorization': f'Bearer {key}'},
        timeout=httpx.Timeout(300, connect=20),
    )
    if response.status_code != 200:
        raise ProviderError('pollinations', f'Pollinations rejected the request ({response.status_code}).')
    data = response.content
    validate(data)
    return data


# ── Hugging Face Inference Providers (router.huggingface.co) ───────────────
# Routes text-to-video to a partner provider; returns raw bytes or a URL.
async def huggingface(client: httpx.AsyncClient, prompt: str, progress):
    token = settings.hf_video_token
    model = settings.video_hf_model
    route = settings.video_hf_route
    progress('Submitting the prompt to Hugging Face', 0.1)
    response = await client.post(
        f'https://router.huggingface.co/{route}/models/{model}',
        headers={'Authorization': f'Bearer {token}'},
        json={'inputs': prompt},
        timeout=httpx.Timeout(420, connect=20),
    )
    if response.status_code != 200:
        raise ProviderError('huggingface', f'Hugging Face Inference rejected the request ({response.status_code}).')
    content_type = response.headers.get('content-type', '')
    if content_type.startswith('video/') or content_type.startswith('application/octet-stream'):
        data = response.content
        validate(data)
        return data
    try:
        url = video_url(response.json())
    except ValueError:
        url = None
    if url:
        return await _download(client, url)
    raise ProviderError('huggingface', 'Hugging Face returned no usable video.')


PROVIDERS = {
    'zai': zai,
    'magichour': magichour,
    'replicate': replicate,
    'fal': fal,
    'pollinations': pollinations,
    'huggingface': huggingface,
}

LABELS = {
    'zai': 'Z.ai',
    'magichour': 'Magic Hour',
    'replicate': 'Replicate',
    'fal': 'fal.ai',
    'pollinations': 'Pollinations',
    'huggingface': 'Hugging Face Inference',
}
