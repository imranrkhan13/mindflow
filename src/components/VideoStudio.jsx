import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Clapperboard,
  Download,
  Film,
  Loader2,
  Music,
  Pause,
  Play,
  RefreshCw,
  Scissors,
  Settings2,
  Sparkles,
  Type,
  Video,
  Wand2,
  X,
} from 'lucide-react';
import {
  ASPECTS,
  FILM_STYLES,
  FilmPlayer,
  FilmRenderer,
  PACING,
  QUALITY,
  audioBufferToWav,
  buildSoundtrack,
  collectFootage,
  exportFilm,
  planStoryboard,
  styleById,
} from '../lib/cinema.js';
import { API_BASE, apiErrorMessage } from '../lib/apiConfig.js';
import { formatCount, sourceMeasure } from '../lib/repoModel.js';

const VOICES = [
  ['friendly', 'Heart · warm and natural'],
  ['narrator', 'Michael · clear narrator'],
  ['calm', 'Emma · calm British'],
  ['none', 'No voice · score only'],
];

const AI_PRESETS = [
  'A slow cinematic close-up of warm copper circuit traces illuminating one by one on a cream computer board, soft studio light, no text.',
  'An abstract memory lattice: tiny glowing nodes connecting across a dark field, shallow depth of field, slow orbit, no text.',
  'A macro shot of layered glass memory shards catching amber light, gentle parallax, film grain, no text.',
];

function timeLabel(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = Math.floor(value % 60);
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function sceneSeconds(scene) {
  return Math.round(scene.seconds * 10) / 10;
}

/* ── Launcher ───────────────────────────────────────────────────────────── */
export function VideoLauncher({ model, onOpen, onOpenClip }) {
  const measure = sourceMeasure(model.stats);
  return (
    <div className="mf-video-launcher">
      <div className="mf-video-hero">
        <div className="mf-video-hero-copy">
          <span className="mf-eyebrow">MIND FLOW PICTURES</span>
          <h2>
            A real film about
            <br />
            <span>{model.repoName}</span>
          </h2>
          <p>
            Not a slideshow. A directed short cut from the actual snapshot: architecture flythrough,
            code close-ups, evidence map, neural narration and a score — rendered in the browser and
            downloadable as a video file.
          </p>
          <div className="mf-video-hero-actions">
            <button className="primary" onClick={() => onOpen?.()}>
              <Clapperboard size={15} /> Open the studio
            </button>
            <button onClick={() => onOpenClip?.()}>
              <Wand2 size={15} /> AI visual clip
            </button>
          </div>
        </div>
        <div className="mf-video-hero-frame">
          <div className="mf-video-hero-line" />
          <div className="mf-video-hero-title">
            <em>{model.owner || 'source'}</em>
            <strong>{model.repoName}</strong>
          </div>
          <div className="mf-video-hero-stats">
            <span>{formatCount(model.stats.files)} files</span>
            <span>{measure.formatted} {measure.label}</span>
            <span>{model.stats.languages} languages</span>
          </div>
          <div className="mf-video-hero-shot">
            <span />
            <span />
            <span />
            <em>SOURCE FILM · 16:9 · 1080p</em>
          </div>
          <div className="mf-video-hero-grain" />
        </div>
      </div>
      <div className="mf-video-features">
        {[
          [Film, 'Six styles', 'Copper, noir, blueprint, neon, editorial, terminal.'],
          [Scissors, 'Directed cuts', 'Push-ins, pans and orbits over the real directory map.'],
          [Music, 'Score + voice', 'Kokoro narration mixed with a synthesized ambient bed.'],
          [Download, 'Real export', 'MP4 where supported, WebM otherwise. Plus the WAV.'],
        ].map(([Icon, title, text]) => (
          <div key={title}>
            <span className="icon">
              <Icon size={15} />
            </span>
            <strong>{title}</strong>
            <p>{text}</p>
          </div>
        ))}
      </div>
      <div className="mf-video-secondary">
        <div>
          <span className="mf-eyebrow">SECONDARY · CONCEPT PLATE</span>
          <h3>AI visual clip</h3>
          <p>
            A short neural clip from the publisher's shared demo. Useful as a title plate or B-roll.
            It sees only your prompt, never the repository, and the free queue can fail. Clearly
            labelled as illustrative, never source evidence.
          </p>
        </div>
        <button onClick={() => onOpenClip?.()}>
          <Video size={14} /> Generate a clip
        </button>
      </div>
    </div>
  );
}

/* ── Studio ─────────────────────────────────────────────────────────────── */
export default function VideoStudio({
  project,
  projectId,
  model,
  api,
  focus = '',
  sources = [],
  question = '',
  implementation = null,
  initialMode = 'film',
  autoOpen = false,
  openKey = 0,
  onClose,
}) {
  const [open, setOpen] = useState(autoOpen);
  const [mode, setMode] = useState(initialMode);
  const [styleId, setStyleId] = useState('copper');
  const [aspectId, setAspectId] = useState('16:9');
  const [qualityId, setQualityId] = useState('1080');
  const [fps, setFps] = useState(30);
  const [pacing, setPacing] = useState('standard');
  const [voice, setVoice] = useState('friendly');
  const [music, setMusic] = useState(true);
  const [captions, setCaptions] = useState(true);
  const [prompt, setPrompt] = useState(focus ? `Focus on ${focus}. Show what it does and why it exists.` : '');
  const [plan, setPlan] = useState(null);
  const [footage, setFootage] = useState(null);
  const [audioBuffer, setAudioBuffer] = useState(null);
  const [audioStale, setAudioStale] = useState(false);
  const [narrationErrors, setNarrationErrors] = useState([]);
  const [status, setStatus] = useState('idle');
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [thumbs, setThumbs] = useState([]);
  const [selectedScene, setSelectedScene] = useState(0);
  const [exportState, setExportState] = useState({ status: 'idle', ratio: 0, blob: null, mime: '', extension: '' });
  const [aiPrompt, setAiPrompt] = useState(AI_PRESETS[0]);
  const [aiStatus, setAiStatus] = useState('idle');
  const [aiStage, setAiStage] = useState('');
  const [aiProgress, setAiProgress] = useState(0);
  const [aiJob, setAiJob] = useState('');
  const [aiError, setAiError] = useState('');
  const [aiElapsed, setAiElapsed] = useState(0);
  const [aiStartedAt, setAiStartedAt] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const canvasRef = useRef(null);
  const playerRef = useRef(null);
  const abortRef = useRef(null);
  const sceneListRef = useRef(null);

  const style = useMemo(() => styleById(styleId), [styleId]);
  const duration = plan?.duration || 0;
  const currentScene = useMemo(() => {
    if (!plan) return null;
    const index = plan.scenes.findIndex((scene, i) => {
      const next = plan.scenes[i + 1];
      return time >= scene.start && (!next || time < next.start);
    });
    return plan.scenes[index < 0 ? plan.scenes.length - 1 : index] || null;
  }, [plan, time]);

  // Player lifecycle. Preview is intentionally 720p: it starts instantly and
  // the export renderer is built separately at the chosen quality.
  useEffect(() => {
    if (!open || !plan || !canvasRef.current) return undefined;
    const renderer = new FilmRenderer({ plan, style: styleId, aspect: aspectId, quality: '720' });
    const player = new FilmPlayer({ renderer, audioBuffer });
    player.attach(canvasRef.current);
    player.onTime = (value) => setTime(value);
    player.onEnd = () => setPlaying(false);
    playerRef.current = player;
    setTime(0);
    setSelectedScene(0);
    try {
      setThumbs(plan.scenes.map((_, index) => renderer.thumbnail(index)));
    } catch {
      setThumbs([]);
    }
    return () => {
      player.destroy();
      playerRef.current = null;
    };
  }, [open, plan, audioBuffer, styleId, aspectId]);

  useEffect(() => {
    if (!open) {
      playerRef.current?.pause();
      setPlaying(false);
    }
  }, [open]);

  useEffect(() => {
    if (autoOpen && openKey > 0) setOpen(true);
  }, [autoOpen, openKey]);

  useEffect(() => {
    if (aiStatus !== 'running' || !aiStartedAt) {
      setAiElapsed(0);
      return undefined;
    }
    const id = setInterval(() => setAiElapsed(Date.now() - aiStartedAt), 1000);
    return () => clearInterval(id);
  }, [aiStatus, aiStartedAt]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') setOpen(false);
      if (event.code === 'Space' && event.target === document.body) {
        event.preventDefault();
        togglePlay();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  function close() {
    playerRef.current?.pause();
    abortRef.current?.abort();
    setOpen(false);
    onClose?.();
  }

  function resetBuild() {
    playerRef.current?.pause();
    setPlaying(false);
    setPlan(null);
    setAudioBuffer(null);
    setAudioStale(false);
    setNarrationErrors([]);
    setThumbs([]);
    setStatus('idle');
    setStage('');
    setProgress(0);
    setError('');
    setTime(0);
    setExportState({ status: 'idle', ratio: 0, blob: null, mime: '', extension: '' });
  }

  async function build() {
    if (status === 'building') return;
    resetBuild();
    abortRef.current = new AbortController();
    setStatus('building');
    setStage('Reading real source files from the snapshot');
    setProgress(0.06);
    try {
      const collected = await collectFootage({
        project,
        model,
        projectId,
        api,
        prompt,
        sources,
        question,
        tourLimit: pacing === 'short' ? 2 : pacing === 'long' ? 5 : 3,
      });
      if (abortRef.current?.signal.aborted) return;
      setFootage(collected);
      setProgress(0.2);
      setStage('Cutting the storyboard');
      const planned = planStoryboard(collected, {
        pacing,
        prompt,
        question,
        seed: 19,
        style: styleId,
        implementation,
        targetSeconds: PACING.find((item) => item.id === pacing)?.seconds,
      });
      setPlan(planned);
      setStatus('preview');
      setProgress(0.34);
      setStage('Picture is ready. Recording narration and score in the background…');

      if (voice === 'none' && !music) {
        setStatus('ready');
        setProgress(1);
        setStage('Picture ready. Voice and score are off.');
        return;
      }

      const sound = await buildSoundtrack({
        plan: planned,
        style,
        voice: voice === 'none' ? null : voice,
        music,
        onProgress: (update) => {
          if (update.phase === 'voice') {
            const ratio = 0.34 + (update.done / Math.max(1, update.total)) * 0.5;
            setProgress(ratio);
            setStage(update.label);
          } else {
            setProgress(0.9);
            setStage(update.label);
          }
        },
      });
      if (abortRef.current?.signal.aborted) return;
      setAudioBuffer(sound.buffer);
      setPlan(sound.plan);
      setNarrationErrors(sound.errors);
      setStatus('ready');
      setProgress(1);
      setStage(sound.usedVoice ? 'Film ready — picture, voice and score' : 'Film ready — score mix');
    } catch (error) {
      if (error.name === 'AbortError') return;
      setStatus('error');
      setError(error.message || 'The film could not be built.');
      setStage('');
    }
  }

  function rebuildPicture() {
    if (!footage) return;
    const planned = planStoryboard(footage, {
      pacing,
      prompt,
      question,
      seed: 19,
      style: styleId,
      implementation,
      targetSeconds: PACING.find((item) => item.id === pacing)?.seconds,
    });
    setPlan(planned);
    setAudioBuffer(null);
    setAudioStale(true);
    setStatus('preview');
    setStage('Picture rebuilt. Re-record the voice to match the new cut.');
  }

  async function rerecord() {
    if (!plan) return;
    setStatus('building');
    setError('');
    setStage('Re-recording narration');
    setProgress(0.2);
    try {
      const sound = await buildSoundtrack({
        plan,
        style,
        voice: voice === 'none' ? null : voice,
        music,
        onProgress: (update) => {
          setStage(update.label);
          setProgress(update.phase === 'voice' ? 0.2 + (update.done / Math.max(1, update.total)) * 0.6 : 0.9);
        },
      });
      setAudioBuffer(sound.buffer);
      setPlan(sound.plan);
      setAudioStale(false);
      setNarrationErrors(sound.errors);
      setStatus('ready');
      setStage('Voice and score are in sync');
      setProgress(1);
    } catch (error) {
      setStatus('error');
      setError(error.message || 'Could not record narration.');
    }
  }

  function togglePlay() {
    const player = playerRef.current;
    if (!player) return;
    if (playing) {
      player.pause();
      setPlaying(false);
    } else {
      player.play(time >= duration - 0.05 ? 0 : time);
      setPlaying(true);
    }
  }

  function seek(value) {
    const player = playerRef.current;
    if (!player) return;
    player.seek(value);
    setTime(value);
  }

  function stepScene(direction) {
    if (!plan) return;
    const index = currentScene ? plan.scenes.findIndex((scene) => scene.id === currentScene.id) : 0;
    const next = Math.max(0, Math.min(plan.scenes.length - 1, index + direction));
    seek(plan.scenes[next].start + 0.65);
    setSelectedScene(next);
  }

  function updateScene(index, patch) {
    if (!plan) return;
    const scenes = plan.scenes.map((scene, i) => (i === index ? { ...scene, ...patch } : scene));
    let cursor = 0;
    const retimed = scenes.map((scene) => {
      const next = { ...scene, start: cursor, seconds: Math.max(1.2, Number(scene.seconds) || 1.2) };
      cursor += next.seconds;
      return next;
    });
    setPlan({ ...plan, scenes: retimed, duration: cursor });
    setAudioStale(true);
  }

  async function downloadVideo() {
    if (!plan || exportState.status === 'exporting') return;
    setExportState({ status: 'exporting', ratio: 0, blob: null, mime: '', extension: '' });
    try {
      const renderer = new FilmRenderer({ plan, style: styleId, aspect: aspectId, quality: qualityId });
      const result = await exportFilm({
        renderer,
        audioBuffer,
        fps,
        videoBitsPerSecond: qualityId === '1080' ? 10_000_000 : 6_000_000,
        onProgress: ({ ratio }) => setExportState((prev) => ({ ...prev, ratio })),
      });
      setExportState({ status: 'done', ratio: 1, ...result });
    } catch (error) {
      if (error.name !== 'AbortError') {
        setExportState({ status: 'error', ratio: 0, blob: null, mime: '', extension: '' });
        setError(error.message || 'Export failed.');
      }
    }
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function downloadAudio() {
    if (!audioBuffer) return;
    downloadBlob(audioBufferToWav(audioBuffer), `${model.repoName.replace(/[^\w-]+/g, '-')}-score-and-voice.wav`);
  }

  function downloadExport() {
    if (!exportState.blob) return;
    downloadBlob(exportState.blob, `${model.repoName.replace(/[^\w-]+/g, '-')}-source-film.${exportState.extension}`);
  }

  /* ── AI clip ──────────────────────────────────────────────────────────── */
  async function generateClip() {
    if (aiStatus === 'running') return;
    setAiStatus('running');
    setAiError('');
    setAiJob('');
    setAiProgress(0);
    setAiStage('Sending the visual prompt to the public demo');
    setAiStartedAt(Date.now());
    try {
      const response = await fetch(`${API_BASE}/video/generate-clip`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiPrompt }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(apiErrorMessage(response.status, data.detail, '/api/video/generate-clip'));
      const jobId = data.job_id;
      setAiJob(jobId);
      const deadline = Date.now() + 8 * 60 * 1000;
      while (Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 3000));
        const statusResponse = await fetch(`${API_BASE}/video/status/${jobId}`);
        const statusData = await statusResponse.json().catch(() => ({}));
        if (!statusResponse.ok) throw new Error(apiErrorMessage(statusResponse.status, statusData.detail, '/api/video/status'));
        setAiStage(statusData.stage || 'Rendering');
        setAiProgress(Math.max(0, Math.min(1, Number(statusData.progress) || 0)));
        if (statusData.status === 'done') {
          setAiStatus('done');
          setAiProgress(1);
          setAiStage('Clip ready');
          return;
        }
        if (statusData.status === 'error') throw new Error(statusData.error || 'The demo could not finish this clip.');
      }
      throw new Error('The public demo is still queued. Its free quota may be exhausted; try again later.');
    } catch (error) {
      setAiStatus('error');
      setAiError(error.message || 'Clip generation failed.');
    }
  }

  /* ── Render ───────────────────────────────────────────────────────────── */
  const styleList = FILM_STYLES;
  const selectedStyle = styleById(styleId);

  if (!open) {
    return (
      <>
        <VideoLauncher
          model={model}
          onOpen={() => {
            setMode('film');
            setOpen(true);
          }}
          onOpenClip={() => {
            setMode('clip');
            setOpen(true);
          }}
        />
        {autoOpen && (
          <div className="mf-video-note">
            <Film size={13} /> Click “Open the studio” to direct the film.
          </div>
        )}
      </>
    );
  }

  return (
    <div className="mf-cinema-overlay" role="dialog" aria-modal="true" aria-label="Cinematic video studio">
      <div className="mf-cinema-shell">
        <header className="mf-cinema-top">
          <div className="mf-cinema-brand">
            <span className="mf-cinema-mark">
              <Clapperboard size={16} />
            </span>
            <div>
              <span className="mf-eyebrow">MIND FLOW PICTURES</span>
              <h2>{mode === 'clip' ? 'Concept plate' : 'Source film studio'}</h2>
            </div>
          </div>
          <div className="mf-cinema-modes">
            <button className={mode === 'film' ? 'active' : ''} onClick={() => setMode('film')}>
              <Film size={13} /> Source film
            </button>
            <button className={mode === 'clip' ? 'active' : ''} onClick={() => setMode('clip')}>
              <Wand2 size={13} /> AI clip
            </button>
          </div>
          <div className="mf-cinema-top-actions">
            {mode === 'film' && (
              <button
                className="primary"
                onClick={downloadVideo}
                disabled={!plan || exportState.status === 'exporting'}
              >
                {exportState.status === 'exporting' ? (
                  <>
                    <Loader2 size={13} className="mf-spin" /> {Math.round(exportState.ratio * 100)}%
                  </>
                ) : (
                  <>
                    <Download size={13} /> Export
                  </>
                )}
              </button>
            )}
            <button onClick={close} aria-label="Close studio">
              <X size={18} />
            </button>
          </div>
        </header>

        {mode === 'clip' ? (
          <ClipStudio
            aiPrompt={aiPrompt}
            setAiPrompt={setAiPrompt}
            aiStatus={aiStatus}
            aiStage={aiStage}
            aiProgress={aiProgress}
            aiJob={aiJob}
            aiError={aiError}
            aiElapsed={aiElapsed}
            generateClip={generateClip}
            onDownload={() => downloadBlob ? null : null}
            close={close}
          />
        ) : (
          <div className={`mf-cinema-body ${plan ? '' : 'no-plan'}`}>
            {/* Left: director controls */}
            <aside className="mf-cinema-controls">
              <section>
                <span className="mf-cinema-label">
                  <Sparkles size={12} /> DIRECTOR'S NOTE
                </span>
                <textarea
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  placeholder="What should the film focus on? e.g. how retrieval works, or the agent framework."
                  maxLength={600}
                />
                <p>Matched against real paths. Leave blank for a guided repository tour.</p>
              </section>

              <section>
                <span className="mf-cinema-label">
                  <Type size={12} /> LOOK
                </span>
                <div className="mf-style-grid">
                  {styleList.map((item) => (
                    <button
                      key={item.id}
                      className={styleId === item.id ? 'active' : ''}
                      onClick={() => setStyleId(item.id)}
                      title={item.blurb}
                    >
                      <span
                        className="swatch"
                        style={{
                          background: `linear-gradient(135deg, ${item.bg}, ${item.bg2} 55%, ${item.accent})`,
                        }}
                      >
                        <i style={{ background: item.ink }} />
                        <i style={{ background: item.accent }} />
                      </span>
                      <strong>{item.name}</strong>
                    </button>
                  ))}
                </div>
              </section>

              <button
                type="button"
                className={`mf-cinema-more ${advancedOpen ? 'open' : ''}`}
                onClick={() => setAdvancedOpen((value) => !value)}
                aria-expanded={advancedOpen}
              >
                <Settings2 size={12} />
                <span>
                  More options
                  <em>
                    {aspectId} · {PACING.find((pace) => pace.id === pacing)?.name} ·{' '}
                    {voice === 'none' ? 'no voice' : VOICES.find(([id]) => id === voice)?.[1]?.split(' · ')[0]}
                    {music ? ' · score' : ''}
                  </em>
                </span>
                <ChevronDown size={13} className="chev" />
              </button>

              {advancedOpen && (
                <div className="mf-cinema-advanced">
                  <section className="mf-cinema-row">
                    <div>
                      <span className="mf-cinema-label">FRAME</span>
                      <div className="mf-seg">
                        {ASPECTS.map((aspect) => (
                          <button
                            key={aspect.id}
                            className={aspectId === aspect.id ? 'active' : ''}
                            onClick={() => setAspectId(aspect.id)}
                          >
                            {aspect.id}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <span className="mf-cinema-label">CUT</span>
                      <div className="mf-seg">
                        {PACING.map((pace) => (
                          <button
                            key={pace.id}
                            className={pacing === pace.id ? 'active' : ''}
                            onClick={() => setPacing(pace.id)}
                            title={pace.blurb}
                          >
                            {pace.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  </section>

                  <section>
                    <span className="mf-cinema-label">VOICE</span>
                    <select value={voice} onChange={(event) => setVoice(event.target.value)}>
                      {VOICES.map(([id, label]) => (
                        <option key={id} value={id}>
                          {label}
                        </option>
                      ))}
                    </select>
                    <div className="mf-toggles">
                      <label>
                        <input type="checkbox" checked={music} onChange={(event) => setMusic(event.target.checked)} />
                        <span>
                          <Music size={12} /> Score
                        </span>
                      </label>
                      <label>
                        <input type="checkbox" checked={captions} onChange={(event) => setCaptions(event.target.checked)} />
                        <span>
                          <Type size={12} /> Captions
                        </span>
                      </label>
                    </div>
                  </section>

                  <section>
                    <span className="mf-cinema-label">
                      <Settings2 size={12} /> EXPORT
                    </span>
                    <div className="mf-seg">
                      {QUALITY.map((quality) => (
                        <button
                          key={quality.id}
                          className={qualityId === quality.id ? 'active' : ''}
                          onClick={() => setQualityId(quality.id)}
                        >
                          {quality.name}
                        </button>
                      ))}
                    </div>
                    <div className="mf-seg mf-seg-fps">
                      {[30, 60].map((rate) => (
                        <button
                          key={rate}
                          className={fps === rate ? 'active' : ''}
                          onClick={() => setFps(rate)}
                          title="Frame rate for the downloaded film"
                        >
                          {rate} fps
                        </button>
                      ))}
                    </div>
                    <p>
                      Rendered in this tab, not on a paid service: no generation credits. Export
                      runs in real time; 60 fps is smoother but takes longer.
                    </p>
                  </section>
                </div>
              )}

              <div className="mf-cinema-build">
                <button onClick={build} disabled={status === 'building'} className="primary">
                  {status === 'building' ? <Loader2 size={14} className="mf-spin" /> : <Wand2 size={14} />}
                  {plan ? 'Rebuild film' : 'Build the film'}
                </button>
                {plan && (
                  <button onClick={rerecord} disabled={status === 'building' || !audioStale} title="Re-record narration for the current cut">
                    <RefreshCw size={13} /> Re-record voice
                  </button>
                )}
              </div>

              {(status === 'building' || status === 'preview') && (
                <div className="mf-cinema-progress">
                  <div className="bar">
                    <span style={{ width: `${Math.round(progress * 100)}%` }} />
                  </div>
                  <p>{stage}</p>
                </div>
              )}
              {error && (
                <div className="mf-cinema-error" role="alert">
                  <AlertTriangle size={13} />
                  {error}
                </div>
              )}
              {narrationErrors.length > 0 && (
                <div className="mf-cinema-warn">
                  <AlertTriangle size={12} />
                  Voice failed for {narrationErrors.length} scene{narrationErrors.length === 1 ? '' : 's'}. The score-only cut is still valid.
                </div>
              )}
            </aside>

            {/* Center: stage */}
            <main className="mf-cinema-stage">
              <div className={`mf-cinema-frame ${aspectId === '9:16' ? 'vertical' : ''}`}>
                <canvas ref={canvasRef} aria-label="Film preview" />
                {!plan && (
                  <div className="mf-cinema-empty">
                    <span className="mf-cinema-empty-icon">
                      <Clapperboard size={28} />
                    </span>
                    <h3>Cut a film from the actual repository.</h3>
                    <p>
                      Architecture, real code, the build plan, the retrieval map and a closing card.
                      Directed from the snapshot; nothing about the code is invented.
                    </p>
                    <button onClick={build} className="primary">
                      <Wand2 size={14} /> Build the film
                    </button>
                  </div>
                )}
                {plan && (
                  <button className="mf-cinema-play" onClick={togglePlay} aria-label={playing ? 'Pause film' : 'Play film'}>
                    {playing ? <Pause size={22} /> : <Play size={22} />}
                  </button>
                )}
              </div>

              <div className="mf-cinema-transport">
                <button onClick={() => stepScene(-1)} disabled={!plan} aria-label="Previous scene">
                  <ChevronLeft size={15} />
                </button>
                <button onClick={togglePlay} disabled={!plan} aria-label={playing ? 'Pause' : 'Play'} className="play">
                  {playing ? <Pause size={15} /> : <Play size={15} />}
                </button>
                <button onClick={() => stepScene(1)} disabled={!plan} aria-label="Next scene">
                  <ChevronRight size={15} />
                </button>
                <span className="time">
                  {timeLabel(time)} <em>/ {timeLabel(duration)}</em>
                </span>
                <input
                  aria-label="Seek film"
                  type="range"
                  min={0}
                  max={Math.max(0.1, duration)}
                  step={0.05}
                  value={Math.min(time, duration)}
                  onChange={(event) => seek(Number(event.target.value))}
                  disabled={!plan}
                />
                <span className="mf-cinema-scene-name">{currentScene?.title || 'No cut yet'}</span>
              </div>

              {plan && (
                <div className="mf-cinema-timeline">
                  {plan.scenes.map((scene, index) => (
                    <button
                      key={scene.id}
                      className={currentScene?.id === scene.id ? 'active' : ''}
                      style={{ flexGrow: scene.seconds }}
                      data-start={scene.start}
                      data-kind={scene.kind}
                      data-title={scene.title}
                      onClick={() => {
                        seek(scene.start + 0.65);
                        setSelectedScene(index);
                      }}
                      title={`${scene.title} · ${sceneSeconds(scene)}s`}
                    >
                      <span>{String(index + 1).padStart(2, '0')}</span>
                      <em>{scene.title}</em>
                    </button>
                  ))}
                </div>
              )}

              <div className="mf-cinema-stage-foot">
                <span>
                  <Clock size={11} /> {plan ? `${plan.scenes.length} scenes · ${timeLabel(duration)}` : 'Waiting for a cut'}
                </span>
                <span>{selectedStyle.name} · {aspectId} · {voice === 'none' ? 'no voice' : VOICES.find(([id]) => id === voice)?.[1]}</span>
                {audioBuffer && (
                  <button onClick={downloadAudio}>
                    <Download size={11} /> WAV
                  </button>
                )}
              </div>

              {exportState.status === 'done' && exportState.blob && (
                <div className="mf-cinema-export">
                  <Check size={14} />
                  <div>
                    <strong>Export ready</strong>
                    <span>
                      {(exportState.blob.size / 1_000_000).toFixed(1)} MB · {exportState.extension.toUpperCase()}
                      {!audioBuffer && ' · silent (record voice first for sound)'}
                    </span>
                  </div>
                  <button onClick={downloadExport}>
                    <Download size={13} /> Download
                  </button>
                </div>
              )}
              {exportState.status === 'error' && (
                <div className="mf-cinema-warn">
                  <AlertTriangle size={12} /> Export failed. Try WebM/720p, or keep this tab focused.
                </div>
              )}
            </main>

            {/* Right: storyboard, only once there is a cut to show. */}
            {plan && (
            <aside className="mf-cinema-storyboard" ref={sceneListRef}>
              <div className="mf-storyboard-head">
                <span className="mf-cinema-label">
                  <Scissors size={12} /> STORYBOARD
                </span>
                <em>{plan ? `${plan.scenes.length} shots` : 'not cut'}</em>
              </div>
              {!plan ? (
                <div className="mf-storyboard-empty">
                  <p>Your shot list appears here. Each shot is a real part of the snapshot.</p>
                </div>
              ) : (
                <ol>
                  {plan.scenes.map((scene, index) => (
                    <li key={scene.id} className={selectedScene === index ? 'active' : ''}>
                      <button className="shot" onClick={() => { seek(scene.start + 0.65); setSelectedScene(index); }}>
                        <span className="thumb">
                          {thumbs[index] ? <img src={thumbs[index]} alt="" /> : <span className="placeholder" />}
                          <em>{String(index + 1).padStart(2, '0')}</em>
                        </span>
                        <span className="body">
                          <strong>{scene.title}</strong>
                          <small>
                            {scene.kind} · {sceneSeconds(scene)}s
                          </small>
                          <p>{scene.narration}</p>
                        </span>
                      </button>
                      {selectedScene === index && (
                        <div className="mf-shot-editor">
                          <label>
                            Narration
                            <textarea
                              value={scene.narration}
                              onChange={(event) => updateScene(index, { narration: event.target.value, caption: event.target.value.slice(0, 110) })}
                            />
                          </label>
                          <label className="duration">
                            Seconds
                            <input
                              type="number"
                              min={1.2}
                              max={30}
                              step={0.2}
                              value={sceneSeconds(scene)}
                              onChange={(event) => updateScene(index, { seconds: Number(event.target.value) })}
                            />
                          </label>
                          {audioStale && <p className="stale">Voice is out of date for this cut. Use “Re-record voice”.</p>}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              {plan && (
                <div className="mf-storyboard-foot">
                  <span>
                    <Film size={11} /> {styleById(styleId).name}
                  </span>
                  <button onClick={rebuildPicture} title="Re-plan the film from the same footage">
                    <RefreshCw size={11} /> Re-cut
                  </button>
                </div>
              )}
            </aside>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ── AI clip studio ─────────────────────────────────────────────────────── */
function ClipStudio({ aiPrompt, setAiPrompt, aiStatus, aiStage, aiProgress, aiJob, aiError, aiElapsed, generateClip }) {
  const downloadUrl = aiJob ? `${API_BASE}/video/download/${aiJob}` : '';
  const [copied, setCopied] = useState(false);
  return (
    <div className="mf-clip-studio">
      <div className="mf-clip-copy">
        <span className="mf-eyebrow">SECONDARY · CONCEPT PLATE</span>
        <h3>A short neural clip, honestly labelled.</h3>
        <p>
          This is the publisher's shared text-to-video demo. It produces a short silent clip from
          the prompt alone. It never sees the repository, so it cannot show how your code works.
          Use it as a title plate or abstract B-roll — not as evidence.
        </p>
        <label>
          Visual prompt
          <textarea
            value={aiPrompt}
            onChange={(event) => setAiPrompt(event.target.value)}
            maxLength={900}
            placeholder="Describe only the visual. Do not paste private source or secrets."
          />
        </label>
        <div className="mf-clip-presets">
          {AI_PRESETS.map((preset, index) => (
            <button key={preset} onClick={() => setAiPrompt(preset)}>
              Preset {index + 1}
            </button>
          ))}
        </div>
        <button className="mf-clip-generate" onClick={generateClip} disabled={aiStatus === 'running'}>
          {aiStatus === 'running' ? <Loader2 size={15} className="mf-spin" /> : <Wand2 size={15} />}
          {aiStatus === 'running' ? `Generating · ${timeLabel(aiElapsed)}` : 'Generate clip'}
        </button>
        {aiStatus === 'running' && (
          <div className="mf-cinema-progress">
            <div className="bar">
              <span style={{ width: `${Math.max(4, Math.round(aiProgress * 100))}%` }} />
            </div>
            <p>{aiStage || 'Waiting for the shared demo…'}</p>
          </div>
        )}
        {aiError && (
          <div className="mf-cinema-error" role="alert">
            <AlertTriangle size={13} /> {aiError}
          </div>
        )}
        <p className="mf-clip-fine">
          Free shared queues can fail or disappear. No paid fallback. Generated footage is
          illustrative and temporary. Only the visual prompt is sent to the demo; no repository or
          account token.
        </p>
      </div>
      <div className="mf-clip-preview">
        {aiStatus === 'done' && downloadUrl ? (
          <>
            <video src={downloadUrl} controls playsInline aria-label="Generated AI visual clip" />
            <div className="mf-clip-actions">
              <a href={downloadUrl} download="mindflow-concept-plate.mp4">
                <Download size={13} /> Download MP4
              </a>
              <button
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(downloadUrl);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 1400);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {copied ? <Check size={13} /> : null} {copied ? 'Link copied' : 'Copy link'}
              </button>
            </div>
            <p className="mf-clip-fine">
              Short, silent, and generated from the prompt alone. The source film is the part that
              actually explains the repository.
            </p>
          </>
        ) : (
          <div className="mf-clip-placeholder">
            <span>
              <Video size={30} />
            </span>
            <h4>Concept plate</h4>
            <p>Prompt → short clip. Nothing about the code is inferred from it.</p>
            {aiJob && aiStatus === 'running' && <code>{aiJob.slice(0, 8)} · {aiStage}</code>}
          </div>
        )}
      </div>
    </div>
  );
}
