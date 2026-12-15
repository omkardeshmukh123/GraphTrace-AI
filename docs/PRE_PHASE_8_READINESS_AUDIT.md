# Pre–Phase 8 readiness audit

**Verdict — READY FOR PHASE 8 WITH OWNER-APPROVED EXCEPTIONS.** The owner accepted the browser workflows, AI responses and perceived responsiveness for the current trusted local scope. The Windows regression and pinned Chrome sample passed. The owner approved proceeding with the outstanding checks listed below deferred.

Audited local revision `6e649b08feef9399b2774a71dccb75ec5596fbb5`, branch `main`, initially clean and tracking `origin/main`. All changes below are local. Phase 8 implementation is outside this audit.

## Coverage and scope

The [file and symbol ledger](PRE_PHASE_8_AUDIT_LEDGER.csv) enumerates the 177 tracked paths at baseline plus the two smoke scripts. It indexes 1,188 Python and JavaScript/TypeScript callable entries, including tests, lambdas, UI callbacks and declarations with bodies. The route column includes 45 decorated primary and compatibility route handlers. CSV line numbers refer to the audited working tree. The Chrome harness is inventoried as validation tooling. Tracked media and generated files have inventory entries only. Dependency trees, local credentials, build outputs and Git internals are excluded from source review.

The ledger records parameters, return syntax, explicit raises/catches, outbound calls and possible callers/test references by name. A matching method name is a search lead. It does not establish runtime dispatch or test coverage. JSX, callbacks, Python decorators, cross-process calls, shell scripts and HTTP routes require separate execution-path inspection. Only the paths and experiments described below received behavioral verification. Independent semantic review of every callable, callback and legacy function remains incomplete. No percentage of behavioral coverage is claimed.

The master specification and `GT_Modules.md` describe the product and ownership. The supported implementation comes from the integration contract, primary launcher, phase acceptance records, diary, hardening plan and current tests. The H0 environment blocker and the planning document's statement that there is no frontend test command are historical. The checked-in CI job now runs frontend tests.

| Area | Execution path and evidence | Remaining boundary |
| --- | --- | --- |
| M1 | ZIP validation → isolated workspace → parser worker → artifact pipeline. Source inventory, supported Python, JS/TS, Markdown, pytest discovery, malformed inputs, exclusions and diagnostics are exercised by parser/API suites. The pinned upload includes both sidecars. | Static support varies by language and construct. Dynamic dispatch, arbitrary test frameworks and general PDF extraction exceed accepted scope. |
| M2 | Shared model validates unique IDs, endpoints and requirement mapping direction. The primary writer and scoped adapters persist properties, enforce duplicate rejection and support transactional reads/writes. Disposable Neo4j suites cover rollback, restart and cross-project isolation. | Windows local fallback repaired below. Cross-process cache recovery and POSIX fallback runtime remain open. |
| M3 | Requirement mappings lead to code, tests and sections. BFS tracks visited nodes, depth and truncation. Search scopes candidates before pagination. Provider admission, fallback and parse errors are exercised separately from evidence retrieval. | Citation membership is validated. Whether a generated sentence follows from the cited text still needs claim-by-claim review. |
| M4 | Vite serves all eight project entry routes. Chrome verified ZIP upload, Docs keyboard selection, mobile layout, a graph deep link, search recovery, Tests and Traceability rendering, and dependency path invalidation. API request sharing and abort behavior passed Node tests. | Detailed acceptance for the remaining UI states is open. |
| Compatibility | The primary launcher uses `backend.app.main:app`. The independent `backend/main.py` imports the older routers and has a distinct startup/schema path. M2 graph writer and parser modules are still imported by the primary pipeline. Existing legacy snapshots also exercise architecture projection and not-evaluated test/doc results. | Standalone legacy server startup NOT_RUN. No evidence supports deleting these modules as a group. |
| Operations | Config, CORS, cleanup, source bounds, cancel-before-publish, retry keys, backup/restore and delete tests ran in disposable storage. Fixture code was parsed as input. | Multi-process deployment, abrupt host termination and production migration acceptance are outside the demonstrated configuration. |

## Findings and repairs

1. **High — create-only local publication could replace a concurrent import.** In `LocalGraphStore.save`, the hard-link fallback checked existence before calling `os.replace`. The concurrent temporary-file regression forced the fallback and observed two 201 outcomes. Windows now uses atomic no-overwrite rename. On other platforms without working hard links the store reports 503. The Windows rerun observed 201/409 and a readable snapshot. Changed `backend/app/graph/store.py` and `backend/tests/test_api.py`.
2. **High — unrelated test evidence.** `related_tests` followed containment through a document into unrelated code and selected every edge sharing an evidence pair. The failing regression returned an extra test through that document. The query now bounds code ownership, accepts test-case targets, chooses a deterministic shortest candidate path and returns the typed steps used. Changed `backend/app/graph/test_queries.py` and `backend/tests/test_test_intelligence.py`.
3. **Medium — provider response shape could discard the user's evidence.** A simulated HTTP 200 containing an array caused `_generate` to raise AttributeError and Ask AI returned HTTP 500. Response and usage object validation now returns `invalid_output` with project evidence. Changed `backend/app/graph/answers.py` and `backend/tests/test_graph_retrieval.py`.
4. **Medium — Dependencies could show a path for the previous selection.** Selector changes retained the prior result and a delayed promise could repopulate it. Failed dependency requests retained old traversal data, and an absent response displayed a reachable count of −1. Updated `frontend/src/pages/Dependencies.tsx` to invalidate stale results and distinguish request failure from an empty result. Chrome held a successful path response, changed the target, released the response and verified that the previous result stayed hidden. The original pair still returned a one-step path.
5. **High — project scope in compatibility graph reads.** Two disposable projects with a common ID prefix exposed incorrect membership in `GraphQueryEngine.get_graph_data`. The standalone component route also discarded the project parameter and its query lacked a scoped lookup. The graph query now checks exact project membership, retaining an exact-ID fallback for older repository roots. Component detail, neighboring nodes, architecture edges, counts and tree children use project scope. An unknown component in this scope yields HTTP 404. Changed `backend/knowledge_graph/queries.py`, `backend/api/graph.py` and `backend/tests/test_m2_graph.py`. Global entity endpoints in the standalone local API retain their original global contract.

6. **High — transient storage errors could mark published analysis jobs failed.** Startup recovery treated every store error as a missing project. The regression reproduced the failure with a 503 response from the store. Recovery now preserves jobs for retry on a temporary store failure. Changed `backend/app/analysis_jobs.py` and `backend/tests/test_hardening.py`.
7. **Medium — the app header overflowed at narrow widths.** Chrome measured a 1,429 px page at a 390 px viewport even though the Docs panes stacked. The header now wraps its controls and confines horizontal scrolling to the navigation row. The same check passed after the change to `frontend/src/index.css`.

## Phase matrix

| Phase | Supported outcome | Status and evidence |
| --- | --- | --- |
| 1 | Basic repository understanding | PARTIAL — pinned upload → real graph → running frontend HTTP passed. Visual exploration open. |
| 2 | Code intelligence | PARTIAL — parser, dependency traversal, negative controls and storage regression passed. Chrome verified path calculation and delayed-response invalidation. Remaining explorer UI states are open. |
| 3 | Requirements | PARTIAL — explicit mappings, conflicts and trace paths passed. Browser review workflow open. |
| 4 | Architecture | IMPLEMENTED_AND_VERIFIED for the previously accepted static scope. Current parser, legacy projection and graph suites passed. Current browser interaction checks are NOT_RUN. |
| 5 | Test intelligence | PARTIAL — supported pytest evidence and storage pass, including the new exclusion regression. New repair awaits review. |
| 6 | Documentation | PARTIAL — extraction, scoped ranking, provenance and fallback pass. Chrome verified scoped retrieval and provider fallback. Live local semantic retrieval is deferred. |
| 7 | GraphRAG | PARTIAL — deterministic fixtures, provider contracts and live hosted synthetic checks pass. Live local generation is deferred. Broader claim review remains open. |

## Hardening disposition

The original numbering follows the [hardening plan](PRE_PHASE_8_HARDENING_PLAN.md#7-complete-disposition-of-the-original-51-items). Verification describes the supported slice measured or tested. Human acceptance is a separate gate.

| ID | Item | Disposition | Evidence or remaining check |
| --- | --- | --- | --- |
| 1 | Persistent embeddings | IMPLEMENTED_AND_VERIFIED | SQLite restart and reuse test |
| 2 | Bounded caches | PARTIAL | Eviction tested against serialized payload size. Physical SQLite size and whole-process memory open. |
| 3 | Cache invalidation | PARTIAL | Content/model keys, project deletion and frontend invalidation tested. Multi-process and corrupt database recovery open. |
| 4 | Independent searches | IMPLEMENTED_AND_VERIFIED | Slow embedding in another project and per-project locks |
| 5 | Frontend request caching | PARTIAL | Read cache isolation tested. Cross-page interaction open. |
| 6 | Request deduplication | IMPLEMENTED_AND_VERIFIED | Two consumers share graph read and one can abort |
| 7 | Pooled HTTP connections | IMPLEMENTED_AND_VERIFIED | ProviderRuntime lifespan and provider contract tests |
| 8 | Provider admission limits | IMPLEMENTED_AND_VERIFIED | Timeout and release under saturation |
| 9 | Evidence budgets | IMPLEMENTED_AND_VERIFIED | Retrieval caps item count and excerpt length, flags truncation |
| 10 | Answer cache | CONDITIONAL | Optional after retention and benefit decision |
| 11 | Provider failures | IMPLEMENTED_AND_VERIFIED | Busy, timeout, rejection, invalid output and citations. New malformed envelope regression. |
| 12 | Retrieval evaluation | PARTIAL | Versioned deterministic cases and negative controls. Human claim support evaluation open. |
| 13 | Performance visibility | PARTIAL | API sample and synthetic timings. Whole-process memory open. |
| 14 | Project listing | IMPLEMENTED_AND_VERIFIED | Local summary metadata caching, Neo4j aggregate read and benchmark |
| 15 | Targeted graph reads | IMPLEMENTED_AND_VERIFIED | Scoped neighborhood and preview parity in disposable DB suite |
| 16 | Background jobs | IMPLEMENTED_AND_VERIFIED | Chrome verified close, reload, status retry, cancellation, resubmission and background publication. The owner confirmed the reported issue was resolved. |
| 17 | Progress | IMPLEMENTED_AND_VERIFIED | Chrome observed the parsing stage before and after reload and saw the dashboard refresh on publication. The owner accepted the upload fix. |
| 18 | Duplicate upload protection | IMPLEMENTED_AND_VERIFIED | Idempotency conflict, replay and create-only tests |
| 19 | Timeouts | PARTIAL | Parser termination and provider transport tests. Total wall-clock provider deadline unestablished. |
| 20 | Cancellation | PARTIAL | Worker cancellation before publish, independent frontend reads. Active provider can finish after abort. |
| 21 | Progressive graph exploration | PARTIAL | Bounded API tested. Browser expansion and rendering open. |
| 22 | Virtualization | CONDITIONAL | Decision depends on measured browser rendering |
| 23 | Parser resource limits | PARTIAL | Archive counts, expanded bytes, per-file and timeout bounds. OS memory ceiling open. |
| 24 | Scale | PARTIAL | 5,000-node local graph measured. Latency guardrail and rendering open. |
| 25 | Lazy pages | IMPLEMENTED_AND_VERIFIED | App lazy routes, separate bundles emitted |
| 26 | Source previews | PARTIAL | Project-scoped excerpt retrieval and backup verified. Drawer and navigation open. |
| 27 | Shareable state | PARTIAL | Scoped route and query parameters present. Browser history and full page-state review open. |
| 28 | Quality summary | IMPLEMENTED_AND_VERIFIED | Static discovery outcomes and exclusion counters tested |
| 29 | Evidence labels | PARTIAL | Legacy, unmapped and ambiguity cases tested. Visual consistency open. |
| 30 | Entity search | PARTIAL | Types, scoped API search and qualified references. Connected picker open. |
| 31 | Mapping review | PARTIAL | Manual map/remove, optimistic conflict, audit history on both stores. Browser open. |
| 32 | Manual mappings sidecar | PARTIAL | Chrome selected both sidecars. The published snapshot resolved REQ-001 to the expected implementation. Invalid-sidecar UI remains open. |
| 33 | Recovery | PARTIAL | Provider and job API fallbacks tested. Chrome verified Docs failure, retry and keyword fallback. Remaining UI recovery cases are open. |
| 34 | Page error boundary | IMPLEMENTED_BUT_UNVERIFIED | Route-scoped boundary and reload control compiled. Failed-chunk interaction open. |
| 35 | Evidence exports | PARTIAL | Markdown/JSON routes exist. Browser downloads open. |
| 36 | Sample statistics | IMPLEMENTED_AND_VERIFIED | Upload dialog reads project summary. Sample graph counts measured. |
| 37 | Accessibility | PARTIAL | Chrome verified Docs arrow-key selection, focus and 390 px reflow. Full keyboard and visual acceptance remains open. |
| 38 | Input exclusions | IMPLEMENTED_AND_VERIFIED | Archive, sensitive path and parser exclusion regression in hardening tests |
| 39 | Retention | PARTIAL | Terminal job inputs and normal temp cleanup tested. Abrupt process termination and physical reclamation open. |
| 40 | Backup and restore | IMPLEMENTED_AND_VERIFIED | Snapshot properties and review history, create-only conflict, rollback and restart tested |
| 41 | CORS | IMPLEMENTED_AND_VERIFIED | DELETE preflight and unapproved origin tests |
| 42 | Reproducible setup | PARTIAL | Existing Windows environment, package declarations and lock verified. Clean install NOT_RUN. |
| 43 | Automated regression | PARTIAL | Local checks pass. Remote CI run NOT_RUN. |
| 44 | Authentication | CONDITIONAL | Owner selected trusted local-only deployment. D1 is inactive. |
| 45 | Project ACL | CONDITIONAL | D1 is inactive under the local-only decision. |
| 46 | Per-user quotas | CONDITIONAL | D1 is inactive under the local-only decision. |
| 47 | Phase 7 acceptance | PARTIAL | Graph paths and provider contracts tested. Local generation and human claim review open. |
| 48 | Change impact | DEFERRED_TO_PHASE_8 | Phase 8 |
| 49 | Revision comparison | DEFERRED_TO_PHASE_8 | Phase 8 |
| 50 | Stale-link review | DEFERRED_TO_PHASE_8 | Phase 8 |
| 51 | Incremental updates | DEFERRED_TO_PHASE_8 | Phase 8 |

## Reproduction and observed checks

From the checkout root, the CI install commands are `python -m pip install -r backend/requirements-dev.txt` and `npm ci --prefix frontend`. Install was NOT_RUN. The existing environment passed `backend/venv/Scripts/python.exe -m pip check`. Root dependency and devDependency declarations matched the checked-in frontend lock. The backend suite checks generated artifact schema consistency. Primary startup uses `python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000` with the configured parser and `npm.cmd --prefix frontend run dev`.

```powershell
$bundle = (Get-ChildItem $env:TEMP -Directory -Filter 'graphtrace-phase5-*' | Select-Object -First 1).FullName
$java = (Get-ChildItem -LiteralPath $bundle -Directory -Filter 'jdk-*' | Select-Object -First 1).FullName
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory "$bundle/neo4j-community-5.26.0" -JavaDirectory $java
backend/venv/Scripts/python.exe -m pytest backend/tests/test_test_intelligence.py backend/tests/test_graph_retrieval.py -k 'actual_evidence_edges or malformed_provider_envelope' -q --tb=short -p no:cacheprovider
backend/venv/Scripts/python.exe -m pytest backend/tests/test_api.py -k hardlinks_unavailable -q -p no:cacheprovider
backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'
backend/venv/Scripts/python.exe -m scripts.hardening_baseline --samples 30 --warmups 5 --extra-nodes 4999
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
git diff --check
```

- Full backend baseline **178 passed**, intermediate **180**, **181** and **183 passed**, final **184 passed**, zero skips in each full run. Disposable Neo4j Community 5.26.0 on loopback port 17687. One existing Starlette/AnyIO deprecation warning. Focused checks covered evidence, provider response shape, concurrent publication, compatibility graph scope and transient analysis-job recovery.
- Frontend Node tests **2 passed**, lint passed, TypeScript and Vite production build passed. The new `scripts/audit_sample_workflow.py` exercised actual loopback Vite → FastAPI → parser → temporary local storage → requirement evidence. Expected login implementation, two authentication tests, authentication documentation and unrelated-order/inventory exclusions passed. All eight project routes returned the SPA shell.
- Fixture `cfc2766a7ee6d8ba2a48984abdf6608ac9bef34f:sample_project`, ZIP SHA-256 `48c8ce7f242e8245f76e64468c885fdfc17c5628d311d9ea11b5f6023bb985bc`. Sample graph 317 nodes and 611 relationships. One local benchmark with 30 requests after five warmups measured medians of 2.580 ms for listing, 13.703 ms for the sample graph and 9.434 ms for depth-two dependencies. For 5,000 synthetic nodes the full graph measured 140.370 ms and the bounded preview 48.106 ms. Concurrent regression activity and differing host load preclude attributing timing differences to the repairs.
- A supplementary local in-process Python call trace associated 411 ledger rows with test contexts. This run used `backend/venv/Scripts/python.exe -m pytest backend/tests --ignore=backend/tests/test_m2_graph.py -q -rs -p no:cacheprovider` under profile hooks. It passed 163 tests and skipped six disposable-database cases. The separate full run included the live database cases. Absence from the trace can reflect worker subprocesses, framework dispatch or exclusions.
- Live hosted verification ran the synthetic fixture in `backend/venv/Scripts/python.exe -m scripts.live_openai_smoke --live`, observing the Ask responses alongside their cited excerpts. Both answers reported a 15-minute renewal window and cited text explicitly giving that duration. The second request read 4,222 cached tokens. Semantic search ranked “Session renewal” first. This is evidence for two narrow factual claims on synthetic material.
- Headless Chrome over DevTools Protocol passed the connected sample run with Vite, FastAPI, the real parser and disposable local storage. It verified ZIP and sidecar upload, Docs focus and source evidence, REQ-001 exclusions, 390 px reflow, a graph deep link, loading, network error and retry, no matches, unavailable-provider fallback, Tests and Traceability rendering, and dependency path invalidation. Screenshot comparisons and the full browser state matrix are NOT_RUN.
- The loopback Ollama tags request failed to connect. The project owner confirmed that no local model is installed and deferred live local generation and embedding verification. Both checks are NOT_RUN. Chrome verified the unavailable-provider fallback.
- Human review remains open for the repairs, claim support and mandatory H8 checks that are still pending. Phase 8 entry requires closure or a recorded bounded exception for each mandatory gap.

## Owner review on 2026-12-15

| # | Review outcome | Disposition |
| --- | --- | --- |
| 1 | Uploading the same project twice showed no warning and created two dashboard entries. | READY_FOR_REVIEW. Dashboard ZIP uploads now reject an identical analysis fingerprint with a clear HTTP 409 message. |
| 2 | Requirement and test traceability show actual evidence edges. | Accepted by the owner. |
| 3 | Ask AI presents evidence clearly. | Accepted for presentation. Claim-by-claim support review remains open. |
| 4 | The owner could not determine the dependency-path outcome. | Human review pending. The connected delayed-response test passed. |
| 5 | Graph queries are sensitive to phrasing and capitalization, including requirement lookups. | Open. Owner observation recorded. |
| 6 | The project is responsive on mobile without page-wide horizontal scrolling. | Accepted by the owner. |
| 7 | Graph interaction is satisfactory for now. | Further graph interaction work deferred at the owner's request. |
| 8 | Following Ask AI evidence and returning loses the conversation. Evidence download omits the answer. | READY_FOR_REVIEW. The active transcript is stored per project in the browser tab session. Back and reload restore it, New conversation clears it, and Save response downloads Markdown with the answer and citations. |
| 9 | Some gradients should be reduced for a cleaner UI. | READY_FOR_REVIEW for Ask AI. The welcome and reply icons use a flat accent fill. |
| 10 | Live local AI is deferred. | Local generation and embeddings remain NOT_RUN. |
| 11 | GraphTrace is intended for trusted local use only. | D1 shared-deployment work is inactive. Hosted provider verification is historical evidence and does not establish local data handling. |

### Follow-up evidence for H5 and H7

- The hardening regression reproduced HTTP 202 for a duplicate ZIP submitted with a fresh retry key. The job handler now checks the recorded analysis fingerprint while reserving the job. It preserves retries with the original key, distinguishes in-progress work from a finished import, and permits changed inputs and re-upload after deletion. It does not match regenerated ZIPs with different bytes, remove existing duplicates, or change the synchronous analysis API. Changed `backend/app/analysis_jobs.py` and `backend/tests/test_hardening.py`.
- The browser regression reproduced the lost Ask AI transcript after following a citation. The fixed run verified Back, reload, project separation, clearing the conversation, and downloading the response. A real provider-unavailable result exercised evidence export. A scripted generated answer with actual fixture evidence exercised downloading the answer text and numbered citation. This was a UI export check. Live generation remains deferred. Changed `frontend/src/pages/AskAI.tsx`, `frontend/src/pages/AskAI.css` and `scripts/audit_browser.mjs`.
- Reproduction uses the Chrome and disposable Neo4j commands above and `backend/venv/Scripts/python.exe -m pytest backend/tests/test_hardening.py -q -p no:cacheprovider`. The focused run passed 14 tests. The final disposable Neo4j regression passed 184 tests with zero skips and one existing AnyIO deprecation warning. Chrome, both frontend tests, lint, build and `git diff --check` passed. These fixes await owner review.

### Subsequent owner review and upload follow-up

- The owner accepted the AI responses and AI-assisted traceability they reviewed, and reported completing their H0–H8 review. They found a remaining defect in upload close, cancel and retry. The labeled retrieval evaluation remains a separate technical check.
- The dashboard and header now use one upload dialog and one job tracker per tab. Closing keeps progress polling active, reload resumes the known job, and publishing while closed updates the project list without changing the current page. A missing job releases the form, a temporary status error offers Retry status, and cancellation releases the form for another upload.
- The Chrome regression first reproduced a stale job leaving Analyze disabled. The fixed run passed stale-job recovery, a simulated HTTP 503 status error followed by a real status retry, closing and reloading during a controlled parser test, cancellation through the real API, resubmitting the cancelled ZIP, and real sample publication in the background. The focused hardening suite and frontend tests, lint, build and `git diff --check` passed. The owner confirmed that the reported upload issue was resolved.

### Final owner feedback and Ollama exception

- The owner reported that the remaining browser workflows worked without issues. This records human acceptance of mapping review, export and restore, and deletion persistence after restart. The automated Chrome coverage remains the set listed above.
- The owner reported no noticeable lag in local use. This records acceptance of perceived responsiveness. Comparable measurements and whole-process memory checks remain open.
- The owner explicitly approved a Phase 8 entry exception for live Ollama generation and embedding checks while no local model is installed. Both remain NOT_RUN. No Ollama implementation is requested for this milestone. Revisit the exception when local-model support is scheduled. The exception is limited to these live-provider checks.
- The owner reviewed the three remaining technical items and accepted the current evidence for Phase 8 entry. Broader labeled retrieval evaluation is deferred beyond the existing deterministic and manual review. Clean setup verification is deferred beyond the existing Windows environment checks. Comparable performance and whole-process memory verification is deferred beyond the recorded benchmarks and local responsiveness review. Each outstanding check remains NOT_RUN and may be revisited before expanding beyond trusted local use or making stronger claims in its area.
