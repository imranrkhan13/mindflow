# Mindflow benchmark · supermemory

Generated 2026-12-16T05:16:49.309Z against `https://github.com/supermemoryai/supermemory`.

| Stage | Measured |
| --- | --- |
| Import (cached) | 1154 ms |
| Snapshot fetch | 296 ms |
| Source reads (3 files) | 993 ms |
| Answer (full stream) | 43966 ms |
| Answer (first text chunk) | 38088 ms |
| Storyboard planning | 815 ms |

| Snapshot | Value |
| --- | --- |
| Files indexed | 574 |
| Indexed source | 3.29 MB |
| Languages | 11 |
| Atlas areas | 15 |
| Static import edges | 118 |
| Film scenes | 7 (45.6s) |
| Answer length | 3008 chars |
| Citations | 4 (S1, S3, S4, S7) |
| Retrieved snippets | 7 |
| Provider | openrouter/free |
| Grounded | yes |

Checks: **8/8** passed.

- PASS — snapshot exposes file bytes
- PASS — atlas built from real paths
- PASS — static import edges present
- PASS — source text is readable
- PASS — measure is bytes, not a fake line count
- PASS — storyboard has code close-ups
- PASS — answer cites retrieved sources
- PASS — answer is grounded

## Method

Every value above is measured in this run over the HTTP API the UI uses,
then fed through the same `repoModel` and `cinema` modules the browser runs.
The answer stage uses the shared zero-priced `openrouter/free` route, so its
latency is a sample and will vary with shared quota.

> **Memory storage in the Pipecat Supermemory service** ([S1]: `service.py` 421–471) - After each user turn, `_prepare_context` (_S1:527) calls `_recall_turn` to fetch/cache a turn-level block into `_turn_blocks`, capped a…
