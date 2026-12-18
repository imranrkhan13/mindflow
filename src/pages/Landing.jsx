import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  ChevronDown,
  Clock,
  ExternalLink,
  GitBranch,
  Github,
  GitPullRequest,
  GraduationCap,
  Layers3,
  Link as LinkIcon,
  Loader2,
  MessageSquare,
  Video,
  X,
} from "lucide-react";
import { getRecentProjects } from "../lib/api.js";
import { validateRepoUrl, repoSlug } from "../lib/repoUrl.js";
import "../landing.css";

const EXAMPLE_REPOS = [
  { label: "Flask", url: "https://github.com/pallets/flask" },
  { label: "Vite", url: "https://github.com/vitejs/vite" },
  { label: "React", url: "https://github.com/facebook/react" },
  { label: "Next.js", url: "https://github.com/vercel/next.js" },
  { label: "Tailwind CSS", url: "https://github.com/tailwindlabs/tailwindcss" },
];

const REPO_CHECKLIST = [
  ["Read", "Supported UTF-8 source, test, config and docs files at one pinned commit."],
  ["Trace", "Static Python and JS/TS imports, so answers can point at real connections."],
  ["Skip", "Dependencies, build output, lockfiles, binaries and credential files — listed readably."],
  ["Answer", "Only the closest excerpts go to the model, and citation IDs are validated against the snapshot."],
];

const STRIP = [
  { icon: GitBranch, label: "Static imports" },
  { icon: MessageSquare, label: "Cited answers" },
  { icon: BookOpen, label: "Proof-backed plans" },
  { icon: GitPullRequest, label: "PR review" },
  { icon: Video, label: "Activity films" },
];

const TOOLS = [
  {
    id: "tool-ask",
    icon: MessageSquare,
    tone: "#cf7a4a",
    label: "01 — Ask",
    title: "Cited answers + build plans",
    desc: "Ask how something works, or name a feature to build. Claims carry source IDs, and build questions open a proof-first plan with each step's path, line anchor, declarations and import wiring.",
  },
  {
    id: "tool-explain",
    icon: BookOpen,
    tone: "#6f9769",
    label: "02 — Explain",
    title: "Plain words, then technical depth",
    desc: "Explain any file in simple terms first, then the technical detail. Need another angle? Ask for a beginner-friendly analogy or the mistakes to watch for.",
  },
  {
    id: "tool-architecture",
    icon: Layers3,
    tone: "#d3a13f",
    label: "03 — Architecture",
    title: "Architecture from real imports",
    desc: "Trace static Python and JS/TS imports and API boundaries across the repository. Runtime behavior is only claimed where the code proves it.",
  },
  {
    id: "tool-interview",
    icon: GraduationCap,
    tone: "#7e70cc",
    label: "04 — Interview",
    title: "Interview prep that cites source",
    desc: "Get a 60-second project pitch, then beginner, intermediate and advanced questions with answers grounded in the files you imported.",
  },
  {
    id: "tool-pr",
    icon: GitPullRequest,
    tone: "#d96a55",
    label: "05 — PR review",
    title: "Pull request review",
    desc: "Paste a PR link for the same repository. MindFlow parses the diff, searches the pinned baseline, and cites existing source and changed lines. Shared GitHub rate limits may apply.",
  },
  {
    id: "tool-film",
    icon: Video,
    tone: "#322821",
    label: "06 — Film",
    title: "Films cut from your activity",
    desc: "One click turns your latest answer, PR review or opened file into a narrated film with real diagrams — rendered in the browser and exported as video, with no paid generation credits.",
  },
];

const HERO_MAP = {
  dirs: [
    { label: "server/", x: 16, y: 10 },
    { label: "web/", x: 74, y: 9 },
    { label: "shared/", x: 58, y: 93 },
  ],
  nodes: [
    { dir: "server", file: "app.py", x: 14, y: 42, tone: "is-main" },
    { dir: "server", file: "ask.py", x: 33, y: 24 },
    { dir: "server", file: "retrieval.py", x: 34, y: 62 },
    { dir: "web", file: "api.js", x: 58, y: 46, tone: "is-web" },
    { dir: "shared", file: "citations.py", x: 58, y: 80 },
    { dir: "web", file: "App.jsx", x: 74, y: 30, tone: "is-web" },
    { dir: "web", file: "Atlas.jsx", x: 84, y: 62, tone: "is-web" },
  ],
  solid: [
    [16, 10, 14, 42],
    [16, 10, 33, 24],
    [16, 10, 34, 62],
    [74, 9, 74, 30],
    [74, 9, 84, 62],
    [74, 9, 58, 46],
    [58, 93, 58, 80],
  ],
  imports: [
    [14, 42, 33, 24],
    [33, 24, 34, 62],
    [34, 62, 58, 80],
    [74, 30, 84, 62],
    [74, 30, 58, 46],
  ],
};

const MINI_MAP = {
  dirs: [
    { label: "server/", x: 20, y: 14 },
    { label: "web/", x: 88, y: 14 },
  ],
  nodes: [
    { file: "app.py", x: 17, y: 56, tone: "is-main" },
    { file: "ask.py", x: 44, y: 29 },
    { file: "retrieval.py", x: 44, y: 74 },
    { file: "App.jsx", x: 74, y: 45, tone: "is-web" },
    { file: "api.js", x: 74, y: 77, tone: "is-web" },
  ],
  solid: [
    [20, 14, 17, 56],
    [20, 14, 44, 29],
    [20, 14, 44, 74],
    [88, 14, 74, 45],
    [88, 14, 74, 77],
  ],
  imports: [
    [44, 29, 17, 56],
    [44, 74, 44, 29],
    [74, 45, 74, 77],
  ],
};

const STEPS = [
  {
    num: "01",
    title: "Pin & read",
    body: "Paste the repo root. MindFlow fetches the latest default-branch commit, reads supported source, tests, config and docs, and lists skipped deps, builds, lockfiles and credentials in Coverage.",
    href: "#boundaries",
    link: "See the honest boundaries",
    visual: "coverage",
  },
  {
    num: "02",
    title: "Map what's real",
    body: "The Repository Atlas draws real directories and files, with dashed edges only where static imports exist. Start here picks a five-stop reading tour from actual core files.",
    href: "#workspace",
    link: "Explore the workspace",
    visual: "atlas",
  },
  {
    num: "03",
    title: "Ask, plan, or film",
    body: "Questions return cited claims. Build questions open a proof-backed plan. Your latest answer, review or file can auto-cut into a narrated film with real diagrams.",
    href: "#import",
    link: "Try it with a repo",
    visual: "film",
  },
];

const BOUNDARIES = [
  "Public repositories only",
  "No code is executed",
  "Dependency, build, lockfile and credential files skipped and listed",
  "Citation IDs validated against the snapshot",
  "Answers can make mistakes — citations open exact lines",
  "Static imports only; no runtime claims",
  "Snapshots are disposable and expire after 7 days",
  "Shared free model capacity, with no paid fallback",
];

function Brand({ muted = false }) {
  return (
    <a
      href="#top"
      className={`mf-land-brand ${muted ? "is-muted" : ""}`}
      aria-label="MindFlow home"
    >
      <span className="mf-land-brand-mark" aria-hidden="true">
        <GitBranch size={15} />
      </span>
      <span>
        mindflow<small>/ code</small>
      </span>
    </a>
  );
}

function AtlasMap({ variant = "hero" }) {
  const map = variant === "mini" ? MINI_MAP : HERO_MAP;
  return (
    <div className={`mf-land-atlas is-${variant}`}>
      <div className="mf-land-map-stage">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {map.solid.map(([x1, y1, x2, y2], i) => (
            <line
              key={`s${i}`}
              className="mf-land-edge"
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
            />
          ))}
          {map.imports.map(([x1, y1, x2, y2], i) => (
            <line
              key={`i${i}`}
              className="mf-land-import"
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
            />
          ))}
        </svg>
        {map.dirs.map((dir) => (
          <span
            key={dir.label}
            className="mf-land-map-dir"
            style={{ left: `${dir.x}%`, top: `${dir.y}%` }}
          >
            {dir.label}
          </span>
        ))}
        {map.nodes.map((node) => (
          <span
            key={`${node.dir || ""}${node.file}`}
            className={`mf-land-map-node ${node.tone || ""}`}
            style={{ left: `${node.x}%`, top: `${node.y}%` }}
          >
            <i />
            {node.dir && <span className="mf-land-node-dir">{node.dir}/</span>}
            {node.file}
          </span>
        ))}
      </div>
    </div>
  );
}

function MapLegend() {
  return (
    <>
      <span>
        <i />
        directory
      </span>
      <span>
        <i className="is-dash" />
        static import
      </span>
    </>
  );
}

function MiniAtlasCard() {
  return (
    <div className="mf-land-art-map">
      <div className="mf-land-art-map-canvas">
        <AtlasMap variant="mini" />
      </div>
      <div className="mf-land-art-map-key">
        <MapLegend />
      </div>
    </div>
  );
}

function FilmScreen() {
  return (
    <div className="mf-land-filmscreen">
      <div className="mf-land-filmscreen-top">
        <span>RECENT QUESTION</span>
        <em>0:14</em>
      </div>
      <div className="mf-land-filmscreen-diagram">
        <span className="mf-land-fnode">
          Question
          <small>Where does…</small>
        </span>
        <span className="mf-land-farrow" aria-hidden="true">
          →
        </span>
        <span className="mf-land-fnode is-claim">
          Claim <b>S1</b>
        </span>
        <span className="mf-land-farrow" aria-hidden="true">
          →
        </span>
        <span className="mf-land-fnode">
          Source
          <small>app.py L42</small>
        </span>
      </div>
      <p className="mf-land-filmscreen-cap">
        The answer points back to two cited windows in your repo.
      </p>
    </div>
  );
}

function Transport() {
  return (
    <div className="mf-land-transport">
      <span className="mf-land-play" aria-hidden="true" />
      <div className="mf-land-track" aria-hidden="true">
        <i />
        <b />
      </div>
      <small>0:14 / 0:32</small>
    </div>
  );
}

function CoverageCard() {
  return (
    <div className="mf-land-cov">
      <div className="mf-land-cov-head">
        <span>Coverage</span>
        <em>12 files ready</em>
      </div>
      <div className="mf-land-cov-row">
        <Check size={10} />
        <code>src/App.jsx</code>
        <span>indexed</span>
      </div>
      <div className="mf-land-cov-row">
        <Check size={10} />
        <code>server/app.py</code>
        <span>indexed</span>
      </div>
      <div className="mf-land-cov-row is-skip">
        <X size={10} />
        <code>node_modules/</code>
        <span>skipped · dependency</span>
      </div>
      <div className="mf-land-cov-row is-skip">
        <X size={10} />
        <code>package-lock.json</code>
        <span>skipped · lockfile</span>
      </div>
      <p className="mf-land-cov-note">
        Skipped files stay listed, never silent.
      </p>
    </div>
  );
}

function FilmCardArt() {
  return (
    <div className="mf-land-art-film">
      <FilmScreen />
      <Transport />
    </div>
  );
}

function CodeSheet() {
  return (
    <div className="mf-land-art-code">
      <div className="mf-land-art-code-head">
        <span>
          <span className="mf-land-art-dot" />
          server/app.py
        </span>
        <b>S1</b>
      </div>
      <div className="mf-land-art-code-lines">
        <div>
          <i>42</i>
          <code>{"def ask_repo(repo, question):"}</code>
        </div>
        <div className="is-hl">
          <i>43</i>
          <code>{"    windows = search(repo, question)"}</code>
        </div>
        <div className="is-hl">
          <i>44</i>
          <code>{"    return cite(stream(windows))"}</code>
        </div>
        <div>
          <i>45</i>
          <code>{" "}</code>
        </div>
        <div>
          <i>46</i>
          <code>{"def cite(chunks):"}</code>
        </div>
      </div>
      <div className="mf-land-art-code-foot">
        <span className="mf-land-art-dot" />
        Every claim links back to the lines it came from
      </div>
    </div>
  );
}

function PlanSheet() {
  return (
    <div className="mf-land-art-plan">
      <div className="mf-land-art-plan-head">
        <GitBranch size={12} />
        <span>3-step build plan</span>
        <em>proof-backed</em>
      </div>
      <ol>
        <li>
          <b>1</b>
          <div>
            <code>server/app.py</code>
            <small>L42–68 · ask_repo() · imports retrieval.search</small>
          </div>
        </li>
        <li>
          <b>2</b>
          <div>
            <code>retrieval/search.py</code>
            <small>L18–44 · search_snapshot() · used by app.py</small>
          </div>
        </li>
        <li>
          <b>3</b>
          <div>
            <code>shared/citations.py</code>
            <small>L12–30 · cite() · validates source IDs</small>
          </div>
        </li>
      </ol>
    </div>
  );
}

function FeatureCard({ size = "lg", className = "", visual, title, body }) {
  return (
    <article className={`mf-land-feature is-${size} ${className}`}>
      <div className="mf-land-feature-art" aria-hidden="true">
        {visual}
      </div>
      <h3>{title}</h3>
      <p>{body}</p>
    </article>
  );
}

function HeroStage() {
  return (
    <div
      className="mf-land-stage"
      role="img"
      aria-label="Illustrative preview of the MindFlow workspace: a repository atlas of real directories and static imports, a cited answer with a code-backed build plan, an exact source excerpt, and an activity film cut from the latest question."
    >
      <span className="mf-land-peek p1" aria-hidden="true" />
      <span className="mf-land-peek p2" aria-hidden="true" />

      <div className="mf-land-stage-main">
        <div className="mf-land-window">
          <div className="mf-land-window-bar">
            <span className="mf-land-traffic" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
            <span className="mf-land-window-title">
              <span className="mf-land-window-mark" />
              mindflow / code
            </span>
            <span className="mf-land-window-pill">Illustrative preview</span>
          </div>
          <div className="mf-land-shot-body">
            <div className="mf-land-shot-atlas">
              <div className="mf-land-panel-head">
                <span className="mf-land-eyebrow">Repository Atlas</span>
                <span className="mf-land-seg">
                  <span className="active">Atlas</span>
                  <span>Answer map</span>
                </span>
              </div>
              <div className="mf-land-shot-map">
                <AtlasMap variant="hero" />
              </div>
              <div className="mf-land-map-key">
                <MapLegend />
                <em>pinned commit · 12 files · 8 static imports</em>
              </div>
            </div>

            <div className="mf-land-shot-chat">
              <div className="mf-land-panel-head">
                <span className="mf-land-eyebrow">Ask</span>
                <span className="mf-land-model-pill">openrouter/free</span>
              </div>
              <div className="mf-land-thread">
                <div className="mf-land-q">
                  Where does a request become a cited answer?
                </div>
                <p className="mf-land-a">
                  The request hits the repo handler, which searches pinned
                  source windows and sends only the closest excerpts to the
                  model.
                  <span className="mf-land-cite">S1</span> Claims keep their
                  source IDs before the answer streams.
                  <span className="mf-land-cite">S2</span>
                </p>
                <div className="mf-land-source-row">
                  <span className="mf-land-source-chip">
                    <b>S1</b>
                    <code>server/app.py</code>
                    <em>L42–68</em>
                  </span>
                  <span className="mf-land-source-chip">
                    <b>S2</b>
                    <code>shared/citations.py</code>
                    <em>L12–30</em>
                  </span>
                </div>
                <div className="mf-land-plan">
                  <div className="mf-land-plan-head">
                    <GitBranch size={12} />
                    <span>3-step build plan</span>
                    <em>proof-backed</em>
                  </div>
                  <ol>
                    <li>
                      <b>1</b>
                      <div>
                        <code>server/app.py</code>
                        <small>L42–68 · ask_repo() · imports retrieval.search</small>
                      </div>
                    </li>
                    <li>
                      <b>2</b>
                      <div>
                        <code>retrieval/search.py</code>
                        <small>L18–44 · search_snapshot() · used by app.py</small>
                      </div>
                    </li>
                  </ol>
                </div>
              </div>
              <div className="mf-land-composer">
                <span>Ask a follow-up…</span>
                <span aria-hidden="true">↑</span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="mf-land-stage-side">
        <div className="mf-land-shot-card mf-land-shot-film">
          <div className="mf-land-mini-bar">
            <span>Activity film</span>
            <em>auto-cut</em>
          </div>
          <div className="mf-land-shot-film-inner">
            <FilmScreen />
            <Transport />
          </div>
        </div>
        <div className="mf-land-shot-card mf-land-shot-source">
          <div className="mf-land-mini-bar">
            <span>
              <span className="mf-land-art-dot" />
              server/app.py
            </span>
            <em>S1</em>
          </div>
          <div className="mf-land-code-lines">
            <div>
              <span>42</span>
              <code>{"def ask_repo(repo, question):"}</code>
            </div>
            <div className="is-hl">
              <span>43</span>
              <code>{"    windows = search(repo, question)"}</code>
            </div>
            <div className="is-hl">
              <span>44</span>
              <code>{"    return cite(stream(windows))"}</code>
            </div>
          </div>
          <div className="mf-land-code-foot">
            Exact lines from the pinned commit
            <span>L42–44</span>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Landing({ onGithubImport, error, loading = false }) {
  const [githubUrl, setGithubUrl] = useState("");
  const [githubError, setGithubError] = useState("");
  const [recent, setRecent] = useState([]);
  const inputRef = useRef(null);

  useEffect(() => {
    getRecentProjects()
      .then((r) => setRecent(r.projects?.slice(0, 6) || []))
      .catch(() => {});
  }, []);

  const slug = useMemo(() => repoSlug(githubUrl), [githubUrl]);
  const validation = githubUrl ? validateRepoUrl(githubUrl) : "";
  const ready = Boolean(slug) && !validation;
  const helpMessage = githubError || validation;

  function handleGithubSubmit(e) {
    e?.preventDefault?.();
    if (loading) return;
    const problem = validateRepoUrl(githubUrl);
    if (problem) {
      setGithubError(problem);
      return;
    }
    setGithubError("");
    onGithubImport(githubUrl.trim());
  }

  function focusImport(url) {
    if (url) {
      setGithubUrl(url);
      setGithubError("");
    }
    const reduce = window.matchMedia?.(
      "(prefers-reduced-motion: reduce)",
    )?.matches;
    document.getElementById("import")?.scrollIntoView({
      behavior: reduce ? "auto" : "smooth",
      block: "center",
    });
    window.setTimeout(
      () => inputRef.current?.focus({ preventScroll: true }),
      reduce ? 0 : 420,
    );
  }

  return (
    <div className="mf-land" id="top">
      <header className="mf-land-header">
        <div className="mf-land-wrap mf-land-header-in">
          <Brand />
          <nav className="mf-land-nav" aria-label="Primary">
            <a href="#workspace">Workspace</a>
            <a href="#how">How it works</a>
            <a href="#boundaries">Limits</a>
          </nav>
          <div className="mf-land-header-actions">
            <a href="#import" className="mf-land-header-link">
              Try a repo
            </a>
            <a
              href="#how"
              className="mf-land-btn mf-land-btn-outline mf-land-btn-sm"
            >
              How it works
            </a>
            <a
              href="#import"
              className="mf-land-btn mf-land-btn-primary mf-land-btn-sm"
            >
              Import a repo
            </a>
          </div>
        </div>
      </header>

      <section className="mf-land-hero">
        <div className="mf-land-wrap">
          <div className="mf-land-hero-top">
            <div className="mf-land-hero-copy">
              <h1>See how any codebase fits together.</h1>
              <p className="mf-land-sub">
                Paste a public GitHub repository. MindFlow pins one commit,
                maps the real files and static imports, and answers with
                citations you can open.
              </p>

              <form
                id="import"
                className="mf-land-import mf-land-focus-target"
                onSubmit={handleGithubSubmit}
              >
                <label htmlFor="repo-url" className="mf-land-sr-only">
                  Public GitHub repository URL
                </label>
                <div
                  className={`mf-land-import-pill ${
                    helpMessage ? "has-error" : ""
                  }`}
                >
                  <Github size={16} aria-hidden="true" />
                  <input
                    ref={inputRef}
                    id="repo-url"
                    value={githubUrl}
                    onChange={(e) => {
                      setGithubUrl(e.target.value);
                      if (githubError) setGithubError("");
                    }}
                    placeholder="https://github.com/owner/repo"
                    aria-invalid={Boolean(helpMessage)}
                    aria-describedby="repo-url-help"
                    spellCheck={false}
                    autoComplete="off"
                    disabled={loading}
                  />
                  {ready && !loading && (
                    <Check
                      size={15}
                      className="mf-land-import-ok"
                      aria-hidden="true"
                    />
                  )}
                  <button
                    type="submit"
                    disabled={loading || !ready}
                    className="mf-land-btn mf-land-btn-primary"
                  >
                    {loading ? (
                      <>
                        <Loader2 size={15} className="mf-land-spin" />
                        Reading
                      </>
                    ) : (
                      "Import"
                    )}
                  </button>
                </div>
                <p
                  id="repo-url-help"
                  aria-live="polite"
                  className={`mf-land-help ${
                    helpMessage ? "is-error" : ready ? "is-ready" : ""
                  }`}
                >
                  {helpMessage ? (
                    <>
                      <X size={13} aria-hidden="true" />
                      <span>{helpMessage}</span>
                    </>
                  ) : ready ? (
                    <>
                      <Check size={13} aria-hidden="true" />
                      <span>
                        Ready to read <code>{slug}</code> at its default
                        branch's latest commit
                      </span>
                    </>
                  ) : (
                    <span>
                      Public repos only · default branch's latest commit · no
                      code executed
                    </span>
                  )}
                </p>

                {error && (
                  <div className="mf-land-alert" role="alert">
                    {error}
                  </div>
                )}

                <div className="mf-land-try">
                  <span>Try</span>
                  {EXAMPLE_REPOS.map((repo) => (
                    <button
                      key={repo.label}
                      type="button"
                      disabled={loading}
                      aria-pressed={repo.url === githubUrl.trim()}
                      onClick={() => {
                        setGithubUrl(repo.url);
                        setGithubError("");
                      }}
                      className="mf-land-cat"
                    >
                      {repo.label}
                    </button>
                  ))}
                </div>

                <details className="mf-land-more">
                  <summary>
                    <span>What gets read before you ask?</span>
                    <ChevronDown size={13} aria-hidden="true" />
                  </summary>
                  <ul>
                    {REPO_CHECKLIST.map(([verb, detail]) => (
                      <li key={verb}>
                        <b>{verb}</b>
                        <span>{detail}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              </form>
            </div>

            <a className="mf-land-promo" href="#tool-film">
              <span className="mf-land-promo-art" aria-hidden="true">
                <Video size={24} />
              </span>
              <span className="mf-land-promo-copy">
                <span>New · Video tab</span>
                <strong>Activity films, cut from your own work</strong>
              </span>
              <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </div>

          <HeroStage />
        </div>
      </section>

      <section className="mf-land-strip">
        <div className="mf-land-wrap mf-land-rails mf-land-strip-in">
          {STRIP.map(({ icon: Icon, label }) => (
            <span key={label} className="mf-land-strip-item">
              <Icon size={15} aria-hidden="true" />
              {label}
            </span>
          ))}
        </div>
      </section>

      <section className="mf-land-band" id="workspace">
        <div className="mf-land-wrap mf-land-rails mf-land-band-in">
          <div className="mf-land-sec-head">
            <h2 className="mf-land-h2">
              <span className="mf-land-h2-line">Meet the workspace.</span>
              <span className="is-muted">
                Ask, map, learn, and film — from one commit.
              </span>
            </h2>
            <div className="mf-land-sec-actions">
              <button
                type="button"
                className="mf-land-btn mf-land-btn-primary"
                onClick={() => focusImport()}
              >
                Import a repo
              </button>
              <a href="#how" className="mf-land-btn mf-land-btn-outline">
                See how it works
              </a>
            </div>
          </div>

          <div className="mf-land-bots">
            {TOOLS.map(({ id, icon: Icon, tone, label, title, desc }) => (
              <article key={id} id={id} className="mf-land-bot">
                <div className="mf-land-bot-art" aria-hidden="true">
                  <div
                    className="mf-land-bot-tile"
                    style={{ "--tone": tone }}
                  >
                    <span className="mf-land-bot-dot d1" />
                    <span className="mf-land-bot-dot d2" />
                    <span className="mf-land-bot-dot d3" />
                    <Icon size={42} strokeWidth={1.7} />
                  </div>
                </div>
                <div className="mf-land-bot-copy">
                  <span className="mf-land-bot-label">{label}</span>
                  <h3>{title}</h3>
                  <p>{desc}</p>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="mf-land-band" id="proof">
        <div className="mf-land-wrap mf-land-rails mf-land-band-in">
          <h2 className="mf-land-h2 mf-land-features-title">
            Built to show its work
          </h2>
          <div className="mf-land-feature-grid">
            <FeatureCard
              size="lg"
              visual={<CodeSheet />}
              title="Answers open exact lines"
              body="Every answer carries source IDs that open the exact window in the pinned commit. Click a citation and read the lines behind the claim."
            />
            <FeatureCard
              size="lg"
              visual={<PlanSheet />}
              title="Plans before prose"
              body="For build questions, each step names its path, line anchor, declarations and import wiring before the written blueprint starts."
            />
            <FeatureCard
              size="sm"
              visual={<MiniAtlasCard />}
              title="Static imports, not guesses"
              body="The Atlas shows real directories, files and static Python/JS imports. Runtime behavior is never inferred from an edge."
            />
            <FeatureCard
              size="sm"
              visual={<FilmCardArt />}
              title="Films cut from your activity"
              body="Your latest question, review or opened file becomes a short narrated film with real diagrams, rendered in the browser."
            />
            <FeatureCard
              size="sm"
              visual={<CoverageCard />}
              title="Coverage lists what was skipped"
              body="Dependencies, builds, lockfiles and credential files stay visible and listed — never silently dropped."
            />
          </div>
        </div>
      </section>

      <section className="mf-land-band" id="how">
        <div className="mf-land-wrap mf-land-rails mf-land-band-in mf-land-how-grid">
          <div className="mf-land-how-intro">
            <h2 className="mf-land-h2">
              <span className="is-muted">From a public repo URL,</span>{" "}
              MindFlow maps the code and shows its work.
            </h2>
          </div>
          <div className="mf-land-steps">
            {STEPS.map((step, index) => (
              <div
                key={step.num}
                className={`mf-land-step ${
                  index % 2 ? "is-reversed" : ""
                }`}
              >
                <div className="mf-land-step-copy">
                  <span className="num">{step.num}</span>
                  <h3>{step.title}</h3>
                  <p>{step.body}</p>
                  <a href={step.href} className="mf-land-text-link">
                    {step.link}
                    <ArrowRight size={13} aria-hidden="true" />
                  </a>
                </div>
                <div className="mf-land-step-art" aria-hidden="true">
                  {step.visual === "coverage" && <CoverageCard />}
                  {step.visual === "atlas" && <MiniAtlasCard />}
                  {step.visual === "film" && <FilmCardArt />}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mf-land-band" id="boundaries">
        <div className="mf-land-wrap mf-land-rails mf-land-band-in mf-land-bound-grid">
          <div className="mf-land-bound-left">
            <h2 className="mf-land-h2 mf-land-h2-muted">
              Honest boundaries,
              <br />
              built in from the start
            </h2>
            <div className="mf-land-seals">
              <span className="mf-land-seal">
                <span className="mf-land-seal-icon">
                  <GitBranch size={16} />
                </span>
                <span>
                  <small>Pinned</small>
                  <b>one commit</b>
                </span>
              </span>
              <span className="mf-land-seal">
                <span className="mf-land-seal-icon">
                  <Check size={16} />
                </span>
                <span>
                  <small>Cited</small>
                  <b>validated IDs</b>
                </span>
              </span>
              <span className="mf-land-seal">
                <span className="mf-land-seal-icon">
                  <Clock size={16} />
                </span>
                <span>
                  <small>Disposable</small>
                  <b>7-day snapshots</b>
                </span>
              </span>
            </div>
          </div>
          <ul className="mf-land-bound-list">
            {BOUNDARIES.map((item) => (
              <li key={item}>
                <Check size={13} aria-hidden="true" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {recent.length > 0 && (
        <section className="mf-land-band" id="recent">
          <div className="mf-land-wrap mf-land-rails mf-land-band-in">
            <div className="mf-land-recent-head">
              <h2 className="mf-land-h2">Recently mapped</h2>
              <span className="mf-land-recent-count">
                [ {String(recent.length).padStart(2, "0")} ]
              </span>
            </div>
            <div className="mf-land-recent-list">
              {recent.map((project) => {
                const name = (project.filename || "Repository").replace(
                  " (GitHub)",
                  "",
                );
                return (
                  <a
                    key={project.id}
                    href={`/share/${project.id}`}
                    className="mf-land-recent-row"
                  >
                    <span className="mf-land-recent-date">
                      {new Date(project.created_at)
                        .toLocaleDateString(undefined, {
                          month: "2-digit",
                          day: "2-digit",
                        })
                        .replace("/", ".")}
                    </span>
                    <span className="mf-land-recent-icon" aria-hidden="true">
                      {project.source_url ? (
                        <Github size={14} />
                      ) : (
                        <LinkIcon size={14} />
                      )}
                    </span>
                    <strong>{name}</strong>
                    <span className="mf-land-recent-kind">
                      {project.source_url ? "Repository snapshot" : "Document"}
                    </span>
                    <ExternalLink size={13} aria-hidden="true" />
                  </a>
                );
              })}
            </div>
          </div>
        </section>
      )}

      <section className="mf-land-band mf-land-cta-band">
        <div className="mf-land-wrap mf-land-rails mf-land-band-in mf-land-cta">
          <h2 className="mf-land-h2 mf-land-cta-title">
            <span className="is-muted">Stop guessing.</span>
            <br />
            Start reading the source.
          </h2>
          <div className="mf-land-cta-actions">
            <button
              type="button"
              className="mf-land-btn mf-land-btn-primary mf-land-btn-lg"
              onClick={() => focusImport()}
            >
              Import a repo
            </button>
            <button
              type="button"
              className="mf-land-btn mf-land-btn-outline mf-land-btn-lg"
              onClick={() => focusImport(EXAMPLE_REPOS[0].url)}
            >
              Try Flask
            </button>
          </div>
        </div>
      </section>

      <footer className="mf-land-footer">
        <div className="mf-land-wrap mf-land-rails mf-land-footer-in">
          <div className="mf-land-footer-brand">
            <Brand muted />
          </div>
          <div className="mf-land-footer-cols">
            <div>
              <h4>Workspace</h4>
              <a href="#tool-ask">Ask</a>
              <a href="#tool-explain">Explain</a>
              <a href="#tool-architecture">Architecture</a>
              <a href="#tool-interview">Interview prep</a>
              <a href="#tool-pr">PR review</a>
              <a href="#tool-film">Activity films</a>
            </div>
            <div>
              <h4>How it works</h4>
              <a href="#how">Pin &amp; read</a>
              <a href="#how">Map what's real</a>
              <a href="#how">Ask, plan, or film</a>
              <a href="#proof">Proof before prose</a>
            </div>
            <div>
              <h4>Limits</h4>
              <a href="#boundaries">Public repositories</a>
              <a href="#boundaries">No code executed</a>
              <a href="#boundaries">Static imports only</a>
              <a href="#boundaries">Disposable snapshots</a>
              <a href="#boundaries">No paid fallback</a>
            </div>
            <div>
              <h4>Try a repo</h4>
              {EXAMPLE_REPOS.slice(0, 4).map((repo) => (
                <button
                  key={repo.label}
                  type="button"
                  className="mf-land-footer-link"
                  onClick={() => focusImport(repo.url)}
                >
                  {repo.label}
                </button>
              ))}
            </div>
          </div>
          <div className="mf-land-footer-base">
            <span>© 2026 MindFlow / code</span>
            <span>Source-grounded, not source-inventing.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
