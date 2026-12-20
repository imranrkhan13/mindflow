import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Clapperboard,
  Download,
  Eye,
  Film,
  Loader2,
  MousePointerClick,
  Music,
  Pause,
  Play,
  RefreshCw,
  Settings2,
  Sparkles,
  Type,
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
  filmBeats,
  planStoryboard,
  styleById,
} from '../lib/cinema.js';
import { activityLabel } from '../lib/activity.js';
import { formatCount, sourceMeasure } from '../lib/repoModel.js';

const VOICES = [
  ['friendly', 'Heart · warm and natural'],
  ['narrator', 'Michael · clear narrator'],
  ['calm', 'Emma · calm British'],
];

function timeLabel(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const rest = Math.floor(value % 60);
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

/** Stable identity for the current activity so streaming chat deltas do not
 *  trigger rebuild after rebuild. */
function activitySignature(activity) {
  if (!activity || activity.kind === 'overview') return 'overview';
  if (activity.kind === 'review') return `review:${activity.url || ''}`;
  if (activity.kind === 'file') return `file:${activity.path || ''}`;
  return `chat:${activity.tab || 'ask'}:${activity.at || 0}:${activity.question || ''}`;
}

/* ── Launcher (shown inline in the Video tab) ───────────────────────────── */
export function VideoLauncher({ model, activity, onOpen }) {
  const measure = sourceMeasure(model.stats);
  const label = activityLabel(activity);
  const isOverview = !activity || activity.kind === 'overview';
  return (
    <div className="mf-video-launcher">
      <div className="mf-video-hero">
        <div className="mf-video-hero-copy">
          <span className="mf-eyebrow">MIND FLOW PICTURES</span>
          <h2>
            {isOverview ? (
              <>
                A film about how
                <br />
                <span>{model.repoName}</span> works
              </>
            ) : (
              <>
                A film about
                <br />
                <span>{label}</span>
              </>
            )}
          </h2>
          <p>
            {isOverview
              ? 'No recent activity yet, so the film gives a high-level overview of the repository: its shape, key files and how they connect.'
              : 'Auto-cut from what you just did, pinned to the actual snapshot and source lines. Fully client-rendered, with no generation credits.'}
          </p>
          <div className="mf-video-hero-actions">
            <button className="primary" onClick={() => onOpen?.()}>
              <Clapperboard size={15} /> Open the film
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
            <span>
              {measure.formatted} {measure.label}
            </span>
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
          [Sparkles, 'Recent activity', 'Your latest chat, PR review or file — or a full-repo overview.'],
          [Film, 'Cartoon explainer', 'Flat mid-century print, ink outlines, a cartoon guide and live source frames.'],
          [Music, 'Voice + score', 'Kokoro narration mixed with a browser-synthesized chill bed.'],
          [Download, 'Real export', 'MP4 where supported, WebM otherwise. No paid generation credits.'],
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
    </div>
  );
}

/* ── Studio ─────────────────────────────────────────────────────────────── */
export default function VideoStudio({
  project,
  projectId,
  model,
  api,
  activity = null,
  autoOpen = false,
  openKey = 0,
  onClose,
}) {
  const [open, setOpen] = useState(autoOpen);
  const [styleId, setStyleId] = useState('toon');
  const [aspectId, setAspectId] = useState('16:9');
  const [qualityId, setQualityId] = useState('1080');
  const [fps, setFps] = useState(30);
  const [pacing, setPacing] = useState('standard');
  const [voice, setVoice] = useState('friendly');
  const [music, setMusic] = useState(true);
  const [captions, setCaptions] = useState(true);
  const [plan, setPlan] = useState(null);
  const [audioBuffer, setAudioBuffer] = useState(null);
  const [status, setStatus] = useState('idle');
  const [stage, setStage] = useState('');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [exportState, setExportState] = useState({ status: 'idle', ratio: 0, blob: null, mime: '', extension: '' });
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [activeBeat, setActiveBeat] = useState(null);
  const [canvasBox, setCanvasBox] = useState(null);

  const canvasRef = useRef(null);
  const frameRef = useRef(null);
  const playerRef = useRef(null);
  const abortRef = useRef(null);
  const footageRef = useRef(null);
  const lastAuto = useRef('');

  const style = useMemo(() => styleById(styleId), [styleId]);
  const signature = activitySignature(activity);
  const label = activityLabel(activity);
  const duration = plan?.duration || 0;
  const currentScene = useMemo(() => {
    if (!plan) return null;
    const index = plan.scenes.findIndex((scene, i) => {
      const next = plan.scenes[i + 1];
      return time >= scene.start && (!next || time < next.start);
    });
    return plan.scenes[index < 0 ? plan.scenes.length - 1 : index] || null;
  }, [plan, time]);
  const currentLocal = currentScene
    ? Math.max(0, Math.min(1, (time - currentScene.start) / Math.max(0.001, currentScene.seconds)))
    : 0;
  const beats = useMemo(
    () => (plan && currentScene ? filmBeats(plan, currentScene, aspectId) : []),
    [plan, currentScene, aspectId],
  );
  const beatLinks = useMemo(() => {
    const map = new Map();
    if (plan) plan.scenes.forEach((scene) => map.set(scene.id, scene));
    return map;
  }, [plan]);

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

  // Keep the overlay layer pinned to the actual canvas box inside the frame,
  // so probe markers land on the same normalized points the film draws.
  useEffect(() => {
    if (!open || !plan) {
      setCanvasBox(null);
      return undefined;
    }
    const frame = frameRef.current;
    const canvas = canvasRef.current;
    if (!frame || !canvas) return undefined;
    const measure = () => {
      const frameRect = frame.getBoundingClientRect();
      const canvasRect = canvas.getBoundingClientRect();
      if (!canvasRect.width || !canvasRect.height) return;
      const next = {
        left: canvasRect.left - frameRect.left,
        top: canvasRect.top - frameRect.top,
        width: canvasRect.width,
        height: canvasRect.height,
      };
      setCanvasBox((prev) =>
        prev &&
        Math.abs(prev.left - next.left) < 0.5 &&
        Math.abs(prev.top - next.top) < 0.5 &&
        Math.abs(prev.width - next.width) < 0.5 &&
        Math.abs(prev.height - next.height) < 0.5
          ? prev
          : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(frame);
    observer.observe(canvas);
    const raf = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [open, plan, aspectId, styleId]);

  useEffect(() => {
    setActiveBeat(null);
  }, [currentScene?.id]);

  useEffect(() => {
    if (autoOpen && openKey > 0) setOpen(true);
  }, [autoOpen, openKey]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') close();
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
    setStatus('idle');
    setStage('');
    setProgress(0);
    setError('');
    setTime(0);
    setActiveBeat(null);
    setExportState({ status: 'idle', ratio: 0, blob: null, mime: '', extension: '' });
  }

  async function build() {
    if (status === 'building') return;
    resetBuild();
    abortRef.current = new AbortController();
    setStatus('building');
    setStage(label === 'Repository overview' ? 'Reading the repository shape' : `Reading ${label.toLowerCase()}`);
    setProgress(0.06);
    try {
      const collected = await collectFootage({
        project,
        model,
        projectId,
        api,
        activity,
        sources: activity?.sources || [],
        question: activity?.question || '',
        tourLimit: pacing === 'short' ? 2 : pacing === 'long' ? 5 : 3,
      });
      if (abortRef.current?.signal.aborted) return;
      footageRef.current = collected;
      setProgress(0.2);
      setStage('Cutting the storyboard');
      const planned = planStoryboard(collected, {
        pacing,
        activity,
        seed: 19,
        style: styleId,
        targetSeconds: PACING.find((item) => item.id === pacing)?.seconds,
      });
      if (abortRef.current?.signal.aborted) return;
      setProgress(0.26);
      setStage('Recording narration…');

      // The picture is only presented once every scene has a real voice track.
      // A silent or partly narrated cut is never shown as the film.
      const sound = await buildSoundtrack({
        plan: planned,
        style,
        voice,
        music,
        signal: abortRef.current.signal,
        onProgress: (update) => {
          if (update.phase === 'voice') {
            setProgress(0.26 + (update.done / Math.max(1, update.total)) * 0.62);
            setStage(update.label);
          } else {
            setProgress(0.94);
            setStage(update.label);
          }
        },
      });
      if (abortRef.current?.signal.aborted) return;
      if (!sound.usedVoice || !sound.buffer) {
        throw new Error('Narration did not record, so the film was not presented.');
      }
      setAudioBuffer(sound.buffer);
      setPlan(sound.plan);
      setStatus('ready');
      setProgress(1);
      setStage('Film ready — voice and score');
    } catch (err) {
      if (err.name === 'AbortError') return;
      setPlan(null);
      setAudioBuffer(null);
      setStatus('error');
      setError(err.message || 'The film could not be built.');
      setStage('');
    }
  }

  // Open Video -> immediately generate the film for the latest activity, or
  // the full-repository overview when there is none.
  useEffect(() => {
    if (!open) return;
    const key = `${openKey}:${signature}`;
    if (lastAuto.current === key) return;
    lastAuto.current = key;
    build();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, openKey, signature]);

  function rebuild() {
    lastAuto.current = `${openKey}:${signature}`;
    build();
  }

  function togglePlay() {
    const player = playerRef.current;
    if (!player) return;
    if (playing) {
      player.pause();
      setPlaying(false);
    } else {
      setActiveBeat(null);
      player.play(time >= duration - 0.05 ? 0 : time);
      setPlaying(true);
    }
  }

  function seek(value) {
    const player = playerRef.current;
    if (!player) return;
    setActiveBeat(null);
    player.seek(value);
    setTime(value);
  }

  function playFrom(value) {
    const player = playerRef.current;
    if (!player) return;
    const at = Math.max(0, Math.min(duration, value));
    setActiveBeat(null);
    player.pause();
    player.seek(at);
    setTime(at);
    player.play(at);
    setPlaying(true);
  }

  function goToScene(sceneId) {
    if (!plan) return;
    const scene = plan.scenes.find((item) => item.id === sceneId);
    if (!scene) return;
    playFrom(scene.start + Math.min(0.3, scene.seconds * 0.15));
  }

  function openBeat(beat) {
    const player = playerRef.current;
    if (!player || !plan) return;
    if (beat.replay) {
      playFrom(0);
      return;
    }
    const scene = plan.scenes.find((item) => item.id === beat.sceneId) || currentScene;
    const at = scene ? scene.start + scene.seconds * Math.max(0.02, Math.min(0.94, beat.local)) : time;
    player.pause();
    player.seek(at);
    setTime(at);
    setPlaying(false);
    setActiveBeat(beat);
  }

  function resumeBeat(beat) {
    const scene = plan?.scenes.find((item) => item.id === beat.sceneId) || currentScene;
    if (!scene) return;
    playFrom(scene.start + scene.seconds * Math.max(0.02, Math.min(0.94, beat.local)));
  }

  function sceneTitle(sceneId) {
    return beatLinks.get(sceneId)?.title || 'Next scene';
  }

  function stepScene(direction) {
    if (!plan) return;
    const index = currentScene ? plan.scenes.findIndex((scene) => scene.id === currentScene.id) : 0;
    const next = Math.max(0, Math.min(plan.scenes.length - 1, index + direction));
    seek(plan.scenes[next].start + 0.25);
  }

  async function downloadVideo() {
    if (!plan || !audioBuffer || exportState.status === 'exporting') return;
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
    } catch (err) {
      if (err.name !== 'AbortError') {
        setExportState({ status: 'error', ratio: 0, blob: null, mime: '', extension: '' });
        setError(err.message || 'Export failed.');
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
    downloadBlob(audioBufferToWav(audioBuffer), `${model.repoName.replace(/[^\w-]+/g, '-')}-soundtrack.wav`);
  }

  function downloadExport() {
    if (!exportState.blob) return;
    downloadBlob(exportState.blob, `${model.repoName.replace(/[^\w-]+/g, '-')}-film.${exportState.extension}`);
  }

  const building = status === 'building';

  if (!open) {
    return (
      <VideoLauncher
        model={model}
        activity={activity}
        onOpen={() => {
          lastAuto.current = '';
          setOpen(true);
        }}
      />
    );
  }

  return (
    <div className="mf-cinema-overlay" role="dialog" aria-modal="true" aria-label="Source film studio">
      <div className="mf-cinema-shell mf-cinema-simple">
        <header className="mf-cinema-top">
          <div className="mf-cinema-brand">
            <span className="mf-cinema-mark">
              <Clapperboard size={16} />
            </span>
            <div>
              <span className="mf-eyebrow">MIND FLOW PICTURES</span>
              <h2>{model.repoName}</h2>
            </div>
            <span className="mf-cinema-source">
              <Sparkles size={11} /> {label}
            </span>
          </div>
          <div className="mf-cinema-top-actions">
            <button
              className="primary"
              onClick={downloadVideo}
              disabled={!plan || !audioBuffer || exportState.status === 'exporting' || building}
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
            <button onClick={close} aria-label="Close studio">
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="mf-cinema-stage mf-cinema-stage-wide">
          <div
            ref={frameRef}
            className={`mf-cinema-frame ${aspectId === '9:16' ? 'vertical' : ''} ${aspectId === '21:9' ? 'scope' : ''}`}
          >
            <canvas ref={canvasRef} aria-label="Film preview" />
            {!plan && (
              <div className="mf-cinema-empty">
                {status === 'error' ? (
                  <>
                    <AlertTriangle size={26} />
                    <h3>The film could not be built.</h3>
                    <p>{error}</p>
                    <button onClick={rebuild}>
                      <RefreshCw size={14} /> Try again
                    </button>
                  </>
                ) : (
                  <>
                    <Loader2 size={26} className="mf-spin" />
                    <h3>{building ? 'Cutting your film' : 'Your film is next'}</h3>
                    <p>{stage || 'Reading the real snapshot and building the storyboard…'}</p>
                    <div className="mf-cinema-progress mf-cinema-progress-stage">
                      <div className="bar">
                        <span style={{ width: `${Math.round(progress * 100)}%` }} />
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
            {plan && currentScene && canvasBox && beats.length > 0 && (
              <div
                className="mf-cinema-probes"
                style={{
                  left: canvasBox.left,
                  top: canvasBox.top,
                  width: canvasBox.width,
                  height: canvasBox.height,
                }}
                aria-label="Interactive probes"
              >
                {beats.map((beat, index) => {
                  const active = activeBeat?.id === beat.id;
                  const passed = currentLocal >= beat.local;
                  return (
                    <button
                      key={beat.id}
                      type="button"
                      className={`mf-cinema-probe ${active ? 'active' : ''} ${passed ? 'passed' : ''}`}
                      style={{ left: `${beat.x * 100}%`, top: `${beat.y * 100}%` }}
                      onClick={() => openBeat(beat)}
                      aria-label={`Inspect ${beat.label}: ${beat.title}`}
                      title={`${beat.label} — ${beat.title}`}
                    >
                      <span>{index + 1}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {plan && (
              <button className="mf-cinema-play" onClick={togglePlay} aria-label={playing ? 'Pause film' : 'Play film'}>
                {playing ? <Pause size={22} /> : <Play size={22} />}
              </button>
            )}
            {plan && activeBeat && (
              <aside className="mf-cinema-inspector" role="dialog" aria-label={`Inspect ${activeBeat.label}`}>
                <header>
                  <span className="mf-cinema-inspector-kicker">
                    <Eye size={11} /> {currentScene?.kicker || 'EVIDENCE'} · {activeBeat.label}
                  </span>
                  <button type="button" onClick={() => setActiveBeat(null)} aria-label="Close inspector">
                    <X size={14} />
                  </button>
                </header>
                <h3>{activeBeat.title}</h3>
                {activeBeat.detail && <p>{activeBeat.detail}</p>}
                {activeBeat.bullets.length > 0 && (
                  <ul>
                    {activeBeat.bullets.map((bullet, index) => (
                      <li key={`${index}-${bullet}`}>{bullet}</li>
                    ))}
                  </ul>
                )}
                <div className="mf-cinema-inspector-actions">
                  {activeBeat.replay ? (
                    <button type="button" className="primary" onClick={() => openBeat(activeBeat)}>
                      <Play size={12} /> Replay film
                    </button>
                  ) : (
                    <button type="button" className="primary" onClick={() => resumeBeat(activeBeat)}>
                      <Play size={12} /> Play from here
                    </button>
                  )}
                  {activeBeat.jumpSceneId && (
                    <button type="button" onClick={() => goToScene(activeBeat.jumpSceneId)}>
                      <Film size={12} /> {sceneTitle(activeBeat.jumpSceneId)}
                    </button>
                  )}
                  {activeBeat.links.map((link) => (
                    <button key={`${link.sceneId}-${link.label}`} type="button" onClick={() => goToScene(link.sceneId)}>
                      <ChevronRight size={12} /> {link.label}
                    </button>
                  ))}
                </div>
              </aside>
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
            <span className="mf-cinema-scene-name">{currentScene?.title || (building ? 'Building…' : 'No cut yet')}</span>
          </div>

          {plan && (
            <div className="mf-cinema-timeline">
              {plan.scenes.map((scene, index) => (
                <button
                  key={scene.id}
                  className={currentScene?.id === scene.id ? 'active' : ''}
                  style={{ flexGrow: scene.seconds }}
                  data-kind={scene.kind}
                  data-title={scene.title}
                  onClick={() => seek(scene.start + 0.25)}
                  title={`${scene.title} · ${Math.round(scene.seconds * 10) / 10}s`}
                >
                  <span>{String(index + 1).padStart(2, '0')}</span>
                  <em>{scene.title}</em>
                </button>
              ))}
            </div>
          )}

          {plan && currentScene && beats.length > 0 && (
            <div className="mf-cinema-beats" aria-label="Interactive beats in this scene">
              <span className="mf-cinema-beats-label">
                <MousePointerClick size={11} /> IN THIS SCENE
              </span>
              {beats.map((beat, index) => (
                <button
                  key={beat.id}
                  type="button"
                  className={activeBeat?.id === beat.id ? 'active' : ''}
                  onClick={() => openBeat(beat)}
                  title={`${beat.label} — ${beat.title}`}
                >
                  <i>{index + 1}</i>
                  <span>{beat.label}</span>
                </button>
              ))}
            </div>
          )}

          <div className="mf-cinema-toolbar">
            <label className="mf-cinema-look">
              <span>LOOK</span>
              <select value={styleId} onChange={(event) => setStyleId(event.target.value)} aria-label="Film look">
                {FILM_STYLES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className={`mf-cinema-more ${optionsOpen ? 'open' : ''}`}
              onClick={() => setOptionsOpen((value) => !value)}
              aria-expanded={optionsOpen}
            >
              <Settings2 size={12} />
              <span>
                More options
                <em>
                  {aspectId} · {PACING.find((pace) => pace.id === pacing)?.name} ·{' '}
                  {VOICES.find(([id]) => id === voice)?.[1]?.split(' · ')[0]}
                  {music ? ' · score' : ''}
                </em>
              </span>
              <ChevronDown size={13} className="chev" />
            </button>
            <button className="mf-cinema-rebuild" onClick={rebuild} disabled={building} title="Regenerate the film for the latest activity">
              {building ? <Loader2 size={12} className="mf-spin" /> : <RefreshCw size={12} />}
              Rebuild
            </button>
            {audioBuffer && (
              <button className="mf-cinema-wav" onClick={downloadAudio} title="Download the narration + score as WAV">
                <Download size={11} /> WAV
              </button>
            )}
          </div>

          {optionsOpen && (
            <div className="mf-cinema-advanced mf-cinema-advanced-wide">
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
                <div>
                  <span className="mf-cinema-label">VOICE</span>
                  <select value={voice} onChange={(event) => setVoice(event.target.value)}>
                    {VOICES.map(([id, voiceLabel]) => (
                      <option key={id} value={id}>
                        {voiceLabel}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="mf-cinema-label">EXPORT</span>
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
                </div>
              </section>
              <div className="mf-toggles">
                <label>
                  <input type="checkbox" checked={music} onChange={(event) => setMusic(event.target.checked)} />
                  <span>
                    <Music size={12} /> Chill score
                  </span>
                </label>
                <label>
                  <input type="checkbox" checked={captions} onChange={(event) => setCaptions(event.target.checked)} />
                  <span>
                    <Type size={12} /> Captions
                  </span>
                </label>
              </div>
              <p className="mf-cinema-fine">
                Every frame renders in this tab: no generation credits. Style, frame and captions update
                live; use Rebuild after changing cut, voice or score. The film only appears once every
                scene has real narration. Export runs in real time.
              </p>
            </div>
          )}

          {plan && status === 'ready' && (
            <div className="mf-cinema-stage-foot">
              <span>
                <Clock size={11} /> {plan.scenes.length} scenes · {timeLabel(duration)}
              </span>
              <span>
                {style.name} · {aspectId} · {VOICES.find(([id]) => id === voice)?.[1]}
              </span>
              <span>
                <MousePointerClick size={11} /> Click a numbered probe to inspect the evidence
              </span>
              {error && (
                <span className="mf-cinema-inline-error">
                  <AlertTriangle size={11} /> {error}
                </span>
              )}
            </div>
          )}

          {exportState.status === 'done' && exportState.blob && (
            <div className="mf-cinema-export">
              <Check size={14} />
              <div>
                <strong>Export ready</strong>
                <span>
                  {(exportState.blob.size / 1_000_000).toFixed(1)} MB · {exportState.extension.toUpperCase()}
                </span>
              </div>
              <button onClick={downloadExport}>
                <Download size={13} /> Download
              </button>
            </div>
          )}
          {exportState.status === 'error' && (
            <div className="mf-cinema-warn">
              <AlertTriangle size={12} /> Export failed. Try 720p or keep this tab focused.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
