# GraphTrace AI — Remaining Work and Project Closeout Plan

Date: 2026-12-24

Status: Confirmed remaining implementation scope. C1 and C5 are READY_FOR_REVIEW within their verified local scopes. Remote CI acceptance, C2–C4 and final owner acceptance remain open.

The eight core phases have been implemented within their documented supported scopes. Phase 8 is currently READY_FOR_REVIEW. The latest recorded disposable Neo4j regression passed 216 backend tests with zero skips, and all 34 frontend unit tests, lint, production build and connected Chrome acceptance passed. Sessions 21 and 22 were pushed in checkpoint `6267e04`.

This document consolidates the project specification, module roadmap, development guide, hardening plan, acceptance records, repository implementation and the owner's latest scope clarification. The five items below define the remaining implementation required for project closeout. Broader refinements and extensions require their own prioritization.

## 1. Confirmed remaining implementation

| ID | Priority | Ownership | Remaining feature | Current state |
| --- | --- | --- | --- | --- |
| C1 | High | M1, M2 | Complete Python dependency and inheritance extraction | READY_FOR_REVIEW. Python AST declarations, relative/absolute imports, aliases, direct and resolved method calls, and known inheritance paths are implemented. Dynamic or ambiguous behavior remains explicitly partial. |
| C2 | High | M3, M4 | Strengthen GraphRAG retrieval beyond entity-name matching | Partial. Ask AI supports project inventories, named entities, requirements and their linked tests/docs. Semantic ranking currently concentrates on documentation. General graph-backed question retrieval, hybrid ranking and dependency-path context need expansion. |
| C3 | High | M1, M2, M3, M4 | Implement individual API endpoint intelligence and API impact analysis | Partial. Architecture detection identifies API surfaces and route files. Individual endpoint identities, HTTP methods, route paths, handler mappings and endpoint-specific impact are missing. |
| C4 | High | M1, M2, M3 | Implement incremental graph updates across revisions | Partial. Edited-file preview reparses changed source, while publication performs a full reconstruction. Cross-revision artifact reuse and dependency-aware invalidation remain outstanding (hardening item 51). |
| C5 | High | Integration | Fix the GitHub Actions dependency installation order | READY_FOR_REVIEW. The workflow installs the pinned frontend dependencies before running backend regression. Clean frontend installation and local regression passed. Remote CI acceptance remains pending. |

### C1 — Python dependency and inheritance extraction

- Extract project-local absolute/relative imports, aliases, named functions, class methods and statically resolvable inheritance from Python ASTs.
- Resolve direct calls, local declarations, qualified receivers and inherited members where source evidence identifies the target. Account for shadowing, duplicate declarations, rebinding and ambiguous targets.
- Preserve established graph identities, original edge direction and source locations. Use actual `IMPORTS`, `CALLS` and `EXTENDS` relationships where supported, with provenance and explicit uncertainty for incomplete extraction.
- Verify the authentication controller impact gap identified by the pinned baseline. If its receiver remains unresolved, report the missing source evidence and keep the link a review candidate rather than guessing.
- Acceptance: real imported fixtures cover relative imports, aliasing, inheritance, direct and cross-file calls, malformed input and unrelated negative controls. Dependency and Change Impact reports must traverse stored edges correctly on both supported graph stores.

#### C1 implementation verification — Session 24, 2026-12-24

The Python parser extracts unique top-level classes and named synchronous or asynchronous functions and direct class methods from the AST. Existing qualified references and project-scoped identities are retained. Imports produce file-to-file `IMPORTS`, known bases produce child-to-base `EXTENDS`, and direct or statically resolved methods produce caller-to-callee `CALLS` with source ranges and `static_analysis` provenance.

The resolver supports absolute and relative project-local modules, aliases, re-exports, local imports, constructed receivers, typed arguments and constructor fields, and statically known inherited methods. Multiple known bases use C3 method ordering; shadowing, rebinding, duplicate declarations, unresolved bases and malformed source are handled conservatively. Per-file `dependency_extraction` reports partial or not evaluated where evidence is incomplete. Python runtime dispatch, external packages, arbitrary monkey patching, nested scope and comprehension calls, and dynamic import behavior remain outside the complete static-resolution scope.

The connected browser exposed a duplicate review candidate when one test was represented by both a code `FUNCTION` reached through `CALLS` and its `TEST_CASE` reached through `TESTED_BY`. Impact reports now count the same qualified source definition once if both paths are present. Both stored nodes and relationships remain available. A code-only dependent still appears if there is no linked test-case path.

| Check or command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_python_dependencies.py -k local -q -p no:cacheprovider` | Initially failed because the required import, call and inheritance edges were absent. The corrected real-import test passed with source locations, upstream/downstream dependency queries, reverse impact, changed call-target link review and original snapshot preservation. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_python_dependencies.py -k excludes -q -p no:cacheprovider` | Initially failed for an unconventional receiver name, and later exposed writes hidden by duplicate method declarations. The corrected test passed for C3 inheritance ordering, re-exports, same-line construction, shadowing, duplicate declarations and overwritten receivers. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_change_impact.py -k twice -q -p no:cacheprovider` | Failed before the duplicate-candidate fix. The corrected focused test passed and preserved the original graph and unrelated same-name definitions. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_python_dependencies.py backend/tests/test_parser_plugin.py backend/tests/test_change_impact.py -k 'not neo4j' -q -p no:cacheprovider` | 33 passed, one Neo4j case deliberately deselected before the disposable regression. |
| `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <disposable Neo4j 5.26.0 directory> -JavaDirectory <disposable JDK directory>` | Final complete backend regression passed 220 tests with zero skips and the existing Starlette deprecation warning. Includes the actual Python dependency fixtures on both stores and the impact-count regression. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --self-check` | First run exposed duplicate impact-test rows. Corrected connected run passed original Python self-method call evidence, stored impact, source navigation, draft/revision comparison, test impact, Git and actual checked-in GraphTrace repository analysis. |
| `npm --prefix frontend test`, `npm --prefix frontend run lint`, `npm --prefix frontend run build` | 34 tests passed; lint and build passed with the existing large-chunk warning. |
| `backend/venv/Scripts/python.exe -m scripts.phase8_baseline --samples 10` | Passed. The pinned sample produced 317 nodes and 645 relationships versus 317 nodes and 614 relationships in Session 22. All returned path edges were stored graph evidence. Nine historical login links required review, the unrelated order test remained unchanged, and preview/full reconstruction agreed on the modified login function. |
| `git diff --check` | Passed. |

The final labeled CloudScale evaluation still found four of six relevant targets and zero false positives among eight labeled negatives, with depth 3 and `truncated=true`. `AuthController.handle_login` remains unresolved because its injected `auth_service` receiver has no verified type or construction evidence in the pinned source. The architecture section without a file-qualified login reference remains the other miss. The added relationships improve available static dependency evidence. The small labeled evaluation establishes recall only within the labeled dataset. The recorded median request latency was 25.147 ms for graph impact and 32.185 ms for the changed-file heuristic. These are local fixture measurements only. The full baseline and historical snapshots remain unchanged.

### C2 — GraphRAG retrieval and reasoning

- Retrieve relevant requirement, code, test, document and architecture evidence for natural-language questions, including queries without exact entity names.
- Combine project-scoped lexical and semantic retrieval with bounded graph traversal. Include actual dependency paths for questions about callers, dependencies and impact.
- Keep citations tied to original source ranges and stored graph paths. Distinguish ambiguity, unsupported questions, unavailable evidence and provider failure. Similarity can rank evidence but cannot establish a graph relationship.
- Preserve caching, provider settings, existing Docs search and the useful deterministic retrieval fallback. Hosted provider calls follow the owner's existing authorization and local-data rules.
- Acceptance: source-reviewed evaluation cases include paraphrases, dependencies, architecture, code behavior, tests/docs, ambiguous entities and unrelated-project controls. Verify retrieval and citation support, provider fallback and the connected Ask AI workflow. Record measured results and remaining misses.

### C3 — API endpoint intelligence and impact

- Start with statically identifiable routes in the supported Python and JavaScript/TypeScript code. Extract method, route path, framework, handler reference and evidence location.
- Establish endpoint-to-handler and appropriate component relationships. Introduce the necessary shared contract additions with compatibility and schema checks.
- Include affected API endpoints in dependency, architecture, requirement and change-impact results when the graph contains a supporting path.
- Make endpoint identities stable within each snapshot, distinguish route changes across revisions and retain original evidence for link review.
- Acceptance: real fixtures have multiple routes, shared handlers, route parameters and unrelated endpoints. Verify endpoint identity, source navigation, impacted API inclusion and exclusion, and compatible local/Neo4j storage and frontend reports. Dynamic or unresolved routes remain explicit limitations.

### C4 — Incremental graph updates across revisions

- Establish an independent full-rebuild comparator for changed, added, removed, moved and renamed files.
- Use verified content fingerprints and parser/configuration compatibility to reuse unchanged extraction work. Recompute affected dependencies, architecture context, test/doc mappings and revision-link evidence when their inputs change.
- Preserve complete immutable historical snapshots, create-only imports and current duplicate rejection. A revised snapshot should contain the same evidence as a correct full re-analysis. In-place graph mutation is a separate architectural decision if it would compromise historical review.
- Handle invalidated files, ambiguous symbol matches, parser version changes, interrupted jobs and rollback. Retain the full rebuild path when incremental reconstruction cannot be established safely.
- Acceptance: compare incremental and independent full-rebuild artifacts and edges on both graph stores. Verify stale-edge removal, unchanged artifacts, original source preservation and provider-independent operation. Record actual reuse, latency, resource measurements and equivalence limitations.

### C5 — GitHub Actions dependency installation order

- Update `.github/workflows/hardening-checks.yml` so the pinned frontend dependencies are installed before backend tests invoke the TypeScript compiler.
- Keep the existing Python installation, disposable Neo4j service, backend regression, frontend unit/lint/build checks and diff validation.
- Acceptance: a clean checkout installs the declared dependencies using the documented order. The complete regression passes, including JavaScript/TypeScript tests, and a real GitHub Actions run is recorded once authorized.

#### C5 implementation verification — Session 23, 2026-12-24

The original workflow order assertion failed because frontend dependency installation followed backend pytest. The same assertion passed after moving `npm ci --prefix frontend` ahead of pytest. The Python installation, Neo4j service configuration and all existing verification steps were retained.

| Check or command | Observed result |
| --- | --- |
| PowerShell `Get-Content -Raw '.github/workflows/hardening-checks.yml'` and order assertion for `run: npm ci --prefix frontend` preceding `run: python -m pytest backend/tests` | Failed before the edit and passed afterward. |
| `npm ci --prefix <disposable frontend directory> --offline --no-audit --no-fund` | Passed. A new temporary directory containing only the checked-in frontend package manifest and lockfile installed 138 packages from the existing npm cache. |
| `node <disposable backend/artifact_intelligence/javascript_ast.cjs>` with a one-function TypeScript source fixture on stdin | Passed against the freshly installed compiler. The parser returned `parsed` and identified the `run` function. The disposable files were cleaned up. |
| `backend/venv/Scripts/python.exe -m pip check` | Passed. No broken requirements found in the existing Python environment. |
| `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <disposable Neo4j 5.26.0 directory> -JavaDirectory <disposable JDK directory>` | 216 backend tests passed, zero skips, with one existing Starlette deprecation warning. The test instance was stopped by the runner. |
| `npm --prefix frontend test` | 34 passed. |
| `npm --prefix frontend run lint` and `npm --prefix frontend run build` | Passed with the existing large-chunk build warning. |
| `git diff --check` | Passed. |

The fresh frontend check used Node.js 24.19.0 and npm 11.5.2 on Windows. A clean Python installation and the hosted Ubuntu GitHub Actions execution remain NOT_RUN. The existing local Python environment was used for the disposable Neo4j regression. C5 is READY_FOR_REVIEW pending the authorized remote workflow and owner acceptance.

## 2. Recommended execution order

1. C5 — Fix the test dependency order first so the remaining changes can use a reproducible regression pipeline.
2. C1 — Strengthen Python dependency and inheritance evidence, which is a prerequisite for accurate grounded reasoning and API impact.
3. C3 — Build endpoint identities and API evidence on the improved code graph.
4. C2 — Extend GraphRAG to retrieve and explain the available code, architecture, dependency and API evidence.
5. C4 — Introduce incremental reconstruction after the changed artifact and relationship contracts are established.
6. Run final cross-module acceptance and obtain owner review.

Each implementation slice should follow the existing test-first workflow and preserve the previously accepted behavior. Mark implemented slices READY_FOR_REVIEW until their evidence and owner acceptance satisfy the completion gate.

## 3. Additional findings from the planning audit

These items were identified in the broader specification and implementation review. They are useful follow-ups and can support the confirmed features where relevant. The five confirmed items in Section 1 take priority. These findings do not automatically expand the completion gate.

| Area | Additional refinement |
| --- | --- |
| Code intelligence | Improve JS/TS interfaces, CommonJS, dynamic imports, overloads and complex declarations where static evidence is available. |
| Requirements | Retain complete Markdown SRS descriptions, classifications, metadata and source ranges. Extend requirements extraction to actors/use cases where useful. |
| Requirement mapping | Provide project-scoped, evidence-backed mapping suggestions with explicit user review. Keep existing manual mappings and provenance intact. |
| Documentation | Improve resolution of unique fully qualified inline symbols without a file-qualified reference. Preserve unresolved and ambiguous states. This is one of the open findings from the Phase 8 evaluation. |
| Documentation/API | Connect supported endpoint entities to actual documentation and expose missing or unmapped API documentation with accurate evidence semantics. |
| Impact evaluation | Expand the labeled two-revision evaluation to additional relevant code, API, requirement, test and documentation changes and unrelated negative controls. |
| Git history | Improve shallow history navigation, tags, older commit fetching and comparisons of arbitrary retained commit pairs. |
| Performance | Address large UI chunks and assess scalable rendering and list behavior using observed workloads. |
| Documentation upkeep | Reconcile outdated README, frontend instructions, presentation phase claims and test counts with the final accepted implementation. |

The Phase 8 baseline currently includes six labeled positive and eight labeled negative review targets. Graph impact found four relevant targets and zero labeled false positives. The missed targets are an untyped injected Python receiver (`AuthController.handle_login`) and an architecture section without a file-qualified login reference. These results describe the pinned CloudScale case only; the script records the traversal bound and unlabeled results separately.

## 4. Remaining hardening and verification

The owner has accepted the H0–H8 local development milestone with the previously documented exceptions. The following are residual technical checks and engineering limits, using the original item numbers from the 51-item hardening plan.

| Items | Remaining work or verification |
| --- | --- |
| 2–3 | Verify physical embedding cache storage bounds, corruption recovery, multiprocess behavior and deletion/reimport invalidation. |
| 12–13 | Broader labeled retrieval and claim-support evaluation, comparable workload timings and whole-process memory measurement. |
| 19–20 | Verify total provider deadlines and interruption behavior, active provider request cancellation limitations and isolated parser-process cleanup. |
| 22, 24 | Measure larger-project rendering and latency against documented bounds; assess whether list virtualization is justified. |
| 23 | OS-level parser resource isolation and memory ceilings where feasible within the supported local runtime. |
| 27, 29, 33–34, 37 | Complete residual shareable navigation, evidence-label consistency, recovery-state and accessibility verification, including keyboard and representative narrow-screen behavior. |
| 39 | Verify abrupt interruption cleanup, physical reclamation and retained-source storage bounds. GitHub history cache management already exists; retained source bundles have separate storage behavior. |
| 42–43 | Fresh setup from pinned dependencies and a real CI run with complete backend/frontend regression. C5 addresses the known installation-order defect. |
| 47 | Broader retrieval evaluation remains outstanding. Local-model verification is an owner-approved exception; hosted and deterministic workflows have recorded acceptance evidence. |
| 51 | Incremental parser/graph updates remain outstanding and are covered by C4. |

Items 48–50 (change impact, revision comparisons and stale-link review) are implemented and READY_FOR_REVIEW for the supported scope. Existing owner acceptance of earlier phases and browser workflows remains recorded in the corresponding acceptance records. No additional human reviews are inferred from those historical decisions.

## 5. Final human acceptance and release checks

- Verify native local Git folder selection on the actual desktop. The automated browser checks exercised a simulated selection at the native boundary.
- Perform private GitHub repository authentication acceptance if a private repository and authorized read-only token are available. Public GitHub imports, cache clearing and retained snapshot source were already verified.
- Review JS/TS and improved Python graph extraction on actual supported projects, including modified/renamed/removed symbols and dependency paths.
- Review the completed C1–C4 workflows through the live frontend, including API impact and GraphRAG citations, and verify unchanged/unrelated artifacts remain excluded.
- Verify incremental publication, historical source, revision comparison, stale-link review decisions and graph equivalence with independent full analysis.
- Complete the final regression on disposable Neo4j, frontend units/lint/build, connected browser acceptance and a clean setup/CI run. Record unavailable checks and their genuine prerequisites.
- Obtain Phase 8/final owner acceptance. Update acceptance records, development diary, README and presentation material with observed results.
- Commit and push the approved closeout changes when authorized. Sessions 21 and 22 were pushed in checkpoint `6267e04`.

## 6. Optional extensions outside the confirmed closeout scope

The owner explicitly identifies PDF support, additional programming languages, Jest, JUnit, Ollama and multi-user functionality as extensions. These should be scheduled only if the broader original project scope is selected.

| Extension | Disposition |
| --- | --- |
| PDF requirement/document ingestion | Deferred extension. Markdown SRS and supported documentation formats remain the current scope. |
| Additional programming languages, such as Java, Go or Rust | Deferred extension. Python and JavaScript/TypeScript remain the active parser focus. |
| Jest/Vitest, JUnit and other test frameworks | Deferred extension. Static pytest discovery/linkage is the accepted current scope. |
| Ollama live local generation/embeddings | Owner-approved exception until local models are available and the owner requests this work. |
| Multi-user functionality, authentication, project authorization and per-user quotas | Conditional D1 extension. Trusted local-only operation is the owner's current deployment decision. |
| Multi-repository analysis, arbitrary external integrations and framework-specific API document importers | Broader future scope. |
| Imported runtime coverage/results, runtime execution and profiling | Optional future evidence integration. Imported repositories remain untrusted and their scripts/tests must not be executed by the analyzer. |
| Exact-answer caching | Optional hardening item 10, subject to measured benefit, invalidation and retention decisions. Existing embedding and provider prompt caching remain supported. |

## 7. Completion definition

GraphTrace's confirmed closeout is complete when C1–C5 have reproducible passing implementation and integration evidence, the final supported workflow passes regression and connected-browser verification, limitations and approved exceptions are documented, and owner acceptance is recorded. The project remains graph-first, project-scoped and deterministic where provider-based explanation is unavailable. Broader language, deployment and framework support can be tracked as separate extensions without blocking completion of the agreed local product.

## 8. Source records

- [Complete project master specification](GraphTrace%20AI%20%E2%80%94%20Complete%20Project%20Master%20Specification.md) — product scope, graph updating and impact goals.
- [Module roadmap](GT_Modules.md) — member responsibilities and eight-phase scope.
- [Development guide](GRAPHTRACE_CODEX_DEVELOPMENT_GUIDE.md) — feature acceptance criteria and P8 evaluation gate.
- [Pre–Phase 8 hardening plan](PRE_PHASE_8_HARDENING_PLAN.md) and [implementation report](HARDENING_IMPLEMENTATION_REPORT.md) — original 51-item disposition.
- [Pre–Phase 8 readiness audit](PRE_PHASE_8_READINESS_AUDIT.md) — owner acceptance and bounded exceptions.
- [Phase 4](PHASE_4_ACCEPTANCE.md), [Phase 5](PHASE_5_ACCEPTANCE.md), [Phase 6](PHASE_6_ACCEPTANCE.md) and [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md) — implementation scope, current verification and limitations.
- [Development diary](dev_diary.md) — Sessions 21 and 22 and historical implementation decisions.
- [GitHub Actions workflow](../.github/workflows/hardening-checks.yml) — dependency installation order.
- Current implementation: `backend/artifact_intelligence/`, `backend/app/graph/`, `backend/app/api/routes.py`, `frontend/src/`, and `scripts/phase8_baseline.py`.
