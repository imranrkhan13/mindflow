/**
 * A small, honest model of an imported repository.
 *
 * Everything here is derived from the snapshot the backend already returned:
 * file paths, line counts, byte sizes and file languages. It never claims to
 * know runtime behaviour. Import edges are used only when the backend actually
 * returns them; otherwise the atlas shows directory structure, which is what a
 * path list proves.
 */

export const LANGUAGE_META = {
  py: { name: 'Python', color: '#4b8bbe' },
  pyi: { name: 'Python', color: '#4b8bbe' },
  js: { name: 'JavaScript', color: '#e5b93c' },
  jsx: { name: 'JavaScript', color: '#e5b93c' },
  mjs: { name: 'JavaScript', color: '#e5b93c' },
  cjs: { name: 'JavaScript', color: '#e5b93c' },
  ts: { name: 'TypeScript', color: '#3d7dc7' },
  tsx: { name: 'TypeScript', color: '#3d7dc7' },
  go: { name: 'Go', color: '#4fb3c4' },
  rs: { name: 'Rust', color: '#c07a52' },
  java: { name: 'Java', color: '#b0724c' },
  kt: { name: 'Kotlin', color: '#9b6bc4' },
  rb: { name: 'Ruby', color: '#b23b3b' },
  php: { name: 'PHP', color: '#7c7cb8' },
  c: { name: 'C', color: '#6f86a6' },
  h: { name: 'C', color: '#6f86a6' },
  cpp: { name: 'C++', color: '#5b7fa8' },
  hpp: { name: 'C++', color: '#5b7fa8' },
  cs: { name: 'C#', color: '#6d9b6a' },
  swift: { name: 'Swift', color: '#d07a4a' },
  vue: { name: 'Vue', color: '#41a37a' },
  svelte: { name: 'Svelte', color: '#d05a3c' },
  html: { name: 'HTML', color: '#c86a49' },
  css: { name: 'CSS', color: '#9b6bb0' },
  scss: { name: 'CSS', color: '#9b6bb0' },
  sql: { name: 'SQL', color: '#a08a5e' },
  sh: { name: 'Shell', color: '#7c9a62' },
  bash: { name: 'Shell', color: '#7c9a62' },
  yml: { name: 'Config', color: '#9a8b78' },
  yaml: { name: 'Config', color: '#9a8b78' },
  toml: { name: 'Config', color: '#9a8b78' },
  json: { name: 'Config', color: '#9a8b78' },
  md: { name: 'Docs', color: '#a99480' },
  mdx: { name: 'Docs', color: '#a99480' },
  txt: { name: 'Text', color: '#a99480' },
  dockerfile: { name: 'Docker', color: '#5f89a8' },
  tf: { name: 'Terraform', color: '#8a74b8' },
  graphql: { name: 'GraphQL', color: '#c05a8a' },
  proto: { name: 'Proto', color: '#8a9a6a' },
};

export function languageOf(path = '') {
  const name = path.split('/').pop()?.toLowerCase() || '';
  if (name === 'dockerfile') return 'dockerfile';
  const ext = name.includes('.') ? name.split('.').pop() : '';
  return ext || 'text';
}

export function languageMeta(path) {
  const ext = languageOf(path);
  return LANGUAGE_META[ext] || { name: ext ? ext.toUpperCase() : 'Text', color: '#a08d78' };
}

export function fileKind(path = '') {
  const lower = path.toLowerCase();
  const name = lower.split('/').pop() || '';
  if (/(^|\/)(tests?|__tests__|spec|testing)\//.test(lower) || /\.(test|spec)\.[a-z]+$/.test(lower)) return 'test';
  if (/(^|\/)(docs?|documentation)\//.test(lower) || /\.(md|mdx|rst)$/.test(lower) || name === 'readme.md') return 'docs';
  if (/\.(yml|yaml|toml|ini|cfg|conf)$/.test(lower) || /(^|\/)(package\.json|pyproject\.toml|cargo\.toml|go\.mod|makefile|dockerfile|\.env\.example)$/.test(lower)) return 'config';
  if (/(^|\/)(examples?|samples?|demos?)\//.test(lower)) return 'example';
  if (/(^|\/)(scripts?|bin|tools?)\//.test(lower)) return 'script';
  if (/(^|\/)(apps?|web|ui|frontend|client)\//.test(lower)) return 'app';
  if (/(^|\/)(packages?|libs?|lib|src|core|internal)\//.test(lower)) return 'core';
  return 'code';
}

const KIND_LABEL = {
  test: 'test',
  docs: 'docs',
  config: 'config',
  example: 'example',
  script: 'script',
  app: 'app',
  core: 'core',
  code: 'source',
};

const KIND_COLOR = {
  test: '#7f9a63',
  docs: '#a99480',
  config: '#9a8b78',
  example: '#b08a68',
  script: '#8a9a6a',
  app: '#b5673f',
  core: '#8b5034',
  code: '#a87a52',
};

export function kindLabel(kind) {
  return KIND_LABEL[kind] || 'source';
}

export function kindColor(kind) {
  return KIND_COLOR[kind] || '#a87a52';
}

export function formatCount(value) {
  const n = Number(value) || 0;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}k`;
  return String(n);
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)} GB`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)} MB`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)} KB`;
  return `${n} B`;
}

/* Old snapshots can carry byte counts without line counts. Weighting a file by
   its real bytes keeps the atlas and tour honest instead of ranking every file
   as empty. */
export function fileWeight(file) {
  const lines = Number(file?.lines) || 0;
  if (lines > 0) return lines;
  return Math.max(1, (Number(file?.bytes) || 0) / 34);
}

export function fileMeasure(file) {
  const lines = Number(file?.lines) || 0;
  if (lines > 0) return `${formatCount(lines)} lines`;
  return formatBytes(file?.bytes);
}

/* The headline size metric for a snapshot. When the backend has line counts we
   use them; when it only has bytes we say "indexed source" rather than printing
   a misleading zero. */
export function sourceMeasure(stats) {
  if (stats?.lines > 0) {
    return { formatted: formatCount(stats.lines), label: 'lines of code', kind: 'lines' };
  }
  return { formatted: formatBytes(stats?.bytes), label: 'indexed source', kind: 'bytes' };
}

/* ── Directory clusters ──────────────────────────────────────────────────
   A cluster is the first one or two path segments. Two segments matter for
   monorepos: `packages/agent-framework` and `packages/memory-graph` are far more
   useful as separate neighbourhoods than one giant `packages` blob. */
const TWO_SEGMENT_ROOTS = new Set(['packages', 'apps', 'services', 'libs', 'crates', 'modules', 'plugins', 'examples', 'integrations']);

export function clusterOf(path = '') {
  const parts = path.split('/').filter(Boolean);
  if (parts.length <= 1) return '(root)';
  const first = parts[0];
  if (first.startsWith('.')) return '(root)';
  if (TWO_SEGMENT_ROOTS.has(first) && parts.length > 2) return `${first}/${parts[1]}`;
  return first;
}

function buildClusters(files) {
  const map = new Map();
  for (const file of files) {
    const id = clusterOf(file.path);
    if (!map.has(id)) {
      map.set(id, { id, files: [], lines: 0, bytes: 0, kinds: {}, languages: {} });
    }
    const cluster = map.get(id);
    cluster.files.push(file);
    cluster.lines += Number(file.lines) || 0;
    cluster.bytes += Number(file.bytes) || 0;
    const kind = fileKind(file.path);
    cluster.kinds[kind] = (cluster.kinds[kind] || 0) + 1;
    const lang = languageMeta(file.path).name;
    cluster.languages[lang] = (cluster.languages[lang] || 0) + 1;
  }
  return [...map.values()]
    .map((cluster) => {
      const topLanguage = Object.entries(cluster.languages).sort((a, b) => b[1] - a[1])[0]?.[0] || 'Text';
      const dominant = cluster.files.reduce((best, file) => {
        const meta = languageMeta(file.path);
        return meta.name === topLanguage ? meta : best;
      }, languageMeta(topLanguage === 'Text' ? 'txt' : 'js'));
      const entry = cluster.files.find((f) => fileKind(f.path) === 'core' || f.path === `${cluster.id}/index.ts` || f.path === `${cluster.id}/index.js`);
      return {
        ...cluster,
        label: cluster.id === '(root)' ? 'repository root' : cluster.id,
        shortLabel: cluster.id === '(root)' ? 'root' : cluster.id.split('/').pop(),
        color: dominant?.color || '#a87a52',
        language: topLanguage,
        topFiles: [...cluster.files].sort((a, b) => fileWeight(b) - fileWeight(a)).slice(0, 6),
        entry: entry?.path || cluster.files[0]?.path || '',
        kind: Object.entries(cluster.kinds).sort((a, b) => b[1] - a[1])[0]?.[0] || 'code',
      };
    })
    .sort((a, b) => b.files.length - a.files.length);
}

/* ── Entry points and tour stops ───────────────────────────────────────── */
const ENTRY_PATTERNS = [
  /(^|\/)(readme|readme\.md)$/i,
  /(^|\/)(main|app|index|server|cli|program|bootstrap|start)\.(py|js|jsx|ts|tsx|go|rs|java|rb|php)$/i,
  /(^|\/)(manage\.py|__main__\.py|wsgi\.py|asgi\.py)$/i,
  /(^|\/)(package\.json|pyproject\.toml|cargo\.toml|go\.mod|setup\.py|requirements\.txt)$/i,
  /(^|\/)(dockerfile|compose\.ya?ml|makefile)$/i,
];

function entryScore(path) {
  for (let i = 0; i < ENTRY_PATTERNS.length; i++) {
    if (ENTRY_PATTERNS[i].test(path)) return 100 - i * 8;
  }
  return 0;
}

export function pickTour(files, limit = 5) {
  const ranked = [...files]
    .map((file) => {
      const kind = fileKind(file.path);
      const name = file.path.split('/').pop()?.toLowerCase() || '';
      const depth = file.path.split('/').length;
      let score = entryScore(file.path) * 0.65;
      if (kind === 'core') score += 32;
      if (kind === 'app') score += 27;
      if (kind === 'script') score += 8;
      if (kind === 'docs') score += 6;
      if (kind === 'config') score += 4;
      if (kind === 'example') score += 2;
      if (kind === 'test') score -= 16;
      if (/\/src\//.test(file.path)) score += 24;
      if (/(^|\/)(main|app|index|server|cli|program|bootstrap|start)\.[a-z]+$/i.test(file.path)) score += 26;
      score += Math.min(30, Math.log10((Number(file.bytes) || 1) + 1) * 6);
      score -= Math.max(0, depth - 4) * 2.2;
      if (file.path === 'README.md') score += 58;
      if (/readme/i.test(name) && depth > 1) score -= 32;
      if (/(^|\/)(requirements|poetry\.lock|package-lock|yarn\.lock|pnpm-lock)[^/]*$/i.test(file.path)) score -= 26;
      if (/(^|\/)(test|tests|__tests__)\//.test(file.path) && /readme/i.test(name)) score -= 34;
      if (/(^|\/)(\.github|\.gitlab|\.vscode|node_modules|dist|build|vendor)\//.test(file.path)) score -= 90;
      return { file, score, kind, depth };
    })
    .sort((a, b) => b.score - a.score);

  const chosen = [];
  const seenClusters = new Set();
  const seenNames = new Set();
  const add = (item) => {
    chosen.push(item);
    seenClusters.add(clusterOf(item.file.path));
    seenNames.add(item.file.path.split('/').pop()?.toLowerCase() || '');
  };

  // First pass: one strong file per area, so the tour is a tour and not five
  // variations of the same package.
  for (const item of ranked) {
    if (chosen.length >= limit) break;
    const cluster = clusterOf(item.file.path);
    if (seenClusters.has(cluster)) continue;
    const name = item.file.path.split('/').pop()?.toLowerCase() || '';
    if (seenNames.has(name) && /readme|index|package|requirements/.test(name)) continue;
    add(item);
  }
  for (const item of ranked) {
    if (chosen.length >= limit) break;
    if (chosen.some((existing) => existing.file.path === item.file.path)) continue;
    add(item);
  }
  return chosen.map(({ file, kind }) => ({ ...file, kind }));
}

const ROLE_BY_KIND = {
  docs: 'reads the project in plain language',
  config: 'declares the project and its dependencies',
  test: 'locks expected behaviour in place',
  core: 'holds the core implementation',
  app: 'composes the user-facing application',
  script: 'automates a repeatable task',
  example: 'shows the intended usage',
  code: 'participates in the implementation',
};

export function roleFor(file) {
  const kind = fileKind(file.path);
  const name = file.path.split('/').pop() || '';
  if (/^readme/i.test(name)) return 'the front door of the repository';
  if (/^(package\.json|pyproject\.toml|cargo\.toml|go\.mod)$/i.test(name)) return 'defines how the project is built and shipped';
  if (/^(dockerfile|compose\.ya?ml)$/i.test(name)) return 'packages the project to run the same way everywhere';
  if (/(^|\/)__main__\.py$/.test(file.path)) return 'starts the program when run directly';
  return ROLE_BY_KIND[kind] || 'participates in the implementation';
}

/* ── Prompt focus ──────────────────────────────────────────────────────── */
const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'with', 'about', 'how', 'does', 'this', 'that', 'repo', 'repository', 'project', 'make', 'video', 'movie', 'clip', 'cinematic', 'please', 'show', 'me', 'explain', 'walk', 'through']);

function words(value = '') {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9/_.-]+/g, ' ')
    .split(/\s+/)
    .filter((word) => word.length > 2 && !STOP.has(word));
}

export function pickFilesForPrompt(files, prompt = '', limit = 4) {
  const terms = words(prompt);
  if (!terms.length) return [];
  return [...files]
    .map((file) => {
      const path = file.path.toLowerCase();
      const name = path.split('/').pop() || '';
      let score = 0;
      for (const term of terms) {
        if (path.includes(term)) score += 12;
        if (name.includes(term)) score += 9;
        if (name === term || name.startsWith(`${term}.`)) score += 8;
      }
      // A README that mentions the term is often the best explanation.
      if (/readme|docs?\//.test(path) && score > 0) score += 4;
      score += Math.min(6, Math.log10((file.lines || 1) + 1) * 2);
      return { file, score };
    })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((item) => item.file);
}

/* ── The whole model ───────────────────────────────────────────────────── */
export function buildRepoModel(project) {
  const files = [...(project?.files || [])];
  const totalLines = files.reduce((sum, file) => sum + (Number(file.lines) || 0), 0);
  const totalBytes = files.reduce((sum, file) => sum + (Number(file.bytes) || 0), 0);
  const languageTotals = new Map();
  const kindTotals = new Map();
  for (const file of files) {
    const meta = languageMeta(file.path);
    const current = languageTotals.get(meta.name) || { name: meta.name, color: meta.color, files: 0, lines: 0, bytes: 0 };
    current.files += 1;
    current.lines += Number(file.lines) || 0;
    current.bytes += Number(file.bytes) || 0;
    languageTotals.set(meta.name, current);
    const kind = fileKind(file.path);
    kindTotals.set(kind, (kindTotals.get(kind) || 0) + 1);
  }
  const languages = [...languageTotals.values()].sort((a, b) => b.files - a.files);
  const clusters = buildClusters(files);
  const tour = pickTour(files, 5);
  const tests = files.filter((file) => fileKind(file.path) === 'test');
  const docs = files.filter((file) => fileKind(file.path) === 'docs');
  const code = files.filter((file) => ['core', 'app', 'code', 'script'].includes(fileKind(file.path)));
  const largest = [...files].sort((a, b) => fileWeight(b) - fileWeight(a)).slice(0, 8);
  const repository = project?.repository || project?.filename || 'this repository';
  const owner = repository.includes('/') ? repository.split('/')[0] : '';
  const repoName = repository.includes('/') ? repository.split('/').slice(1).join('/') : repository;

  // Real import edges are used when the backend exposes them. The summary
  // endpoint currently does not, so this may stay empty; the atlas then labels
  // itself as directory structure instead of pretending to show imports.
  const importEdges = [];
  const nodeEdges = project?.graph?.edges || project?.edges || [];
  for (const edge of nodeEdges) {
    if (!edge) continue;
    const source = typeof edge.source === 'string' ? edge.source : '';
    const target = typeof edge.target === 'string' ? edge.target : '';
    if (source && target) importEdges.push({ source, target, line: edge.line || 0, kind: edge.kind || 'import' });
  }

  // Aggregate real static imports between areas. Individual file edges are too
  // dense for an overview; area-to-area weight is the honest summary.
  const linkCounts = new Map();
  for (const edge of importEdges) {
    const from = clusterOf(edge.source);
    const to = clusterOf(edge.target);
    if (!from || !to || from === to) continue;
    const key = `${from}→${to}`;
    const current = linkCounts.get(key) || { from, to, count: 0 };
    current.count += 1;
    linkCounts.set(key, current);
  }
  const clusterLinks = [...linkCounts.values()].sort((a, b) => b.count - a.count).slice(0, 24);

  const measure = sourceMeasure({ lines: totalLines, bytes: totalBytes });

  return {
    repository,
    owner,
    repoName,
    sha: project?.sha || '',
    url: project?.url || '',
    files,
    stats: {
      files: files.length,
      lines: totalLines,
      bytes: totalBytes,
      languages: languages.length,
      tests: tests.length,
      docs: docs.length,
      code: code.length,
      clusters: clusters.length,
      imports: importEdges.length,
      hasLines: totalLines > 0,
      measure,
      coverage: project?.coverage || {},
    },
    languages,
    kinds: [...kindTotals.entries()].map(([kind, count]) => ({ kind, count, label: kindLabel(kind), color: kindColor(kind) })).sort((a, b) => b.count - a.count),
    clusters,
    clusterLinks,
    tour,
    largest,
    tests,
    docs,
    importEdges,
    hasImportEdges: importEdges.length > 0,
  };
}

/* ── Atlas geometry ───────────────────────────────────────────────────────
   Deterministic positions so the layout does not jump between renders. */
export function buildAtlasLayout(model, width = 1200, height = 800) {
  const clusters = model.clusters.slice(0, 26);
  const golden = Math.PI * (3 - Math.sqrt(5));
  const cx = width / 2;
  const cy = height / 2;
  const maxFiles = Math.max(1, ...clusters.map((c) => c.files.length));
  const placed = clusters.map((cluster, i) => {
    const ring = Math.sqrt((i + 0.65) / clusters.length);
    const angle = i * golden - Math.PI / 2;
    const radius = Math.min(width, height) * 0.37 * ring;
    const size = 14 + 34 * Math.sqrt(cluster.files.length / maxFiles);
    return {
      ...cluster,
      x: cx + Math.cos(angle) * radius * 1.15,
      y: cy + Math.sin(angle) * radius * 0.86,
      angle,
      ring,
      size,
      filePoints: cluster.files.slice(0, 18).map((file, j) => {
        const fileAngle = angle + (j / Math.max(1, Math.min(cluster.files.length, 18))) * Math.PI * 2;
        const fileRadius = size + 8 + (j % 3) * 5;
        return {
          ...file,
          x: cx + Math.cos(angle) * radius * 1.15 + Math.cos(fileAngle) * fileRadius,
          y: cy + Math.sin(angle) * radius * 0.86 + Math.sin(fileAngle) * fileRadius,
          r: (Number(file.lines) || 0) > 400 ? 2.4 : (Number(file.lines) || 0) > 120 ? 1.8 : 1.2,
        };
      }),
    };
  });
  return { width, height, clusters: placed, center: { x: cx, y: cy } };
}
