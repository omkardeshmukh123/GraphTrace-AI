# GraphTrace AI - Pre-Phase 8 Hardening Plan

Date: 2026-12-13 (Asia/Kolkata)

Status: APPROVED - implementation in progress. See [Hardening evidence](HARDENING_ACCEPTANCE.md).

## 1. Outcome and scope

Make the existing Phase 1-7 workflows reliable, responsive, evidence-backed and usable before building Phase 8. This is a finite milestone, not an unrestricted rewrite. Account for all 51 suggestions from the discussion; existing implementations receive verification rather than replacement.

The user accepts additional time for hardening. One or two days is a scheduling preference, not a claim that the entire backlog can be implemented and accepted in that time. Re-estimate after the environment and baseline are working. Report unfinished work explicitly rather than reducing acceptance to fit a date.

Mandatory scope: H0-H8 below. D1 is conditional on shared deployment. P8 items remain in Phase 8. Answer caching is optional and measurement-driven. No item is silently dropped: changes to this disposition need a recorded decision.

Non-goals: a new frontend framework, broad parser/language expansion, a replacement graph schema, arbitrary repository execution, full-source retention by default, Redis/Celery solely for appearance, automatic provider switching that sends local code externally, production deployment, or Phase 8 implementation during hardening.

The Software Knowledge Graph stays authoritative. Semantic similarity never creates implementation/test/documentation edges by itself. The application remains useful with generation and embeddings disabled or unavailable.

## 2. Sources and precedence

Use current user decisions, AGENTS.md, actual implementation and current integration contracts before historical presentations. Relevant sources inspected during planning:

- `AGENTS.md` and `DEVELOPMENT_PROTOCOL.md`: work boundaries, feature tests, evidence and review.
- `docs/GraphTrace AI — Complete Project Master Specification.md` and `docs/GT_Modules.md`: product and phase scope.
- `backend/OWNERS.md` and `docs/project_restructuring_report.md`: M1-M4 responsibilities and historical restructuring intentions.
- `docs/INTEGRATION.md`: primary parser/writer, temporary upload lifecycle, snapshot/409 semantics and canonical edge directions.
- `docs/GRAPHTRACE_CODEX_DEVELOPMENT_GUIDE.md`, `docs/PHASE_4_ACCEPTANCE.md`, `docs/PHASE_5_ACCEPTANCE.md`, `docs/PHASE_6_ACCEPTANCE.md`, `docs/dev_diary.md`: acceptance history and Phase 7 limitations.
- README, frontend/backend walkthroughs, dependency files, pytest.ini, API schemas, existing tests and current source.

Conflicts to preserve/document: older presentations stop at Phase 4; newer acceptance records cover Phases 5-6 and the diary describes Phase 7. The restructuring report proposes removing compatibility paths, but they still exist. Do not remove them as incidental cleanup. `ArtifactGraph` remains schema 1.0 with its current bounds unless a separately reviewed contract change is necessary.

Ownership: M1 extraction/diagnostics/source snippets; M2 storage/provenance/query access; M3 jobs, retrieval, providers and APIs; M4 connected UI. One developer may implement complete vertical slices while preserving these boundaries. No agent delegation is required by this plan.

## 3. Observed baseline

Repository HEAD at inspection: `cfc2766a7ee6d8ba2a48984abdf6608ac9bef34f`. The working tree was clean before this document was created. This pins the checked-in sample for comparison; it is not evidence of a separate external-repository evaluation.

| Check performed during planning | Observed result |
| --- | --- |
| `git status --short` | Clean before plan creation |
| Backend offline regression command in section 10 | BLOCKED: venv launcher references an unavailable Windows Store Python 3.11 executable; tests did not start |
| `npm.cmd run lint` in frontend | PASS, exit 0; three existing set-state-in-effect warnings |
| `npm.cmd run build` in frontend | PASS, exit 0; TypeScript included; main JS 579.86 kB / 170.45 kB gzip; bundle-size warning |
| Live Neo4j, browser E2E, live model generation, embedding quality, performance benchmarks | NOT_RUN during this planning task |

Historical diary evidence reports 154 backend passes on disposable Neo4j before prompt-caching changes; a later run reports 138 passes and 17 skips. These are historical records, not current passing results.

Code observations, not performance measurements:

| Area | Existing implementation / gap | Evidence |
| --- | --- | --- |
| Embeddings | In-process section/query cache; shared lock spans provider requests; no disk cache or eviction policy | `backend/app/graph/semantic_documents.py` |
| AI requests | Standalone synchronous HTTP calls; 120-second provider timeouts; several failures collapse to provider_unavailable | `backend/app/graph/answers.py`, `semantic_documents.py` |
| Prompt caching | Provider-specific request construction and usage fields already exist; actual provider acceptance/cache savings unverified | `answers.py`, `docs/dev_diary.md` |
| Retrieval | Project-scoped deterministic evidence and citation-ID validation exist; citation existence does not establish claim support | `retrieval.py`, `answers.py` |
| Graph access | Bounded full-snapshot reads; project listing loads full graphs for summaries | `backend/app/graph/store.py` |
| Uploads | Synchronous request workflow in a worker thread; temporary source removed; safe archive validation and size limits already present | `analysis.py`, `uploads.py`, `INTEGRATION.md` |
| Mapping upload | API supports mappings sidecar; UploadModal sends repository and requirements only | `api/routes.py`, `frontend/src/components/UploadModal.tsx` |
| UI data/navigation | Plain fetch client; some cancellation and graph deep links exist; all pages imported eagerly | `frontend/src/api.ts`, `App.tsx`, `pages/GraphExplorer.tsx` |
| CORS | GET/POST allowed while a DELETE route exists; same-origin Vite proxy avoids cross-origin preflight | `backend/app/main.py`, `frontend/vite.config.ts` |
| Setup/testing | Broken backend launcher; no frontend test script or tracked CI workflow found in inspected files | dependency files, package.json, tracked file inventory |

## 4. Execution rules and decisions

1. Implement one vertical feature at a time: meaningful failing behavior test, minimal implementation, focused checks, relevant integration/regression, diff review, evidence record, human review. Environment failures are not valid failing behavior tests.
2. Preserve existing endpoints and meanings. Additive job/query/export APIs are preferred over replacing synchronous upload or the full-graph endpoint. Freeze request/response/error contracts before each interface-changing batch.
3. No unrelated source refactor, new framework, unmeasured risk score, or inflated completion claim. Do not equate statically mapped tests with measured coverage.
4. No package installation, model download, paid/hosted request with repository content, schema migration, production/shared-database mutation, commit, push or deployment without applicable separate authorization. Read-only planning grants none of these. Develop local-provider paths first; use synthetic contract fixtures for hosted providers.
5. Keep persisted caches and snippets inside configured application storage. Never cache API keys. Apply project deletion to derived caches, snippets, job records and indexes as appropriate.
6. Do not automatically execute any imported repository, including its tests. Fixture analysis reads files only. App tests run from the trusted GraphTrace suite.
7. Use an additive app-owned metadata store for jobs/snippets/caches/review records when needed; select its minimal implementation in H0. Do not introduce a new graph node/edge vocabulary for operational metadata. SQLite is a candidate, not an already approved dependency or implemented store.
8. Prefer one shared frontend request abstraction. A query-cache library is optional; decide after inspecting actual cancellation/reuse needs. Frontend browser-test tooling must be selected and recorded before commands are claimed to exist.

## 5. Batch plan and acceptance

All features below start PLANNED, with acceptance evidence NOT_RUN unless section 3 states otherwise. File paths listed here are existing touchpoints; new helper/test filenames are proposed, not claims of existing files. Each batch produces its own reviewed diff and evidence entry.

### H0 - Restore verification and freeze the baseline (M1-M4)

Scope: diagnose the broken interpreter without deleting the existing environment; discover an available compatible Python; prepare a recoverable repair plan. Confirm disposable Neo4j and browser tooling. Inventory each original suggestion as present/partial/missing/conditional. Establish fixture expected paths, unrelated controls, dataset hashes, baseline timings and exact configuration.

Files: README.md, dependency/configuration files, launcher scripts if required, existing tests, proposed `docs/HARDENING_ACCEPTANCE.md` and proposed test/benchmark tooling.

Acceptance:

- Trusted backend offline tests execute; skipped live checks are individually reported. Full Neo4j suite runs only against an explicitly disposable loopback database.
- Pin sample source and mapping inputs; verify REQ-001 implementation, mapped tests and docs, with unrelated order/inventory artifacts excluded. Existing failures are recorded before repair.
- Establish repeatable cold/warm measurement: same fixture/hardware/provider, 5 warmups and at least 30 measured inexpensive requests; report median/p95 with sample count. Real model calls use a separately bounded run and disclose a small sample rather than implying robust p95.
- Record project-list/full-graph/subgraph latency, response bytes, process memory, provider-call count, cache hits and frontend chunk sizes where tooling allows. Missing metrics remain NOT_RUN.
- Select actual frontend browser/behavior test tooling and add its commands only after configuration exists. No fictitious `npm test`/E2E command.

Gate: do not implement broad optimization until a trustworthy baseline exists. A missing interpreter/database is BLOCKED, not a reason to replace live acceptance with mocks.

### H1 - Input privacy, bounded processing and truthful API behaviour (M1/M3/M4)

Scope: configurable pre-parser exclusions for secret and generated paths; preserve archive protections; bounded question/search lengths and response evidence; consistent error codes; configurable CORS methods; initial analysis diagnostics and UI mappings upload. Fix hardcoded demo counts and stale visible phase/API descriptions when directly related.

Files: uploads.py, analysis.py, artifact_intelligence pipeline/analyzer, app/config.py, app/main.py, app/api/routes.py, app/models.py only for reviewed additive fields, UploadModal.tsx and existing parser/API tests.

Acceptance:

- Traversal, links, case collisions, excessive files/expanded bytes and malformed archives remain rejected; exclusion patterns cannot bypass archive validation. Existing exclusions are retained.
- `.env`, private-key path fixtures and configured private folders never reach persisted text, embeddings, logs or generated exports; excluded counts/reasons remain visible. State clearly that pattern exclusion is not complete secret detection.
- Add bounded per-file parsing and job time/resource limits; handle pathological input through isolation/worker termination where a Python thread cannot be stopped. Test timeout cleanup and no partial published graph.
- ZIP + requirements + mappings from the actual UI produces the expected manual edges; invalid/ambiguous mappings publish no graph. No UI claim of automatic discovery.
- Allowed-origin DELETE preflight works; disallowed origins remain blocked; health/readiness retain distinct meaning. Do not describe CORS as authentication.
- Show parsed/partial/failed/unsupported/excluded counts and honest unresolved evidence. Do not fabricate a completeness percentage.

### H2 - Reliable provider runtime and measured prompt caching (M3)

Scope: managed HTTP-client lifetime, connection pooling, bounded provider concurrency/queues, stage-specific configurable timeouts, explicit failure states, evidence budgets and metrics. Preserve deterministic evidence when AI fails.

Files: answers.py, semantic_documents.py, main.py, config.py, routes.py, frontend API types and AskAI/Documentation feedback, test_graph_retrieval.py plus focused tests.

Acceptance:

- Two projects cannot read each other's evidence; queued requests respect configured limits, timeout/cancel correctly and release permits after exceptions. A saturated queue produces a clear retryable state.
- Distinguish provider timeout, missing credentials, invalid structured output, unknown citation IDs, provider rejection and insufficient evidence. The frontend renders each safely without exposing credentials/provider internals.
- One application-owned client closes at shutdown. Client concurrency matches the existing synchronous/threaded execution model; do not perform a broad async rewrite.
- Evidence selection is deterministic and bounded, preserves useful path/source metadata, and discloses truncation. API/embedding inputs receive bounded validated lengths.
- Provider-contract tests check formats without external calls. Verify existing provider-specific cache options against actual supported SDK/API documentation before relying on them; correct or disable unsupported options rather than assuming the current payload works.
- Preserve the current no-generation-token-cap decision unless explicitly changed. Limit retrieved evidence first. Report only usage/cache fields actually returned, with no invented cache savings or padded prompts.
- Retry only clearly safe transient operations with a bounded policy. Do not blindly replay timed-out generation requests that may have incurred cost. Never silently switch a local request to hosted generation.

### H3 - Persistent, bounded and concurrent caches (M2/M3/M4)

Scope: content-addressed persistent embeddings; memory/disk eviction; narrow locks; per-key duplicate-work suppression; frontend request cache/deduplication; deletion invalidation. Answer caching is a separately assessed optional subfeature.

Files: semantic_documents.py, provider helper from H2, storage/config/lifespan, frontend/src/api.ts and request consumers; proposed cache persistence helper and tests.

Acceptance:

- Warm identical scope/query reuses embeddings; restarting backend reuses valid section vectors. Model/provider/dimension/content/chunking/preprocessing changes invalidate incompatible vectors.
- Cache keys include project/snapshot identity, content fingerprint and model configuration. Concurrent requests for the same key avoid duplicate work; unrelated projects proceed while a fake slow provider is blocked.
- No network operation occurs under a global cache lock. Failed/partial embedding batches do not poison entries. Disk corruption triggers safe recomputation; dimensions and finite values are validated.
- Configured memory/disk limits cause predictable eviction. Delete/reimport/config-change tests prove no stale results or cross-project leakage; in-flight completion cannot republish a deleted project's cache.
- Frontend repeated navigation reuses valid data; mutations invalidate affected queries. Rapid project switching cannot display a late response from the prior project; an abort is not shown as an application failure.
- If answer caching is justified, use exact normalized question plus evidence/snapshot digest, provider/model/prompt version/settings, a bounded lifetime and explicit refresh. No semantic answer reuse. Do not persist generated sensitive text by default without a documented retention decision.

### H4 - Efficient reads, bounded graph exploration and scale checks (M2/M3/M4)

Scope: cheaper project summaries, targeted entity/subgraph retrieval, pagination and progressive graph exploration; list virtualization only where fixtures demonstrate need. Keep current graph limits and full-snapshot behaviour available for regression parity.

Files: app/graph/store.py, knowledge_graph query access, app/graph/queries.py, routes.py, frontend API types, GraphExplorer/Dashboard/Home/Tests/Documentation as needed.

Acceptance:

- Project listing no longer calls full graph retrieval once per project; local metadata summaries cannot silently diverge after create/delete/failure. Neo4j summary counts match actual entities/edges, including zero-category cases.
- New bounded read paths enforce project scope on every endpoint and relationship. Use parameterized whitelisted queries; preserve current traversal semantics, not an accidental expansion through all containment edges.
- Cross-check local and real Neo4j results on directed paths, cycles, ambiguity, missing IDs, multiple paths and unrelated nodes; confirm deterministic pagination and visible truncation.
- Graph initially loads a bounded useful view; expand/collapse preserves selection, deduplicates nodes/edges and never renders dangling edges. Explain limits instead of silently omitting entities.
- Test graph-library mutation of node/link objects does not corrupt cached API objects or incoming/outgoing relationship inspection.
- Measure small/medium/near-limit trusted fixtures. Record before/after with equivalent semantics; do not raise the 5,000-node/20,000-edge contract limits merely to claim scalability. Reject oversized graphs honestly.
- Virtualized lists preserve keyboard selection, source links and detail state. If not needed at supported sizes, record evidence and mark this item assessed rather than inventing a speedup.

### H5 - Jobs, real progress and retry-safe uploads (M1/M2/M3/M4)

Scope: additive bounded background job workflow; polling first; truthful stages, cancellation, retry-safe request identity, process isolation where needed. Keep POST /projects/analyze's existing synchronous contract for existing clients.

Files: analysis.py, uploads.py, routes.py, config/lifespan, store/writer integration, UploadModal.tsx, api.ts; proposed job models/worker/metadata store and tests.

Acceptance:

- Freeze proposed job create/status/cancel contracts before coding. Job states distinguish queued, running stages, completed, failed and cancelled; progress uses observed stage/counts, not invented percentages.
- Durable job input is owned by the job, not a request-scoped UploadFile or deleted TemporaryDirectory. Completion/failure/cancellation clean all temporary data according to retention policy.
- Same idempotency key and same input reuse a job/result; same key with different input conflicts. Fingerprint covers source, requirements, mappings, parser configuration and version. Deliberately requesting a new snapshot remains possible.
- Concurrent retries create one result; restart recovers or explicitly marks interrupted work failed, never reports success without a published graph.
- Cancel queued and running work cooperatively; terminate isolated CPU work if necessary. Clearly state if an external provider call cannot be stopped or unbilled. Cancelling fetch alone is not job cancellation.
- Save is atomic; cancellation versus commit has a documented boundary. Deleting a project/job cannot be undone by late worker publication. Queue/disk limits and worker crashes are tested.
- Browser upload/retry/cancel/reload workflows reflect actual backend status. No new Redis/Celery dependency without demonstrated need and review.

### H6 - Evidence usability, search, review and exports (M1-M4)

Scope: source snippet drawer with safe retention; consistent labels; unified scoped entity search; mapping review; shareable navigation; evidence reports and validated graph backup/restore.

Files: extraction pipeline/source ranges, storage/operational metadata, routes/models, api.ts, NodeCard/GraphExplorer/Traceability/Tests/Documentation/AskAI; proposed source/review/export helpers and tests.

Acceptance:

- Default retention is bounded excerpts for supported entities with snapshot/content hashes, relative path, line range, truncation and availability. Do not promise full-file previews when source was deleted. Legacy graphs show source unavailable without guessing.
- Source paths are metadata, not arbitrary filesystem-read inputs. Snippets never execute HTML/scripts and excluded secrets do not enter previews. Delete removes retained source and derived data.
- All views distinguish manual, static, inferred, ambiguous, unmapped, unsupported, stale and not_evaluated where applicable. A badge is backed by actual provenance; absence is not proof of no tests/docs.
- Search returns typed project-scoped entities with qualified paths and deterministic ordering; duplicate names require selection. Empty/loading/error states work without LLM.
- Mapping review initially covers explicit requirement-to-code mappings and review notes. Do not fabricate automatic test/doc verification. Persist reviewer identity honestly: local profile in local mode, verified principal only with D1. Record old/new decision, time and provenance; reject invalid/cross-project targets.
- Use an explicit reviewed mapping-update transaction with snapshot mutation version/cache invalidation. Do not call the current Neo4j store.update as a replacement workflow: it delegates to the create-only writer. Preserve import 409 behaviour and rollback guarantees. If updates need a schema/storage migration, stop for separate approval.
- URLs restore selection, search, filters and pagination where relevant; browser Back/Forward and invalid/deleted entity links behave correctly. Existing graph nodeId links remain compatible.
- Evidence report includes snapshot identity, paths, limitations and provenance. Start with deterministic Markdown/JSON; PDF is not required for this milestone.
- Full ArtifactGraph backup/restore preserves schema, IDs, edges and provenance; duplicate same-ID restore returns current 409. Restore source/review metadata only through a validated versioned envelope when included; base graph-only import reports unavailable auxiliary data. Corrupt/oversized exports are rejected atomically. Verify actual restored queries on disposable local and Neo4j storage.

### H7 - Frontend polish, accessibility and stable recovery (M4/M3)

Scope: route lazy loading, clear loading/error/empty states, shared request behaviour, route-level crash isolation, accessible dialogs/navigation and accurate configuration status. Reuse the current design language.

Files: App.tsx, AppShell.tsx, api.ts, UploadModal.tsx, affected pages/styles, proposed error boundary/request helpers and browser tests.

Acceptance:

- Heavy graph route code is deferred until needed; direct links work; errors loading a chunk have a recovery action. Compare emitted entry/chunk sizes without pretending total code vanished.
- Preserve previous valid results on refresh with a visible loading indication; initial empty, no-results, partial and error states remain distinct. Abort stale requests, debounce search where useful and show explicit safe retries.
- Modal has accessible name, trapped/restored focus, keyboard close and a clear policy for running uploads. All primary actions work by keyboard; focus is visible; reduced motion stops decorative animation/graph motion where practical.
- Long paths, Unicode, narrow/mobile widths and large catalogs remain usable. Fix existing effect warnings by correcting data flow rather than disabling lint.
- No hardcoded counts, fake progress/performance, misleading runtime-health topology labels or outdated active phase claims in touched screens. Display only configured provider/storage state actually known.
- Verify populated/loading/empty/error/ambiguous/unmapped/legacy states against real backend data, not a static screenshot alone.

### H8 - End-to-end acceptance, evaluation and handoff (M1-M4)

Scope: automate configured checks; finish Phase 7 browser/live local-provider acceptance; evaluate retrieval; prove deletion/restore/restart behaviour; document evidence and remaining conditional items.

Files: existing test suites, chosen browser-test configuration, proposed CI workflow (local validation first; no push), README, INTEGRATION, phase acceptance/development diary and proposed HARDENING_ACCEPTANCE record.

Acceptance:

- Full trusted backend regression and real disposable Neo4j integration pass. All skips/failures are disclosed, not counted as accepted checks.
- Connected-browser E2E: upload pinned fixture with mappings, see diagnostics/progress, inspect REQ-001 code/test/doc evidence and source snippets, navigate/share/search, ask a grounded question, export/restore, restart, delete and verify no resurfacing data.
- Negative controls: unrelated tests/docs absent; wrong project blocked; invalid mappings/archive/exports fail safely; provider unavailable returns useful deterministic evidence; legacy/missing source stays honest.
- Live local generation and embeddings use installed available models and bounded fixtures. If no model exists, report that acceptance BLOCKED and request model-install authorization if needed; contract mocks cannot establish live-provider acceptance.
- Evaluate a versioned, human-labeled set of exact references, synonyms, duplicate names, no-answer questions and malicious instructions in repository text. Report expected-evidence hit rate, unrelated results, supported/unsupported claims and query count; no fabricated precision/recall where ground truth is missing.
- A claim citing a real ID can still be wrong: manually review claim support, and test citation validation plus prompt-injection resistance without claiming zero hallucinations.
- Compare cold/warm timings, memory, bytes, provider calls and chunks against H0. Proposed default guardrail: investigate >10% median regression on unchanged hot paths under equivalent conditions; repeat noisy measurements before deciding. Structural cache/call-count tests remain deterministic.
- CI configuration uses discovered commands and an isolated service database; secrets never enter logs/artifacts. A CI file locally inspected is not a remote CI pass.
- Document setup, operational limits, retention, cache reset, recovery, supported formats, phase status and exact reproduction commands. All mandatory batches require human acceptance before DONE.

### D1 - Conditional shared-deployment hardening (M2/M3/M4)

Trigger: explicit decision to make the app accessible to multiple users or expose it beyond trusted local use. Do not add a decorative login screen to local mode or declare local mode secure for public access.

Scope: authentication/session lifecycle, project authorization, quotas/rate limits on expensive actions and correct deployment origin/proxy settings. Select the identity approach and operational storage before interface changes.

Acceptance: unauthenticated requests fail where required; user A cannot enumerate/read/mutate/export/search user B's project, job, cache or source; logout/session expiry works; quotas cover upload/embedding/generation without relying only on process-local counters; disabled/private deployment defaults are documented. Credential handling and migration/deployment require separate authorization.

Disposition: CONDITIONAL, not DONE. H8 records local-only deployment as the reason when D1 is not activated. If shared deployment is selected before Phase 8, D1 becomes a mandatory pre-Phase-8 batch.

## 6. Dependency order and scheduling

Execute H0, H1, H2, H3, H4, H5, H6, H7, H8 in that order by default. H1 exclusions/retention constraints precede persistence; H2 runtime precedes cache concurrency work; H3 invalidation precedes mapping updates; H5 jobs reuse H1 resource limits; H6 builds on H3/H5 operational storage. H7 can be split into small polish fixes after the relevant contracts stabilize. This is task ordering, not authorization to spawn agents.

First work window: environment/baseline, input/API fixes, provider runtime and cache correctness. Second work window: efficient reads, UI reuse/loading and evidence usability. Jobs, review mutation, source persistence and final acceptance have explicit integration gates and may require further time. Do not call this a guaranteed two-day delivery; re-estimate after H0 with observed constraints.

At each batch boundary: show files changed, commands/results, screenshots or query evidence where useful, limitations, and next feature. No large all-in-one commit or approval request for unseen changes.

## 7. Complete disposition of the original 51 items

Original numbering is retained so this plan can be checked against the conversation.

| # | Original item | Batch / disposition |
| --- | --- | --- |
| 1 | Persistent embedding cache | H3 mandatory |
| 2 | Bounded caches | H3 mandatory |
| 3 | Correct cache invalidation | H3 mandatory |
| 4 | Independent semantic searches | H2/H3 mandatory |
| 5 | Frontend request caching | H3/H7 mandatory |
| 6 | Request deduplication | H3 mandatory |
| 7 | Reusable AI HTTP connections | H2 mandatory |
| 8 | AI concurrency limits | H2 mandatory |
| 9 | Evidence budgets/deduplication | H2 mandatory |
| 10 | Snapshot-aware answer caching | H3 optional after measurement; no stale-answer risk accepted |
| 11 | Precise AI failures | H2 mandatory |
| 12 | Retrieval evaluation | H8 mandatory |
| 13 | Performance and usage visibility | H0/H2/H8 mandatory |
| 14 | Faster project listing | H4 mandatory |
| 15 | Targeted Neo4j queries | H4 bounded parity-tested read paths; no subsystem rewrite |
| 16 | Background analysis jobs | H5 mandatory |
| 17 | Real progress | H5 mandatory |
| 18 | Duplicate-upload protection | H5 mandatory |
| 19 | Request timeouts | H1/H2/H5 mandatory; some provider timeouts already exist |
| 20 | Request/job cancellation | H3/H5/H7 mandatory within explicitly disclosed boundaries |
| 21 | Progressive graph exploration | H4 mandatory |
| 22 | Virtualized lists | H4 assessed at supported fixture sizes; implement when warranted |
| 23 | Parser resource limits | H1/H5 mandatory; existing upload/expansion bounds preserved |
| 24 | Scale performance checks | H0/H4/H8 mandatory within current schema limits |
| 25 | Lazy-loaded pages | H7 mandatory |
| 26 | Source preview drawer | H6 mandatory bounded retained excerpts |
| 27 | Shareable page state | H6/H7 mandatory; preserve existing partial deep links |
| 28 | Analysis-quality summary | H1/H5 mandatory |
| 29 | Evidence labels | H6 mandatory; verify and unify existing labels |
| 30 | Unified entity search | H6 mandatory deterministic project scope |
| 31 | Mapping review | H6 bounded manual requirement/code workflow with audit trail |
| 32 | Mappings upload | H1 mandatory; connect existing backend capability |
| 33 | Recovery states | H2/H5/H7 mandatory |
| 34 | Page error boundaries | H7 mandatory |
| 35 | Evidence reports | H6 mandatory Markdown/JSON first |
| 36 | Accurate demo statistics | H1/H7 mandatory |
| 37 | Accessibility | H7 mandatory |
| 38 | Privacy-aware exclusions | H1 mandatory |
| 39 | Retention/deletion policy | H1/H3/H5/H6 mandatory |
| 40 | Backup/restore | H6/H8 mandatory; preserve create-only import behaviour |
| 41 | CORS fix | H1 mandatory; verify cross-origin DELETE separately from proxy use |
| 42 | Reproducible setup | H0/H8 mandatory |
| 43 | Automated regression | H0/H8 mandatory; no nonexistent frontend test commands |
| 44 | Authentication | D1 conditional on shared deployment |
| 45 | Project access control | D1 conditional on shared deployment |
| 46 | Quotas/rate limits | D1 conditional; local concurrency/resource bounds already H1/H2/H5 |
| 47 | Finish Phase 7 acceptance | H8 mandatory |
| 48 | Change-impact analysis | P8 reserved; not pre-Phase-8 implementation |
| 49 | Revision/graph differences | P8 reserved |
| 50 | Stale-link review | P8 reserved; current snapshot/cache correctness remains mandatory here |
| 51 | Incremental parsing/graph updates | P8 planned optimization; full rebuild baseline first |

## 8. Contracts requiring review before their batch

- H1/H2: additive diagnostics/error fields, request bounds and frontend types.
- H3: cache identity/retention/configuration and frontend dependency choice; no external graph semantics change.
- H4: paginated summaries/entity lookup/neighbourhood response with direction/limits/truncation and stable cursor/order. Keep old endpoints compatible.
- H5: job creation/status/cancel/idempotency, worker lifetime and interrupted-job state; preserve synchronous upload and create-only graph import.
- H6: retained excerpt and export envelope versioning, manual mapping mutation/audit semantics and actual local versus authenticated reviewer identity.
- D1: verified identity/authorization model and any data migration before shared deployment.

Concrete endpoint names and schemas are proposed per batch after H0; this plan does not pretend they already exist. Reuse current contracts where possible; update shared/artifact_schema.json only if the approved ArtifactGraph contract actually changes.

## 9. Evidence and review records

For each Hn subfeature record: ID, state, owner, requirement, inputs/outputs, errors, non-goals, changed paths, test names, exact command, observed output, fixture revision/configuration, metrics, integration/browser evidence, limitations and review outcome.

States: PLANNED, IN_PROGRESS, BLOCKED, READY_FOR_REVIEW, DONE, CONDITIONAL, DEFERRED. Test values: PASS, FAIL, SKIPPED, NOT_RUN, BLOCKED. READY_FOR_REVIEW is not DONE. Historical passes do not replace a post-change regression run.

## 10. Existing verification commands

These commands are present in the repository/configuration. Listing them is not a claim they passed. Use a repaired approved Python environment, retaining this path only if repaired in place.

From the repository root:

```powershell
git status --short
.\backend\venv\Scripts\python.exe -m pytest backend/tests --ignore=backend/tests/test_m2_graph.py -q -rs -p no:cacheprovider
.\backend\venv\Scripts\python.exe -m pytest backend/tests/test_graph_retrieval.py backend/tests/test_documentation_intelligence.py -q -p no:cacheprovider
.\backend\venv\Scripts\python.exe -m pytest backend/tests/test_api.py backend/tests/test_parser_plugin.py -q -p no:cacheprovider
.\backend\venv\Scripts\python.exe -m pytest backend/tests/test_test_intelligence.py backend/tests/test_pytest_discovery.py -q -p no:cacheprovider
git diff --check
```

The offline command can still skip opt-in primary Neo4j checks. It is not full graph integration acceptance.

For real graph regression, configure only a confirmed disposable loopback Neo4j. The current primary fixtures are test_api.py (GRAPHTRACE_PHASE4_NEO4J_URI/PASSWORD), test_test_intelligence.py (GRAPHTRACE_PHASE5_NEO4J_URI/PASSWORD), and test_documentation_intelligence.py (GRAPHTRACE_PHASE6_NEO4J_URI; inspect its Settings construction for credentials before running). Do not copy credentials from .env into output or run tests on a shared database. Set the standalone suite NEO4J_URI/NEO4J_USER/NEO4J_PASSWORD and each primary fixture to the disposable instance, following PHASE_4_ACCEPTANCE.md and PHASE_5_ACCEPTANCE.md. Then:

```powershell
.\backend\venv\Scripts\python.exe -m pytest backend/tests -q -rs -p no:cacheprovider
```

Do not claim full acceptance if live tests skipped. Exact setup is recorded once the disposable endpoint is verified; no database is started or altered during this planning task.

From frontend:

```powershell
npm.cmd run lint
npm.cmd run build
```

`build` includes TypeScript checking. No frontend automated-test/E2E script is currently configured. H0 chooses/configures tooling; H8 records the resulting real command and connected-browser checklist. New feature-specific test files/benchmarks are added during the approved feature and documented before use.

## 11. Phase 8 entry gate

Enter Phase 8 when H0-H8 mandatory acceptance is passing and reviewed, or an explicit user decision records a bounded exception. Conditional/measurement-driven items require an honest disposition. D1 must pass if shared deployment was activated. No feature can be marked complete solely because its code exists.

Demonstrate a fresh analyzed project through requirements, architecture, code, tests, docs, useful no-LLM retrieval, grounded local answers, reliable persistence, recovery, deletion and source evidence. Preserve unrelated negative controls. Publish measured before/after results with limitations and final known blockers.

Phase 8 then owns two-revision fixtures, change detection, gained/lost/stale relationships, category-aware bounded impact traversal and baseline evaluation. Incremental work is compared to a correct full rebuild; identity continuity never automatically confirms old links.

## 12. Planning task handoff

Changed files: this plan only. Application behaviour: unchanged. Frontend lint/build passed with the warnings in section 3; backend tests BLOCKED before execution; live/browser/performance acceptance NOT_RUN. Review implementation scope and additive contract decisions before broad writes. First authorized implementation target after plan approval: H0 baseline recovery, followed by H1.
