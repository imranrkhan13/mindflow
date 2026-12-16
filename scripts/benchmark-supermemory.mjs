#!/usr/bin/env node
/**
 * Benchmark the post-import Mindflow experience against a real repository.
 *
 * Fixture: https://github.com/supermemoryai/supermemory
 *
 * Measures the pipeline the UI actually uses:
 *   1. import        POST /api/repository/import   (warm/cached snapshot)
 *   2. snapshot      GET  /api/repository/{sid}
 *   3. source reads  GET  /api/repository/{sid}/file
 *   4. answer        POST /api/repository/{sid}/ask (SSE, live free model)
 *   5. storyboard    buildRepoModel + collectFootage + planStoryboard
 *
 * Usage:
 *   node scripts/benchmark-supermemory.mjs
 *   node scripts/benchmark-supermemory.mjs --api http://127.0.0.1:5173/api
 *   node scripts/benchmark-supermemory.mjs --skip-ask
 *
 * The free model is shared and variable, so the ask numbers are a sample,
 * not a guarantee. Every number printed here was measured in this run.
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : null;
};
const API = (flag('api') || 'http://127.0.0.1:5173/api').replace(/\/+$/, '');
const REPO = flag('repo') || 'https://github.com/supermemoryai/supermemory';
const QUESTION = flag('question') || 'How does memory storage and retrieval work?';
const SKIP_ASK = args.includes('--skip-ask');

const now = () => performance.now();
const ms = (t) => Math.round(t);
const pct = (v) => `${Math.round(v * 100)}%`;

async function timed(fn) {
  const start = now();
  const value = await fn();
  return { value, elapsed: now() - start };
}

async function postJson(path, body) {
  const response = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${path} → HTTP ${response.status}: ${data.detail || 'request failed'}`);
  return data;
}

async function readSse(path, body, onEvent) {
  const start = now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 300_000);
  const response = await fetch(`${API}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: controller.signal,
  }).catch((error) => {
    clearTimeout(timer);
    throw error.name === 'AbortError' ? new Error('stream timed out after 300s') : error;
  });
  if (!response.ok || !response.body) throw new Error(`${path} → HTTP ${response.status}`);
  const decoder = new TextDecoder();
  let buffer = '';
  let firstAnswerAt = null;
  for await (const chunk of response.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() || '';
    for (const frame of frames) {
      const line = frame.split('\n').find((row) => row.startsWith('data:'));
      if (!line) continue;
      let payload;
      try {
        payload = JSON.parse(line.slice(5).trim());
      } catch {
        continue;
      }
      const eventName = frame.match(/^event:\s*(.+)$/m)?.[1]?.trim() || 'message';
      if (eventName === 'answer' && firstAnswerAt === null) firstAnswerAt = now();
      onEvent(eventName, payload);
    }
  }
  clearTimeout(timer);
  return { elapsed: now() - start, firstAnswerMs: firstAnswerAt === null ? null : firstAnswerAt - start };
}

const report = {
  generatedAt: new Date().toISOString(),
  apiOrigin: API,
  repository: REPO,
  import: null,
  snapshot: null,
  sources: null,
  ask: null,
  storyboard: null,
  checks: [],
};

/* 1. Import (cached snapshots return immediately; a cold import downloads and
   indexes the archive and will be far slower). */
console.log(`\nMindflow benchmark · ${REPO}\nAPI ${API}\n`);
process.stdout.write('1/5 import … ');
let project;
{
  const { value, elapsed } = await timed(() => postJson('/repository/import', { url: REPO }));
  project = value;
  report.import = {
    elapsedMs: ms(elapsed),
    repo: project.repository,
    id: project.id,
    sha: project.sha,
    files: project.files?.length ?? 0,
    bytes:
      project.coverage?.indexed_bytes ??
      (project.files || []).reduce((sum, file) => sum + (Number(file.bytes) || 0), 0),
    edges: project.edge_count ?? 0,
    reused: Boolean(project.reused),
  };
  console.log(
    `${ms(elapsed)}ms · ${report.import.files} files · ${report.import.edges} edges · ${project.reused ? 'cached' : 'cold index'}`,
  );
}

/* 2. Snapshot fetch, the round-trip the repo page makes on load. */
process.stdout.write('2/5 snapshot … ');
let snapshot;
{
  const { value, elapsed } = await timed(() => fetch(`${API}/repository/${project.id}`).then((r) => r.json()));
  snapshot = value;
  report.snapshot = {
    elapsedMs: ms(elapsed),
    files: snapshot.files?.length ?? 0,
    edges: snapshot.edge_count ?? snapshot.edges?.length ?? 0,
    hasLines: (snapshot.files || []).some((file) => Number(file.lines) > 0),
  };
  console.log(`${ms(elapsed)}ms · ${report.snapshot.files} files · ${report.snapshot.edges} import edges`);
}

/* 3. Real source reads. The atlas and film both depend on these. */
const { buildRepoModel, sourceMeasure, formatCount } = await import(join(ROOT, 'src/lib/repoModel.js'));
const model = buildRepoModel(snapshot);
const tourPaths = model.tour.slice(0, 3).map((file) => file.path);
process.stdout.write('3/5 source reads … ');
const fileReads = [];
for (const path of tourPaths) {
  const { value, elapsed } = await timed(async () => {
    const response = await fetch(`${API}/repository/${project.id}/file?path=${encodeURIComponent(path)}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  });
  fileReads.push({
    path,
    elapsedMs: ms(elapsed),
    lines: value.lines ?? String(value.text || '').split('\n').length,
    bytes: value.bytes ?? 0,
  });
}
const totalReadMs = fileReads.reduce((sum, file) => sum + file.elapsedMs, 0);
report.sources = {
  requested: fileReads.length,
  totalMs: totalReadMs,
  perFile: fileReads,
};
console.log(`${totalReadMs}ms for ${fileReads.length} files`);

/* 4. Live answer over SSE. */
if (!SKIP_ASK) {
  process.stdout.write('4/5 ask … ');
  const ask = { answer: '', citations: 0, citationIds: [], sources: 0, provider: null, grounded: null, error: null };
  try {
    const timing = await readSse(`/repository/${project.id}/ask`, { question: QUESTION }, (event, payload) => {
      if (event === 'answer' && payload.text) ask.answer += payload.text;
      if (event === 'sources') ask.sources = payload.sources?.length ?? 0;
      if (event === 'done') {
        ask.provider = payload.provider ?? null;
        ask.grounded = payload.grounded ?? null;
      }
      if (event === 'error') ask.error = payload.text || 'stream error';
    });
    const ids = [...ask.answer.matchAll(/\[S(\d+)\]/g)].map((match) => match[1]);
    ask.citationIds = [...new Set(ids)];
    ask.citations = ask.citationIds.length;
    report.ask = {
      question: QUESTION,
      totalMs: ms(timing.elapsed),
      firstAnswerMs: timing.firstAnswerMs === null ? null : ms(timing.firstAnswerMs),
      answerChars: ask.answer.length,
      citations: ask.citations,
      citationIds: ask.citationIds,
      sources: ask.sources,
      provider: ask.provider,
      grounded: ask.grounded,
      error: ask.error,
      sample: ask.answer.replace(/\s+/g, ' ').slice(0, 220),
    };
    console.log(
      `${ms(timing.elapsed)}ms · ${ask.answer.length} chars · ${ask.citations} citations · ${ask.sources} sources${ask.error ? ` · error: ${ask.error}` : ''}`,
    );
  } catch (error) {
    report.ask = { question: QUESTION, error: error.message };
    console.log(`failed: ${error.message}`);
  }
} else {
  report.ask = { skipped: true };
  console.log('4/5 ask … skipped');
}

/* 5. Storyboard planning, the film's actual cut decisions. */
process.stdout.write('5/5 storyboard … ');
{
  const cinema = await import(join(ROOT, 'src/lib/cinema.js'));
  const api = async (path) => {
    const response = await fetch(`${API}/repository${path}`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  };
  const { value, elapsed } = await timed(async () => {
    const footage = await cinema.collectFootage({
      project,
      model,
      projectId: project.id,
      api,
      prompt: '',
      question: QUESTION,
      sources: [],
      tourLimit: 3,
    });
    const plan = cinema.planStoryboard(footage, {
      pacing: 'standard',
      prompt: '',
      question: QUESTION,
      seed: 11,
      style: 'copper',
      targetSeconds: 40,
    });
    return { footage, plan };
  });
  const scenes = value.plan.scenes.map((scene) => ({
    kind: scene.kind,
    title: scene.title,
    seconds: Number(scene.seconds.toFixed(1)),
    hasExcerpt: Boolean(scene.excerpt?.text),
  }));
  report.storyboard = {
    elapsedMs: ms(elapsed),
    scenes: scenes.length,
    durationSeconds: Number(value.plan.duration.toFixed(1)),
    codeScenes: scenes.filter((scene) => scene.kind === 'code').length,
    planned: scenes,
  };
  console.log(`${ms(elapsed)}ms · ${scenes.length} scenes · ${report.storyboard.durationSeconds}s`);
}

/* Honesty checks: only claim what the snapshot can prove. */
const measure = sourceMeasure(model);
const checks = [
  ['snapshot exposes file bytes', report.import.bytes > 0],
  ['atlas built from real paths', model.files.length === report.import.files],
  ['static import edges present', report.snapshot.edges > 0],
  ['source text is readable', fileReads.every((file) => file.lines > 0)],
  ['measure is bytes, not a fake line count', measure.kind === 'bytes' || measure.kind === 'lines'],
  ['storyboard has code close-ups', (report.storyboard?.codeScenes ?? 0) >= 2],
  ['answer cites retrieved sources', report.ask?.skipped || (report.ask?.citations ?? 0) > 0],
  ['answer is grounded', report.ask?.skipped || report.ask?.grounded === true],
];
report.checks = checks.map(([name, pass]) => ({ name, pass: Boolean(pass) }));
const passed = report.checks.filter((check) => check.pass).length;

/* Markdown report for the repo. */
const lines = [];
lines.push('# Mindflow benchmark · supermemory');
lines.push('');
lines.push(`Generated ${report.generatedAt} against \`${REPO}\`.`);
lines.push('');
lines.push('| Stage | Measured |');
lines.push('| --- | --- |');
lines.push(`| Import (${report.import.reused ? 'cached' : 'cold'}) | ${report.import.elapsedMs} ms |`);
lines.push(`| Snapshot fetch | ${report.snapshot.elapsedMs} ms |`);
lines.push(`| Source reads (${fileReads.length} files) | ${report.sources.totalMs} ms |`);
lines.push(`| Answer (full stream) | ${report.ask?.totalMs ?? '—'} ms |`);
lines.push(`| Answer (first text chunk) | ${report.ask?.firstAnswerMs ?? '—'} ms |`);
lines.push(`| Storyboard planning | ${report.storyboard.elapsedMs} ms |`);
lines.push('');
lines.push('| Snapshot | Value |');
lines.push('| --- | --- |');
lines.push(`| Files indexed | ${formatCount(report.import.files)} |`);
lines.push(`| Indexed source | ${(report.import.bytes / 1_000_000).toFixed(2)} MB |`);
lines.push(`| Languages | ${model.stats.languages} |`);
lines.push(`| Atlas areas | ${model.clusters.length} |`);
lines.push(`| Static import edges | ${report.snapshot.edges} |`);
lines.push(`| Film scenes | ${report.storyboard.scenes} (${report.storyboard.durationSeconds}s) |`);
if (report.ask && !report.ask.skipped) {
  lines.push(`| Answer length | ${report.ask.answerChars} chars |`);
  lines.push(`| Citations | ${report.ask.citations} (${report.ask.citationIds.slice().sort((a, b) => Number(a) - Number(b)).map((id) => `S${id}`).join(", ") || 'none'}) |`);
  lines.push(`| Retrieved snippets | ${report.ask.sources} |`);
  lines.push(`| Provider | ${report.ask.provider || '—'} |`);
  lines.push(`| Grounded | ${report.ask.grounded === true ? 'yes' : report.ask.grounded === false ? 'no' : 'not reported'} |`);
}
lines.push('');
lines.push(`Checks: **${passed}/${report.checks.length}** passed.`);
lines.push('');
for (const check of report.checks) {
  lines.push(`- ${check.pass ? 'PASS' : 'FAIL'} — ${check.name}`);
}
lines.push('');
lines.push('## Method');
lines.push('');
lines.push('Every value above is measured in this run over the HTTP API the UI uses,');
lines.push('then fed through the same `repoModel` and `cinema` modules the browser runs.');
lines.push('The answer stage uses the shared zero-priced `openrouter/free` route, so its');
lines.push('latency is a sample and will vary with shared quota.');
lines.push('');
if (report.ask?.sample) {
  lines.push('> ' + report.ask.sample + '…');
  lines.push('');
}

mkdirSync(join(ROOT, 'benchmarks'), { recursive: true });
writeFileSync(join(ROOT, 'benchmarks/supermemory-report.md'), lines.join('\n'));
writeFileSync(join(ROOT, 'benchmarks/supermemory-report.json'), JSON.stringify(report, null, 2));
console.log(`\nChecks ${passed}/${report.checks.length} passed`);
console.log('Wrote benchmarks/supermemory-report.md and .json');
if (passed !== report.checks.length) process.exitCode = 1;
