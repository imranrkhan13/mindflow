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
import { answerClaims, prLabelFromUrl, stripMarkdown, trimClause } from './activity.js';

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
/* Turn the user's most recent activity into a compact cinematic title card.
   The details live in the diagram scenes that follow, so the card never
   repeats the answer as body copy. */
function activitySceneData(activity, footage) {
  const model = footage.model;
  if (!activity || activity.kind === 'overview') return null;

  if (activity.kind === 'review') {
    const label = prLabelFromUrl(activity.url) || 'Recent pull request';
    const files = Array.isArray(activity.files) ? activity.files : [];
    const meta = [
      ...(files.length ? [`${files.length} changed file${files.length === 1 ? '' : 's'}`] : []),
      ...(activity.sources?.length ? [`${activity.sources.length} source window${activity.sources.length === 1 ? '' : 's'}`] : []),
    ];
    return {
      minimum: 4.8,
      title: label,
      kicker: 'YOUR RECENT PR REVIEW',
      subtitle: stripMarkdown(activity.url || ''),
      points: [],
      meta,
      beats: ['Pull request', 'Findings', 'Cited lines'],
      narration: `Your last pull request review: ${label}. ${meta.join(', ')}. Here is what the review found and the lines behind it.`,
      caption: `Recent PR review · ${meta.join(' · ') || 'source windows'}`,
      camera: 'push',
      activityKind: 'review',
    };
  }

  if (activity.kind === 'file') {
    const file = model.files.find((item) => item.path === activity.path);
    const excerpt = (footage.excerpts || []).find((item) => item.path === activity.path);
    const name = activity.path.split('/').pop() || activity.path;
    const role = file ? roleFor(file) : excerpt?.role || 'a file in the snapshot';
    const meta = [
      ...(excerpt?.lines ? [`${excerpt.lines} lines`] : []),
      ...(excerpt?.language ? [excerpt.language] : []),
    ];
    return {
      minimum: 4.6,
      title: name,
      kicker: 'YOUR RECENT FILE',
      subtitle: activity.path,
      points: [],
      meta,
      beats: ['File', 'Declarations', 'Imports'],
      narration: `Your last file: ${name}, ${role}. Here is what it declares and how it connects.`,
      caption: `Recent file · ${meta.join(' · ') || role}`,
      camera: 'push',
      activityKind: 'file',
    };
  }

  const isBuild = Boolean(activity.plan?.steps?.length);
  const word =
    { ask: 'question', explain: 'explanation', architecture: 'architecture question', interview: 'interview answer' }[
      activity.tab
    ] || 'question';
  const meta = [
    ...(activity.sources?.length ? [`${activity.sources.length} cited source${activity.sources.length === 1 ? '' : 's'}`] : []),
    ...(activity.plan?.steps?.length ? [`${activity.plan.steps.length} build steps`] : []),
  ];
  const question = trimClause(activity.question, 160) || 'Your recent question';
  return {
    minimum: 4.6,
    title: question,
    kicker: isBuild ? 'YOUR RECENT BUILD PLAN' : `YOUR RECENT ${word.toUpperCase()}`,
    subtitle: activity.tab === 'ask' ? '' : word,
    points: [],
    meta,
    beats: isBuild
      ? ['Question', 'Build plan', 'Wired files']
      : ['Question', 'Answer claims', 'Cited sources'],
    narration: isBuild
      ? `You asked how to build this: ${question}. Here is the source-mapped plan.`
      : `You asked: ${question}. Here is how the answer is built from the code.`,
    caption: `${isBuild ? 'Build plan' : 'Recent question'} · ${meta.join(' · ') || 'source-grounded'}`,
    camera: 'push',
    activityKind: 'chat',
  };
}

function sourceCard(source, index) {
  return {
    id: source?.id || `S${index + 1}`,
    path: source?.path || '',
    start: Number(source?.start) || 1,
    end: Number(source?.end) || Number(source?.start) || 1,
  };
}

function basename(path = '') {
  return String(path).split('/').pop() || path;
}

/* Question → claims → cited source windows. Every arrow mirrors a real [S#]
   citation in the answer (or, failing that, the retrieved evidence windows). */
function answerSceneData(activity, footage) {
  if (!activity || activity.kind === 'file' || activity.plan?.steps?.length) return null;
  const claims = answerClaims(activity.answer, 3, 190);
  if (!claims.length) return null;
  const rawSources = (footage.sources?.length ? footage.sources : activity.sources) || [];
  const cited = new Set(claims.flatMap((claim) => claim.citations));
  const orderedSources = [
    ...rawSources.filter((source) => cited.has(source.id)),
    ...rawSources.filter((source) => !cited.has(source.id)),
  ];
  const sources = orderedSources.slice(0, 5).map(sourceCard);
  const sourceIds = new Set(sources.map((source) => source.id));
  const linkedClaims = claims.map((claim) => ({
    ...claim,
    cites: claim.citations.filter((id) => sourceIds.has(id)),
  }));
  const files = [...new Set(sources.map((source) => basename(source.path) || source.path))];
  const isReview = activity.kind === 'review';
  const label = isReview ? prLabelFromUrl(activity.url) || 'the pull request' : '';
  const question = isReview ? `Reviewing ${label}` : trimClause(activity.question, 120);
  const claimLabel = isReview ? 'finding' : 'claim';
  const narration = sources.length
    ? isReview
      ? `How the review answers ${label}: it draws on ${sources.length} source window${sources.length === 1 ? '' : 's'} from ${listWords(files, 3)}. Each finding links to the lines behind it.`
      : `How the answer is built: ${question}. Retrieval pulls ${sources.length} source window${sources.length === 1 ? '' : 's'} from ${listWords(files, 3)}. Each claim links back to its lines.`
    : `How the answer is built: ${question}. The answer makes ${linkedClaims.length} source-linked ${claimLabel}${linkedClaims.length === 1 ? '' : 's'}.`;
  return {
    minimum: 7.2,
    title: isReview ? 'How the review answers' : 'How the answer is built',
    kicker: isReview ? 'FINDINGS → EVIDENCE' : 'QUESTION → EVIDENCE → ANSWER',
    question,
    claims: linkedClaims,
    sources,
    isReview,
    narration,
    caption: sources.length
      ? `${linkedClaims.length} ${claimLabel}${linkedClaims.length === 1 ? '' : 's'} traced to ${sources.length} cited window${sources.length === 1 ? '' : 's'}`
      : `${linkedClaims.length} ${claimLabel}${linkedClaims.length === 1 ? '' : 's'}`,
    camera: 'pan',
  };
}

function resolvedEdgeLabel(edge) {
  const names = (edge.names || []).filter(Boolean);
  if (!names.length) return '';
  return names.slice(0, 2).join(', ');
}

/* Static import graph around the files in play. If no import edge touches
   them, fall back to a real file-anatomy diagram (declarations + imports). */
function connectionSceneData(footage, activity, build) {
  const model = footage.model;
  const fileSet = new Set(model.files.map((file) => file.path));
  const rawEdges = footage.importEdges || model.importEdges || [];
  const validEdges = rawEdges.filter(
    (edge) => edge && edge.source && edge.target && edge.source !== edge.target && fileSet.has(edge.source) && fileSet.has(edge.target),
  );

  const focusList = [];
  const addFocus = (path) => {
    if (path && fileSet.has(path) && !focusList.includes(path)) focusList.push(path);
  };
  // Files the user is actually looking at: the opened file, reviewed files,
  // build-plan steps, or the first cited source for a question.
  const primaryPaths = [];
  const addPrimary = (path) => {
    if (path && fileSet.has(path) && !primaryPaths.includes(path)) primaryPaths.push(path);
  };
  if (activity) {
    if (activity.kind === 'file') {
      addPrimary(activity.path);
      addFocus(activity.path);
    }
    if (activity.kind === 'review') {
      for (const entry of activity.files || []) addFocus(typeof entry === 'string' ? entry : entry?.path);
      for (const entry of activity.files || []) addPrimary(typeof entry === 'string' ? entry : entry?.path);
    }
    for (const step of build?.steps || []) addPrimary(step.path);
    for (const source of footage.sources || activity.sources || []) addFocus(source?.path);
    if (!primaryPaths.length) {
      const firstSource = (footage.sources || activity.sources || [])[0]?.path;
      addPrimary(firstSource);
    }
    for (const step of build?.steps || []) addFocus(step.path);
  }
  const focusSet = new Set(focusList);
  const primarySet = new Set(primaryPaths);

  let picked = [];
  if (primarySet.size) {
    // Stay anchored to the subject in hand: only edges that touch it.
    picked = validEdges.filter((edge) => primarySet.has(edge.source) || primarySet.has(edge.target));
  } else if (focusList.length) {
    const both = validEdges.filter((edge) => focusSet.has(edge.source) && focusSet.has(edge.target));
    const touching = validEdges.filter(
      (edge) => (focusSet.has(edge.source) || focusSet.has(edge.target)) && !(focusSet.has(edge.source) && focusSet.has(edge.target)),
    );
    picked = [...both, ...touching].slice(0, 10);
  } else if (validEdges.length) {
    const degree = new Map();
    for (const edge of validEdges) {
      degree.set(edge.source, (degree.get(edge.source) || 0) + 1);
      degree.set(edge.target, (degree.get(edge.target) || 0) + 1);
    }
    const top = new Set([...degree.entries()].sort((a, b) => b[1] - a[1]).slice(0, 9).map(([path]) => path));
    picked = validEdges.filter((edge) => top.has(edge.source) && top.has(edge.target)).slice(0, 12);
    if (!picked.length) picked = validEdges.slice(0, 8);
  }

  if (picked.length) {
    // Collapse parallel imports between the same two files into one edge.
    const merged = new Map();
    for (const edge of picked) {
      const key = `${edge.source}→${edge.target}`;
      if (!merged.has(key)) merged.set(key, { ...edge, count: 1 });
      else {
        const current = merged.get(key);
        current.count += 1;
        current.names = [...new Set([...(current.names || []), ...(edge.names || [])])];
        current.line = Math.min(Number(current.line) || Infinity, Number(edge.line) || Infinity) || current.line;
      }
    }
    const edges = [...merged.values()].map((edge) => ({ ...edge, line: Number(edge.line) || 0 }));
    const nodeOrder = [...new Set(edges.flatMap((edge) => [edge.source, edge.target]))].sort((a, b) => {
      const af = focusSet.has(a) ? 0 : 1;
      const bf = focusSet.has(b) ? 0 : 1;
      return af - bf;
    });
    const nodePaths = nodeOrder.slice(0, 9);
    const nodeSet = new Set(nodePaths);
    const shownEdges = edges.filter((edge) => nodeSet.has(edge.source) && nodeSet.has(edge.target)).slice(0, 12);
    const nodes = nodePaths.map((path) => ({
      id: path,
      path,
      label: basename(path),
      focus: focusSet.has(path),
      declarations: excerptFor(path, footage)?.declarations || [],
    }));
    const described = shownEdges.slice(0, 3).map((edge) => {
      const names = resolvedEdgeLabel(edge);
      const arrow = names ? `imports ${names} from` : 'imports';
      return `${basename(edge.source)} ${arrow} ${basename(edge.target)}${edge.line ? ` on line ${edge.line}` : ''}`;
    });
    const lead = activity ? 'The files in play connect through' : 'Across the repository,';
    return {
      minimum: 6.4,
      mode: 'graph',
      title: activity ? 'How the code connects' : 'How the modules connect',
      kicker: 'STATIC IMPORT MAP',
      nodes,
      edges: shownEdges,
      focusIds: [...focusSet],
      edgesCount: shownEdges.length,
      narration: `${lead} ${shownEdges.length} static import link${shownEdges.length === 1 ? '' : 's'}. ${described.join('. ')}.`.trim(),
      caption: `${shownEdges.length} static import${shownEdges.length === 1 ? '' : 's'} · ${nodes.length} files · not a runtime trace`,
      camera: 'orbit',
    };
  }

  if (!activity) return null;

  // No import edges touch these files. Show the real anatomy of the lead file.
  const candidatePaths = [
    ...primaryPaths,
    ...(build?.steps || []).map((step) => step.path),
    ...(footage.sources?.length ? footage.sources : activity.sources || []).map((source) => source?.path),
    ...focusList,
  ].filter((path, index, all) => path && all.indexOf(path) === index);
  let primaryPath = '';
  let excerpt = null;
  for (const path of candidatePaths) {
    const candidate = excerptFor(path, footage);
    if (!candidate) continue;
    if ((candidate.declarations || []).length || (candidate.importDetails || []).length) {
      primaryPath = path;
      excerpt = candidate;
      break;
    }
  }
  if (!excerpt) return null;
  const declarations = (excerpt.declarations || []).slice(0, 5);
  const imports = (excerpt.importDetails || [])
    .filter((item) => !item.target)
    .map((item) => item.spec)
    .filter((spec, i, all) => spec && all.indexOf(spec) === i)
    .slice(0, 4);
  if (!declarations.length && !imports.length) return null;
  const name = basename(primaryPath);
  const declaredLine = declarations.length
    ? `It declares ${listWords(declarations, 4)}.`
    : '';
  const importLine = imports.length
    ? `It imports ${listWords(imports, 3)}.`
    : 'No static import links connect it to other files in this snapshot.';
  // Add a node for the primary file's own resolved imports when possible.
  const internalImports = (excerpt.importDetails || []).filter((item) => item.target && fileSet.has(item.target));
  const nodes = [
    { id: primaryPath, path: primaryPath, label: name, focus: true, declarations },
    ...(imports.length
      ? imports.map((spec) => ({ id: `ext:${spec}`, path: spec, label: spec, external: true }))
      : []),
  ];
  return {
    minimum: 6,
    mode: 'anatomy',
    title: `Inside ${name}`,
    kicker: 'WHAT THE FILE DECLARES',
    primary: { path: primaryPath, label: name, declarations, imports },
    nodes,
    edges: [],
    focusIds: [primaryPath],
    narration: `${name}: ${declaredLine} ${importLine} ${internalImports.length ? `${internalImports.length} internal import${internalImports.length === 1 ? '' : 's'} resolved in the snapshot.` : ''}`.replace(/\s+/g, ' ').trim(),
    caption: `${name} · ${declarations.length} declaration${declarations.length === 1 ? '' : 's'} · ${imports.length ? `${imports.length} external import${imports.length === 1 ? '' : 's'}` : 'no static imports'}`,
    camera: 'drift',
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
      links: model.clusterLinks.slice(0, 16),
      camera: 'orbit',
    });
  }

  // A build question produces a real implementation plan. Put it in the film so
  // the video explains the same verified steps the answer does.
  let planPushed = false;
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
      question: active?.question || '',
      steps,
      narration: `The plan has ${build.steps.length} steps. ${names.join('. ')}. ${more}`,
      caption: `${steps.length} source-anchored steps · ordered by real imports`,
      camera: 'pan',
    });
    planPushed = true;
  }

  // For a question or review, draw how the answer is built: question cards,
  // literal claims, and the cited source windows each claim points to.
  let answerPushed = false;
  if (active && !planPushed) {
    const answerScene = answerSceneData(active, footage);
    if (answerScene) {
      push('answer', answerScene);
      answerPushed = true;
    }
  }

  // Draw the static import map around the files in play (or the lead file's
  // real declarations/imports when no import edge touches them).
  if (active || model.importEdges?.length) {
    const connections = connectionSceneData(footage, active, build);
    if (connections) push('connections', connections);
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
  const graphEdges = footage.importEdges || model.importEdges || [];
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
    const outbound = graphEdges
      .filter((edge) => edge.source === file.path)
      .slice(0, 3)
      .map((edge) => ({ path: edge.target, line: edge.line, names: edge.names || [] }));
    const inbound = graphEdges
      .filter((edge) => edge.target === file.path)
      .slice(0, 3)
      .map((edge) => ({ path: edge.source, line: edge.line }));
    const connections = { imports: outbound, importedBy: inbound };
    const importedByLine = inbound.length
      ? `Imported by ${listWords(inbound.map((edge) => basename(edge.path)), 2)}.`
      : '';
    const explain = [
      declared.length ? `It defines ${listWords(declared, 2)}.` : '',
      imported.length ? `It depends on ${listWords(imported, 2)}.` : '',
      importedByLine,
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
      connections,
      narration: `${shortPath(file.path)} — ${role}. ${lineCount ? `${lineCount} lines` : sizeLabel} of ${meta.name}. ${explain}`,
      caption: `${file.path} · ${kindLabel(kind)}`,
      camera: index % 2 ? 'pan' : 'push',
    });
  }

  if (footage.sources?.length && !answerPushed) {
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

  if (!active) {
    push('stats', {
      minimum: 5.4,
      title: 'The numbers',
      kicker: 'BEHIND THE MAP',
      narration: `${stats.files} files. ${measure.formatted} ${measure.label}. ${stats.tests} tests. ${stats.imports} static imports.`,
      caption: `${stats.files} files · ${measure.formatted} ${measure.label} · ${stats.tests} tests`,
      camera: 'drift',
    });
  }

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
      if (['activity', 'plan', 'answer', 'connections'].includes(scene.kind)) continue;
      // Lower-priority support goes first. Extra code is dropped only after
      // stats, evidence and the director's note.
      const priority = scene.kind === 'brief' ? 0 : scene.kind === 'stats' ? 1 : scene.kind === 'evidence' ? 1.5 : scene.kind === 'code' ? 2 : 3;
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
  const knownFiles = new Set(model.files.map((file) => file.path));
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
      const importDetails = parseImportsDetailed(clean)
        .slice(0, 12)
        .map((detail) => ({
          ...detail,
          target: resolveImportTarget(detail.spec, path, knownFiles),
        }));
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
        declarations: declarationsIn(clean),
        imports: [...new Set(importDetails.map((detail) => detail.spec))].slice(0, 6),
        importDetails,
      });
      tour.push({ path, role: roleFor(file), kind: file.kind || 'code' });
    } catch {
      // A single missing file must not break the film. The scene falls back to
      // the path and metadata that the snapshot already proved.
    }
  }
  // Real static import edges: the snapshot's own graph plus every import
  // statement that resolves to an indexed file in the fetched source.
  const edgeMap = new Map();
  const addEdge = (edge) => {
    if (!edge?.source || !edge?.target || edge.source === edge.target) return;
    if (!knownFiles.has(edge.source) || !knownFiles.has(edge.target)) return;
    const key = `${edge.source}→${edge.target}`;
    const current = edgeMap.get(key);
    if (!current) {
      edgeMap.set(key, {
        source: edge.source,
        target: edge.target,
        line: Number(edge.line) || 0,
        kind: edge.kind || 'import',
        names: edge.names || [],
        count: edge.count || 1,
      });
      return;
    }
    current.count += edge.count || 1;
    current.names = [...new Set([...(current.names || []), ...(edge.names || [])])].slice(0, 4);
    const lines = [current.line, Number(edge.line) || 0].filter(Boolean);
    current.line = lines.length ? Math.min(...lines) : 0;
  };
  for (const edge of model.importEdges || []) addEdge(edge);
  for (const excerpt of excerpts) {
    for (const detail of excerpt.importDetails || []) {
      if (detail.target) {
        addEdge({
          source: excerpt.path,
          target: detail.target,
          line: detail.line,
          kind: 'import',
          names: detail.names,
        });
      }
    }
  }
  const importEdges = [...edgeMap.values()];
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
    importEdges,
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
    /\bmodule\.exports\s*=\s*(?:async\s+)?function\s*([A-Za-z_$][\w$]*)?/,
    /\bmodule\.exports\s*=\s*([A-Za-z_$][\w$]*)\s*;?\s*$/,
    /\bexports\.([A-Za-z_$][\w$]*)\s*=/,
    /\bdef\s+([A-Za-z_]\w*)/,
    /\b(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/,
    /\b(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*=/,
    /\bfunc\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)/,
    /\bfn\s+([A-Za-z_]\w*)/,
    /\b(?:pub\s+)?struct\s+([A-Za-z_]\w*)/,
  ];
  for (const line of lines) {
    for (const pattern of patterns) {
      const match = line.match(pattern);
      const name = match && (match[1] || 'module.exports');
      if (name && !found.includes(name)) found.push(name);
    }
  }
  return found.slice(0, 6);
}

function cleanImportNames(raw = '') {
  return String(raw || '')
    .replace(/[{}*]/g, ' ')
    .replace(/\bas\b/g, ' ')
    .split(',')
    .map((part) => part.trim().split(/\s+/).filter(Boolean).pop())
    .filter(Boolean)
    .slice(0, 3);
}

function importStatement(line = '') {
  const esm = line.match(/^\s*import\s+(?:([\s\S]*?)\s+from\s+)?['"]([^'"]+)['"]/);
  if (esm) return { spec: esm[2], names: cleanImportNames(esm[1]) };
  const python = line.match(/^\s*from\s+([.\w]+)\s+import\s+(.+)$/);
  if (python) return { spec: python[1], names: cleanImportNames(python[2]) };
  const common = line.match(/^\s*(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*require\(['"]([^'"]+)['"]\)/);
  if (common) return { spec: common[2], names: [common[1]] };
  const bareRequire = line.match(/^\s*require\(['"]([^'"]+)['"]\)/);
  if (bareRequire) return { spec: bareRequire[1], names: [] };
  return null;
}

function parseImportsDetailed(lines = []) {
  const found = [];
  lines.forEach((line, index) => {
    if (line.length > 400) return;
    // A grouped import can span several lines:
    //   import {
    //     alpha,
    //     beta,
    //   } from './module.js';
    // Join the statement before parsing so the resolved edge carries its names.
    let match = importStatement(line);
    if (!match && /^\s*import\b/.test(line) && !/['"]/.test(line)) {
      match = importStatement(lines.slice(index, index + 8).join(' '));
    }
    if (!match) return;
    if (found.some((item) => item.spec === match.spec && item.line === index + 1)) return;
    found.push({ spec: match.spec, names: match.names, line: index + 1 });
  });
  return found;
}

function importsIn(lines = []) {
  const found = [];
  for (const item of parseImportsDetailed(lines)) {
    if (!found.includes(item.spec)) found.push(item.spec);
  }
  return found.slice(0, 6);
}

const RESOLVABLE_EXTENSIONS = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.py', '.pyi', '.json', '.vue', '.svelte', '.go', '.rs'];

function normalizePosixPath(value = '') {
  const stack = [];
  for (const part of String(value).split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (!stack.length) return '';
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

/* Resolve a literal import specifier to a file that really exists in the
   snapshot. Anything ambiguous (aliases, bare packages) returns '' rather
   than guessing an edge that may not exist. */
function resolveImportTarget(spec, fromPath, fileSet) {
  const clean = String(spec || '').trim();
  if (!clean || !fromPath) return '';
  const isPython = /\.pyi?$/i.test(fromPath);
  const dir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/')) : '';
  const candidates = [];
  if (clean.startsWith('.')) {
    if (isPython) {
      const dots = clean.match(/^\.+/)?.[0].length || 1;
      const rest = clean.slice(dots).replace(/^\.+/, '');
      let baseParts = dir ? dir.split('/') : [];
      for (let i = 1; i < dots; i++) baseParts = baseParts.slice(0, -1);
      const restParts = rest ? rest.split('.') : [];
      candidates.push([...baseParts, ...restParts].join('/'));
    } else {
      candidates.push(normalizePosixPath(`${dir ? `${dir}/` : ''}${clean}`));
    }
  } else if (clean.startsWith('/')) {
    candidates.push(normalizePosixPath(clean.slice(1)));
  } else if (isPython) {
    candidates.push(clean.split('.').join('/'));
  } else {
    return '';
  }
  for (const base of candidates) {
    if (!base) continue;
    const tries = [base];
    if (!/\.[A-Za-z0-9]+$/.test(base)) {
      for (const ext of RESOLVABLE_EXTENSIONS) tries.push(`${base}${ext}`);
      for (const ext of RESOLVABLE_EXTENSIONS) tries.push(`${base}/index${ext}`);
    }
    if (isPython) tries.push(`${base}/__init__.py`);
    for (const candidate of tries) {
      if (candidate !== fromPath && fileSet.has(candidate)) return candidate;
    }
  }
  if (isPython) {
    const suffix = clean.split('.').join('/');
    const matches = [...fileSet].filter(
      (path) =>
        path === `${suffix}.py` ||
        path.endsWith(`/${suffix}.py`) ||
        path === `${suffix}/__init__.py` ||
        path.endsWith(`/${suffix}/__init__.py`),
    );
    if (matches.length === 1) return matches[0];
  }
  return '';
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

// Diagram scenes carry dense labels and cards; keeping their vignette gentle
// preserves contrast on the outer columns while the film still has depth.
const DIAGRAM_SCENES = new Set(['answer', 'connections', 'plan', 'architecture']);

function paintFinish(ctx, w, h, style, t, scene = null) {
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
    const strength = style.vignette * (DIAGRAM_SCENES.has(scene?.kind) ? 0.42 : 1);
    const vignette = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.28, w / 2, h / 2, Math.max(w, h) * 0.78);
    vignette.addColorStop(0, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, `rgba(0,0,0,${strength})`);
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

  // Real area-to-area import links when the snapshot exposes them.
  const linkList = (scene.links || []).filter((link) => {
    return shown.some((node) => node.id === link.from) && shown.some((node) => node.id === link.to) && link.from !== link.to;
  });
  if (linkList.length) {
    const byId = new Map(shown.map((node) => [node.id, node]));
    ctx.save();
    for (const link of linkList.slice(0, 14)) {
      const from = byId.get(link.from);
      const to = byId.get(link.to);
      if (!from || !to) continue;
      const fr = (from.size * from.depth) + 8 * (w / 1920);
      const tr = (to.size * to.depth) + 12 * (w / 1920);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const len = Math.hypot(dx, dy) || 1;
      const p0 = { x: from.x + (dx / len) * fr, y: from.y + (dy / len) * fr };
      const p1 = { x: to.x - (dx / len) * tr, y: to.y - (dy / len) * tr };
      const bend = (from.index % 2 ? 1 : -1) * Math.min(60 * (w / 1920), len * 0.14);
      const control = { x: (p0.x + p1.x) / 2 - (dy / len) * bend, y: (p0.y + p1.y) / 2 + (dx / len) * bend };
      const progress = clamp((local - 0.2) / 0.5);
      ctx.globalAlpha = clamp(0.2 + Math.min(0.5, (link.count || 1) * 0.14), 0.2, 0.7) * progress;
      ctx.strokeStyle = from.color || style.accent;
      ctx.fillStyle = from.color || style.accent;
      ctx.lineWidth = Math.max(1, Math.min(2.6, 0.8 + (link.count || 1) * 0.35) * (w / 1920));
      strokeQuadArrow(ctx, p0, control, p1, progress, 6 * (w / 1920));
    }
    ctx.restore();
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

  // Real import links drawn as a rail above the code window.
  const connections = scene.connections || {};
  const railItems = [
    ...(connections.imports || []).slice(0, 2).map((edge) => ({ dir: '→', verb: 'imports', edge })),
    ...(connections.importedBy || []).slice(0, 2).map((edge) => ({ dir: '←', verb: 'imported by', edge })),
  ];
  if (railItems.length) {
    const chipSize = Math.max(9, w * (vertical ? 0.0125 : 0.0078));
    let cursor = margin;
    const railY = h * 0.228;
    railItems.forEach(({ dir, verb, edge }) => {
      const names = (edge.names || []).slice(0, 2).join(', ');
      const target = basename(edge.path || '');
      const detail = [names, edge.line ? `L${edge.line}` : ''].filter(Boolean).join(' · ');
      const label = `${dir} ${verb} ${target}${detail ? ` — ${detail}` : ''}`;
      ctx.font = fontOf(style, chipSize, 550, style.mono);
      const labelWidth = ctx.measureText(label).width;
      const maxChip = w * (vertical ? 0.86 : 0.42);
      const shown = labelWidth + chipSize * 1.6 > maxChip && cursor > margin + w * 0.3 ? null : fitText(ctx, label, maxChip - chipSize * 1.6);
      if (!shown) return;
      const chipW = ctx.measureText(shown).width + chipSize * 1.6;
      const chipH = chipSize * 1.85;
      ctx.fillStyle = verb === 'imports' ? `${style.accent}22` : `${style.accent2}18`;
      roundRect(ctx, cursor, railY, chipW, chipH, chipH / 2);
      ctx.fill();
      ctx.strokeStyle = `${verb === 'imports' ? style.accent : style.accent2}55`;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = verb === 'imports' ? style.accent2 : style.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(shown, cursor + chipSize * 0.8, railY + chipH / 2 + chipSize * 0.06);
      ctx.textBaseline = 'alphabetic';
      cursor += chipW + chipSize * 0.7;
    });
  }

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

/* ── Diagram helpers ────────────────────────────────────────────────────── */
function quadPoint(from, control, to, t) {
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * control.y + t * t * to.y,
  };
}

function strokeQuadArrow(ctx, from, control, to, progress = 1, arrowSize = 8) {
  const p = clamp(progress);
  if (p <= 0.01) return;
  const steps = Math.max(2, Math.ceil(28 * p));
  ctx.beginPath();
  ctx.moveTo(from.x, from.y);
  for (let i = 1; i <= steps; i++) {
    const point = quadPoint(from, control, to, (i / steps) * p);
    ctx.lineTo(point.x, point.y);
  }
  ctx.stroke();
  if (p > 0.55) {
    const angle = Math.atan2(to.y - control.y, to.x - control.x);
    const size = arrowSize * clamp((p - 0.55) / 0.35);
    ctx.beginPath();
    ctx.moveTo(to.x, to.y);
    ctx.lineTo(to.x - Math.cos(angle - 0.42) * size, to.y - Math.sin(angle - 0.42) * size);
    ctx.lineTo(to.x - Math.cos(angle + 0.42) * size, to.y - Math.sin(angle + 0.42) * size);
    ctx.closePath();
    ctx.fill();
  }
}

function boxAnchor(box, toward) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (!dx && !dy) return { x: cx, y: cy };
  const sx = dx ? box.w / 2 / Math.abs(dx) : Infinity;
  const sy = dy ? box.h / 2 / Math.abs(dy) : Infinity;
  const scale = Math.min(sx, sy);
  return { x: cx + dx * scale, y: cy + dy * scale };
}

function fitText(ctx, text, maxWidth) {
  const value = String(text || '');
  if (ctx.measureText(value).width <= maxWidth) return value;
  let cut = value;
  while (cut.length > 3 && ctx.measureText(`${cut}…`).width > maxWidth) cut = cut.slice(0, -1);
  return cut.length ? `${cut}…` : '';
}

function fitWrapped(ctx, text, maxWidth, maxHeight, maxLines, maxSize, minSize, weight, family, lineFactor = 1.26) {
  let size = maxSize;
  let wrapped = [String(text || '')];
  for (let guard = 0; guard < 40; guard++) {
    ctx.font = fontOf({ display: family }, size, weight);
    wrapped = wrapLines(ctx, String(text || ''), maxWidth);
    const fitsHeight = wrapped.length * size * lineFactor <= maxHeight;
    const fitsLines = wrapped.length <= maxLines;
    const fitsWidth = !wrapped.length || Math.max(...wrapped.map((line) => ctx.measureText(line).width)) <= maxWidth + 1;
    if (fitsHeight && fitsLines && fitsWidth) break;
    if (size <= minSize) break;
    size -= 1;
  }
  ctx.font = fontOf({ display: family }, size, weight);
  const lines = wrapLines(ctx, String(text || ''), maxWidth).slice(0, maxLines);
  return { size, lines };
}

function drawPill(ctx, style, text, x, y, size, color = style.accent, filled = false) {
  const value = String(text || '');
  ctx.font = fontOf(style, size, 600, style.mono);
  const width = Math.max(size * 2.1, ctx.measureText(value).width + size * 1.25);
  const height = size * 1.7;
  ctx.save();
  ctx.fillStyle = filled ? color : `${color}22`;
  roundRect(ctx, x, y, width, height, height / 2);
  ctx.fill();
  ctx.strokeStyle = `${color}66`;
  ctx.lineWidth = Math.max(1, size * 0.05);
  ctx.stroke();
  ctx.fillStyle = filled ? (style.dark ? '#1b120d' : '#fffaf3') : color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(value, x + size * 0.62, y + height / 2 + size * 0.05);
  ctx.restore();
  return width;
}

function drawDiagramCard(ctx, style, box, opts = {}) {
  const radius = Math.max(8, box.h * 0.12);
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.35)';
  ctx.shadowBlur = 26 * (opts.scale || 1);
  ctx.shadowOffsetY = 10 * (opts.scale || 1);
  ctx.fillStyle = style.panel;
  roundRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.fill();
  ctx.restore();
  ctx.save();
  ctx.strokeStyle = opts.accent ? `${style.accent}99` : style.line;
  ctx.lineWidth = opts.accent ? Math.max(1.4, box.h * 0.012) : 1;
  roundRect(ctx, box.x, box.y, box.w, box.h, radius);
  ctx.stroke();
  ctx.restore();
}

/* Question → claims → cited source windows, drawn as a real evidence diagram. */
function paintAnswer(ctx, w, h, scene, local, style) {
  const vertical = h > w * 1.15;
  const margin = w * (vertical ? 0.065 : 0.06);
  const unit = vertical ? w : Math.min(w, h * 1.78);
  const claims = scene.claims || [];
  const sources = scene.sources || [];
  const scale = unit / 1920;
  const anyCitations = claims.some((claim) => claim.citations?.length);

  drawKicker(ctx, style, scene.kicker || 'HOW THE ANSWER IS BUILT', margin, h * 0.105, Math.max(11, w * 0.0074));
  ctx.textAlign = 'left';
  const titleSize = fitFont(ctx, scene.title || 'How the answer is built', w * (vertical ? 0.82 : 0.6), unit * (vertical ? 0.045 : 0.034), unit * 0.022, 600, style.display);
  ctx.font = fontOf(style, titleSize, 600);
  ctx.fillStyle = style.ink;
  ctx.fillText(scene.title || 'How the answer is built', margin, h * (vertical ? 0.168 : 0.178));
  if (!vertical) {
    ctx.textAlign = 'right';
    ctx.font = fontOf(style, Math.max(10, w * 0.008), 500, style.mono);
    ctx.fillStyle = style.muted;
    ctx.fillText(`${claims.length} claim${claims.length === 1 ? '' : 's'} → ${sources.length} cited window${sources.length === 1 ? '' : 's'}`, w - margin, h * 0.178);
    ctx.font = fontOf(style, Math.max(9, unit * 0.0082), 400, style.mono);
    ctx.fillText(
      fitText(ctx, anyCitations ? 'Each arrow follows an [S#] citation in the answer' : 'Arrows show retrieved windows supplied as evidence', w * 0.5),
      w - margin,
      h * 0.203,
    );
    ctx.textAlign = 'left';
  } else {
    ctx.fillStyle = style.muted;
    ctx.font = fontOf(style, Math.max(9, unit * 0.011), 400, style.mono);
    ctx.fillText(
      fitText(ctx, anyCitations ? 'Each arrow follows an [S#] citation in the answer' : 'Arrows show retrieved windows supplied as evidence', w - margin * 2),
      margin,
      h * 0.197,
    );
  }

  const contentTop = h * (vertical ? 0.22 : 0.25);
  const contentBottom = h * (vertical ? 0.83 : 0.835);
  const contentH = contentBottom - contentTop;
  const pad = Math.max(10, (vertical ? w * 0.028 : w * 0.015));
  const radius = Math.max(10, 16 * scale);

  let questionBox;
  let questionFont;
  let claimBoxes = [];
  let sourceBoxes = [];

  if (vertical) {
    const qMaxW = w - margin * 2 - pad * 2;
    const qFit = fitWrapped(ctx, scene.question || '', qMaxW, h * 0.1, 3, w * 0.025, w * 0.018, 550, style.display);
    questionFont = qFit;
    const labelH = w * 0.016;
    const qH = pad * 1.5 + labelH + qFit.lines.length * qFit.size * 1.28;
    questionBox = { x: margin, y: contentTop, w: w - margin * 2, h: qH };

    const listTop = questionBox.y + questionBox.h + h * 0.045;
    const listBottom = contentBottom;
    const listH = listBottom - listTop;
    const gapX = w * 0.055;
    const claimsW = (w - margin * 2 - gapX) * 0.57;
    const sourcesW = (w - margin * 2 - gapX) - claimsW;
    const claimGap = h * 0.016;
    const claimH = (listH - claimGap * (claims.length - 1)) / Math.max(1, claims.length);
    claimBoxes = claims.map((claim, i) => ({
      x: margin,
      y: listTop + i * (claimH + claimGap),
      w: claimsW,
      h: claimH,
    }));
    const sourceX = margin + claimsW + gapX;
    const sourceGap = h * 0.016;
    const sourceH = Math.min(h * 0.105, (listH - sourceGap * (sources.length - 1)) / Math.max(1, sources.length));
    const sourceTotal = sources.length * sourceH + Math.max(0, sources.length - 1) * sourceGap;
    const sourceTop = listTop + Math.max(0, (listH - sourceTotal) / 2);
    sourceBoxes = sources.map((source, i) => ({
      x: sourceX,
      y: sourceTop + i * (sourceH + sourceGap),
      w: sourcesW,
      h: sourceH,
    }));
  } else {
    const leftW = w * 0.195;
    const questionPad = pad * 1.15;
    const qFit = fitWrapped(ctx, scene.question || '', leftW - questionPad * 2, contentH * 0.62, 5, unit * 0.0185, unit * 0.011, 550, style.display);
    questionFont = qFit;
    const labelH = w * 0.012;
    const qH = Math.min(contentH * 0.8, questionPad * 2 + labelH + qFit.lines.length * qFit.size * 1.28);
    questionBox = {
      x: margin,
      y: contentTop + (contentH - qH) / 2,
      w: leftW,
      h: qH,
    };

    const gap1 = w * 0.05;
    const claimX = margin + leftW + gap1;
    const claimW = w * 0.37;
    const gap2 = w * 0.05;
    const sourceX = claimX + claimW + gap2;
    const sourceW = w - margin - sourceX;
    const claimGap = h * 0.026;
    const claimH = (contentH - claimGap * Math.max(0, claims.length - 1)) / Math.max(1, claims.length);
    claimBoxes = claims.map((claim, i) => ({
      x: claimX,
      y: contentTop + i * (claimH + claimGap),
      w: claimW,
      h: claimH,
    }));
    const sourceGap = h * 0.022;
    const sourceH = Math.min(h * 0.14, (contentH - sourceGap * Math.max(0, sources.length - 1)) / Math.max(1, sources.length));
    const sourceTotal = sources.length * sourceH + Math.max(0, sources.length - 1) * sourceGap;
    const sourceTop = contentTop + (contentH - sourceTotal) / 2;
    sourceBoxes = sources.map((source, i) => ({
      x: sourceX,
      y: sourceTop + i * (sourceH + sourceGap),
      w: sourceW,
      h: sourceH,
    }));
  }

  const sourceIndex = new Map(sources.map((source, i) => [source.id, i]));

  // Edges first so cards sit cleanly on top of them.
  const arrowSize = Math.max(6, unit * 0.0075);
  const lineScale = Math.max(0.7, unit / 1920);
  ctx.save();
  ctx.lineCap = 'round';

  const claimCenters = claimBoxes.map((box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 }));
  const sourceCenters = sourceBoxes.map((box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 }));
  const questionCenter = { x: questionBox.x + questionBox.w / 2, y: questionBox.y + questionBox.h / 2 };

  // Question → claims.
  claimBoxes.forEach((box, i) => {
    const from = boxAnchor(questionBox, claimCenters[i]);
    const to = boxAnchor(box, questionCenter);
    const control = {
      x: (from.x + to.x) / 2,
      y: (from.y + to.y) / 2 + ((i - (claims.length - 1) / 2) * h * 0.02),
    };
    const progress = clamp((local - 0.05 - i * 0.045) / 0.22);
    ctx.strokeStyle = `${style.accent2}88`;
    ctx.fillStyle = `${style.accent2}cc`;
    ctx.lineWidth = 1.6 * lineScale;
    strokeQuadArrow(ctx, from, control, to, progress, arrowSize);
  });

  // Claims → cited sources.
  if (sources.length) {
    claimBoxes.forEach((box, claimIndex) => {
      const claim = claims[claimIndex];
      const cited = (claim.cites || []).map((id) => sourceIndex.get(id)).filter((v) => v !== undefined);
      const targets = cited.length ? cited : sources.map((_, i) => i);
      const fallback = !cited.length;
      targets.forEach((sourceIdx, k) => {
        const from = boxAnchor(box, sourceCenters[sourceIdx]);
        const to = boxAnchor(sourceBoxes[sourceIdx], claimCenters[claimIndex]);
        const control = {
          x: (from.x + to.x) / 2 + (vertical ? 0 : (claimIndex - 1) * unit * 0.012),
          y: (from.y + to.y) / 2 + (vertical ? (claimIndex - 1) * h * 0.012 : (sourceIdx - (sources.length - 1) / 2) * h * 0.014),
        };
        const progress = clamp((local - 0.3 - claimIndex * 0.05 - k * 0.02) / 0.34);
        ctx.save();
        if (fallback) ctx.setLineDash([Math.max(4, 7 * lineScale), Math.max(4, 6 * lineScale)]);
        ctx.strokeStyle = fallback ? `${style.accent}77` : `${style.accent}${cited.length > 1 ? 'aa' : 'dd'}`;
        ctx.fillStyle = fallback ? `${style.accent}99` : style.accent2;
        ctx.lineWidth = (fallback ? 1.15 : 1.9) * lineScale;
        strokeQuadArrow(ctx, from, control, to, progress, arrowSize * 0.9);
        ctx.restore();
        if (progress > 0.92) {
          const phase = (local * 2.1 + claimIndex * 0.27 + sourceIdx * 0.13) % 1;
          const pulse = quadPoint(from, control, to, phase);
          ctx.fillStyle = style.accent2;
          ctx.globalAlpha = 0.35 + 0.55 * Math.sin(phase * Math.PI);
          ctx.beginPath();
          ctx.arc(pulse.x, pulse.y, Math.max(2, 2.4 * lineScale), 0, TAU);
          ctx.fill();
          ctx.globalAlpha = 1;
        }
      });
    });
  }
  ctx.restore();

  // Question card.
  drawDiagramCard(ctx, style, questionBox, { accent: true, scale: lineScale });
  ctx.save();
  ctx.fillStyle = style.accent;
  roundRect(ctx, questionBox.x, questionBox.y + questionBox.h * 0.18, Math.max(3, 4 * lineScale), questionBox.h * 0.64, 2);
  ctx.fill();
  const qPad = vertical ? pad : pad * 1.15;
  ctx.textAlign = 'left';
  ctx.fillStyle = style.accent;
  ctx.font = fontOf(style, Math.max(9, unit * 0.0082), 700, style.mono);
  drawTracked(ctx, 'QUESTION', questionBox.x + qPad, questionBox.y + qPad * 0.95, Math.max(0.6, unit * 0.0012));
  ctx.fillStyle = style.ink;
  ctx.font = fontOf(style, questionFont.size, 550, style.display);
  const qLineH = questionFont.size * 1.28;
  const qTextTop = questionBox.y + qPad + (vertical ? w * 0.018 : unit * 0.016) + questionFont.size * 0.8;
  questionFont.lines.forEach((line, i) => {
    ctx.fillText(line, questionBox.x + qPad, qTextTop + i * qLineH);
  });
  ctx.restore();

  // Column headers.
  ctx.save();
  ctx.font = fontOf(style, Math.max(8.5, unit * 0.008), 650, style.mono);
  ctx.fillStyle = style.muted;
  if (claimBoxes.length) {
    const y = Math.max(contentTop - h * 0.012, claimBoxes[0].y - h * 0.012);
    const label = vertical ? 'ANSWER' : 'ANSWER CLAIMS';
    drawTracked(ctx, label, claimBoxes[0].x, y, Math.max(0.5, unit * 0.0012));
  }
  if (sourceBoxes.length) {
    const y = Math.max(contentTop - h * 0.012, sourceBoxes[0].y - h * 0.012);
    const label = vertical ? 'EVIDENCE' : 'CITED WINDOWS';
    drawTracked(ctx, label, sourceBoxes[0].x, y, Math.max(0.5, unit * 0.0012));
  }
  ctx.restore();

  // Claim cards.
  claimBoxes.forEach((box, index) => {
    const claim = claims[index];
    const reveal = clamp((local - 0.12 - index * 0.06) / 0.3);
    if (reveal <= 0) return;
    ctx.save();
    ctx.globalAlpha = easeOutCubic(reveal);
    drawDiagramCard(ctx, style, box, { scale: lineScale });
    const innerPad = vertical ? pad * 0.9 : pad;
    const badge = vertical ? w * 0.042 : unit * 0.03;
    const badgeX = box.x + innerPad;
    const badgeY = box.y + innerPad * 0.9;
    ctx.fillStyle = `${style.accent}2a`;
    ctx.beginPath();
    ctx.arc(badgeX + badge / 2, badgeY + badge / 2, badge / 2, 0, TAU);
    ctx.fill();
    ctx.fillStyle = style.accent2;
    ctx.font = fontOf(style, badge * 0.42, 700, style.mono);
    ctx.textAlign = 'center';
    ctx.fillText(String(index + 1), badgeX + badge / 2, badgeY + badge / 2 + badge * 0.15);
    ctx.textAlign = 'left';

    const textX = badgeX + badge + innerPad * 0.6;
    const textW = box.x + box.w - innerPad - textX;
    const cites = claim.cites || [];
    const footer = cites.length ? Math.max(12, unit * 0.022) : 0;
    const textAvailH = box.h - innerPad * 1.8 - footer;
    const baseSize = vertical ? w * 0.024 : unit * 0.013;
    const fit = fitWrapped(ctx, claim.text || '', textW, textAvailH, vertical ? 6 : 4, baseSize, baseSize * 0.62, 500, style.display, 1.32);
    ctx.fillStyle = style.ink;
    ctx.font = fontOf(style, fit.size, 500, style.display);
    const lineH = fit.size * 1.32;
    const blockH = fit.lines.length * lineH;
    const textTop = box.y + innerPad * 0.9 + badge * 0.2 + Math.max(0, (box.h - innerPad * 1.8 - blockH - footer) / 2);
    fit.lines.forEach((line, i) => {
      ctx.fillText(line, textX, textTop + fit.size * 0.82 + i * lineH);
    });
    if (cites.length) {
      let chipX = textX;
      const chipY = box.y + box.h - innerPad - Math.max(12, unit * 0.022);
      const chipSize = Math.max(7.5, unit * 0.0078);
      cites.slice(0, 4).forEach((id) => {
        const chipW = drawPill(ctx, style, id, chipX, chipY, chipSize, style.accent);
        chipX += chipW + chipSize * 0.45;
      });
      if ((claim.citations?.length || 0) > 4) {
        ctx.fillStyle = style.muted;
        ctx.font = fontOf(style, chipSize, 500, style.mono);
        ctx.fillText(`+${claim.citations.length - 4}`, chipX + 2, chipY + chipSize * 1.25);
      }
    }
    ctx.restore();
  });

  // Source cards.
  sourceBoxes.forEach((box, index) => {
    const source = sources[index];
    const reveal = clamp((local - 0.22 - index * 0.05) / 0.34);
    if (reveal <= 0) return;
    ctx.save();
    ctx.globalAlpha = easeOutCubic(reveal);
    drawDiagramCard(ctx, style, box, { scale: lineScale });
    const innerPad = vertical ? pad * 0.9 : pad * 0.85;
    const chipSize = Math.max(9, unit * (vertical ? 0.016 : 0.0084));
    const top = box.y + innerPad * 0.8;
    const chipW = drawPill(ctx, style, source.id, box.x + innerPad, top, chipSize, style.accent);
    const contentX = box.x + innerPad + chipW + chipSize * 0.65;
    const contentW = box.x + box.w - innerPad - contentX;
    ctx.textAlign = 'left';
    const nameSize = Math.max(10, (vertical ? w : unit) * (vertical ? 0.022 : 0.0115));
    const pathSize = Math.max(9, (vertical ? w : unit) * (vertical ? 0.018 : 0.0086));
    const lineSize = Math.max(8.5, (vertical ? w : unit) * (vertical ? 0.017 : 0.0082));
    ctx.fillStyle = style.ink;
    ctx.font = fontOf(style, nameSize, 600, style.mono);
    ctx.fillText(fitText(ctx, basename(source.path), contentW), contentX, top + chipSize * 0.85 + nameSize * 0.34);
    const pathY = top + chipSize * 1.7 + pathSize * 0.98;
    ctx.fillStyle = style.muted;
    ctx.font = fontOf(style, pathSize, 400, style.mono);
    const location = source.path.includes('/') ? source.path : 'repository root';
    ctx.fillText(fitText(ctx, location, contentW), contentX, pathY);
    const linesLabel = source.start === source.end ? `L${source.start}` : `L${source.start}–${source.end}`;
    ctx.fillStyle = style.accent2;
    ctx.font = fontOf(style, lineSize, 550, style.mono);
    ctx.fillText(linesLabel, contentX, pathY + lineSize * 1.6);
    ctx.restore();
  });
}

/* Static import graph around the activity, or real file anatomy when no
   import edge touches the lead file. */
function paintConnections(ctx, w, h, scene, local, style) {
  const vertical = h > w * 1.15;
  const margin = w * (vertical ? 0.065 : 0.06);
  const unit = vertical ? w : Math.min(w, h * 1.72);
  const scale = unit / 1920;
  const mode = scene.mode || 'graph';

  drawKicker(ctx, style, scene.kicker || 'STATIC IMPORT MAP', margin, h * 0.105, Math.max(11, w * 0.0074));
  ctx.textAlign = 'left';
  const titleSize = fitFont(ctx, scene.title || 'How the code connects', w * (vertical ? 0.82 : 0.62), w * (vertical ? 0.05 : 0.043), w * 0.024, 600, style.display);
  ctx.font = fontOf(style, titleSize, 600);
  ctx.fillStyle = style.ink;
  ctx.fillText(scene.title || 'How the code connects', margin, h * (vertical ? 0.166 : 0.174));
  ctx.font = fontOf(style, Math.max(9, unit * 0.0084), 400, style.mono);
  ctx.fillStyle = style.muted;
  const noteText =
    mode === 'anatomy'
      ? 'Read from the fetched source file — literal names only.'
      : 'Static imports from the snapshot — not a runtime trace.';
  ctx.textAlign = vertical ? 'left' : 'right';
  ctx.fillText(fitText(ctx, noteText, vertical ? w - margin * 2 : w * 0.5), vertical ? margin : w - margin, h * (vertical ? 0.197 : 0.198));
  ctx.textAlign = 'left';

  const contentTop = h * (vertical ? 0.225 : 0.25);
  const contentBottom = h * (vertical ? 0.835 : 0.825);
  const contentH = contentBottom - contentTop;

  if (mode === 'anatomy') {
    const primary = scene.primary || {};
    const declared = primary.declarations || [];
    const imports = primary.imports || [];
    const pad = Math.max(10, unit * 0.016);
    const lineScale = Math.max(0.7, scale);

    if (vertical) {
      const primaryBox = { x: margin, y: contentTop, w: w - margin * 2, h: h * 0.115 };
      drawDiagramCard(ctx, style, primaryBox, { accent: true, scale: lineScale });
      const boxPad = w * 0.032;
      const labelSize = w * 0.017;
      const primarySize = w * 0.046;
      ctx.fillStyle = style.accent;
      ctx.font = fontOf(style, labelSize, 700, style.mono);
      drawTracked(ctx, 'FILE', primaryBox.x + boxPad, primaryBox.y + boxPad * 1.05, Math.max(0.6, w * 0.0018));
      ctx.fillStyle = style.ink;
      ctx.font = fontOf(style, primarySize, 600, style.display);
      ctx.fillText(
        fitText(ctx, primary.label || basename(primary.path), primaryBox.w - boxPad * 2),
        primaryBox.x + boxPad,
        primaryBox.y + boxPad * 1.05 + labelSize * 1.7 + primarySize * 0.9,
      );
      ctx.fillStyle = style.muted;
      ctx.font = fontOf(style, w * 0.021, 400, style.mono);
      const primaryDir = primary.path?.includes('/') ? primary.path : 'repository root';
      ctx.fillText(
        fitText(ctx, primaryDir, primaryBox.w - boxPad * 2),
        primaryBox.x + boxPad,
        primaryBox.y + primaryBox.h - boxPad * 0.7,
      );

      const top = primaryBox.y + primaryBox.h + h * 0.045;
      const gapX = w * 0.045;
      const colW = (w - margin * 2 - gapX) / 2;
      const gap = h * 0.02;
      const maxRows = Math.max(1, declared.length, imports.length);
      const availH = contentBottom - top;
      const rowH = Math.min(h * 0.19, (availH - gap * (maxRows - 1)) / maxRows);
      const listTop = top;
      const labelSize2 = w * 0.0175;
      const itemSize = w * 0.03;
      const emptySize = w * 0.026;
      const rowPad = w * 0.028;
      const renderList = (items, x, label, color, emptyText) => {
        ctx.fillStyle = color;
        ctx.font = fontOf(style, labelSize2, 700, style.mono);
        drawTracked(ctx, label, x, listTop - h * 0.016, Math.max(0.6, w * 0.0018));
        const list = items.length ? items : [emptyText];
        return list.map((item, i) => {
          const box = { x, y: listTop + i * (rowH + gap), w: colW, h: rowH };
          drawDiagramCard(ctx, style, box, { scale: lineScale });
          ctx.fillStyle = items.length ? style.ink : style.muted;
          ctx.font = fontOf(
            style,
            items.length ? itemSize : emptySize,
            items.length ? 550 : 400,
            items.length ? style.mono : style.display,
          );
          ctx.fillText(
            fitText(ctx, item, colW - rowPad * 2),
            box.x + rowPad,
            box.y + box.h / 2 + (items.length ? itemSize : emptySize) * 0.32,
          );
          return box;
        });
      };
      const declBoxes = renderList(declared, margin, 'DECLARES', style.accent2, 'No declarations parsed');
      const impBoxes = renderList(imports, margin + colW + gapX, 'IMPORTS', style.accent, 'No external imports');
      const drawLinks = (boxes, color, items) => {
        if (!items.length) return;
        boxes.forEach((box, i) => {
          const to = { x: box.x + box.w / 2, y: box.y };
          const from = boxAnchor(primaryBox, to);
          const control = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
          const progress = clamp((local - 0.18 - i * 0.05) / 0.32);
          ctx.strokeStyle = `${color}99`;
          ctx.fillStyle = color;
          ctx.lineWidth = Math.max(1.6, w * 0.0028);
          strokeQuadArrow(ctx, from, control, to, progress, Math.max(8, w * 0.011));
        });
      };
      drawLinks(declBoxes, style.accent2, declared);
      drawLinks(impBoxes, style.accent, imports);
    } else {
      const primaryW = w * 0.3;
      const primaryBox = { x: margin, y: contentTop + contentH * 0.14, w: primaryW, h: Math.min(contentH * 0.54, h * 0.32) };
      drawDiagramCard(ctx, style, primaryBox, { accent: true, scale: lineScale });
      ctx.fillStyle = style.accent;
      ctx.font = fontOf(style, Math.max(9, unit * 0.0086), 700, style.mono);
      drawTracked(ctx, 'FILE', primaryBox.x + pad, primaryBox.y + pad * 1.3, Math.max(0.6, unit * 0.0012));
      ctx.fillStyle = style.ink;
      const nameSize = fitFont(ctx, primary.label || 'file', primaryBox.w - pad * 2, unit * 0.032, unit * 0.018, 600, style.display);
      ctx.font = fontOf(style, nameSize, 600);
      ctx.fillText(fitText(ctx, primary.label || basename(primary.path), primaryBox.w - pad * 2), primaryBox.x + pad, primaryBox.y + pad * 2.2 + nameSize * 0.85);
      ctx.fillStyle = style.muted;
      ctx.font = fontOf(style, Math.max(9, unit * 0.009), 400, style.mono);
      const primaryDir = primary.path?.includes('/') ? primary.path : 'repository root';
      const pathLines = wrapLines(ctx, primaryDir, primaryBox.w - pad * 2).slice(0, 2);
      pathLines.forEach((line, i) => ctx.fillText(line, primaryBox.x + pad, primaryBox.y + pad * 2.2 + nameSize * 1.8 + i * unit * 0.015));
      ctx.fillStyle = style.accent2;
      ctx.font = fontOf(style, Math.max(9, unit * 0.009), 500, style.mono);
      ctx.fillText(`${declared.length} declaration${declared.length === 1 ? '' : 's'} · ${imports.length} import${imports.length === 1 ? '' : 's'}`, primaryBox.x + pad, primaryBox.y + primaryBox.h - pad * 1.25);

      const rightX = margin + primaryW + w * 0.055;
      const rightW = w - margin - rightX;
      const colGap = w * 0.035;
      const declW = (rightW - colGap) * 0.58;
      const impW = rightW - colGap - declW;

      const renderColumn = (items, x, colW, label, color, emptyText) => {
        ctx.fillStyle = color;
        ctx.font = fontOf(style, Math.max(9, unit * 0.009), 700, style.mono);
        drawTracked(ctx, label, x, contentTop + unit * 0.006, Math.max(0.6, unit * 0.0012));
        const listTop = contentTop + unit * 0.028;
        const list = items.length ? items : [emptyText];
        const gap = h * 0.016;
        const rowH = Math.min(h * 0.082, (contentBottom - listTop - gap * (list.length - 1)) / Math.max(1, list.length));
        const boxes = list.map((item, i) => {
          const box = { x, y: listTop + i * (rowH + gap), w: colW, h: rowH };
          drawDiagramCard(ctx, style, box, { scale: lineScale });
          ctx.fillStyle = items.length ? style.ink : style.muted;
          ctx.font = fontOf(style, items.length ? Math.max(10, unit * 0.0115) : Math.max(9, unit * 0.0095), items.length ? 550 : 400, items.length ? style.mono : style.display);
          ctx.fillText(fitText(ctx, item, colW - pad * 1.4), box.x + pad * 0.7, box.y + box.h / 2 + unit * 0.004);
          return box;
        });
        return { boxes, items };
      };
      const declCol = renderColumn(declared, rightX, declW, 'DECLARES', style.accent2, 'No declarations parsed');
      const impCol = renderColumn(imports, rightX + declW + colGap, impW, 'IMPORTS', style.accent, 'No external imports');

      const drawLinks = (col, color) => {
        if (!col.items.length) return;
        col.boxes.forEach((box, i) => {
          const to = boxAnchor(box, { x: primaryBox.x + primaryBox.w, y: box.y + box.h / 2 });
          const from = boxAnchor(primaryBox, { x: box.x, y: box.y + box.h / 2 });
          const control = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 + (i - 1) * h * 0.008 };
          const progress = clamp((local - 0.16 - i * 0.045) / 0.32);
          ctx.strokeStyle = `${color}aa`;
          ctx.fillStyle = color;
          ctx.lineWidth = 1.6 * lineScale;
          strokeQuadArrow(ctx, from, control, to, progress, Math.max(6, unit * 0.007));
        });
      };
      drawLinks(declCol, style.accent2);
      drawLinks(impCol, style.accent);
    }

    return;
  }

  // Graph mode.
  const nodes = scene.nodes || [];
  const edges = scene.edges || [];
  const lineScale = Math.max(0.7, scale);
  const boxes = [];
  if (!nodes.length) return;

  if (vertical) {
    const cols = Math.min(2, nodes.length);
    const rows = Math.ceil(nodes.length / cols);
    const gapX = w * 0.045;
    const gapY = h * 0.022;
    const colW = (w - margin * 2 - gapX * (cols - 1)) / cols;
    const rowH = (contentH - gapY * (rows - 1)) / rows;
    const cardH = Math.min(rowH * 0.8, h * 0.13);
    nodes.forEach((node, i) => {
      const row = Math.floor(i / cols);
      const col = i % cols;
      const rowCount = Math.min(cols, nodes.length - row * cols);
      const rowOffset = rowCount === 1 && cols > 1 ? (colW + gapX) / 2 : 0;
      boxes.push({
        x: margin + col * (colW + gapX) + rowOffset,
        y: contentTop + row * (rowH + gapY) + (rowH - cardH) / 2,
        w: colW,
        h: cardH,
      });
    });
  } else {
    if (nodes.length <= 2) {
      const cardW = w * 0.25;
      const cardH = h * 0.18;
      const gap = w * 0.14;
      const totalW = nodes.length * cardW + (nodes.length - 1) * gap;
      nodes.forEach((node, i) => {
        boxes.push({
          x: (w - totalW) / 2 + i * (cardW + gap),
          y: contentTop + (contentH - cardH) / 2,
          w: cardW,
          h: cardH,
        });
      });
    } else {
      // Six or fewer nodes breathe on a ring; denser graphs shrink the cards
      // and push them toward the frame edge so arrows and labels stay visible.
      const dense = nodes.length > 6;
      const cardW = dense ? w * 0.155 : Math.min(w * 0.21, w * 0.34);
      const cardH = dense ? h * 0.105 : Math.min(h * 0.135, contentH * 0.27);
      const cx = w / 2;
      const cy = contentTop + contentH / 2;
      const rx = Math.max(0, w / 2 - margin - cardW / 2 - w * (dense ? 0.008 : 0.015));
      const ry = Math.max(0, contentH / 2 - cardH / 2);
      nodes.forEach((node, i) => {
        const angle = -Math.PI / 2 + (i / nodes.length) * TAU;
        boxes.push({
          x: cx + Math.cos(angle) * rx - cardW / 2,
          y: cy + Math.sin(angle) * ry - cardH / 2,
          w: cardW,
          h: cardH,
        });
      });
    }
  }

  const centers = boxes.map((box) => ({ x: box.x + box.w / 2, y: box.y + box.h / 2 }));
  const indexByPath = new Map(nodes.map((node, i) => [node.id || node.path, i]));
  const centerPoint = { x: w / 2, y: contentTop + contentH * 0.52 };
  const labelSpots = [];

  ctx.save();
  ctx.lineCap = 'round';
  edges.forEach((edge, i) => {
    const a = indexByPath.get(edge.source);
    const b = indexByPath.get(edge.target);
    if (a === undefined || b === undefined) return;
    const fromCenter = centers[a];
    const toCenter = centers[b];
    const dx = toCenter.x - fromCenter.x;
    const dy = toCenter.y - fromCenter.y;
    const len = Math.hypot(dx, dy) || 1;
    const bend = (i % 2 ? 1 : -1) * Math.min(unit * 0.045, len * 0.11);
    const control = {
      x: (fromCenter.x + toCenter.x) / 2 - (dy / len) * bend,
      y: (fromCenter.y + toCenter.y) / 2 + (dx / len) * bend,
    };
    const from = boxAnchor(boxes[a], control);
    const to = boxAnchor(boxes[b], control);
    const progress = clamp((local - 0.18 - i * 0.045) / 0.38);
    const weight = 1 + Math.min(2.2, (edge.count || 1) * 0.7);
    ctx.strokeStyle = `${style.accent}cc`;
    ctx.fillStyle = style.accent;
    ctx.lineWidth = weight * lineScale * (vertical ? 1.35 : 0.95);
    strokeQuadArrow(ctx, from, control, to, progress, Math.max(vertical ? 10 : 7, unit * (vertical ? 0.013 : 0.0085)));
    if (progress > 0.95) {
      const phase = (local * 1.8 + i * 0.21) % 1;
      const pulse = quadPoint(from, control, to, phase);
      ctx.fillStyle = style.accent2;
      ctx.beginPath();
      ctx.arc(pulse.x, pulse.y, Math.max(2.4, unit * (vertical ? 0.0045 : 0.00135)), 0, TAU);
      ctx.fill();
    }
    const mid = quadPoint(from, control, to, 0.5);
    const namesList = (edge.names || []).filter(Boolean);
    const names = namesList.length > 1 && namesList.join(', ').length > 22 ? `${namesList[0]}…` : namesList.slice(0, 2).join(', ');
    const labelParts = [names, edge.line ? `L${edge.line}` : ''].filter(Boolean);
    if (labelParts.length && labelSpots.length < 7) {
      labelSpots.push({ text: labelParts.join(' · '), x: mid.x, y: mid.y, reveal: progress });
    }
  });
  ctx.restore();

  const denseGraph = !vertical && nodes.length > 6;
  // Nodes.
  boxes.forEach((box, i) => {
    const node = nodes[i];
    const reveal = clamp((local - 0.04 - i * 0.045) / 0.3);
    if (reveal <= 0) return;
    ctx.save();
    ctx.globalAlpha = easeOutCubic(reveal);
    drawDiagramCard(ctx, style, box, { accent: node.focus, scale: lineScale });
    const pad = vertical ? w * 0.026 : Math.max(8, unit * (denseGraph ? 0.011 : 0.013));
    if (node.focus) {
      ctx.fillStyle = style.accent;
      ctx.beginPath();
      ctx.arc(box.x + pad * 0.8, box.y + pad * 0.9, Math.max(2.2, unit * (vertical ? 0.005 : denseGraph ? 0.0025 : 0.0032)), 0, TAU);
      ctx.fill();
    }
    const innerX = box.x + pad;
    const innerW = box.w - pad * 2;
    ctx.textAlign = 'left';
    const nameSize = vertical ? w * 0.025 : denseGraph ? Math.max(10, unit * 0.0122) : Math.max(12, unit * 0.0145);
    ctx.fillStyle = node.focus ? style.accent2 : style.ink;
    ctx.font = fontOf(style, nameSize, 600, style.mono);
    ctx.fillText(fitText(ctx, node.label || basename(node.path), innerW), innerX, box.y + box.h * (node.declarations?.length ? 0.4 : 0.48));
    ctx.fillStyle = style.muted;
    ctx.font = fontOf(style, Math.max(8, nameSize * (vertical ? 0.74 : 0.76)), 400, style.mono);
    const dir = node.path?.includes('/') ? node.path.slice(0, node.path.lastIndexOf('/')) : '';
    ctx.fillText(
      fitText(ctx, dir || 'repository root', innerW),
      innerX,
      box.y + box.h * (node.declarations?.length ? 0.6 : 0.74),
    );
    if (!denseGraph && node.declarations?.length && box.h > unit * 0.07) {
      ctx.fillStyle = style.accent;
      ctx.font = fontOf(style, Math.max(7.5, nameSize * (vertical ? 0.68 : 0.72)), 500, style.mono);
      ctx.fillText(
        fitText(ctx, node.declarations.slice(0, 2).join(' · '), innerW),
        innerX,
        box.y + box.h * 0.8,
      );
    }
    ctx.restore();
  });

  // Edge labels above the cards, skipping spots a node card would hide.
  const placedSpots = [];
  labelSpots.forEach((spot) => {
    if (spot.reveal <= 0.9) return;
    const labelSize = vertical ? w * 0.019 : Math.max(8, unit * 0.0076);
    ctx.font = fontOf(style, labelSize, 600, style.mono);
    const text = fitText(ctx, spot.text, vertical ? w * 0.55 : w * 0.18);
    const textW = ctx.measureText(text).width;
    const chipPad = vertical ? w * 0.015 : 16 * lineScale;
    const chipW = textW + chipPad * 2;
    const chipH = vertical ? w * 0.038 : Math.max(16, unit * 0.018);
    const left = spot.x - chipW / 2;
    const top = spot.y - chipH / 2;
    const overlapsCard = boxes.some(
      (box) => left < box.x + box.w + 6 && left + chipW > box.x - 6 && top < box.y + box.h + 5 && top + chipH > box.y - 5,
    );
    const overlapsLabel = placedSpots.some((other) => Math.abs(other.x - spot.x) < w * 0.07 && Math.abs(other.y - spot.y) < unit * 0.018);
    if (overlapsCard || overlapsLabel) return;
    placedSpots.push(spot);
    ctx.save();
    ctx.globalAlpha = easeOutCubic(clamp((spot.reveal - 0.9) / 0.1));
    ctx.font = fontOf(style, labelSize, 600, style.mono);
    ctx.fillStyle = style.panel;
    roundRect(ctx, left, top, chipW, chipH, chipH / 2);
    ctx.fill();
    ctx.strokeStyle = `${style.accent}55`;
    ctx.lineWidth = vertical ? 1.5 : 1;
    ctx.stroke();
    ctx.fillStyle = style.accent2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, spot.x, spot.y + unit * 0.0016);
    ctx.restore();
  });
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

  const startY = h * (vertical ? 0.26 : 0.27);
  const available = h * (vertical ? 0.62 : 0.57);
  const rowH = Math.min(vertical ? h * 0.17 : w * 0.105, available / Math.max(1, steps.length));
  const cardX = margin;
  const cardW = w - margin * 2;
  const stepPaths = new Set(steps.map((step) => step.path).filter(Boolean));
  const lineScale = Math.max(0.75, w / 1920);

  // Sequential connectors between step badges sit in the gaps between cards.
  ctx.save();
  for (let i = 0; i < steps.length - 1; i++) {
    const reveal = clamp((local - (i + 0.6) * 0.06) / 0.4);
    if (reveal <= 0) continue;
    const badgeX = cardX + rowH * 0.4;
    const y0 = startY + i * rowH + rowH * 0.41 + rowH * 0.2;
    const y1 = startY + (i + 1) * rowH + rowH * 0.41 - rowH * 0.2;
    ctx.strokeStyle = `${style.accent}aa`;
    ctx.fillStyle = style.accent;
    ctx.lineWidth = 2 * lineScale;
    ctx.beginPath();
    ctx.moveTo(badgeX, y0);
    ctx.lineTo(badgeX, lerp(y0, y1, reveal));
    ctx.stroke();
    if (reveal > 0.6) {
      const size = Math.max(5, rowH * 0.07) * clamp((reveal - 0.6) / 0.4);
      ctx.beginPath();
      ctx.moveTo(badgeX, y1);
      ctx.lineTo(badgeX - size * 0.8, y1 - size * 1.1);
      ctx.lineTo(badgeX + size * 0.8, y1 - size * 1.1);
      ctx.closePath();
      ctx.fill();
    }
  }
  ctx.restore();

  steps.forEach((step, i) => {
    const reveal = clamp((local - i * 0.06) / 0.45);
    if (reveal <= 0) return;
    const y = startY + i * rowH;
    const alpha = easeOutCubic(reveal);
    ctx.save();
    ctx.globalAlpha = alpha;

    ctx.fillStyle = style.panel;
    roundRect(ctx, cardX, y, cardW, rowH * 0.82, 9 * lineScale);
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
    ctx.font = fontOf(style, Math.min(rowH * 0.17, badge * 0.55), 700, style.mono);
    ctx.textAlign = 'center';
    ctx.fillText(String(i + 1), cardX + rowH * 0.4, y + rowH * 0.41 + rowH * 0.06);
    ctx.textAlign = 'left';

    // Real wiring between steps, derived from the plan's own imports.
    const linkedTo = (step.wiring?.length ? step.wiring : [...(step.imports || []), ...(step.depends_on || [])].filter((path) => stepPaths.has(path)))
      .filter((path, idx, all) => stepPaths.has(path) && all.indexOf(path) === idx)
      .slice(0, 2);
    const linkedLabel = linkedTo.length ? `→ ${linkedTo.map(basename).join(' · ')}` : '';
    // Measure the wiring chip first so long step titles never run beneath it.
    const chipSize = Math.max(7.5, rowH * 0.085);
    ctx.font = fontOf(style, chipSize, 600, style.mono);
    const chipW = linkedLabel ? ctx.measureText(linkedLabel).width + chipSize * 1.5 : 0;
    const chipInset = rowH * 0.35;
    const chipReserve = linkedLabel ? chipW + chipInset + chipSize * 1.4 : w * 0.04;
    const titleMax = cardW - rowH * 0.82 - chipReserve;
    ctx.fillStyle = style.ink;
    const titleFont = Math.max(12, rowH * 0.19);
    ctx.font = fontOf(style, titleFont, 600, style.display);
    ctx.fillText(fitText(ctx, String(step.title || step.path || 'Step'), titleMax), cardX + rowH * 0.82, y + rowH * 0.28);

    ctx.fillStyle = style.muted;
    ctx.font = fontOf(style, Math.max(8, rowH * 0.095), 400, style.mono);
    ctx.fillText(
      fitText(ctx, `${step.path || ''} · L${step.anchor?.[0] || 1}-${step.anchor?.[1] || 1}`, titleMax),
      cardX + rowH * 0.82,
      y + rowH * 0.47,
    );

    if (step.declarations?.length) {
      ctx.fillStyle = style.accent2;
      ctx.font = fontOf(style, Math.max(7, rowH * 0.082), 500, style.mono);
      ctx.fillText(fitText(ctx, step.declarations.slice(0, 4).map((name) => `· ${name}`).join('  '), titleMax), cardX + rowH * 0.82, y + rowH * 0.62);
    }

    if (linkedLabel) {
      const chipH = chipSize * 1.85;
      const chipX = cardX + cardW - chipInset - chipW;
      const chipY = y + rowH * 0.2;
      ctx.fillStyle = `${style.accent}22`;
      roundRect(ctx, chipX, chipY, chipW, chipH, chipH / 2);
      ctx.fill();
      ctx.strokeStyle = `${style.accent}66`;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = style.accent2;
      ctx.font = fontOf(style, chipSize, 600, style.mono);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fitText(ctx, linkedLabel, chipW - chipSize), chipX + chipW / 2, chipY + chipH / 2 + chipSize * 0.05);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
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

  // Compact storyboard beats: what the following diagram scenes will draw.
  if (!points.length && scene.beats?.length) {
    const beats = scene.beats.slice(0, 3);
    const beatSize = w * (vertical ? 0.023 : 0.0128);
    const pillPad = beatSize * 1.15;
    const arrowW = beatSize * 2.1;
    const labels = beats.map((beat, i) => `${i + 1}  ${beat}`);
    ctx.font = fontOf(style, beatSize, 600, style.display);
    const widths = labels.map((label) => ctx.measureText(label).width + pillPad * 2);
    const totalW = widths.reduce((sum, value) => sum + value, 0) + arrowW * Math.max(0, beats.length - 1);
    const fitScale = Math.min(1, (w - margin * 2) / Math.max(1, totalW));
    const pillH = beatSize * 2.4 * fitScale;
    const top = ruleY + h * (vertical ? 0.068 : 0.082);
    let cursorX = margin;
    beats.forEach((beat, i) => {
      const reveal = easeOutCubic(clamp((local - 0.26 - i * 0.1) / 0.34));
      if (reveal <= 0) return;
      const width = widths[i] * fitScale;
      const size = beatSize * fitScale;
      const y = top + (1 - reveal) * h * 0.012;
      ctx.save();
      ctx.globalAlpha = reveal;
      ctx.fillStyle = i === 0 ? `${style.accent}24` : `${style.accent2}12`;
      roundRect(ctx, cursorX, y, width, pillH, pillH / 2);
      ctx.fill();
      ctx.strokeStyle = `${i === 0 ? style.accent : style.accent2}66`;
      ctx.lineWidth = Math.max(1, size * 0.06);
      ctx.stroke();
      ctx.font = fontOf(style, size, 600, style.display);
      ctx.fillStyle = i === 0 ? style.accent2 : style.ink;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[i], cursorX + pillPad * fitScale, y + pillH / 2 + size * 0.05);
      ctx.textBaseline = 'alphabetic';
      ctx.restore();
      cursorX += width;
      if (i < beats.length - 1) {
        const gapStart = cursorX + arrowW * fitScale * 0.16;
        const gapEnd = cursorX + arrowW * fitScale * 0.82;
        const cy = y + pillH / 2;
        const head = size * 0.36;
        ctx.save();
        ctx.globalAlpha = reveal * 0.85;
        ctx.strokeStyle = `${style.accent}aa`;
        ctx.fillStyle = style.accent;
        ctx.lineWidth = Math.max(1.2, size * 0.075);
        ctx.beginPath();
        ctx.moveTo(gapStart, cy);
        ctx.lineTo(gapEnd, cy);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(gapEnd + head * 0.55, cy);
        ctx.lineTo(gapEnd - head * 0.3, cy - head * 0.62);
        ctx.lineTo(gapEnd - head * 0.3, cy + head * 0.62);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
        cursorX += arrowW * fitScale;
      }
    });
  }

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

  // A film-strip tick row anchors supporting beats; title cards without body
  // points stay uncluttered.
  if (points.length) {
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
        case 'answer':
          paintAnswer(ctx, w, h, target, targetLocal, this.style);
          break;
        case 'connections':
          paintConnections(ctx, w, h, target, targetLocal, this.style);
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
    paintFinish(ctx, w, h, this.style, t, scene);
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
