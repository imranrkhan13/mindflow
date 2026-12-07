import asyncio
import re

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.config import settings
from app.services.store import get_project, get_section, Section
from app.routers.repository import load, retrieve_async, load_and_record, guard
from fastapi import Request
_VIDEO_LOCK = asyncio.Semaphore(1)
from app.services.script_generator import generate_script
from app.services.video.renderer import render_explainer_video, VideoRenderError
from app.services.video.jobs import create_job, get_job, update_job
from app.services.ai_router import ProviderError, generate
from app.services.tts import VOICE_OPTIONS   # this is now a list, not a dict

router = APIRouter(prefix="/api/video", tags=["video"])


async def write_beats(section):
    """Narration beats for a section, with one bounded retry.

    The zero-price route intermittently returns an empty completion, which
    reads as "no answer" — that is transient, not a configuration problem,
    so a single retry recovers most walkthroughs. Real configuration errors
    (missing key, unverified route) fail immediately and honestly.
    """
    content = (section.content or "")[:6000]
    excerpt = section.code_blocks[0] if section.code_blocks else ""
    for attempt in (1, 2):
        try:
            return await generate_script(
                title=section.title,
                content=content,
                concepts=sorted(section.concepts),
                code_excerpt=excerpt,
            )
        except ProviderError as exc:
            message = str(exc).lower()
            transient = "no answer" in message or "unavailable" in message
            if attempt == 2 or not transient:
                raise
    raise ProviderError("The free model could not write the narration script.")


class VideoRequest(BaseModel):
    project_id: str
    section_id: str
    voice: str = "narrator"


@router.get("/voices")
async def list_voices():
    # VOICE_OPTIONS is a plain list — no .keys() needed
    return {
        "voices": VOICE_OPTIONS,
        "provider": "Kokoro-82M local CPU",
        "generative_video_api": bool(settings.video_providers),
        "generative_providers": settings.video_providers,
    }


@router.post("/generate")
async def start_video_generation(req: VideoRequest, request: Request):
    guard(request, "video", 5)
    if _VIDEO_LOCK.locked(): raise HTTPException(429, "The shared video renderer is busy. Try again after the current video finishes.")
    project = get_project(req.project_id)
    if project:
        section = get_section(req.project_id, req.section_id)
        if not section: raise HTTPException(404, 'Section not found.')
    else:
        data = await asyncio.to_thread(load, req.project_id)
        selected = next((f for f in data['files'] if f['path'] == req.section_id), None)
        if not selected: raise HTTPException(404, 'Choose an indexed source file first.')
        # Tree-only snapshots store no file text: ground the script with the
        # online search/fetch path instead of assuming selected['text'] exists.
        snippets = await retrieve_async(data, 'Explain implementation and connected code in ' + req.section_id, limit=5)
        texts = await load_and_record(data, [req.section_id])
        code_text = texts.get(req.section_id, '')
        if not code_text: raise HTTPException(502, 'The source file could not be fetched from GitHub. Please try again in a moment.')
        evidence = '\n\n'.join(f"{c['path']}:{c['start']}-{c['end']}\n{c['text']}" for c in snippets)
        section = Section(id=req.section_id, title=req.section_id, level=1, content=evidence, code_blocks=[code_text[:1800]], concepts=set(c['path'] for c in snippets))

    if req.voice not in VOICE_OPTIONS:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown voice '{req.voice}'. Valid options: {VOICE_OPTIONS}",
        )

    job = create_job()

    async def run():
        await _VIDEO_LOCK.acquire()
        update_job(job.id, status="running", stage="writing script", progress=0.02)
        try:
            code_excerpt = section.code_blocks[0] if section.code_blocks else ""

            beats = await write_beats(section)

            def progress_cb(stage: str, pct: float):
                update_job(job.id, stage=stage, progress=pct)

            output_path = await render_explainer_video(
                title=section.title,
                beats=beats,
                related_concepts=sorted(section.concepts) or ["MindFlow"],
                code_excerpt=code_excerpt,
                voice=req.voice,
                job_id=job.id,
                progress_cb=progress_cb,
            )
            update_job(job.id, status="done", stage="done", progress=1.0, output_path=output_path)

        except (VideoRenderError, ProviderError) as e:
            update_job(job.id, status="error", error=str(e))

        except BaseException as e:
            # Catch absolutely everything — asyncio.CancelledError, SystemExit, etc.
            # Without this, any unexpected exception silently leaves the job at
            # status="running" forever and the frontend polls endlessly.
            update_job(job.id, status="error", error=f"Unexpected error: {type(e).__name__}: {e}")
            # Job state records the failure; do not leave an unhandled task.
        finally:
            _VIDEO_LOCK.release()

    # Use asyncio.create_task instead of BackgroundTasks — more reliable for
    # long-running async work that itself awaits multiple things (TTS calls,
    # subprocess ffmpeg, etc.). BackgroundTasks can behave unexpectedly when
    # the async task tree gets deep.
    asyncio.create_task(run())

    return {"job_id": job.id}


@router.get("/status/{job_id}")
async def video_status(job_id: str):
    job = get_job(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found.")
    return {
        "status": job.status,
        "stage": job.stage,
        "progress": job.progress,
        "error": job.error,
        "ready": job.status == "done",
    }


@router.get("/download/{job_id}")
async def download_video(job_id: str):
    job = get_job(job_id)
    if not job or job.status != "done" or not job.output_path:
        raise HTTPException(status_code=404, detail="Video not ready.")
    return FileResponse(
        job.output_path,
        media_type="video/mp4",
        filename=f"mindflow-{job_id}.mp4",
    )

# Separate from source-explanation animation: this really calls a generative video model.
class ClipRequest(BaseModel):
    prompt: str = ''
    # Optional context so the clip can visualize the question the user asked,
    # grounded in the file and explanation they were looking at. When no
    # question has been asked, the repository's own description is used.
    question: str = ''
    answer: str = ''
    file: str = ''
    repo: str = ''
    project_id: str = ''

# What every generated scene asks the video model for: a premium launch-video
# look, and nothing readable on screen.
SCENE_STYLE = ' Premium cinematic product-launch aesthetic, abstract conceptual visual, smooth slow camera motion, soft volumetric lighting, dark elegant background with a single warm accent light, shallow depth of field, high production value, no on-screen text, no words, no logos, no code visible.'


def _plain(text, limit):
    return re.sub(r'\s+', ' ', str(text or '')).strip()[:limit]


async def _repo_description(project_id):
    """The repository name and the first real line of its own README,
    fetched on demand from the pinned commit. Missing snapshots read as empty."""
    try:
        data = await asyncio.to_thread(load, project_id)
    except HTTPException:
        return '', ''
    readme_paths = [f['path'] for f in data['files']
                    if f['path'].rsplit('/', 1)[-1].lower().startswith('readme.')][:2]
    repo = data.get('repository', '')
    if not readme_paths:
        return repo, ''
    try:
        texts = await load_and_record(data, readme_paths)
    except Exception:
        return repo, ''
    for path in readme_paths:
        for line in (texts.get(path) or '').splitlines():
            line = line.strip().lstrip('#').strip()
            if len(line) >= 25 and not line.startswith(('[', '!', '<', 'http')):
                return repo, line[:300]
    return repo, ''


async def _rewrite_scene(base, topic, gist):
    """One bounded free-model pass that turns the topic into a concrete
    cinematic scene. The deterministic scene is always a valid answer, so a
    failed or unusable model call keeps it instead of failing the clip."""
    instruction = (
        'Write one short visual scene prompt for a text-to-video model. '
        'Two sentences maximum, under 60 words. Describe only what can be seen: '
        'subject, motion, lighting and camera. Style it like a premium product-launch video: '
        'dark elegant stage, one warm accent light, cinematic depth. '
        'No narration, no on-screen text, no words in the image, no code, no headings, no questions, no lists. '
        'The scene must illustrate this software topic for a developer: ' + _plain(topic, 300)
        + ('' if not gist else ' Factual grounding from the source: ' + _plain(gist, 300))
    )
    try:
        result = await generate(instruction, system='You write short visual scene prompts for a text-to-video model. Output only the scene description.')
    except ProviderError:
        return base
    text = _plain(result.get('text', ''), 700).strip('`').strip('"\'').strip()
    if not 20 <= len(text) <= 700:
        return base
    return text + SCENE_STYLE


async def scene_prompt(req):
    """Decide what the clip shows, in priority order: the scene the user
    typed, the question they asked (described with the file and explanation
    it came from), or what the repository itself does."""
    prompt = _plain(req.prompt, 900)
    if len(prompt) >= 10:
        return prompt
    question = _plain(req.question, 300)
    gist = _plain(req.answer, 400)
    file_path = _plain(req.file, 200)
    repo = _plain(req.repo, 100)
    if question:
        topic = question
        base = ('A cinematic conceptual animation illustrating: ' + question + '.'
                + (f' The scene evokes the role of {file_path}' + (f' in {repo}' if repo else '') + '.' if file_path else ''))
    else:
        repo, readme = await _repo_description(req.project_id)
        topic = readme or (f'what the repository {repo} does' if repo else 'how this codebase works')
        base = ('A cinematic conceptual animation expressing ' + topic + '.'
                + (f' A small detail evokes the file {file_path}.' if file_path else ''))
    return await _rewrite_scene(base + SCENE_STYLE, topic, gist)


@router.post('/generate-clip')
async def start_generative_clip(req: ClipRequest, request: Request):
    from app.services.video.generative import generate_clip, ClipError
    import httpx
    guard(request,'generative-video',3)
    if _VIDEO_LOCK.locked(): raise HTTPException(429,'The shared video renderer is busy. Try again after it finishes.')
    if not (len(req.prompt.strip()) >= 10 or req.question.strip() or req.project_id.strip()):
        raise HTTPException(400,'Describe a visual scene, or ask a question first — with neither, the clip has nothing to show.')
    job=create_job()
    providers = settings.video_providers
    async def run():
        await _VIDEO_LOCK.acquire()
        try:
            update_job(job.id,status='running',stage='Choosing what the clip should show',progress=0.02)
            visual=await scene_prompt(req)
            update_job(job.id,status='running',stage='Preparing the visual prompt',progress=0.08)
            path=await generate_clip(visual,lambda stage,pct:update_job(job.id,stage=stage,progress=pct))
            update_job(job.id,status='done',stage='done',progress=1.0,output_path=path)
        except ClipError as e:
            update_job(job.id,status='error',error=str(e))
        except (httpx.HTTPError,ValueError,KeyError,TypeError,AttributeError):
            update_job(job.id,status='error',error='The video provider could not return a clip. Its queue or free quota may be unavailable. No paid route or substitute animation was used.')
        except Exception:
            update_job(job.id,status='error',error='The generative video could not finish. No paid route or substitute animation was used.')
        finally:
            _VIDEO_LOCK.release()
    asyncio.create_task(run())
    return {
        'job_id':job.id,
        'provider':providers[0] if providers else 'Lightricks/LTX-Video-0.9.8-distilled',
        'providers':providers,
        'experimental':True,
    }
