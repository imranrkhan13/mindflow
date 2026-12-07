# Repository importer patch

This directory contains the repository router, its regression tests, and the configuration/storage modules needed to run those tests, copied from the public [Mindflow backend source](https://huggingface.co/spaces/phineas8/mindflow-backend/tree/main). It is a patch workspace, not a complete replacement backend application. The frontend does not run this Python code.

## Generative video providers

The "AI visual clip" mode calls `POST /api/video/generate-clip`. The endpoint now routes the visual prompt through the first configured key-based provider and fails over to the next on any error, so one exhausted free quota no longer breaks the feature.

| Provider | Secret (Space variable) | Default model | Notes |
| --- | --- | --- | --- |
| Z.ai / Zhipu | `ZAI_API_KEY` | `cogvideox-flash` | Free video model, async task polled |
| Magic Hour | `MAGIC_HOUR_API_KEY` | `default` (resolves to `ltx-2.5` on the free plan) | Free signup credits, project polled |
| Replicate | `REPLICATE_API_TOKEN` | `lightricks/ltx-video` | Async prediction, polled |
| fal.ai | `FAL_KEY` | `fal-ai/wan/v2.2-5b/text-to-video` | fal queue, polled |
| Pollinations | `POLLINATIONS_API_KEY` | `alibaba/wan-2.2-fast` | Synchronous MP4 |
| Hugging Face | `HF_VIDEO_TOKEN` | `Lightricks/LTX-Video-0.9.8-13B-distilled` | Inference Providers router |

Order of preference is `zai → magichour → replicate → fal → pollinations → huggingface`: the two free-tier routes run first so a clip comes from a free provider whenever one is configured, and metered keys are only used after the free ones are unavailable. Override any model with `VIDEO_ZAI_MODEL`, `VIDEO_MAGICHOUR_MODEL`, `VIDEO_REPLICATE_MODEL`, `VIDEO_FAL_MODEL`, `VIDEO_POLLINATIONS_MODEL`, `VIDEO_HF_MODEL`, and the HF route with `VIDEO_HF_ROUTE`. If **no** key is set — or every configured provider fails — the backend last falls back to the publisher's anonymous public Lightricks LTX ZeroGPU demo, which is frequently rate-limited per IP. Keys are needed because the free anonymous demo alone is unreliable; `ZAI_API_KEY` (free `cogvideox-flash` model) and `MAGIC_HOUR_API_KEY` (free signup credits) are the recommended free starting points.

Keys live only on the backend (Space secrets) and are never sent to the browser or attached to the prompt. Every returned clip is validated as a real MP4 container before it is served. `GET /api/video/voices` reports which providers are configured.

Source files to add when applying this patch to the hosted Space: `app/services/video/providers.py`, `app/services/video/generative.py`, `app/services/video/jobs.py`, **`app/services/video/renderer.py` (the launch-style walkthrough renderer)**, the updated `app/routers/video.py`, the `video_*` settings in `app/config.py`, the one-line PR rate-limit message change in `app/routers/repository.py`, and the tests `tests/test_video_providers.py` + `tests/test_video_generate.py` + `tests/test_renderer.py`.

## Launch-style walkthrough renderer

`app/services/video/renderer.py` replaces the beige diagram walkthrough with a professional product-launch aesthetic: a deep charcoal stage with a warm floor glow and vignette, an amber accent, a letter-spaced MINDFLOW wordmark, an editor-style floating code card, a hub-and-satellite connection layout, kinetic line-by-line statements, broadcast lower-thirds (`01 / 04`, file path, `SOURCE WALKTHROUGH`), gentle rise-and-cross-dip motion, and a closing `EXPLORE THE SOURCE` card. 1280×720 @ 24 fps, H.264 + AAC, `+faststart`.

The public contract is unchanged (`render_explainer_video`, `VideoRenderError`, the `voicing beat i/N` / `animating beat i/N` / `encoding final MP4` stages), so the router needs no changes. The renderer is self-contained; the Space's separate `frame_renderer.py` is no longer used by it and can be removed.

The Kokoro speech module is called tolerantly (sync or async, common names and signatures, bare 16-bit PCM wrapped at 24 kHz), because that module is maintained separately on the host. A genuine speech failure raises an honest `VideoRenderError` — never silence. `tests/test_renderer.py` renders a real 720p MP4 end to end through ffmpeg with a tone generator standing in for Kokoro.

The updated `app/routers/video.py` also fixes an HTTP 500 on `POST /api/video/generate` for repository workspaces: the endpoint read `selected['text']` directly, but the online tree importer stores metadata-only files with no text. It now grounds the script through `retrieve_async` and fetches the selected file with `load_and_record` (cache first, then GitHub), returning 502 with an honest message when the file cannot be fetched. Covered by `tests/test_video_generate.py`.

Reliability patches in the same file:

- **Narration script retry.** The zero-price route intermittently returns an empty completion ("no answer"), which killed walkthroughs on wordy docs files. `write_beats` trims the evidence sent to the model to 6,000 characters and retries once on transient failures; configuration errors (missing key, unverified route) still fail immediately and honestly.
- **Contextual AI clips.** `POST /api/video/generate-clip` accepts optional `question`, `answer`, `file`, `repo` and `project_id`. The user's typed scene wins; otherwise the backend writes a cinematic scene for the question (grounded in the file and explanation behind it), or for what the repository does (first real README line fetched from the pinned commit) when no question has been asked. One bounded free-model pass rewrites the topic into a scene; if the free route is down a deterministic scene from the same context is used. Only the finished scene goes to the video provider.
- **Honest PR rate-limit message.** The pull-request reviewer reports that the anonymous GitHub tier is shared and suggests the backend `GITHUB_TOKEN`; without it, imports, file fetches, code search and PR diffs all share ~60 requests/hour on the hosting IP.

## Online, on-demand access (no bulk download)

The importer no longer downloads the repository archive. `POST /import` lists the pinned commit's tree with a single Git tree API call (`git/trees/{sha}?recursive=1`) and stores a **metadata-only** snapshot: every supported file's `{path, lines, bytes, language}` plus coverage and exclusions, with an empty edge list. No file text is downloaded or written to SQLite. Import is fast and the stored snapshot is metadata-scale.

File text is fetched from `raw.githubusercontent.com` only when it is actually needed, then cached on disk under a bounded, temp-dir cache keyed by snapshot id (`REPO_CACHE_DIR`, default `$TMPDIR/mindflow-repo-cache`; 4,000 files / 600 MB). The cache is disposable and is dropped when a snapshot is evicted.

- `GET /{sid}/file?path=…` serves text from the cache or fetches it online. Opening a file records that file's static imports into the snapshot (and refreshes the stored summary), so the import map grows as a repository is explored.
- `POST /{sid}/search` and `POST /{sid}/ask` ground a question with GitHub **code search** (uses the optional `settings.github_token`; falls back to path/name/declaration ranking when absent or rate-limited), fetch only the top candidate files, and then score them with the existing windows/BM25 pipeline. Nothing is bulk-downloaded.
- `POST /{sid}/build` and the pull-request review use the same online grounding.
- `GET /{sid}/documentation` (and `?bundle=true`) fetch the needed text at the pinned commit to build the Markdown/zip.

Legacy archive snapshots that still carry stored `text` are fully supported: any code path that finds stored text uses it offline and never touches the network. The archive ingestion path (`index_archive`) is retained for those snapshots and for the tests.

Honest limits: whole-repo *content* search depends on GitHub code search — without the token (or under rate limiting) grounding narrows to path/name/declaration matching and recall drops for behavior-level questions. The first answer on a cold repository is slower, since it searches and fetches a bounded set of files. `full_graph` still emits one node per indexed file so the full-repository map is available immediately after import.

## Limits

The 192 MB total indexed-text budget, 50,000 supported-file limit, exclusions and credential filtering still apply; the index lists every supported file without silent truncation. A tree that GitHub reports as truncated (very large repositories) is rejected rather than presenting a partial snapshot as complete.

## Apply to the hosted backend

Copy `app/routers/repository.py` and `app/services/repository_docs.py`, plus `tests/test_repository.py` into the corresponding paths in the existing Hugging Face Space source repository. Run the tests there, then deploy the updated Space. Do not replace the Space with this partial directory.

Deployed to the live Space in commit `215469d8adbac5f8a852978cda8690a999287898`. Live verification imported `tailwindlabs/tailwindcss`: 520 supported files, 5,450,096 indexed bytes, 45 explicit exclusions, no truncation. The 845,421-byte `utilities.test.ts` was returned with all 31,840 lines.

## Regression tests

From the frontend repository root, with Python dependencies available:

```sh
PYTHONPATH=backend python3 -m pytest -q backend/tests/test_repository.py
```

Tests cover exact preservation and retrieval at the end of a >500 KB TypeScript test file, total-budget rejections, citations, archive exclusions, and existing repository API behavior. They also cover the online model: a tree-only import stores metadata with no text, `GET /{sid}/file` fetches then serves from cache (a second request does not re-download), opening a file records its import edges, online retrieval grounds a question with no stored text, and stored-text snapshots never touch the network. 67 tests pass.

## Large Next.js repositories and documentation

The expanded importer was measured against Next.js commit `794836c3cbb750d1e34f99e210b39b7bdfbc4c58`: 35,200 archive entries; 32,085 supported UTF-8 files; 111,976,444 indexed bytes; 3,115 explicit exclusions. No indexed text was truncated. Source documents and a ZIP containing every indexed file were generated successfully. Snapshots use lossless zlib compression with compatibility for old JSON rows.

`GET /api/repository/{id}/documentation` downloads Markdown. Add `?bundle=true` for the indexed-source ZIP with documentation, coverage and import graph. For metadata-only snapshots the ZIP text is fetched online at the pinned commit under a bounded pass; the Markdown inventory always lists every indexed file. These exports require no model call. They inventory actual source; they do not infer runtime behavior. (The archive figures below describe legacy archive snapshots ingested before the online model.)

Final live backend source commit: `9d4547f78f6aca71cf2fbd66ce77ddc20ff3ebb8`. Live Next.js snapshot `4b19c764-09c6-4fc9-80f5-b8327b51d7dd` returned HTTP 200 with the same complete supported-file coverage. The production frontend at https://mindflow-eight-green.vercel.app includes Docs and Source ZIP controls.

## Faster workspace loading

Deployed backend commit `8d0ccbc2628eeda815d6fa4971773da5f768e6ca` caches lightweight workspace summaries separately from compressed source. Reimporting the same pinned commit reuses its unexpired snapshot. Opening a saved project reads the summary without decompressing the full source, and sends a gzip-compressed response when supported. Summary responses include an import-edge count; actual answer graphs still carry detected edges. First imports still download and index the source. The regression suite has 40 tests.

## Answer latency patches

`repository.py` now keeps the cost of a follow-up question low instead of re-doing import work:

- A two-snapshot LRU holds decompressed snapshots, and a freshly imported snapshot is remembered immediately. Follow-up questions no longer decompress and re-parse the whole JSON each time.
- One retrieval index per snapshot (windows, term counts, path terms, declaration names, lengths) is reused, so `/ask` only scores instead of re-tokenising every indexed file.
- Import edges are grouped once per snapshot for retrieval, evidence graphs and build plans, removing repeated full-edge scans.
- The exact-identifier check (`Where is X implemented?`) narrows to candidate files through the token index instead of regex-scanning every file.
- Upstream model deltas are coalesced into ~80 ms / 400-character SSE chunks; a `[S1]` citation is still never split across chunks.
- The provider status check is cached for 60 seconds, and `/file` loads off the event loop.
- `POST /api/repository/build/ping` lets the frontend detect the blueprint route without a doomed request.

Tests: `test_chunk_windows_are_memoised_per_snapshot_files`, `test_source_id_split_across_deltas_is_never_cut`, `test_retrieval_reuses_windows_for_follow_up_questions`, `test_explicit_symbol_check_narrows_scan_without_false_missing`, `test_build_capability_probe_is_available`.

The frontend now coalesces streamed tokens into one paint per ~40 ms, scrolls on a short trailing timer instead of every delta, caches opened source files, and lazy-loads the React Flow graph so the landing page does not download it. Build questions try the documented `/{id}/build` route, then `/build/{id}`, then fall back to the normal Ask route on older backends instead of stopping with a 404.


The `/api/upload` (file) endpoint still exists in the Space; the frontend no longer calls it on the default route.

## Build blueprints (`POST /api/repository/{id}/build`)

"How do I build this feature?" is answered from a deterministic plan, not from the model's imagination. `build_intent()` turns the question into feature terms. `plan_steps()` ranks windows for those terms and orders the files by observed import edges (a file after the files it imports, cycles by rank). It drops docs, keeps 3–9 steps, trims each excerpt to whole real lines (≤650 bytes) and records: declarations, exact anchor lines, imports/used-by, route literal, human-readable wiring. The model only writes prose around that skeleton and is told to mark anything absent as "not in this snapshot". Snippets are numbered `S1…Sn` with `blob/<sha>#L` URLs so the UI can open the exact lines. `build_sections()` splits the answer into the fixed headings.

Refusals are honest: a non-build question gets "explicit build questions only"; fewer than 3 grounded steps gets a message naming how many files matched, with no invented outline. Tests: `test_build_intent_only_fires_for_build_questions`, `test_build_plan_orders_by_imports_and_skips_docs`, `test_build_excerpts_are_exact_whole_lines`, `test_build_refuses_when_the_feature_is_absent`, `test_build_sections_keep_the_requested_order`, plus two endpoint tests.
