# Mindflow / Code

For the complete application guide, see [How Mindflow works](docs/MINDFLOW.md).

Explore a public GitHub repository through code search, source-linked answers and a clickable import map. Documentation mode remains at `/docs`.

## How it works

1. The backend pins the default branch to a commit and downloads that repository archive.
2. Every supported UTF-8 source, test, config and documentation file is indexed, with no per-file truncation. Excluded files and reasons are visible in Coverage.
3. Each question searches the full indexed snapshot using identifier-aware lexical retrieval. Relevant source excerpts, not the entire repository, go to the model.
4. Answers stream from a fixed, zero-priced `openrouter/free` route. Model IDs cannot be selected by callers. The backend checks the provider catalog's prompt and completion prices before generation. There is no paid fallback.
5. Source IDs point to exact line ranges in the pinned commit. The model is instructed to cite claims and acknowledge missing evidence. Citation IDs are validated, but this is not a proof that every generated statement is correct.
6. The graph shows static imports detected with Python AST parsing and JS/TS import matching. Clicking a node opens the actual file. It is not an observed runtime trace or a generated call-chain claim.

## Honest boundaries

- Public repositories only. No token is attached to imports. No source code is executed.
- Repository root URLs only. Default branch snapshot, no automatic commit watching.
- Generated directories, dependencies, lockfiles, assets, likely credential files, binary and non-UTF-8 files are excluded and listed. Symlinks are not followed. Git history and submodule contents are not imported.
- The deployed importer keeps large files intact under the repository text budget and spools large archive downloads to disk. Repositories exceeding 250 MB compressed / 1 GB expanded, 50,000 supported files, 192 MB indexed text are rejected rather than silently reduced. Up to 200,000 archive entries are inspected.
- The model sees at most 16 relevant source excerpts. Oversized/minified windows remain in the file browser but may not fit the model context. Retrieval can miss relevant evidence, especially across languages, aliases or dynamic imports.
- Follow-ups include a bounded excerpt of the last four completed messages in the search question. This is session-local context, not persistent memory. Each question still searches the full supported-source index.
- Each answer retains a question-to-evidence graph in session memory. Evidence links connect to retrieved source files; separate file edges show static imports. Evidence links do not claim a runtime sequence.
- Free model capacity is shared and rate-limited. Key validation is not a guarantee that the next generation succeeds. Failure never switches to a paid route.
- Free model providers receive retrieved public source excerpts. Do not paste private code or secrets into questions.
- Snapshot cache is disposable, capped at 20 projects and seven days, and may be lost on a backend rebuild. This is demo hosting, not durable storage.

## Development

Frontend: React 18, Vite, React Flow. `npm ci && npm run dev`.

Existing FastAPI backend: `https://huggingface.co/spaces/phineas8/mindflow-backend`. The frontend defaults to its application origin, `https://phineas8-mindflow-backend.hf.space`. Local Vite proxies `/api` to the same hosted backend. To run against a local backend, set `API_PROXY_TARGET=http://127.0.0.1:8000`. To use a different hosted backend, set `VITE_API_URL` to its origin and rebuild. Trailing slashes and an optional `/api` suffix are normalized.

New API namespace: `/api/repository`. Import, snapshot coverage, exact source file, search-only, provider status and streamed ask endpoints are separate from legacy documentation endpoints.


## Restored learning tools and voice

The landing page at `/` is the main entry: a clean white editorial layout puts the public GitHub import form and a promo card beside a layered preview of the workspace (Repository Atlas map, cited Ask answer with a proof-backed plan step, exact source lines and an activity film). Below it sit a capability strip, a six-card workspace index, proof-focused feature cards, a sticky-heading how-it-works walkthrough, an honest-boundaries checklist, recently mapped repositories and a closing call to action. Public repository imports open a source-backed workspace with Ask, Explain (including Analogy, Questions and Mistakes), Architecture, Interview and Video tabs. All text tools use the same supported-source index, retrieved evidence, clickable citations and static import map. Uploaded documents still open the document-based workspace, which does not inspect unavailable source files.

Listen buttons and video narration use the Apache-licensed Kokoro-82M model hosted on the existing CPU backend. No external paid TTS route or silent-audio fallback is enabled. CPU work is shared and can take time.

The Video tab generates one client-rendered film, with no paid generation path. Opening it starts a film about the user's most recent activity in the workspace — the latest chat answer (including its build plan when present), the latest PR review, or the last file opened. When there is no activity yet, it cuts a full-repository overview of how the code is shaped. The default look is **Cartoon Explainer**: a mid-century flat-color cartoon teacher (geometric presenter, numbered medallions, off-register ink, paper caption cards, limited on-twos motion) walking through the same proof-backed diagrams. Everything is grounded in the saved snapshot and retrieved source windows; nothing about the architecture or runtime is invented.

The pull-request reviewer depends on GitHub's API: without a backend `GITHUB_TOKEN`, requests ride the anonymous 60-per-hour tier shared with everyone else on the hosting IP, which intermittently fails with a rate-limit message. Voice model: https://huggingface.co/hexgrad/Kokoro-82M .

## Repository Atlas and source films

After an import, the workspace opens on a **Repository Atlas** built only from the saved snapshot: areas are real directories, dots are real files, and area size follows file count. Solid spokes are directory structure. Dashed edges appear only when the snapshot carries real static import edges. Clicking a dot opens that file; clicking an area focuses it. **Start here** is a five-stop reading tour chosen from real core and app files, and **Details** holds snapshot coverage, language split and import counts, so the canvas stays uncluttered.

**Make a film** opens a client-side studio that immediately auto-generates the cut for the latest activity, with a one-click **Repository overview** fallback. The cut opens on the activity itself and explains it in a teacher-to-student voice, then draws real diagrams from the snapshot instead of repeating prose: a question → answer-claim → cited-window map for chat answers, a changed-file diff diagram with proportional added/removed bars and the review checks to watch for PR reviews, a static import graph around the activity files (or a file-anatomy card listing real declarations and imports when no import edge touches the lead file), an ordered implementation-plan flow whose arrows follow the plan's real import wiring for build questions, and real code close-ups pinned to the reviewed diff, cited sources or opening files, then a closing card. Overview films add the same import graph when the snapshot carries real edges. It offers six looks and four aspect ratios (16:9, 9:16, 1:1 and 21:9) and renders to Canvas with high-level title cards, Brigade Grotesque captions (with a grotesque fallback stack), Kokoro narration and a warm chill score: soft seventh chords, sparse electric keys and a brushed lo-fi beat that ducks under the voice, with no drone pulse or scene whoosh. Cartoon Explainer is the default look: flat pastel stage planes, a geometric cartoon presenter who gestures at each diagram with props and speech bubbles, cream paper cards with offset color cels and ink outlines, numbered beat medallions, printed grain and halftone sparkles, and an opaque paper caption slab pinned to the bottom of the frame (with turning star accents). The presenter, headline plates and bubbles are laid out around the real evidence, and the diagrams reserve the caption band on every aspect ratio so claims, steps and sources stay legible. The cut is staged like an operated product demo rather than a talking character on a slow camera: a fixed in-film app bar names the workspace tab, source status, auto-cut badge and clock, a scroll rail tracks scene progress, and a cursor glides between targets with click ripples and short action tips while cuts snap in about a fifth of a second. In the studio the film is genuinely interactive: numbered probes sit over the same click points on the real canvas (aligned for every aspect ratio), an **In this scene** strip lists the scene's beats, and clicking either opens an evidence inspector built only from real scene data — claim text and citations, plan-step anchors and wiring, diff files and checks, import-graph nodes and edges, parsed declarations and imports, snapshot stats — with buttons that play from that beat or jump to the linked code or connections scene. Exported files stay linear and carry the in-film app bar, cursor and tips with them. The remaining looks keep their cinematic camera treatment. Code close-ups say which plan step, review change, cited window or opened file the lines belong to, then name the declarations and imports found in the retrieved window, so the narration explains what the viewer is seeing rather than only naming the file. Export uses `MediaRecorder` to produce a real WebM/MP4 file in the browser at 30 or 60 fps. Rendering happens in the tab, not on a paid generation service, so it uses no generation credits. Code shown in close-ups is fetched from the exact source file endpoint; the film does not claim runtime behaviour and does not invent code. The film is only presented after every scene has a real voice track: if narration cannot be recorded, the studio shows the error and a retry instead of presenting a silent cut. Finished lines are cached, so a rebuild only records what changed.

The Ask workspace is a redesigned thread: answers start with 1–3 plain-language sentences anyone can follow, then add an “In the code” section with the precise technical detail and validated source chips. Technical terms are defined the first time they appear, and test-only evidence is described as what the test checks. Build questions that name a feature show a proof-first implementation plan before the written blueprint: every step carries its real path, line anchors, declarations, import wiring and an expandable source window. A question that only says “this” or “that” borrows the subject of the previous turn or the selected file; when neither gives a real feature name, Mindflow asks for one instead of inventing a plan. A compact snapshot fold holds coverage details, and the composer is the only sticky element. The answer map remains available as a separate canvas mode beside the atlas.

The workspace, chat, atlas, film studio, review panel, source sheet and coverage sheet all reflow for phone, tablet and laptop widths. On narrow screens the atlas labels reduce to the largest areas, the side-by-side canvas/chat becomes a single scrollable column, and the film studio stacks its controls above the stage.

## Benchmark

With the dev server running, `node scripts/benchmark-supermemory.mjs` measures import, snapshot load, source reads, a live streamed answer and storyboard planning against `supermemoryai/supermemory`, then writes `benchmarks/supermemory-report.md` and `.json`. Pass `--api http://host/api` to target another backend, or `--skip-ask` to measure only the snapshot and film stages. Every number is measured in that run through the same HTTP API and client modules the UI uses. The answer stage uses the shared zero-priced route, so its latency varies with shared quota.

## Narration controls

Answer narration removes display-only Markdown, citations, URLs and fenced code before speech synthesis. The browser applies gentle dynamics compression and peak normalization to answer audio and voice samples, then exports PCM WAV. Silent recordings are rejected. These steps balance levels; they do not upgrade Kokoro’s voice model. Audio and video preview pace controls preserve pitch and do not alter downloaded MP4s. The server-rendered MP4 quality, narration mix, resolution and LTX generation remain controlled by the external backend, whose source is not in this repository.

## Repository documentation and source exports

The workspace header offers **Docs** (Markdown) and **Source ZIP**. Documentation includes the pinned commit, coverage, languages, directory counts, package manifests and scripts, dependency versions, complete indexed Markdown/text documentation, a source-linked inventory of every indexed file, detected static import connections, and explicit exclusions. It is generated from source rather than model guesses and does not claim to prove runtime behavior. The ZIP includes that document, coverage and graph JSON, plus every indexed source file. Excluded credentials, generated files and assets are not bundled.

Snapshot JSON is compressed in SQLite; existing uncompressed snapshots remain readable. Large archive downloads spill to disk. Import parsing, snapshot compression, search and export generation run outside the API event loop. File browsing is paginated without reducing search coverage.

## Faster project loading

Importing an unchanged commit reuses its saved snapshot instead of downloading the archive again. A separate lightweight summary lets saved workspaces open without decompressing the full repository source. Summary responses use gzip when the browser supports it and send an import-connection count instead of the entire graph; individual answer graphs still include their actual edges. New repositories still need an initial download and indexing pass.

Follow-up questions reuse the decompressed snapshot, its retrieval windows, token index and grouped import edges, so only the new question is scored. Streamed model text is coalesced before rendering, the graph library is loaded only when an answer map is shown, and build questions fall back to normal Ask when a backend does not serve the blueprint route. See `backend/README.md` for the backend latency patches.
