import asyncio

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
from app.services.ai_router import ProviderError
from app.services.tts import VOICE_OPTIONS   # this is now a list, not a dict

router = APIRouter(prefix="/api/video", tags=["video"])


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

            beats = await generate_script(
                title=section.title,
                content=section.content,
                concepts=sorted(section.concepts),
                code_excerpt=code_excerpt,
            )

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
    prompt: str

@router.post('/generate-clip')
async def start_generative_clip(req: ClipRequest, request: Request):
    from app.services.video.generative import generate_clip, ClipError
    import httpx
    if not 10 <= len(req.prompt.strip()) <= 900:
        raise HTTPException(400,'Describe a visual scene in 10 to 900 characters.')
    guard(request,'generative-video',3)
    if _VIDEO_LOCK.locked(): raise HTTPException(429,'The shared video renderer is busy. Try again after it finishes.')
    job=create_job()
    providers = settings.video_providers
    async def run():
        await _VIDEO_LOCK.acquire()
        try:
            update_job(job.id,status='running',stage='Preparing the visual prompt',progress=0.02)
            path=await generate_clip(req.prompt,lambda stage,pct:update_job(job.id,stage=stage,progress=pct))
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
