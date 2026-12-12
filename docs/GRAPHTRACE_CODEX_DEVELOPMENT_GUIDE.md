# GraphTrace AI — Codex-First Development and Verification Playbook

**Version:** 1.0 | **Prepared:** 11 December 2026  
**Status:** Proposed engineering operating procedure, not evidence that any feature has been implemented or tested.

## 0. Scope and authoritative context

Primary references: `GraphTrace AI — Complete Project Master Specification.md`, `GT_Modules.md`, and direct team status updates. **Do not use the synopsis as implementation authority.** User-reported status: Phase 4 (Architecture Intelligence) complete; this is not independently verified. Phases 5–8 remain to be completed. The team owns four layers: M1 artifact extraction, M2 graph storage/entity resolution, M3 queries/reasoning, M4 interface/visualization. The knowledge graph is authoritative for project relationships; an LLM is an optional explanation layer, not a prerequisite for the product.

These guidelines **recommend** acceptance criteria, schema metadata, API behavior and processes; they do not assert that such contracts already exist in the repository. Codex must inspect real files before adopting any examples.

## 1. Non-negotiable engineering rules

1. **Inspect before editing.** Read relevant code, tests, README, installed dependencies, graph schema, existing API contracts, and `git status`. Do not replace working architecture or silently introduce a second implementation.
2. **One feature / one bounded task.** Specify the exact user-visible behavior, inputs/outputs, ownership, non-goals, acceptance cases and verification commands. For cross-module tasks, coordinate the contract before editing.
3. **Test-first for behavior changes.** Add a test that fails for the missing behavior (RED); implement minimally (GREEN); refactor without changing behavior. For visual changes, provide UI checks and evidence.
4. **Test every layer affected.** Parser → normalized JSON → Neo4j → graph reasoning → FastAPI → frontend. Test actual boundaries, not just isolated mocks. Use mocks to complement, never replace, at least one real integration check.
5. **No silent guesses.** Distinguish `confirmed`, `inferred`, `unmapped`, `unsupported`, `stale`, `ambiguous`, and `not_evaluated` when appropriate. Never claim no impacted tests merely because test mapping is absent.
6. **Evidence-backed findings.** Every important relationship and impact result should be inspectable through its traversal/path, provenance (how it was discovered), repo revision, and source location where available.
7. **Never fabricate execution.** A test is `passed` only if Codex actually ran it and captured its result. Report `not_run`, `blocked`, `failed`, and `skipped` honestly.
8. **Protect project data.** Treat imported repositories as untrusted: do not execute their scripts, install dependencies, or run their tests without approval and isolation; avoid secret capture; reject path traversal, unsafe ZIP extraction, and unexpected network access. Never send private code to third-party services without explicit approval.
9. **Small diffs and reversible changes.** No unrelated rewrites, broad dependency upgrades, destructive schema migrations, deletions, force pushes or deployment without explicit approval. Use a branch or checkpoint; preserve existing uncommitted work.
10. **Gate completion on observable evidence.** No feature or phase is `DONE` until its acceptance tests, integration path, regression tests, documentation and review pass. If blocked, mark partially complete.
11. **No dependency on an external paid API key.** The deterministic graph pipeline must work with the LLM disabled; optional local models may enrich explanations.
12. **Separate source identity from link validity.** When a function moves, its identity may persist, but any former component, test, requirement, or docs links must be revalidated rather than blindly retained.

## 2. Codex operating procedure for EACH feature

### A. Read-only preflight

- Inspect `git status`, branch and changed files; stop if unknown user edits risk collision.
- Read `AGENTS.md`, project docs, relevant module code, adjacent tests, schemas and APIs.
- Document current actual behavior and the minimal impacted files.
- Identify real test/lint/build commands from repository scripts; never invent commands and then report success.
- Identify the feature owner and handoff boundaries.

### B. Feature contract

Create or update a short task record with: `Feature ID`, `Requirement`, `Inputs`, `Expected outputs`, `Errors/unknowns`, `Data source`, `Dependencies`, `Acceptance tests`, `Non-goals`, `Owner`, `Test evidence`. Establish node/edge names, direction and IDs consistently with existing code before implementation.

### C. RED → GREEN → REFACTOR

1. Write or update a failing, meaningful unit or behavior test. A compile error caused by broken setup is not a valid RED test.
2. Implement only the functionality needed to pass.
3. Run focused tests repeatedly until green.
4. Refactor with the same tests green.
5. Add boundary integration tests with actual storage/API components where accessible.
6. Run established regression suite for all previously completed phases and changed cross-cutting areas.
7. For UI changes, verify empty/loading/error/partial-data states and keyboard/accessibility behavior.

### D. Report and handoff

Codex must report: files touched; intended behavior; commands executed and pass/fail counts; evidence artifact paths; limitations; uncovered cases; any migrations/config changes; whether it committed (only after approval). A screenshot alone is not a backend test. A passing mocked API test alone is not a database integration test.

### E. Completion gate

A feature is done only when: acceptance tests pass; cross-module contract conforms; existing regression tests pass; errors/unknowns are honest; API and UI data reflect the actual graph; documentation updated; reviewer approves. A phase is done only when every mandatory feature meets its gate and one real end-to-end workflow passes.

## 3. Automated test layers and minimum expectations

| Level | Purpose | Minimum tests / cases |
|---|---|---|
| Unit | Pure parser, resolver, traversal and formatting logic | happy path, empty input, malformed input, duplicates, ambiguous cases, deterministic output |
| Contract | Interfaces between M1→M2, M2→M3, M3→M4 | schema validity, required fields, stable IDs, relationship direction, error payloads, backwards compatibility |
| Graph integration | Neo4j persistence and queries | create/read/update/delete, idempotent ingestion, no duplicate nodes, missing/stale links, graph path accuracy, transactional failure rollback |
| API integration | FastAPI + real service | validation, 400/404/409/422/500 behavior as appropriate, pagination/limits, error consistency, no accidental mutation on read |
| Frontend | Screen behavior with real API fixture/connected backend | populated/empty/loading/error views, unsupported/unmapped labels, source links, relevant-subgraph view, accessibility |
| End-to-end | Imported sample repository through UI | repository import → extraction → graph → query → displayed evidence, no fake/static values |
| Regression | Preserve phases 1–4 and previously completed functionality | run existing suite after each cross-cutting change; replay fixed bug fixtures |
| Security | Repository/archive ingestion and API safeguards | traversal/ZIP slip, symlinks, huge archives/resource limits, secrets, untrusted code execution, injection-like inputs |
| Performance | Repository sizes and response budget | record dataset size, node/edge count, timings, memory, p50/p95 where samples allow; no invented thresholds |

**Coverage:** report actual code/branch coverage where supported. Do not treat an arbitrary percentage as sufficient. High-priority graph operations, parsers, entity resolution and impact logic require direct behavioral tests, including negative assertions and property/invariant tests when useful.

## 4. Stable reference fixture / golden repository

Pick a small, legal-to-use repository with known requirements, architecture, code, tests and docs. Commit/pin the revision and make it a repeatable fixture. Manually label a **ground truth** list of expected nodes and relationships, including deliberately unrelated tests/docs. Include cases such as:

- User Login requirement → Authentication component → `AuthService.login` → `test_login_valid` → authentication docs.
- A second unrelated component with a test that **must not** be returned as impacted.
- Missing test mapping: report `unmapped`, not `no tests affected`.
- Two plausible matches with identical/similar names: return ambiguity, not a guessed high-confidence edge.
- Function renamed or moved with behavior unchanged.
- Same function moved **and** business rule changed (e.g., 30 → 45 days): identity continuity must not auto-confirm old tests/docs.
- Invalid, deleted, and stale source locations and broken relationship provenance.

The fixture is a testing artifact; manually curated relationship annotations must be labeled `manual_confirmed`, not presented as automatically discovered. Version fixtures and expected outputs. Avoid brittle expectations for graph visual coordinates or LLM wording.

## 5. Phase 4 checkpoint — before new work

Do **not** rebuild Phase 4. Run a checkpoint first:

1. Import pinned sample repo end-to-end.
2. Confirm stable IDs for requirement/component/file/class/function and real relationship direction.
3. Verify source `file:line` locations and ability to load underlying evidence.
4. Verify querying direct and transitive dependencies with cycle protection and bounded traversal.
5. Check repeat ingestion is idempotent and does not duplicate nodes/edges.
6. Record current defects, unsupported languages/frameworks, graph counts, test results and UI limitations.
7. Freeze or document proposed contract changes before Phase 5.

Outcome: an honest baseline for regression comparison, not retroactive proof that Phase 4 is correct.

## 6. Phase 5 — Test Intelligence

**Goal:** `Requirement → Architecture → Code → Test` with evidence-backed test relationships. Implement smallest supported framework first (e.g. pytest/JUnit/Jest based on actual repository, not all simultaneously).

### Feature checklist and acceptance cases

**P5.1 Test discovery and extraction (M1)**
- Identify supported test files, classes, test functions/cases, framework and source ranges; capture file path and revision.
- Handle empty test files, parametrized tests, nested tests, renamed tests, syntax errors and files not actually containing tests.
- Tests: supported fixture yields exact cases; unsupported framework returns `unsupported` without crashes; malformed file yields partial/error state.

The initial implementation records static pytest candidates in M1's internal
`ArtifactData.metadata["test_discovery"]`. It uses the default `test_*.py` and
`*_test.py` filename patterns, reports repository-relative paths and definition
line ranges, and hashes each file's contents. The hash identifies the observed
file contents. A parametrized definition yields one source record. Files with
parse errors remain distinguishable from parsed files with zero candidates.

Custom pytest collection settings, imports, plugins, inherited classes, and
runtime collection are outside this initial implementation. Other frameworks
are outside the discovery mode. The shared graph stores TEST_FILE, TEST_CLASS,
and TEST_CASE nodes. Code points to tests through TESTED_BY edges with static
reference provenance. The focused discovery suite passed four cases, including the
checked-in sample, nesting, malformed source, and deterministic output.
Human review status is **PASS** for the [Phase 5 acceptance scope](PHASE_5_ACCEPTANCE.md).

The primary parser integrates test records into each new project snapshot.
`GET /projects/{id}/tests` lists files and definitions. The optional
`entity_id` query returns tests linked to a requirement or code entity,
including paths and evidence. Legacy snapshots return `not_evaluated`.
The Tests navigation tab opens the query UI. See
[Phase 5 acceptance](PHASE_5_ACCEPTANCE.md) for scope and remaining gates.

```powershell
.\backend\venv\Scripts\python.exe -m pytest backend/tests/test_pytest_discovery.py -q -p no:cacheprovider
```

**P5.2 Test-to-code linkage (M1/M2)**
- Use direct static references or verified runtime coverage where applicable; record inference separately from confirmed/manual mapping.
- Do not equate a test filename matching a class with guaranteed coverage.
- Tests: exact known links, ambiguous references, duplicate names, no link, re-import stability, removed method invalidates old link.

**P5.3 Graph storage and resolution (M2)**
- Persist test nodes and directed TESTS/TESTED_BY semantics compatible with existing schema; track edge provenance and revision.
- Tests: idempotent upsert, no duplicate edge, cross-repo identity isolation, transactional rollback, correct traversal direction.

**P5.4 Test query API (M3)**
- Given requirement/function, return mapped tests and evidence paths; distinguish unmapped, unavailable, and confirmed empty results.
- Tests: transitive path, cycle, depth/limit, duplicate paths, disconnected test and unrelated test excluded.

**P5.5 Test UI (M4)**
- Function/requirement details show mapped test(s), path, provenance, clickable location and honest unknown state.
- Tests: real API-backed happy path, empty/partial/error, stale link, keyboard navigation and long file paths.

**Phase 5 gate:** Import fixture → select requirement/function → show correct test with source evidence; unrelated test absent; missing mapping correctly labeled; prior phases pass regression.

## 7. Phase 6 — Documentation Intelligence

**Goal:** stable document/section entities linked to code, APIs and requirements, with reviewable evidence.

**P6.1 Parse:** README/Markdown and one supported documentation format; extract headings, sections, anchors, text ranges, normalized IDs; test duplicate headings, tables/code blocks, malformed docs, empty docs and Unicode.

**P6.2 Link:** explicit references and defensible inferred candidates, each with provenance; test changed headings, ambiguous symbols, wrong-repo collisions and deleted references.

**P6.3 Store/update:** document/section nodes and DESCRIBES/REFERENCES/DOCUMENTED_BY semantics consistent with schema; test repeat import, update, deletion and stale-edge invalidation.

**P6.4 Query:** return related sections with file/range, graph path and evidence; avoid claiming coverage from mere textual similarity.

**P6.5 UI:** section preview and link to source; missing docs labelled `not mapped` rather than `not documented` unless completeness was established.

**Phase 6 gate:** Requirement → component/function → specific test and doc section; direct clickable evidence, no unrelated doc, repeated imports stay stable, regression clean.

## 8. Phase 7 — GraphRAG (optional LLM layer)

**Goal:** graph-grounded answers, with project facts sourced from graph and source files; deterministic retrieval works with LLM off.

**P7.1 Retrieval API:** entity lookup, bounded graph expansion, source snippets and provenance. Tests: exact entity, synonyms, conflicting names, disconnected entities, max-depth and empty retrieval.

**P7.2 Optional semantic retrieval:** embeddings/vector store only if useful and locally feasible; track index revision, metadata, stale chunks. Tests: relevant retrieval fixture, no cross-project bleed, deleted document exclusion.

**P7.3 Explanation:** natural-language answer using only supported context; every factual claim links to graph/source evidence; say insufficient evidence when needed. Tests: graph-only no-LLM fallback, conflicting sources, model disabled/unavailable, prompt injection embedded in repository docs, long snippets and empty context. Do not claim zero hallucinations.

**P7.4 Chat UI:** show explanation alongside citations, supporting graph path, error/fallback and uncertainty. Verify browser behavior with actual API.

**Phase 7 gate:** On a pinned fixture, ask where authentication is implemented and inspect corresponding real graph path/source files. Disable LLM and verify useful deterministic output still works. Any optional model should never be necessary for impact computation.

The first P7.1 slice adds a project evidence endpoint and connects Ask AI to
requirement implementations, mapped tests, and mapped documentation. It accepts
explicit requirement IDs and code names or references, reports ambiguous matches,
and returns stored source locations and graph paths. Docs search ranks matching
titles, paths, and section text on the server before pagination. This slice uses
literal matching and a requirement keyword fallback for questions without
explicit references.

The Documentation screen offers Keyword search and AI search. AI search
embeds the submitted query and the stored sections in the current graph scope,
ranks by cosine similarity before pagination, and keeps source locations and
graph mappings attached to each result. Semantic ranking does not create graph
links. Sections are cached by project and content during the backend session.
An unavailable embedding provider falls back to keyword search with a visible
status. The first semantic search may embed the complete selected scope.

AI search uses the same provider setting as Ask AI with a separate embedding
model. For Ollama, run `ollama pull nomic-embed-text` or set
`GRAPHTRACE_OLLAMA_EMBEDDING_MODEL` to an installed embedding model. OpenAI
defaults to `text-embedding-3-small`, configurable with
`GRAPHTRACE_OPENAI_EMBEDDING_MODEL`. Hosted embeddings receive the search text
and the selected documentation scope.

Ask AI generates cited answers through the selected provider. With
`GRAPHTRACE_AI_PROVIDER=ollama`, start Ollama locally with a model matching
`GRAPHTRACE_OLLAMA_MODEL` (default `qwen2.5:3b`). With
`GRAPHTRACE_AI_PROVIDER=openai`, set `GRAPHTRACE_OPENAI_API_KEY` in the root
`.env` and restart the backend. The hosted model defaults to `gpt-6-luna`
with reasoning effort `none`. Both settings are configurable. OpenAI receives
the question and retrieved project evidence only when selected. GraphTrace
sends one generation request per submitted question with sufficient evidence.
The app does not set a generation token cap. Provider context limits still apply.

Ask AI sends stable instructions and deterministically ordered evidence before
the current question. For GPT-6 Luna, GraphTrace marks the end of the evidence
as an explicit cache breakpoint and uses OpenAI's default cache lifetime.
Other configured OpenAI models use their provider defaults. GraphTrace adds
no padding to short prompts. OpenAI token usage in the answer panel reports
input, output, cache reads, and cache writes when returned by OpenAI.
Cache hits depend on provider eligibility and matching evidence.

Each generated claim must reference supplied evidence. The API checks those
references and returns graph evidence even if generation fails. Reference
validation checks that cited evidence exists, while human review is needed to
judge whether it supports the generated claim.

The backend suite `python -m pytest backend/tests -q -rs -p no:cacheprovider`
passed 152 tests with zero skips against disposable Neo4j 5.26.0. The focused
retrieval and documentation tests passed again after the requirement keyword
fallback was added. Provider contract tests cover both request formats, cite
validation, insufficient evidence, and provider failure without paid requests.
The frontend build and lint passed with existing warnings. A live HTTP check
through the frontend proxy returned three Docs results for `login` and two
tests and two documentation sections for `REQ-001` when Ollama was unavailable.
The hosted OpenAI synthetic smoke test later verified generation, semantic
ranking, and a live prompt cache hit. Browser interaction and live Ollama
generation are pending. See the [hardening evidence](HARDENING_ACCEPTANCE.md#hosted-openai-smoke-test).

## 9. Phase 8 — Change Impact Analysis (main product workflow)

**Goal:** start from changed entity/revision, return *potentially affected* code, requirements, tests and documentation with paths and actionable review list. Don't claim certainty about runtime behavior from static relationships alone.

**P8.1 Baseline Change Review:** select one function in Phase 4 graph; find direct/reverse dependents and linked requirements; classify known, unknown and unsupported; show source evidence. Can be prototyped early without changing phase ownership.

**P8.2 Change detection:** compare pinned Git revisions/AST entities, distinguish add/delete/rename/move/modify where reliable, preserve revision IDs; test whitespace-only edits, same-name functions, move, rename, deleted function, unrelated diff, parse error.

**P8.3 Impact traversal:** relationship-direction-aware bounded traversal and deduplicated paths, category-specific relevance. Test cycles, nested calls, no dependency, ambiguous links, unrelated nodes excluded, multiple impact paths, truncated traversal.

**P8.4 Test/doc impact:** include mapped test/doc links and mark missing/stale/uncertain links. A missing mapping is not proof of no impact.

**P8.5 Evidence and before/after:** show graph links gained/lost and the source revisions supporting each; moving same function must not automatically keep old architectural/docs/test evidence confirmed. Behavior-changing 30→45 rule requires review.

**P8.6 Change Review UI:** summary first (what to review, why, what next); each item has path explanation and `file:line`/revision; relevant subgraph optional; distinguish confirmed vs inferred; don't display unexplained risk percentages.

**P8.7 Baseline evaluation:** compare graph method against changed-file baseline and, if feasible, full graph rebuild/refactor-aware comparator. Measure **missed impacts, false positives, wrongly retained links, unresolved cases, precision, recall, latency, memory** when ground truth exists. Never invent improvements or benchmark counts.

**Phase 8 gate:** On pinned two-revision fixture, show correctly related function/test/doc impacts, correct unchanged unrelated test, accurate gained/lost/stale links, clickable revision-specific evidence, no-LLM execution, baseline metrics with disclosed dataset.

## 10. Change detection / traceability invariants

- Node IDs must be stable under repeated analysis *within a revision*, scoped to repository; change-aware matching across revisions must be explicit, never just filename-only.
- Every edge has a defined direction, source, target and provenance; inferred edge confidence, if used, is not a fabricated probability.
- A source citation points to a specific path, range and repository revision; moving code invalidates or remaps citations.
- Confirmed static calls are not the same as observed runtime calls; coverage existence is not equivalent to complete behavioral testing.
- No result silently assumes complete repository extraction.
- Traversal is cycle-safe and bounded; user sees truncation if limits are hit.
- Parser partial failure is surfaced; never silently treat incomplete analysis as an empty graph.
- Every re-import must either produce an idempotent graph or an explicit change log.

## 11. Daily / per-merge integration discipline

**Before edits:** pull/reconcile team work; inspect status; run current baseline checks; agree API/JSON schema; create focused task branch.  
**After each feature:** focused tests → cross-layer integration tests → regression → lint/typecheck/build if configured → inspect diff → update task log.  
**Before merge:** review for correctness, security, outdated links, schema conflicts and backward compatibility; a separate reviewer should inspect the actual changes and output.  
**After merge:** rerun shared pinned-fixture end-to-end smoke test with Neo4j and real backend/frontend and record result.  
**At phase gate:** run full suite, audit known limitations, freeze a release/tag only with team approval.

Parallel ownership remains: M1 extraction+locations; M2 storage+resolution; M3 queries+reasoning; M4 UI. Members may work simultaneously after agreeing contracts. Avoid four Codex sessions modifying the same shared schema/routes.

## 12. Five-day sprint framing (aggressive target, not a quality waiver)

- Day 0 / start: Phase 4 verification checkpoint, fixtures, contracts, test harness, `AGENTS.md`.
- Day 1: Phase 5 vertical slice and tests.
- Day 2: Phase 6 vertical slice and tests.
- Day 3: Phase 7 bounded GraphRAG, deterministic fallback and tests.
- Day 4: Phase 8 change review, diff-aware traversal and tests.
- Day 5: cross-phase integration, security checks, baseline evaluation, bugs and evidence-based release review.

A day is a **target**, never an acceptance criterion. If a gate fails, keep status `BLOCKED`/`IN_PROGRESS`; do not move to the next phase and declare completion merely to fit the schedule.

## 13. Suggested repository records (create only if they do not conflict with existing files)

- `AGENTS.md`: always-on Codex rules, actual local commands, permissions, source-of-truth hierarchy.
- `docs/engineering/FEATURE_MATRIX.md`: feature status and acceptance evidence (see template below).
- `docs/engineering/TEST_MATRIX.md`: features ↔ tests ↔ outcomes.
- `docs/engineering/DECISIONS.md`: architecture/contract decisions and rationale.
- `docs/engineering/CHANGELOG_DEV.md`: change log and regressions.
- `tests/fixtures/golden_repo/`: pinned small repository and ground-truth annotations (do not include secrets).
- `.github/workflows/ci.yml`: only when existing project tooling and command choices are known.

### Feature status matrix template

| ID | Feature | Phase | Owner | Status | Unit | Integration | E2E | Regression | Evidence / blocker |
|---|---|---|---|---|---|---|---|---|---|
| P5.1 | Test discovery | 5 | M1 | NOT_STARTED | — | — | — | — | — |
| P5.2 | Test→code linking | 5 | M1/M2 | NOT_STARTED | — | — | — | — | — |
| P5.3 | Graph persistence | 5 | M2 | NOT_STARTED | — | — | — | — | — |
| P5.4 | Test query | 5 | M3 | NOT_STARTED | — | — | — | — | — |
| P5.5 | Test UI | 5 | M4 | NOT_STARTED | — | — | — | — | — |

Statuses: `NOT_STARTED`, `IN_PROGRESS`, `BLOCKED`, `READY_FOR_REVIEW`, `DONE`. Test result values: `PASS`, `FAIL`, `SKIPPED`, `NOT_RUN`, `BLOCKED`. Do not auto-populate PASS without command evidence.

## 14. Reusable Codex task prompt

> Read `AGENTS.md`, both authoritative project specifications, current code/tests and `git status`. Work only on **[feature ID and exact behavior]**. First provide a read-only implementation plan: existing services to reuse, contract changes, acceptance cases, negative cases, files likely to change and actual verification commands. Do not edit until the plan is approved. Once approved, create a failing behavior test, implement the smallest change, run focused tests, real boundary integration tests and relevant regression, inspect `git diff --check`, and document results. Preserve previous phases, stable IDs, provenance and unknown-state semantics. Keep the graph authoritative and the LLM optional. Never fabricate tests, links, risk scores or evidence. Do not commit, push, deploy, migrate or execute imported repository code without explicit approval. Stop after this feature with files changed, test commands/results, evidence paths and blockers.

## 15. Reusable Codex adversarial verification prompt

> Review the feature **[ID]** independently against its acceptance criteria and existing code, without rewriting it. Identify correctness, edge cases, provenance, graph-direction, cross-project leakage, schema, security, regression, UI and test coverage gaps. Write targeted negative tests for discovered gaps if approved. Run all available relevant checks and produce an evidence table of actual commands and observed outcomes. Report risks in severity order with file and line references. Do not label unrun tests as passed, and do not call the phase complete unless the real pinned-repository end-to-end acceptance gate passes.

## 16. Sources and interpretation

Project-specific module/phase scope derived from the two master `.md` source documents provided in this project. Process guidance is a proposal derived from engineering test practices and OpenAI's public Codex workflow guidance:
- https://developers.openai.com/cookbook/examples/codex/iterating-development-workflows-with-codex
- https://developers.openai.com/cookbook/articles/codex_exec_plans
- https://developers.openai.com/blog/run-long-horizon-tasks-with-codex

**Important:** This document is a plan, not a verification of current repository implementation, environment commands, actual test coverage or performance.
