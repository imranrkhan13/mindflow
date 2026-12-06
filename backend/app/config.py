"""
Settings loaded from environment variables.
- Locally: from backend/.env file
- On HF Spaces: from the Space's "Secrets" tab (set as env vars, no .env file)

.env is gitignored — never committed. Safe to push config.py.
"""
import os
from pydantic_settings import BaseSettings, SettingsConfigDict

# Local .env path — only used locally. On HF Spaces the env vars come
# from the Secrets tab and are already in the environment, so the missing
# .env file is fine (pydantic-settings falls back to actual env vars).
_ENV_FILE = os.path.join(os.path.dirname(os.path.dirname(__file__)), ".env")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=_ENV_FILE,
        env_file_encoding="utf-8",
        extra="ignore",
    )

    gemini_api_key: str | None = None
    groq_api_key: str | None = None
    cohere_api_key: str | None = None
    mistral_api_key: str | None = None
    openrouter_api_key: str | None = None
    scaledown_api_key: str | None = None
    github_token: str | None = None   # optional — raises unauthenticated limit 60→5000/hr

    # ── Generative video providers (AI visual clip mode) ──────────────────
    # Each key is optional. Any provider whose key is set is tried, in order,
    # until one returns a clip. Keys live only on the backend (Space secrets)
    # and are never sent to the browser or attached to the visual prompt.
    replicate_api_token: str | None = None
    fal_key: str | None = None
    pollinations_api_key: str | None = None
    hf_video_token: str | None = None   # a Hugging Face token with Inference Providers permission

    # Model/route overrides. Defaults target fast, low-cost text-to-video models.
    video_replicate_model: str = "lightricks/ltx-video"
    video_fal_model: str = "fal-ai/wan/v2.2-5b/text-to-video"
    video_pollinations_model: str = "alibaba/wan-2.2-fast"
    video_hf_model: str = "Lightricks/LTX-Video-0.9.8-13B-distilled"
    video_hf_route: str = "hf-inference"

    @property
    def video_providers(self) -> list[str]:
        """Names of key-based providers that are configured, in preferred order."""
        order = ["replicate", "fal", "pollinations", "huggingface"]
        available = {
            "replicate": bool(self.replicate_api_token),
            "fal": bool(self.fal_key),
            "pollinations": bool(self.pollinations_api_key),
            "huggingface": bool(self.hf_video_token),
        }
        return [name for name in order if available[name]]

    # CORS: accepts a comma-separated string or a JSON list.
    # On HF Spaces set: CORS_ORIGINS=https://your-app.vercel.app
    # Locally the default covers the Vite dev server.
    cors_origins_raw: str = "http://localhost:5173"

    @property
    def cors_origins(self) -> list[str]:
        raw = self.cors_origins_raw.strip()
        # Support JSON list format ["a","b"] or comma-separated a,b
        if raw.startswith("["):
            import json
            try:
                return json.loads(raw)
            except Exception:
                pass
        return [o.strip() for o in raw.split(",") if o.strip()]


settings = Settings()
