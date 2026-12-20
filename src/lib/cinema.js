/**
 * A client-side cinematic renderer for source-grounded repository films.
 *
 * The remote backend can generate a short AI clip, but it does not know the
 * repository. This module turns the snapshot the app already has (files, line
 * counts, directory clusters, retrieved evidence and real source excerpts)
 * into a directed short film: storyboard, camera moves, kinetic typography,
 * code close-ups, a retrieval map, narration from the existing Kokoro voice,
 * a synthesized chill bed and a real downloadable video file.
 *
 * It is deliberately dependency-free: Canvas 2D for picture, Web Audio for the
 * soundtrack, MediaRecorder for the container. No repository text leaves the
 * browser except the short narration lines sent to the same voice endpoint the
 * rest of the app already uses.
 */

import { buildRepoModel, fileKind, fileMeasure, formatCount, kindLabel, languageMeta, pickFilesForPrompt, roleFor, sourceMeasure } from './repoModel.js';
import { cachedNarration } from './narration.js';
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
    id: 'toon',
    name: 'Cartoon Explainer',
    blurb: 'Flat mid-century print, ink cels, a cartoon guide',
    dark: false,
    toon: true,
    bg: '#F3E9D7',
    bg2: '#EADBC0',
    ink: '#2B211A',
    muted: '#77604E',
    accent: '#D9482B',
    accent2: '#1F7C78',
    toonCel: '#D9A441',
    toonAlt: '#1F7C78',
    toonGreen: '#4E9A6A',
    toonRed: '#D4573B',
    line: 'rgba(43,33,26,0.30)',
    panel: '#FBF4E4',
    codeText: '#3A2C22',
    grain: 0.075,
    vignette: 0,
    letterbox: false,
    grid: false,
    display: DISPLAY_FONT,
    mono: '"JetBrains Mono", monospace',
  },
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
  { id: 'short', name: 'Teaser', seconds: 22, blurb: 'A fast cut, around 25s' },
  { id: 'standard', name: 'Standard', seconds: 36, blurb: 'The default 35–45s film' },
  { id: 'long', name: 'Deep dive', seconds: 52, blurb: 'A 50–60s walkthrough' },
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

export function estimateSeconds(text = '', pacing = 'standard', minimum = 3.6) {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return clamp(words / wordsPerSecond(pacing) + 0.8, minimum, 9);
}

function excerptFor(path, footage) {
  return (footage.excerpts || []).find((excerpt) => excerpt.path === path) || null;
}

function shortPath(path = '') {
  const parts = path.split('/');
  if (parts.length <= 3) return path;
  return `…/${parts.slice(-2).join('/')}`;
}

function cleanFeatureName(text = '') {
  const seen = new Set();
  return String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter((word) => {
      const key = word.toLowerCase();
      const stem = key.length > 3 && key.endsWith('s') && !/(ss|us)$/.test(key) ? key.slice(0, -1) : key;
      if (seen.has(stem)) return false;
      seen.add(stem);
      return true;
    })
    .join(' ');
}

function listWords(items = [], limit = 3) {
  const clean = items.filter(Boolean).slice(0, limit);
  if (!clean.length) return '';
  if (clean.length === 1) return clean[0];
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
}

/* Teacher-style scripts are written for the ear, not copied from markdown.
   Keep the model's answer and claims literal, but make them speakable:
   no citation markers, code fences, markdown or clipped ellipses. */
function speakable(text = '', limit = 180) {
  const clean = stripMarkdown(text)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[S\d+\]/g, ' ')
    .replace(/…/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit);
  const sentenceEnd = Math.max(
    cut.lastIndexOf('. '),
    cut.lastIndexOf('! '),
    cut.lastIndexOf('? '),
    cut.lastIndexOf('; '),
  );
  return (sentenceEnd > limit * 0.55 ? cut.slice(0, sentenceEnd + 1) : cut.replace(/\s+\S*$/, ''))
    .replace(/[\s,;:]+$/, '')
    .trim();
}

function spoken(text = '', limit = 180) {
  const value = speakable(text, limit).replace(/[.!?]+$/, '');
  return value ? `${value}.` : '';
}

function captionTakeaway(text = '', limit = 118) {
  const clean = speakable(text, limit + 1);
  if (!clean) return '';
  const source = stripMarkdown(text).replace(/\[S\d+\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (source.length <= limit || clean.length <= limit) {
    return clean.length <= limit ? clean : `${clean.slice(0, limit - 1).replace(/\s+\S*$/, '')}…`;
  }
  return `${clean.slice(0, limit - 1).replace(/\s+\S*$/, '')}…`;
}

function actionNoun(activity) {
  if (!activity) return 'repository';
  if (activity.kind === 'review') return 'pull request review';
  if (activity.kind === 'file') return 'file you opened';
  return 'question';
}

/**
 * Plan a film from real repository facts.
 *
 * `footage` is produced by collectFootage: repository stats, directory
 * clusters, tour stops, real source excerpts, and (optionally) the evidence
 * returned for a question.
 */
/* Turn the user's most recent activity into the opening lesson card: what
   they asked or did, and the route the film will take to explain it. Details
   live in the diagram scenes that follow, so this never repeats the answer. */
function activitySceneData(activity, footage) {
  const model = footage.model;
  if (!activity || activity.kind === 'overview') return null;

  if (activity.kind === 'review') {
    const label = prLabelFromUrl(activity.url) || 'Recent pull request';
    const files = Array.isArray(activity.files) ? activity.files : [];
    const summary = activity.summary || {};
    const added = Number(summary.added) || files.reduce((sum, file) => sum + (Number(file.added) || 0), 0);
    const removed = Number(summary.removed) || files.reduce((sum, file) => sum + (Number(file.removed) || 0), 0);
    const meta = [
      model.repoName,
      ...(files.length ? [`${files.length} changed file${files.length === 1 ? '' : 's'}`] : []),
      ...(added || removed ? [`+${added} −${removed}`] : []),
      ...(activity.sources?.length ? [`${activity.sources.length} source window${activity.sources.length === 1 ? '' : 's'}`] : []),
    ];
    return {
      minimum: 3.8,
      title: label,
      kicker: 'YOUR PR REVIEW · A SOURCE LESSON',
      subtitle: stripMarkdown(activity.url || ''),
      points: [],
      meta,
      beats: ['What changed', 'What could break', 'Lines behind it'],
      narration: `You reviewed ${label} in ${model.repoName}. First the diff, then the findings, then the source lines.`,
      caption: captionTakeaway(`Reading ${label}: what changed, what the review found, and the lines behind it.`),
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
      model.repoName,
      ...(excerpt?.lines ? [`${excerpt.lines} lines`] : []),
      ...(excerpt?.language ? [excerpt.language] : []),
    ];
    const declared = (excerpt?.declarations || []).slice(0, 2);
    return {
      minimum: 3.6,
      title: name,
      kicker: 'YOUR RECENT FILE · A SOURCE LESSON',
      subtitle: activity.path,
      points: [],
      meta,
      beats: ['What it does', 'Declarations + imports', 'How it connects'],
      narration: `You opened ${name} in ${model.repoName}. Let's see what it declares, what it imports, and how it connects.`,
      caption: captionTakeaway(declared.length ? `Reading ${name}: what it declares and how it connects.` : `Reading ${name}: what it does and how it connects.`),
      camera: 'push',
      activityKind: 'file',
    };
  }

  const isBuild = Boolean(activity.plan?.steps?.length);
  const word =
    { ask: 'question', explain: 'explanation request', architecture: 'architecture question', interview: 'interview answer' }[
      activity.tab
    ] || 'question';
  const meta = [
    model.repoName,
    ...(activity.sources?.length ? [`${activity.sources.length} cited source${activity.sources.length === 1 ? '' : 's'}`] : []),
    ...(activity.plan?.steps?.length ? [`${activity.plan.steps.length} build steps`] : []),
  ];
  const question = trimClause(activity.question, 160) || 'Your recent question';
  const feature = activity.plan?.feature ? trimClause(cleanFeatureName(activity.plan.feature), 40) : '';
  return {
    minimum: 3.8,
    title: question,
    kicker: isBuild ? 'YOUR BUILD QUESTION · A SOURCE LESSON' : `YOUR ${word.toUpperCase()} · A SOURCE LESSON`,
    subtitle: model.repoName,
    points: [],
    meta,
    beats: isBuild
      ? ['The idea', 'The file plan', 'How it connects']
      : ['Your question', 'The explanation', 'The evidence'],
    narration: isBuild
      ? `You asked: ${spoken(question, 80)} First the idea${feature ? ` for ${feature}` : ''}, then the file plan.`
      : `You asked: ${spoken(question, 80)} First the main idea, then the source windows behind it.`,
    caption: isBuild
      ? captionTakeaway(`Your build question: ${question}`)
      : captionTakeaway(`Your question: ${question}`),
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

/* For a build blueprint, the plain-language "What you are building" section
   is the idea we want to teach before the step plan. Other answers use the
   full answer so the plain intro comes first in document order. */
function lessonAnswerText(activity) {
  if (activity?.kind === 'chat' && Array.isArray(activity.sections) && activity.sections.length) {
    const intro =
      activity.sections.find((section) => /what you are building|overview|in plain words/i.test(section.title || '')) ||
      activity.sections.find((section) => (section.body || '').trim());
    if (intro?.body?.trim()) return intro.body;
  }
  return activity?.answer || '';
}

function joinClaimsForSpeech(claims, limit = 85) {
  const lines = claims.map((claim) => spoken(claim.spoken || claim.text || '', limit)).filter(Boolean);
  if (!lines.length) return '';
  if (lines.length === 1) return lines[0];
  const openers = ['First', 'Next', 'Finally', 'One more point'];
  return lines.map((line, i) => `${openers[i] || 'Also'}, ${line}`).join(' ');
}

/* Question → explanation points → cited source windows, drawn as a real
   evidence diagram. The voice teaches the points, then explains how the
   arrows tie each one back to a source window. */
function answerSceneData(activity, footage, claimLimit = 2) {
  if (!activity || activity.kind === 'file') return null;
  const isBuild = Boolean(activity.plan?.steps?.length);
  const answerText = lessonAnswerText(activity);
  const claims = answerClaims(answerText, claimLimit, 190);
  if (!claims.length) return null;
  const rawSources = (footage.sources?.length ? footage.sources : activity.sources) || [];
  const cited = new Set(claims.flatMap((claim) => claim.citations));
  const orderedSources = [
    ...rawSources.filter((source) => cited.has(source.id)),
    ...rawSources.filter((source) => !cited.has(source.id)),
  ];
  const maxSources = isBuild ? 5 : 4;
  const sources = orderedSources.slice(0, Math.max(maxSources, Math.min(cited.size, 6))).map(sourceCard);
  const sourceIds = new Set(sources.map((source) => source.id));
  const linkedClaims = claims.map((claim) => ({
    ...claim,
    cites: claim.citations.filter((id) => sourceIds.has(id)),
  }));
  const isReview = activity.kind === 'review';
  const label = isReview ? prLabelFromUrl(activity.url) || 'the pull request' : '';
  const question = isReview
    ? `Reviewing ${label}`
    : isBuild
      ? activity.plan?.feature
        ? `How to build ${trimClause(cleanFeatureName(activity.plan.feature), 80)}`
        : trimClause(activity.question, 120)
      : trimClause(activity.question, 120);
  const claimLabel = isReview ? 'finding' : 'point';
  const lead = isReview
    ? 'Here is what the review found.'
    : isBuild
      ? 'Here is the idea in plain words.'
      : 'Here is the answer in plain words.';
  const body = joinClaimsForSpeech(claims.slice(0, 3), claims.length > 1 ? 80 : 120);
  const diagram = isReview
    ? 'Each finding points to its source window.'
    : isBuild
      ? 'Each point points to a real excerpt.'
      : 'Each point points to its source window.';
  const narration = `${lead} ${body} ${diagram}`.replace(/\s+/g, ' ').trim();
  const firstClaim = speakable(claims[0]?.text || '', 108);
  return {
    minimum: 5.4,
    title: isReview ? 'What the review found' : isBuild ? 'The idea, in plain words' : 'The answer, step by step',
    kicker: isReview
      ? 'THE FINDINGS → THEIR EVIDENCE'
      : isBuild
        ? 'YOUR BUILD QUESTION → THE IDEA'
        : 'YOUR QUESTION → THE EXPLANATION → THE EVIDENCE',
    question,
    claims: linkedClaims,
    sources,
    isReview,
    isBuild,
    narration,
    caption: captionTakeaway(
      firstClaim
        ? `${isReview ? 'Finding' : 'Main point'}: ${firstClaim}`
        : `${linkedClaims.length} ${claimLabel}${linkedClaims.length === 1 ? '' : 's'} traced to ${sources.length} cited window${sources.length === 1 ? '' : 's'}`,
    ),
    camera: 'pan',
  };
}

function resolvedEdgeLabel(edge) {
  const names = (edge.names || []).filter(Boolean);
  if (!names.length) return '';
  return names.slice(0, 2).join(', ');
}

function focusPathsFor(footage, activity, build) {
  const model = footage.model;
  const fileSet = new Set(model.files.map((file) => file.path));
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
  return { model, fileSet, focusList, primaryPaths, focusSet: new Set(focusList), primarySet: new Set(primaryPaths) };
}

/* Static import graph around the files in play: arrows are literal import
   statements found in the snapshot, never a guessed runtime call chain. */
function graphSceneData(footage, activity, build) {
  const { fileSet, focusSet, primarySet } = focusPathsFor(footage, activity, build);
  const rawEdges = footage.importEdges || footage.model.importEdges || [];
  const validEdges = rawEdges.filter(
    (edge) => edge && edge.source && edge.target && edge.source !== edge.target && fileSet.has(edge.source) && fileSet.has(edge.target),
  );
  if (!validEdges.length) return null;

  let picked = [];
  if (primarySet.size) {
    // Stay anchored to the subject in hand: only edges that touch it.
    picked = validEdges.filter((edge) => primarySet.has(edge.source) || primarySet.has(edge.target));
  } else if (focusSet.size) {
    const both = validEdges.filter((edge) => focusSet.has(edge.source) && focusSet.has(edge.target));
    const touching = validEdges.filter(
      (edge) => (focusSet.has(edge.source) || focusSet.has(edge.target)) && !(focusSet.has(edge.source) && focusSet.has(edge.target)),
    );
    picked = [...both, ...touching].slice(0, 10);
  } else {
    const degree = new Map();
    for (const edge of validEdges) {
      degree.set(edge.source, (degree.get(edge.source) || 0) + 1);
      degree.set(edge.target, (degree.get(edge.target) || 0) + 1);
    }
    const top = new Set([...degree.entries()].sort((a, b) => b[1] - a[1]).slice(0, 9).map(([path]) => path));
    picked = validEdges.filter((edge) => top.has(edge.source) && top.has(edge.target)).slice(0, 12);
    if (!picked.length) picked = validEdges.slice(0, 8);
  }
  if (!picked.length) return null;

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
  if (!shownEdges.length) return null;
  const nodes = nodePaths.map((path) => ({
    id: path,
    path,
    label: basename(path),
    focus: focusSet.has(path),
    declarations: excerptFor(path, footage)?.declarations || [],
  }));
  const examples = shownEdges.slice(0, 2).map((edge) => {
    const names = resolvedEdgeLabel(edge);
    return `${basename(edge.source)} ${names ? `imports ${names} from` : 'imports'} ${basename(edge.target)}${edge.line ? ` on line ${edge.line}` : ''}`;
  });
  const subject = activity
    ? activity.kind === 'file'
      ? `around ${basename(activity.path)}`
      : activity.kind === 'review'
        ? 'around the reviewed files'
        : build?.steps?.length
          ? 'around the files in your plan'
          : 'around the files behind your answer'
    : '';
  const lead = activity ? `The import map ${subject}.` : 'The import map.';
  const exampleLine = examples[0] ? `For example, ${examples[0]}.` : '';
  const lesson = 'Arrows mean imports from.';
  const narration = `${lead} ${shownEdges.length} static import link${shownEdges.length === 1 ? '' : 's'} across ${nodePaths.length} files. ${exampleLine} ${lesson}`
    .replace(/\s+/g, ' ')
    .trim();
  return {
    minimum: 4.8,
    mode: 'graph',
    title: activity ? 'How the code connects' : 'How the modules connect',
    kicker: activity ? 'STATIC IMPORT MAP · HOW TO READ IT' : 'STATIC IMPORT MAP',
    nodes,
    edges: shownEdges,
    focusIds: [...focusSet],
    edgesCount: shownEdges.length,
    narration,
    caption: captionTakeaway('An arrow means “imports from” — a static dependency, not runtime order.'),
    camera: 'orbit',
  };
}

/* Real file anatomy: the declarations and imports parsed from the fetched
   source text, drawn as a blackboard diagram for a single file. */
function anatomySceneData(footage, activity, build) {
  const { fileSet, focusList, primaryPaths } = focusPathsFor(footage, activity, build);
  if (!activity) return null;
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
  const importDetails = (excerpt.importDetails || []).slice(0, 8);
  const imports = importDetails
    .map((item) => item.spec)
    .filter((spec, i, all) => spec && all.indexOf(spec) === i)
    .slice(0, 4);
  if (!declarations.length && !imports.length) return null;
  const name = basename(primaryPath);
  const internalImports = importDetails.filter((item) => item.target && fileSet.has(item.target));
  const declaredLine = declarations.length ? `It declares ${listWords(declarations, 3)}.` : 'No top-level declarations were parsed here.';
  const importLine = imports.length
    ? `It imports ${listWords(imports, 3)}.`
    : 'No static imports were parsed here.';
  const resolvedLine = internalImports.length
    ? `${internalImports.length} resolve${internalImports.length === 1 ? 's' : ''} inside the snapshot.`
    : '';
  return {
    minimum: 4.6,
    mode: 'anatomy',
    title: `Inside ${name}`,
    kicker: 'HOW TO READ ONE FILE',
    primary: { path: primaryPath, label: name, declarations, imports },
    nodes: [
      { id: primaryPath, path: primaryPath, label: name, focus: true, declarations },
      ...imports.map((spec) => ({ id: `ext:${spec}`, path: spec, label: spec, external: true })),
    ],
    edges: [],
    focusIds: [primaryPath],
    narration: `Let's read ${name}. ${declaredLine} ${importLine} ${resolvedLine} Left cards are declarations; right cards are imports.`
      .replace(/\s+/g, ' ')
      .trim(),
    caption: captionTakeaway(
      declarations.length ? `${name} declares ${listWords(declarations, 3)}.` : `Reading ${name}: its declarations and imports.`,
    ),
    camera: 'drift',
  };
}

/* Real diff facts for a PR review: changed files, line counts, added
   declarations and the backend's deterministic checks to watch. */
function reviewSceneData(activity, footage) {
  if (!activity || activity.kind !== 'review') return null;
  const rawFiles = (activity.files || [])
    .map((entry) => (typeof entry === 'string' ? { path: entry, kind: 'modified' } : entry))
    .filter((file) => file && file.path);
  if (!rawFiles.length) return null;
  const summary = activity.summary || {};
  const added = Number(summary.added) || rawFiles.reduce((sum, file) => sum + (Number(file.added) || 0), 0);
  const removed = Number(summary.removed) || rawFiles.reduce((sum, file) => sum + (Number(file.removed) || 0), 0);
  const looksLikeTest = (path = '') => {
    const parts = path.split('/');
    const name = (parts[parts.length - 1] || '').toLowerCase();
    return (
      /(^|\/)tests?\//.test(path) ||
      /\.(test|spec)\./.test(path) ||
      parts.slice(0, -1).some((part) => ['test', 'tests', '__tests__', 'spec'].includes(part)) ||
      /^tests?[._]/.test(name)
    );
  };
  const testsTouched =
    summary.tests_touched ?? rawFiles.filter((file) => looksLikeTest(file.path)).length;
  const sorted = [...rawFiles].sort(
    (a, b) => (Number(b.added) || 0) + (Number(b.removed) || 0) - ((Number(a.added) || 0) + (Number(a.removed) || 0)),
  );
  const files = sorted.slice(0, 6).map((file) => ({
    path: file.path,
    name: basename(file.path),
    kind: file.kind || 'modified',
    added: Number(file.added) || 0,
    removed: Number(file.removed) || 0,
    symbols: (file.symbols || []).slice(0, 4),
    binary: Boolean(file.binary),
  }));
  const checks = (activity.checks || [])
    .map((check) => ({ kind: check?.kind || 'check', path: check?.path || '', text: stripMarkdown(check?.text || '') }))
    .filter((check) => check.text)
    .slice(0, 3);
  const label = prLabelFromUrl(activity.url) || 'this pull request';
  const examples = files.slice(0, 2).map((file) => {
    const changeKind = file.kind === 'added' ? 'is added' : file.kind === 'deleted' ? 'is deleted' : 'is modified';
    const counts = [
      file.added ? `adds ${file.added} line${file.added === 1 ? '' : 's'}` : '',
      file.removed ? `removes ${file.removed} line${file.removed === 1 ? '' : 's'}` : '',
    ].filter(Boolean);
    const declared = file.symbols.length
      ? `, adding declarations such as ${listWords(file.symbols, 3)}`
      : '';
    return `${basename(file.path)} ${changeKind}${counts.length ? `, ${counts.join(' and ')}` : ''}${declared}`;
  });
  const lead = `The diff changes ${rawFiles.length} file${rawFiles.length === 1 ? '' : 's'}, adding ${added} line${added === 1 ? '' : 's'} and removing ${removed}.`;
  const exampleLine = examples.length ? `For example, ${examples[0]}.` : '';
  const testsLine = testsTouched
    ? `${testsTouched} changed file path${testsTouched === 1 ? '' : 's'} match a test pattern.`
    : 'No changed path matches a test pattern.';
  const narration = `${lead} ${exampleLine} ${testsLine}`.replace(/\s+/g, ' ').trim();
  return {
    minimum: 5.2,
    mode: 'diff',
    title: 'What changed in the diff',
    kicker: 'READ THE PULL REQUEST',
    label,
    files,
    totalFiles: rawFiles.length,
    added,
    removed,
    testsTouched,
    checks,
    narration,
    caption: captionTakeaway(`${rawFiles.length} file${rawFiles.length === 1 ? '' : 's'} changed · +${added} −${removed} · ${checks.length ? `${checks.length} check${checks.length === 1 ? '' : 's'} to watch` : 'read the diff'}`),
    camera: 'pan',
  };
}

/* Static import graph, or real file anatomy when no import edge touches the
   files in play. */
function connectionSceneData(footage, activity, build) {
  return graphSceneData(footage, activity, build) || anatomySceneData(footage, activity, build);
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

  // Active films open on what the user actually asked or did. Only a
  // repository overview starts with the repo title card.
  if (active) {
    const data = activitySceneData(active, footage);
    if (data) push('activity', data);
  } else {
    push('open', {
      minimum: 4.2,
      title: repoName,
      kicker: 'MIND FLOW · HOW THE REPO WORKS',
      narration: `Welcome. Let's read ${repoName}: ${stats.files} files, ${stats.languages} languages. Big picture first, then the key code.`,
      caption: captionTakeaway(`${repoName}: the big picture, then the code behind it.`),
      camera: 'push',
    });

    if (prompt.trim()) {
      push('brief', {
        minimum: 3.4,
        title: 'The brief',
        kicker: 'YOUR DIRECTION',
        body: prompt.trim(),
        narration: `Your focus: ${spoken(prompt, 110)}`,
        caption: captionTakeaway(prompt.trim()),
        camera: 'drift',
      });
    }
  }

  if (!active) {
    const clusterNames = topClusters.map((cluster) => cluster.shortLabel);
    const lead = (footage.excerpts || []).find((excerpt) => excerpt.kind === 'code' && excerpt.declarations?.length);
    const leadLine = lead
      ? `For example, ${shortPath(lead.path)} declares ${listWords(lead.declarations.slice(0, 2), 2)}.`
      : '';
    push('architecture', {
      minimum: 4.8,
      title: 'Architecture',
      kicker: 'HOW THE CODE IS SHAPED',
      subtitle: `${stats.clusters} area${stats.clusters === 1 ? '' : 's'} · ${stats.files} file${stats.files === 1 ? '' : 's'} · ${stats.imports > 0 ? `${stats.imports} static import${stats.imports === 1 ? '' : 's'}` : `${stats.languages} language${stats.languages === 1 ? '' : 's'}`}`,
      narration: `The map groups ${stats.files} files into ${stats.clusters} areas, with ${listWords(clusterNames, 3)} among the largest. ${stats.imports > 0 ? `${stats.imports} static import${stats.imports === 1 ? ' connects' : 's connect'} them.` : 'No static imports were found, so this follows the real folders.'} ${leadLine}`.trim(),
      caption: captionTakeaway(`The big picture: ${stats.clusters} area${stats.clusters === 1 ? '' : 's'}, ${stats.imports > 0 ? `${stats.imports} static import link${stats.imports === 1 ? '' : 's'}` : 'organized by real folders'}.`),
      clusters: model.clusters.slice(0, 14),
      links: model.clusterLinks.slice(0, 16),
      camera: 'orbit',
    });
  }

  // A review first teaches what the diff changed, before the findings and
  // the exact lines behind each one.
  if (active?.kind === 'review') {
    const diffScene = reviewSceneData(active, footage);
    if (diffScene) push('diff', diffScene);
  }

  // The explanation scene comes before the build plan: plain idea first, then
  // the ordered files. Only one explanation scene is added per film.
  let answerPushed = false;
  if (active) {
    const claimLimit = pacing === 'short' ? 1 : pacing === 'long' ? 3 : 2;
    const answerScene = answerSceneData(active, footage, claimLimit);
    if (answerScene) {
      push('answer', answerScene);
      answerPushed = true;
    }
  }

  // A build question produces a real implementation plan. Put it in the film so
  // the video explains the same verified steps the answer does, using the real
  // declarations and import wiring each step carries.
  if (build?.steps?.length) {
    const stepLimit = pacing === 'short' ? 2 : pacing === 'long' ? 4 : 3;
    const allPlanPaths = new Set(build.steps.map((step) => step.path));
    const shown = build.steps.slice(0, stepLimit);
    const wiredPathsOf = (step) =>
      (step.wiring?.length ? step.wiring : step.depends_on || []).filter(
        (path) => allPlanPaths.has(path) && path !== step.path,
      );
    const steps = shown.map((step, i) => {
      const wiring = wiredPathsOf(step);
      const wiringRefs = [...new Set(wiring)].map((path) => {
        const targetIndex = shown.findIndex((other) => other.path === path);
        return { path, name: basename(path), step: targetIndex >= 0 ? targetIndex + 1 : 0 };
      });
      const importedBySteps = shown
        .map((other, j) => ({ other, j }))
        .filter(({ other, j }) => j !== i && wiredPathsOf(other).includes(step.path))
        .map(({ j }) => j + 1);
      return {
        ...step,
        title: step.title || `Add ${basename(step.path)}`,
        stepNumber: i + 1,
        wiringRefs,
        importedBySteps,
        starting: !wiring.length,
      };
    });
    const feature = cleanFeatureName(build.feature || '');
    const lead = feature
      ? `Here is the ${build.steps.length}-step plan for ${trimClause(feature, 44)}.`
      : `Here is the ${build.steps.length}-step plan.`;
    const stepLines = steps.map((step, i) => `${i + 1}, ${step.title}.`).join(' ');
    const tail = build.steps.length > steps.length
      ? `${build.steps.length - steps.length} more steps follow.`
      : 'Arrows follow real imports.';
    push('plan', {
      minimum: 4.8,
      title: feature ? `Build ${feature}` : 'The plan, step by step',
      kicker: 'YOUR BUILD PLAN · STEP BY STEP',
      feature,
      question: active?.question || '',
      steps,
      totalSteps: build.steps.length,
      foundation: build.foundation,
      narration: `${lead} ${stepLines} ${tail}`.replace(/\s+/g, ' ').trim(),
      caption: captionTakeaway('Each arrow follows a real import: files come after what they import.'),
      camera: 'pan',
    });
  }

  // Draw the static import map around the files in play (or the lead file's
  // real declarations/imports when no import edge touches them). A file
  // activity always gets the file-anatomy diagram, then the import map when
  // the snapshot has real edges around it.
  if (active?.kind === 'file') {
    const anatomy = anatomySceneData(footage, active, build);
    if (anatomy) push('connections', anatomy);
    if (pacing !== 'short') {
      const graph = graphSceneData(footage, active, build);
      if (graph) push('connections', graph);
    }
  } else if (active) {
    if (pacing !== 'short') {
      const connections = connectionSceneData(footage, active, build);
      if (connections) push('connections', connections);
    }
  } else if (model.importEdges?.length) {
    const connections = connectionSceneData(footage, null, null);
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
        ? 2
        : 1
    : pacing === 'short'
      ? 2
      : pacing === 'long'
        ? 4
        : 2;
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
    const declared = (excerpt?.declarations || []).slice(0, 3);
    const importedSpecs = (excerpt?.imports || []).slice(0, 2);
    const outbound = graphEdges
      .filter((edge) => edge.source === file.path)
      .slice(0, 3)
      .map((edge) => ({ path: edge.target, line: edge.line, names: edge.names || [] }));
    const inbound = graphEdges
      .filter((edge) => edge.target === file.path)
      .slice(0, 3)
      .map((edge) => ({ path: edge.source, line: edge.line }));
    const connections = { imports: outbound, importedBy: inbound };

    // The close-up should explain why this file matters here, using only the
    // real plan step, diff entry, source window and import edges in hand.
    const name = basename(file.path);
    const opened = active?.kind === 'file' && active.path === file.path;
    const sourceHit = (active?.sources || []).find((source) => source?.path === file.path);
    const planIndex = (build?.steps || []).findIndex((step) => step.path === file.path);
    const planStep = planIndex >= 0 ? build.steps[planIndex] : null;
    const reviewEntry =
      active?.kind === 'review'
        ? (active.files || [])
            .map((entry) => (typeof entry === 'string' ? { path: entry, kind: 'modified' } : entry))
            .find((entry) => entry?.path === file.path)
        : null;
    const reviewKind = reviewEntry?.kind === 'added' ? 'added' : reviewEntry?.kind === 'deleted' ? 'deleted' : 'modified';
    const reviewAdded = Number(reviewEntry?.added) || 0;
    const reviewRemoved = Number(reviewEntry?.removed) || 0;

    let opening = `Let's open ${name}.`;
    let context = '';
    let reference = sourceHit?.id || excerpt?.id || kindLabel(kind);
    if (opened) {
      opening = `You opened ${name}.`;
    } else if (reviewEntry) {
      const counts = [
        reviewAdded ? `adds ${reviewAdded} line${reviewAdded === 1 ? '' : 's'}` : '',
        reviewRemoved ? `removes ${reviewRemoved} line${reviewRemoved === 1 ? '' : 's'}` : '',
      ].filter(Boolean);
      opening = `${name}, changed in this pull request.`;
      context = `The diff shows it is ${reviewKind}${counts.length ? `, ${counts.join(' and ')}` : ''}.`;
      if ((reviewEntry.symbols || []).length) {
        context += ` It declares ${listWords(reviewEntry.symbols, 3)}.`;
      }
      reference = `Review · ${reviewKind}`;
    } else if (planStep) {
      const anchor = planStep.anchor?.length === 2 ? `lines ${planStep.anchor[0]}–${planStep.anchor[1]}` : '';
      const wires = (planStep.wiring?.length ? planStep.wiring : planStep.depends_on || []).filter(
        (path) => path !== file.path && (build?.steps || []).some((step) => step.path === path),
      );
      opening = `Step ${planIndex + 1}: ${name}.`;
      context = `${anchor ? `Anchored to ${anchor}. ` : ''}${planStep.route ? `Includes the route ${planStep.route}. ` : ''}${
        wires.length
          ? `Imports from ${listWords([...new Set(wires)].map((path) => basename(path)), 2)}.`
          : 'Starts the import chain.'
      }`;
      reference = `Step ${planIndex + 1}`;
    } else if (sourceHit) {
      opening = `${name}, one of the source windows behind your answer.`;
      context = `${sourceHit.start ? `This window begins at line ${sourceHit.start}.` : ''}`;
      reference = sourceHit.id || 'Cited source';
    }

    const windowLine = declared.length
      ? `It declares ${listWords(declared, 3)}.`
      : '';
    const outboundNames = outbound.map((edge) => basename(edge.path));
    const inboundNames = inbound.map((edge) => basename(edge.path));
    const wiringLine = [
      outboundNames.length
        ? `It imports ${listWords(outboundNames, 2)}.`
        : importedSpecs.length
          ? `It imports ${listWords(importedSpecs, 2)}.`
          : '',
      inboundNames.length
        ? `${listWords(inboundNames, 2)} imports it.`
        : '',
    ]
      .filter(Boolean)
      .join(' ');
    const narration = [opening, context, windowLine, wiringLine].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const captionLabel = opened
      ? 'the file you opened'
      : reviewEntry
        ? `${reviewKind} in this pull request`
        : planStep
          ? `step ${planIndex + 1} of your plan`
          : sourceHit
            ? `cited as ${sourceHit.id || 'a source'}`
            : kindLabel(kind);

    push('code', {
      minimum: 4.2,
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
      citation: excerpt?.id || sourceHit?.id || '',
      reference,
      connections,
      narration,
      caption: captionTakeaway(`Reading ${name} — ${captionLabel}.`),
      camera: index % 2 ? 'pan' : 'push',
    });
  }

  if (footage.sources?.length && !answerPushed) {
    const askQuestion = footage.question || question || 'Your question';
    const sourceNames = [...new Set(footage.sources.map((source) => source.path.split('/').pop()))];
    push('evidence', {
      minimum: 4.6,
      title: 'The evidence',
      kicker: 'RETRIEVAL MAP',
      question: askQuestion,
      sources: footage.sources.slice(0, 6),
      narration: `Your question: ${spoken(askQuestion, 80)} Retrieval found ${footage.sources.length} evidence window${footage.sources.length === 1 ? '' : 's'} across ${listWords(sourceNames, 3)}. Each claim points to one of them.`,
      caption: captionTakeaway(`${footage.sources.length} evidence window${footage.sources.length === 1 ? '' : 's'} · answers stay linked to source.`),
      camera: 'parallax',
    });
  }

  if (!active) {
    const languageNames = model.languages.slice(0, 3).map((language) => language.name);
    push('stats', {
      minimum: 4.4,
      title: 'The numbers',
      kicker: 'BEHIND THE MAP',
      narration: `The snapshot holds ${stats.files} files, ${measure.formatted} ${measure.label}, and ${stats.tests} test file${stats.tests === 1 ? '' : 's'}. ${stats.imports > 0 ? `${stats.imports} static import${stats.imports === 1 ? '' : 's'} link them.` : 'No static imports were found.'} Mainly ${listWords(languageNames, 3)}.`,
      caption: captionTakeaway(`${stats.files} files · ${measure.formatted} ${measure.label} · ${stats.tests} test${stats.tests === 1 ? '' : 's'}`),
      camera: 'drift',
    });
  }

  const recap = active
    ? active.kind === 'review'
      ? `We started from ${prLabelFromUrl(active.url) || 'your pull request review'}: the diff, the findings, and the source lines.`
      : active.kind === 'file'
        ? `We started from ${basename(active.path)}: its declarations, imports, and connections.`
        : active.plan?.steps?.length
          ? `We started from your build question: the idea, the plan, and the real imports.`
          : `We started from your question: the idea and the source windows.`
    : `We started from the big picture, key files, and connections.`;
  push('close', {
    minimum: 3.6,
    title: 'Explore it yourself',
    kicker: 'MIND FLOW',
    narration: `${recap} Pinned to one commit of ${repoName}.`,
    caption: captionTakeaway('Open any file. Ask your own question. Every claim stays linked to code.'),
    camera: 'push',
  });

  // Trim to a target duration by removing supporting scenes, never the intro
  // or outro, and never every code close-up. A short cut should still show real
  // code instead of collapsing into a title card and a stats card.
  const target = targetSeconds || PACING.find((p) => p.id === pacing)?.seconds || 36;
  const minCode = pacing === 'short' ? 1 : pacing === 'long' ? 2 : 1;
  let trimmed = [...scenes];
  const durationOf = (list) => list.reduce((sum, scene) => sum + scene.seconds, 0);
  while (trimmed.length > 4 && durationOf(trimmed) > target * 1.16) {
    const codeCount = trimmed.filter((scene) => scene.kind === 'code').length;
    let removeAt = -1;
    let bestScore = Infinity;
    for (let i = 1; i < trimmed.length - 1; i++) {
      const scene = trimmed[i];
      if (scene.kind === 'code' && codeCount <= minCode) continue;
      if (['activity', 'plan', 'answer', 'connections', 'diff'].includes(scene.kind)) continue;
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
    styleHint: options.style || 'toon',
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
    const seconds = Math.max(scene.seconds, audio ? audio + 0.8 : 0);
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
  if (style.toon) {
    paintToonBackdrop(ctx, w, h, style, t, scene);
    return;
  }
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
const DIAGRAM_SCENES = new Set(['answer', 'connections', 'plan', 'architecture', 'diff']);

function paintFinish(ctx, w, h, style, t, scene = null) {
  if (style.grain > 0) {
    const pattern = grainPattern(ctx);
    if (pattern) {
      ctx.save();
      ctx.globalAlpha = style.grain;
      ctx.fillStyle = pattern;
      const offset = style.toon ? 0 : Math.floor(t * 60) % 160;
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
  if (style.letterbox && !style.toon) {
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
  const value = String(text || '').toUpperCase();
  if (style.toon) {
    const star = size * 0.62;
    drawToonSparkle(ctx, x + star, y - size * 0.32, star, style.accent, 0.2);
    ctx.font = fontOf(style, size, 750, style.display);
    ctx.fillStyle = style.ink;
    ctx.textAlign = 'left';
    const width = drawTracked(ctx, value, x + star * 2.8, y, size * 0.12);
    ctx.fillStyle = style.accent;
    ctx.fillRect(x + star * 2.8, y + size * 0.34, Math.max(18, width * 0.72), Math.max(2, size * 0.14));
    return;
  }
  ctx.font = fontOf(style, size, 600, style.mono);
  ctx.fillStyle = style.accent;
  ctx.textAlign = 'left';
  drawTracked(ctx, value, x, y, size * 0.18);
}

function drawRule(ctx, style, x, y, width, alpha = 1) {
  if (style.toon) {
    ctx.save();
    ctx.strokeStyle = style.accent;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(3, width * 0.012);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + width, y);
    ctx.stroke();
    ctx.restore();
    return;
  }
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
    else if (/^\d/.test(token)) parts.push({ text: token, color: style.toon ? '#A8621F' : style.accent2 });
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
  if (!style.toon) {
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
  }

  drawKicker(ctx, style, scene.kicker || 'MIND FLOW', margin, h * 0.23, Math.max(12, w * 0.008));

  const owner = plan.model.owner;
  const repo = plan.model.repoName;
  const vertical = h > w;
  ctx.textAlign = 'left';
  if (owner) {
    ctx.font = fontOf(style, w * 0.028, style.toon ? 700 : 400);
    ctx.fillStyle = style.muted;
    ctx.fillText(`${owner} /`, margin, h * 0.33);
  }
  const titleMaxW = w - margin * 2 - (style.toon && !vertical ? w * 0.2 : 0);
  const titleWeight = style.toon ? 800 : 650;
  ctx.font = fontOf(style, w * 0.1, titleWeight);
  const size = fitFont(ctx, repo, titleMaxW, w * 0.1, w * 0.04, titleWeight, style.display);
  const titleY = h * (owner ? 0.505 : 0.46);
  if (style.toon) {
    drawHeadline(ctx, style, repo, margin, titleY, size, { weight: titleWeight, plate: true });
  } else {
    ctx.font = fontOf(style, size, 650);
    ctx.fillStyle = style.ink;
    ctx.fillText(repo, margin, titleY);
  }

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
    // Cartoon frames have a floor line at 0.805h (0.845h vertical); keep the
    // stat row above it in landscape so the horizon never cuts the labels.
    const valueY = h * (vertical ? 0.78 : 0.73);
    const labelY = h * (vertical ? 0.815 : 0.772);
    if (style.toon) {
      drawHeadline(ctx, style, String(value === 0 ? '0' : value), startX + i * colWidth, valueY, w * 0.028, {
        weight: 800,
        plate: true,
        plateColor: style.accent,
      });
      ctx.globalAlpha = alpha;
    } else {
      ctx.font = fontOf(style, w * 0.026, 600, style.mono);
      ctx.fillStyle = style.ink;
      ctx.fillText(String(value === 0 ? '0' : value), startX + i * colWidth, valueY);
    }
    ctx.font = fontOf(style, w * (style.toon ? 0.0095 : 0.009), 500, style.mono);
    ctx.fillStyle = style.muted;
    drawTracked(ctx, label.toUpperCase(), startX + i * colWidth, labelY, w * 0.0012);
    ctx.globalAlpha = 1;
  });

  if (style.toon) {
    if (!vertical) {
      drawToonPresenter(ctx, style, {
        x: w * 0.845,
        baseY: h * 0.82,
        height: h * 0.47,
        local,
        scene,
        prop: 'page',
        bubble: toonBubbleLine(scene),
        bubbleBounds: { left: w * 0.04, right: w * 0.96 },
        facing: 'left',
      });
    }
    return;
  }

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

function paintToonBrief(ctx, w, h, scene, local, style) {
  const vertical = h > w;
  const square = !vertical && w < h * 1.25;
  const margin = w * (vertical ? 0.065 : 0.08);
  const contentMax = vertical ? w - margin * 2 : w * (square ? 0.55 : 0.64);
  const kickerY = h * (vertical ? 0.105 : 0.135);
  drawKicker(ctx, style, scene.kicker || 'THE BRIEF', margin, kickerY, Math.max(11, w * (vertical ? 0.014 : 0.0078)));

  const pad = w * (vertical ? 0.045 : 0.028);
  const maxTextW = contentMax - pad * 2;
  const maxTextH = h * (vertical ? 0.4 : 0.38);
  const fitted = fitWrapped(
    ctx,
    scene.body || '',
    maxTextW,
    maxTextH,
    6,
    w * (vertical ? 0.045 : 0.034),
    w * (vertical ? 0.028 : 0.022),
    700,
    style.display,
    1.26,
  );
  const cardX = margin;
  const cardY = h * (vertical ? 0.19 : 0.24);
  const lineH = fitted.size * 1.26;
  const cardH = Math.min(h * (vertical ? 0.48 : 0.46), fitted.lines.length * lineH + pad * 2 + h * 0.02);
  drawToonCard(ctx, style, { x: cardX, y: cardY, w: contentMax, h: cardH }, {
    accent: true,
    scale: Math.max(0.75, Math.min(1.35, w / 1500)),
    cel: style.accent2,
  });
  ctx.save();
  ctx.font = fontOf(style, fitted.size * 1.9, 800, style.display);
  ctx.fillStyle = style.accent;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillText('“', cardX + pad * 0.55, cardY + pad * 0.92 + fitted.size * 1.02);
  ctx.font = fontOf(style, fitted.size, 700, style.display);
  ctx.fillStyle = style.ink;
  const textX = cardX + pad * 1.7;
  const textMaxW = contentMax - pad * 2.7;
  fitted.lines.forEach((line, i) => {
    const reveal = easeOutCubic(clamp((local - 0.08 - i * 0.07) / 0.32));
    if (reveal <= 0) return;
    ctx.save();
    ctx.globalAlpha = reveal;
    ctx.fillText(fitText(ctx, line, textMaxW), textX, cardY + pad * 1.1 + fitted.size * 0.85 + i * lineH);
    ctx.restore();
  });
  ctx.restore();

  const noteY = cardY + cardH + h * 0.055;
  drawRule(ctx, style, margin, noteY - h * 0.022, Math.min(contentMax * 0.55, w * 0.4), 0.9);
  ctx.font = fontOf(style, Math.max(9, w * (vertical ? 0.016 : 0.009)), 700, style.display);
  ctx.fillStyle = style.muted;
  drawTracked(ctx, 'DIRECTED BY YOU · GROUNDED IN SOURCE', margin, noteY, Math.max(0.6, w * 0.0012));

  if (vertical) {
    drawToonPresenter(ctx, style, {
      x: w * 0.845,
      baseY: h * 0.848,
      height: h * 0.24,
      local,
      scene,
      prop: 'page',
      facing: 'left',
    });
  } else {
    const hostH = h * (square ? 0.44 : 0.5);
    drawToonPresenter(ctx, style, {
      x: w * (square ? 0.87 : 0.855),
      baseY: h * 0.805 + hostH * 0.02,
      height: hostH,
      local,
      scene,
      prop: 'page',
      bubble: toonBubbleLine(scene),
      bubbleBounds: { left: w * 0.04, right: w * 0.96 },
      facing: 'left',
    });
  }
}

function paintBrief(ctx, w, h, scene, local, style) {
  if (style.toon) {
    paintToonBrief(ctx, w, h, scene, local, style);
    return;
  }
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
  const vertical = h > w;
  const wide = !vertical && w / h > 2.05;
  const margin = w * 0.065;
  drawKicker(ctx, style, scene.kicker || 'ARCHITECTURE', margin, h * (wide ? 0.10 : 0.12), Math.max(11, w * 0.0075));
  ctx.textAlign = 'left';
  const titleSize = fitFont(ctx, scene.title || 'Architecture', w * 0.55, wide ? h * 0.09 : w * 0.05, w * 0.03, style.toon ? 800 : 600, style.display);
  if (style.toon) {
    drawHeadline(ctx, style, scene.title || 'Architecture', margin, h * (wide ? 0.2 : 0.185), titleSize, { weight: 800, plate: true });
  } else {
    ctx.font = fontOf(style, titleSize, 600);
    ctx.fillStyle = style.ink;
    ctx.fillText(scene.title || 'Architecture', margin, h * (wide ? 0.2 : 0.185));
  }
  ctx.font = fontOf(style, w * 0.0095, style.toon ? 600 : 400, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(scene.subtitle || '', margin, h * (wide ? 0.245 : 0.225));

  const clusters = scene.clusters || [];
  const toon = Boolean(style.toon);
  // Leave the right side for the cartoon guide in landscape; ultra-wide
  // frames tighten the orbit so every node stays above the floor line.
  const cx = w * (toon && !vertical ? (wide ? 0.5 : 0.45) : 0.5);
  const cy = h * (toon && vertical ? 0.56 : wide ? 0.575 : 0.58);
  const baseRadius = Math.min(w, h) * (wide ? 0.225 : 0.34);
  const maxFiles = Math.max(1, ...clusters.map((cluster) => cluster.files.length));
  const rand = seeded(scene.seed);
  const unit = w / 1920;

  // Orbital rings, thin and technical (thicker ink on cartoon print).
  ctx.strokeStyle = toon ? 'rgba(43,33,26,0.30)' : style.line;
  ctx.lineWidth = toon ? Math.max(1.6, 2.4 * unit) : 1;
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
    const factor = Math.sqrt(cluster.files.length / maxFiles);
    const size = (toon ? 16 + 34 * factor : 9 + 26 * factor) * unit;
    return { ...cluster, x, y, size, angle, depth: 0.8 + 0.2 * Math.sin(angle + local * 2) };
  });

  // Edges from the repository centre to each area.
  ctx.save();
  for (const node of shown) {
    ctx.strokeStyle = toon ? 'rgba(43,33,26,0.26)' : `${node.color}33`;
    ctx.lineWidth = toon ? Math.max(1.6, 2.2 * unit) : 1.2;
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
    ctx.fillStyle = toon
      ? i % 2
        ? style.accent
        : style.accent2
      : `${node.color}${Math.round((1 - Math.abs(phase - 0.5)) * 190).toString(16).padStart(2, '0')}`;
    ctx.beginPath();
    ctx.arc(x, y, (toon ? 3.4 : 2.2) * unit, 0, TAU);
    ctx.fill();
  }
  ctx.restore();

  // The root.
  const rootPulse = 1 + Math.sin(local * 5) * 0.08;
  if (toon) {
    const rootR = 54 * unit * rootPulse;
    const off = 6 * unit;
    ctx.fillStyle = style.accent;
    ctx.beginPath();
    ctx.arc(cx + off, cy + off * 1.1, rootR, 0, TAU);
    ctx.fill();
    ctx.fillStyle = style.panel;
    ctx.beginPath();
    ctx.arc(cx, cy, rootR, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = Math.max(2.2, 3.2 * unit);
    ctx.stroke();
    // A small coloured centre dot keeps the root from reading as empty paper.
    ctx.fillStyle = style.accent2;
    ctx.beginPath();
    ctx.arc(cx, cy, rootR * 0.26, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = Math.max(1.4, 1.8 * unit);
    ctx.stroke();
  } else {
    ctx.fillStyle = `${style.accent}22`;
    ctx.beginPath();
    ctx.arc(cx, cy, 54 * unit * rootPulse, 0, TAU);
    ctx.fill();
    ctx.fillStyle = style.accent;
    ctx.beginPath();
    ctx.arc(cx, cy, 9 * unit, 0, TAU);
    ctx.fill();
  }
  if (toon) {
    const repoLabel = plan.model.repoName.split('/').pop() || 'root';
    const tagSize = Math.max(10, w * (vertical ? 0.02 : wide ? 0.0112 : 0.0118));
    if (wide) {
      // Ultra-wide orbits are tighter; park the repo tag beside the root so
      // it never sits under the lower area node.
      drawToonTag(ctx, style, repoLabel, cx + 54 * unit * rootPulse + w * 0.05, cy - tagSize * 0.86, tagSize, {
        maxWidth: w * 0.12,
        cel: style.accent2,
      });
    } else {
      drawToonTag(ctx, style, repoLabel, cx, cy + 54 * unit * rootPulse + 26 * unit, tagSize, {
        maxWidth: w * (vertical ? 0.3 : 0.17),
        cel: style.accent2,
      });
    }
  } else {
    ctx.font = fontOf(style, w * 0.0078, 600, style.mono);
    ctx.fillStyle = style.accent2;
    ctx.textAlign = 'center';
    ctx.fillText(plan.model.repoName.split('/').pop()?.slice(0, 18) || 'root', cx, cy + 30 * unit);
  }

  // Area nodes and file dots.
  shown.forEach((node, index) => {
    const reveal = clamp((local - 0.08 - index * 0.04) / 0.4);
    if (reveal <= 0) return;
    const radius = toon ? node.size : node.size * node.depth;
    ctx.save();
    ctx.globalAlpha = easeOutCubic(reveal);
    if (toon) {
      const off = Math.max(3, 6 * unit);
      ctx.fillStyle = index % 2 === 0 ? style.accent : style.toonCel;
      ctx.beginPath();
      ctx.arc(node.x + off, node.y + off * 1.05, radius, 0, TAU);
      ctx.fill();
      ctx.fillStyle = node.color;
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = Math.max(2, 3 * unit);
      ctx.stroke();
    } else {
      ctx.fillStyle = `${node.color}1f`;
      ctx.beginPath();
      ctx.arc(node.x, node.y, radius, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = `${node.color}aa`;
      ctx.lineWidth = 1.3;
      ctx.stroke();
    }

    const dotCount = Math.min(14, node.files.length);
    for (let j = 0; j < dotCount; j++) {
      const a = (j / dotCount) * TAU + node.angle;
      const r = radius + (toon ? 10 : 7) * unit;
      ctx.fillStyle = toon ? style.ink : `${node.color}${j < 5 ? 'cc' : '66'}`;
      ctx.beginPath();
      ctx.arc(node.x + Math.cos(a) * r, node.y + Math.sin(a) * r, (toon ? 2.2 : 1.7) * unit, 0, TAU);
      ctx.fill();
    }

    const label = node.shortLabel.length > 22 ? `${node.shortLabel.slice(0, 21)}…` : node.shortLabel;
    if (toon) {
      const count = node.files.length;
      const countLabel = `${label} · ${count} file${count === 1 ? '' : 's'}`;
      const tagSize = Math.max(9, w * (vertical ? 0.019 : 0.0108));
      drawToonTag(ctx, style, countLabel, node.x, node.y + radius + 18 * unit, tagSize, {
        maxWidth: w * (vertical ? 0.34 : 0.16),
        cel: style.toonCel,
      });
    } else {
      ctx.textAlign = 'center';
      ctx.font = fontOf(style, Math.max(9, w * 0.0076), 600, style.mono);
      ctx.fillStyle = style.ink;
      ctx.fillText(label, node.x, node.y + radius + 22 * unit);
      ctx.font = fontOf(style, Math.max(8, w * 0.0062), 400, style.mono);
      ctx.fillStyle = style.muted;
      ctx.fillText(`${node.files.length}`, node.x, node.y + radius + 36 * unit);
    }
    ctx.restore();
  });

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
      ctx.strokeStyle = style.toon ? style.ink : from.color || style.accent;
      ctx.fillStyle = style.toon ? style.accent : from.color || style.accent;
      ctx.lineWidth = (style.toon ? 2.8 : Math.max(1, Math.min(2.6, 0.8 + (link.count || 1) * 0.35))) * (w / 1920);
      strokeQuadArrow(ctx, p0, control, p1, progress, (style.toon ? 9 : 6) * (w / 1920));
    }
    ctx.restore();
  }

  ctx.textAlign = 'left';
  if (toon) {
    // A compact language key under the subtitle, above the floor line and
    // clear of the caption card on every aspect ratio.
    const legendSize = Math.max(10, w * (vertical ? 0.019 : 0.0112));
    const languages = plan.model.languages.slice(0, 6);
    let cursor = margin;
    let lineY = h * (vertical ? 0.255 : wide ? 0.295 : 0.268);
    const lineH = legendSize * 1.9;
    const maxX = w - margin;
    ctx.textBaseline = 'middle';
    languages.forEach((language) => {
      ctx.font = fontOf(style, legendSize, 750, style.display);
      const label = `${language.name} ${language.files}`;
      const tw = ctx.measureText(label).width;
      const itemW = tw + legendSize * 1.35;
      if (cursor + itemW > maxX && cursor > margin) {
        cursor = margin;
        lineY += lineH;
      }
      ctx.fillStyle = language.color;
      ctx.beginPath();
      ctx.arc(cursor + legendSize * 0.42, lineY - legendSize * 0.05, legendSize * 0.36, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = Math.max(1.2, legendSize * 0.1);
      ctx.stroke();
      ctx.fillStyle = style.ink;
      ctx.fillText(label, cursor + legendSize * 0.95, lineY);
      cursor += itemW + legendSize * 0.65;
    });
    ctx.textBaseline = 'alphabetic';
  } else {
    ctx.font = fontOf(style, w * 0.0078, 400, style.mono);
    ctx.fillStyle = style.muted;
    packLegend(ctx, style, plan.model.languages.slice(0, 5), margin, h - h * 0.085, w * 0.45, w);
  }

  if (toon && !vertical) {
    const hostH = h * 0.46;
    drawToonPresenter(ctx, style, {
      x: w * 0.855,
      baseY: h * 0.805 + hostH * 0.02,
      height: hostH,
      local,
      scene,
      prop: 'wand',
      bubble: toonBubbleLine(scene),
      bubbleBounds: { left: w * 0.04, right: w * 0.96 },
      facing: 'left',
    });
  }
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

  const wide = !vertical && w / h > 2.05;
  drawKicker(ctx, style, scene.kicker || 'CODE CLOSE-UP', margin, h * (wide ? 0.085 : 0.105), Math.max(11, w * 0.0072));
  ctx.textAlign = 'left';
  const title = scene.title || scene.path || 'source';
  const titleWeight = style.toon ? 800 : 600;
  const titleFamily = style.toon ? style.display : style.mono;
  const titleSize = fitFont(ctx, title, w * (vertical ? 0.8 : 0.62), wide ? h * 0.075 : w * (vertical ? 0.048 : 0.032), w * 0.022, titleWeight, titleFamily);
  const titleY = h * (vertical ? 0.17 : wide ? 0.2 : 0.17);
  if (style.toon) {
    drawHeadline(ctx, style, title, margin, titleY, titleSize, { weight: titleWeight, family: titleFamily, plate: true });
  } else {
    ctx.font = fontOf(style, titleSize, 600, style.mono);
    ctx.fillStyle = style.ink;
    ctx.fillText(title, margin, titleY);
  }

  ctx.font = fontOf(style, w * (wide ? 0.008 : 0.009), style.toon ? 600 : 400, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(`${scene.language || 'source'} · ${scene.measure || 'source'} · ${scene.role || 'implementation'}`, margin, h * (wide ? 0.245 : 0.205));

  // Real import links drawn as a rail above the code window.
  const connections = scene.connections || {};
  const railItems = [
    ...(connections.imports || []).slice(0, 2).map((edge) => ({ dir: '→', verb: 'imports', edge })),
    ...(connections.importedBy || []).slice(0, 2).map((edge) => ({ dir: '←', verb: 'imported by', edge })),
  ];
  if (railItems.length) {
    const chipSize = Math.max(9, w * (vertical ? 0.0125 : 0.0078));
    let cursor = margin;
    const railY = h * (wide ? 0.265 : 0.228);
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
  const panelY = h * (wide ? 0.305 : 0.26);
  const panelW = vertical ? w - margin * 2 : w * 0.62;
  const panelH = h * (vertical ? 0.44 : wide ? 0.475 : 0.56);

  // Ghost path behind the panel for depth.
  if (!style.toon) {
    ctx.save();
    ctx.globalAlpha = 0.06;
    ctx.font = fontOf(style, w * 0.08, 700, style.mono);
    ctx.fillStyle = style.ink;
    ctx.fillText((scene.path || '').split('/').pop() || 'source', margin + (vertical ? 0 : w * 0.06), h * 0.88);
    ctx.restore();
  }

  // Window shadow and body.
  if (style.toon) {
    drawToonCard(ctx, style, { x: panelX, y: panelY, w: panelW, h: panelH }, {
      scale: Math.max(0.8, Math.min(1.4, w / 1500)),
      cel: style.accent2,
      fill: style.panel,
    });
  } else {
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
  }

  // Title bar.
  const barH = Math.max(34, h * 0.045);
  if (style.toon) {
    const rr = 16 * (w / 1920);
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(panelX + rr, panelY);
    ctx.lineTo(panelX + panelW - rr, panelY);
    ctx.arcTo(panelX + panelW, panelY, panelX + panelW, panelY + rr, rr);
    ctx.lineTo(panelX + panelW, panelY + barH);
    ctx.lineTo(panelX, panelY + barH);
    ctx.lineTo(panelX, panelY + rr);
    ctx.arcTo(panelX, panelY, panelX + rr, panelY, rr);
    ctx.closePath();
    ctx.fillStyle = '#EFE0C3';
    ctx.fill();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = Math.max(1.8, 2.4 * (w / 1920));
    ctx.beginPath();
    ctx.moveTo(panelX, panelY + barH);
    ctx.lineTo(panelX + panelW, panelY + barH);
    ctx.stroke();
    ctx.restore();
  } else {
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
  }

  const dotY = panelY + barH / 2;
  ['#e0664f', '#e0a64f', '#7fae63'].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    if (style.toon) {
      ctx.arc(panelX + (22 + i * 18) * (w / 1920), dotY, 5 * (w / 1920), 0, TAU);
      ctx.fill();
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = Math.max(1, 1.4 * (w / 1920));
      ctx.stroke();
    } else {
      ctx.arc(panelX + (22 + i * 16) * (w / 1920), dotY, 4 * (w / 1920), 0, TAU);
      ctx.fill();
    }
  });
  ctx.font = fontOf(style, w * 0.0078, style.toon ? 600 : 500, style.mono);
  ctx.fillStyle = style.toon ? style.ink : style.muted;
  ctx.fillText(scene.path || '', panelX + 86 * (w / 1920), dotY + 3 * (w / 1920));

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
      ctx.fillStyle = style.toon ? 'rgba(244,201,93,0.52)' : `${style.accent}18`;
      ctx.fillRect(panelX + 1, y - lineHeight * 0.78, panelW - 2, lineHeight);
      ctx.fillStyle = style.toon ? style.accent : style.accent;
      ctx.fillRect(panelX + 1, y - lineHeight * 0.78, Math.max(3, 3 * (w / 1920)), lineHeight);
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
    if (style.toon) {
      const r = w * 0.038;
      const mx = margin + r;
      // Clear the panel's ink border and offset colour cel, plus the floor line.
      const my = panelY + panelH + Math.max(w * 0.075, 75 * (w / 1920)) + r;
      drawToonMedallion(ctx, style, mx, my, r, String(scene.index + 1).padStart(2, '0'));
      const tx = margin + r * 2 + w * 0.03;
      const kind = kindLabel(scene.fileKind || scene.kind).toUpperCase();
      const kindSize = w * 0.021;
      ctx.font = fontOf(style, kindSize, 800, style.display);
      ctx.fillStyle = style.ink;
      ctx.fillText(fitText(ctx, kind, w - tx - margin), tx, my - w * 0.002);
      ctx.font = fontOf(style, w * 0.015, 650, style.mono);
      ctx.fillStyle = style.muted;
      ctx.fillText(`${scene.measure || 'source'} · ${scene.language || ''}`, tx, my + w * 0.028);
    } else {
      ctx.font = fontOf(style, w * 0.035, 700, style.mono);
      ctx.fillStyle = `${style.accent}33`;
      ctx.fillText(String(scene.index + 1).padStart(2, '0'), margin, y + 10);
      ctx.font = fontOf(style, w * 0.011, 500, style.mono);
      ctx.fillStyle = style.ink;
      ctx.fillText(kindLabel(scene.fileKind || scene.kind).toUpperCase(), margin + w * 0.14, y);
      ctx.font = fontOf(style, w * 0.009, 400, style.mono);
      ctx.fillStyle = style.muted;
      ctx.fillText(`${scene.measure || 'source'} · ${scene.language || ''}`, margin + w * 0.14, y + w * 0.026);
    }
  } else {
    const sideX = panelX + panelW + w * 0.06;
    const sideY = panelY + h * (wide ? 0.005 : 0.02);
    const sideW = Math.max(w * 0.16, Math.min(w * 0.22, w - margin - sideX));
    if (style.toon) {
      const r = wide ? h * 0.068 : w * 0.034;
      drawToonMedallion(ctx, style, sideX + r, sideY + r * 0.92, r, String(scene.index + 1).padStart(2, '0'));
      drawRule(ctx, style, sideX, sideY + r * 0.92 * 2 + h * (wide ? 0.022 : 0.008), Math.min(w * 0.16, sideW), 0.7);
    } else {
      ctx.font = fontOf(style, w * 0.075, 700, style.mono);
      ctx.fillStyle = `${style.accent}2e`;
      ctx.fillText(String(scene.index + 1).padStart(2, '0'), sideX, sideY + h * 0.08);
      drawRule(ctx, style, sideX, sideY + h * 0.115, w * 0.16, 0.7);
    }
    const facts = [
      ['LANGUAGE', scene.language || 'source'],
      ['SIZE', scene.measure || 'source'],
      ['KIND', kindLabel(scene.fileKind || scene.kind)],
      ['IN THIS FILM', scene.reference || scene.citation || 'snapshot'],
    ];
    const factsTop = sideY + h * (wide ? 0.175 : 0.17);
    const factStep = h * (wide ? 0.064 : 0.09);
    const valueGap = w * (wide ? 0.016 : 0.024);
    facts.forEach(([label, value], i) => {
      const y = factsTop + i * factStep;
      ctx.font = fontOf(style, w * (style.toon ? 0.009 : 0.0078), style.toon ? 750 : 600, style.mono);
      ctx.fillStyle = style.accent;
      drawTracked(ctx, label, sideX, y, w * 0.0011);
      ctx.font = fontOf(style, w * (style.toon ? (wide ? 0.0118 : 0.0138) : 0.0125), style.toon ? 750 : 500, style.toon ? style.display : style.mono);
      ctx.fillStyle = style.ink;
      ctx.fillText(fitText(ctx, value, sideW), sideX, y + valueGap);
    });
    ctx.font = fontOf(style, w * (wide ? 0.0092 : 0.0105), style.toon ? 550 : 400, style.display);
    ctx.fillStyle = style.muted;
    drawWrapped(ctx, scene.role || '', sideX, sideY + h * (wide ? 0.45 : 0.55), sideW, w * 0.018, 4);
  }

  // A camera pan is expressed in the surrounding transform; add a soft
  // parallax fleck so the code window sits in a real place (skipped on print).
  if (!style.toon) {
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

/* ── Cartoon explainer layer ────────────────────────────────────────────── */
// Mid-century flat print: off-register colour cels, breathing ink lines,
// limited motion on twos, atomic-age ornaments, and a cartoon presenter who
// gestures at the diagram while the real evidence stays untouched.
const TOON_GROUNDS = [
  { ground: '#CBE7DD', floor: '#B5D9CF' },
  { ground: '#F3E4B9', floor: '#E6D196' },
  { ground: '#F2D3C2', floor: '#E4B8A4' },
  { ground: '#D5E2F1', floor: '#BBCFE5' },
  { ground: '#EBE2CD', floor: '#DACDB4' },
  { ground: '#DDE9C8', floor: '#C8D9AE' },
];

function toonFrame(scene, local) {
  const seconds = Number(scene?.seconds) || 5;
  return Math.floor(clamp(local) * seconds * 12);
}

function toonScale(w) {
  return Math.max(0.66, Math.min(1.7, w / 1500));
}

function drawToonSparkle(ctx, x, y, r, color, rotation = 0, alpha = 1) {
  if (r <= 0) return;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * TAU - Math.PI / 2;
    const radius = i % 2 === 0 ? r : r * 0.32;
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawToonBurst(ctx, x, y, r, points = 12, inner = 0.55, color = '#000', rotation = 0, alpha = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = color;
  ctx.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const angle = (i / (points * 2)) * TAU;
    const radius = i % 2 === 0 ? r : r * inner;
    const px = Math.cos(angle) * radius;
    const py = Math.sin(angle) * radius;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function paintToonBackdrop(ctx, w, h, style, t, scene) {
  const vertical = h > w;
  const scale = w / 1920;
  const local = scene?.seconds ? clamp((t - (scene.start || 0)) / scene.seconds) : 0.5;
  const frame = toonFrame(scene, local);
  const jitter = ((frame % 3) - 1) * Math.max(0.8, 1.6 * scale);
  const rand = seeded((scene?.seed || 1) ^ 0x51ed270b);
  const palette = TOON_GROUNDS[hashString(`${scene?.kind || 'scene'}:${scene?.seed || 1}`) % TOON_GROUNDS.length];

  // One flat ground colour per scene, no gradients.
  ctx.fillStyle = palette.ground;
  ctx.fillRect(0, 0, w, h);

  // Big flat atomic-age planes: a soft disc, a boomerang leaf and a half moon.
  const discX = w * (0.68 + rand() * 0.22);
  const discY = h * (0.16 + rand() * 0.18);
  const discR = Math.min(w, h) * (0.24 + rand() * 0.1);
  ctx.save();
  ctx.fillStyle = 'rgba(255,251,238,0.34)';
  ctx.beginPath();
  ctx.arc(discX, discY, discR, 0, TAU);
  ctx.fill();
  ctx.restore();

  const leafX = w * (0.04 + rand() * 0.12);
  const leafY = h * (0.58 + rand() * 0.18);
  const leafW = Math.min(w, h) * (0.26 + rand() * 0.12);
  ctx.save();
  ctx.translate(leafX, leafY);
  ctx.rotate(-0.32 + rand() * 0.5);
  ctx.fillStyle = 'rgba(43,33,26,0.07)';
  ctx.beginPath();
  ctx.moveTo(-leafW, 0);
  ctx.quadraticCurveTo(0, -leafW * 0.62, leafW, 0);
  ctx.quadraticCurveTo(0, leafW * 0.28, -leafW, 0);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Half-disc peeking from the edge, in a lighter paper tone.
  ctx.save();
  ctx.fillStyle = 'rgba(255,251,238,0.28)';
  ctx.beginPath();
  ctx.arc(w * (0.02 + rand() * 0.08), h * (0.16 + rand() * 0.14), Math.min(w, h) * 0.16, 0, TAU);
  ctx.fill();
  ctx.restore();

  // Sunburst rays from a corner, very quiet so typography still reads.
  const rayX = w * (rand() > 0.5 ? 0.94 : 0.06);
  const rayY = h * (vertical ? 0.06 : 0.08);
  const rayCount = 18;
  const rayLen = Math.max(w, h) * 0.46;
  ctx.save();
  ctx.translate(rayX, rayY);
  for (let i = 0; i < rayCount; i++) {
    if (i % 2) continue;
    const a0 = (i / rayCount) * TAU + local * 0.06;
    const a1 = a0 + (TAU / rayCount) * 0.72;
    ctx.fillStyle = 'rgba(43,33,26,0.045)';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(a0) * rayLen, Math.sin(a0) * rayLen);
    ctx.lineTo(Math.cos(a1) * rayLen, Math.sin(a1) * rayLen);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Polka-dot patch in a corner.
  const dotX = w * 0.88;
  const dotY = h * (vertical ? 0.72 : 0.76);
  ctx.save();
  ctx.fillStyle = 'rgba(43,33,26,0.08)';
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.beginPath();
      ctx.arc(dotX - col * 26 * Math.max(0.7, scale), dotY + row * 24 * Math.max(0.7, scale), Math.max(2, (5 - row * 0.7) * scale), 0, TAU);
      ctx.fill();
    }
  }
  ctx.restore();

  // Floor band and a broken horizon line with gaps.
  const floorY = h * (vertical ? 0.845 : 0.805);
  ctx.fillStyle = palette.floor;
  ctx.fillRect(0, floorY, w, h - floorY);
  ctx.save();
  ctx.translate(jitter, jitter * 0.4);
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = Math.max(2, 3.2 * scale);
  ctx.lineCap = 'round';
  const gaps = [
    [0.1 + rand() * 0.1, 0.14 + rand() * 0.08],
    [0.44 + rand() * 0.08, 0.08 + rand() * 0.06],
    [0.79 + rand() * 0.08, 0.1 + rand() * 0.06],
  ].sort((a, b) => a[0] - b[0]);
  let cursor = 0;
  for (const [startFrac, gapFrac] of [...gaps, [1.02, 0]]) {
    const x0 = cursor;
    const x1 = w * startFrac;
    if (x1 > x0) {
      ctx.beginPath();
      ctx.moveTo(x0, floorY);
      ctx.lineTo(x1, floorY);
      ctx.stroke();
    }
    cursor = w * (startFrac + gapFrac);
  }
  ctx.restore();

  // A sparse scatter of turning sparkles near the edges.
  const spots = [
    [0.055, 0.12, 0.9],
    [0.94, 0.25, 1.15],
    [0.075, 0.52, 0.7],
    [0.9, 0.62, 0.85],
    [0.16, 0.9, 0.65],
    [0.62, 0.08, 0.7],
  ];
  spots.forEach(([sx, sy, size], i) => {
    const px = w * (sx + Math.sin(i * 2.1 + local * 2) * 0.006);
    const py = h * (sy + Math.cos(i * 1.7 + local * 1.6) * 0.008);
    const turn = Math.sin(local * 4 + i) * 0.45 + i * 0.2;
    const color = i % 3 === 0 ? style.accent2 : i % 3 === 1 ? style.accent : style.toonCel;
    drawToonSparkle(ctx, px, py, Math.max(5, 13 * scale * size), color, turn, 0.55);
  });

  // Fine paper fibres.
  ctx.save();
  ctx.fillStyle = 'rgba(43,33,26,0.07)';
  for (let i = 0; i < 70; i++) {
    ctx.fillRect(rand() * w, rand() * h, Math.max(1, rand() * 2), 1);
  }
  ctx.restore();
}

function drawToonCard(ctx, style, box, opts = {}) {
  const scale = opts.scale || Math.max(0.72, Math.min(1.4, Math.min(box.w / 720, box.h / 150)));
  const sw = Math.max(2, (opts.accent ? 3.2 : 2.5) * scale);
  const r = Math.max(8, Math.min(box.h, box.w) * 0.12);
  const cel = opts.cel || (opts.accent ? style.accent : style.toonCel);
  const dx = Math.max(3, 5 * scale);
  const dy = Math.max(3, 6 * scale);
  ctx.save();
  // Hard paper shadow.
  ctx.fillStyle = 'rgba(43,33,26,0.16)';
  roundRect(ctx, box.x + dx * 2.1, box.y + dy * 2.1, box.w, box.h, r);
  ctx.fill();
  // Offset colour cel.
  ctx.fillStyle = cel;
  roundRect(ctx, box.x + dx, box.y + dy, box.w, box.h, r);
  ctx.fill();
  // Paper fill, printed a little off its line.
  ctx.fillStyle = opts.fill || style.panel;
  roundRect(ctx, box.x, box.y, box.w, box.h, r);
  ctx.fill();
  // Breathing ink outline.
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = sw;
  ctx.lineJoin = 'round';
  roundRect(ctx, box.x, box.y, box.w, box.h, r);
  ctx.stroke();
  ctx.restore();
}

function drawToonMedallion(ctx, style, x, y, r, label, opts = {}) {
  const color = opts.color || style.accent;
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x + r * 0.16, y + r * 0.18, r, 0, TAU);
  ctx.fill();
  ctx.fillStyle = style.ink;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = Math.max(1.5, r * 0.08);
  ctx.stroke();
  ctx.fillStyle = opts.textColor || style.panel;
  ctx.font = fontOf(style, r * (String(label).length > 2 ? 0.82 : 1.05), 800, style.display);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(label), x, y + r * 0.06);
  ctx.restore();
}

function drawHeadline(ctx, style, text, x, y, size, opts = {}) {
  const toon = Boolean(style.toon);
  const weight = opts.weight || (toon ? 800 : 650);
  const family = opts.family || style.display;
  const align = opts.align || 'left';
  const alpha = opts.alpha ?? 1;
  const plate = opts.plate ?? toon;
  const plateColor = opts.plateColor || (opts.accentPlate ? style.accent : style.toonCel);
  const letterSpacing = opts.letterSpacing || 0;
  if (!text || alpha <= 0) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.font = fontOf(style, size, weight, family);
  ctx.textAlign = align;
  ctx.textBaseline = opts.baseline || 'alphabetic';
  if (toon && plate) {
    const ox = size * 0.042;
    const oy = size * 0.072;
    ctx.fillStyle = plateColor;
    if (letterSpacing) drawTracked(ctx, text, x + ox, y + oy, letterSpacing, align);
    else ctx.fillText(text, x + ox, y + oy);
  }
  ctx.fillStyle = opts.color || style.ink;
  if (letterSpacing) drawTracked(ctx, text, x, y, letterSpacing, align);
  else ctx.fillText(text, x, y);
  ctx.restore();
}

function drawToonBubble(ctx, style, text, x, y, size, tailX, bounds) {
  if (!text) return;
  ctx.save();
  ctx.font = fontOf(style, size, 750, style.display);
  const textW = ctx.measureText(text).width;
  const padX = size * 0.85;
  const padY = size * 0.52;
  const bw = textW + padX * 2;
  const bh = size + padY * 2;
  // Keep the bubble on screen in narrow/square frames by nudging it inward
  // while the tail still points back at the presenter.
  const cx = bounds
    ? clamp(x, bounds.left + bw / 2, Math.max(bounds.left + bw / 2, bounds.right - bw / 2))
    : x;
  const bx = cx - bw / 2;
  const tx = bounds ? clamp(tailX, bx + bh * 0.35, bx + bw - bh * 0.35) : tailX;
  const by = y;
  const radius = bh * 0.42;
  const dx = Math.max(2.5, size * 0.16);
  const dy = Math.max(2.5, size * 0.18);
  // Hard shadow + offset cel.
  ctx.fillStyle = 'rgba(43,33,26,0.16)';
  roundRect(ctx, bx + dx * 2.1, by + dy * 2.1, bw, bh, radius);
  ctx.fill();
  ctx.fillStyle = style.toonCel;
  roundRect(ctx, bx + dx, by + dy, bw, bh, radius);
  ctx.fill();
  // Tail joins the head.
  const tailW = size * 0.34;
  ctx.beginPath();
  ctx.moveTo(tx - tailW, by + bh - 2);
  ctx.lineTo(tx + tailW, by + bh - 2);
  ctx.lineTo(tx, by + bh + size * 0.62);
  ctx.closePath();
  ctx.fillStyle = style.panel;
  ctx.fill();
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = Math.max(2, size * 0.12);
  ctx.lineJoin = 'round';
  ctx.stroke();
  // Bubble body.
  ctx.fillStyle = style.panel;
  roundRect(ctx, bx, by, bw, bh, radius);
  ctx.fill();
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = Math.max(2, size * 0.12);
  roundRect(ctx, bx, by, bw, bh, radius);
  ctx.stroke();
  ctx.fillStyle = style.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, cx, by + bh / 2 + size * 0.05);
  ctx.restore();
}

/* A small paper tag / label plate used for names on diagrams. x is the
   centre line, y is the top edge. Returns its box so callers can lay out
   next to it. */
function drawToonTag(ctx, style, text, x, y, size, opts = {}) {
  if (!text) return { x, y, w: 0, h: 0 };
  ctx.save();
  ctx.font = fontOf(style, size, opts.weight || 750, opts.family || style.display);
  const maxWidth = opts.maxWidth || Infinity;
  const label = maxWidth < Infinity ? fitText(ctx, text, maxWidth - size * 1.2) : text;
  const textW = ctx.measureText(label).width;
  const padX = size * 0.72;
  const boxW = textW + padX * 2;
  const boxH = size * 1.72;
  const boxX = x - boxW / 2;
  const r = boxH / 2;
  const dx = Math.max(1.5, size * 0.14);
  const dy = Math.max(1.5, size * 0.17);
  ctx.fillStyle = opts.cel || style.toonCel;
  roundRect(ctx, boxX + dx, y + dy, boxW, boxH, r);
  ctx.fill();
  ctx.fillStyle = opts.fill || style.panel;
  roundRect(ctx, boxX, y, boxW, boxH, r);
  ctx.fill();
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = Math.max(1.3, size * 0.12);
  ctx.lineJoin = 'round';
  roundRect(ctx, boxX, y, boxW, boxH, r);
  ctx.stroke();
  ctx.fillStyle = opts.color || style.ink;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x, y + boxH / 2 + size * 0.05);
  ctx.restore();
  return { x: boxX, y, w: boxW, h: boxH };
}

function drawToonPresenter(ctx, style, options = {}) {
  const {
    x,
    baseY,
    height: rawHeight,
    local = 0.5,
    scene = null,
    prop = 'wand',
    wave = false,
    bubble = '',
    bubbleBounds = null,
    facing = 'left',
  } = options;
  // A smaller corner guide leaves the stage to the live diagrams and cursor.
  const H = (rawHeight || 0) * 0.78;
  if (!H || H <= 0) return;
  const frame = toonFrame(scene, local);
  const time = frame / 12;
  const dir = facing === 'left' ? -1 : 1;
  const bob = wave ? Math.sin(time * 4.6) * H * 0.012 : Math.sin(time * 2.8) * H * 0.004;
  const stepJ = ((frame % 3) - 1) * H * 0.0035;
  const ox = x + stepJ;
  const gy = baseY + bob;
  const ink = style.ink;
  const lw = Math.max(2, H * 0.015);
  const off = Math.max(1.6, H * 0.011);
  const skin = '#F1C7A3';
  const hair = '#3E2B22';
  const shirt = style.accent;
  const pants = '#35506F';
  const shoe = '#2B211A';
  const paper = style.panel;

  const celPath = (fill, build, strokeW = lw) => {
    ctx.save();
    ctx.translate(off, off);
    build();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
    ctx.save();
    build();
    ctx.strokeStyle = ink;
    ctx.lineWidth = strokeW;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  };

  const headR = H * 0.118;
  const headCy = gy - H * 0.795;
  const shoulderY = gy - H * 0.645;
  const hipY = gy - H * 0.365;
  const torsoTopW = H * 0.115;
  const torsoBotW = H * 0.135;
  const shoulderW = H * 0.13;

  // Ground shadow.
  ctx.save();
  ctx.fillStyle = 'rgba(43,33,26,0.16)';
  ctx.beginPath();
  ctx.ellipse(ox, gy - H * 0.008, H * 0.2, H * 0.035, 0, 0, TAU);
  ctx.fill();
  ctx.restore();

  // Legs.
  const leg = (cxTop, cxBottom) => () => {
    ctx.beginPath();
    ctx.moveTo(ox + cxTop - H * 0.058, hipY + H * 0.01);
    ctx.lineTo(ox + cxTop + H * 0.058, hipY + H * 0.01);
    ctx.lineTo(ox + cxBottom + H * 0.05, gy - H * 0.065);
    ctx.quadraticCurveTo(ox + cxBottom + H * 0.05, gy - H * 0.035, ox + cxBottom + H * 0.035, gy - H * 0.035);
    ctx.lineTo(ox + cxBottom - H * 0.035, gy - H * 0.035);
    ctx.quadraticCurveTo(ox + cxBottom - H * 0.05, gy - H * 0.035, ox + cxBottom - H * 0.05, gy - H * 0.065);
    ctx.closePath();
  };
  celPath(pants, leg(-H * 0.075, -H * 0.085));
  celPath(pants, leg(H * 0.075, H * 0.09));

  // Shoes.
  const shoePath = (sx) => () => {
    ctx.beginPath();
    ctx.ellipse(ox + sx + dir * H * 0.018, gy - H * 0.026, H * 0.082, H * 0.036, dir * 0.08, 0, TAU);
  };
  celPath(shoe, shoePath(-H * 0.09));
  celPath(shoe, shoePath(H * 0.09));
  ctx.save();
  ctx.fillStyle = 'rgba(255,250,235,0.5)';
  ctx.beginPath();
  ctx.ellipse(ox - H * 0.105 + dir * H * 0.03, gy - H * 0.04, H * 0.022, H * 0.009, -0.3, 0, TAU);
  ctx.fill();
  ctx.restore();

  // Torso (shirt).
  celPath(shirt, () => {
    ctx.beginPath();
    ctx.moveTo(ox - torsoTopW, shoulderY + H * 0.012);
    ctx.quadraticCurveTo(ox, shoulderY - H * 0.03, ox + torsoTopW, shoulderY + H * 0.012);
    ctx.lineTo(ox + torsoBotW, hipY);
    ctx.quadraticCurveTo(ox, hipY + H * 0.03, ox - torsoBotW, hipY);
    ctx.closePath();
  });
  // Belt line.
  ctx.save();
  ctx.strokeStyle = ink;
  ctx.lineWidth = lw * 0.8;
  ctx.beginPath();
  ctx.moveTo(ox - torsoBotW * 0.9, hipY - H * 0.008);
  ctx.lineTo(ox + torsoBotW * 0.9, hipY - H * 0.008);
  ctx.stroke();
  ctx.restore();

  // Arms. One sleeve ends in a pointing hand, the other hangs (or waves).
  const drawSleeve = (from, ctrl, to) => {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = ink;
    ctx.lineWidth = H * 0.06;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.quadraticCurveTo(ctrl.x, ctrl.y, to.x, to.y);
    ctx.stroke();
    ctx.strokeStyle = shirt;
    ctx.lineWidth = H * 0.036;
    ctx.beginPath();
    ctx.moveTo(from.x + off * 0.55, from.y + off * 0.55);
    ctx.quadraticCurveTo(ctrl.x + off * 0.55, ctrl.y + off * 0.55, to.x + off * 0.55, to.y + off * 0.55);
    ctx.stroke();
    ctx.restore();
    celPath(skin, () => {
      ctx.beginPath();
      ctx.ellipse(to.x, to.y, H * 0.044, H * 0.05, 0, 0, TAU);
    });
  };

  const waveSwing = Math.sin(time * 7.4);
  const pointShoulder = { x: ox + dir * shoulderW * 0.82, y: shoulderY + H * 0.045 };
  const pointHand = wave
    ? { x: ox + dir * H * 0.275, y: shoulderY - H * 0.12 + waveSwing * H * 0.04 }
    : { x: ox + dir * (H * 0.3 + Math.sin(time * 2.2) * H * 0.01), y: shoulderY - H * 0.06 };
  const pointCtrl = { x: ox + dir * H * 0.23, y: shoulderY + H * 0.11 };
  const otherShoulder = { x: ox - dir * shoulderW * 0.82, y: shoulderY + H * 0.045 };
  const otherHand = wave
    ? { x: ox - dir * H * 0.25, y: shoulderY - H * 0.07 + Math.sin(time * 7.4 + 1.4) * H * 0.036 }
    : { x: ox - dir * H * 0.155, y: gy - H * 0.365 + Math.sin(time * 2.6) * H * 0.008 };
  const otherCtrl = wave
    ? { x: ox - dir * H * 0.22, y: shoulderY + H * 0.12 }
    : { x: ox - dir * H * 0.225, y: shoulderY + H * 0.15 };
  drawSleeve(otherShoulder, otherCtrl, otherHand);
  drawSleeve(pointShoulder, pointCtrl, pointHand);

  // Prop in the raised hand.
  if (!wave) {
    const hx = pointHand.x;
    const hy = pointHand.y;
    if (prop === 'magnifier') {
      const lensX = hx + dir * H * 0.085;
      const lensY = hy - H * 0.085;
      ctx.save();
      ctx.strokeStyle = ink;
      ctx.lineWidth = H * 0.03;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(lensX - dir * H * 0.035, lensY + H * 0.04);
      ctx.stroke();
      ctx.restore();
      celPath(paper, () => {
        ctx.beginPath();
        ctx.arc(lensX, lensY, H * 0.07, 0, TAU);
      }, lw * 1.35);
      ctx.save();
      ctx.strokeStyle = style.accent2;
      ctx.lineWidth = lw * 0.8;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(lensX, lensY, H * 0.036, Math.PI * 1.05, Math.PI * 1.55);
      ctx.stroke();
      ctx.restore();
    } else if (prop === 'page') {
      ctx.save();
      ctx.translate(hx + dir * H * 0.095, hy - H * 0.025);
      ctx.rotate(dir * -0.08);
      celPath(paper, () => {
        ctx.beginPath();
        ctx.rect(-H * 0.065, -H * 0.085, H * 0.13, H * 0.17);
      }, lw);
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 0.7;
      ctx.lineCap = 'round';
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.moveTo(-H * 0.036, -H * 0.04 + i * H * 0.035);
        ctx.lineTo(H * 0.036, -H * 0.04 + i * H * 0.035);
        ctx.stroke();
      }
      drawToonSparkle(ctx, 0, H * 0.045, H * 0.024, style.accent, 0.2);
      ctx.restore();
    } else if (prop === 'bulb') {
      // Floating idea bulb above the head.
      const bx = ox + dir * headR * 0.72;
      const by = headCy - headR * 1.85 + Math.sin(time * 3.1) * H * 0.008;
      ctx.save();
      ctx.strokeStyle = style.accent;
      ctx.lineWidth = lw * 0.8;
      ctx.lineCap = 'round';
      for (let i = -2; i <= 2; i++) {
        const a = -Math.PI / 2 + i * 0.42;
        ctx.beginPath();
        ctx.moveTo(bx + Math.cos(a) * H * 0.085, by + Math.sin(a) * H * 0.085);
        ctx.lineTo(bx + Math.cos(a) * H * 0.12, by + Math.sin(a) * H * 0.12);
        ctx.stroke();
      }
      ctx.restore();
      celPath('#F4C95D', () => {
        ctx.beginPath();
        ctx.arc(bx, by, H * 0.06, 0, TAU);
      });
      ctx.save();
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.rect(bx - H * 0.026, by + H * 0.052, H * 0.052, H * 0.03);
      ctx.fill();
      ctx.restore();
    } else {
      // Teacher's pointer wand.
      ctx.save();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 1.05;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx + dir * H * 0.125, hy - H * 0.14);
      ctx.stroke();
      ctx.restore();
      drawToonSparkle(ctx, hx + dir * H * 0.138, hy - H * 0.155, H * 0.032, style.accent, time * 0.8);
    }
  }

  // Neck.
  celPath(skin, () => {
    ctx.beginPath();
    ctx.rect(ox - H * 0.033, gy - H * 0.735, H * 0.066, H * 0.115);
  });

  // Head: hair cap, face disc, fringe, nose, eyes, mouth.
  celPath(hair, () => {
    ctx.beginPath();
    ctx.arc(ox, headCy - headR * 0.08, headR * 1.13, 0, TAU);
  });
  celPath(skin, () => {
    ctx.beginPath();
    ctx.arc(ox, headCy, headR, 0, TAU);
  });
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ox - headR * 0.94, headCy - headR * 0.2);
  ctx.quadraticCurveTo(ox - headR * 0.72, headCy - headR * 1.0, ox + headR * 0.16, headCy - headR * 0.9);
  ctx.quadraticCurveTo(ox + headR * 0.94, headCy - headR * 0.78, ox + headR * 0.94, headCy - headR * 0.16);
  ctx.quadraticCurveTo(ox + headR * 0.52, headCy - headR * 0.48, ox - headR * 0.04, headCy - headR * 0.42);
  ctx.quadraticCurveTo(ox - headR * 0.54, headCy - headR * 0.38, ox - headR * 0.94, headCy - headR * 0.2);
  ctx.closePath();
  ctx.fillStyle = hair;
  ctx.fill();
  ctx.restore();

  // Nose bump on the side the presenter faces.
  celPath(skin, () => {
    ctx.beginPath();
    ctx.arc(ox + dir * headR * 0.93, headCy + headR * 0.08, headR * 0.15, 0, TAU);
  }, lw * 0.8);

  // Eyes with a blink, pupils looking toward the board.
  const blink = Math.sin(time * 2.2 + 0.4) > 0.955;
  const eyeY = headCy - headR * 0.08;
  const eyeDx = headR * 0.34;
  const eyeShift = dir * headR * 0.08;
  [-1, 1].forEach((side) => {
    const ex = ox + side * eyeDx + eyeShift;
    if (blink) {
      ctx.save();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 0.72;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(ex - headR * 0.17, eyeY);
      ctx.quadraticCurveTo(ex, eyeY + headR * 0.09, ex + headR * 0.17, eyeY);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      ctx.fillStyle = paper;
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, headR * 0.185, headR * 0.235, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = ink;
      ctx.lineWidth = lw * 0.66;
      ctx.stroke();
      ctx.fillStyle = ink;
      ctx.beginPath();
      ctx.arc(ex + dir * headR * 0.055, eyeY + headR * 0.025, headR * 0.088, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  });

  // Cheek blush and mouth (talking in short beats).
  ctx.save();
  ctx.fillStyle = 'rgba(217,72,43,0.24)';
  ctx.beginPath();
  ctx.ellipse(ox - dir * headR * 0.52, headCy + headR * 0.34, headR * 0.22, headR * 0.12, 0, 0, TAU);
  ctx.fill();
  ctx.restore();

  const mouthX = ox + dir * headR * 0.1;
  const mouthY = headCy + headR * 0.42;
  const talking = Math.sin(time * 6.4 + 0.5) > 0.18;
  if (talking) {
    ctx.save();
    ctx.beginPath();
    ctx.ellipse(mouthX, mouthY + headR * 0.02, headR * 0.16, headR * 0.11, 0, 0, TAU);
    ctx.fillStyle = '#8B382A';
    ctx.fill();
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * 0.75;
    ctx.stroke();
    ctx.restore();
  } else {
    ctx.save();
    ctx.beginPath();
    ctx.arc(mouthX, mouthY - headR * 0.1, headR * 0.24, Math.PI * 0.18, Math.PI * 0.82);
    ctx.strokeStyle = ink;
    ctx.lineWidth = lw * 0.85;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  if (bubble) {
    const fontSize = Math.max(12, H * 0.085);
    ctx.save();
    ctx.font = fontOf(style, fontSize, 750, style.display);
    const bh = fontSize + fontSize * 0.52 * 2;
    const by = headCy - headR * 1.25 - bh - fontSize * 0.72;
    ctx.restore();
    drawToonBubble(ctx, style, bubble, ox, by, fontSize, ox + dir * headR * 0.25, bubbleBounds);
  }
}

function toonBubbleLine(scene) {
  if (!scene) return '';
  if (scene.kind === 'activity') {
    const kicker = String(scene.kicker || '').toUpperCase();
    if (kicker.includes('BUILD')) return "Let's build it!";
    if (scene.activityKind === 'review') return "Let's review!";
    if (scene.activityKind === 'file') return "Let's read it!";
    return 'Great question!';
  }
  if (scene.kind === 'open') return 'Welcome!';
  if (scene.kind === 'brief') return 'Listen close!';
  if (scene.kind === 'architecture') return 'Big picture!';
  if (scene.kind === 'stats') return "Let's count!";
  if (scene.kind === 'code') return 'Read with me!';
  if (scene.kind === 'close') return 'Your turn!';
  return '';
}

function drawPill(ctx, style, text, x, y, size, color = style.accent, filled = false) {
  const value = String(text || '');
  if (style.toon) {
    ctx.save();
    ctx.font = fontOf(style, size, 700, style.display);
    const width = Math.max(size * 2.2, ctx.measureText(value).width + size * 1.45);
    const height = size * 1.85;
    const r = height / 2;
    const dx = Math.max(2, size * 0.16);
    const dy = Math.max(2, size * 0.18);
    ctx.fillStyle = filled ? style.ink : color;
    roundRect(ctx, x + dx, y + dy, width, height, r);
    ctx.fill();
    ctx.fillStyle = filled ? color : style.panel;
    roundRect(ctx, x, y, width, height, r);
    ctx.fill();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = Math.max(1.5, size * 0.11);
    roundRect(ctx, x, y, width, height, r);
    ctx.stroke();
    ctx.fillStyle = filled ? style.panel : color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(value, x + size * 0.7, y + height / 2 + size * 0.06);
    ctx.restore();
    return width;
  }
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
  if (style.toon) {
    drawToonCard(ctx, style, box, {
      accent: opts.accent,
      scale: Math.max(0.72, Math.min(1.35, (opts.scale || 1) * 0.95)),
      cel: opts.accent ? style.accent : (opts.cel || style.toonCel),
    });
    return;
  }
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
  const titleStr = scene.title || 'How the answer is built';
  const titleWeight = style.toon ? 800 : 600;
  const titleSize = fitFont(ctx, titleStr, w * (vertical ? 0.82 : 0.6), unit * (vertical ? 0.045 : 0.034), unit * 0.022, titleWeight, style.display);
  if (style.toon) {
    drawHeadline(ctx, style, titleStr, margin, h * (vertical ? 0.168 : 0.178), titleSize, { weight: 800, plate: true });
  } else {
    ctx.font = fontOf(style, titleSize, 600);
    ctx.fillStyle = style.ink;
    ctx.fillText(titleStr, margin, h * (vertical ? 0.168 : 0.178));
  }
  if (!vertical) {
    ctx.textAlign = 'right';
    ctx.font = fontOf(style, Math.max(10, w * 0.008), style.toon ? 700 : 500, style.mono);
    ctx.fillStyle = style.muted;
    ctx.fillText(`${claims.length} claim${claims.length === 1 ? '' : 's'} → ${sources.length} cited window${sources.length === 1 ? '' : 's'}`, w - margin, h * 0.178);
    ctx.font = fontOf(style, Math.max(9, unit * 0.0082), style.toon ? 600 : 400, style.mono);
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
  // Toon captions sit in an opaque paper card at the bottom of the frame, so
  // the diagram reserves that band instead of running underneath it.
  const contentBottom = h * (vertical ? 0.83 : style.toon ? 0.795 : 0.835);
  const contentH = contentBottom - contentTop;
  const pad = Math.max(10, (vertical ? w * 0.028 : w * 0.015));
  const radius = Math.max(10, 16 * scale);

  let questionBox;
  let questionFont;
  let claimBoxes = [];
  let sourceBoxes = [];

  const qWeight = style.toon ? 650 : 550;
  if (vertical) {
    const qMaxW = w - margin * 2 - pad * 2;
    const qFit = fitWrapped(ctx, scene.question || '', qMaxW, h * 0.1, 3, w * 0.025, w * 0.018, qWeight, style.display);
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
    const qFit = fitWrapped(ctx, scene.question || '', leftW - questionPad * 2, contentH * 0.62, 5, unit * 0.0185, unit * 0.011, qWeight, style.display);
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
    ctx.strokeStyle = style.toon ? style.accent2 : `${style.accent2}88`;
    ctx.fillStyle = style.toon ? style.ink : `${style.accent2}cc`;
    ctx.lineWidth = (style.toon ? 3.2 : 1.6) * lineScale;
    strokeQuadArrow(ctx, from, control, to, progress, arrowSize * (style.toon ? 1.15 : 1));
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
        ctx.strokeStyle = style.toon
          ? fallback
            ? style.muted
            : style.accent
          : fallback
            ? `${style.accent}77`
            : `${style.accent}${cited.length > 1 ? 'aa' : 'dd'}`;
        ctx.fillStyle = style.toon ? (fallback ? style.muted : style.ink) : fallback ? `${style.accent}99` : style.accent2;
        ctx.lineWidth = (fallback ? (style.toon ? 2 : 1.15) : style.toon ? 3.4 : 1.9) * lineScale;
        strokeQuadArrow(ctx, from, control, to, progress, arrowSize * (style.toon ? 1.05 : 0.9));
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
  ctx.font = fontOf(style, Math.max(9, unit * 0.0082), style.toon ? 800 : 700, style.toon ? style.display : style.mono);
  drawTracked(ctx, 'QUESTION', questionBox.x + qPad, questionBox.y + qPad * 0.95, Math.max(0.6, unit * 0.0012));
  ctx.fillStyle = style.ink;
  ctx.font = fontOf(style, questionFont.size, qWeight, style.display);
  const qLineH = questionFont.size * 1.28;
  const qTextTop = questionBox.y + qPad + (vertical ? w * 0.018 : unit * 0.016) + questionFont.size * 0.8;
  questionFont.lines.forEach((line, i) => {
    ctx.fillText(line, questionBox.x + qPad, qTextTop + i * qLineH);
  });
  ctx.restore();

  // Column headers.
  ctx.save();
  ctx.font = fontOf(style, Math.max(8.5, unit * 0.008), style.toon ? 800 : 650, style.toon ? style.display : style.mono);
  ctx.fillStyle = style.toon ? style.ink : style.muted;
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
    if (style.toon) {
      drawToonMedallion(ctx, style, badgeX + badge / 2, badgeY + badge / 2, badge / 2, String(index + 1));
    } else {
      ctx.fillStyle = `${style.accent}2a`;
      ctx.beginPath();
      ctx.arc(badgeX + badge / 2, badgeY + badge / 2, badge / 2, 0, TAU);
      ctx.fill();
      ctx.fillStyle = style.accent2;
      ctx.font = fontOf(style, badge * 0.42, 700, style.mono);
      ctx.textAlign = 'center';
      ctx.fillText(String(index + 1), badgeX + badge / 2, badgeY + badge / 2 + badge * 0.15);
    }
    ctx.textAlign = 'left';
    if (style.toon) {
      ctx.fillStyle = style.ink;
    }

    const textX = badgeX + badge + innerPad * 0.6;
    const textW = box.x + box.w - innerPad - textX;
    const cites = claim.cites || [];
    const footer = cites.length ? Math.max(12, unit * 0.022) : 0;
    const textAvailH = box.h - innerPad * 1.8 - footer;
    const baseSize = vertical ? w * 0.024 : unit * 0.013;
    const claimWeight = style.toon ? 600 : 500;
    const fit = fitWrapped(ctx, claim.text || '', textW, textAvailH, vertical ? 6 : 4, baseSize, baseSize * 0.62, claimWeight, style.display, 1.32);
    ctx.fillStyle = style.ink;
    ctx.font = fontOf(style, fit.size, claimWeight, style.display);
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
    ctx.font = fontOf(style, nameSize, style.toon ? 800 : 600, style.toon ? style.display : style.mono);
    ctx.fillText(fitText(ctx, basename(source.path), contentW), contentX, top + chipSize * 0.85 + nameSize * 0.34);
    const pathY = top + chipSize * 1.7 + pathSize * 0.98;
    ctx.fillStyle = style.muted;
    ctx.font = fontOf(style, pathSize, style.toon ? 550 : 400, style.mono);
    const location = source.path.includes('/') ? source.path : 'repository root';
    ctx.fillText(fitText(ctx, location, contentW), contentX, pathY);
    const linesLabel = source.start === source.end ? `L${source.start}` : `L${source.start}–${source.end}`;
    ctx.fillStyle = style.accent2;
    ctx.font = fontOf(style, lineSize, style.toon ? 700 : 550, style.mono);
    ctx.fillText(linesLabel, contentX, pathY + lineSize * 1.6);
    ctx.restore();
  });
}

/* Static import graph around the activity, or real file anatomy when no
   import edge touches the lead file. */
function paintConnections(ctx, w, h, scene, local, style) {
  const vertical = h > w * 1.15;
  const wide = !vertical && w / h > 2.05;
  const margin = w * (vertical ? 0.065 : 0.06);
  const unit = vertical ? w : Math.min(w, h * 1.72);
  const scale = unit / 1920;
  const mode = scene.mode || 'graph';

  drawKicker(ctx, style, scene.kicker || 'STATIC IMPORT MAP', margin, h * 0.105, Math.max(11, w * 0.0074));
  ctx.textAlign = 'left';
  const titleStr = scene.title || 'How the code connects';
  const titleWeight = style.toon ? 800 : 600;
  const titleSize = fitFont(ctx, titleStr, w * (vertical ? 0.82 : 0.62), wide ? h * 0.085 : w * (vertical ? 0.05 : 0.043), w * 0.024, titleWeight, style.display);
  if (style.toon) {
    drawHeadline(ctx, style, titleStr, margin, h * (vertical ? 0.166 : wide ? 0.20 : 0.174), titleSize, { weight: 800, plate: true });
  } else {
    ctx.font = fontOf(style, titleSize, 600);
    ctx.fillStyle = style.ink;
    ctx.fillText(titleStr, margin, h * (vertical ? 0.166 : 0.174));
  }
  ctx.font = fontOf(style, Math.max(9, unit * 0.0084), style.toon ? 600 : 400, style.mono);
  ctx.fillStyle = style.muted;
  const noteText =
    mode === 'anatomy'
      ? 'Read from the fetched source file — literal names only.'
      : 'Static imports from the snapshot — not a runtime trace.';
  ctx.textAlign = vertical ? 'left' : 'right';
  ctx.fillText(fitText(ctx, noteText, vertical ? w - margin * 2 : w * 0.5), vertical ? margin : w - margin, h * (vertical ? 0.197 : wide ? 0.228 : 0.198));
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
            items.length ? (style.toon ? 750 : 550) : 400,
            items.length && !style.toon ? style.mono : style.display,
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
      const nameSize = fitFont(ctx, primary.label || 'file', primaryBox.w - pad * 2, unit * 0.032, unit * 0.018, style.toon ? 800 : 600, style.display);
      ctx.font = fontOf(style, nameSize, style.toon ? 800 : 600, style.display);
      ctx.fillText(fitText(ctx, primary.label || basename(primary.path), primaryBox.w - pad * 2), primaryBox.x + pad, primaryBox.y + pad * 2.2 + nameSize * 0.85);
      ctx.fillStyle = style.muted;
      ctx.font = fontOf(style, Math.max(9, unit * 0.009), style.toon ? 550 : 400, style.mono);
      const primaryDir = primary.path?.includes('/') ? primary.path : 'repository root';
      const pathLines = wrapLines(ctx, primaryDir, primaryBox.w - pad * 2).slice(0, 2);
      pathLines.forEach((line, i) => ctx.fillText(line, primaryBox.x + pad, primaryBox.y + pad * 2.2 + nameSize * 1.8 + i * unit * 0.015));
      ctx.fillStyle = style.accent2;
      ctx.font = fontOf(style, Math.max(9, unit * 0.009), style.toon ? 750 : 500, style.mono);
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
          ctx.font = fontOf(
            style,
            items.length ? Math.max(10, unit * 0.0115) : Math.max(9, unit * 0.0095),
            items.length ? (style.toon ? 750 : 550) : 400,
            items.length && !style.toon ? style.mono : style.display,
          );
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
    if (nodes.length <= 2) {
      // One or two modules stack down the middle so the arrow and its
      // label get real room instead of being pinched between columns.
      const gapY = h * 0.17;
      const cardW = (w - margin * 2) * (nodes.length === 1 ? 0.82 : 0.9);
      const cardH = Math.min(h * 0.2, contentH * 0.26);
      const totalH = nodes.length * cardH + (nodes.length - 1) * gapY;
      const startY = contentTop + (contentH - totalH) / 2;
      nodes.forEach((node, i) => {
        boxes.push({
          x: (w - cardW) / 2,
          y: startY + i * (cardH + gapY),
          w: cardW,
          h: cardH,
        });
      });
    } else {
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
    }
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
    ctx.strokeStyle = style.toon ? style.accent : `${style.accent}cc`;
    ctx.fillStyle = style.toon ? style.ink : style.accent;
    ctx.lineWidth = weight * lineScale * (vertical ? 1.35 : 0.95) * (style.toon ? 1.5 : 1);
    strokeQuadArrow(ctx, from, control, to, progress, Math.max(vertical ? 10 : 7, unit * (vertical ? 0.013 : 0.0085)) * (style.toon ? 1.2 : 1));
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
    ctx.fillStyle = node.focus ? (style.toon ? style.accent : style.accent2) : style.ink;
    ctx.font = fontOf(style, nameSize, style.toon ? 800 : 600, style.toon ? style.display : style.mono);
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
    roundRect(ctx, left, top, chipW, chipH, style.toon ? chipH * 0.34 : chipH / 2);
    ctx.fill();
    ctx.strokeStyle = style.toon ? style.ink : `${style.accent}55`;
    ctx.lineWidth = vertical ? 1.5 : 1;
    ctx.stroke();
    ctx.fillStyle = style.toon ? style.ink : style.accent2;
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
  if (style.toon) {
    drawToonCard(ctx, style, { x: margin, y: h * 0.44, w: chipW, h: chipH }, { accent: true, scale: Math.max(0.7, w / 1920), fill: style.panel });
  } else {
    ctx.fillStyle = `${style.accent}22`;
    roundRect(ctx, margin, h * 0.44, chipW, chipH, 6 * (w / 1920));
    ctx.fill();
    ctx.strokeStyle = `${style.accent}88`;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  ctx.font = fontOf(style, w * 0.0078, 600, style.mono);
  ctx.fillStyle = style.toon ? style.ink : style.accent2;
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
    if (style.toon) {
      drawToonCard(ctx, style, { x: node.x - cardW / 2, y: node.y - cardH / 2, w: cardW, h: cardH }, {
        scale: Math.max(0.7, w / 1920),
        accent: false,
      });
    } else {
      ctx.fillStyle = style.panel;
      roundRect(ctx, node.x - cardW / 2, node.y - cardH / 2, cardW, cardH, 8 * (w / 1920));
      ctx.fill();
      ctx.strokeStyle = style.line;
      ctx.stroke();
    }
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

/* Review diff diagram: one bar per changed file (added vs removed lines from
   the pull request itself) plus the deterministic checks the review flagged,
   so the viewer sees what changed and what to watch before the findings. */
function paintDiff(ctx, w, h, scene, local, style) {
  const vertical = h > w * 1.08;
  const wide = !vertical && w / h > 2.05;
  const margin = w * (vertical ? 0.065 : 0.06);
  const scale = w / 1920;
  const files = (scene.files || []).slice(0, vertical ? 5 : 6);
  const checks = (scene.checks || []).slice(0, vertical ? 2 : 3);
  const added = Number(scene.added) || files.reduce((sum, file) => sum + (Number(file.added) || 0), 0);
  const removed = Number(scene.removed) || files.reduce((sum, file) => sum + (Number(file.removed) || 0), 0);
  const totalFiles = Number(scene.totalFiles) || files.length;
  const testsTouched = Number(scene.testsTouched) || 0;
  const ADD = '#6fb58a';
  const DEL = '#e0664f';
  const label = scene.label || '';

  // Pills share one baseline helper so the new diagram reads like the others.
  let pillX = margin;
  const pillY = h * (vertical ? 0.19 : wide ? 0.235 : 0.215);
  const pillSize = Math.max(9, w * (vertical ? 0.0115 : 0.0086));
  const pillH = pillSize * 1.7;
  const drawStat = (text, color) => {
    ctx.font = fontOf(style, pillSize, 600, style.toon ? style.display : style.mono);
    const padding = pillSize * (style.toon ? 0.95 : 0.85);
    const width = ctx.measureText(text).width + padding * 2;
    if (pillX + width > w - margin) return;
    if (style.toon) {
      const dx = Math.max(2, pillSize * 0.18);
      const dy = Math.max(2, pillSize * 0.2);
      ctx.fillStyle = color;
      roundRect(ctx, pillX + dx, pillY + dy, width, pillH, pillH / 2);
      ctx.fill();
      ctx.fillStyle = style.panel;
      roundRect(ctx, pillX, pillY, width, pillH, pillH / 2);
      ctx.fill();
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = Math.max(1.6, pillSize * 0.13);
      roundRect(ctx, pillX, pillY, width, pillH, pillH / 2);
      ctx.stroke();
    } else {
      ctx.fillStyle = `${color}20`;
      roundRect(ctx, pillX, pillY, width, pillH, pillH / 2);
      ctx.fill();
      ctx.strokeStyle = `${color}66`;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, pillX + padding, pillY + pillH / 2 + pillSize * 0.05);
    ctx.textBaseline = 'alphabetic';
    pillX += width + pillSize * 0.55;
  };

  drawKicker(ctx, style, scene.kicker || 'READ THE PULL REQUEST', margin, h * (vertical ? 0.082 : 0.092), Math.max(11, w * 0.0074));
  if (label) {
    ctx.textAlign = 'right';
    ctx.font = fontOf(style, Math.max(10, w * 0.0084), style.toon ? 750 : 500, style.mono);
    ctx.fillStyle = style.accent2;
    ctx.fillText(fitText(ctx, label, w * 0.34), w - margin, h * (vertical ? 0.082 : 0.092));
    ctx.textAlign = 'left';
  }

  const title = scene.title || 'What changed in the diff';
  const titleWeight = style.toon ? 800 : 600;
  const titleSize = fitFont(ctx, title, w - margin * 2, wide ? h * 0.1 : w * (vertical ? 0.058 : 0.043), w * 0.024, titleWeight, style.display);
  ctx.textAlign = 'left';
  if (style.toon) {
    drawHeadline(ctx, style, title, margin, h * (vertical ? 0.16 : wide ? 0.195 : 0.172), titleSize, { weight: 800, plate: true });
  } else {
    ctx.font = fontOf(style, titleSize, 600, style.display);
    ctx.fillStyle = style.ink;
    ctx.fillText(title, margin, h * (vertical ? 0.16 : wide ? 0.195 : 0.172));
  }

  if (totalFiles) drawStat(`${totalFiles} file${totalFiles === 1 ? '' : 's'} changed`, style.accent2);
  if (added) drawStat(`+${added} added`, ADD);
  if (removed) drawStat(`−${removed} removed`, DEL);
  if (testsTouched) drawStat(`${testsTouched} test-path file${testsTouched === 1 ? '' : 's'}`, style.accent);
  if (!added && !removed) drawStat('no text lines parsed', style.muted);

  const top = h * (vertical ? 0.255 : 0.285);
  const bottom = h * (vertical ? 0.83 : 0.8);
  const gap = w * 0.026;
  const checksW = checks.length && !vertical ? w * 0.31 : 0;
  const filesW = w - margin * 2 - (checksW ? checksW + gap : 0);
  const areaH = bottom - top;
  const split = vertical && checks.length > 0;
  const filesAreaH = split ? areaH * 0.66 : areaH;
  const checksAreaH = split ? areaH - filesAreaH - h * 0.032 : areaH;
  const filesAreaTop = top;
  const checksAreaTop = split ? top + filesAreaH + h * 0.032 : top;

  // Cap card heights for small diffs so one changed file reads as a compact
  // row centered in the stage instead of a mostly-empty full-height panel.
  const filesGap = Math.min(h * 0.018, filesAreaH * 0.08);
  const maxCardH = Math.min(w, h) * 0.17;
  const cardH = Math.max(
    40,
    Math.min(maxCardH, (filesAreaH - filesGap * Math.max(0, files.length - 1)) / Math.max(1, files.length)),
  );
  const filesTotalH = files.length * cardH + filesGap * Math.max(0, files.length - 1);
  const filesTop = filesAreaTop + Math.max(0, (filesAreaH - filesTotalH) / 2);
  const maxChanged = Math.max(1, ...files.map((file) => (Number(file.added) || 0) + (Number(file.removed) || 0)));

  files.forEach((file, i) => {
    const reveal = easeOutCubic(clamp((local - 0.04 - i * 0.05) / 0.36));
    if (reveal <= 0) return;
    const x = margin;
    const y = filesTop + i * (cardH + filesGap);
    const fileAdded = Number(file.added) || 0;
    const fileRemoved = Number(file.removed) || 0;
    const kind = file.kind === 'added' ? 'added' : file.kind === 'deleted' ? 'deleted' : 'modified';
    const tone = kind === 'added' ? ADD : kind === 'deleted' ? DEL : style.accent;
    const nameSize = Math.min(vertical ? w * 0.024 : w * 0.0142, Math.max(13, cardH * 0.24));
    const smallSize = Math.max(9, nameSize * 0.62);
    const pad = Math.max(8, cardH * 0.14);
    const barH = Math.max(4, Math.min(cardH * 0.11, 9 * scale));

    ctx.save();
    ctx.globalAlpha = reveal;
    if (style.toon) {
      drawToonCard(ctx, style, { x, y, w: filesW, h: cardH }, {
        scale: Math.max(0.72, Math.min(1.25, cardH / 130)),
        cel: tone,
      });
    } else {
      ctx.fillStyle = style.panel;
      roundRect(ctx, x, y, filesW, cardH, Math.max(6, 10 * scale));
      ctx.fill();
      ctx.strokeStyle = style.line;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = tone;
      ctx.fillRect(x, y + Math.max(4, cardH * 0.14), Math.max(2, 3 * scale), cardH - Math.max(8, cardH * 0.28));
    }

    const contentX = x + pad + (style.toon ? 0 : Math.max(3, 4 * scale));
    const kindText = kind.toUpperCase();
    const kindPad = smallSize * 0.7;
    const chipH = smallSize * 1.7;
    const kindY = y + cardH * 0.18;
    ctx.font = fontOf(style, smallSize * (style.toon ? 0.95 : 0.9), 750, style.toon ? style.display : style.mono);
    const kindW = ctx.measureText(kindText).width + kindPad * 2;
    if (style.toon) {
      ctx.fillStyle = tone;
      roundRect(ctx, contentX, kindY, kindW, chipH, chipH * 0.36);
      ctx.fill();
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = Math.max(1.3, smallSize * 0.13);
      ctx.stroke();
      ctx.fillStyle = style.panel;
    } else {
      ctx.fillStyle = `${tone}26`;
      roundRect(ctx, contentX, kindY, kindW, chipH, chipH / 2);
      ctx.fill();
      ctx.fillStyle = tone;
    }
    ctx.textBaseline = 'middle';
    ctx.fillText(kindText, contentX + kindPad, kindY + chipH / 2 + smallSize * 0.05);
    ctx.textBaseline = 'alphabetic';

    const firstBaseline = kindY + chipH * 0.68;
    let countsX = x + filesW - pad;
    if (fileAdded || fileRemoved) {
      const addText = `+${fileAdded}`;
      const remText = `−${fileRemoved}`;
      ctx.font = fontOf(style, smallSize, 750, style.mono);
      const addW = ctx.measureText(addText).width;
      const remW = ctx.measureText(remText).width;
      const sepW = smallSize * 0.5;
      countsX = x + filesW - pad - (addW + sepW + remW);
      let cx = countsX;
      ctx.textAlign = 'left';
      if (fileAdded) {
        ctx.fillStyle = ADD;
        ctx.fillText(addText, cx, firstBaseline);
        cx += addW + sepW;
      }
      if (fileRemoved) {
        ctx.fillStyle = DEL;
        ctx.fillText(remText, cx, firstBaseline);
      }
    } else {
      const flat = file.binary ? 'binary' : 'no text lines';
      ctx.font = fontOf(style, smallSize, 600, style.mono);
      countsX = x + filesW - pad - ctx.measureText(flat).width;
      ctx.fillStyle = style.muted;
      ctx.textAlign = 'right';
      ctx.fillText(flat, x + filesW - pad, firstBaseline);
      ctx.textAlign = 'left';
    }

    const nameX = contentX + kindW + smallSize * 0.8;
    const nameMaxW = Math.max(30, countsX - nameX - smallSize);
    ctx.font = fontOf(style, nameSize, style.toon ? 800 : 600, style.display);
    ctx.fillStyle = style.ink;
    ctx.fillText(fitText(ctx, file.name || basename(file.path || ''), nameMaxW), nameX, y + cardH * 0.47);

    const barY = y + cardH - pad - barH;
    const detail = [file.path || '', file.symbols?.length ? `declares ${file.symbols.slice(0, 3).join(', ')}` : '']
      .filter(Boolean)
      .join('  ·  ');
    ctx.font = fontOf(style, smallSize * 0.95, style.toon ? 550 : 400, style.mono);
    ctx.fillStyle = style.muted;
    ctx.fillText(fitText(ctx, detail, filesW - pad * 2), contentX, barY - Math.max(4, smallSize * 0.45));

    const trackW = filesW - pad * 2;
    if (style.toon) {
      ctx.fillStyle = '#EFE1C8';
      roundRect(ctx, contentX, barY, trackW, barH, barH / 2);
      ctx.fill();
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = Math.max(1, scale * 1.4);
      ctx.stroke();
    } else {
      ctx.fillStyle = `${style.ink}16`;
      roundRect(ctx, contentX, barY, trackW, barH, barH / 2);
      ctx.fill();
    }
    const grow = easeOutCubic(clamp((local - 0.08 - i * 0.05) / 0.45));
    const total = fileAdded + fileRemoved;
    if (total > 0) {
      const fullW = Math.max(barH, (total / maxChanged) * trackW);
      const addW = (fileAdded / total) * fullW * grow;
      const remW = (fileRemoved / total) * fullW * grow;
      if (addW > 0.4) {
        ctx.fillStyle = ADD;
        roundRect(ctx, contentX, barY, Math.max(barH * 0.8, addW), barH, barH / 2);
        ctx.fill();
      }
      if (remW > 0.4) {
        ctx.fillStyle = DEL;
        const remX = contentX + addW + (addW > 0.4 ? 2 : 0);
        roundRect(ctx, remX, barY, Math.max(barH * 0.8, remW), barH, barH / 2);
        ctx.fill();
      }
    }
    ctx.restore();
  });

  if (checks.length) {
    const checksX = vertical ? margin : margin + filesW + gap;
    const checksWidth = vertical ? w - margin * 2 : checksW;
    const checksGap = Math.min(h * 0.018, checksAreaH * 0.06);
    const maxCheckH = Math.min(w, h) * 0.24;
    const checkCardH = Math.max(
      46,
      Math.min(maxCheckH, (checksAreaH - checksGap * Math.max(0, checks.length - 1)) / checks.length),
    );
    const checksTotalH = checks.length * checkCardH + checksGap * Math.max(0, checks.length - 1);
    const checksTop = checksAreaTop + Math.max(0, (checksAreaH - checksTotalH) / 2);
    checks.forEach((check, j) => {
      const reveal = easeOutCubic(clamp((local - 0.34 - j * 0.09) / 0.4));
      if (reveal <= 0) return;
      const y = checksTop + j * (checkCardH + checksGap);
      const pad = Math.max(9, Math.min(checkCardH * 0.16, w * 0.009));
      ctx.save();
      ctx.globalAlpha = reveal;
      if (style.toon) {
        drawToonCard(ctx, style, { x: checksX, y, w: checksWidth, h: checkCardH }, {
          scale: Math.max(0.72, Math.min(1.25, checkCardH / 150)),
          cel: style.accent,
        });
      } else {
        ctx.fillStyle = style.panel;
        roundRect(ctx, checksX, y, checksWidth, checkCardH, Math.max(6, 10 * scale));
        ctx.fill();
        ctx.strokeStyle = `${style.accent}55`;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = style.accent;
        ctx.fillRect(checksX, y + Math.max(4, checkCardH * 0.14), Math.max(2, 3 * scale), checkCardH - Math.max(8, checkCardH * 0.28));
      }

      const innerX = checksX + pad + (style.toon ? 0 : Math.max(3, 4 * scale));
      const innerW = checksWidth - pad * 2 - Math.max(3, 4 * scale);
      const headerSize = Math.max(9, w * (vertical ? 0.011 : 0.0078));
      ctx.font = fontOf(style, headerSize, style.toon ? 800 : 700, style.toon ? style.display : style.mono);
      ctx.fillStyle = style.accent;
      const kindText = String(check.kind === 'note' ? 'NOTE' : 'CHECK').toUpperCase();
      ctx.fillText(kindText, innerX, y + pad + headerSize * 0.8);
      const kindW = ctx.measureText(kindText).width;
      ctx.fillStyle = style.muted;
      ctx.font = fontOf(style, headerSize, style.toon ? 650 : 500, style.mono);
      ctx.fillText(fitText(ctx, basename(check.path || ''), innerW - kindW - headerSize), innerX + kindW + headerSize * 0.9, y + pad + headerSize * 0.8);

      const bodyTop = y + pad + headerSize * 1.55;
      const bodyH = Math.max(16, y + checkCardH - pad - bodyTop);
      const maxLines = Math.max(1, Math.floor(bodyH / (headerSize * 1.32)));
      const bodyWeight = style.toon ? 600 : 400;
      const fitted = fitWrapped(
        ctx,
        check.text || '',
        innerW,
        bodyH,
        maxLines,
        Math.max(11, w * (vertical ? 0.019 : 0.0106)),
        Math.max(9, w * 0.0072),
        bodyWeight,
        style.display,
        1.3,
      );
      ctx.font = fontOf(style, fitted.size, bodyWeight, style.display);
      ctx.fillStyle = style.ink;
      fitted.lines.forEach((line, k) => {
        ctx.fillText(line, innerX, bodyTop + fitted.size * 0.88 + k * fitted.size * 1.3);
      });
      ctx.restore();
    });
  }
}

/* Build plan as a real dependency flow: one numbered card per verified step,
   with wiring arrows drawn in a right-hand lane from the file a later step
   imports to the step that imports it. Cards, arrows and the chip on each
   step all come from the plan's own wiring data, never invented links. */
function paintPlan(ctx, w, h, scene, local, style) {
  const vertical = h > w;
  const wide = !vertical && w / h > 2.05;
  const margin = w * (vertical ? 0.065 : 0.06);
  const scale = w / 1920;
  const steps = scene.steps || [];
  const stepCount = Math.max(1, steps.length);
  const totalSteps = Number(scene.totalSteps) || steps.length;

  drawKicker(ctx, style, scene.kicker || 'YOUR BUILD PLAN · STEP BY STEP', margin, h * (vertical ? 0.085 : wide ? 0.085 : 0.105), Math.max(11, w * 0.0074));
  ctx.textAlign = 'left';
  const title = scene.title || 'The build plan';
  const titleWeight = style.toon ? 800 : 600;
  const titleSize = fitFont(ctx, title, w - margin * 2, wide ? h * 0.095 : w * (vertical ? 0.058 : 0.044), w * 0.026, titleWeight, style.display);
  if (style.toon) {
    drawHeadline(ctx, style, title, margin, h * (vertical ? 0.165 : wide ? 0.195 : 0.178), titleSize, { weight: 800, plate: true });
  } else {
    ctx.font = fontOf(style, titleSize, 600, style.display);
    ctx.fillStyle = style.ink;
    ctx.fillText(title, margin, h * (vertical ? 0.165 : wide ? 0.195 : 0.178));
  }

  ctx.font = fontOf(style, Math.max(9, w * (vertical ? 0.0175 : wide ? 0.0074 : 0.0088)), style.toon ? 650 : 500, style.mono);
  ctx.fillStyle = style.muted;
  const shownLine = totalSteps > steps.length ? `${steps.length} of ${totalSteps} steps shown` : `${steps.length} step${steps.length === 1 ? '' : 's'}`;
  ctx.fillText(fitText(ctx, `${shownLine} · arrows follow real imports`, w - margin * 2), margin, h * (vertical ? 0.198 : wide ? 0.24 : 0.212));

  // Collect every import edge between visible steps.
  const edges = [];
  const seenEdges = new Set();
  steps.forEach((step, i) => {
    const n = i + 1;
    for (const ref of step.wiringRefs || []) {
      if (ref.step > 0 && ref.step !== n) {
        const key = `${ref.step}→${n}:${ref.path}`;
        if (seenEdges.has(key)) continue;
        seenEdges.add(key);
        edges.push({ from: ref.step, to: n, name: ref.name || basename(ref.path), path: ref.path });
      }
    }
  });

  const top = h * (vertical ? 0.245 : 0.265);
  const bottom = h * (vertical ? 0.84 : wide ? 0.79 : 0.835);
  const availableH = bottom - top;
  const rowH = Math.min(vertical ? h * 0.135 : h * 0.16, availableH / stepCount);
  const startY = top + Math.max(0, (availableH - rowH * stepCount) / 2);
  const cardGap = Math.min(rowH * 0.18, h * 0.016);
  const cardH = Math.max(52, rowH - cardGap);

  // A right-hand lane keeps arrows and chips out of the code text.
  const laneW = w * (vertical ? 0.2 : 0.16);
  const cardX = margin;
  const cardW = w - margin * 2 - laneW;
  const cardRight = cardX + cardW;
  const laneLeft = cardRight + w * 0.016;
  const laneRight = w - margin;
  const slotSpread = edges.length > 1 ? (laneRight - laneLeft) / (edges.length - 1) : 0;
  const stepY = (n) => startY + (n - 1) * rowH;
  const stepMid = (n) => stepY(n) + cardH / 2;

  // Wiring arrows, drawn behind the cards.
  edges.forEach((edge, edgeIndex) => {
    const progress = easeOutCubic(clamp((local - 0.26 - edgeIndex * 0.07) / 0.36));
    if (progress <= 0) return;
    const fromY = stepMid(edge.from);
    const toY = stepMid(edge.to);
    const slotX = edges.length === 1 ? (laneLeft + laneRight) / 2 : laneLeft + edgeIndex * slotSpread;
    const p0 = { x: cardRight + 2, y: fromY };
    const c1 = { x: slotX, y: fromY };
    const c2 = { x: slotX, y: toY };
    const p1 = { x: cardRight + 2, y: toY };
    ctx.save();
    const arrowPath = Math.max(2, Math.ceil(30 * progress));
    const trace = () => {
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      for (let s = 1; s <= arrowPath; s++) {
        const t = (s / arrowPath) * progress;
        const u = 1 - t;
        const x = u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x;
        const y = u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y;
        ctx.lineTo(x, y);
      }
    };
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    if (style.toon) {
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = Math.max(4, 5.4 * scale);
      trace();
      ctx.stroke();
      ctx.strokeStyle = style.accent;
      ctx.lineWidth = Math.max(2.2, 3.2 * scale);
      trace();
      ctx.stroke();
    } else {
      ctx.strokeStyle = `${style.accent}cc`;
      ctx.lineWidth = Math.max(1.5, 2.2 * scale);
      trace();
      ctx.stroke();
    }
    ctx.fillStyle = style.toon ? style.ink : style.accent2;
    ctx.beginPath();
    ctx.arc(p0.x, p0.y, Math.max(2.5, (style.toon ? 4.8 : 3.5) * scale), 0, TAU);
    ctx.fill();
    if (progress > 0.6) {
      const head = Math.max(5, (style.toon ? 11 : 7) * scale);
      ctx.fillStyle = style.accent;
      ctx.strokeStyle = style.ink;
      ctx.lineWidth = style.toon ? Math.max(1.5, 2 * scale) : 0;
      ctx.beginPath();
      ctx.moveTo(cardRight + 1, toY);
      ctx.lineTo(cardRight + 1 + head, toY - head * 0.55);
      ctx.lineTo(cardRight + 1 + head, toY + head * 0.55);
      ctx.closePath();
      ctx.fill();
      if (style.toon) ctx.stroke();
    }
    ctx.restore();
  });

  steps.forEach((step, i) => {
    const reveal = easeOutCubic(clamp((local - 0.04 - i * 0.055) / 0.4));
    if (reveal <= 0) return;
    const y = stepY(i + 1);
    ctx.save();
    ctx.globalAlpha = reveal;

    if (style.toon) {
      drawToonCard(ctx, style, { x: cardX, y, w: cardW, h: cardH }, {
        scale: Math.max(0.72, Math.min(1.3, w / 1600)),
        cel: i % 2 === 0 ? style.toonCel : style.accent2,
      });
    } else {
      ctx.fillStyle = style.panel;
      roundRect(ctx, cardX, y, cardW, cardH, Math.max(7, 11 * scale));
      ctx.fill();
      ctx.strokeStyle = style.line;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    const pad = Math.min(cardH * 0.24, w * (vertical ? 0.024 : 0.016));
    const badgeR = Math.min(cardH * (vertical ? 0.17 : 0.22), rowH * (vertical ? 0.15 : 0.2));
    const badgeX = cardX + pad + Math.max(badgeR, w * 0.014);
    const badgeY = y + cardH / 2;
    if (style.toon) {
      drawToonMedallion(ctx, style, badgeX, badgeY, badgeR * 1.08, String(step.stepNumber || i + 1), {
        color: i % 2 === 0 ? style.accent : style.accent2,
      });
    } else {
      ctx.fillStyle = style.accent;
      ctx.beginPath();
      ctx.arc(badgeX, badgeY, badgeR, 0, TAU);
      ctx.fill();
      ctx.fillStyle = style.dark ? '#1b120d' : '#fffaf3';
      ctx.font = fontOf(style, badgeR * 1.05, 700, style.mono);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(step.stepNumber || i + 1), badgeX, badgeY + badgeR * 0.06);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
    }

    const textX = badgeX + badgeR + pad * 0.9;
    const wiringRefs = (step.wiringRefs || []).filter((ref) => ref.step > 0 && ref.step !== i + 1).slice(0, 2);
    const chipText = wiringRefs.length
      ? `← ${wiringRefs.map((ref) => `step ${ref.step} · ${ref.name}`).join('  ')}`
      : step.starting
        ? 'STARTS HERE'
        : '';
    const chipSize = Math.max(8, Math.min(cardH * 0.16, vertical ? w * 0.0185 : w * 0.0082));
    let chipW = 0;
    let chipLabel = '';
    if (chipText) {
      ctx.font = fontOf(style, chipSize, style.toon ? 700 : 600, style.toon ? style.display : style.mono);
      const maxChipW = vertical
        ? Math.min(cardW * 0.46, w * 0.28)
        : Math.min(cardW * 0.34, w * 0.24);
      chipLabel = fitText(ctx, chipText, maxChipW - chipSize * 1.6);
      chipW = ctx.measureText(chipLabel).width + chipSize * 1.6;
    }
    const chipInset = pad * 0.9;
    const chipY = y + cardH * 0.22;
    const chipH = chipSize * 1.8;
    const chipX = cardRight - chipInset - chipW;
    // The chip shares only the title row; metadata and declarations below it
    // can use the full card width.
    const fullTextMaxW = Math.max(60, cardRight - pad - textX - pad * 0.5);
    const textMaxW = Math.max(60, (chipW ? chipX : cardRight - pad) - textX - pad * 0.5);

    const titleFont = Math.min(cardH * 0.24, vertical ? w * 0.036 : w * 0.0145);
    ctx.font = fontOf(style, titleFont, style.toon ? 800 : 600, style.display);
    ctx.fillStyle = style.ink;
    ctx.fillText(fitText(ctx, String(step.title || step.path || `Step ${i + 1}`), textMaxW), textX, y + cardH * 0.36);

    const metaSize = Math.max(9, titleFont * (vertical ? 0.58 : 0.62));
    const anchor = step.anchor?.length === 2 ? `L${step.anchor[0]}–${step.anchor[1]}` : '';
    const metaText = [step.path || '', anchor].filter(Boolean).join('  ·  ');
    ctx.font = fontOf(style, metaSize, style.toon ? 600 : 400, style.mono);
    ctx.fillStyle = style.muted;
    ctx.fillText(fitText(ctx, metaText, fullTextMaxW), textX, y + cardH * 0.62);

    const declared = (step.declarations || []).slice(0, 4);
    if (declared.length) {
      const declText = declared.map((name) => `· ${name}`).join('  ');
      ctx.font = fontOf(style, metaSize * 0.96, style.toon ? 700 : 500, style.mono);
      ctx.fillStyle = style.accent2;
      ctx.fillText(fitText(ctx, declText, fullTextMaxW), textX, y + cardH * 0.84);
    } else if (step.route) {
      ctx.font = fontOf(style, metaSize * 0.96, style.toon ? 700 : 500, style.mono);
      ctx.fillStyle = style.accent2;
      ctx.fillText(fitText(ctx, `route ${step.route}`, textMaxW), textX, y + cardH * 0.84);
    }

    if (chipText) {
      const isStart = !wiringRefs.length;
      const tone = isStart ? style.accent2 : style.accent;
      if (style.toon) {
        const cdx = Math.max(2, chipSize * 0.16);
        const cdy = Math.max(2, chipSize * 0.18);
        ctx.fillStyle = tone;
        roundRect(ctx, chipX + cdx, chipY + cdy, chipW, chipH, chipH * 0.36);
        ctx.fill();
        ctx.fillStyle = style.panel;
        roundRect(ctx, chipX, chipY, chipW, chipH, chipH * 0.36);
        ctx.fill();
        ctx.strokeStyle = style.ink;
        ctx.lineWidth = Math.max(1.5, chipSize * 0.11);
        roundRect(ctx, chipX, chipY, chipW, chipH, chipH * 0.36);
        ctx.stroke();
        ctx.fillStyle = isStart ? style.accent2 : style.ink;
        ctx.font = fontOf(style, chipSize, 700, style.display);
      } else {
        ctx.fillStyle = `${tone}22`;
        roundRect(ctx, chipX, chipY, chipW, chipH, chipH / 2);
        ctx.fill();
        ctx.strokeStyle = `${tone}66`;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = isStart ? style.accent2 : style.ink;
        ctx.font = fontOf(style, chipSize, 600, style.mono);
      }
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(chipLabel, chipX + chipW / 2, chipY + chipH / 2 + chipSize * 0.05);
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
    }
    ctx.restore();
  });
}

function paintToonActivity(ctx, w, h, scene, local, style) {
  const vertical = h > w;
  // Square frames have no spare side room, so they borrow the portrait
  // beat-stack layout and leave the right side to the presenter.
  const square = !vertical && w < h * 1.25;
  const compact = vertical || square;
  const margin = w * (vertical ? 0.065 : 0.075);
  const points = (scene.points || []).slice(0, 3);
  const meta = (scene.meta || []).slice(0, 3);
  const beats = (scene.beats || []).slice(0, 3);
  const useBeats = !points.length && beats.length > 0;
  const titleMax = vertical ? w - margin * 2 : w * (square ? 0.58 : 0.66);
  const columnMax = vertical ? w - margin * 2 - w * 0.27 : square ? w * 0.55 : titleMax;

  const kickerY = h * (vertical ? 0.105 : 0.135);
  drawKicker(ctx, style, scene.kicker || 'YOUR RECENT WORK', margin, kickerY, Math.max(11, w * (vertical ? 0.014 : 0.0078)));

  if (!vertical && (scene.subtitle || meta.length)) {
    ctx.textAlign = 'right';
    ctx.font = fontOf(style, Math.max(9, w * 0.0082), 600, style.mono);
    ctx.fillStyle = style.muted;
    const subtitle = scene.subtitle ? String(scene.subtitle) : '';
    const maxChars = 54;
    if (subtitle) {
      ctx.fillText(subtitle.length > maxChars ? `…${subtitle.slice(-(maxChars - 1))}` : subtitle, w - margin, kickerY);
    }
    if (meta.length) {
      ctx.fillStyle = style.accent2;
      ctx.font = fontOf(style, Math.max(9, w * 0.0086), 700, style.display);
      ctx.fillText(fitText(ctx, meta.join('  ·  '), w * 0.36), w - margin, kickerY + h * 0.028);
    }
    ctx.textAlign = 'left';
  }

  const title = scene.title || 'Your recent work';
  const titleTop = h * (vertical ? 0.2 : 0.295);
  const maxTitleSize = vertical ? w * 0.064 : Math.min(w * 0.062, h * 0.108);
  const minTitleSize = w * (vertical ? 0.034 : 0.032);
  const fitted = fitWrapped(
    ctx,
    title,
    titleMax,
    h * (vertical ? 0.25 : 0.3),
    vertical ? 4 : 3,
    maxTitleSize,
    minTitleSize,
    800,
    style.display,
    1.08,
  );
  const titleSize = fitted.size;
  const titleLines = fitted.lines;
  const lineH = titleSize * 1.08;
  titleLines.forEach((line, i) => {
    const reveal = clamp((local - 0.05 - i * 0.1) / 0.34);
    if (reveal <= 0) return;
    drawHeadline(ctx, style, line, margin, titleTop + i * lineH, titleSize, {
      weight: 800,
      plate: true,
      plateColor: i === 0 ? style.accent : style.toonCel,
      alpha: easeOutCubic(reveal),
    });
  });

  const titleBottom = titleTop + Math.max(0, titleLines.length - 1) * lineH + titleSize * 0.32;
  const ruleY = titleBottom + h * 0.014;
  drawRule(ctx, style, margin, ruleY, titleMax * easeOutQuart(clamp((local - 0.2) / 0.5)), 0.95);

  let contentBottom = ruleY;
  if (useBeats) {
    if (compact) {
      const top = ruleY + h * 0.045;
      const cardH = Math.min(h * 0.075, w * 0.15);
      const gap = h * 0.014;
      const accentColors = [style.accent2, style.toonCel, style.accent];
      beats.forEach((beat, i) => {
        const reveal = easeOutCubic(clamp((local - 0.22 - i * 0.09) / 0.34));
        if (reveal <= 0) return;
        const y = top + i * (cardH + gap);
        const cardW = columnMax;
        ctx.save();
        ctx.globalAlpha = reveal;
        drawToonCard(ctx, style, { x: margin, y, w: cardW, h: cardH }, {
          scale: Math.max(0.75, Math.min(1.25, w / 1500)),
          cel: accentColors[i % accentColors.length],
        });
        const r = Math.min(cardH * 0.3, w * 0.036);
        drawToonMedallion(ctx, style, margin + cardH * 0.3 + r * 0.1, y + cardH / 2, r, String(i + 1), {
          color: accentColors[i % accentColors.length],
        });
        const labelX = margin + cardH * 0.3 + r * 2.15;
        const labelSize = Math.max(15, w * 0.026);
        ctx.font = fontOf(style, labelSize, 800, style.display);
        ctx.fillStyle = style.ink;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(fitText(ctx, beat, cardW - (labelX - margin) - w * 0.04), labelX, y + cardH / 2 + labelSize * 0.06);
        ctx.textBaseline = 'alphabetic';
        ctx.restore();
        contentBottom = y + cardH;
      });
    } else {
      const top = ruleY + h * 0.055;
      const gap = w * 0.012;
      const n = beats.length;
      const cardW = (titleMax - gap * (n - 1)) / n;
      const cardH = Math.min(h * 0.105, w * 0.06);
      const accentColors = [style.accent2, style.toonCel, style.accent];
      beats.forEach((beat, i) => {
        const reveal = easeOutCubic(clamp((local - 0.22 - i * 0.09) / 0.34));
        if (reveal <= 0) return;
        const x = margin + i * (cardW + gap);
        const y = top + (1 - reveal) * h * 0.012;
        ctx.save();
        ctx.globalAlpha = reveal;
        drawToonCard(ctx, style, { x, y, w: cardW, h: cardH }, {
          scale: Math.max(0.75, Math.min(1.3, w / 1500)),
          cel: accentColors[i % accentColors.length],
        });
        const r = Math.min(cardH * 0.29, cardW * 0.07);
        drawToonMedallion(ctx, style, x + cardW * 0.17, y + cardH / 2, r, String(i + 1), {
          color: accentColors[i % accentColors.length],
        });
        const labelX = x + cardW * 0.17 + r * 1.55;
        const labelW = cardW - (labelX - x) - w * 0.012;
        const labelSize = Math.max(13, Math.min(w * 0.015, cardH * 0.28));
        ctx.font = fontOf(style, labelSize, 800, style.display);
        ctx.fillStyle = style.ink;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(fitText(ctx, beat, labelW), labelX, y + cardH / 2 + labelSize * 0.06);
        ctx.textBaseline = 'alphabetic';
        ctx.restore();
        contentBottom = Math.max(contentBottom, y + cardH);
      });
    }
  } else if (points.length) {
    const top = ruleY + h * (vertical ? 0.055 : 0.075);
    const pointSize = Math.max(15, w * (vertical ? 0.024 : 0.0155));
    const pointStep = pointSize * (vertical ? 2.9 : 2.45);
    const pointW = columnMax - w * 0.045;
    points.forEach((point, i) => {
      const reveal = easeOutCubic(clamp((local - 0.24 - i * 0.1) / 0.34));
      if (reveal <= 0) return;
      const y = top + i * pointStep;
      ctx.save();
      ctx.globalAlpha = reveal;
      drawToonSparkle(ctx, margin + w * 0.012, y - pointSize * 0.28, pointSize * 0.42, i === 0 ? style.accent : style.accent2, i * 0.3, 0.95);
      ctx.font = fontOf(style, pointSize, 650, style.display);
      ctx.fillStyle = style.ink;
      const wrapped = wrapLines(ctx, point, pointW).slice(0, 2);
      wrapped.forEach((line, k) => {
        ctx.fillText(fitText(ctx, line, pointW), margin + w * 0.035, y + k * pointSize * 1.16);
      });
      ctx.restore();
      contentBottom = y + (wrapped.length - 1) * pointSize * 1.16;
    });
  }

  if (meta.length) {
    const size = Math.max(11, w * (vertical ? 0.0165 : 0.0098));
    const pillH = size * 1.85;
    const maxW = columnMax;
    const metaTop = vertical
      ? Math.min(h * 0.82, Math.max(contentBottom + h * 0.04, h * 0.76))
      : Math.min(h * 0.79, Math.max(contentBottom + h * 0.045, h * 0.765));
    let x = margin;
    let y = metaTop;
    meta.forEach((item, i) => {
      const label = String(item || '');
      if (!label) return;
      ctx.font = fontOf(style, size, 700, style.display);
      const width = Math.max(size * 2.2, ctx.measureText(label).width + size * 1.45);
      if (x + width > margin + maxW && x > margin) {
        x = margin;
        y += pillH * 1.25;
      }
      if (y + pillH > h * 0.87) return;
      drawPill(ctx, style, label, x, y, size, i % 2 === 0 ? style.accent2 : style.accent, false);
      x += width + size * 0.55;
    });
  }

  if (vertical) {
    drawToonPresenter(ctx, style, {
      x: w * 0.845,
      baseY: h * 0.848,
      height: h * 0.3,
      local,
      scene,
      prop: scene.activityKind === 'review' ? 'magnifier' : scene.activityKind === 'file' ? 'page' : 'wand',
      facing: 'left',
    });
  } else {
    const hostH = h * (square ? 0.44 : 0.54);
    drawToonPresenter(ctx, style, {
      x: w * (square ? 0.86 : 0.855),
      baseY: h * 0.805 + hostH * 0.02,
      height: hostH,
      local,
      scene,
      prop: scene.activityKind === 'review' ? 'magnifier' : scene.activityKind === 'file' ? 'page' : 'wand',
      bubble: toonBubbleLine(scene),
      bubbleBounds: { left: w * 0.04, right: w * 0.96 },
      facing: 'left',
    });
  }
}

function paintActivity(ctx, w, h, scene, local, style) {
  if (style.toon) {
    paintToonActivity(ctx, w, h, scene, local, style);
    return;
  }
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

  // Giant headline, revealed line by line. Long questions may take up to
  // three lines in landscape and four in portrait, shrinking only as needed.
  const titleMax = vertical ? w - margin * 2 : w * 0.72;
  const title = scene.title || 'Your recent work';
  const maxTitleLines = vertical ? 4 : 3;
  const maxTitleSize = w * (vertical ? 0.062 : 0.064);
  const minTitleSize = w * (vertical ? 0.036 : 0.034);
  ctx.font = fontOf(style, maxTitleSize, 650, style.display);
  const rawTitleLines = wrapLines(ctx, title, titleMax);
  const fittedTitle = fitWrapped(ctx, title, titleMax, h * (vertical ? 0.25 : 0.3), maxTitleLines, maxTitleSize, minTitleSize, 650, style.display, 1.08);
  const titleSize = fittedTitle.size;
  let titleLines = fittedTitle.lines;
  ctx.font = fontOf(style, titleSize, 650, style.display);
  if (rawTitleLines.length > maxTitleLines && titleLines.length) {
    titleLines = [...titleLines.slice(0, -1), fitText(ctx, `${titleLines[titleLines.length - 1]}…`, titleMax)];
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

function toonReadableOn(hex) {
  const match = /^#([0-9a-f]{6})$/i.exec(String(hex || ''));
  if (!match) return '#FFF8EC';
  const value = match[1];
  const r = parseInt(value.slice(0, 2), 16) / 255;
  const g = parseInt(value.slice(2, 4), 16) / 255;
  const b = parseInt(value.slice(4, 6), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.58 ? '#2B211A' : '#FFF8EC';
}

function paintToonStats(ctx, w, h, scene, local, style, plan) {
  const vertical = h > w;
  const wide = !vertical && w / h > 2.05;
  const margin = w * (vertical ? 0.065 : 0.075);
  const contentMax = vertical ? w - margin * 2 : w * 0.62;
  const stats = plan.model.stats;
  drawKicker(ctx, style, scene.kicker || 'THE NUMBERS', margin, h * (vertical ? 0.105 : wide ? 0.115 : 0.135), Math.max(11, w * (vertical ? 0.014 : 0.0078)));
  const title = scene.title || 'The numbers';
  const titleSize = fitFont(ctx, title, contentMax, wide ? h * 0.1 : w * (vertical ? 0.075 : 0.06), w * 0.03, 800, style.display);
  drawHeadline(ctx, style, title, margin, h * (vertical ? 0.188 : wide ? 0.245 : 0.215), titleSize, { weight: 800, plate: true });

  const measure = sourceMeasure(stats);
  const metrics = [
    [stats.files, 'files read'],
    [measure.formatted, measure.label],
    [stats.tests, 'tests'],
    [stats.docs, 'documents'],
  ];
  const gridTop = h * (vertical ? 0.29 : 0.36);
  const colW = contentMax / 2;
  const rowStep = h * (vertical ? 0.16 : 0.185);
  const numberSize = vertical ? w * 0.085 : Math.min(w * 0.06, h * 0.105);
  metrics.forEach(([value, label], i) => {
    const x = margin + (i % 2) * colW;
    const y = gridTop + Math.floor(i / 2) * rowStep;
    const p = clamp((local - 0.08 - i * 0.08) / 0.55);
    if (p <= 0) return;
    const shown = typeof value === 'number' ? formatCount(countUp(value, p)) : String(value);
    ctx.save();
    ctx.globalAlpha = easeOutCubic(clamp(p / 0.4));
    drawHeadline(ctx, style, shown, x, y, numberSize, {
      weight: 800,
      plate: true,
      plateColor: i % 2 === 0 ? style.accent : style.toonCel,
    });
    ctx.restore();
    ctx.font = fontOf(style, Math.max(10, w * (vertical ? 0.02 : 0.0115)), 750, style.display);
    ctx.fillStyle = style.muted;
    ctx.fillText(label.toUpperCase(), x, y + w * (vertical ? 0.028 : 0.022));
    ctx.save();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = Math.max(1.5, w * (vertical ? 0.003 : 0.0018));
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y + w * (vertical ? 0.042 : 0.033));
    ctx.lineTo(x + Math.min(colW * 0.55, w * 0.16), y + w * (vertical ? 0.042 : 0.033));
    ctx.stroke();
    ctx.restore();
  });

  const barLabelY = h * (vertical ? 0.56 : 0.695);
  ctx.font = fontOf(style, Math.max(10, w * (vertical ? 0.019 : 0.0105)), 800, style.display);
  ctx.fillStyle = style.ink;
  ctx.fillText('LANGUAGE COMPOSITION', margin, barLabelY);
  const barX = margin;
  const barY = barLabelY + w * (vertical ? 0.02 : 0.014);
  const barW = contentMax;
  const barH = Math.max(12, Math.min(w * (vertical ? 0.02 : 0.012), h * 0.035));
  const total = Math.max(1, plan.model.languages.reduce((sum, language) => sum + language.files, 0));
  const progress = easeOutCubic(clamp((local - 0.35) / 0.5));
  let cursor = barX;
  plan.model.languages.slice(0, 7).forEach((language, index) => {
    const width = (language.files / total) * barW;
    const visible = Math.max(0, width * progress);
    if (visible <= 0.5) {
      cursor += width;
      return;
    }
    const gap = Math.max(2, w * 0.0018);
    const segW = Math.max(1, visible - (cursor + width < barX + barW ? gap : 0));
    ctx.fillStyle = language.color;
    roundRect(ctx, cursor, barY, segW, barH, Math.min(barH * 0.4, w * 0.004));
    ctx.fill();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = Math.max(1.2, w * 0.0012);
    ctx.stroke();
    if (width > w * 0.075 && progress > 0.55) {
      ctx.font = fontOf(style, Math.max(9, Math.min(barH * 0.58, w * 0.0085)), 750, style.mono);
      ctx.fillStyle = toonReadableOn(language.color);
      ctx.fillText(
        fitText(ctx, `${language.name} ${Math.round((language.files / total) * 100)}%`, segW - w * 0.006),
        cursor + w * 0.004,
        barY + barH * 0.68,
      );
    }
    cursor += width;
    if (index >= 6) return;
  });

  if (vertical) {
    drawToonPresenter(ctx, style, {
      x: w * 0.835,
      baseY: h * 0.848,
      height: h * 0.21,
      local,
      scene,
      prop: 'wand',
      facing: 'left',
    });
  } else {
    const hostH = h * 0.5;
    drawToonPresenter(ctx, style, {
      x: w * 0.855,
      baseY: h * 0.805 + hostH * 0.02,
      height: hostH,
      local,
      scene,
      prop: 'wand',
      bubble: toonBubbleLine(scene),
      bubbleBounds: { left: w * 0.04, right: w * 0.96 },
      facing: 'left',
    });
  }
}

function paintStats(ctx, w, h, scene, local, style, plan) {
  if (style.toon) {
    paintToonStats(ctx, w, h, scene, local, style, plan);
    return;
  }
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

function paintToonClose(ctx, w, h, scene, local, style, plan) {
  const vertical = h > w;
  const wide = !vertical && w / h > 2.05;
  const margin = w * (vertical ? 0.065 : 0.08);
  const contentMax = vertical ? w - margin * 2 : w * 0.62;
  const scale = Math.max(0.72, Math.min(1.4, w / 1500));
  drawKicker(ctx, style, 'END CREDITS', margin, h * (vertical ? 0.105 : 0.165), Math.max(11, w * (vertical ? 0.014 : 0.0078)));

  const repoName = plan.model.repoName;
  const size = fitFont(ctx, repoName, contentMax, w * (vertical ? 0.085 : 0.075), w * 0.035, 800, style.display);
  const titleY = h * (vertical ? 0.235 : 0.34);
  drawHeadline(ctx, style, repoName, margin, titleY, size, { weight: 800, plate: true });
  const urlY = titleY + size * 0.42 + h * 0.015;
  ctx.font = fontOf(style, Math.max(10, w * (vertical ? 0.0175 : 0.0115)), 500, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(fitText(ctx, plan.model.repository, contentMax), margin, urlY);

  const cardY = vertical ? h * 0.43 : h * 0.49;
  const cardH = h * (vertical ? 0.125 : 0.135);
  drawToonCard(ctx, style, { x: margin, y: cardY, w: contentMax, h: cardH }, {
    accent: true,
    scale,
    cel: style.accent2,
  });
  const cardText = scene.title || 'Explore it yourself';
  const cardSize = fitFont(ctx, cardText, contentMax - w * 0.09, w * (vertical ? 0.045 : 0.03), w * 0.022, 800, style.display);
  drawToonSparkle(ctx, margin + w * (vertical ? 0.032 : 0.022), cardY + cardH / 2, cardSize * 0.34, style.accent, 0.25, 0.95);
  ctx.font = fontOf(style, cardSize, 800, style.display);
  ctx.fillStyle = style.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(fitText(ctx, cardText, contentMax - w * 0.095), margin + w * 0.052, cardY + cardH / 2 + cardSize * 0.05);
  ctx.textBaseline = 'alphabetic';

  const pinnedY = cardY + cardH + h * 0.048;
  ctx.font = fontOf(style, Math.max(9, w * (vertical ? 0.016 : 0.0095)), 600, style.mono);
  ctx.fillStyle = style.muted;
  ctx.fillText(`pinned at ${plan.model.sha?.slice(0, 10) || 'latest commit'}`, margin, pinnedY);

  const markSize = w * (vertical ? 0.062 : wide ? 0.038 : 0.046);
  const markX = margin;
  const markY = vertical ? h * 0.72 : wide ? h * 0.69 : h * 0.735;
  const mdx = Math.max(3, 5 * scale);
  const mdy = Math.max(3, 6 * scale);
  ctx.fillStyle = style.toonCel;
  roundRect(ctx, markX + mdx, markY + mdy, markSize, markSize, markSize * 0.26);
  ctx.fill();
  ctx.fillStyle = style.accent;
  roundRect(ctx, markX, markY, markSize, markSize, markSize * 0.26);
  ctx.fill();
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = Math.max(2, 2.6 * scale);
  roundRect(ctx, markX, markY, markSize, markSize, markSize * 0.26);
  ctx.stroke();
  ctx.strokeStyle = style.panel;
  ctx.lineWidth = Math.max(2, w * 0.0026);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(markX + markSize * 0.25, markY + markSize * 0.5);
  ctx.lineTo(markX + markSize * 0.44, markY + markSize * 0.3);
  ctx.lineTo(markX + markSize * 0.62, markY + markSize * 0.58);
  ctx.lineTo(markX + markSize * 0.78, markY + markSize * 0.38);
  ctx.stroke();
  ctx.font = fontOf(style, w * (vertical ? 0.046 : 0.03), 800, style.display);
  ctx.fillStyle = style.ink;
  ctx.textAlign = 'left';
  ctx.fillText('mindflow', markX + markSize * 1.3, markY + markSize * 0.68);

  if (vertical) {
    drawToonPresenter(ctx, style, {
      x: w * 0.835,
      baseY: h * 0.848,
      height: h * 0.24,
      local,
      scene,
      prop: 'wand',
      wave: true,
      facing: 'left',
    });
  } else {
    const hostH = h * 0.5;
    drawToonPresenter(ctx, style, {
      x: w * 0.855,
      baseY: h * 0.805 + hostH * 0.02,
      height: hostH,
      local,
      scene,
      prop: 'wand',
      wave: true,
      bubble: toonBubbleLine(scene),
      bubbleBounds: { left: w * 0.04, right: w * 0.96 },
      facing: 'left',
    });
  }
}

function paintClose(ctx, w, h, scene, local, style, plan) {
  if (style.toon) {
    paintToonClose(ctx, w, h, scene, local, style, plan);
    return;
  }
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
  const label = `${String(scene.index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
  if (style.toon) {
    const size = Math.max(9, w * 0.0082);
    const padX = size * 0.95;
    const boxH = size * 2;
    ctx.font = fontOf(style, size, 800, style.mono);
    const boxW = ctx.measureText(label).width + padX * 2;
    const x = w - w * 0.06 - boxW;
    const y = h * 0.07;
    ctx.save();
    ctx.fillStyle = style.toonCel;
    roundRect(ctx, x + Math.max(2, size * 0.2), y + Math.max(2, size * 0.22), boxW, boxH, boxH * 0.34);
    ctx.fill();
    ctx.fillStyle = style.panel;
    roundRect(ctx, x, y, boxW, boxH, boxH * 0.34);
    ctx.fill();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = Math.max(1.5, size * 0.14);
    ctx.stroke();
    ctx.fillStyle = style.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + boxW / 2, y + boxH / 2 + size * 0.05);
    ctx.restore();
    return;
  }
  ctx.font = fontOf(style, w * 0.0072, 500, style.mono);
  ctx.fillStyle = style.muted;
  ctx.textAlign = 'right';
  ctx.fillText(label, w - w * 0.06, h * 0.12);
  ctx.textAlign = 'left';
}

function paintCaptions(ctx, w, h, scene, local, style, opts) {
  if (!opts.captions) return;
  const text = scene.caption || scene.narration;
  if (!text) return;
  const vertical = h > w;
  const margin = w * 0.06;
  const family = CAPTION_FONT;
  const reveal = easeOutCubic(clamp((local - 0.02) / 0.22));

  if (style.toon) {
    const scale = Math.max(0.72, Math.min(1.45, w / 1700));
    const size = Math.max(14, w * (vertical ? 0.0225 : 0.0162));
    const maxWidth = vertical ? w * 0.79 : w * 0.66;
    ctx.font = fontOf(style, size, 760, family);
    const lines = wrapLines(ctx, text, maxWidth).slice(0, 2);
    if (!lines.length) return;
    const lineHeight = size * 1.16;
    const padX = size * 1.15;
    const padY = size * 0.72;
    let widest = 0;
    lines.forEach((line) => {
      widest = Math.max(widest, ctx.measureText(line).width);
    });
    const cardW = Math.min(w - margin * 2, widest + padX * 2);
    const cardH = lines.length * lineHeight + padY * 2;
    const bottomOffset = vertical ? h * 0.045 : h * 0.05;
    const cardX = (w - cardW) / 2;
    const cardY = h - bottomOffset - cardH + (1 - reveal) * size * 0.45;
    const r = Math.min(cardH * 0.34, size * 1.25);
    const dx = Math.max(4, 7 * scale);
    const dy = Math.max(4, 8 * scale);
    const frame = Math.floor(clamp(local) * (Number(scene.seconds) || 5) * 12);
    const turn = Math.sin((frame / 12) * 2.2) * 0.38;

    ctx.save();
    ctx.globalAlpha = reveal;
    // Hard print shadow, offset colour cel, then the paper caption slab.
    ctx.fillStyle = 'rgba(43,33,26,0.17)';
    roundRect(ctx, cardX + dx * 2.2, cardY + dy * 2.2, cardW, cardH, r);
    ctx.fill();
    ctx.fillStyle = style.toonCel;
    roundRect(ctx, cardX + dx, cardY + dy, cardW, cardH, r);
    ctx.fill();
    ctx.fillStyle = style.panel;
    roundRect(ctx, cardX, cardY, cardW, cardH, r);
    ctx.fill();
    ctx.strokeStyle = style.ink;
    ctx.lineWidth = Math.max(2, 2.8 * scale);
    ctx.lineJoin = 'round';
    roundRect(ctx, cardX, cardY, cardW, cardH, r);
    ctx.stroke();

    // Small turning stars at the corners of the card.
    drawToonSparkle(ctx, cardX + size * 0.28, cardY + size * 0.1, size * 0.36, style.accent, turn, 0.95);
    drawToonSparkle(ctx, cardX + cardW - size * 0.28, cardY + size * 0.14, size * 0.3, style.accent2, -turn * 1.2, 0.9);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    ctx.font = fontOf(style, size, 760, family);
    ctx.fillStyle = style.ink;
    lines.forEach((line, i) => {
      ctx.fillText(line, w / 2, cardY + padY + size * 0.82 + i * lineHeight);
    });
    ctx.restore();
    return;
  }

  const maxWidth = vertical ? w - margin * 2 : w * 0.74;
  const size = Math.max(14, w * (vertical ? 0.025 : 0.0165));
  ctx.font = fontOf(style, size, 650, family);
  const lines = wrapLines(ctx, text, maxWidth).slice(0, 2);
  if (!lines.length) return;
  const lineHeight = size * 1.18;
  const totalH = lines.length * lineHeight;
  const bottomOffset = vertical ? h * 0.105 : h * 0.1;
  const top = h - bottomOffset - totalH;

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

/* ── Interactive layer ──────────────────────────────────────────────────
   The film runs like a live product demo, not a slideshow: an app bar, a
   scroll rail, a cursor that moves and clicks through the scene, click
   ripples and little action tips. The chrome stays fixed while the camera
   pushes the scene underneath, so every shot feels operated. */
function clockLabel(value = 0) {
  const total = Math.max(0, Math.floor(Number(value) || 0));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function beatSceneForPath(plan, path, excludeId = '') {
  if (!path || !plan?.scenes) return '';
  const code = plan.scenes.find((item) => item.id !== excludeId && item.kind === 'code' && item.path === path);
  if (code) return code.id;
  const anatomy = plan.scenes.find(
    (item) => item.id !== excludeId && item.kind === 'connections' && item.primary?.path === path,
  );
  return anatomy?.id || '';
}

function beatPathLinks(scene, plan, paths = [], limit = 3) {
  const seen = new Set();
  const links = [];
  for (const path of paths) {
    if (!path || seen.has(path)) continue;
    seen.add(path);
    const sceneId = beatSceneForPath(plan, path, scene.id);
    if (sceneId) links.push({ label: `Open ${basename(path)}`, sceneId });
    if (links.length >= limit) break;
  }
  return links;
}

/* Real, source-backed content for each clickable probe in a scene. Every
   string here comes from the same scene fields the painter draws; nothing is
   invented for the inspector card. */
function beatContents(scene, plan) {
  const model = plan?.model || {};
  const stats = model.stats || {};
  const measure = stats.measure || sourceMeasure(stats);
  const beats = [];
  const add = (beat) => {
    beats.push({
      label: '',
      click: '',
      title: '',
      detail: '',
      bullets: [],
      links: [],
      jumpSceneId: '',
      replay: false,
      ...beat,
      bullets: (beat.bullets || []).filter(Boolean).map(String),
      links: (beat.links || []).filter((link) => link && link.sceneId),
    });
  };
  const nextScene = () => {
    const all = plan?.scenes || [];
    const at = all.findIndex((item) => item.id === scene.id);
    return at >= 0 && at < all.length - 1 ? all[at + 1] : null;
  };
  const kind = scene.kind || 'stats';

  if (kind === 'open') {
    const langs = (model.languages || []).slice(0, 3).map((item) => item.name);
    add({
      label: 'Snapshot',
      click: 'Start',
      title: 'The snapshot',
      detail: `${model.repository || model.repoName || 'This repository'} — everything in this cut was read from one saved snapshot.`,
      bullets: [
        `${stats.files || 0} files in ${stats.clusters || 0} area${stats.clusters === 1 ? '' : 's'}`,
        `${stats.languages || 0} language${stats.languages === 1 ? '' : 's'}${langs.length ? ` · ${langs.join(', ')}` : ''}`,
        `${measure.formatted} ${measure.label} · ${stats.tests || 0} test file${stats.tests === 1 ? '' : 's'}`,
      ],
    });
    add({
      label: 'Pinned',
      click: 'Explore',
      title: 'Pinned to one commit',
      detail: model.sha ? `Commit ${String(model.sha).slice(0, 10)}` : 'One saved snapshot',
      bullets: [
        model.repository || model.repoName,
        `${stats.imports || 0} static import edge${stats.imports === 1 ? '' : 's'} found in the snapshot`,
        'Claims stay linked to the snapshot; runtime behaviour is never inferred',
      ],
    });
    return beats;
  }

  if (kind === 'brief') {
    add({
      label: 'Your brief',
      click: 'Read',
      title: 'Your direction',
      detail: scene.body || 'A focus for this cut.',
      bullets: [],
    });
    add({
      label: 'What changes',
      click: 'Next',
      title: 'What the cut covers',
      detail: 'The film keeps the repository shape and lifts the files that match this brief.',
      bullets: [`${stats.files || 0} files indexed`, `${stats.clusters || 0} areas mapped`],
    });
    return beats;
  }

  if (kind === 'activity') {
    const activityKind = scene.activityKind || 'chat';
    const next = nextScene();
    const isReview = activityKind === 'review';
    const isFile = activityKind === 'file';
    add({
      label: isReview ? 'Your review' : isFile ? 'Opened file' : 'Your question',
      click: 'Read',
      title: scene.title || 'Recent activity',
      detail: isFile
        ? scene.subtitle || ''
        : isReview
          ? `A recent pull request review in ${model.repoName || model.repository || 'this repository'}.`
          : `You asked this in ${model.repoName || model.repository || 'this repository'}.`,
      bullets: scene.meta || [],
    });
    add({
      label: 'How it plays',
      click: 'Select',
      title: 'What this cut shows',
      detail: scene.caption || scene.narration || '',
      bullets: scene.beats || [],
    });
    add({
      label: next ? 'Up next' : 'Sources',
      click: 'Next',
      title: next?.title || 'The evidence',
      detail: next ? 'Jump straight to the next scene.' : 'Follow the cited sources behind this cut.',
      bullets: [],
      jumpSceneId: next?.id || '',
      links: next ? [] : [],
    });
    return beats;
  }

  if (kind === 'answer') {
    const claims = scene.claims || [];
    const sources = scene.sources || [];
    const sourceLine = (source) =>
      `${source.id || 'S'} · ${basename(source.path)} lines ${source.start || 1}–${source.end || source.start || 1}`;
    const sourceById = new Map(sources.map((source) => [source.id, source]));
    const firstPaths = claims.flatMap((claim) => (claim.citations || []).map((id) => sourceById.get(id)?.path));
    add({
      label: scene.isReview ? 'The findings' : 'Question',
      click: 'Question',
      title: scene.question || scene.title || 'The question',
      detail: scene.isReview
        ? 'What the review found, each traced to a source window.'
        : scene.isBuild
          ? 'The idea in plain words, before the step-by-step plan.'
          : 'The answer in plain words, each point traced to its evidence.',
      bullets: [
        `${claims.length} ${scene.isReview ? 'finding' : 'point'}${claims.length === 1 ? '' : 's'}`,
        `${sources.length} cited window${sources.length === 1 ? '' : 's'}`,
      ],
    });
    const claimBeat = (claim, i) => {
      const cites = (claim.citations || []).map((id) => sourceById.get(id)?.path).filter(Boolean);
      return {
        label: `${scene.isReview ? 'Finding' : 'Point'} ${i + 1}`,
        click: i === 0 ? 'Claim' : `Point ${i + 1}`,
        title: claim.text || `Point ${i + 1}`,
        detail: (claim.citations || []).length ? `Cites ${(claim.citations || []).join(', ')}` : 'No inline citation in this point.',
        bullets: (claim.citations || [])
          .map((id) => sourceById.get(id))
          .filter(Boolean)
          .map(sourceLine),
        links: beatPathLinks(scene, plan, cites, 2),
      };
    };
    if (claims[0]) add(claimBeat(claims[0], 0));
    else add({ label: 'Sources', click: 'Claim', title: 'The evidence', detail: `${sources.length} source window(s).`, bullets: sources.map(sourceLine) });
    if (claims[1]) add(claimBeat(claims[1], 1));
    else
      add({
        label: 'Sources',
        click: 'Source',
        title: 'Cited source windows',
        detail: `${sources.length} static window${sources.length === 1 ? '' : 's'} behind this answer.`,
        bullets: sources.slice(0, 6).map(sourceLine),
        links: beatPathLinks(scene, plan, sources.map((source) => source.path), 3),
      });
    return beats;
  }

  if (kind === 'evidence') {
    const sources = scene.sources || [];
    const files = [...new Set(sources.map((source) => basename(source.path)))];
    add({
      label: 'Question',
      click: 'Question',
      title: scene.question || 'The question',
      detail: 'Retrieval pulled the source windows relevant to this question.',
      bullets: [`${sources.length} evidence window${sources.length === 1 ? '' : 's'}`, files.length ? `Across ${listWords(files, 3)}` : ''],
    });
    add({
      label: 'Windows',
      click: 'Source',
      title: 'Evidence windows',
      detail: `Each claim points to one of these ${sources.length} source window${sources.length === 1 ? '' : 's'}.`,
      bullets: sources
        .slice(0, 6)
        .map((source) => `${source.id || 'S'} · ${basename(source.path)} lines ${source.start || 1}–${source.end || source.start || 1}`),
      links: beatPathLinks(scene, plan, sources.map((source) => source.path), 3),
    });
    return beats;
  }

  if (kind === 'plan') {
    const steps = scene.steps || [];
    for (let i = 0; i < 3; i++) {
      const step = steps[i];
      if (!step) {
        add({
          label: 'Import rule',
          click: `Step ${i + 1}`,
          title: 'Arrows follow real imports',
          detail: 'Each arrow comes from a static import in the snapshot; files come after what they import.',
          bullets: [`${scene.totalSteps || steps.length} step${(scene.totalSteps || steps.length) === 1 ? '' : 's'} in the plan`],
        });
        continue;
      }
      const wiring = (step.wiringRefs || []).map((ref) => `${ref.name || basename(ref.path)}${ref.step ? ` (step ${ref.step})` : ''}`);
      const importedBy = step.importedBySteps || [];
      add({
        label: `Step ${step.stepNumber || i + 1}`,
        click: `Step ${step.stepNumber || i + 1}`,
        title: step.title || basename(step.path || ''),
        detail: step.path || '',
        bullets: [
          step.anchor?.length === 2 ? `Anchor: lines ${step.anchor[0]}–${step.anchor[1]}` : '',
          step.route ? `Route: ${step.route}` : '',
          wiring.length ? `Imports from ${wiring.join(', ')}` : 'Starts the import chain',
          importedBy.length ? `Feeds step${importedBy.length === 1 ? '' : 's'} ${importedBy.join(', ')}` : '',
          scene.totalSteps > steps.length && i === steps.length - 1 ? `+${scene.totalSteps - steps.length} more step${scene.totalSteps - steps.length === 1 ? '' : 's'} in the full plan` : '',
        ],
        links: beatPathLinks(scene, plan, [step.path], 1),
        jumpSceneId: beatSceneForPath(plan, step.path, scene.id),
      });
    }
    return beats;
  }

  if (kind === 'connections') {
    if ((scene.mode || 'graph') === 'anatomy') {
      const primary = scene.primary || {};
      const declared = primary.declarations || [];
      const imports = primary.imports || [];
      const jump = beatSceneForPath(plan, primary.path, scene.id);
      add({
        label: 'The file',
        click: 'File',
        title: primary.label || basename(primary.path || ''),
        detail: primary.path || '',
        bullets: [
          `${declared.length} declaration${declared.length === 1 ? '' : 's'} parsed`,
          `${imports.length} import${imports.length === 1 ? '' : 's'} parsed`,
        ],
        jumpSceneId: jump,
        links: beatPathLinks(scene, plan, [primary.path], 1),
      });
      add({
        label: 'Declarations',
        click: 'Declare',
        title: 'What the file declares',
        detail: declared.length ? 'Literal top-level names parsed from the fetched source.' : 'No top-level declarations were parsed in this window.',
        bullets: declared.length ? declared : ['No declarations parsed'],
      });
      add({
        label: 'Imports',
        click: 'Import',
        title: 'What the file imports',
        detail: imports.length ? 'Literal import specs from the fetched source. No runtime call order is claimed.' : 'No external imports were parsed here.',
        bullets: imports.length ? imports : ['No external imports parsed'],
      });
      return beats;
    }
    const nodes = scene.nodes || [];
    const edges = scene.edges || [];
    const focus = nodes.find((node) => node.focus) || nodes[0] || {};
    add({
      label: 'Focus file',
      click: 'Node',
      title: focus.label || basename(focus.path || 'Lead file'),
      detail: focus.path || '',
      bullets: [
        ...(focus.declarations?.length ? [`Declares ${focus.declarations.slice(0, 3).join(' · ')}`] : []),
        `${edges.length} static import link${edges.length === 1 ? '' : 's'} in this map`,
      ],
      jumpSceneId: beatSceneForPath(plan, focus.path, scene.id),
    });
    const edgeBeat = (edge, i) => {
      const names = (edge.names || []).filter(Boolean);
      return {
        label: i === 0 ? 'Import edge' : 'Another edge',
        click: i === 0 ? 'Edge' : 'Import',
        title: `${basename(edge.source)} → ${basename(edge.target)}`,
        detail: `Static import${edge.line ? ` at line ${edge.line}` : ''}${names.length ? ` · ${names.join(', ')}` : ''}`,
        bullets: [
          `${basename(edge.source)} imports from ${basename(edge.target)}`,
          (edge.count || 1) > 1 ? `${edge.count} import statements between these files` : 'One import statement between these files',
        ],
        links: beatPathLinks(scene, plan, [edge.source, edge.target], 2),
      };
    };
    if (edges[0]) add(edgeBeat(edges[0], 0));
    else add({ label: 'Nodes', click: 'Edge', title: 'Files in this map', detail: '', bullets: nodes.map((node) => node.label || basename(node.path)) });
    if (edges[1]) add(edgeBeat(edges[1], 1));
    else
      add({
        label: 'All files',
        click: 'Import',
        title: 'Files in this map',
        detail: `${nodes.length} file${nodes.length === 1 ? '' : 's'} around the subject.`,
        bullets: nodes.map((node) => `F${nodes.indexOf(node) + 1} · ${node.label || basename(node.path)}`),
        links: beatPathLinks(scene, plan, nodes.map((node) => node.path), 3),
      });
    return beats;
  }

  if (kind === 'architecture') {
    const clusters = scene.clusters || [];
    const links = scene.links || [];
    const connections = (plan?.scenes || []).find((item) => item.kind === 'connections');
    add({
      label: 'Areas',
      click: 'Area',
      title: `${clusters.length} area${clusters.length === 1 ? '' : 's'} in the map`,
      detail: 'Grouped by real folder paths in the snapshot.',
      bullets: clusters.slice(0, 4).map((cluster) => `${cluster.shortLabel || cluster.label}: ${(cluster.files || []).length} file${(cluster.files || []).length === 1 ? '' : 's'}`),
    });
    add({
      label: 'Links',
      click: 'Link',
      title: `${links.length} static cluster link${links.length === 1 ? '' : 's'}`,
      detail: links.length ? 'Area-to-area imports found in the snapshot.' : 'No static imports were found, so this shows real folders only.',
      bullets: links.slice(0, 4).map((link) => `${link.from} → ${link.to} · ${link.count} import${link.count === 1 ? '' : 's'}`),
      jumpSceneId: connections?.id || '',
    });
    return beats;
  }

  if (kind === 'diff') {
    const files = scene.files || [];
    const checks = scene.checks || [];
    const fileBeat = (file, i) => ({
      label: i === 0 ? 'Top file' : 'Next file',
      click: i === 0 ? 'Hunk' : 'Check',
      title: `${file.kind || 'modified'} · ${file.name || basename(file.path)}`,
      detail: file.path || '',
      bullets: [
        `+${file.added || 0} added · −${file.removed || 0} removed`,
        ...(file.symbols?.length ? [`Declares ${file.symbols.slice(0, 4).join(' · ')}`] : []),
        file.binary ? 'Binary file' : '',
      ],
      links: beatPathLinks(scene, plan, [file.path], 1),
    });
    add({
      label: 'The diff',
      click: 'File',
      title: `${scene.totalFiles || files.length} file${(scene.totalFiles || files.length) === 1 ? '' : 's'} changed`,
      detail: `+${scene.added || 0} added · −${scene.removed || 0} removed${scene.label ? ` · ${scene.label}` : ''}`,
      bullets: [
        `${scene.testsTouched || 0} changed path${scene.testsTouched === 1 ? '' : 's'} match a test pattern`,
        checks.length ? `${checks.length} review check${checks.length === 1 ? '' : 's'} to watch` : 'No automated checks attached',
      ],
    });
    if (files[0]) add(fileBeat(files[0], 0));
    else add({ label: 'Files', click: 'Hunk', title: 'Changed files', detail: 'The diff did not list individual files.', bullets: [] });
    if (files[1]) add(fileBeat(files[1], 1));
    else if (checks[0])
      add({
        label: 'Check to watch',
        click: 'Check',
        title: checks[0].kind || 'Review check',
        detail: checks[0].text || '',
        bullets: [checks[0].path || '', ...(files[0] ? [`Top file: ${files[0].name}`] : [])],
        links: beatPathLinks(scene, plan, files.map((file) => file.path).slice(0, 2), 2),
      });
    else
      add({
        label: 'Test paths',
        click: 'Check',
        title: 'Tests touched',
        detail: `${scene.testsTouched || 0} changed path(s) match a test pattern.`,
        bullets: [],
      });
    return beats;
  }

  if (kind === 'stats') {
    const clusters = (model.clusters || []).slice(0, 4);
    const langs = (model.languages || []).slice(0, 3).map((item) => item.name);
    add({
      label: 'Files',
      click: 'Metric',
      title: `${stats.files || 0} files`,
      detail: `${stats.clusters || 0} area${stats.clusters === 1 ? '' : 's'} across the snapshot.`,
      bullets: [
        `${stats.languages || 0} language${stats.languages === 1 ? '' : 's'}${langs.length ? ` · ${langs.join(', ')}` : ''}`,
        `${stats.docs || 0} doc file${stats.docs === 1 ? '' : 's'}`,
      ],
    });
    add({
      label: 'Size',
      click: 'Ratio',
      title: `${measure.formatted} ${measure.label}`,
      detail: `${stats.files || 0} files indexed${stats.hasLines ? ` · ${formatCount(stats.lines || 0)} lines` : ''}.`,
      bullets: [
        `${stats.tests || 0} test file${stats.tests === 1 ? '' : 's'}`,
        `${stats.imports || 0} static import edge${stats.imports === 1 ? '' : 's'}`,
      ],
    });
    const connections = (plan?.scenes || []).find((item) => item.kind === 'connections');
    add({
      label: 'Share',
      click: 'Share',
      title: 'Largest areas',
      detail: 'Where the files live in the snapshot.',
      bullets: clusters.map((cluster) => `${cluster.shortLabel || cluster.label}: ${(cluster.files || []).length} file${(cluster.files || []).length === 1 ? '' : 's'}`),
      jumpSceneId: connections?.id || '',
    });
    return beats;
  }

  if (kind === 'code') {
    const excerpt = scene.excerpt || {};
    const declared = excerpt.declarations || [];
    const importedSpecs = excerpt.imports || [];
    const connections = scene.connections || {};
    const outbound = connections.imports || [];
    const inbound = connections.importedBy || [];
    const linkScene = (plan?.scenes || []).find((item) => item.kind === 'connections' && (item.primary?.path === scene.path || (item.nodes || []).some((node) => node.path === scene.path)));
    add({
      label: 'The file',
      click: 'Open',
      title: scene.title || basename(scene.path || ''),
      detail: scene.path || '',
      bullets: [
        scene.lines ? `${scene.lines} lines · ${scene.language || ''}` : scene.language || '',
        scene.role || '',
        scene.reference || '',
        scene.citation ? `Cited as ${scene.citation}` : '',
      ],
    });
    add({
      label: 'Declares',
      click: 'Line',
      title: declared.length ? 'Declarations in this window' : 'This window',
      detail: declared.length ? declared.join(' · ') : 'No declarations were parsed in this source window.',
      bullets: excerpt.imports?.length
        ? [`Imports ${excerpt.imports.slice(0, 3).join(', ')}`, excerpt.id ? `Source window ${excerpt.id}` : '']
        : [excerpt.id ? `Source window ${excerpt.id}` : ''],
    });
    add({
      label: 'Wiring',
      click: 'Cite',
      title: outbound.length || inbound.length ? 'How it connects' : scene.citation ? 'Source citation' : 'Source window',
      detail: outbound.length
        ? `Imports from ${outbound.map((edge) => basename(edge.path)).join(', ')}`
        : inbound.length
          ? `Imported by ${inbound.map((edge) => basename(edge.path)).join(', ')}`
          : scene.citation
            ? `Pinned to ${scene.citation} in the saved snapshot.`
            : 'No static import edges touch this file in the snapshot.',
      bullets: [
        ...outbound.slice(0, 3).map((edge) => `→ ${basename(edge.path)}${edge.line ? ` · line ${edge.line}` : ''}`),
        ...inbound.slice(0, 3).map((edge) => `← ${basename(edge.path)}${edge.line ? ` · line ${edge.line}` : ''}`),
        ...(outbound.length || inbound.length ? [] : importedSpecs.slice(0, 2).map((spec) => `Import spec: ${spec}`)),
      ],
      jumpSceneId: linkScene?.id || '',
    });
    return beats;
  }

  if (kind === 'close') {
    add({
      label: 'Replay',
      click: 'Replay',
      title: 'Watch it again',
      detail: 'Replay the film from the first scene.',
      bullets: [`${plan?.scenes?.length || 0} scenes · ${clockLabel(plan?.duration || 0)}`],
      replay: true,
    });
    add({
      label: 'Next',
      click: 'Ask',
      title: 'Make your own cut',
      detail: 'Ask a question, open a file or review a pull request — the next film is cut from that activity.',
      bullets: [
        model.repository || model.repoName || '',
        model.sha ? `Pinned at ${String(model.sha).slice(0, 10)}` : '',
      ],
    });
    return beats;
  }

  add({
    label: scene.title || 'Scene',
    click: 'Look',
    title: scene.title || 'Scene',
    detail: scene.caption || scene.narration || '',
    bullets: [],
  });
  return beats;
}

function interactionSpec(scene, plan, vertical) {
  const kind = scene.kind || 'stats';
  const stats = plan?.model?.stats || {};
  const claims = scene.claims?.length || 0;
  const sources = scene.sources?.length || 0;
  const steps = scene.steps?.length || 0;
  const files = scene.files?.length || 0;
  const file = scene.path ? String(scene.path).split('/').pop() : '';
  const tabs = { activity: 'ASK', brief: 'ASK', answer: 'ASK', evidence: 'ASK', plan: 'MAP', connections: 'MAP', architecture: 'MAP', diff: 'MAP', stats: 'MAP', code: 'CODE', open: 'FILM', close: 'FILM' };
  const status = {
    open: `${stats.files || 0} files indexed`,
    activity: 'Recent activity loaded',
    brief: 'Brief ready',
    answer: `${claims} claim${claims === 1 ? '' : 's'} → ${sources} source${sources === 1 ? '' : 's'}`,
    evidence: `${sources} evidence window${sources === 1 ? '' : 's'}`,
    plan: `${steps} step${steps === 1 ? '' : 's'} · imports wired`,
    connections: 'Static import map',
    architecture: 'Repository atlas',
    diff: `${files} changed file${files === 1 ? '' : 's'}`,
    stats: `${stats.files || 0} files · ${stats.languages || 0} languages`,
    code: file ? `Pinned · ${file}` : 'Pinned to commit',
    close: 'Every claim stays linked',
  }[kind] || 'Source-grounded cut';
  const landscape = {
    open: [
      { t: 0.16, x: 0.3, y: 0.46, click: 'Start' },
      { t: 0.58, x: 0.2, y: 0.69, click: 'Explore' },
    ],
    activity: [
      { t: 0.18, x: 0.36, y: 0.36, click: 'Read' },
      { t: 0.46, x: 0.4, y: 0.5, click: 'Select' },
      { t: 0.74, x: 0.44, y: 0.63, click: 'Next' },
    ],
    brief: [
      { t: 0.2, x: 0.34, y: 0.46, click: 'Read' },
      { t: 0.62, x: 0.52, y: 0.52, click: 'Next' },
    ],
    answer: [
      { t: 0.14, x: 0.2, y: 0.5, click: 'Question' },
      { t: 0.4, x: 0.52, y: 0.42, click: 'Claim' },
      { t: 0.66, x: 0.82, y: 0.42, click: 'Source' },
    ],
    evidence: [
      { t: 0.18, x: 0.34, y: 0.44, click: 'Window' },
      { t: 0.54, x: 0.6, y: 0.5, click: 'Claim' },
    ],
    plan: [
      { t: 0.16, x: 0.4, y: 0.35, click: 'Step 1' },
      { t: 0.38, x: 0.4, y: 0.49, click: 'Step 2' },
      { t: 0.6, x: 0.4, y: 0.63, click: 'Step 3' },
    ],
    connections: [
      { t: 0.16, x: 0.36, y: 0.42, click: 'Node' },
      { t: 0.42, x: 0.56, y: 0.5, click: 'Edge' },
      { t: 0.68, x: 0.7, y: 0.42, click: 'Import' },
    ],
    architecture: [
      { t: 0.18, x: 0.38, y: 0.4, click: 'Area' },
      { t: 0.52, x: 0.6, y: 0.5, click: 'File' },
    ],
    diff: [
      { t: 0.16, x: 0.34, y: 0.4, click: 'File' },
      { t: 0.42, x: 0.52, y: 0.48, click: 'Hunk' },
      { t: 0.68, x: 0.68, y: 0.56, click: 'Check' },
    ],
    stats: [
      { t: 0.16, x: 0.25, y: 0.45, click: 'Metric' },
      { t: 0.46, x: 0.72, y: 0.45, click: 'Ratio' },
      { t: 0.72, x: 0.5, y: 0.66, click: 'Share' },
    ],
    code: [
      { t: 0.14, x: 0.4, y: 0.38, click: 'Open' },
      { t: 0.4, x: 0.55, y: 0.47, click: 'Line' },
      { t: 0.66, x: 0.6, y: 0.57, click: 'Cite' },
    ],
    close: [
      { t: 0.22, x: 0.44, y: 0.56, click: 'Replay' },
      { t: 0.62, x: 0.58, y: 0.56, click: 'Ask' },
    ],
  };
  const portrait = {
    answer: [
      { t: 0.14, x: 0.35, y: 0.28, click: 'Question' },
      { t: 0.42, x: 0.3, y: 0.5, click: 'Claim' },
      { t: 0.68, x: 0.75, y: 0.5, click: 'Source' },
    ],
    open: [
      { t: 0.18, x: 0.42, y: 0.58, click: 'Start' },
      { t: 0.6, x: 0.55, y: 0.37, click: 'Explore' },
    ],
  };
  const raw = (vertical ? portrait[kind] : null) || landscape[kind] || landscape.stats;
  const content = beatContents(scene, plan);
  const points = raw.map((point, i) => ({
    ...point,
    click: content[i]?.click || point.click || '',
  }));
  return {
    tab: tabs[kind] || 'FILM',
    status,
    points,
  };
}

/** Clickable probes for a scene in normalized canvas coordinates. The studio
 *  player overlays markers at these points and opens the real evidence behind
 *  each one as an inspector card. */
export function filmBeats(plan, scene, aspectId = '16:9') {
  if (!scene) return [];
  const vertical = aspectId === '9:16';
  const spec = interactionSpec(scene, plan, vertical);
  const content = beatContents(scene, plan);
  return spec.points.map((point, index) => {
    const beat = content[index] || content[content.length - 1] || {};
    return {
      id: `${scene.id || 'scene'}-beat-${index}`,
      sceneId: scene.id || '',
      index,
      local: point.t,
      x: point.x,
      y: point.y,
      click: point.click || beat.click || '',
      label: beat.label || point.click || `Beat ${index + 1}`,
      title: beat.title || scene.title || 'Scene',
      detail: beat.detail || '',
      bullets: beat.bullets || [],
      links: beat.links || [],
      jumpSceneId: beat.jumpSceneId || '',
      replay: Boolean(beat.replay),
    };
  });
}

function cursorPose(points, local) {
  if (!points.length) return { x: 0.5, y: 0.5, point: null };
  if (local <= points[0].t) return { x: points[0].x, y: points[0].y, point: points[0] };
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (local <= b.t) {
      const u = smoothstep((local - a.t) / Math.max(0.001, b.t - a.t));
      return { x: lerp(a.x, b.x, u), y: lerp(a.y, b.y, u), point: b };
    }
  }
  const last = points[points.length - 1];
  return { x: last.x, y: last.y, point: last };
}

function drawInteractionCursor(ctx, style, x, y, size, alpha = 1, pressed = false) {
  const s = Math.max(10, size);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  if (pressed) ctx.scale(0.88, 0.88);
  const shape = () => {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, s * 1.44);
    ctx.lineTo(s * 0.35, s * 1.06);
    ctx.lineTo(s * 0.6, s * 1.64);
    ctx.lineTo(s * 0.83, s * 1.53);
    ctx.lineTo(s * 0.58, s * 0.96);
    ctx.lineTo(s * 1.02, s * 0.96);
    ctx.closePath();
  };
  ctx.fillStyle = 'rgba(43,33,26,0.2)';
  ctx.save();
  ctx.translate(s * 0.12, s * 0.16);
  shape();
  ctx.fill();
  ctx.restore();
  shape();
  ctx.fillStyle = style.dark ? '#fffaf0' : '#fffdf7';
  ctx.fill();
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = Math.max(1.5, s * 0.085);
  ctx.lineJoin = 'round';
  ctx.stroke();
  ctx.restore();
}

function drawClickRipple(ctx, style, x, y, progress, size, color = null) {
  if (progress <= 0 || progress >= 1) return;
  const r = size * (0.5 + 2.4 * easeOutCubic(progress));
  ctx.save();
  ctx.globalAlpha = (1 - progress) * 0.85;
  ctx.strokeStyle = color || style.accent;
  ctx.lineWidth = Math.max(2, size * 0.11);
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
  ctx.globalAlpha = (1 - progress) * 0.5;
  ctx.strokeStyle = style.accent2;
  ctx.lineWidth = Math.max(1.4, size * 0.07);
  ctx.beginPath();
  ctx.arc(x, y, r * 0.58, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawInteractionTip(ctx, style, text, x, y, alpha, w, size) {
  if (!text || alpha <= 0) return;
  const fontSize = Math.max(9, size * 0.56);
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.font = fontOf(style, fontSize, 800, style.display);
  const tw = ctx.measureText(text).width;
  const padX = fontSize * 0.72;
  const hgt = fontSize * 1.92;
  const boxW = tw + padX * 2;
  let tx = x + size * 1.2;
  if (tx + boxW > w - size * 0.6) tx = x - boxW - size * 0.7;
  const ty = y - hgt - size * 0.65;
  ctx.fillStyle = 'rgba(43,33,26,0.2)';
  roundRect(ctx, tx + 2, ty + 3, boxW, hgt, hgt * 0.34);
  ctx.fill();
  ctx.fillStyle = style.panel;
  roundRect(ctx, tx, ty, boxW, hgt, hgt * 0.34);
  ctx.fill();
  ctx.strokeStyle = style.ink;
  ctx.lineWidth = Math.max(1.2, size * 0.055);
  ctx.stroke();
  ctx.fillStyle = style.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, tx + padX, ty + hgt / 2 + fontSize * 0.04);
  ctx.restore();
}

function paintAppBar(ctx, w, h, scene, local, style, spec, plan, vertical) {
  const wide = !vertical && w / h > 1.7;
  const scale = Math.max(0.72, Math.min(1.4, w / 1700));
  const barH = Math.max(30, h * (vertical ? 0.052 : 0.058));
  const ink = style.ink;
  ctx.save();
  ctx.fillStyle = style.dark ? 'rgba(10,9,8,0.9)' : 'rgba(251,244,228,0.94)';
  ctx.fillRect(0, 0, w, barH);
  ctx.strokeStyle = ink;
  ctx.globalAlpha = 0.24;
  ctx.lineWidth = Math.max(1, 1.4 * scale);
  ctx.beginPath();
  ctx.moveTo(0, barH);
  ctx.lineTo(w, barH);
  ctx.stroke();
  ctx.globalAlpha = 1;

  const dotR = Math.max(3.2, barH * 0.075);
  const dotY = barH * 0.5;
  const dotX = barH * 0.36;
  [style.accent, style.toonCel || style.accent2, style.accent2].forEach((color, i) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(dotX + i * dotR * 3.1, dotY, dotR, 0, TAU);
    ctx.fill();
  });
  let cursorX = dotX + dotR * 6.4;
  ctx.textBaseline = 'middle';
  if (wide) {
    ctx.font = fontOf(style, Math.max(8, barH * 0.2), 800, style.display);
    ctx.fillStyle = ink;
    ctx.textAlign = 'left';
    drawTracked(ctx, 'MIND FLOW', cursorX, dotY + barH * 0.01, Math.max(0.4, barH * 0.012));
    cursorX += Math.max(72, barH * 1.55);
  }
  const tabs = ['ASK', 'MAP', 'CODE', 'FILM'];
  const tabSize = Math.max(8.5, barH * 0.19);
  ctx.font = fontOf(style, tabSize, 800, style.display);
  const tabGap = Math.max(11, barH * 0.45);
  tabs.forEach((tab) => {
    const tw = ctx.measureText(tab).width;
    const active = tab === spec.tab;
    ctx.fillStyle = active ? ink : style.muted;
    ctx.globalAlpha = active ? 1 : 0.7;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(tab, cursorX, dotY + tabSize * 0.06);
    ctx.globalAlpha = 1;
    if (active) {
      ctx.fillStyle = style.accent;
      const uw = tw + tabSize * 0.44;
      roundRect(ctx, cursorX - tabSize * 0.22, barH * 0.77, uw, Math.max(2.5, barH * 0.055), barH * 0.028);
      ctx.fill();
    }
    cursorX += tw + tabGap;
  });

  const timeSize = Math.max(8, barH * 0.18);
  const timeText = `${clockLabel(scene.start + local * scene.seconds)} / ${clockLabel(plan?.duration || scene.start + scene.seconds)}`;
  ctx.font = fontOf(style, timeSize, 700, style.mono);
  const timeW = ctx.measureText(timeText).width;
  const rightX = w - barH * 0.38;
  ctx.textAlign = 'right';
  ctx.fillStyle = style.muted;
  ctx.fillText(timeText, rightX, dotY + timeSize * 0.06);

  const badgeW = barH * 1.82;
  const badgeH = barH * 0.44;
  const badgeX = rightX - timeW - barH * 0.36 - badgeW;
  const badgeY = dotY - badgeH / 2;
  ctx.fillStyle = style.dark ? 'rgba(255,255,255,0.08)' : 'rgba(43,33,26,0.06)';
  roundRect(ctx, badgeX, badgeY, badgeW, badgeH, badgeH / 2);
  ctx.fill();
  ctx.strokeStyle = ink;
  ctx.globalAlpha = 0.18;
  ctx.lineWidth = Math.max(1, 1.2 * scale);
  ctx.stroke();
  ctx.globalAlpha = 1;
  const pulse = 0.5 + 0.5 * Math.sin(local * TAU * 2.4);
  ctx.fillStyle = style.accent;
  ctx.beginPath();
  ctx.arc(badgeX + badgeH * 0.58, dotY, badgeH * (0.14 + pulse * 0.08), 0, TAU);
  ctx.fill();
  ctx.font = fontOf(style, Math.max(7.5, barH * 0.15), 800, style.display);
  ctx.fillStyle = ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('AUTO CUT', badgeX + badgeH * 0.95, dotY + barH * 0.012);

  if (wide) {
    const statusSize = Math.max(8, barH * 0.17);
    ctx.font = fontOf(style, statusSize, 650, style.mono);
    const statusW = ctx.measureText(spec.status).width;
    const statusX = badgeX - barH * 0.45;
    if (statusX - statusW > cursorX + barH * 0.25) {
      ctx.textAlign = 'right';
      ctx.fillStyle = style.muted;
      ctx.fillText(spec.status, statusX, dotY + statusSize * 0.06);
    }
  }
  ctx.restore();
}

function paintScrollRail(ctx, w, h, scene, local, style, plan, vertical) {
  const barH = Math.max(30, h * (vertical ? 0.052 : 0.058));
  const top = barH + h * 0.04;
  const bottom = h * 0.84;
  const x = w - Math.max(7, w * 0.0065);
  const scenes = plan?.scenes || [];
  const index = Math.max(0, scenes.findIndex((item) => item.id === scene.id));
  const progress = clamp((index + local) / Math.max(1, scenes.length));
  const scale = Math.max(0.7, Math.min(1.4, w / 1700));
  ctx.save();
  ctx.strokeStyle = style.ink;
  ctx.globalAlpha = 0.12;
  ctx.lineWidth = Math.max(1.5, 2 * scale);
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.lineTo(x, bottom);
  ctx.stroke();
  ctx.globalAlpha = 0.26;
  scenes.forEach((_, i) => {
    const y = top + (bottom - top) * (i / Math.max(1, scenes.length - 1));
    ctx.beginPath();
    ctx.moveTo(x - 3 * scale, y);
    ctx.lineTo(x + 3 * scale, y);
    ctx.stroke();
  });
  const thumbH = Math.max(18, ((bottom - top) / Math.max(1, scenes.length)) * 0.55);
  const ty = top + (bottom - top - thumbH) * progress;
  ctx.globalAlpha = 0.92;
  ctx.fillStyle = style.accent;
  roundRect(ctx, x - 2.5 * scale, ty, 5 * scale, thumbH, 2.5 * scale);
  ctx.fill();
  ctx.restore();
}

function paintInteractionLayer(ctx, w, h, scene, local, style, plan) {
  const vertical = h > w;
  const scale = Math.max(0.7, Math.min(1.45, w / 1600));
  const spec = interactionSpec(scene, plan, vertical);
  const size = Math.max(12, w * 0.0125);
  paintAppBar(ctx, w, h, scene, local, style, spec, plan, vertical);
  paintScrollRail(ctx, w, h, scene, local, style, plan, vertical);

  // A soft hover ring just before each click, then a ripple on the click.
  spec.points.forEach((point) => {
    if (!point.click) return;
    const px = point.x * w;
    const py = point.y * h;
    if (local >= point.t - 0.28 && local < point.t) {
      const u = (local - (point.t - 0.28)) / 0.28;
      ctx.save();
      ctx.globalAlpha = 0.45 * (1 - u * 0.4);
      ctx.strokeStyle = style.accent2;
      ctx.lineWidth = Math.max(1.6, size * 0.1);
      ctx.beginPath();
      ctx.arc(px, py, size * (0.85 + 0.35 * Math.sin(u * Math.PI)), 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    const age = local - point.t;
    if (age >= 0 && age < 0.42) {
      drawClickRipple(ctx, style, px, py, age / 0.42, size);
    }
  });

  const pose = cursorPose(spec.points, local);
  const pressed = spec.points.some((point) => point.click && local >= point.t && local < point.t + 0.16);
  drawInteractionCursor(ctx, style, pose.x * w, pose.y * h, size, 1, pressed);

  const tip = [...spec.points].reverse().find((point) => point.click && local >= point.t && local < point.t + 1.35);
  if (tip) {
    const age = local - tip.t;
    const alpha = Math.min(1, age / 0.1) * Math.min(1, (1.35 - age) / 0.28);
    drawInteractionTip(ctx, style, tip.click, tip.x * w, tip.y * h, alpha, w, size);
  }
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

    // Quick cut between shots. `local` is 0–1 of the scene, so the ramp is a
    // real 0.22s cut regardless of how long the shot is.
    const fade = 0.22;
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
        case 'diff':
          paintDiff(ctx, w, h, target, targetLocal, this.style);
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
    paintInteractionLayer(ctx, w, h, scene, local, this.style, this.plan);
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

// The bed is a warm lo-fi progression rather than a drone: soft seventh
// chords, sparse keys and a brushed beat, all low enough to sit under the
// voice. Nothing repeats on a hard pulse, so it does not fight narration.
const CHILL_PROGRESSIONS = {
  warm: [
    { root: -21, intervals: [0, 4, 7, 11] }, // Cmaj7
    { root: -12, intervals: [0, 3, 7, 10] }, // Am7
    { root: -16, intervals: [0, 4, 7, 11] }, // Fmaj7
    { root: -14, intervals: [0, 4, 7, 10] }, // G7
  ],
  cool: [
    { root: -12, intervals: [0, 3, 7, 10] }, // Am7
    { root: -19, intervals: [0, 3, 7, 10] }, // Dm7
    { root: -16, intervals: [0, 4, 7, 11] }, // Fmaj7
    { root: -17, intervals: [0, 3, 7, 10] }, // Em7
  ],
};

function chillProgression(style) {
  if (style?.id === 'blueprint') {
    return [
      { root: -21, intervals: [0, 2, 7, 12] }, // Cadd9
      { root: -14, intervals: [0, 2, 7, 12] }, // Gsus2
      { root: -16, intervals: [0, 4, 7, 11] }, // Fmaj7
      { root: -12, intervals: [0, 3, 7, 10] }, // Am7
    ];
  }
  return style?.dark && style?.id !== 'copper' ? CHILL_PROGRESSIONS.cool : CHILL_PROGRESSIONS.warm;
}

function scheduleChillChord(ctx, destination, start, duration, chord, style) {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = style.id === 'neon' ? 1900 : style.id === 'terminal' ? 1100 : 1500;
  filter.Q.value = 0.5;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(0.06, start + 1.5);
  gain.gain.setValueAtTime(0.06, start + duration - 1.8);
  gain.gain.linearRampToValueAtTime(0.0001, start + duration);

  chord.intervals.forEach((interval, i) => {
    const oscillator = ctx.createOscillator();
    oscillator.type = i === 0 ? 'sine' : 'triangle';
    oscillator.frequency.value = noteFrequency(chord.root + interval);
    oscillator.detune.value = (i - 1.5) * 3;
    const pan = ctx.createStereoPanner();
    pan.pan.value = chord.intervals.length > 1 ? (i / (chord.intervals.length - 1)) * 0.5 - 0.25 : 0;
    oscillator.connect(pan);
    pan.connect(filter);
    oscillator.start(start);
    oscillator.stop(start + duration + 0.1);
  });

  filter.connect(gain);
  gain.connect(destination);

  const bass = ctx.createOscillator();
  const bassGain = ctx.createGain();
  bass.type = 'sine';
  bass.frequency.value = noteFrequency(chord.root - 12);
  bassGain.gain.setValueAtTime(0.0001, start);
  bassGain.gain.linearRampToValueAtTime(0.04, start + 1.1);
  bassGain.gain.setValueAtTime(0.04, start + duration - 1.6);
  bassGain.gain.linearRampToValueAtTime(0.0001, start + duration);
  bass.connect(bassGain);
  bassGain.connect(destination);
  bass.start(start);
  bass.stop(start + duration + 0.1);
}

function scheduleChillKey(ctx, destination, send, start, frequency, amount = 0.02, pan = 0) {
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(2600, start);
  filter.frequency.exponentialRampToValueAtTime(1000, start + 0.8);
  filter.Q.value = 0.4;

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(amount, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 1.15);

  const body = ctx.createOscillator();
  body.type = 'sine';
  body.frequency.value = frequency;
  const shimmer = ctx.createOscillator();
  const shimmerGain = ctx.createGain();
  shimmer.type = 'triangle';
  shimmer.frequency.value = frequency * 2.003;
  shimmerGain.gain.value = 0.16;
  body.connect(filter);
  shimmer.connect(shimmerGain);
  shimmerGain.connect(filter);
  filter.connect(gain);

  const panner = ctx.createStereoPanner();
  panner.pan.value = pan;
  gain.connect(panner);
  panner.connect(destination);
  if (send) panner.connect(send);

  body.start(start);
  body.stop(start + 1.25);
  shimmer.start(start);
  shimmer.stop(start + 1.25);
}

function scheduleSoftKick(ctx, destination, start, amount = 0.06) {
  const oscillator = ctx.createOscillator();
  const gain = ctx.createGain();
  oscillator.type = 'sine';
  oscillator.frequency.setValueAtTime(95, start);
  oscillator.frequency.exponentialRampToValueAtTime(48, start + 0.14);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(amount, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.38);
  oscillator.connect(gain);
  gain.connect(destination);
  oscillator.start(start);
  oscillator.stop(start + 0.42);
}

function scheduleSoftSnare(ctx, destination, noise, start, amount = 0.014) {
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = 1800;
  filter.Q.value = 0.9;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(amount, start + 0.008);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  source.start(start);
  source.stop(start + 0.2);
}

function scheduleSoftHat(ctx, destination, noise, start, amount = 0.006) {
  const source = ctx.createBufferSource();
  source.buffer = noise;
  const filter = ctx.createBiquadFilter();
  filter.type = 'highpass';
  filter.frequency.value = 6800;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(amount, start + 0.005);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.07);
  source.connect(filter);
  filter.connect(gain);
  gain.connect(destination);
  source.start(start);
  source.stop(start + 0.09);
}

function scheduleChillBed(ctx, destination, send, duration, style, seed) {
  const random = seeded(seed);
  const progression = chillProgression(style);
  const chordSeconds = style.dark ? 7.6 : 7.2;
  const chordCount = Math.ceil((duration + 2) / chordSeconds);
  for (let i = 0; i < chordCount; i++) {
    scheduleChillChord(ctx, destination, i * chordSeconds, chordSeconds + 1.4, progression[i % progression.length], style);
  }

  const bpm = style.id === 'neon' ? 84 : style.dark ? 70 : 76;
  const beat = 60 / bpm;
  const noise = createNoiseBuffer(ctx, 1);
  const pattern = [0, 2, 1, 3, 2, 1, 0, 2];
  let step = 0;
  for (let t = 1.1; t < duration - 1.2; t += beat * 1.5, step++) {
    if (random() < 0.22) continue;
    const chord = progression[Math.floor(t / chordSeconds) % progression.length];
    const tone = chord.intervals[pattern[step % pattern.length] % chord.intervals.length];
    const octave = step % 3 === 0 ? 12 : 0;
    scheduleChillKey(
      ctx,
      destination,
      send,
      t,
      noteFrequency(chord.root + octave + tone),
      0.03 + random() * 0.01,
      (random() - 0.5) * 0.5,
    );
  }

  const bar = beat * 4;
  for (let start = 1.4; start < duration - 1.4; start += bar) {
    scheduleSoftKick(ctx, destination, start, 0.045);
    scheduleSoftKick(ctx, destination, start + beat * 2, 0.035);
    scheduleSoftSnare(ctx, destination, noise, start + beat, 0.01);
    scheduleSoftSnare(ctx, destination, noise, start + beat * 3, 0.012);
    for (let h = 0; h < 4; h++) {
      scheduleSoftHat(ctx, destination, noise, start + beat * (h + 0.5), h % 2 ? 0.003 : 0.005);
    }
  }
}

/**
 * Fetch narration, retime the storyboard so the picture follows the voice, and
 * render a mixed chill score + narration track offline. The film is all-or-nothing:
 * every scene must have a real voice track, or the caller gets an error and no
 * silent cut is presented.
 */
export async function buildSoundtrack({ plan, style, voice, music = true, onProgress, signal }) {
  if (!voice || voice === 'none') throw new Error('Choose a voice before the film can be presented.');
  const styleValue = typeof style === 'string' ? styleById(style) : style;
  const narration = {};
  const errors = [];
  const scenesToVoice = plan.scenes.filter((scene) => scene.narration);
  const total = scenesToVoice.length;
  if (!total) throw new Error('This film has no narration to record.');
  let next = 0;
  let done = 0;
  onProgress?.({ phase: 'voice', done: 0, total, label: `Recording narration 0 of ${total}` });
  const decode = async (blob) => {
    const context = new (window.OfflineAudioContext || window.webkitOfflineAudioContext)(1, 1, 24000);
    return context.decodeAudioData(await blob.arrayBuffer());
  };
  // Two requests at a time keeps the shared voice CPU busy without piling up
  // 429s. Lines are cached by text and voice, so a rebuild only records what
  // actually changed.
  const worker = async () => {
    while (next < scenesToVoice.length) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      const scene = scenesToVoice[next++];
      try {
        const blob = await cachedNarration(scene.narration, voice, signal);
        narration[scene.id] = await decode(blob);
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        errors.push({ scene: scene.id, message: error?.message || 'Narration failed' });
      } finally {
        done += 1;
        onProgress?.({
          phase: 'voice',
          done,
          total,
          label: done >= total ? 'Narration recorded' : `Recording narration ${done} of ${total}`,
        });
      }
    }
  };
  await Promise.all([worker(), worker()]);
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
  if (errors.length || Object.keys(narration).length !== total) {
    const detail = errors[0]?.message ? ` ${errors[0].message}` : '';
    throw new Error(`Narration did not finish, so the film was not presented.${detail}`);
  }

  const narrationSeconds = {};
  for (const [id, buffer] of Object.entries(narration)) narrationSeconds[id] = buffer.duration;
  const retimed = retimeStoryboard(plan, narrationSeconds);

  onProgress?.({ phase: 'mix', done: 0, total: 1, label: 'Mixing score and voice' });
  const rate = 48000;
  const length = Math.ceil((retimed.duration + 1.2) * rate);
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
  musicBus.gain.value = music ? 0.3 : 0;
  const musicHighpass = context.createBiquadFilter();
  musicHighpass.type = 'highpass';
  musicHighpass.frequency.value = 40;
  musicHighpass.Q.value = 0.5;
  musicBus.connect(musicHighpass);
  musicHighpass.connect(master);

  const voiceBus = context.createGain();
  voiceBus.gain.value = 1;
  voiceBus.connect(master);

  // Delay-based space for the keys, without an impulse response asset.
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

  if (music) {
    const voiceWindows = retimed.scenes
      .map((scene) => {
        const buffer = narration[scene.id];
        if (!buffer) return null;
        const start = scene.start + 0.4;
        return { start, end: start + buffer.duration };
      })
      .filter(Boolean);
    const points = [
      { t: 0, v: 0.0001 },
      { t: 1.1, v: 0.3 },
    ];
    // The first line is clear while the bed fades in. Every later line ducks
    // the bed a little and lifts it back between lines, so the voice leads.
    for (const window of voiceWindows.slice(1)) {
      points.push({ t: Math.max(0, window.start - 0.2), v: 0.13 });
      points.push({ t: Math.min(retimed.duration, window.end + 0.2), v: 0.3 });
    }
    points.push({ t: retimed.duration, v: 0.3 });
    points.push({ t: retimed.duration + 1.2, v: 0.0001 });
    points.sort((a, b) => a.t - b.t);
    const gain = musicBus.gain;
    gain.setValueAtTime(points[0].v, points[0].t);
    for (let i = 1; i < points.length; i++) {
      if (points[i].t <= points[i - 1].t) continue;
      gain.linearRampToValueAtTime(points[i].v, points[i].t);
    }
    scheduleChillBed(context, musicBus, delay, retimed.duration, styleValue, hashString(plan.id || plan.title || 'mindflow'));
  } else {
    musicBus.gain.value = 0;
  }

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
  return { buffer: rendered, plan: retimed, errors, usedVoice: true };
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
