# Session 13 Implementation Report

_Date_: 2026-12-13

This session implemented pre–Phase 8 hardening across uploads, storage,
retrieval, provider calls, and the frontend. It also verified the OpenAI
integration with synthetic data and redesigned Ask AI as a chat workspace.
The project is still in trusted local deployment mode.

The table preserves the numbering in the [approved plan](PRE_PHASE_8_HARDENING_PLAN.md).
**Ready for review** identifies a verified implementation within the stated
scope. **Partial** means a requirement or acceptance check remains open.
**Conditional** and **Deferred** record items outside the active milestone
gate. See [Hardening acceptance](HARDENING_ACCEPTANCE.md) for commands,
measurements, and observed failures.

| # | Item | Status | Implementation and evidence |
| --- | --- | --- | --- |
| 1 | Persistent embedding cache | Ready for review | App-owned SQLite stores section and query vectors. Restart testing confirmed unchanged sections reuse their vectors. |
| 2 | Bounded caches | Partial | SQLite enforces a serialized vector budget and tested eviction. Frontend reads expire and have a bounded entry count. Whole database size and transient process memory remain unmeasured. |
| 3 | Cache invalidation | Partial | Content and model changes alter cache keys. Project deletion removes derived vectors and mutations clear frontend reads. Corruption and cross-process recovery still need coverage. |
| 4 | Independent semantic searches | Ready for review | Per-project locking deduplicates the same work. A slow-provider test verified that another project can proceed. |
| 5 | Frontend request caching | Partial | Project reads share a short-lived cache. Tests verify result isolation and invalidation. Connected navigation is still unverified. |
| 6 | Request deduplication | Ready for review | Concurrent frontend callers share a read. Canceling one caller leaves the other request consumer active. |
| 7 | Reusable provider connections | Ready for review | One pooled HTTP client serves generation and embeddings for the backend lifespan. |
| 8 | Provider concurrency | Ready for review | Configurable admission, queue size, and queue timeout. The saturation test verifies that capacity is released after failure. |
| 9 | Evidence budgets | Ready for review | Retrieval caps items and excerpt size, reports truncation, and uses up to three selected document sections for a brief overview. |
| 10 | Answer caching | Deferred | Optional exact-answer caching awaits usage measurements and a retention decision. Provider prompt caching is available independently. |
| 11 | Precise provider failures | Ready for review | Generation distinguishes missing credentials, queue saturation, timeout, rejection, invalid output, and invalid citations. The interface keeps evidence available. |
| 12 | Retrieval evaluation | Partial | Five versioned deterministic cases passed. Added overview regressions and one hosted semantic search case. Broader human-labeled relevance and claim review are pending. |
| 13 | Performance and usage visibility | Partial | API timings, bytes, Python allocations, bundle size, and live token usage are recorded. Whole-process memory and workload-wide cache savings remain open. |
| 14 | Faster project listing | Ready for review | Local summaries cache verified file metadata. Neo4j aggregates counts without reading whole graph snapshots. |
| 15 | Targeted Neo4j reads | Ready for review | Preview and direct-neighbor queries use scoped, bounded reads. The disposable database suite covered parity with graph evidence. |
| 16 | Background analysis jobs | Partial | SQLite-backed jobs have bounded admission and durable status. API tests cover completion and restart. Browser workflows are unverified. |
| 17 | Real progress | Partial | The upload dialog polls actual validation, extraction, parsing, mapping, and publication stages. Connected-browser acceptance remains open. |
| 18 | Duplicate-upload protection | Ready for review | Identical inputs with the same key reuse the job. A changed input with that key returns a conflict. |
| 19 | Request timeouts | Partial | Parser and provider timeouts are configured, and parser timeout cleanup is tested. Full resource and interruption coverage remains open. |
| 20 | Cancellation | Partial | Frontend consumers can abort. Jobs cancel before publication and the parser can terminate. An already-running provider request can outlive the browser. |
| 21 | Progressive graph exploration | Partial | Graph Explorer starts with a bounded preview and supports direct neighbors and the full graph. Browser interaction remains unverified. |
| 22 | Virtualized lists | Deferred decision | API scale was measured through 5,000 nodes. Browser measurements are needed to decide whether list virtualization is warranted. |
| 23 | Parser resource limits | Partial | Archive limits, per-file size limits, and process timeouts are tested. OS-level process memory limits remain open. |
| 24 | Scale performance | Partial | Measured the pinned sample and synthetic 1,001- and 5,000-node graphs. Fixed a legacy projection overflow. The dependency latency guardrail remains open. |
| 25 | Lazy-loaded pages | Ready for review | Project pages use lazy routes. The graph library is emitted separately and the production build passed. |
| 26 | Source preview | Partial | Bounded excerpts are stored and fetched by project/node ID. API and restore tests passed. The drawer needs connected-browser verification. |
| 27 | Shareable page state | Partial | Graph and requirement deep links are available. Tests links preserve the query, entity, mapping filter, and selected test. Broader page-state coverage remains open. |
| 28 | Analysis-quality summary | Ready for review | Project summaries show observed file outcomes and exclusion counts. Unsupported or unevaluated files remain explicit. |
| 29 | Evidence labels | Partial | Static mappings, manual review, and missing evidence are distinguished in affected flows. Consistency across all views remains open. |
| 30 | Unified entity search | Partial | Scoped search returns typed results with qualified references. Graph Explorer and mapping review use it. Browser states are unverified. |
| 31 | Mapping review | Partial | Local and Neo4j tests cover manual add/remove, optimistic conflicts, and audit persistence. Connected review is unverified. |
| 32 | Mappings upload | Partial | The upload dialog sends the optional JSON sidecar. Backend tests verify mapped imports and invalid-mapping handling. Actual browser selection remains unverified. |
| 33 | Recovery states | Partial | Provider fallbacks, job status retries, route recovery, and Ask AI retry are implemented. Full browser-state coverage is pending. |
| 34 | Page error boundaries | Partial | Lazy routes have a scoped error boundary and reload action. Chunk-failure recovery is unverified in browser. |
| 35 | Evidence reports | Partial | Ask AI links to project-scoped Markdown and JSON evidence reports. Download interactions are unverified in browser. |
| 36 | Accurate demo statistics | Ready for review | Removed hardcoded sample counts from the upload dialog. The application presents counts from stored graph data. |
| 37 | Accessibility | Partial | Added dialog focus behavior, keyboard upload and chat controls, live statuses, and reduced-motion handling. Browser and assistive-technology checks are pending. |
| 38 | Privacy-aware exclusions | Ready for review | Secret-like and configured paths are excluded before parsing. Tests verify archive safeguards and excluded content staying out of the graph. |
| 39 | Retention and deletion | Partial | Normal temporary cleanup, terminal job input cleanup, and vector deletion are tested. Abrupt process cleanup and physical storage bounds remain open. |
| 40 | Backup and restore | Ready for review | Versioned graph backup retains excerpts and review history. Local and disposable Neo4j tests covered duplicate rejection and restoration. |
| 41 | CORS | Ready for review | Configurable methods allow DELETE preflight on an approved origin. The test also verifies an unapproved origin remains blocked. |
| 42 | Reproducible setup | Ready for review | Documented the active Python and Node commands, default configuration, pinned fixture, and disposable Neo4j runner. |
| 43 | Automated regression | Partial | Backend and frontend checks ran locally. A CI workflow was added with disposable Neo4j. Remote CI execution remains unverified. |
| 44 | Authentication | Conditional | D1 requires an explicit shared-deployment decision. |
| 45 | Project access control | Conditional | D1 would add user-level authorization if shared deployment is selected. Current retrieval is project-scoped. |
| 46 | Quotas and rate limits | Conditional | Local worker and provider admission limits are active. Per-user quotas belong to D1. |
| 47 | Phase 7 acceptance | Partial | Hosted generation, semantic ranking, and a live prompt cache hit passed. The chat route and assets were served locally. Browser interaction and live Ollama remain open. |
| 48 | Change-impact analysis | Deferred | Reserved for Phase 8. |
| 49 | Revision and graph differences | Deferred | Reserved for Phase 8. |
| 50 | Stale-link review | Deferred | Reserved for Phase 8. |
| 51 | Incremental parsing and updates | Deferred | Reserved for Phase 8. The baseline continues to use full analysis. |

## Measured outcomes

- The H8 disposable Neo4j run passed **172 tests with zero skips**. Later
  overview and chat changes passed focused backend checks, frontend tests,
  lint, and the production build. See the acceptance log for suite scope.
- Warm project-list median fell from **5.595 ms to 2.774 ms** on the pinned
  CloudScale fixture. Later builds emitted an entry chunk of about **288 kB**,
  down from **579.86 kB** in H0. Graph rendering code loads separately.
- Hosted OpenAI smoke checks used a synthetic project. The second generation
  request reused **4,208 cached input tokens**. The embedding query ranked
  the expected documentation section first.
- Ask AI now shows visible question and answer turns, a bottom composer,
  starter prompts, stop-waiting and retry controls, numbered citations,
  and expandable sources. Questions are answered independently from the
  selected project evidence.
