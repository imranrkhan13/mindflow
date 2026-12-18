import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence, MotionConfig } from "framer-motion";
import {
  ArrowRight,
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
  ShieldCheck,
  Video,
  X,
} from "lucide-react";
import AmbientGraph from "../components/AmbientGraph.jsx";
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

/* What the importer actually does once a repository is accepted. Shown before
   the first question so the reader knows what the answer is built from. */
const REPO_CHECKLIST = [
  [
    "Read",
    "Supported UTF-8 source, test, config and docs files at one pinned commit.",
  ],
  [
    "Trace",
    "Static Python and JS/TS imports, so answers can point at real connections.",
  ],
  [
    "Skip",
    "Dependencies, build output, lockfiles, binaries and credential files — listed readably.",
  ],
  [
    "Answer",
    "Only the closest excerpts go to the model, and citation IDs are validated against the snapshot.",
  ],
];

const TOOLS = [
  {
    icon: MessageSquare,
    tag: "01 — Ask",
    title: "Cited answers + build plans",
    desc: "Ask how something works, or name a feature to build. Claims carry source IDs, and build questions open a proof-first plan with each step's path, line anchor, declarations and import wiring.",
    chips: ["Source windows", "Line anchors", "Import wiring"],
  },
  {
    icon: BookOpen,
    tag: "02 — Explain",
    title: "Plain words, then technical depth",
    desc: "Explain any file in simple terms first, then the technical detail. Need another angle? Ask for a beginner-friendly analogy or the mistakes to watch for.",
    chips: ["Simple + technical", "Analogy", "Mistakes"],
  },
  {
    icon: Layers3,
    tag: "03 — Architecture",
    title: "Architecture from real imports",
    desc: "Trace static Python and JS/TS imports and API boundaries across the repository. Runtime behavior is only claimed where the code proves it.",
    chips: ["Static imports", "Boundaries", "No runtime guesses"],
  },
  {
    icon: GraduationCap,
    tag: "04 — Interview",
    title: "Interview prep that cites source",
    desc: "Get a 60-second project pitch, then beginner, intermediate and advanced questions with answers grounded in the files you imported.",
    chips: ["60-second pitch", "Three tiers", "Evidence-backed"],
  },
  {
    icon: GitPullRequest,
    tag: "05 — PR review",
    title: "Pull request review",
    desc: "Paste a PR link for the same repository. MindFlow parses the diff, searches the pinned baseline, and cites existing source and changed lines. Shared GitHub rate limits may apply.",
    chips: ["Diff parsed", "Baseline search", "Source + diff citations"],
  },
  {
    icon: Video,
    tag: "06 — Film",
    title: "Films cut from your activity",
    desc: "One click turns your latest answer, PR review or opened file into a narrated film with real diagrams — rendered in the browser and exported as video, with no paid generation credits.",
    chips: ["6 looks", "4 aspect ratios", "WebM / MP4"],
  },
];

const STEPS = [
  {
    num: "01",
    title: "Pin & read",
    body: "Paste the repo root. MindFlow fetches the latest default-branch commit, reads supported source, tests, config and docs, and lists skipped deps, builds, lockfiles and credentials in Coverage.",
    meta: "Pinned SHA · coverage list",
  },
  {
    num: "02",
    title: "Map what's real",
    body: "The Repository Atlas draws real directories and files, with dashed edges only where static imports exist. Start here picks a five-stop reading tour from actual core files.",
    meta: "Static imports · no runtime claims",
  },
  {
    num: "03",
    title: "Ask, plan, or film",
    body: "Questions return cited claims. Build questions open a proof-backed plan. Your latest answer, review or file can auto-cut into a narrated film with real diagrams.",
    meta: "Citations · build plans · films",
  },
];

const PREVIEW_TABS = [
  { id: "ask", label: "Ask", icon: MessageSquare },
  { id: "atlas", label: "Atlas", icon: Layers3 },
  { id: "film", label: "Film", icon: Video },
];

const PREVIEW_CAPTIONS = {
  ask: "Cited claims and build steps open the exact source lines.",
  atlas: "Real directories and files; dashed edges are static imports only.",
  film: "Auto-cut from your latest answer, review or opened file.",
};

const MAP_NODES = [
  { label: "server/app.py", x: 17, y: 56, tone: "is-main" },
  { label: "server/ask.py", x: 44, y: 29 },
  { label: "server/retrieval.py", x: 44, y: 74 },
  { label: "web/App.jsx", x: 74, y: 45, tone: "is-web" },
  { label: "web/api.js", x: 74, y: 77, tone: "is-web" },
];

const MAP_DIRS = [
  { label: "server/", x: 20, y: 15 },
  { label: "web/", x: 88, y: 15 },
];

function AskPreview() {
  return (
    <div className="mf-land-pv-ask">
      <div className="mf-land-pv-q">
        <span>Question</span>
        <p>Where does a request become a cited answer?</p>
      </div>
      <div className="mf-land-pv-a">
        <span>Answer</span>
        <p>
          The request hits the repo handler, which searches pinned source
          windows and sends only the closest excerpts to the model.
          <sup className="mf-land-pvc">S1</sup> Claims keep their source IDs
          before the answer streams.
          <sup className="mf-land-pvc">S2</sup>
        </p>
        <div className="mf-land-pv-sources">
          <span>
            <i>S1</i>
            <code>server/app.py</code>
            <em>L42–68</em>
          </span>
          <span>
            <i>S2</i>
            <code>server/citations.py</code>
            <em>L12–30</em>
          </span>
        </div>
      </div>
      <div className="mf-land-pv-plan">
        <div className="mf-land-pv-plan-head">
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
  );
}

function AtlasPreview() {
  return (
    <div className="mf-land-pv-map">
      <div className="mf-land-map-stage">
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          {/* solid spokes: directory structure */}
          <line className="mf-land-map-edge" x1="20" y1="15" x2="17" y2="56" />
          <line className="mf-land-map-edge" x1="20" y1="15" x2="44" y2="29" />
          <line className="mf-land-map-edge" x1="20" y1="15" x2="44" y2="74" />
          <line className="mf-land-map-edge" x1="88" y1="15" x2="74" y2="45" />
          <line className="mf-land-map-edge" x1="88" y1="15" x2="74" y2="77" />
          {/* dashed lines: static imports only */}
          <line className="mf-land-map-import" x1="44" y1="29" x2="17" y2="56" />
          <line className="mf-land-map-import" x1="44" y1="74" x2="44" y2="29" />
          <line className="mf-land-map-import" x1="74" y1="45" x2="74" y2="77" />
        </svg>
        {MAP_DIRS.map((dir) => (
          <span
            key={dir.label}
            className="mf-land-map-dir"
            style={{ left: `${dir.x}%`, top: `${dir.y}%` }}
          >
            {dir.label}
          </span>
        ))}
        {MAP_NODES.map((node) => (
          <span
            key={node.label}
            className={`mf-land-map-node ${node.tone || ""}`}
            style={{ left: `${node.x}%`, top: `${node.y}%` }}
          >
            <i />
            {node.label}
          </span>
        ))}
      </div>
      <div className="mf-land-map-key">
        <span>
          <i />
          directory
        </span>
        <span>
          <i className="is-dash" />
          static import
        </span>
        <em>pinned commit · 5 files shown</em>
      </div>
    </div>
  );
}

function FilmPreview() {
  return (
    <div className="mf-land-pv-film">
      <div className="mf-land-pv-screen">
        <div className="mf-land-pv-frame-top">
          <span>RECENT QUESTION</span>
          <em>LIVE CUT · 0:14</em>
        </div>
        <div className="mf-land-pv-diagram">
          <div className="mf-land-pv-dnode">
            Question
            <small>Where does…</small>
          </div>
          <span className="mf-land-pv-arrow" aria-hidden="true">
            →
          </span>
          <div className="mf-land-pv-dnode is-claim">
            <span>
              Claim <b>S1</b>
            </span>
          </div>
          <span className="mf-land-pv-arrow" aria-hidden="true">
            →
          </span>
          <div className="mf-land-pv-dnode">
            Source window
            <small>app.py L42</small>
          </div>
        </div>
        <p className="mf-land-pv-caption">
          The answer points back to two cited windows in your repo.
        </p>
      </div>
      <div className="mf-land-pv-film-meta">
        <div className="mf-land-pv-transport">
          <span className="mf-land-pv-play" aria-hidden="true" />
          <div className="mf-land-pv-track" aria-hidden="true">
            <i />
            <b />
          </div>
          <small>0:14 / 0:32</small>
        </div>
        <div className="mf-land-pv-chips">
          <span>16:9</span>
          <span>6 looks</span>
          <span>WebM / MP4</span>
        </div>
      </div>
    </div>
  );
}

function PreviewWindow() {
  const [tab, setTab] = useState("ask");

  function onTabKey(e, index) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : -1;
    const next =
      PREVIEW_TABS[
        (index + step + PREVIEW_TABS.length) % PREVIEW_TABS.length
      ].id;
    setTab(next);
    document.getElementById(`mf-land-tab-${next}`)?.focus();
  }

  return (
    <div className="mf-land-window">
      <div className="mf-land-pv-bar">
        <span className="mf-land-pv-dots" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
        <span className="mf-land-pv-title">mindflow / code</span>
        <span className="mf-land-pv-tag">Preview</span>
      </div>
      <div
        className="mf-land-pv-tabs"
        role="tablist"
        aria-label="Workspace preview"
      >
        {PREVIEW_TABS.map(({ id, label, icon: Icon }, index) => (
          <button
            key={id}
            id={`mf-land-tab-${id}`}
            type="button"
            role="tab"
            aria-selected={tab === id}
            aria-controls={`mf-land-panel-${id}`}
            tabIndex={tab === id ? 0 : -1}
            className={`mf-land-pv-tab ${tab === id ? "active" : ""}`}
            onClick={() => setTab(id)}
            onKeyDown={(e) => onTabKey(e, index)}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
      </div>
      <div className="mf-land-pv-body">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={tab}
            id={`mf-land-panel-${tab}`}
            role="tabpanel"
            aria-labelledby={`mf-land-tab-${tab}`}
            className="mf-land-pv-panel"
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
          >
            {tab === "ask" && <AskPreview />}
            {tab === "atlas" && <AtlasPreview />}
            {tab === "film" && <FilmPreview />}
          </motion.div>
        </AnimatePresence>
      </div>
      <div className="mf-land-pv-foot">
        <span>{PREVIEW_CAPTIONS[tab]}</span>
        <em>Illustrative UI</em>
      </div>
    </div>
  );
}

function Brand() {
  return (
    <a href="#top" className="mf-land-brand" aria-label="MindFlow home">
      <span className="mf-land-mark" aria-hidden="true">
        <GitBranch size={17} />
      </span>
      <span className="mf-land-word">
        mindflow <em>/ code</em>
      </span>
    </a>
  );
}

export default function Landing({ onGithubImport, error, loading = false }) {
  const [githubUrl, setGithubUrl] = useState("");
  const [githubError, setGithubError] = useState("");
  const [recent, setRecent] = useState([]);

  useEffect(() => {
    getRecentProjects()
      .then((r) => setRecent(r.projects?.slice(0, 6) || []))
      .catch(() => {});
  }, []);

  const slug = useMemo(() => repoSlug(githubUrl), [githubUrl]);
  const validation = githubUrl ? validateRepoUrl(githubUrl) : "";
  const ready = Boolean(slug) && !validation;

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

  const helpMessage = githubError || validation;

  return (
    <MotionConfig reducedMotion="user">
      <div className="mf-land" id="top">
        <header className="mf-land-nav">
          <div className="mf-land-wrap mf-land-nav-in">
            <Brand />
            <nav className="mf-land-nav-links" aria-label="Primary">
              <a href="#tools">Workspace</a>
              <a href="#how">How it works</a>
              <a href="#import" className="mf-land-nav-cta">
                Import a repo
                <ArrowRight size={13} />
              </a>
            </nav>
          </div>
        </header>

        <section className="mf-land-hero">
          <AmbientGraph />
          <div className="mf-land-wrap mf-land-hero-grid">
            <div className="mf-land-copy">
              <motion.p
                className="mf-land-kicker"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: "easeOut" }}
              >
                <span className="mf-land-live" aria-hidden="true" />
                Source-grounded code explorer
              </motion.p>
              <motion.h1
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.04, ease: "easeOut" }}
              >
                See how any codebase <span>fits together.</span>
              </motion.h1>
              <motion.p
                className="mf-land-sub"
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.09, ease: "easeOut" }}
              >
                Paste a public GitHub repository. MindFlow pins one commit, maps
                the real files and static imports, and answers with citations
                you can open — then cuts your latest work into a narrated film.
              </motion.p>

              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.14, ease: "easeOut" }}
              >
                <form
                  id="import"
                  className="mf-land-form-card mf-land-id"
                  onSubmit={handleGithubSubmit}
                >
                  <label htmlFor="repo-url" className="mf-land-import-label">
                    Public repository URL
                  </label>
                  <div
                    className={`mf-land-import-row ${
                      helpMessage ? "has-error" : ""
                    }`}
                  >
                    <div className="mf-land-import-field">
                      <Github size={17} aria-hidden="true" />
                      <input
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
                    </div>
                    <button
                      type="submit"
                      disabled={loading || !ready}
                      className="mf-land-import-submit"
                    >
                      {loading ? (
                        <>
                          <Loader2 size={15} className="mf-land-spin" />
                          Reading
                        </>
                      ) : (
                        <>
                          Import
                          <ArrowRight size={15} />
                        </>
                      )}
                    </button>
                  </div>

                  <p
                    id="repo-url-help"
                    aria-live="polite"
                    className={`mf-land-import-help ${
                      helpMessage
                        ? "is-error"
                        : ready
                          ? "is-ready"
                          : ""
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
                      <>
                        <span>Paste the repository root link, not a subfolder</span>
                      </>
                    )}
                  </p>

                  {error && (
                    <div className="mf-land-error" role="alert">
                      {error}
                    </div>
                  )}

                  <div className="mf-land-try">
                    <span>Try</span>
                    {EXAMPLE_REPOS.map((repo) => {
                      const selected = repo.url === githubUrl.trim();
                      return (
                        <button
                          key={repo.label}
                          type="button"
                          disabled={loading}
                          aria-pressed={selected}
                          onClick={() => {
                            setGithubUrl(repo.url);
                            setGithubError("");
                          }}
                          className="mf-land-chip"
                        >
                          {repo.label}
                        </button>
                      );
                    })}
                  </div>

                  <details className="mf-land-more">
                    <summary>
                      <span>What MindFlow reads before you ask</span>
                      <ChevronDown size={14} aria-hidden="true" />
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

                <p className="mf-land-trust">
                  <ShieldCheck size={13} aria-hidden="true" />
                  <span>
                    Public repos only · no code executed · free shared quota,
                    no paid fallback
                  </span>
                </p>
              </motion.div>
            </div>

            <motion.div
              className="mf-land-preview-wrap"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.16, ease: "easeOut" }}
            >
              <PreviewWindow />
            </motion.div>
          </div>
        </section>

        <section className="mf-land-section mf-land-id" id="tools">
          <div className="mf-land-wrap">
            <div className="mf-land-sec-head">
              <div>
                <p className="mf-land-kicker">Inside the workspace</p>
                <h2>
                  One pinned snapshot.
                  <br />
                  Six ways into it.
                </h2>
              </div>
              <p className="mf-land-sec-copy">
                Ask, Explain, Architecture, Interview and Film read the same
                pinned snapshot — PR review adds the live diff. Open a citation
                and land on exact lines.
              </p>
            </div>
            <div className="mf-land-tools">
              {TOOLS.map(({ icon: Icon, tag, title, desc, chips }) => (
                <article key={tag} className="mf-land-tool">
                  <div className="mf-land-tool-top">
                    <span className="mf-land-tool-icon" aria-hidden="true">
                      <Icon size={16} />
                    </span>
                    <span className="mf-land-tool-tag">{tag}</span>
                  </div>
                  <h3>{title}</h3>
                  <p>{desc}</p>
                  <div className="mf-land-tool-chips">
                    {chips.map((chip) => (
                      <span key={chip}>{chip}</span>
                    ))}
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section className="mf-land-how-section mf-land-id" id="how">
          <div className="mf-land-wrap">
            <div className="mf-land-how">
              <div className="mf-land-how-head">
                <p className="mf-land-kicker is-light">How it works</p>
                <h2>From a URL to a map you can question.</h2>
                <p>
                  Three moves, one pinned commit. Nothing is executed, and
                  skipped files stay listed.
                </p>
              </div>
              <ol className="mf-land-steps">
                {STEPS.map((step) => (
                  <li key={step.num}>
                    <span className="num">{step.num}</span>
                    <h3>{step.title}</h3>
                    <p>{step.body}</p>
                    <span className="mf-land-step-meta">{step.meta}</span>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {recent.length > 0 && (
          <section className="mf-land-section">
            <div className="mf-land-wrap">
              <div className="mf-land-sec-head">
                <div>
                  <p className="mf-land-kicker">
                    <Clock size={12} aria-hidden="true" />
                    Recently mapped
                  </p>
                </div>
              </div>
              <div className="mf-land-recent-grid">
                {recent.map((project) => {
                  const name = (project.filename || "Repository").replace(
                    " (GitHub)",
                    "",
                  );
                  return (
                    <a
                      key={project.id}
                      href={`/share/${project.id}`}
                      className="mf-land-recent-card"
                    >
                      <span className="mf-land-recent-icon" aria-hidden="true">
                        {project.source_url ? (
                          <Github size={14} />
                        ) : (
                          <LinkIcon size={14} />
                        )}
                      </span>
                      <span className="mf-land-recent-text">
                        <strong>{name}</strong>
                        <span>
                          Mapped{" "}
                          {new Date(project.created_at).toLocaleDateString()}
                        </span>
                      </span>
                      <ExternalLink size={13} aria-hidden="true" />
                    </a>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        <footer className="mf-land-foot">
          <div className="mf-land-wrap">
            <div className="mf-land-foot-grid">
              <div className="mf-land-foot-brand">
                <Brand />
                <p>Understand any codebase, from the source up.</p>
              </div>
              <div className="mf-land-foot-note">
                <p className="mf-land-foot-label">Honest boundaries</p>
                <p>
                  Public repositories only; no code is executed. Dependency,
                  build output, lockfile and credential files are skipped and
                  listed. Answers can make mistakes — citations open exact
                  lines in the pinned commit. Snapshots are disposable and
                  expire after seven days. Free model capacity is shared, with
                  no paid fallback.
                </p>
              </div>
            </div>
            <div className="mf-land-foot-base">
              <span>mindflow / code</span>
              <span>Source-grounded, not source-inventing.</span>
            </div>
          </div>
        </footer>
      </div>
    </MotionConfig>
  );
}
