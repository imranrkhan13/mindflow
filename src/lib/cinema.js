/**
 * A client-side cinematic renderer for source-grounded repository films.
 *
 * The remote backend can generate a short AI clip, but it does not know the
 * repository. This module turns the snapshot the app already has (files, line
 * counts, directory clusters, retrieved evidence and real source excerpts)
 * into a directed short film: storyboard, camera moves, kinetic typography,
 * code close-ups, a retrieval map, narration from the existing Kokoro voice,
 * a synthesized ambient bed and a real downloadable video file.
 *
 * It is deliberately dependency-free: Canvas 2D for picture, Web Audio for the
 * soundtrack, MediaRecorder for the container. No repository text leaves the
 * browser except the short narration lines sent to the same voice endpoint the
 * rest of the app already uses.
 */

import { buildRepoModel, fileKind, fileMeasure, formatCount, kindLabel, languageMeta, pickFilesForPrompt, roleFor, sourceMeasure } from './repoModel.js';
import { requestNarration } from './narration.js';
import { keyPoints, prLabelFromUrl, stripMarkdown, trimClause } from './activity.js';

// Captions use Brigade Grotesque when the font is available on the machine
// (or licensed and installed); Bricolage Grotesque is the loaded grotesque
// fallback so the cut never drops to a default browser serif.
export const CAPTION_FONT = '"Brigade Grotesque", "Bricolage Grotesque", "Helvetica Neue", Arial, sans-serif';
const DISPLAY_FONT = '"Brigade Grotesque", "Bricolage Grotesque", sans-serif';

const TAU = Math.PI * 2;
const clamp = (v, min = 0, max = 1) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp(t), 3);
const easeInOutCubic = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutQuart = (t) => 1 - Math.pow(1 - clamp(t), 4);
const smoothstep = (t) => {
  const x = clamp(t);
  return x * x * (3 - 2 * x);
};

function seeded(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function hashString(value = '') {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/* ── Styles ─────────────────────────────────────────────────────────────── */
export const FILM_STYLES = [
  {
    id: 'copper',
    name: 'Cinematic Copper',
    blurb: 'Warm film, slow push-ins, copper light',
    dark: true,
    bg: '#0b0908',
    bg2: '#1b120d',
    ink: '#f7efe5',
    muted: '#b5a08d',
    accent: '#e08b51',
    accent2: '#f5c98c',
    line: 'rgba(255,255,255,0.10)',
    panel: 'rgba(20,14,11,0.78)',
    codeText: '#e9ddd0',
    grain: 0.10,
    vignette: 0.72,
    letterbox: true,
    display: DISPLAY_FONT,
    mono: '"JetBrains Mono", monospace',
  },
  {
    id: 'noir',
    name: 'Neo Noir',
    blurb: 'High-contrast monochrome, hard light',
    dark: true,
    bg: '#070707',
    bg2: '#191919',
    ink: '#f4f1ea',
    muted: '#a9a49c',
    accent: '#e7d8b8',
    accent2: '#ffffff',
    line: 'rgba(255,255,255,0.14)',
    panel: 'rgba(14,14,14,0.82)',
    codeText: '#eeeae2',
    grain: 0.13,
    vignette: 0.85,
    letterbox: true,
    display: DISPLAY_FONT,
    mono: '"JetBrains Mono", monospace',
  },
  {
    id: 'blueprint',
    name: 'Blueprint',
    blurb: 'Technical drawing, cyan grid, measured',
    dark: true,
    bg: '#06121c',
    bg2: '#0d2233',
    ink: '#e7f4fb',
    muted: '#8fb2c4',
    accent: '#66d4f0',
    accent2: '#b9ecff',
    line: 'rgba(102,212,240,0.16)',
    panel: 'rgba(8,26,38,0.78)',
    codeText: '#d8ebf4',
    grain: 0.05,
    vignette: 0.55,
    letterbox: false,
    grid: true,
    display: DISPLAY_FONT,
    mono: '"JetBrains Mono", monospace',
  },
  {
    id: 'neon',
    name: 'Neon Night',
    blurb: 'Magenta and cyan glow, fast energy',
    dark: true,
    bg: '#09050f',
    bg2: '#1b0b2a',
    ink: '#fbf0ff',
    muted: '#b9a4c9',
    accent: '#ff5bb0',
    accent2: '#54e8ff',
    line: 'rgba(255,255,255,0.12)',
    panel: 'rgba(18,8,28,0.76)',
    codeText: '#f3e6fb',
    grain: 0.06,
    vignette: 0.62,
    letterbox: true,
    glow: true,
    display: DISPLAY_FONT,
    mono: '"JetBrains Mono", monospace',
  },
  {
    id: 'editorial',
    name: 'Editorial Paper',
    blurb: 'Swiss grid, ink on warm paper',
    dark: false,
    bg: '#f4efe7',
    bg2: '#e9e0d3',
    ink: '#1d1a17',
    muted: '#6f6459',
    accent: '#b5451f',
    accent2: '#8b5034',
    line: 'rgba(29,26,23,0.14)',
    panel: 'rgba(255,252,247,0.92)',
    codeText: '#3a322a',
    grain: 0.04,
    vignette: 0.25,
    letterbox: false,
    display: DISPLAY_FONT,
    mono: '"JetBrains Mono", monospace',
  },
  {
    id: 'terminal',
    name: 'Terminal',
    blurb: 'Phosphor green, scanlines, raw',
    dark: true,
    bg: '#03110a',
    bg2: '#062015',
    ink: '#c8ffdb',
    muted: '#6fae88',
    accent: '#3dff8b',
    accent2: '#b8ffce',
    line: 'rgba(61,255,139,0.16)',
    panel: 'rgba(3,20,12,0.82)',
    codeText: '#b8ffce',
    grain: 0.08,
    vignette: 0.6,
    letterbox: false,
    scanlines: true,
    display: '"JetBrains Mono", monospace',
    mono: '"JetBrains Mono", monospace',
  },
];

export const ASPECTS = [
  { id: '16:9', name: 'Landscape', w: 1920, h: 1080 },
  { id: '9:16', name: 'Vertical', w: 1080, h: 1920 },
  { id: '1:1', name: 'Square', w: 1080, h: 1080 },
  { id: '21:9', name: 'Scope', w: 2560, h: 1080 },
];

export const PACING = [
  { id: 'short', name: 'Teaser', seconds: 24, blurb: 'A fast 20–25s cut' },
  { id: 'standard', name: 'Standard', seconds: 40, blurb: 'The default 35–45s film' },
  { id: 'long', name: 'Deep dive', seconds: 58, blurb: 'A 50–60s walkthrough' },
];

export const QUALITY = [
  { id: '720', name: '720p', scale: 720 / 1080 },
  { id: '1080', name: '1080p', scale: 1 },
];

export function styleById(id) {
  return FILM_STYLES.find((style) => style.id === id) || FILM_STYLES[0];
}

export function aspectById(id) {
  return ASPECTS.find((aspect) => aspect.id === id) || ASPECTS[0];
}

export function resolveSize(aspectId, qualityId = '1080') {
  const aspect = aspectById(aspectId);
  const quality = QUALITY.find((q) => q.id === String(qualityId)) || QUALITY[1];
  const width = Math.round(aspect.w * quality.scale);
  const height = Math.round(aspect.h * quality.scale);
  // Keep dimensions even: video encoders reject odd sizes.
  return { width: width + (width % 2), height: height + (height % 2) };
}

/* ── Storyboard ─────────────────────────────────────────────────────────── */
const CAMERAS = ['push', 'pan', 'orbit', 'drift', 'parallax'];

function wordsPerSecond(pacing) {
  return pacing === 'short' ? 3.1 : pacing === 'long' ? 2.4 : 2.7;
}

export function estimateSeconds(text = '', pacing = 'standard', minimum = 4.2) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return clamp(words / wordsPerSecond(pacing) + 1.15, minimum, 12);
}

function excerptFor(path, footage) {
  return (footage.excerpts || []).find((excerpt) => excerpt.path === path) || null;
}

function shortPath(path = '') {
  const parts = path.split('/');
  if (parts.length <= 3) return path;
  return `…/${parts.slice(-2).join('/')}`;
}

function listWords(items = [], limit = 3) {
  const clean = items.filter(Boolean).slice(0, limit);
  if (!clean.length) return '';
  if (clean.length === 1) return clean[0];
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
}

/**
 * Plan a film from real repository facts.
 *
 * `footage` is produced by collectFootage: repository stats, directory
 * clusters, tour stops, real source excerpts, and (optionally) the evidence
 * returned for a question.
 */
/* Turn the user's most recent activity into a high-level typographic scene. */
function activitySceneData(activity, footage) {
  const model = footage.model;
  if (!activity || activity.kind === 'overview') return null;

  if (activity.kind === 'review') {
    const label = prLabelFromUrl(activity.url) || 'Recent pull request';
    const points = keyPoints(activity.answer, 3);
    const files = Array.isArray(activity.files) ? activity.files : [];
    const meta = [
      ...(files.length ? [`${files.length} changed file${files.length === 1 ? '' : 's'}`] : []),
      ...(activity.sources?.length ? [`${activity.sources.length} source window${activity.sources.length === 1 ? '' : 's'}`] : []),
    ];
    const spoken = points.slice(0, 2).join(' ');
    return {
      minimum: 6.4,
      title: label,
      kicker: 'YOUR RECENT PR REVIEW',
      subtitle: stripMarkdown(activity.url || ''),
      points,
      meta,
      narration: `Your last pull request review, ${label}. ${spoken}${activity.sources?.length ? ` ${activity.sources.length} source windows informed it.` : ''}`.trim(),
      caption: activity.url ? `${label} · ${activity.url}` : label,
      camera: 'push',
      activityKind: 'review',
    };
  }

  if (activity.kind === 'file') {
    const file = model.files.find((item) => item.path === activity.path);
    const excerpt = (footage.excerpts || []).find((item) => item.path === activity.path);
    const name = activity.path.split('/').pop() || activity.path;
    const decls = (excerpt?.declarations || []).slice(0, 3);
    const imports = (excerpt?.imports || []).slice(0, 2);
    const role = file ? roleFor(file) : excerpt?.role || 'a file in the snapshot';
    const points = [
      decls.length ? `Declares ${listWords(decls, 3)}.` : '',
      imports.length ? `Imports ${listWords(imports, 2)}.` : '',
      excerpt?.lines ? `${excerpt.lines} lines of ${excerpt.language}.` : '',
    ].filter(Boolean);
    const meta = excerpt?.lines ? [`${excerpt.lines} lines`, excerpt.language] : [];
    return {
      minimum: 5.8,
      title: name,
      kicker: 'YOUR RECENT FILE',
      subtitle: activity.path,
      points,
      meta,
      narration: `Your last file: ${name}, ${role}. ${decls.length ? `It declares ${listWords(decls, 3)}.` : ''}`.trim(),
      caption: `${name} · ${role}`,
      camera: 'push',
      activityKind: 'file',
    };
  }

  const isBuild = Boolean(activity.plan?.steps?.length);
  const word =
    { ask: 'question', explain: 'explanation', architecture: 'architecture question', interview: 'interview answer' }[
      activity.tab
    ] || 'question';
  let points = keyPoints(activity.answer, 3);
  if (!points.length && activity.plan?.steps?.length) {
    points = activity.plan.steps.slice(0, 3).map((step, i) => {
      const anchor = Array.isArray(step.anchor) ? ` · lines ${step.anchor[0]}–${step.anchor[1]}` : '';
      return `${step.title || step.path?.split('/').pop() || `Step ${i + 1}`}${anchor}`;
    });
  }
  if (!points.length && activity.sources?.length) {
    points = activity.sources
      .slice(0, 3)
      .map((source) => `${source.path}${source.start ? ` · lines ${source.start}–${source.end}` : ''}`);
  }
  const meta = [
    ...(activity.sources?.length ? [`${activity.sources.length} cited source${activity.sources.length === 1 ? '' : 's'}`] : []),
    ...(activity.plan?.steps?.length ? [`${activity.plan.steps.length} build steps`] : []),
  ];
  const question = trimClause(activity.question, 160) || 'Your recent question';
  const spoken = points.slice(0, 2).join(' ');
  return {
    minimum: 6.2,
    title: question,
    kicker: isBuild ? 'YOUR RECENT BUILD PLAN' : `YOUR RECENT ${word.toUpperCase()}`,
    subtitle: activity.tab === 'ask' ? '' : word,
    points,
    meta,
    narration: `You asked: ${question}${spoken ? `. ${spoken}` : ''}`,
    caption: question,
    camera: 'push',
    activityKind: 'chat',
  };
}

export function planStoryboard(footage, options = {}) {
  const {
    pacing = 'standard',
    prompt = '',
    question = '',
    targetSeconds = null,
    implementation = null,
    activity = null,
    seed = 7,
  } = options;
  const model = footage.model;
  const stats = model.stats;
  const repoName = model.repoName;
  const measure = sourceMeasure(stats);
  const topClusters = model.clusters.slice(0, 5);
  const active = activity && activity.kind !== 'overview' ? activity : null;
  const build = implementation || active?.plan || null;
  const scenes = [];
  let index = 0;
  const push = (kind, data) => {
    const narration = data.narration || '';
    scenes.push({
      id: `scene-${index}`,
      index,
      kind,
      camera: data.camera || CAMERAS[index % CAMERAS.length],
      seed: (seed * 131 + index * 977) >>> 0,
      seconds: Math.max(data.seconds || 0, estimateSeconds(narration, pacing, data.minimum || 4.2)),
      ...data,
      narration,
    });
    index += 1;
  };

  push('open', {
    minimum: 5,
    title: repoName,
    kicker: active ? 'MIND FLOW · YOUR RECENT WORK' : 'MIND FLOW · HOW THE REPO WORKS',
    narration: `${repoName}. ${stats.files} files, ${measure.formatted} ${measure.label}, ${stats.languages} languages. This is its shape.`,
    caption: `${repoName} · ${stats.files} files · ${measure.formatted} ${measure.label}`,
    camera: 'push',
  });

  if (active) {
    const data = activitySceneData(active, footage);
    if (data) push('activity', data);
  }

  if (!active && prompt.trim()) {
    push('brief', {
      minimum: 4.4,
      title: 'The brief',
      kicker: 'YOUR DIRECTION',
      body: prompt.trim(),
      narration: prompt.trim(),
      caption: prompt.trim(),
      camera: 'drift',
    });
  }

  if (!active) {
    const clusterNames = topClusters.map((cluster) => cluster.shortLabel);
    const lead = (footage.excerpts || []).find((excerpt) => excerpt.kind === 'code' && excerpt.declarations?.length);
    const leadLine = lead
      ? `For example, ${shortPath(lead.path)} defines ${listWords(lead.declarations.slice(0, 2), 2)}.`
      : '';
    push('architecture', {
      minimum: 6.4,
      title: 'Architecture',
      kicker: 'HOW THE CODE IS SHAPED',
      subtitle: `${stats.clusters} areas · ${stats.files} files · ${stats.imports > 0 ? `${stats.imports} static imports` : `${stats.languages} languages`}`,
      narration: `${stats.clusters} areas. ${listWords(clusterNames, 3)} carry most of the weight. ${stats.imports > 0 ? `${stats.imports} static imports connect the code.` : 'The map comes from the directory tree.'} ${leadLine}`.trim(),
      caption: `${stats.clusters} areas · ${listWords(clusterNames, 3)}`,
      clusters: model.clusters.slice(0, 14),
      camera: 'orbit',
    });
  }

  // A build question produces a real implementation plan. Put it in the film so
  // the video explains the same verified steps the answer does.
  if (build?.steps?.length) {
    const stepLimit = pacing === 'short' ? 3 : pacing === 'long' ? 6 : 5;
    const steps = build.steps.slice(0, stepLimit).map((step, i) => ({
      ...step,
      title: step.title || step.path?.split('/').pop() || `Step ${i + 1}`,
    }));
    const names = steps
      .slice(0, 3)
      .map((step, i) => `Step ${i + 1}, ${step.title}, in ${shortPath(step.path)}`);
    const more = build.steps.length > names.length
      ? `Then ${build.steps.length - names.length} more steps connect the feature.`
      : 'Every step links back to real lines.';
    push('plan', {
      minimum: 6.8,
      title: build.feature ? `Build ${build.feature}` : 'The build plan',
      kicker: 'IMPLEMENTATION PLAN',
      feature: build.feature || '',
      steps,
      narration: `The plan has ${build.steps.length} steps. ${names.join('. ')}. ${more}`,
      caption: `${steps.length} source-anchored steps · ordered by real imports`,
      camera: 'pan',
    });
  }

  // Pick the code close-ups: activity files first, then prompt-matched files,
  // then the curated tour.
  const activityFiles = [];
  const byPath = new Map(model.files.map((file) => [file.path, file]));
  const pushPath = (path) => {
    if (path && byPath.has(path) && !activityFiles.includes(path)) activityFiles.push(path);
  };
  if (active?.kind === 'file') pushPath(active.path);
  if (active?.kind === 'review') {
    for (const entry of (active.files || []).slice(0, 3)) pushPath(typeof entry === 'string' ? entry : entry?.path);
    for (const path of footage.activityFiles || []) pushPath(path);
  }
  for (const step of (build?.steps || []).slice(0, 2)) pushPath(step.path);
  for (const source of (active?.sources || []).slice(0, 3)) pushPath(source.path);

  const promptFiles = prompt.trim() ? pickFilesForPrompt(model.files, prompt, 3) : [];
  const tour = model.tour;
  const candidates = [...activityFiles.map((path) => byPath.get(path)).filter(Boolean), ...promptFiles, ...tour.map((stop) => stop.file || stop)]
    .filter((file) => file && file.path)
    .filter((file, i, all) => all.findIndex((other) => other.path === file.path) === i);
  // A guided tour starts with a README, but a code close-up should show code.
  // Keep docs when they are the user's actual activity or explicitly asked for.
  const pinned = new Set(activityFiles);
  const codeOnly = candidates.filter((file) => !['docs', 'config', 'test'].includes(file.kind || fileKind(file.path)));
  const pool = active
    ? candidates.filter((file) => pinned.has(file.path) || !['docs', 'test'].includes(file.kind || fileKind(file.path)))
    : prompt.trim()
      ? candidates
      : codeOnly.length
        ? codeOnly
        : candidates;
  const codeLimit = active
    ? pacing === 'short'
      ? 1
      : pacing === 'long'
        ? 3
        : 2
    : pacing === 'short'
      ? 2
      : pacing === 'long'
        ? 5
        : 3;
  const codeStops = pool.slice(0, codeLimit);
  for (const file of codeStops) {
    const excerpt = excerptFor(file.path, footage);
    const kind = file.kind || 'code';
    const role = roleFor(file);
    const meta = languageMeta(file.path);
    const stop = footage.tour?.find((item) => item.path === file.path);
    const lineCount = file.lines || excerpt?.lines || 0;
    const fileBytes = file.bytes || 0;
    const sizeLabel = fileMeasure({ lines: lineCount, bytes: fileBytes });
    const declared = (excerpt?.declarations || []).slice(0, 2);
    const imported = (excerpt?.imports || []).slice(0, 2).map((path) => path.split('/').pop().replace(/\.\w+$/, ''));
    const explain = [
      declared.length ? `It defines ${listWords(declared, 2)}.` : '',
      imported.length ? `It depends on ${listWords(imported, 2)}.` : '',
    ].filter(Boolean).join(' ');
    push('code', {
      minimum: 5.6,
      title: shortPath(file.path),
      kicker: `CLOSE-UP · ${meta.name.toUpperCase()}`,
      path: file.path,
      language: meta.name,
      lines: lineCount,
      bytes: fileBytes,
      measure: sizeLabel,
      fileKind: kind,
      role: stop?.role || role,
      excerpt,
      citation: excerpt?.id || '',
      narration: `${shortPath(file.path)} — ${role}. ${lineCount ? `${lineCount} lines` : sizeLabel} of ${meta.name}. ${explain}`,
      caption: `${file.path} · ${kindLabel(kind)}`,
      camera: index % 2 ? 'pan' : 'push',
    });
  }

  if (footage.sources?.length) {
    push('evidence', {
      minimum: 6,
      title: 'The evidence',
      kicker: 'RETRIEVAL MAP',
      question: footage.question || question || 'Your question',
      sources: footage.sources.slice(0, 6),
      narration: `When you ask ${footage.question || question || 'a question'}, retrieval finds ${footage.sources.length} evidence windows across ${listWords([...new Set(footage.sources.map((source) => source.path.split('/').pop()))], 3)}. Every claim has to point back to the exact file and line.`,
      caption: `${footage.sources.length} evidence windows · answers stay linked to source`,
      camera: 'parallax',
    });
  }

  push('stats', {
    minimum: 5.4,
    title: 'The numbers',
    kicker: 'BEHIND THE MAP',
    narration: `${stats.files} files. ${measure.formatted} ${measure.label}. ${stats.tests} tests. ${stats.imports} static imports.`,
    caption: `${stats.files} files · ${measure.formatted} ${measure.label} · ${stats.tests} tests`,
    camera: 'drift',
  });

  push('close', {
    minimum: 4.6,
    title: 'Explore it yourself',
    kicker: 'MIND FLOW',
    narration: `That is ${repoName}, pinned at a real commit. Open any file, or ask the code your own question.`,
    caption: `Open any file. Ask your own question.`,
    camera: 'push',
  });

  // Trim to a target duration by removing supporting scenes, never the intro
  // or outro, and never every code close-up. A short cut should still show real
  // code instead of collapsing into a title card and a stats card.
  const target = targetSeconds || PACING.find((p) => p.id === pacing)?.seconds || 40;
  const minCode = pacing === 'short' ? 1 : pacing === 'long' ? 3 : 2;
  let trimmed = [...scenes];
  const durationOf = (list) => list.reduce((sum, scene) => sum + scene.seconds, 0);
  while (trimmed.length > 4 && durationOf(trimmed) > target * 1.16) {
    const codeCount = trimmed.filter((scene) => scene.kind === 'code').length;
    let removeAt = -1;
    let bestScore = Infinity;
    for (let i = 1; i < trimmed.length - 1; i++) {
      const scene = trimmed[i];
      if (scene.kind === 'code' && codeCount <= minCode) continue;
      if (scene.kind === 'activity' || scene.kind === 'plan') continue;
      // Lower-priority support goes first. Extra code is dropped only after
      // stats and the director's note.
      const priority = scene.kind === 'brief' ? 0 : scene.kind === 'stats' ? 1 : scene.kind === 'code' ? 2 : 3;
      const late = scene.kind === 'code' ? trimmed.length - i : 0;
      const score = priority * 100 + late * 2 + (scene.seconds || 0) * 0.15;
      if (score < bestScore) {
        bestScore = score;
        removeAt = i;
      }
    }
    if (removeAt < 0) break;
    trimmed.splice(removeAt, 1);
  }
  trimmed = trimmed.map((scene, i) => ({ ...scene, index: i, seed: (seed * 131 + i * 977) >>> 0 }));
  let cursor = 0;
  for (const scene of trimmed) {
    scene.start = cursor;
    cursor += scene.seconds;
  }
  const activityTag = active
    ? active.kind === 'review'
      ? `pr:${active.url || ''}`
      : active.kind === 'file'
        ? `file:${active.path || ''}`
        : `chat:${active.question || ''}:${active.at || ''}`
    : 'overview';
  return {
    id: `film-${hashString(model.repository + prompt + question + activityTag)}`,
    title: prompt.trim() ? `${repoName} — ${prompt.trim().slice(0, 48)}` : `${repoName} — source film`,
    repository: model.repository,
    styleHint: options.style || 'copper',
    prompt,
    question,
    scenes: trimmed,
    duration: cursor,
    model,
    footage,
    createdAt: Date.now(),
  };
}

export function retimeStoryboard(plan, narrationSeconds = {}) {
  let cursor = 0;
  const scenes = plan.scenes.map((scene) => {
    const audio = Number(narrationSeconds[scene.id]) || 0;
    const seconds = Math.max(scene.seconds, audio ? audio + 0.95 : 0);
    const next = { ...scene, seconds, start: cursor };
    cursor += seconds;
    return next;
  });
  return { ...plan, scenes, duration: cursor };
}

export function sceneAt(plan, t) {
  const time = clamp(t, 0, Math.max(0, plan.duration - 0.001));
  let index = plan.scenes.findIndex((scene) => time >= scene.start && time < scene.start + scene.seconds);
  if (index < 0) index = plan.scenes.length - 1;
  const scene = plan.scenes[index];
  return { scene, index, local: (time - scene.start) / Math.max(0.001, scene.seconds), time };
}

/* ── Footage collection ─────────────────────────────────────────────────── */
export async function collectFootage({ project, model: providedModel, projectId, api, prompt = '', sources = [], question = '', activity = null, tourLimit = 3, maxExcerptLines = 34 }) {
  const model = providedModel || buildRepoModel(project || {});
  const active = activity && activity.kind !== 'overview' ? activity : null;
  const effectiveSources = (sources.length ? sources : active?.sources) || [];
  const effectiveQuestion = question || active?.question || '';
  const promptFiles = prompt.trim() ? pickFilesForPrompt(model.files, prompt, 3) : [];
  const baseTour = model.tour.slice(0, tourLimit);
  const paths = [...promptFiles, ...baseTour.map((item) => item.path)]
    .filter((path, i, all) => all.indexOf(path) === i)
    .slice(0, Math.max(3, tourLimit));
  // The film should open on the files the user actually touched, even when
  // those files are not on the curated tour.
  const activityPaths = [];
  const pushActivityPath = (path) => {
    if (path && model.files.some((file) => file.path === path) && !activityPaths.includes(path)) {
      activityPaths.push(path);
    }
  };
  if (active?.kind === 'file') pushActivityPath(active.path);
  if (active?.kind === 'review') {
    for (const entry of (active.files || []).slice(0, 3)) pushActivityPath(typeof entry === 'string' ? entry : entry?.path);
  }
  for (const step of (active?.plan?.steps || []).slice(0, 3)) pushActivityPath(step.path);
  for (const source of (active?.sources || []).slice(0, 3)) pushActivityPath(source.path);
  for (const path of activityPaths) {
    if (paths.length >= Math.max(3, tourLimit) + 3) break;
    if (!paths.includes(path)) paths.unshift(path);
  }
  // Evidence sources are fetched too: a film that follows a real question can
  // close the loop by showing the exact windows the answer used.
  for (const source of effectiveSources.slice(0, 4)) {
    if (source?.path && !paths.includes(source.path)) paths.push(source.path);
  }
  const excerpts = [];
  const tour = [];
  for (const path of paths) {
    const file = model.files.find((item) => item.path === path);
    if (!file) continue;
    try {
      const data = await api(`/${projectId}/file?path=${encodeURIComponent(path)}`);
      const rawLines = String(data.text || '').split('\n');
      const clean = rawLines.map((line) => line.replace(/\t/g, '  ').slice(0, 120));
      const highlight = findHighlight(clean);
      const start = Math.max(0, highlight[0] - 7);
      const end = Math.min(clean.length, start + maxExcerptLines);
      const window = clean.slice(start, end);
      excerpts.push({
        path,
        id: sources.find((source) => source.path === path)?.id || '',
        text: window.join('\n'),
        allLines: clean,
        lines: rawLines.length,
        startLine: start + 1,
        highlight: [Math.max(1, highlight[0] - start + 1), Math.min(end - start, highlight[1] - start + 1)],
        language: languageMeta(path).name,
        kind: file.kind || 'code',
        role: roleFor(file),
        declarations: declarationsIn(window),
        imports: importsIn(window),
      });
      tour.push({ path, role: roleFor(file), kind: file.kind || 'code' });
    } catch {
      // A single missing file must not break the film. The scene falls back to
      // the path and metadata that the snapshot already proved.
    }
  }
  // A review's changed files arrive as strings or objects; keep their real
  // paths so the film can pin the code close-up to the diff.
  const activityFiles = (active?.files || [])
    .map((entry) => (typeof entry === 'string' ? entry : entry?.path))
    .filter((path) => path && model.files.some((file) => file.path === path));
  return {
    model,
    tour,
    excerpts,
    sources: effectiveSources,
    question: effectiveQuestion,
    prompt,
    activity,
    activityFiles,
    stats: model.stats,
  };
}

function findHighlight(lines) {
  const patterns = [
    /\b(export\s+default\s+)?(async\s+)?function\s+\w+/,
    /\bclass\s+\w+/,
    /\bdef\s+\w+/,
    /\b(const|let|var)\s+\w+\s*=\s*(async\s*)?\(/,
    /\binterface\s+\w+/,
    /\btype\s+\w+\s*=/,
    /\bfunc\s+\w+/,
    /\bstruct\s+\w+/,
    /\bimpl\s+\w+/,
    /\bexport\s+(const|class|function|default)/,
  ];
  for (const pattern of patterns) {
    const index = lines.findIndex((line) => pattern.test(line));
    if (index >= 0 && lines[index].trim().length > 2) {
      let end = index;
      while (end + 1 < lines.length && end - index < 5 && lines[end + 1].trim() && !/^[})\]]/.test(lines[end + 1].trim())) end += 1;
      return [index, end];
    }
  }
  const first = lines.findIndex((line) => line.trim() && !/^(\/\/|#|\*|\/\*)/.test(line.trim()));
  const index = first >= 0 ? first : 0;
  return [index, Math.min(lines.length - 1, index + 3)];
}

// Names the code actually declares, so a close-up can say what the viewer is
// looking at instead of only naming the file.
function declarationsIn(lines = []) {
  const found = [];
  const patterns = [
    /\b(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/,
    /\b(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/,
    /\b(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/,
    /\bdef\s+([A-Za-z_]\w*)/,
    /\b(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/,
    /\b(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/,
    /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/,
    /\b(?:pub\s+)?struct\s+([A-Za-z_]\w*)/,
  ];
  for (const line of lines) {
    for (const pattern of patterns) {
      const match = line.match(pattern);
      if (match && !found.includes(match[1])) found.push(match[1]);
    }
  }
  return found.slice(0, 6);
}

function importsIn(lines = []) {
  const found = [];
  for (const line of lines) {
    const match =
      line.match(/^\s*import\s+(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/) ||
      line.match(/^\s*from\s+([.\w]+)\s+import\b/) ||
      line.match(/^\s*(?:const|let|var)\s+\w+\s*=\s*require\(['"]([^'"]+)['"]\)/);
    if (match && !found.includes(match[1])) found.push(match[1]);
  }
  return found.slice(0, 6);
}

/* ── Canvas helpers ─────────────────────────────────────────────────────── */
function fontOf(style, size, weight = 500, family = null) {
  return `${weight} ${size}px ${family || style.display}`;
}

function roundRect(ctx, x, y, w, h, r = 0) {
  const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function textWidth(ctx, text, letterSpacing = 0) {
  if (!letterSpacing) return ctx.measureText(text).width;
  return [...text].reduce((width, char) => width + ctx.measureText(char).width + letterSpacing, 0);
}

function drawTracked(ctx, text, x, y, letterSpacing = 0, align = 'left') {
  const width = textWidth(ctx, text, letterSpacing);
  let cursor = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  for (const char of text) {
    ctx.fillText(char, cursor, y);
    cursor += ctx.measureText(char).width + letterSpacing;
  }
  return width;
}

function wrapLines(ctx, text, maxWidth) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function fitFont(ctx, text, maxWidth, maxSize, minSize, weight, family) {
  let size = maxSize;
  while (size > minSize) {
    ctx.font = fontOf({ display: family }, size, weight);
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  }
  return size;
}

function drawWrapped(ctx, text, x, y, maxWidth, lineHeight, maxLines = 3) {
  const lines = wrapLines(ctx, text, maxWidth).slice(0, maxLines);
  lines.forEach((line, i) => ctx.fillText(line, x, y + i * lineHeight));
  return lines.length;
}

function noiseCanvas(size = 180) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < image.data.length; i += 4) {
    const value = Math.random() * 255;
    image.data[i] = value;
    image.data[i + 1] = value;
    image.data[i + 2] = value;
    image.data[i + 3] = 22;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

let grainTile = null;
function grainPattern(ctx) {
  if (!grainTile) grainTile = noiseCanvas(160);
  return ctx.createPattern(grainTile, 'repeat');
}

/* ── Draw helpers ───────────────────────────────────────────────────────── */
function paintBackdrop(ctx, w, h, style, t, scene) {
  const gradient = ctx.createLinearGradient(0, 0, w * 0.7, h);
  gradient.addColorStop(0, style.bg);
  gradient.addColorStop(1, style.bg2);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);

  const rand = seeded(scene.seed || 1);
  const glow = ctx.createRadialGradient(
    w * (0.18 + rand() * 0.64), h * (0.12 + rand() * 0.6), 0,
    w * 0.5, h * 0.5, Math.max(w, h) * 0.75,
  );
  glow.addColorStop(0, `${style.accent}${style.dark ? '2b' : '20'}`);
  glow.addColorStop(0.45, `${style.accent}0d`);
  glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, w, h);

  if (style.grid) {
    ctx.strokeStyle = style.line;
    ctx.lineWidth = 1;
    const step = Math.round(w / 26);
    for (let x = (t * 6) % step; x < w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = (t * 6) % step; y < h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    ctx.strokeStyle = `${style.accent}44`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(w * 0.06, h * 0.12);
    ctx.lineTo(w * 0.94, h * 0.12);
    ctx.moveTo(w * 0.06, h * 0.88);
    ctx.lineTo(w * 0.94, h * 0.88);
    ctx.stroke();
  }

  if (style.scanlines) {
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    for (let y = 0; y < h; y += 4) ctx.fillRect(0, y, w, 1);
  }

  if (!style.dark) {
    // Warm paper fibres and a very soft ink wash.
    ctx.fillStyle = 'rgba(120,95,70,0.035)';
    for (let i = 0; i < 90; i++) {
      const x = rand() * w;
      const y = rand() * h;
      ctx.fillRect(x, y, 1 + rand() * 2, 1);
    }
  }

  // Drifting dust, which gives even a still frame a sense of depth.
  const count = style.dark ? 46 : 22;
  for (let i = 0; i < count; i++) {
    const speed = 0.15 + rand() * 0.5;
    const x = (rand() * w + t * speed * 18) % w;
    const y = (rand() * h + Math.sin(t * 0.4 + i) * 12) % h;
    const r = 0.6 + rand() * 1.8;
    ctx.fillStyle = `${style.accent}${style.dark ? '26' : '18'}`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();
  }
}

function paintFinish(ctx, w, h, style, t) {
  if (style.grain > 0) {
    const pattern = grainPattern(ctx);
    if (pattern) {
      ctx.save();
      ctx.globalAlpha = style.grain;
      ctx.fillStyle = pattern;
      const offset = Math.floor(t * 60) % 160;
      ctx.translate(-offset, -offset);
      ctx.fillRect(0, 0, w + 160, h + 160);
      ctx.restore();
    }
  }
  if (style.vignette > 0) {
    const vignette = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.28, w / 2, h / 2, Math.max(w, h) * 0.78);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, `rgba(0,0,0,${style.vignette})`);
    ctx.fillStyle = vignette;
    ctx.fillRect(0, 0, w, h);
  }
  if (style.letterbox) {
    const bar = Math.round(h * 0.055);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, bar);
    ctx.fillRect(0, h - bar, w, bar);
  }
}

function cameraTransform(ctx, w, h, scene, local, strength = 1) {
  const p = smoothstep(local);
  let scale = 1;
  let dx = 0;
  let dy = 0;
  const amount = strength;
  switch (scene.camera) {
    case 'push':
      scale = 1.055 - 0.055 * p;
      dy = -h * 0.012 * p;
      break;
    case 'pan':
      scale = 1.035;
      dx = (p - 0.5) * w * 0.045 * amount;
      break;
    case 'orbit':
      scale = 1.04;
      dx = Math.sin(p * Math.PI * 0.8) * w * 0.028 * amount;
      dy = Math.cos(p * Math.PI * 0.5) * h * 0.012 * amount;
      break;
    case 'drift':
      scale = 1.03 + 0.02 * p;
      dx = Math.sin(local * Math.PI * 1.2) * w * 0.015 * amount;
      dy = (p - 0.5) * h * 0.02 * amount;
      break;
    case 'parallax':
      scale = 1.045;
      dx = Math.sin(p * Math.PI) * w * 0.022 * amount;
      break;
    default:
      break;
  }
  ctx.translate(w / 2, h / 2);
  ctx.scale(scale, scale);
  ctx.translate(-w / 2 + dx, -h / 2 + dy);
}

function drawKicker(ctx, style, text, x, y, size = 15) {
  ctx.font = fontOf(style, size, 600, style.mono);
  ctx.fillStyle = style.accent;
  ctx.textAlign = 'left';
  drawTracked(ctx, text.toUpperCase(), x, y, size * 0.18);
}

function drawRule(ctx, style, x, y, width, alpha = 1) {
  ctx.strokeStyle = `${style.accent}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + width, y);
  ctx.stroke();
}

function countUp(value, p) {
  return Math.round(value * easeOutQuart(p));
}

/* ── Syntax colouring ───────────────────────────────────────────────────── */
const KEYWORDS = new Set('def class function const let var return if else for while import from export default async await try except catch finally new this self None True False null true false public private static struct impl fn type interface extends implements package use mod match case break continue yield throw raise with as in is not and or lambda pass echo print'.split(' '));

function tokenize(line, style, language) {
  const isHash = /python|ruby|shell|bash|yaml|toml|r$/i.test(language || '');
  const comment = isHash ? /#.*$/ : /\/\/.*$|\/\*.*?\*\//;
  const parts = [];
  let rest = line;
  // Strings first so a `#` inside a string is not treated as a comment.
  const pattern = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`|\b\d+(?:\.\d+)?\b|[A-Za-z_$][\w$]*)/g;
  let last = 0;
  let match;
  const commentMatch = rest.match(comment);
  const codePart = commentMatch ? rest.slice(0, commentMatch.index) : rest;
  while ((match = pattern.exec(codePart))) {
    if (match.index > last) parts.push({ text: codePart.slice(last, match.index), color: style.codeText });
    const token = match[0];
    if (/^["'`]/.test(token)) parts.push({ text: token, color: style.accent2 });
    else if (/^\d/.test(token)) parts.push({ text: token, color: style.accent2 });
    else if (KEYWORDS.has(token)) parts.push({ text: token, color: style.accent });
    else if (/^[A-Z]/.test(token)) parts.push({ text: token, color: style.dark ? '#e9c9a8' : '#8b5034' });
    else parts.push({ text: token, color: style.codeText });
    last = match.index + token.length;
  }
  if (last < codePart.length) parts.push({ text: codePart.slice(last), color: style.codeText });
  if (commentMatch) parts.push({ text: commentMatch[0], color: style.muted });
  return parts.length ? parts : [{ text: line, color: style.codeText }];
}

/* ── Scene painters ─────────────────────────────────────────────────────── */
function paintOpen(ctx, w, h, scene, local, style, plan) {
  const p = easeOutCubic(local);
  const stats = plan.model.stats;
  const margin = w * 0.085;
  const rand = seeded(scene.seed);

  // A quiet constellation behind the type.
  ctx.save();
  const nodes = Array.from({ length: 26 }, () => ({
    x: rand() * w,
    y: rand() * h,
    r: 0.8 + rand() * 2.2,
    phase: rand() * TAU,
  }));
  ctx.globalAlpha = 0.5;
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    for (let j = i + 1; j < nodes.length; j++) {
      const b = nodes[j];
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (distance < w * 0.18) {
        ctx.strokeStyle = `${style.accent}${Math.round((1 - distance / (w * 0.18)) * 34).toString(16).padStart(2, '0')}`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
      }
    }
    ctx.fillStyle = `${style.accent}55`;
    ctx.beginPath();
    ctx.arc(a.x, a.y, a.r, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  drawKicker(ctx, style, scene.kicker || 'MIND FLOW', margin, h * 0.23, Math.max(12, w * 0.008));

  const owner = plan.model.owner;
  const repo = plan.model.repoName;
  ctx.textAlign = 'left';
  if (owner) {
    ctx.font = fontOf(style, w * 0.028, 400);
    ctx.fillStyle = style.muted;
    ctx.fillText(`${owner} /`, margin, h * 0.33);
  }
  const size = fitFont(ctx, repo, w - margin * 2, w * 0.1, w * 0.04, 650, style.display);
  ctx.font = fontOf(style, size, 650);
  ctx.fillStyle = style.ink;
  const titleY = h * (owner ? 0.505 : 0.46);
  ctx.fillText(repo, margin, titleY);

  const underline = clamp((local - 0.15) / 0.5);
  drawRule(ctx, style, margin, titleY + size * 0.32, (w - margin * 2) * easeOutQuart(underline), 0.85);

  ctx.font = fontOf(style, w * 0.0155, 400);
  ctx.fillStyle = style.muted;
  const tagline = 'A source-grounded film, cut from a pinned commit.';
  ctx.fillText(tagline, margin, titleY + size * 0.32 + h * 0.055);

  // Stats row, revealed one by one.
  const measure = sourceMeasure(stats);
  const metrics = [
    [stats.files, 'files read'],
    [measure.formatted, measure.label],
    [stats.languages, 'languages'],
    [stats.tests, 'tests'],
  ];
  const startX = margin;
  const colWidth = Math.min(w * 0.19, (w - margin * 2) / 4);
  metrics.forEach(([value, label], i) => {
    const reveal = clamp((local - 0.35 - i * 0.07) / 0.3);
    if (reveal <= 0) return;
    const alpha = easeOutCubic(reveal);
    ctx.globalAlpha = alpha;
    ctx.font = fontOf(style, w * 0.026, 600, style.mono);
    ctx.fillStyle = style.ink;
    ctx.fillText(String(value === 0 ? '0' : value), startX + i * colWidth, h * 0.78);
    ctx.font = fontOf(style, w * 0.009, 500, style.mono);
    ctx.fillStyle = style.muted;
    drawTracked(ctx, label.toUpperCase(), startX + i * colWidth, h * 0.815, w * 0.0012);
    ctx.globalAlpha = 1;
  });

  // A thin vertical light sweep as the title lands.
  const sweep = clamp((local - 0.25) / 0.6);
  if (sweep > 0 && sweep < 1) {
    const x = lerp(-w * 0.1, w * 1.1, easeInOutCubic(sweep));
    const gradient = ctx.createLinearGradient(x - w * 0.12, 0, x + w * 0.12, 0);
    gradient.addColorStop(0, 'rgba(255,255,255,0)');
    gradient.addColorStop(0.5, `${style.accent2}1f`);
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(x - w * 0.12, 0, w * 0.24, h);
  }
}

function paintBrief(ctx, w, h, scene, local, style) {
  const p = easeOutCubic(local);
  const margin = w * 0.09;
  drawKicker(ctx, style, scene.kicker || 'THE BRIEF', margin, h * 0.24, Math.max(12, w * 0.008));
  ctx.font = fontOf(style, w * 0.075, 400);
  ctx.fillStyle = `${style.accent}55`;
  ctx.fillText('“', margin - w * 0.012, h * 0.36);
  const size = fitFont(ctx, scene.body || '', w - margin * 2 - w * 0.05, w * 0.042, w * 0.026, 500, style.display);
  ctx.font = fontOf(style, size, 500);
  ctx.fillStyle = style.ink;
  const lines = wrapLines(ctx, scene.body || '', w - margin * 2 - w * 0.06).slice(0, 4);
  lines.forEach((line, i) => {
    const reveal = clamp((local - i * 0.08) / 0.4);
    ctx.globalAlpha = easeOutCubic(reveal);
    ctx.fillText(line, margin + w * 0.035 * p, h * 0.44 + i * size * 1.28);
    ctx.globalAlpha = 1;
  });
  ctx.font = fontOf(style, w * 0.0095, 500, style.mono);
  ctx.fillStyle = style.muted;
  drawTracked(ctx, 'DIRECTED BY YOU · GROUNDED IN SOURCE', margin, h * 0.78, w * 0.0014);
}

function paintArchitecture(ctx, w, h, scene, local, style, plan) {
  const p = smoothstep(local);
  const margin = w * 0.065;
  drawKicker(ctx, style, scene.kicker || 'ARCHITECTURE', margin, h * 0.12, Math.max(11, w * 0.0075));
  ctx.textAlign = 'left';
  const titleSize = fitFont(ctx, scene.title || 'Architecture', w * 0.55, w * 0.05, w * 0.03, 600, style.display);
  ctx.font = fontOf(style, titleSize, 600);
  ctx.fillStyle = style.ink;
  ctx.fillText(scene.title || 'Architecture', margin, h * 0.185);
  ctx.font = fontOf(style, w * 0.0095, 400, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(scene.subtitle || '', margin, h * 0.225);

  const clusters = scene.clusters || [];
  const cx = w * 0.5;
  const cy = h * 0.58;
  const baseRadius = Math.min(w, h) * 0.34;
  const maxFiles = Math.max(1, ...clusters.map((cluster) => cluster.files.length));
  const rand = seeded(scene.seed);

  // Orbital rings, thin and technical.
  ctx.strokeStyle = style.line;
  ctx.lineWidth = 1;
  for (let r = 1; r <= 3; r++) {
    ctx.beginPath();
    ctx.ellipse(cx, cy, baseRadius * (0.5 + r * 0.22), baseRadius * (0.28 + r * 0.12), -0.2, 0, TAU);
    ctx.stroke();
  }

  const shown = clusters.map((cluster, i) => {
    const angle = (i / Math.max(1, clusters.length)) * TAU - Math.PI / 2 + local * 0.16;
    const ring = i % 2 === 0 ? 1 : 0.64;
    const x = cx + Math.cos(angle) * baseRadius * ring * 1.12;
    const y = cy + Math.sin(angle) * baseRadius * ring * 0.72;
    const size = (9 + 26 * Math.sqrt(cluster.files.length / maxFiles)) * (w / 1920);
    return { ...cluster, x, y, size, angle, depth: 0.8 + 0.2 * Math.sin(angle + local * 2) };
  });

  // Edges from the repository centre to each area.
  ctx.save();
  for (const node of shown) {
    ctx.strokeStyle = `${node.color}33`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    const midX = (cx + node.x) / 2;
    const midY = (cy + node.y) / 2 - 24;
    ctx.quadraticCurveTo(midX, midY, node.x, node.y);
    ctx.stroke();
  }
  // Pulses travelling outward.
  for (let i = 0; i < shown.length; i++) {
    const node = shown[i];
    const phase = (local * 1.4 + i * 0.13 + rand() * 0.2) % 1;
    const x = lerp(cx, node.x, phase);
    const y = lerp(cy, node.y, phase) - Math.sin(phase * Math.PI) * 28;
    ctx.fillStyle = `${node.color}${Math.round((1 - Math.abs(phase - 0.5)) * 190).toString(16).padStart(2, '0')}`;
    ctx.beginPath();
    ctx.arc(x, y, 2.2 * (w / 1920), 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // The root.
  const rootPulse = 1 + Math.sin(local * 5) * 0.08;
  ctx.fillStyle = `${style.accent}22`;
  ctx.beginPath();
  ctx.arc(cx, cy, 54 * (w / 1920) * rootPulse, 0, TAU);
  ctx.fill();
  ctx.fillStyle = style.accent;
  ctx.beginPath();
  ctx.arc(cx, cy, 9 * (w / 1920), 0, TAU);
  ctx.fill();
  ctx.font = fontOf(style, w * 0.0078, 600, style.mono);
  ctx.fillStyle = style.accent2;
  ctx.textAlign = 'center';
  ctx.fillText(plan.model.repoName.split('/').pop()?.slice(0, 18) || 'root', cx, cy + 30 * (w / 1920));

  // Area nodes and file dots.
  for (const node of shown) {
    const reveal = clamp((local - 0.08 - node.ring * 0.12) / 0.4);
    if (reveal <= 0) continue;
    ctx.globalAlpha = easeOutCubic(reveal);
    ctx.fillStyle = `${node.color}1f`;
    ctx.beginPath();
    ctx.arc(node.x, node.y, node.size * node.depth, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = `${node.color}aa`;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    const dotCount = Math.min(14, node.files.length);
    for (let j = 0; j < dotCount; j++) {
      const a = (j / dotCount) * TAU + node.angle;
      const r = node.size * node.depth + 7 * (w / 1920);
      ctx.fillStyle = `${node.color}${j < 5 ? 'cc' : '66'}`;
      ctx.beginPath();
      ctx.arc(node.x + Math.cos(a) * r, node.y + Math.sin(a) * r, 1.7 * (w / 1920), 0, TAU);
      ctx.fill();
    }

    ctx.textAlign = 'center';
    ctx.font = fontOf(style, Math.max(9, w * 0.0076), 600, style.mono);
    ctx.fillStyle = style.ink;
    const label = node.shortLabel.length > 22 ? `${node.shortLabel.slice(0, 21)}…` : node.shortLabel;
    ctx.fillText(label, node.x, node.y + node.size * node.depth + 22 * (w / 1920));
    ctx.font = fontOf(style, Math.max(8, w * 0.0062), 400, style.mono);
    ctx.fillStyle = style.muted;
    ctx.fillText(`${node.files.length}`, node.x, node.y + node.size * node.depth + 36 * (w / 1920));
    ctx.globalAlpha = 1;
  }

  ctx.textAlign = 'left';
  ctx.font = fontOf(style, w * 0.0078, 400, style.mono);
  ctx.fillStyle = style.muted;
  packLegend(ctx, style, plan.model.languages.slice(0, 5), margin, h - h * 0.085, w * 0.45, w);
}

function packLegend(ctx, style, languages, x, y, maxWidth, w) {
  let cursor = x;
  const size = Math.max(8, w * 0.0066);
  for (const language of languages) {
    ctx.font = fontOf(style, size, 500, style.mono);
    const label = `${language.name} ${language.files}`;
    const width = ctx.measureText(label).width + 18 * (w / 1920);
    if (cursor + width > x + maxWidth) break;
    ctx.fillStyle = language.color;
    ctx.beginPath();
    ctx.arc(cursor + 3, y - size * 0.34, 3 * (w / 1920), 0, TAU);
    ctx.fill();
    ctx.fillStyle = style.muted;
    ctx.fillText(label, cursor + 12 * (w / 1920), y);
    cursor += width;
  }
}

function paintCode(ctx, w, h, scene, local, style, plan) {
  const p = smoothstep(local);
  const margin = w * 0.06;
  const excerpt = scene.excerpt;
  const vertical = h > w;
  const rand = seeded(scene.seed);

  drawKicker(ctx, style, scene.kicker || 'CODE CLOSE-UP', margin, h * 0.105, Math.max(11, w * 0.0072));
  ctx.textAlign = 'left';
  const title = scene.title || scene.path || 'source';
  const titleSize = fitFont(ctx, title, w * (vertical ? 0.8 : 0.62), w * (vertical ? 0.048 : 0.032), w * 0.022, 600, style.mono);
  ctx.font = fontOf(style, titleSize, 600, style.mono);
  ctx.fillStyle = style.ink;
  ctx.fillText(title, margin, h * 0.17);

  ctx.font = fontOf(style, w * 0.009, 400, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(`${scene.language || 'source'} · ${scene.measure || 'source'} · ${scene.role || 'implementation'}`, margin, h * 0.205);

  // Window geometry.
  const panelX = margin;
  const panelY = h * 0.26;
  const panelW = vertical ? w - margin * 2 : w * 0.62;
  const panelH = vertical ? h * 0.44 : h * 0.56;

  // Ghost path behind the panel for depth.
  ctx.save();
  ctx.globalAlpha = 0.06;
  ctx.font = fontOf(style, w * 0.08, 700, style.mono);
  ctx.fillStyle = style.ink;
  ctx.fillText((scene.path || '').split('/').pop() || 'source', margin + (vertical ? 0 : w * 0.06), h * 0.88);
  ctx.restore();

  // Window shadow and body.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.5)';
  ctx.shadowBlur = 60 * (w / 1920);
  ctx.shadowOffsetY = 26 * (w / 1920);
  ctx.fillStyle = style.panel;
  roundRect(ctx, panelX, panelY, panelW, panelH, 16 * (w / 1920));
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = style.line;
  ctx.lineWidth = 1;
  roundRect(ctx, panelX, panelY, panelW, panelH, 16 * (w / 1920));
  ctx.stroke();

  // Title bar.
  const barH = Math.max(34, h * 0.045);
  ctx.fillStyle = style.dark ? 'rgba(255,255,255,0.045)' : 'rgba(0,0,0,0.045)';
  ctx.beginPath();
  ctx.moveTo(panelX + 16 * (w / 1920), panelY);
  ctx.lineTo(panelX + panelW - 16 * (w / 1920), panelY);
  ctx.arcTo(panelX + panelW, panelY, panelX + panelW, panelY + 16 * (w / 1920), 16 * (w / 1920));
  ctx.lineTo(panelX + panelW, panelY + barH);
  ctx.lineTo(panelX, panelY + barH);
  ctx.lineTo(panelX, panelY + 16 * (w / 1920));
  ctx.arcTo(panelX, panelY, panelX + 16 * (w / 1920), panelY, 16 * (w / 1920));
  ctx.fill();

  const dotY = panelY + barH / 2;
  ['#e0664f', '#e0a64f', '#7fae63'].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(panelX + (22 + i * 16) * (w / 1920), dotY, 4 * (w / 1920), 0, TAU);
    ctx.fill();
  });
  ctx.font = fontOf(style, w * 0.0078, 500, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(scene.path || '', panelX + 72 * (w / 1920), dotY + 3 * (w / 1920));

  // Code lines.
  const codeX = panelX + 18 * (w / 1920);
  const codeY = panelY + barH + 22 * (w / 1920);
  const lineHeight = Math.max(14, Math.min(h * 0.031, (panelH - barH - 24 * (w / 1920)) / Math.max(1, (excerpt?.text || '').split('\n').length)));
  const codeSize = Math.max(10, lineHeight * 0.62);
  ctx.font = fontOf(style, codeSize, 400, style.mono);
  const lines = (excerpt?.text || '').split('\n');
  const total = Math.min(lines.length, Math.floor((panelH - barH - 18 * (w / 1920)) / lineHeight));
  const reveal = clamp((local - 0.05) / 0.3);
  const visible = Math.max(1, Math.floor(total * easeOutCubic(reveal)));
  const highlight = excerpt?.highlight || [2, 4];
  const gutter = Math.max(34, w * 0.026);

  for (let i = 0; i < Math.min(total, visible); i++) {
    const y = codeY + i * lineHeight;
    const line = lines[i] || '';
    const lineNo = (excerpt?.startLine || 1) + i;
    const isHighlight = lineNo >= (excerpt?.startLine || 1) + highlight[0] - 1 && lineNo <= (excerpt?.startLine || 1) + highlight[1] - 1;
    if (isHighlight) {
      ctx.fillStyle = `${style.accent}18`;
      ctx.fillRect(panelX + 1, y - lineHeight * 0.78, panelW - 2, lineHeight);
      ctx.fillStyle = style.accent;
      ctx.fillRect(panelX + 1, y - lineHeight * 0.78, 3 * (w / 1920), lineHeight);
    }
    ctx.fillStyle = style.muted;
    ctx.font = fontOf(style, codeSize * 0.82, 400, style.mono);
    ctx.textAlign = 'right';
    ctx.fillText(String(lineNo), panelX + gutter, y);
    ctx.textAlign = 'left';
    ctx.font = fontOf(style, codeSize, 400, style.mono);
    const tokens = tokenize(line, style, scene.language);
    let x = panelX + gutter + 14 * (w / 1920);
    for (const token of tokens) {
      const width = ctx.measureText(token.text).width;
      if (x + width > panelX + panelW - 18 * (w / 1920)) {
        ctx.fillStyle = style.muted;
        ctx.fillText('…', x, y);
        break;
      }
      ctx.fillStyle = token.color;
      ctx.fillText(token.text, x, y);
      x += width;
    }
  }

  // Typing caret on the highlighted line.
  if (local < 0.9) {
    const caretLine = Math.min(visible - 1, Math.max(0, highlight[0] - 1));
    const caretY = codeY + caretLine * lineHeight;
    const caretAlpha = 0.4 + 0.6 * Math.abs(Math.sin(local * 12));
    ctx.fillStyle = `${style.accent}${Math.round(caretAlpha * 255).toString(16).padStart(2, '0')}`;
    ctx.fillRect(panelX + gutter + 14 * (w / 1920), caretY - lineHeight * 0.72, 2 * (w / 1920), lineHeight * 0.86);
  }

  // Side metadata, or a bottom strip on vertical video.
  ctx.textAlign = 'left';
  if (vertical) {
    const y = panelY + panelH + 40 * (w / 1920);
    ctx.font = fontOf(style, w * 0.035, 700, style.mono);
    ctx.fillStyle = `${style.accent}33`;
    ctx.fillText(String(scene.index + 1).padStart(2, '0'), margin, y + 10);
    ctx.font = fontOf(style, w * 0.011, 500, style.mono);
    ctx.fillStyle = style.ink;
    ctx.fillText(scene.kind ? kindLabel(scene.kind).toUpperCase() : 'SOURCE', margin + w * 0.14, y);
    ctx.font = fontOf(style, w * 0.009, 400, style.mono);
    ctx.fillStyle = style.muted;
    ctx.fillText(`${scene.measure || 'source'} · ${scene.language || ''}`, margin + w * 0.14, y + w * 0.026);
  } else {
    const sideX = panelX + panelW + w * 0.06;
    const sideY = panelY + h * 0.02;
    ctx.font = fontOf(style, w * 0.075, 700, style.mono);
    ctx.fillStyle = `${style.accent}2e`;
    ctx.fillText(String(scene.index + 1).padStart(2, '0'), sideX, sideY + h * 0.08);
    drawRule(ctx, style, sideX, sideY + h * 0.115, w * 0.16, 0.7);
    const facts = [
      ['LANGUAGE', scene.language || 'source'],
      ['SIZE', scene.measure || 'source'],
      ['ROLE', kindLabel(scene.kind)],
      ['CITED AS', scene.citation || 'source'],
    ];
    facts.forEach(([label, value], i) => {
      const y = sideY + h * 0.17 + i * h * 0.09;
      ctx.font = fontOf(style, w * 0.0078, 600, style.mono);
      ctx.fillStyle = style.accent;
      drawTracked(ctx, label, sideX, y, w * 0.0011);
      ctx.font = fontOf(style, w * 0.0125, 500, style.mono);
      ctx.fillStyle = style.ink;
      ctx.fillText(value, sideX, y + w * 0.024);
    });
    ctx.font = fontOf(style, w * 0.0105, 400, style.display);
    ctx.fillStyle = style.muted;
    drawWrapped(ctx, scene.role || '', sideX, sideY + h * 0.55, w * 0.22, w * 0.018, 4);
  }

  // A camera pan is expressed in the surrounding transform; add a soft
  // parallax fleck so the code window feels like it sits in a physical space.
  ctx.globalAlpha = 0.4;
  for (let i = 0; i < 12; i++) {
    const x = panelX + rand() * panelW;
    const y = panelY + rand() * panelH;
    ctx.fillStyle = `${style.accent}22`;
    ctx.beginPath();
    ctx.arc(x, y, 1.2 * (w / 1920), 0, TAU);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function paintEvidence(ctx, w, h, scene, local, style) {
  const margin = w * 0.065;
  const sources = scene.sources || [];
  drawKicker(ctx, style, scene.kicker || 'RETRIEVAL MAP', margin, h * 0.12, Math.max(11, w * 0.0075));
  ctx.textAlign = 'left';
  ctx.font = fontOf(style, w * 0.028, 500, style.display);
  ctx.fillStyle = style.ink;
  drawWrapped(ctx, scene.question || 'Your question', margin, h * 0.2, w * 0.48, w * 0.038, 3);

  const cx = w * 0.62;
  const cy = h * 0.55;
  const radius = Math.min(w, h) * 0.27;
  const sourceNodes = sources.map((source, i) => {
    const angle = (i / Math.max(1, sources.length)) * TAU - Math.PI / 2 + local * 0.3;
    return {
      ...source,
      x: cx + Math.cos(angle) * radius * 1.1,
      y: cy + Math.sin(angle) * radius * 0.74,
      reveal: clamp((local - i * 0.08) / 0.4),
    };
  });

  // Question chip.
  const chipW = w * 0.1;
  const chipH = w * 0.032;
  ctx.fillStyle = `${style.accent}22`;
  roundRect(ctx, margin, h * 0.44, chipW, chipH, 6 * (w / 1920));
  ctx.fill();
  ctx.strokeStyle = `${style.accent}88`;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.font = fontOf(style, w * 0.0078, 600, style.mono);
  ctx.fillStyle = style.accent2;
  ctx.fillText('YOUR QUESTION', margin + w * 0.012, h * 0.44 + chipH / 2 + w * 0.0025);

  // Edges and cards.
  for (const node of sourceNodes) {
    if (node.reveal <= 0) continue;
    const alpha = easeOutCubic(node.reveal);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = `${style.accent}66`;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(margin + chipW, h * 0.44 + chipH / 2);
    ctx.quadraticCurveTo(w * 0.46, h * 0.34, node.x, node.y);
    ctx.stroke();

    const pulse = (local * 1.5 + node.x * 0.0001) % 1;
    ctx.fillStyle = style.accent2;
    ctx.beginPath();
    ctx.arc(lerp(margin + chipW, node.x, pulse), lerp(h * 0.44 + chipH / 2, node.y, pulse) - Math.sin(pulse * Math.PI) * 24, 2.4 * (w / 1920), 0, TAU);
    ctx.fill();

    const cardW = Math.min(w * 0.23, w * 0.28);
    const cardH = w * 0.055;
    ctx.fillStyle = style.panel;
    roundRect(ctx, node.x - cardW / 2, node.y - cardH / 2, cardW, cardH, 8 * (w / 1920));
    ctx.fill();
    ctx.strokeStyle = style.line;
    ctx.stroke();
    ctx.fillStyle = style.accent;
    ctx.font = fontOf(style, w * 0.009, 700, style.mono);
    ctx.fillText(node.id || 'S', node.x - cardW / 2 + w * 0.011, node.y - cardH * 0.12);
    ctx.fillStyle = style.ink;
    ctx.font = fontOf(style, w * 0.0074, 500, style.mono);
    const name = (node.path || '').split('/').pop() || node.path || '';
    ctx.fillText(name.slice(0, 22), node.x - cardW / 2 + w * 0.032, node.y - cardH * 0.12);
    ctx.fillStyle = style.muted;
    ctx.font = fontOf(style, w * 0.0062, 400, style.mono);
    ctx.fillText(`L${node.start || 1}–${node.end || node.start || 1}`, node.x - cardW / 2 + w * 0.032, node.y + cardH * 0.2);
    ctx.globalAlpha = 1;
  }

  ctx.font = fontOf(style, w * 0.0095, 400, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText('Every claim has to point back to a real window of source.', margin, h * 0.82);
}

function paintPlan(ctx, w, h, scene, local, style) {
  const margin = w * 0.065;
  const steps = scene.steps || [];
  const vertical = h > w;
  drawKicker(ctx, style, scene.kicker || 'IMPLEMENTATION PLAN', margin, h * 0.105, Math.max(11, w * 0.0075));
  ctx.textAlign = 'left';
  const titleSize = fitFont(ctx, scene.title || 'The build plan', w * (vertical ? 0.82 : 0.7), w * 0.05, w * 0.025, 600, style.display);
  ctx.font = fontOf(style, titleSize, 600);
  ctx.fillStyle = style.ink;
  ctx.fillText(scene.title || 'The build plan', margin, h * 0.175);
  ctx.font = fontOf(style, w * 0.0085, 400, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(`${steps.length} steps · each anchored to real source lines`, margin, h * 0.21);

  const startY = h * (vertical ? 0.26 : 0.28);
  const available = h * (vertical ? 0.62 : 0.58);
  const rowH = Math.min(w * 0.075, available / Math.max(1, steps.length));
  const cardX = margin;
  const cardW = w - margin * 2;

  steps.forEach((step, i) => {
    const reveal = clamp((local - i * 0.06) / 0.45);
    if (reveal <= 0) return;
    const y = startY + i * rowH;
    const alpha = easeOutCubic(reveal);
    ctx.save();
    ctx.globalAlpha = alpha;

    ctx.fillStyle = style.panel;
    roundRect(ctx, cardX, y, cardW, rowH * 0.82, 9 * (w / 1920));
    ctx.fill();
    ctx.strokeStyle = style.line;
    ctx.lineWidth = 1;
    ctx.stroke();

    const badge = rowH * 0.32;
    ctx.fillStyle = style.accent;
    ctx.beginPath();
    ctx.arc(cardX + rowH * 0.4, y + rowH * 0.41, badge * 0.5, 0, TAU);
    ctx.fill();
    ctx.fillStyle = style.dark ? '#1b120d' : '#fffaf3';
    ctx.font = fontOf(style, rowH * 0.17, 700, style.mono);
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), cardX + rowH * 0.4, y + rowH * 0.41 + rowH * 0.06);
    ctx.textAlign = 'left';

    ctx.fillStyle = style.ink;
    ctx.font = fontOf(style, Math.max(12, rowH * 0.19), 600, style.display);
    ctx.fillText(String(step.title || step.path || 'Step').slice(0, vertical ? 30 : 46), cardX + rowH * 0.82, y + rowH * 0.28);

    ctx.fillStyle = style.muted;
    ctx.font = fontOf(style, Math.max(8, rowH * 0.095), 400, style.mono);
    ctx.fillText(`${step.path || ''} · L${step.anchor?.[0] || 1}-${step.anchor?.[1] || 1}`, cardX + rowH * 0.82, y + rowH * 0.47);

    if (step.declarations?.length) {
      ctx.fillStyle = style.accent2;
      ctx.font = fontOf(style, Math.max(7, rowH * 0.082), 500, style.mono);
      ctx.fillText(step.declarations.slice(0, 4).map((name) => `· ${name}`).join('  '), cardX + rowH * 0.82, y + rowH * 0.62);
    }
    ctx.restore();
  });
}

function paintActivity(ctx, w, h, scene, local, style) {
  const vertical = h > w;
  const margin = w * 0.075;
  const points = scene.points || [];
  const meta = scene.meta || [];

  // A slow moving spotlight and elliptical light rings give the shot a
  // polished, high-contrast title-card look without generated imagery: every
  // word comes from the user's real activity.
  const haloX = lerp(w * 0.14, w * 0.34, smoothstep(local));
  const halo = ctx.createRadialGradient(haloX, h * 0.32, 0, haloX, h * 0.32, w * 0.58);
  halo.addColorStop(0, `${style.accent}3d`);
  halo.addColorStop(0.48, `${style.accent}12`);
  halo.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.strokeStyle = `${style.accent2}22`;
  ctx.lineWidth = Math.max(1, w * 0.0008);
  for (let ring = 0; ring < 3; ring++) {
    const radius = Math.min(w, h) * (0.34 + ring * 0.14) * (0.94 + smoothstep(local) * 0.12);
    ctx.beginPath();
    ctx.ellipse(w * 0.72, h * 0.42, radius * 1.25, radius * 0.72, -0.35 + ring * 0.18, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();

  const kickerY = h * (vertical ? 0.12 : 0.14);
  drawKicker(ctx, style, scene.kicker || 'YOUR RECENT WORK', margin, kickerY, Math.max(11, w * 0.0074));

  if (scene.subtitle || meta.length) {
    ctx.textAlign = 'right';
    ctx.font = fontOf(style, Math.max(9, w * 0.0084), 400, style.mono);
    ctx.fillStyle = style.muted;
    const subtitle = scene.subtitle ? String(scene.subtitle) : '';
    const maxChars = vertical ? 30 : 58;
    if (subtitle) {
      ctx.fillText(subtitle.length > maxChars ? `…${subtitle.slice(-(maxChars - 1))}` : subtitle, w - margin, kickerY);
    }
    if (meta.length) {
      ctx.fillStyle = style.accent2;
      ctx.fillText(meta.join('  ·  '), w - margin, kickerY + w * 0.015);
    }
    ctx.textAlign = 'left';
  }

  // Giant headline, revealed line by line.
  const titleMax = vertical ? w - margin * 2 : w * 0.68;
  const title = scene.title || 'Your recent work';
  let titleSize = w * (vertical ? 0.068 : 0.064);
  let titleLines = [title];
  for (let guard = 0; guard < 18; guard++) {
    ctx.font = fontOf(style, titleSize, 650, style.display);
    titleLines = wrapLines(ctx, title, titleMax).slice(0, 3);
    const widest = Math.max(...titleLines.map((line) => ctx.measureText(line).width), 0);
    if (widest <= titleMax && (titleLines.length <= 2 || titleSize <= w * 0.036)) break;
    titleSize -= w * 0.004;
  }
  ctx.font = fontOf(style, titleSize, 650, style.display);
  const titleTop = h * (vertical ? 0.22 : 0.28);
  const lineH = titleSize * 1.08;
  titleLines.forEach((line, i) => {
    const reveal = clamp((local - 0.05 - i * 0.1) / 0.34);
    if (reveal <= 0) return;
    const alpha = easeOutCubic(reveal);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = style.ink;
    ctx.fillText(line, margin, titleTop + i * lineH + (1 - alpha) * titleSize * 0.28);
    ctx.restore();
  });

  const ruleY = titleTop + titleLines.length * lineH + h * 0.012;
  const ruleReveal = clamp((local - 0.24) / 0.5);
  drawRule(ctx, style, margin, ruleY, titleMax * easeOutQuart(ruleReveal), 0.9);

  // Supporting beats, each one a direct quote from the activity.
  const listTop = ruleY + h * (vertical ? 0.06 : 0.075);
  const pointWidth = vertical ? w - margin * 2 - w * 0.024 : w * 0.58;
  const pointSize = w * (vertical ? 0.016 : 0.0136);
  const pointStep = h * (vertical ? 0.082 : 0.085);
  ctx.font = fontOf(style, pointSize, 500, style.display);
  points.slice(0, 3).forEach((point, i) => {
    const reveal = clamp((local - 0.28 - i * 0.1) / 0.36);
    if (reveal <= 0) return;
    const alpha = easeOutCubic(reveal);
    ctx.save();
    ctx.globalAlpha = alpha;
    const y = listTop + i * pointStep;
    ctx.fillStyle = style.accent;
    ctx.beginPath();
    ctx.arc(margin + w * 0.006, y - pointSize * 0.32, Math.max(2.5, w * 0.0034), 0, TAU);
    ctx.fill();
    ctx.font = fontOf(style, pointSize, 500, style.display);
    ctx.fillStyle = style.ink;
    const wrapped = wrapLines(ctx, point, pointWidth);
    const line = wrapped.length <= 1
      ? wrapped[0] || ''
      : `${wrapped[0].slice(0, Math.max(12, wrapped[0].length - 8)).replace(/\s+\S*$/, '')}…`;
    ctx.fillText(line, margin + w * 0.022, y);
    ctx.restore();
  });

  // A film-strip tick row anchors the layout to the lower edge.
  ctx.save();
  ctx.fillStyle = style.muted;
  const tickY = h * (vertical ? 0.75 : 0.8);
  const rand = seeded(scene.seed);
  for (let i = 0; i < 16; i++) {
    const x = margin + (i / 15) * (titleMax * 0.7);
    ctx.globalAlpha = 0.16 + rand() * 0.24;
    ctx.fillRect(x, tickY, Math.max(2, w * 0.0016), h * (0.01 + rand() * 0.018));
  }
  ctx.restore();
}

function paintStats(ctx, w, h, scene, local, style, plan) {
  const margin = w * 0.07;
  const stats = plan.model.stats;
  drawKicker(ctx, style, scene.kicker || 'THE NUMBERS', margin, h * 0.14, Math.max(11, w * 0.0075));
  ctx.textAlign = 'left';
  const size = fitFont(ctx, 'The numbers', w * 0.5, w * 0.052, w * 0.032, 600, style.display);
  ctx.font = fontOf(style, size, 600);
  ctx.fillStyle = style.ink;
  ctx.fillText(scene.title || 'The numbers', margin, h * 0.225);

  const measure = sourceMeasure(stats);
  const metrics = [
    [stats.files, 'files read'],
    [measure.formatted, measure.label],
    [stats.tests, 'tests'],
    [stats.docs, 'documents'],
  ];
  const vertical = h > w;
  const columns = vertical ? 2 : 4;
  const colW = (w - margin * 2) / columns;
  metrics.forEach(([value, label], i) => {
    const x = margin + (i % columns) * colW;
    const y = h * (vertical ? 0.36 + Math.floor(i / columns) * 0.16 : 0.45);
    const p = clamp((local - i * 0.08) / 0.55);
    ctx.font = fontOf(style, w * (vertical ? 0.085 : 0.058), 600, style.mono);
    ctx.fillStyle = style.accent2;
    ctx.fillText(typeof value === 'number' ? formatCount(countUp(value, p)) : String(value), x, y);
    ctx.font = fontOf(style, w * 0.0085, 500, style.mono);
    ctx.fillStyle = style.muted;
    drawTracked(ctx, label.toUpperCase(), x, y + w * 0.021, w * 0.0012);
    ctx.strokeStyle = style.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y + w * 0.032);
    ctx.lineTo(x + colW * 0.72, y + w * 0.032);
    ctx.stroke();
  });

  // Language composition.
  const y = h * (vertical ? 0.73 : 0.72);
  ctx.font = fontOf(style, w * 0.008, 600, style.mono);
  ctx.fillStyle = style.muted;
  drawTracked(ctx, 'LANGUAGE COMPOSITION', margin, y, w * 0.0012);
  const barY = y + w * 0.016;
  const barW = w - margin * 2;
  let cursor = margin;
  const total = Math.max(1, plan.model.languages.reduce((sum, language) => sum + language.files, 0));
  for (const language of plan.model.languages.slice(0, 7)) {
    const width = (language.files / total) * barW;
    const p = clamp((local - 0.4) / 0.5);
    ctx.fillStyle = language.color;
    ctx.globalAlpha = 0.9;
    ctx.fillRect(cursor, barY, Math.max(2, width * p), w * 0.012);
    ctx.globalAlpha = 1;
    if (width > w * 0.06) {
      ctx.font = fontOf(style, w * 0.0066, 500, style.mono);
      ctx.fillStyle = style.dark ? '#0b0908' : '#fff';
      ctx.fillText(`${language.name} ${Math.round((language.files / total) * 100)}%`, cursor + w * 0.006, barY + w * 0.0086);
    }
    cursor += width;
  }
}

function paintClose(ctx, w, h, scene, local, style, plan) {
  const margin = w * 0.08;
  const p = easeOutCubic(local);
  drawKicker(ctx, style, 'END CREDITS', margin, h * 0.2, Math.max(11, w * 0.0075));
  const size = fitFont(ctx, plan.model.repoName, w - margin * 2, w * 0.075, w * 0.035, 650, style.display);
  ctx.font = fontOf(style, size, 650);
  ctx.fillStyle = style.ink;
  ctx.fillText(plan.model.repoName, margin, h * 0.35);
  ctx.font = fontOf(style, w * 0.012, 400, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(plan.model.repository, margin, h * 0.4);
  ctx.fillStyle = style.accent2;
  ctx.font = fontOf(style, w * 0.016, 500, style.display);
  ctx.fillText(scene.title || 'Explore it yourself', margin, h * 0.5);
  ctx.font = fontOf(style, w * 0.0095, 400, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(`pinned at ${plan.model.sha?.slice(0, 10) || 'latest commit'}`, margin, h * 0.55);

  // Wordmark, drawn rather than loaded, so export is deterministic.
  const markSize = w * 0.045;
  const markX = margin;
  const markY = h * 0.7;
  ctx.fillStyle = style.accent;
  roundRect(ctx, markX, markY, markSize, markSize, markSize * 0.26);
  ctx.fill();
  ctx.strokeStyle = style.dark ? '#0b0908' : '#fff';
  ctx.lineWidth = w * 0.0024;
  ctx.beginPath();
  ctx.moveTo(markX + markSize * 0.25, markY + markSize * 0.5);
  ctx.lineTo(markX + markSize * 0.44, markY + markSize * 0.3);
  ctx.lineTo(markX + markSize * 0.62, markY + markSize * 0.58);
  ctx.lineTo(markX + markSize * 0.78, markY + markSize * 0.38);
  ctx.stroke();
  ctx.font = fontOf(style, w * 0.022, 600, style.display);
  ctx.fillStyle = style.ink;
  ctx.fillText('mindflow', markX + markSize * 1.3, markY + markSize * 0.68);

  // A final light bloom.
  const bloom = ctx.createRadialGradient(w * 0.78, h * 0.3, 0, w * 0.78, h * 0.3, w * 0.28);
  bloom.addColorStop(0, `${style.accent}${Math.round(30 * p).toString(16).padStart(2, '0')}`);
  bloom.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = bloom;
  ctx.fillRect(0, 0, w, h);
}

/* ── Multicamera titles + captions ──────────────────────────────────────── */
function paintSceneTitle(ctx, w, h, scene, local, style, plan) {
  // Scene kinds paint their own titles; this adds the small scene index used by
  // documentary-style films.
  if (!['open', 'close'].includes(scene.kind)) return;
  const total = plan?.scenes?.length || scene.index + 1;
  ctx.font = fontOf(style, w * 0.0072, 500, style.mono);
  ctx.fillStyle = style.muted;
  ctx.textAlign = 'right';
  ctx.fillText(`${String(scene.index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`, w - w * 0.06, h * 0.12);
  ctx.textAlign = 'left';
}

function paintCaptions(ctx, w, h, scene, local, style, opts) {
  if (!opts.captions) return;
  const text = scene.caption || scene.narration;
  if (!text) return;
  const vertical = h > w;
  const margin = w * 0.06;
  const maxWidth = vertical ? w - margin * 2 : w * 0.74;
  const size = Math.max(14, w * (vertical ? 0.025 : 0.0165));
  const family = CAPTION_FONT;
  ctx.font = fontOf(style, size, 650, family);
  const lines = wrapLines(ctx, text, maxWidth).slice(0, 2);
  if (!lines.length) return;
  const lineHeight = size * 1.18;
  const totalH = lines.length * lineHeight;
  const bottomOffset = vertical ? h * 0.105 : h * 0.1;
  const top = h - bottomOffset - totalH;
  const reveal = easeOutCubic(clamp((local - 0.02) / 0.22));

  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';

  // A soft scrim keeps the Brigade Grotesque caption legible on any frame
  // while feeling like film titling rather than a UI box.
  const scrimTop = top - size * 0.85;
  const scrimBottom = top + totalH + size * 0.5;
  const scrim = ctx.createLinearGradient(0, scrimTop, 0, scrimBottom);
  const scrimColor = style.dark ? 'rgba(5,4,3,' : 'rgba(255,252,247,';
  scrim.addColorStop(0, `${scrimColor}0)`);
  scrim.addColorStop(0.35, `${scrimColor}${style.dark ? '0.5' : '0.68'})`);
  scrim.addColorStop(1, `${scrimColor}${style.dark ? '0.62' : '0.8'})`);
  ctx.fillStyle = scrim;
  ctx.fillRect(0, scrimTop, w, scrimBottom - scrimTop);

  // Thin accent rule marks the caption stack, Higgsfield-style.
  ctx.fillStyle = style.accent;
  ctx.fillRect(w / 2 - size * 0.9, top - size * 0.42, size * 1.8 * reveal, Math.max(2, size * 0.08));

  ctx.globalAlpha = reveal;
  lines.forEach((line, i) => {
    const y = top + size * 0.95 + i * lineHeight + (1 - reveal) * size * 0.25;
    ctx.save();
    ctx.shadowColor = style.dark ? 'rgba(0,0,0,0.65)' : 'rgba(255,252,247,0.65)';
    ctx.shadowBlur = size * 0.4;
    ctx.shadowOffsetY = size * 0.07;
    ctx.font = fontOf(style, size, 650, family);
    ctx.fillStyle = style.ink;
    ctx.fillText(line, w / 2, y);
    ctx.restore();
  });
  ctx.restore();
}

function paintChrome(ctx, w, h, plan, t, style, opts) {
  if (!opts.chrome) return;
  const progress = clamp(t / Math.max(0.001, plan.duration));
  ctx.fillStyle = `${style.ink}22`;
  ctx.fillRect(w * 0.06, h - 18 * (w / 1920), w * 0.88, 2);
  ctx.fillStyle = style.accent;
  ctx.fillRect(w * 0.06, h - 18 * (w / 1920), w * 0.88 * progress, 2);
}

/* ── Renderer ───────────────────────────────────────────────────────────── */
export class FilmRenderer {
  constructor({ plan, style, aspect = '16:9', quality = '1080', seed = 11 }) {
    this.plan = plan;
    this.style = typeof style === 'string' ? styleById(style) : style;
    this.aspect = aspect;
    this.quality = quality;
    this.seed = seed;
    const size = resolveSize(aspect, quality);
    this.width = size.width;
    this.height = size.height;
  }

  get duration() {
    return this.plan.duration;
  }

  draw(ctx, t, options = {}) {
    const w = this.width;
    const h = this.height;
    const { scene, index, local } = sceneAt(this.plan, t);
    ctx.save();
    ctx.clearRect(0, 0, w, h);
    paintBackdrop(ctx, w, h, this.style, t, scene);
    ctx.restore();

    // Crossfade between shots. `local` is 0–1 of the scene, so the fade is a
    // real 0.55s ramp regardless of how long the shot is.
    const fade = 0.55;
    const fadeIn = clamp(local / (fade / Math.max(0.001, scene.seconds)));
    const drawScene = (target, targetLocal, alpha) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      cameraTransform(ctx, w, h, target, targetLocal, options.camera === false ? 0 : 1);
      switch (target.kind) {
        case 'open':
          paintOpen(ctx, w, h, target, targetLocal, this.style, this.plan);
          break;
        case 'brief':
          paintBrief(ctx, w, h, target, targetLocal, this.style);
          break;
        case 'architecture':
          paintArchitecture(ctx, w, h, target, targetLocal, this.style, this.plan);
          break;
        case 'code':
          paintCode(ctx, w, h, target, targetLocal, this.style, this.plan);
          break;
        case 'evidence':
          paintEvidence(ctx, w, h, target, targetLocal, this.style);
          break;
        case 'plan':
          paintPlan(ctx, w, h, target, targetLocal, this.style);
          break;
        case 'activity':
          paintActivity(ctx, w, h, target, targetLocal, this.style);
          break;
        case 'stats':
          paintStats(ctx, w, h, target, targetLocal, this.style, this.plan);
          break;
        case 'close':
          paintClose(ctx, w, h, target, targetLocal, this.style, this.plan);
          break;
        default:
          paintStats(ctx, w, h, target, targetLocal, this.style, this.plan);
      }
      ctx.restore();
    };

    if (index > 0 && fadeIn < 1) {
      const previous = this.plan.scenes[index - 1];
      drawScene(previous, 1, 1 - fadeIn);
      drawScene(scene, local, fadeIn);
    } else {
      drawScene(scene, local, 1);
    }

    ctx.save();
    paintSceneTitle(ctx, w, h, scene, local, this.style, this.plan);
    paintCaptions(ctx, w, h, scene, local, this.style, options);
    ctx.restore();
    paintFinish(ctx, w, h, this.style, t);
    paintChrome(ctx, w, h, this.plan, t, this.style, options);
    return { scene, index, local };
  }

  thumbnail(sceneIndex) {
    const canvas = document.createElement('canvas');
    canvas.width = 320;
    canvas.height = Math.round(320 * (this.height / this.width));
    const ctx = canvas.getContext('2d');
    const scene = this.plan.scenes[sceneIndex];
    if (!scene) return canvas.toDataURL('image/jpeg', 0.7);
    const backupProps = { width: this.width, height: this.height, quality: this.quality };
    this.width = canvas.width;
    this.height = canvas.height;
    this.draw(ctx, scene.start + scene.seconds * 0.55, { captions: false, chrome: false });
    this.width = backupProps.width;
    this.height = backupProps.height;
    this.quality = backupProps.quality;
    return canvas.toDataURL('image/jpeg', 0.7);
  }
}

/* ── Audio ──────────────────────────────────────────────────────────────── */
const AudioCtor = () => window.AudioContext || window.webkitAudioContext || window.OfflineAudioContext || window.webkitOfflineAudioContext;

function noteFrequency(semitoneFromA4) {
  return 440 * Math.pow(2, semitoneFromA4 / 12);
}

function createNoiseBuffer(ctx, seconds = 1.4) {
  const length = Math.ceil(ctx.sampleRate * seconds);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
  return buffer;
}

function schedulePad(ctx, destination, start, duration, root, style) {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = style.id === 'neon' ? 1600 : style.id === 'terminal' ? 900 : 1050;
  filter.Q.value = 0.8;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.09, start + Math.min(2.2, duration * 0.3));
  gain.gain.setValueAtTime(0.09, start + duration * 0.7);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration + 1.6);

  const intervals = style.id === 'noir' ? [0, 7, 12] : style.id === 'blueprint' ? [0, 5, 12] : [0, 4, 7, 11];
  intervals.forEach((interval, i) => {
    const oscillator = ctx.createOscillator();
    oscillator.type = i === 0 ? 'sine' : 'triangle';
    oscillator.frequency.value = root * Math.pow(2, interval / 12);
    oscillator.detune.value = (i - 1) * 4;
    oscillator.connect(filter);
    oscillator.start(start);
    oscillator.stop(start + duration + 1.8);
  });
  filter.connect(gain);
  gain.connect(destination);

  // Slow filter movement keeps the pad from sounding like a held test tone.
  const lfo = ctx.createOscillator();
  const lfoGain = ctx.createGain();
  lfo.frequency.value = 0.06;
  lfoGain.gain.value = 180;
  lfo.connect(lfoGain);
  lfoGain.connect(filter.frequency);
  lfo.start(start);
  lfo.stop(start + duration + 1.8);
}

function schedulePulse(ctx, destination, start, frequency, amount = 0.05) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(frequency, start);
  oscillator.frequency.exponentialRampToValueAtTime(frequency * 0.5, start + 0.22);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(amount, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.34);
  oscillator.connect(gain);
  gain.connect(destination);
  oscillator.start(start);
  oscillator.stop(start + 0.4);
}

function scheduleWhoosh(ctx, destination, start, style) {
  const source = ctx.createBufferSource();
  source.buffer = createNoiseBuffer(ctx, 1.6);
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.Q.value = 0.8;
  filter.frequency.setValueAtTime(220, start);
  filter.frequency.exponentialRampToValueAtTime(style.id === 'neon' ? 4200 : 2400, start + 0.7);
  filter.frequency.exponentialRampToValueAtTime(300, start + 1.3);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.08, start + 0.18);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.4);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  source.start(start);
  source.stop(start + 1.5);
}

function schedulePluck(ctx, destination, start, frequency, amount = 0.035) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'triangle';
  oscillator.frequency.value = frequency;
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(amount, start + 0.01);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.5);
  oscillator.connect(gain);
  gain.connect(destination);
  oscillator.start(start);
  oscillator.stop(start + 0.55);
}

/**
 * Fetch narration, retime the storyboard so the picture follows the voice, and
 * render a mixed ambient + narration track offline. Voice failures are
 * reported, not hidden: the film still renders with music.
 */
export async function buildSoundtrack({ plan, style, voice, music = true, onProgress }) {
  const styleValue = typeof style === 'string' ? styleById(style) : style;
  const narration = {};
  const errors = [];
  if (voice) {
    for (let i = 0; i < plan.scenes.length; i++) {
      const scene = plan.scenes[i];
      if (!scene.narration) continue;
      onProgress?.({ phase: 'voice', done: i, total: plan.scenes.length, label: `Recording scene ${i + 1} of ${plan.scenes.length}` });
      try {
        const blob = await requestNarration(scene.narration, voice);
        const context = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 24000);
        const buffer = await context.decodeAudioData(await blob.arrayBuffer());
        narration[scene.id] = buffer;
      } catch (error) {
        errors.push({ scene: scene.id, message: error.message || 'Narration failed' });
      }
    }
  }

  const narrationSeconds = {};
  for (const [id, buffer] of Object.entries(narration)) narrationSeconds[id] = buffer.duration;
  const retimed = retimeStoryboard(plan, narrationSeconds);

  onProgress?.({ phase: 'mix', done: 0, total: 1, label: 'Mixing score and voice' });
  const rate = 48000;
  const length = Math.ceil((retimed.duration + 1.8) * rate);
  const context = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(2, length, rate);
  const master = context.createGain();
  master.gain.value = 0.9;
  const compressor = context.createDynamicsCompressor();
  compressor.threshold.value = -18;
  compressor.knee.value = 18;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.006;
  compressor.release.value = 0.24;
  master.connect(compressor);
  compressor.connect(context.destination);

  const musicBus = context.createGain();
  musicBus.gain.value = music ? 1 : 0;
  musicBus.connect(master);

  const voiceBus = context.createGain();
  voiceBus.gain.value = 1;
  voiceBus.connect(master);

  // Delay-based space for the score, without an impulse response asset.
  const delay = context.createDelay(1.2);
  delay.delayTime.value = 0.42;
  const feedback = context.createGain();
  feedback.gain.value = 0.28;
  const wet = context.createGain();
  wet.gain.value = 0.22;
  delay.connect(feedback);
  feedback.connect(delay);
  delay.connect(wet);
  wet.connect(musicBus);

  const roots = [55, 58, 62, 53, 60, 57, 55, 50];
  retimed.scenes.forEach((scene, i) => {
    const root = noteFrequency(roots[i % roots.length] - 55);
    schedulePad(context, musicBus, scene.start, scene.seconds, root, styleValue);
    if (music) {
      for (let beat = 0.4; beat < scene.seconds - 0.2; beat += 0.92) {
        const amount = scene.kind === 'open' || scene.kind === 'close' ? 0.018 : 0.034;
        schedulePluck(context, delay, scene.start + beat, root * (beat % 3.7 < 1.8 ? 2 : 1.5), amount);
      }
      const pulseCount = Math.floor(scene.seconds / 1.84);
      for (let k = 0; k < pulseCount; k++) {
        schedulePulse(context, musicBus, scene.start + 0.4 + k * 1.84, root * 0.5, scene.kind === 'code' ? 0.035 : 0.05);
      }
    }
    if (i > 0) scheduleWhoosh(context, musicBus, scene.start - 0.2, styleValue);
  });

  for (const [id, buffer] of Object.entries(narration)) {
    const scene = retimed.scenes.find((item) => item.id === id);
    if (!scene) continue;
    const source = context.createBufferSource();
    source.buffer = buffer;
    const gain = context.createGain();
    gain.gain.value = 1;
    source.connect(gain);
    gain.connect(voiceBus);
    source.start(scene.start + 0.4);
  }

  const rendered = await context.startRendering();
  onProgress?.({ phase: 'mix', done: 1, total: 1, label: 'Mix ready' });
  return { buffer: rendered, plan: retimed, errors, usedVoice: Object.keys(narration).length > 0 };
}

/* ── WAV + video export ─────────────────────────────────────────────────── */
export function audioBufferToWav(buffer) {
  const channels = Math.min(2, buffer.numberOfChannels);
  const length = buffer.length;
  const bytes = 44 + length * channels * 2;
  const view = new DataView(new ArrayBuffer(bytes));
  const string = (offset, value) => [...value].forEach((char, i) => view.setUint8(offset + i, char.charCodeAt(0)));
  string(0, 'RIFF');
  view.setUint32(4, bytes - 8, true);
  string(8, 'WAVE');
  string(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * 2, true);
  view.setUint16(32, channels * 2, true);
  view.setUint16(34, 16, true);
  string(36, 'data');
  view.setUint32(40, bytes - 44, true);
  const data = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  let offset = 44;
  for (let i = 0; i < length; i++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = Math.max(-1, Math.min(1, data[channel][i]));
      view.setInt16(offset, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
      offset += 2;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

export function supportedVideoMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = [
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ];
  return candidates.find((mime) => {
    try {
      return MediaRecorder.isTypeSupported(mime);
    } catch {
      return false;
    }
  }) || '';
}

export function extensionForMime(mime = '') {
  return mime.includes('mp4') ? 'mp4' : 'webm';
}

/**
 * Render the film in real time into a MediaRecorder stream. The returned blob
 * is a real video file (MP4 when the browser supports H.264, otherwise WebM).
 */
export async function exportFilm({ renderer, audioBuffer = null, fps = 30, videoBitsPerSecond = 8_000_000, onProgress, signal }) {
  if (typeof MediaRecorder === 'undefined') throw new Error('This browser cannot record video. Try Chrome, Edge or Safari.');
  const mime = supportedVideoMime();
  if (!mime) throw new Error('This browser does not support video recording.');

  const canvas = document.createElement('canvas');
  canvas.width = renderer.width;
  canvas.height = renderer.height;
  const ctx = canvas.getContext('2d', { alpha: false });
  const stream = canvas.captureStream(fps);
  let audioContext = null;
  let source = null;
  if (audioBuffer) {
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === 'suspended') await audioContext.resume();
    const destination = audioContext.createMediaStreamDestination();
    source = audioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(destination);
    const track = destination.stream.getAudioTracks()[0];
    if (track) stream.addTrack(track);
  }

  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond });
  const chunks = [];
  const done = new Promise((resolve, reject) => {
    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) chunks.push(event.data);
    };
    recorder.onerror = (event) => reject(event.error || new Error('Video recording failed'));
    recorder.onstop = () => resolve();
  });

  const startAt = performance.now();
  recorder.start(250);
  if (source) source.start(audioContext.currentTime + 0.08);
  let cancelled = false;
  await new Promise((resolve) => {
    const tick = () => {
      if (signal?.aborted) {
        cancelled = true;
        resolve();
        return;
      }
      const elapsed = (performance.now() - startAt) / 1000;
      const t = Math.min(renderer.duration, elapsed);
      renderer.draw(ctx, t, { captions: true, chrome: false });
      onProgress?.({ t, duration: renderer.duration, ratio: t / renderer.duration });
      if (elapsed >= renderer.duration + 0.35) {
        resolve();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await new Promise((resolve) => setTimeout(resolve, 180));
  try {
    recorder.stop();
  } catch {
    // already stopped
  }
  try {
    source?.stop();
    source?.disconnect();
    await audioContext?.close();
  } catch {
    // best effort
  }
  await done;
  if (cancelled) throw new DOMException('Export cancelled', 'AbortError');
  return { blob: new Blob(chunks, { type: mime }), mime, extension: extensionForMime(mime) };
}

/* ── Preview player ─────────────────────────────────────────────────────── */
export class FilmPlayer {
  constructor({ renderer, audioBuffer = null }) {
    this.renderer = renderer;
    this.audioBuffer = audioBuffer;
    this.context = null;
    this.source = null;
    this.startedAt = 0;
    this.offset = 0;
    this.playing = false;
    this.raf = 0;
    this.onTime = null;
    this.onEnd = null;
    this.canvas = null;
  }

  attach(canvas) {
    this.canvas = canvas;
    this.resize();
    this.draw(0);
  }

  resize() {
    if (!this.canvas) return;
    const width = this.renderer.width;
    const height = this.renderer.height;
    if (this.canvas.width !== width) this.canvas.width = width;
    if (this.canvas.height !== height) this.canvas.height = height;
  }

  draw(t) {
    if (!this.canvas) return;
    const ctx = this.canvas.getContext('2d', { alpha: false });
    this.renderer.draw(ctx, t, { captions: true, chrome: true });
  }

  get duration() {
    return this.renderer.duration;
  }

  currentTime() {
    if (!this.playing) return this.offset;
    const now = this.context ? this.context.currentTime : performance.now() / 1000;
    return clamp(this.offset + (now - this.startedAt), 0, this.duration);
  }

  ensureAudio() {
    if (!this.audioBuffer) return null;
    if (!this.context) {
      this.context = new (window.AudioContext || window.webkitAudioContext)();
    }
    return this.context;
  }

  async play(from = null) {
    if (this.playing) return;
    const start = from == null ? this.offset : from;
    this.offset = start >= this.duration - 0.05 ? 0 : start;
    this.playing = true;
    const context = this.ensureAudio();
    if (context && this.audioBuffer) {
      if (context.state === 'suspended') await context.resume();
      this.source = context.createBufferSource();
      this.source.buffer = this.audioBuffer;
      this.source.connect(context.destination);
      this.source.start(0, this.offset);
      this.startedAt = context.currentTime;
    } else {
      this.startedAt = performance.now() / 1000;
    }
    const tick = () => {
      if (!this.playing) return;
      const time = this.currentTime();
      this.draw(time);
      this.onTime?.(time, this.duration);
      if (time >= this.duration) {
        this.pause();
        this.offset = 0;
        this.onEnd?.();
        return;
      }
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  pause() {
    if (!this.playing) return;
    this.offset = this.currentTime();
    this.playing = false;
    cancelAnimationFrame(this.raf);
    try {
      this.source?.stop();
      this.source?.disconnect();
    } catch {
      // already stopped
    }
    this.source = null;
  }

  seek(t) {
    const wasPlaying = this.playing;
    this.pause();
    this.offset = clamp(t, 0, this.duration);
    this.draw(this.offset);
    this.onTime?.(this.offset, this.duration);
    if (wasPlaying) this.play(this.offset);
  }

  destroy() {
    this.pause();
    this.context?.close?.();
    this.context = null;
  }
}
