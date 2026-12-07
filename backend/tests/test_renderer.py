"""The launch-style renderer, exercised end to end with a real ffmpeg.

The host speech module is stubbed with a tone generator, so the whole
pipeline runs offline: voicing, frame composition, JPEG frames, timeline
concatenation and the final H.264 + AAC encode. Frames render at a tiny
resolution to keep the test fast; layout code is dimension-relative.
"""
import asyncio
import io
import math
import os
import sys
import types
import wave

os.environ.setdefault('DB_PATH', '/tmp/mf-unit-tests.db')


def _tone_wav(seconds=1.0, rate=24000, frequency=220):
    payload = io.BytesIO()
    with wave.open(payload, 'wb') as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        for i in range(int(seconds * rate)):
            out.writeframes(int(12000 * math.sin(2 * math.pi * frequency * i / rate)).to_bytes(2, 'little', signed=True))
    return payload.getvalue()


def _stub_module(name, **attrs):
    module = types.ModuleType(name)
    for key, value in attrs.items():
        setattr(module, key, value)
    sys.modules[name] = module


def _fake_speak(text='', voice='narrator', **kwargs):
    return _tone_wav(seconds=0.9)


def _tts_module(speak_fn):
    """A speech module with the interface the renderer resolves."""
    module = types.ModuleType('app.services.tts')
    module.speak = speak_fn
    module.VOICE_OPTIONS = ['narrator', 'friendly', 'calm']
    return module


import pytest

from app.services.video import renderer as R


BEATS = [
    {'narration': 'This is the title beat. It introduces the file.', 'visual': 'title', 'emphasis': 'src/chat.py'},
    {'narration': 'This part saves the message into the shared store.', 'visual': 'show_code'},
    {'narration': 'The hub and its related files hold the connections.', 'visual': 'highlight_node'},
    {'narration': 'Check the cited source for the full story.', 'visual': 'summary'},
]


def test_renderer_produces_a_launch_style_mp4(monkeypatch, tmp_path):
    # Other test files replace the stubbed speech module at collection time,
    # so this test pins its own instead of trusting module import order.
    monkeypatch.setitem(sys.modules, 'app.services.tts', _tts_module(_fake_speak))
    monkeypatch.setattr(R, 'OUTPUT_DIR', str(tmp_path))
    stages = []

    def progress_cb(stage, pct):
        stages.append(stage)

    path = asyncio.run(R.render_explainer_video(
        title='src/chat.py',
        beats=BEATS,
        related_concepts=['src/chat.py', 'app/store.py', 'src/ui.py'],
        code_excerpt='def send_chat(message):\n    app.store.save_message(message)\n    return message\n',
        voice='friendly',
        job_id='test-job',
        progress_cb=progress_cb,
    ))
    try:
        assert os.path.exists(path) and os.path.getsize(path) > 2000
        with open(path, 'rb') as handle:
            assert b'ftyp' in handle.read(64)
        assert any(s.startswith('voicing beat 1/4') for s in stages)
        assert any(s.startswith('voicing beat 4/4') for s in stages)
        assert any(s.startswith('animating beat 1/4') for s in stages)
        assert 'encoding final MP4' in stages
    finally:
        if os.path.exists(path):
            os.remove(path)


def test_pcm_speech_output_is_wrapped_as_wav():
    wav = R._as_wav(b'\x00\x01' * 500)  # bare 16-bit PCM, no RIFF header
    with wave.open(io.BytesIO(wav)) as parsed:
        assert parsed.getframerate() == 24000
        assert parsed.getnframes() >= 400


def test_unusable_speech_is_rejected_honestly():
    with pytest.raises(R.VideoRenderError):
        R._as_wav(b'not audio at all')


def test_no_beats_is_an_honest_error():
    with pytest.raises(R.VideoRenderError):
        asyncio.run(R.render_explainer_video('src/chat.py', [], [], 'code', 'friendly', 'job', lambda *a: None))


def test_async_speech_functions_are_supported(monkeypatch):
    async def async_speak(text, voice):
        return _tone_wav(seconds=0.6)

    monkeypatch.setitem(sys.modules, 'app.services.tts', _tts_module(async_speak))
    monkeypatch.setattr(R, '_SPEECH_NAMES', ('speak',))
    wav = asyncio.run(R._speak('hello', 'narrator'))
    assert wav[:4] == b'RIFF'


def test_missing_speech_interface_raises_a_clear_error(monkeypatch):
    monkeypatch.setitem(sys.modules, 'app.services.tts', types.ModuleType('app.services.tts'))
    with pytest.raises(R.VideoRenderError) as exc:
        asyncio.run(R._speak('hello', 'narrator'))
    assert 'speech' in str(exc.value).lower()