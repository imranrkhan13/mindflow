"""Launch-style source walkthrough renderer.

A deliberate, professional product-launch aesthetic replaces the old beige
diagram look: a deep charcoal stage with a warm floor glow, editorial
typography with one restrained amber accent, slow eased motion, and consistent
lower-third chyrons. Everything is composed from precomputed PIL layers so a
shared CPU can render at watchable speed; no external assets beyond fonts
that ship with the host image.

The public contract matches the previous renderer exactly:
  render_explainer_video(title, beats, related_concepts, code_excerpt,
                         voice, job_id, progress_cb) -> output mp4 path
  VideoRenderError                                   — honest render failures
  stages: 'voicing beat i/N', 'animating beat i/N', 'encoding final MP4'

Narration comes from the existing Kokoro speech module. That module is
maintained separately on the host, so the call is resolved tolerantly
(sync or async, several common names and signatures) and every failure is
reported honestly — never silence.
"""
import asyncio
import inspect
import io
import math
import os
import re
import shutil
import subprocess
import tempfile
import wave

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

FPS = 24
WIDTH = 1280
HEIGHT = 720

# Launch-video palette: dark stage, warm ink, one amber accent.
BG_TOP = (13, 14, 17)
BG_LOW = (27, 24, 20)
INK = (242, 240, 235)
MUTED = (157, 152, 144)
FAINT = (110, 106, 100)
ACCENT = (232, 168, 110)
ACCENT_DEEP = (196, 124, 70)
STAGE_LIGHT = (44, 32, 19)

LEAD_IN = 0.7      # seconds of title art before narration starts
GAP = 0.45         # silence and cross-dip between beats
FADE = 0.5         # cross-dip duration
MIN_BEAT = 3.2     # a beat stays on screen at least this long
OUTRO_TAIL = 1.4   # silent seconds so the closing card lands before the cut
LINE_DELAY = 0.9    # seconds before the first statement line appears
OUTPUT_DIR = '/tmp/mindflow_videos'


class VideoRenderError(Exception):
    pass


_STAGE = None      # cached background, built once per process
_BLACK = None      # cached dip-to color


# ── fonts ───────────────────────────────────────────────────────────────────
_SANS = ('/usr/share/fonts/truetype/dejavu/DejaVuSans-{style}.ttf',
         '/usr/share/fonts/dejavu/DejaVuSans-{style}.ttf',
         '/usr/share/fonts/truetype/liberation/LiberationSans-{style}.ttf')
_MONO = ('/usr/share/fonts/truetype/dejavu/DejaVuSansMono-{style}.ttf',
         '/usr/share/fonts/dejavu/DejaVuSansMono-{style}.ttf')
_SANS_STYLE = {False: 'Regular', True: 'Bold'}
_MONO_STYLE = {False: '', True: 'Bold'}


def _load_font(candidates, style, size):
    for template in candidates:
        path = template.format(style=style)
        if os.path.exists(path):
            try:
                return ImageFont.truetype(path, size)
            except OSError:
                continue
    for builtin in ('DejaVuSans.ttf', 'DejaVuSans-Bold.ttf', 'Arial.ttf'):
        try:
            return ImageFont.truetype(builtin, size)
        except OSError:
            continue
    try:  # Pillow >= 10.1 ships a scalable default font.
        return ImageFont.load_default(size=size)
    except TypeError:
        return ImageFont.load_default()


def font(size, bold=False, mono=False):
    if mono:
        return _load_font(_MONO, _MONO_STYLE[bold], size)
    return _load_font(_SANS, _SANS_STYLE[bold], size)


def _tracked_width(text, size, tracking=3):
    fnt = font(size, bold=True)
    return sum(fnt.getlength(ch) + tracking for ch in text.upper())


def _tracked(draw, xy, text, size, fill, tracking=3):
    """Letter-spaced small caps: eyebrows and the wordmark."""
    fnt = font(size, bold=True)
    x, y = xy
    for ch in text.upper():
        draw.text((x, y), ch, font=fnt, fill=fill)
        x += draw.textlength(ch, font=fnt) + tracking
    return x - xy[0]


# ── text helpers ────────────────────────────────────────────────────────────
def _wrap(text, fnt, max_width, max_lines):
    lines, current = [], ''
    for word in text.split():
        candidate = f'{current} {word}'.strip()
        if current and fnt.getlength(candidate) > max_width:
            lines.append(current)
            current = word
            if len(lines) == max_lines:
                return lines
        else:
            current = candidate
    if current and len(lines) < max_lines:
        lines.append(current)
    return lines


def _first_sentence(text):
    match = re.match(r'[^.!?]*[.!?]?', (text or '').strip())
    return (match.group(0) if match else text or '').rstrip('.!?').strip()


def _last_segment(path):
    return (path or '').rstrip('/').rsplit('/', 1)[-1] or path or 'repository'


def _clip(text, limit):
    return text if len(text) <= limit else '…' + text[-(limit - 1):]


# ── the stage ──────────────────────────────────────────────────────────────
def _stage():
    """Charcoal gradient, warm floor glow and a soft vignette — built once."""
    global _STAGE
    if _STAGE is not None:
        return _STAGE
    rows = []
    for y in range(HEIGHT):
        t = y / (HEIGHT - 1)
        rows.append(tuple(int(a + (b - a) * t) for a, b in zip(BG_TOP, BG_LOW)))
    stage = Image.new('RGB', (1, HEIGHT))
    stage.putdata(rows)
    stage = stage.resize((WIDTH, HEIGHT))
    glow = Image.new('RGB', (WIDTH, HEIGHT), (0, 0, 0))
    ImageDraw.Draw(glow).ellipse([WIDTH * 0.02, HEIGHT * 0.52, WIDTH * 0.78, HEIGHT * 1.65],
                                 fill=STAGE_LIGHT)
    glow = glow.filter(ImageFilter.GaussianBlur(110))
    stage = Image.blend(stage, ImageChops.add(stage, glow), 0.6)
    mask = Image.new('L', (WIDTH, HEIGHT), 0)
    ImageDraw.Draw(mask).ellipse([-WIDTH * 0.16, -HEIGHT * 0.2, WIDTH * 1.16, HEIGHT * 1.3], fill=255)
    mask = mask.filter(ImageFilter.GaussianBlur(150))
    stage = Image.composite(stage, Image.new('RGB', (WIDTH, HEIGHT), (5, 5, 7)), mask)
    _STAGE = stage
    return stage


def _black():
    global _BLACK
    if _BLACK is None:
        _BLACK = Image.new('RGB', (WIDTH, HEIGHT), (7, 7, 9))
    return _BLACK


def _wordmark(draw):
    x = 56 + _tracked(draw, (56, 44), 'MINDFLOW', 16, MUTED, tracking=4)
    draw.ellipse([x + 9, 51, x + 17, 59], fill=ACCENT)


def _chyron(draw, index, total, path):
    counter = font(15, bold=True)
    draw.text((56, HEIGHT - 58), f'{index:02d}', font=counter, fill=ACCENT)
    width = counter.getlength(f'{index:02d}')
    draw.text((56 + width + 9, HEIGHT - 58), f'/ {total:02d}', font=font(15), fill=FAINT)
    mono = font(14, mono=True)
    label = _clip(path, 58)
    draw.text((WIDTH - 56 - mono.getlength(label), HEIGHT - 58), label, font=mono, fill=FAINT)
    eyebrow = 'SOURCE WALKTHROUGH'
    _tracked(draw, (WIDTH - 56 - _tracked_width(eyebrow, 12), 44), eyebrow, 12, (92, 89, 84))


# ── beat layouts (each returns full-frame RGB art plus dynamic state) ───────
def _title_art(title, emphasis, index, total):
    art = _stage().copy()
    draw = ImageDraw.Draw(art)
    _wordmark(draw)
    draw.text((56, 208), _clip(title, 78), font=font(16, mono=True), fill=MUTED)
    hero = _last_segment(title).replace('-', ' ').replace('_', ' ')
    y = 252
    for line in _wrap(hero, font(62, bold=True), WIDTH - 200, 2):
        draw.text((56, y), line, font=font(62, bold=True), fill=INK)
        y += 74
    draw.rectangle([56, y + 16, 56 + WIDTH * 0.24, y + 19], fill=ACCENT)
    if emphasis and _last_segment(emphasis) != _last_segment(title):
        draw.text((56, y + 34), _clip(_last_segment(emphasis), 70), font=font(15, mono=True), fill=FAINT)
    _chyron(draw, index, total, title)
    return art, {}


def _statement_art(title, narration, index, total):
    art = _stage().copy()
    draw = ImageDraw.Draw(art)
    _wordmark(draw)
    _tracked(draw, (56, 196), 'WHAT THIS PART DOES', 14, ACCENT_DEEP)
    sentence = _first_sentence(narration)
    if len(sentence) > 240:
        sentence = sentence[:237].rsplit(' ', 1)[0] + '…'
    lines = _wrap(sentence, font(40, bold=True), WIDTH - 240, 4)
    _chyron(draw, index, total, title)
    return art, {'lines': lines, 'y': 246}


def _code_art(title, code, index, total):
    art = _stage().copy()
    draw = ImageDraw.Draw(art)
    _wordmark(draw)
    x0, y0, x1, y1 = 84, 146, WIDTH - 84, HEIGHT - 92
    draw.rounded_rectangle([x0, y0, x1, y1], radius=18, fill=(23, 24, 29),
                           outline=(58, 56, 52), width=2)
    draw.rounded_rectangle([x0, y0, x1, y0 + 52], radius=18, fill=(29, 30, 35))
    draw.rectangle([x0, y0 + 34, x1, y0 + 52], fill=(29, 30, 35))
    for i, colour in enumerate(((214, 92, 92), (222, 172, 92), (122, 190, 122))):
        draw.ellipse([x0 + 22 + i * 26, y0 + 19, x0 + 32 + i * 26, y0 + 29], fill=colour)
    draw.text((x0 + 108, y0 + 17), _clip(title, 62), font=font(14, mono=True), fill=MUTED)
    lines = [line.rstrip()[:94] for line in (code or '').splitlines() if line.strip()][:12]
    body_y = y0 + 74
    mono = font(15, mono=True)
    for number, line in enumerate(lines, start=1):
        draw.text((x0 + 24, body_y), f'{number:>2}', font=font(14, mono=True), fill=(96, 92, 86))
        draw.text((x0 + 62, body_y), line, font=mono, fill=(216, 214, 207))
        body_y += 26
        if body_y > y1 - 36:
            break
    if not lines:
        draw.text((x0 + 62, y0 + 92), '// no source excerpt was recorded', font=mono, fill=MUTED)
    _chyron(draw, index, total, title)
    return art, {}


def _graph_art(title, related, index, total):
    art = _stage().copy()
    draw = ImageDraw.Draw(art)
    _wordmark(draw)
    center = (WIDTH // 2, 352)
    name = _clip(_last_segment(title), 34)
    hub = font(26, bold=True)
    hub_w = hub.getlength(name)
    draw.rounded_rectangle([center[0] - hub_w / 2 - 26, center[1] - 27,
                            center[0] + hub_w / 2 + 26, center[1] + 27],
                           radius=14, fill=(30, 31, 37), outline=(74, 70, 63), width=2)
    draw.text((center[0] - hub_w / 2, center[1] - 16), name, font=hub, fill=INK)
    satellites = [_last_segment(p) for p in (related or []) if p and _last_segment(p) != name][:5]
    for i, label in enumerate(satellites):
        angle = -math.pi / 2 + 2 * math.pi * i / max(1, len(satellites))
        sx = center[0] + math.cos(angle) * 335
        sy = center[1] + math.sin(angle) * 205
        draw.line([center, (sx, sy)], fill=(92, 77, 58), width=2)
        label_font = font(17)
        lw = label_font.getlength(label)
        draw.rounded_rectangle([sx - lw / 2 - 16, sy - 20, sx + lw / 2 + 16, sy + 20],
                               radius=10, fill=(24, 25, 30), outline=(54, 52, 48), width=1)
        draw.text((sx - lw / 2, sy - 10), label, font=label_font, fill=MUTED)
    if not satellites:
        draw.text((center[0] - 140, center[1] + 64), 'no related files recorded',
                  font=font(16), fill=FAINT)
    _chyron(draw, index, total, title)
    return art, {}


def _outro_art(title, index, total):
    art = _stage().copy()
    draw = ImageDraw.Draw(art)
    _wordmark(draw)
    _tracked(draw, (56, 244), 'EXPLORE THE SOURCE', 15, ACCENT_DEEP)
    draw.text((56, 292), 'The full implementation and its connections', font=font(34, bold=True), fill=INK)
    draw.text((56, 340), 'are one click away in the workspace.', font=font(34, bold=True), fill=INK)
    draw.text((56, 424), _clip(title, 92), font=font(16, mono=True), fill=MUTED)
    _chyron(draw, index, total, title)
    return art, {}


def _build_art(visual, beat, context, index, total):
    title = context['title']
    if visual == 'title':
        return _title_art(title, beat.get('emphasis', ''), index, total)
    if visual == 'show_code':
        return _code_art(title, context['code_excerpt'], index, total)
    if visual == 'summary':
        return _statement_art(title, beat.get('narration', ''), index, total)
    return _graph_art(title, context['related'], index, total)


# ── speech ─────────────────────────────────────────────────────────────────
_SPEECH_NAMES = ('speak', 'synthesize', 'tts', 'text_to_speech', 'narrate',
                 'generate_voice', 'voice_to_wav', 'say', 'generate')


async def _speak(text, voice):
    """Call the host's speech module tolerantly; return WAV bytes.

    The module is maintained separately, so common names and signatures are
    tried in order. Any real failure is raised honestly — no silence."""
    import app.services.tts as speech
    last_error = None
    for name in _SPEECH_NAMES:
        function = getattr(speech, name, None)
        if not callable(function):
            continue
        for call in (lambda: function(text=text, voice=voice),
                     lambda: function(text, voice),
                     lambda: function(voice=voice, text=text),
                     lambda: function(voice, text),
                     lambda: function(text)):
            try:
                # Sync speech work runs off the event loop; async work is awaited.
                result = await asyncio.to_thread(call)
            except TypeError as exc:
                last_error = exc
                continue
            if inspect.isawaitable(result):
                result = await result
            return _as_wav(result)
    raise VideoRenderError('The speech module did not accept the narration call '
                           f'({last_error or "no known speech function"}). No silent audio was substituted.')


def _as_wav(result):
    if isinstance(result, (bytes, bytearray)):
        data = bytes(result)
    elif isinstance(result, (str, os.PathLike)):
        with open(result, 'rb') as handle:
            data = handle.read()
    elif hasattr(result, 'read'):
        data = result.read()
    else:
        raise VideoRenderError('The speech module returned an unsupported audio value.')
    try:
        with wave.open(io.BytesIO(data)) as parsed:
            if parsed.getnframes() < 1:
                raise EOFError('empty')
        return data
    except (wave.Error, EOFError):
        # Some hosts return bare 16-bit mono PCM; Kokoro's 24 kHz is the rate
        # this backend's voice previews use. Anything else is refused.
        if len(data) >= 200 and len(data) % 2 == 0:
            return _wrap_pcm16(data, 24000)
        raise VideoRenderError('The speech module returned unusable audio. The video was not rendered.')


def _wrap_pcm16(pcm, rate):
    payload = io.BytesIO()
    with wave.open(payload, 'wb') as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(rate)
        out.writeframes(pcm)
    return payload.getvalue()


def _wav_info(wav_bytes):
    with wave.open(io.BytesIO(wav_bytes)) as parsed:
        return parsed.getnframes() / float(parsed.getframerate() or 24000), \
            parsed.getnchannels(), parsed.getframerate(), parsed.getsampwidth()


def _timeline(segments):
    """Lead-in silence, each beat separated by a breath, and a closing tail."""
    _, channels, rate, width = _wav_info(segments[0])
    if any(_wav_info(s)[1:] != (channels, rate, width) for s in segments):
        raise VideoRenderError('Narration segments used different audio formats. The video was not rendered.')
    def silence(seconds):
        return b'\x00' * max(0, int(seconds * rate) * channels * width)
    payload = io.BytesIO()
    with wave.open(payload, 'wb') as out:
        out.setnchannels(channels or 1)
        out.setsampwidth(width or 2)
        out.setframerate(rate or 24000)
        out.writeframes(silence(LEAD_IN))
        for i, segment in enumerate(segments):
            if i:
                out.writeframes(silence(GAP))
            with wave.open(io.BytesIO(segment)) as parsed:
                out.writeframes(parsed.readframes(parsed.getnframes()))
        out.writeframes(silence(OUTRO_TAIL))
    return payload.getvalue()


# ── motion ──────────────────────────────────────────────────────────────────
def _ease(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def _compose(art, t, duration, previous, dynamic):
    """One frame: entrance rise, cross-dip at both ends, then kinetic type."""
    frame = art.copy()
    if previous is not None and t < 0.9:  # rise gently into place
        offset = (1 - _ease(t / 0.9)) * 14
        if offset >= 1:
            frame = frame.transform((WIDTH, HEIGHT), Image.AFFINE,
                                     (1, 0, 0, 0, 1, int(offset)), resample=Image.BILINEAR)
    if previous is not None and t < FADE:  # dip up from the previous beat
        frame = Image.blend(previous, frame, _ease(t / FADE))
    elif duration > FADE * 2 and t > duration - FADE:  # dip toward the next
        frame = Image.blend(frame, _black(), 0.45 * _ease((t - (duration - FADE)) / FADE))
    lines = dynamic.get('lines')
    if lines:
        appear = t - LINE_DELAY
        for i, line in enumerate(lines):
            alpha = _ease((appear - i * 0.5) / 0.6)
            if alpha <= 0:
                continue
            fill = tuple(int(c * alpha) for c in INK)
            ImageDraw.Draw(frame).text((58, dynamic['y'] + i * 56), line,
                                       font=font(40, bold=True), fill=fill)
    return frame


def _ffmpeg_binary():
    binary = shutil.which('ffmpeg')
    if binary:
        return binary
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        raise VideoRenderError('ffmpeg is not available on this host, so no video can be rendered.')


# ── the render ──────────────────────────────────────────────────────────────
async def render_explainer_video(title, beats, related_concepts, code_excerpt, voice, job_id, progress_cb):
    if not beats:
        raise VideoRenderError('No narration beats were produced, so there is nothing to render.')
    total = len(beats)
    title = title or 'source walkthrough'

    # 1. Narration, exactly like the previous pipeline.
    segments = []
    for index, beat in enumerate(beats, start=1):
        progress_cb(f'voicing beat {index}/{total}', 0.05 + 0.26 * index / total)
        try:
            segments.append(await _speak(beat.get('narration', ''), voice))
        except VideoRenderError:
            raise
        except Exception as exc:
            raise VideoRenderError(f'Narration for beat {index} failed: {exc}')

    # 2. Timeline and art.
    durations = [max(MIN_BEAT, _wav_info(segment)[0]) for segment in segments]
    durations[0] += LEAD_IN
    durations[-1] += OUTRO_TAIL
    audio = _timeline(segments)
    context = {'title': title, 'code_excerpt': code_excerpt or '', 'related': related_concepts or []}
    arts = []
    for index, beat in enumerate(beats, start=1):
        art, dynamic = _build_art(beat.get('visual') or 'highlight_node', beat, context, index, total)
        arts.append((art, dynamic))
    arts[-1] = _outro_art(title, total, total)  # every video closes like a launch video

    # 3. Frames.
    binary = await asyncio.to_thread(_ffmpeg_binary)
    workdir = tempfile.mkdtemp(prefix=f'mindflow-{job_id}-')
    pattern = os.path.join(workdir, 'f%06d.jpg')
    frame_count = 0
    previous = None
    try:
        for beat_index, (art, dynamic) in enumerate(arts):
            progress_cb(f'animating beat {beat_index + 1}/{total}', 0.40 + 0.30 * (beat_index + 0.5) / total)
            count = max(1, round(durations[beat_index] * FPS))
            for step in range(count):
                t = step / FPS
                frame = await asyncio.to_thread(_compose, art, t, durations[beat_index], previous, dynamic)
                frame_count += 1
                await asyncio.to_thread(frame.save, pattern % frame_count, 'JPEG', quality=88)
            previous = frame

        # 4. Encode picture and narration together.
        progress_cb('encoding final MP4', 0.75)
        audio_path = os.path.join(workdir, 'narration.wav')
        with open(audio_path, 'wb') as handle:
            handle.write(audio)
        os.makedirs(OUTPUT_DIR, exist_ok=True)
        output = os.path.join(OUTPUT_DIR, f'mindflow-{job_id}.mp4')
        command = [binary, '-y', '-framerate', str(FPS), '-start_number', '1', '-i', pattern,
                   '-i', audio_path, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
                   '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-shortest',
                   '-movflags', '+faststart', output]
        finished = await asyncio.to_thread(subprocess.run, command, capture_output=True)
        if finished.returncode != 0 or not os.path.exists(output) or os.path.getsize(output) < 2000:
            detail = (finished.stderr or b'').decode('utf-8', 'replace')[-300:]
            raise VideoRenderError(f'The final MP4 could not be encoded. {detail}')
    finally:
        shutil.rmtree(workdir, ignore_errors=True)
    progress_cb('encoding final MP4', 0.97)
    return output