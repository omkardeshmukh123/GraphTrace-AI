# GraphTrace AI · AI Intelligence Enhancement

**Local implementation — READY_FOR_REVIEW** · Combined human review deferred

All eleven stages have a local review packet. See [local evidence and external
checks](#local-review-packet) before sign-off. The automated results cover
the local store, offline answers and controlled provider responses. Human
approval, live model quality, paid cost comparisons and disposable database
checks have separate gates. Historical checkpoints below describe earlier runs.

**Earlier checkpoint** · [ZIP trace and handler impact](#upload-workflow-review) are
ready for human review. [Verification results](#upload-workflow-checks) cover the
local backend, disposable Neo4j and connected Chrome. The original observations
below remain the comparison baseline. Reanalyze older projects to pick up the
new endpoint and handler relationships.

Help a developer understand an unfamiliar repository, trace how it works and decide where to make a change. A reader should be able to open the supporting code, follow a relationship and see where the evidence ends. Optimize for reliable answers per unit of cost.

[Tracker](#milestone-tracker) · [Benchmark](#benchmark) · [Architecture](#architecture) · [Work packages](#work-packages) · [Visual direction](#visual-direction) · [Evaluation](#evaluation) · [Acceptance record](#acceptance-record)

## Milestone tracker

Each row tracks the **new milestone**. Existing capabilities are starting points. Check a box after recording observed evidence. Use PLANNED, IN_PROGRESS, BLOCKED, READY_FOR_REVIEW and ACCEPTED. Reserve ACCEPTED for recorded human approval. Use NOT_RUN for individual checks.

| ID | Deliverable | Suggested lead | Depends on | Status | Evidence / blocker |
| --- | --- | --- | --- | --- | --- |
| A | Audit the pipeline and UI, establish quality and cost baselines | M3 + M4 | — | READY_FOR_REVIEW | [Redacted decision trace and six-theme audit](#local-review-packet) |
| B | Validate graph and source quality | M1 + M2 | A | READY_FOR_REVIEW | [Snapshot checks and retained source audit](#local-review-packet) |
| C | Understand, route and plan questions | M3 | A, B | READY_FOR_REVIEW | [Caller direction, compound questions and clarification](#local-review-packet) |
| D | Combine graph traversal, source and hybrid search | M2 + M3 | B, C | READY_FOR_REVIEW | [Hybrid fallback, ZIP paths and test impact](#local-review-packet) |
| E | Manage project knowledge and conversation context | M3 + M4 | C, D | READY_FOR_REVIEW | [Module dependencies across revisions and chat recovery](#local-review-packet) |
| F | Validate evidence and verify answers | M3 | B, D, E | READY_FOR_REVIEW | [Claim-specific file ranges, routes and directed calls](#local-review-packet) |
| G | Control inference cost, caching and model routing | M3 | A, F | READY_FOR_REVIEW | [Budget isolation and output-sensitive cache keys](#local-review-packet) |
| H | Redesign the assistant and conversation experience | M4 | A for prototype | READY_FOR_REVIEW | [Chat history, touch, keyboard and reading recovery](#conversation-and-citation-regression) |
| I | Integrate citations, code and graph exploration | M3 + M4 | D, F, H | READY_FOR_REVIEW | [Snapshot citations, retained files and graph paths](#conversation-and-citation-regression) |
| J | Add learning, onboarding and developer strategies | M3 + M4 | E–I | READY_FOR_REVIEW | [Six automated contributor strategies](#local-review-packet) |
| K | Evaluate quality, cost, usability and performance | All | A–J | READY_FOR_REVIEW | [Three archives, source checks and paired timings](#local-review-packet) |

**First reviewable outcome.** Trace one ZIP upload from a registered route to storage, then answer the impact question using the same handler. Show verified callers and tests, plus any unresolved handoffs. Repeat on a second project with different names. Start instrumentation and UI design in A. H can run alongside B–G. Evaluate each slice before K.

## Benchmark

The two manual runs used GraphTrace itself. The first had **1/5 useful answers**, the second **3/5**. The second removed the FastAPI question number. These are observations from different inputs, not a controlled measurement of improvement. Token totals, latency, exact snapshot revision and dollar cost were not recorded for these runs.

| ID | Ask in order in one new conversation | Latest observation | Pass condition |
| --- | --- | --- | --- |
| Q1 | Explain how this project works in simple terms. | Useful, too technical | State purpose and one user journey plainly. Avoid database internals unless asked. |
| Q2 | How does the FastAPI backend work, and why did we choose it? | Useful without numbering. Earlier `2. How does…` produced competing matches. | Explain a registered request, handler and result with source references. Separate documented rationale from inferred benefits. |
| Q3 | tell same about neo4j | Correct follow-up after resolved Q2. Earlier clarification broke it. | Preserve both how and why. Retrieve storage evidence and distinguish configuration options from observed runtime state. |
| Q4 | Trace a ZIP upload from the API route to graph storage. Show me the code. | Ambiguous matches for `graph` | Show the relevant entry point, processing, persistence and response with file ranges. Flag gaps and distinguish alternate flows. |
| Q5 | If I change the upload handler, what could break and which tests should I run? | Selected `run` | Keep Q4's handler, trace incoming dependencies, distinguish mapped tests from suggestions and explain missing links. |

**Reproduction checklist**

- [ ] Pin the analyzed revision, parser/index versions, project settings, store, provider/model and prompt version. Use separate conversations for each run.
- [ ] Run the five prompts verbatim. Repeat with `2. `, `2) `, pasted bullets, mixed case, `fast api`, informal phrasing, typos and the incomplete “Trace a ZIP upload from the API route to graph”. Preserve question IDs, paths and version numbers.
- [ ] Run Q3 after clarification and after a failed turn. Run Q5 standalone and after Q4. Test genuine duplicate handlers, an unsupported parser, a missing test link and a stale revision.
- [ ] Switch projects, start a new conversation, change revisions and delete a project. Check that old evidence and answers never leak into a new scope.
- [ ] Add an independently selected unfamiliar repository with renamed routes and a different layout. Include a negative example with no upload feature. Never hardcode the benchmark answer.

Score each response **2** for correct, direct and sufficiently supported, **1** for useful but incomplete, **0** for wrong subject, unsupported claims or misleading evidence. Record fabricated citations and cross-project leakage separately as release blockers. Keep the historical useful-answer counts separate from this ten-point scale.

### Offline baseline

Run `backend/venv/Scripts/python.exe -m scripts.assistant_baseline` from the repository root.
The runner statically analyzes the committed GraphTrace archive at
`84a81bd127a53eedd08415fc2c2be8f6ab5ad3a4` in temporary local storage. It exercises
the real upload and Ask endpoints, rejects provider calls and emits JSON to stdout.
Keep the report local. It contains repository symbol names and IDs. Compare case
IDs, candidate names and selected subjects before comparing timing.

Observed 2026-12-28 on Windows with the pending retrieval edits applied over
`84a81bd`. The archive was fixed, the engine had local changes. The run used
24 items per evidence group and up to 2,400 characters per excerpt. Each request
was independent. The frontend's conversation rewrite was outside this run.

| Case | Selected subject | Implementation excerpt present | Local request ms |
| --- | --- | --- | ---: |
| Q1 | Project overview | Yes | 143.92 |
| Q2 | Fastapi | Yes | 153.92 |
| Q3 | Neo4J label only | No | 323.33 |
| Q4 | Ambiguous | No | 293.73 |
| Q5 | Ambiguous | No | 319.67 |
| Q2-numbered | Ambiguous | No | 336.83 |
| Q4-short | Ambiguous | No | 285.24 |

**Interpretation.** Three of five main subjects matched. Two of those three
had implementation text. A match does not verify a generated answer. All seven
requests made zero provider calls. Generation was unavailable without a key.
Hosted cost, claim accuracy and cache effectiveness remain unmeasured. Timings
are single observations including local API work, excluding import.

**First decisions to investigate**

1. The composer resolves selected previous-turn references before sending the
   question. Replay both raw and expanded turns to measure context separately.
2. The Ask route retrieves evidence first. Search planning is attempted on a
   missing entity. Ambiguous symbols can stop a workflow before generation.
   Compare Q2 with its numbered variant at question normalization.
3. Track the ZIP entry point through route registration and storage before
   testing Q5. The API replay returned ambiguity where a manual run selected
   `run`. Both miss the intended handler. For a workflow, accept a verified
   multi-step path separately from the simple subject check.
4. Current UI evidence includes resolved questions, expandable excerpts,
   graph links and a project-scoped session transcript. Verify keyboard,
   accessibility and real provider failure states in the UI audit. Full chat
   history management and live stage events still need contract review.

Focused verification — `backend/venv/Scripts/python.exe -m pytest backend/tests/test_assistant_baseline.py backend/tests/test_retrieval_evaluation.py backend/tests/test_graph_retrieval.py -rs -q --tb=short`
passed 47 tests with one dependency deprecation warning. The first focused
checks failed on the missing benchmark module and then the missing evidence
indicator. The next check is independent source review of the ZIP workflow.

### ZIP source audit

2026-12-28 · B1–B3 · Pinned GraphTrace archive from the offline baseline.
The benchmark's `zip_steps` compares expected steps with the stored local graph.
It checks exact references, direction and reported locations. The expected steps
are specific to the evaluation fixture. They never add graph relationships.

| Source at the pinned revision | Stored result |
| --- | --- |
| backend/app/api/routes.py:169–174, POST /projects/analyze → analyze_project → analyze | Endpoint absent. Handler CALLS analyze at line 174. |
| backend/app/api/routes.py:227–232, POST /analysis-jobs → start_analysis_job → AnalysisJobs.start | Endpoint absent. Both functions present, no directed CALLS link at line 232. |
| backend/app/analysis_jobs.py:118, worker submission through self._workers.submit | Source-only scheduling boundary. Do not represent this as a direct call to _run. |
| backend/app/analysis_jobs.py:186, AnalysisJobs._run → analyze | Located CALLS edge. Worker passes its publish callback. |
| backend/app/analysis.py:76, 140, 142 | Located CALLS edges to run_parser, publish_with_source and summarize. These are separate calls from analyze. |
| backend/app/source_retention.py:114–117 and backend/app/analysis_jobs.py:165–167 | Source shows conditional callback or store.save. No verified concrete store target from these calls. |

Five of eight checks had a directed edge with a location. Two lacked an endpoint
node and one lacked the edge. This is a partial trace. The app registers its
router inside create_app (backend/app/main.py:45–92). The extractor starts from
module-level bindings (backend/artifact_intelligence/api_endpoints.py:47–71).
Next, test a minimal factory with a mounted router, an unmounted decoy and
ambiguous bindings before changing extraction. Keep dynamic dispatch unresolved
until supported by evidence. Q5 test coverage and the second repository are pending.

**B follow-up · 2026-12-28.** The static FastAPI extractor now recognizes a
direct module assignment from a local synchronous factory returning a uniquely
bound application. It follows direct mounts of module routers, records the
include_router statement and uses the factory invocation for registration order.
Uncalled factories and parameter-shadowed router names are excluded. Reanalyze
old snapshots to obtain the new extraction. The audit above remains the original baseline.

The same offline replay now locates **7/8** checked links with zero provider
calls. Both POST routes resolve to their handlers. The queued state lookup
at routes.py:232 remains unresolved. Dynamic worker submission and storage
callbacks still require separate evidence. Q4 and Q5 end-to-end acceptance
remains open.

**B · queued handler follow-up.** The offline replay now locates 8/8
checked links with zero provider calls. The new static CALLS edge at
backend/app/api/routes.py:232 resolves start_analysis_job to AnalysisJobs.start.
Its resolution is `fastapi_lifespan_state`. This requires a single mounted
application, a FastAPI Request parameter, a unique direct state assignment and
a statically resolved context manager returning its receiver. Conflicting
writes, a different returned object and unrelated functions are excluded.
Worker scheduling and the storage callback are outside these eight checks.
The [follow-up review](#upload-workflow-review) covers Q4 and Q5 on the pinned archive.

Verification with `backend/venv/Scripts/python.exe -m scripts.assistant_baseline`
and `backend/venv/Scripts/python.exe -m pytest backend/tests/test_python_dependencies.py backend/tests/test_api_endpoints.py backend/tests/test_incremental_revisions.py backend/tests/test_assistant_baseline.py backend/tests/test_retrieval_evaluation.py -rs -q --tb=short`
observed 57 passing tests, one dependency warning and four skipped disposable
Neo4j cases. Local scope READY_FOR_REVIEW. Human acceptance pending.

### Upload workflow review

**Local outcome · READY_FOR_REVIEW for the ZIP slice only.** The pinned archive
was reanalyzed with the local parser. Existing snapshots require reanalysis
to gain missing endpoint and handler links. No stored edge was added by search.

| Replay | Observed subject | Evidence / limitations |
| --- | --- | --- |
| Q2 with pasted numbering | FastAPI | Numbering no longer blocks the framework lookup. |
| Q4 and short variant | analyze_project | POST /projects/analyze → analyze_project → analyze → publish_with_source. The source includes the conditional store.save branch. |
| Q4-job | start_analysis_job | POST /analysis-jobs → start_analysis_job → AnalysisJobs.start. The retained submission line references the worker. Its independently rooted call path reaches analyze. The worker excerpt shows the nested storage callback. |
| Q5 after Q4 | analyze_project | The frontend reused the qualified handler from Q4. POST /projects/analyze was an upstream dependent. Five review candidates mentioned the route and method. Zero tests had verified mappings to this handler. |
| Q5 with no previous subject | Ambiguous | Both ZIP handlers are plausible. The user can specify a qualified symbol. The generic verb “run” did not select a handler. |

The static registration, callback text and directed paths answer different
questions. A submission never establishes a direct CALLS edge to a worker.
The store interface leaves the active database unspecified. Tests containing
literal HTTP request text are suggestions only. No uploaded test was executed.

The nine-case replay in `scripts/assistant_baseline.py` observed zero provider
requests. All returned multi-node highlights checked against the stored edge
directions and types. Generated claims used IDs present in their returned
evidence. This validates reference membership only. The keyless overview and
technology cases returned evidence without generated prose. The scoped Q5
replay substitutes the previous handler reference. Chrome independently
checked that the conversation actually does this.

The registered Python upload strategy uses bounded static calls and admitted
Python source from up to eight hash-verified snapshot files. Missing or changed
archives cannot extend the trace. Synthetic fixtures covered different names,
unrelated symbols, unmapped tests, negative routes and mismatched source.
An independent second repository, hosted generation, broader impact review,
human usability checks and evidence precision scoring remain open.

### Replaying the ZIP workflow on another project

Full independent repository acceptance remains pending. The renamed local fixture
exercises competing handlers, a missing route and unrelated tests. It is synthetic.
The pinned GraphTrace replay passed 12/12 checks offline. Its five suggested
tests were recorded after inspecting the output, so they measure repeatability
only. A reviewer still needs to judge relevance and claim support.

For a new archive, independently record its SHA-256, method, full route,
qualified handler, storage function and expected tests before running the check.
Use an archive with repository-relative paths. Replace the example labels below
and repeat `--test` for each expected test. Omit it for an empty expected set.

```powershell
backend/venv/Scripts/python.exe -m scripts.verify_upload_workflow --archive source.zip --sha256 $reviewedDigest --route "PUT /v2/load" --handler "incoming.py::accept" --sink "vault.py::catalogue" --test test_accept
```

The runner imports into temporary local storage and blocks provider requests.
It asks the trace question without labels and carries the resolved handler
into the impact question. It checks stored edge direction, source ranges,
citations, handler identity, affected routes and test selection. A digest
mismatch stops the import. Inspect any missing hop manually before acceptance.
Static references alone cannot establish runtime coverage.

### Independent source replay

Plombery returned insufficient evidence for ZIP upload. A separate static
replay used Shubhamsaboo/awesome-llm-apps from the public [upload module](https://github.com/Shubhamsaboo/awesome-llm-apps/blob/main/agent_skills/self-improving-agent-skills/backend/app.py)
(SHA-256 269aced03d8cb187afe42cdc16bd5116cd9672f923054a3a212944320b099150).
The reviewed POST /api/upload handler upload_skill reads ZIP members and
calls create_session_from_files for in-memory session storage. The competing
/api/upload-files route was excluded. The first wrapped ZIP scored 10/12
because the verifier retained the enclosing directory. After aligning paths
with import, both layouts passed 12/12 offline. The single file contains
no mapped tests. Full repository impact and graph persistence remain open.

## Architecture

```mermaid
flowchart TD
    Q[Question + project + revision + conversation] --> U[Intent, entities, context and complexity]
    U --> P[Resolve subject and plan bounded operations]
    P --> G[Graph paths and metadata]
    P --> S[Source locations and excerpts]
    P --> R[Keyword and semantic retrieval]
    P --> M[Project summaries and conversation focus]
    G --> V[Rank and validate evidence]
    S --> V
    R --> V
    M --> V
    V --> C[Deduplicate and fit the context budget]
    C --> D{Sufficient evidence?}
    D -->|No| A[Clarify or explain the gap]
    D -->|Structured fact| T[Deterministic answer]
    D -->|Explanation| L[Budgeted model generation]
    T --> F[Verify references, paths and claims]
    L --> F
    F -->|Supported| O[Answer with inspectable evidence]
    F -->|Unsupported| A
```

The stored graph is authoritative for recorded relationships. Source excerpts establish implementation details. Documentation can establish stated intent. Similarity finds candidates and cannot create an edge. A static call does not establish runtime execution. A test mapping does not establish a passing test.

Keep these responsibilities in the existing application. Prefer small Python functions and shared data structures. A question should follow one bounded plan. Avoid parallel model debates, new services and automatic provider escalation.

### Starting points to inspect

| Area | Current repository entry point | Verify before extending |
| --- | --- | --- |
| Import and knowledge | [Artifact intelligence](../backend/artifact_intelligence/), [graph construction](../backend/knowledge_graph/) | Supported languages, route extraction, graph identity, persistence and revision reuse |
| Ask and export | [API routes](../backend/app/api/routes.py), [retrieval](../backend/app/graph/retrieval.py) | Compare selected entities, direction, evidence limits and exported evidence |
| Generation | [Answers](../backend/app/graph/answers.py), [provider](../backend/app/provider.py) | Evidence IDs, structured claims, failure handling, provider usage and cancellation |
| Search | [Graph services](../backend/app/graph/) | Keyword fallback, semantic ranking, embedding cache and source availability |
| Conversation | [AskAI.tsx](../frontend/src/pages/AskAI.tsx), [AskAI.css](../frontend/src/pages/AskAI.css) | Project-scoped transcript, follow-up rules, citations, exports, scrolling and stop behavior |
| Evaluation | [Retrieval tests](../backend/tests/test_retrieval_evaluation.py), [connected browser checks](../frontend/e2e/live_smoke.mjs) | Separate retrieval checks from generated-answer checks |

## Work packages

### A · Audit and baseline

- [ ] **A1** Trace input through normalization, matching, optional rewrite, retrieval, evidence limiting, generation, validation, display and export. Capture the first incorrect decision for each failed question.
- [ ] **A2** Record intent, ranked candidates, chosen ID, paths, omitted evidence, cache hits, provider calls, token usage, timing and outcome. Use local redacted diagnostics. Exclude raw secrets, imported code and transcripts from telemetry by default.
- [ ] **A3** Audit the existing conversation at desktop and mobile widths, both themes, keyboard-only use, long replies and provider failures. Inventory real API fields and missing UI capabilities.
- [ ] **Exit** Reproduce the benchmark from a pinned snapshot, publish a baseline with unknowns marked, and agree on quality and cost budgets before optimization.

### B · Project knowledge and graph validation

- [ ] **B1** Check duplicate identities, ambiguous names, dangling edges, unresolved references, legal edge directions, cross-project links and revision freshness. Preserve stable IDs and original provenance.
- [ ] **B2** Report parsed, partial, unsupported, excluded and missing files by language and artifact type. Check missing requirements, documentation, tests and unavailable source separately.
- [ ] **B3** Verify source ranges against retained content and revision. Distinguish confirmed static links, inferred candidates, manual decisions, ambiguous, unmapped, stale, unsupported and not evaluated.
- [ ] **Exit** Exercise renamed, removed and changed symbols, deliberately incomplete graphs and duplicate names. Reconcile parser output with stored paths and show the first unresolved step.

### C · Query understanding, routing and planning

- [ ] **C1** Extract intent, entity type, qualifiers, language, user depth, complexity and context. Normalize pasted numbering, casing, spacing and shorthand while retaining exact symbol names, routes and requirement IDs.
- [ ] **C2** Resolve explicit `@` references, qualified names, file paths, endpoint method and path, then conversation focus. Give action words such as “trace” and “run tests” their grammatical meaning before scoring individual symbols.
- [ ] **C3** Plan bounded operations for compound questions. For “how and why”, retrieve implementation and documented design decisions separately. For “impact and tests”, identify the target once and use it for both lookups.
- [ ] **Exit** Q2–Q5 select the intended subjects. Distinct plausible targets produce a useful clarification with paths. Exact symbol queries for functions literally named `run` or `graph` still work.

### D · Hybrid retrieval and graph reasoning

- [ ] **D1** Combine exact identifiers, keyword search, existing semantic search, graph traversal and retained source. Rank by intent, match quality, provenance, revision, location and coverage of the question. Degrade to deterministic search when embeddings are unavailable.
- [ ] **D2** For a workflow, resolve the registered entry point, handler, downstream processing, storage and returned result. Preserve edge types and direction. Bound depth, fan-out, cycles and candidate count. Display disconnected evidence separately.
- [ ] **D3** For impact, traverse incoming callers and consumers, link requirements, tests and docs, and separate direct from indirect effects. Distinguish verified test mappings from plausible tests suggested for review.
- [ ] **D4** Deduplicate overlapping excerpts. Prioritize the selected handler and primary implementation over fixtures, sample projects, historical notes and unrelated documentation. Preserve alternatives when the question calls for comparison.
- [ ] **Exit** Independently verify Q4–Q5 on two repositories with paths and line ranges. Exclude unrelated routes, symbols and tests. Check keyword-only, provider outage and real semantic retrieval separately.

### E · Project memory and context

- [ ] **E1** Prepare deterministic project summaries at analysis time covering purpose, architecture, components, technologies and dependency inventory. Link module summaries to files, classes, functions, original excerpts and graph evidence.
- [ ] **E2** Retrieve high-level summaries for orientation and drill down for implementation. Reuse unchanged summaries across revisions only after checking fingerprints and affected links. Generate additional summaries only when evaluation demonstrates value.
- [ ] **E3** Keep structured conversation focus by project, revision and conversation. Track resolved IDs, task, previous subjects, pending clarification and explanation depth. Summarize long conversations within budget and revalidate references on reuse.
- [ ] **E4** Show the interpreted follow-up. Support topic changes, multi-turn comparisons, interrupted requests, evidence navigation, edits and retries. Clear or revalidate dependent context after edits, deletion or revision switches.
- [ ] **Exit** Verify Q2 → Q3 and Q4 → Q5, a three-technology comparison, a clarification and a reset. Project switching never imports another project's context.

### F · Evidence validation and answer verification

- [ ] **F1** Check evidence relevance, completeness, provenance and freshness before generation. Reserve space for each requested subquestion. Remove duplicates, compress excerpts and flag material omissions.
- [ ] **F2** Validate every cited ID against supplied evidence, every file range against its snapshot and every path against stored edges. Check claim support independently of citation validity. Record which checks are deterministic and which require human judgment.
- [ ] **F3** Separate observed behavior, documented intent, inference and uncertainty. Suppress unsupported statements and give a useful partial answer or a targeted clarification. Never invent rationale, active configuration, execution results or confidence.
- [ ] **F4** Treat repository text as untrusted data. Test misleading comments, instructions in documentation, stale links, wrong edge direction and valid citations attached to unrelated claims.
- [ ] **Exit** A reviewer can reproduce supported claims from the cited snapshot. Missing evidence remains explicit in the UI, saved response and exported report.

### G · Cost controls, model routing and reuse

| Tier | Example | Proposed policy |
| --- | --- | --- |
| 0 · Deterministic | Counts, technologies, callers, symbol location, requirement-to-test paths | Use graph queries or metadata and render directly. Zero inference calls, including rewriting and embeddings. |
| 1 · Lightweight | Explain a module or summarize the project | Prefer deterministic summaries, then one affordable generation if needed. |
| 2 · Grounded reasoning | Trace authentication across modules or explain architecture | Run a bounded retrieval plan and provide compact, verified evidence to the affordable model first. |
| 3 · Advanced reasoning | Assess a complex architectural change | Escalate only when justified by measured quality and explicitly permitted by the configured budget. Preserve uncertainty when evidence is missing. |

- [ ] **G1** Define per-tier input and output token budgets, dynamic context windows, maximum inference calls, retries, timeouts and cost ceilings. Count planning and embedding requests. Check evidence before another call and stop at the limit.
- [ ] **G2** Reuse embedding and retrieval caches, revision-aware answers and provider prompt caching where supported. Measure provider-reported reads and writes separately. Verify the effect of each optimization with comparable cold and warm runs.
- [ ] **G3** Isolate cache entries by project, revision, resolved subject and intent, relevant conversation state, access scope, model, prompt and index versions. For semantic cache hits, recheck exact symbols, direction, negation and citations. Bypass unsafe matches.
- [ ] **G4** Reuse existing incremental indexing where verified. Invalidate affected summaries, evidence and answers on reanalysis, remapping and deletion. Test concurrent reads, stale writes, eviction and bounded disk use.
- [ ] **G5** Keep local deterministic results usable without keys. Respect the selected provider and local-only settings. Hosted calls require authority to transmit the relevant content. Live local-model evaluation remains deferred under the existing owner exception.
- [ ] **Exit** Show zero provider calls for Tier 0, enforce configured limits on failures and retries, and report measured cost and quality differences at the same revision.

### H · Assistant UI and conversation experience

**Implementation ready for review.** See [H and I acceptance](#h-and-i-acceptance)
for the observed checks. The exit checkboxes below require human acceptance.

- [ ] **H1** Build the responsive layout in [Visual direction](#visual-direction). Support light and dark themes, readable Markdown, lists, tables, accessible code blocks, safe links, restrained transitions and reduced motion.
- [ ] **H2** Add multiple conversations per project with automatic titles, history search, rename, delete and persistent context. Document where conversations live, retention and deletion behavior. Preserve working session history when introducing storage changes.
- [ ] **H3** Support stop, retry, regenerate, edit earlier questions, copy an answer, copy individual code blocks, save full replies and suggest relevant follow-ups. Make the effect of editing on later turns clear.
- [ ] **H4** Stream where supported. Display only real backend events and clearly separate provisional content from verified results. Test cancellation, connection loss, retry, empty, unavailable, ambiguous and unmapped states.
- [ ] **H5** Collect optional helpful/unhelpful feedback and corrections with the question category and revision. Review recurring failures and add redacted regression cases. User corrections require review before changing graph knowledge.
- [ ] **Exit** Keyboard and touch users can create, find, edit, revisit and delete a chat. Test long chats, expanded evidence, focus restoration, scrolling, reload and project isolation against the live backend.

### I · Interactive evidence, citations, code and graph

**Implementation ready for review.** See [H and I acceptance](#h-and-i-acceptance).

- [ ] **I1** Add keyboard-accessible `@` completion for files, functions, classes and components. Show paths for collisions, resolve a stable ID and recheck it against the selected snapshot.
- [ ] **I2** Display the active project and revision. Make numbered citations open the exact retained source range when available. Provide an inline code viewer with copy and open-in-editor actions. Explain unavailable source.
- [ ] **I3** Preview a directed graph path with relationship labels and provenance. Open the graph with the relevant selection. Back navigation restores the conversation, scroll and input draft.
- [ ] **I4** Provide an evidence drawer with source ranges, relevant excerpts, graph paths, coverage gaps, exports and optional usage details. Separate supporting material from the concise answer. Offer simple and expanded technical explanations.
- [ ] **Exit** Click through every citation and path in the workflow benchmark. Confirm matching project, revision, file and lines, including after changing projects and returning.

### J · Project tutor and developer workflows

**READY_FOR_REVIEW — all six local strategies.** Human acceptance is deferred
to the combined A–K review. This status covers the indexed snapshot and
the supported questions below.

#### Contributor walkthrough

Import the checked-in sample with the normal parser. In one fresh conversation,
try the following in order. Each answer should link back to this snapshot.

1. **Learn.** Ask “Teach me how this repository works.” Try Simple, Auto and
   Technical. Compare the README description, setup information and architecture.
   Technical mode includes an indexed call example where available. The trade-off
   is a review question, not a recorded decision.
2. **Onboard.** Ask “Where should I start reading?” Open the numbered files and
   check the stated purpose of each stop against the excerpt.
3. **Explore.** Ask “Trace authentication through the project.” Inspect the
   selected login function, user lookup and password check. The graph supports
   a nested lookup path. The token-producing return appears in the source.
   The trace stops when the next call lacks a retained edge. Unqualified
   “Trace login” should request clarification between client and service.
4. **Inspect.** Ask “How does this function process input?” Compare the inputs,
   assignment, directed calls and return with the cited code. To see a module,
   ask “How does src/auth_service.py process input?” After a file walkthrough,
   the shorter “How does this module process input?” works with one known file.
5. **Diagnose.** Ask “Why did it fail with ValueError?” Review the guard,
   explicit raise, direct dependencies and mapped test candidates. A supplied
   Python traceback can identify the last frame by exact snapshot-relative
   file, line range and symbol. No file is opened from a supplied path.
   Static analysis cannot determine the running revision or actual cause.
6. **Review.** Ask “What should I review if I change this?” Check stored
   callers and candidate tests. For an indirect example, ask “What should
   I review if I change AuthService.verify_password?” Inspect the test to
   login to password-check path. Test execution remains unverified.

**Boundaries.** Static call paths are bounded to three hops and the configured
evidence budget. A topic lookup can select a traceable login or registration
example. Equal candidates require a choice. Python and JS/TS input notes rely
on recognizable retained signatures and source lines. Dynamic calls, omitted
source, external stores and runtime outcomes require independent evidence.
The existing ZIP route walkthrough covers a registered endpoint and explicitly
identifies unresolved handoffs. Diagnostics use supplied text, without live log
collection. Use redacted traces since Ask history lives in the browser session.

Use one conversation surface with Auto mode and optional depth controls. Keep the supporting evidence consistent across explanation styles.

| Strategy | Example | Acceptance check |
| --- | --- | --- |
| Learning | “Teach me how this repository works.” | Beginner explains purpose and prerequisites, intermediate connects components, advanced follows implementation and trade-offs. |
| Developer | “How does this module process input?” | Show functions, calls, data flow, outputs and source references. |
| Onboarding | “Where should I start reading?” | Give an ordered path through existing files and explain each stop. |
| Workflow exploration | “Trace authentication through the project.” | Follow verified entry, processing, storage and output. Stop at unresolved boundaries. |
| Debugging | “Why might this request fail?” | Relate available logs, errors, handlers, dependencies and tests. Label hypotheses and missing runtime information. |
| Change impact | “What should I review if I change this?” | Show direct and indirect consumers, related tests and review suggestions with evidence. |

- [x] **Automated exit rehearsal.** Chrome followed the sample from a topic
  without symbol names to an indexed implementation, failure candidates,
  affected consumers and test suggestions. The human exit decision is deferred.
- [ ] **Human exit** A new contributor can explain one unfamiliar workflow, locate the relevant implementation and identify what to review without prior knowledge of symbol names.

| Stage / case | Revision and environment | Command or human task | Observed result | Evidence / gaps | Reviewer and decision |
| --- | --- | --- | --- | --- | --- |
| J, six strategies | 2916194 plus local edits, Windows, temporary storage | Sample Ask API and Chrome walkthrough | PASS | Cited paths, depth, input/output, mapped tests and scoped follow-ups. Static evidence only. | Deferred |
| J, separate snapshot | Digest-pinned local Plombery ZIP | `backend/venv/Scripts/python.exe -m scripts.replay_plombery plombery-main.zip` | PASS, 7/7 | Verified source anchor separately from graph hops. Provider transport blocked. | Deferred |
| J, retrieval regression | Three local archive snapshots | `backend/venv/Scripts/python.exe -m scripts.assistant_matrix` | PASS, 22 requests | Checks static retrieval and unresolved symbols only. | Deferred |

### K · Comprehensive evaluation

- [ ] **K1** Run the permanent benchmark on pinned GraphTrace, the checked-in sample and an approved unfamiliar repository. Include different repository sizes, supported languages and incomplete artifacts.
- [ ] **K2** Compare deterministic, keyword, hybrid and generated answers on equivalent questions. Exercise local storage and disposable Neo4j, cold and warm caches, provider outages and explicitly authorized live providers.
- [ ] **K3** Review accessibility, mobile behavior, long conversations, latency, resource usage, cost and unsupported claims. Capture regressions and feed recurring feedback into the benchmark.
- [ ] **Exit** Publish reproducible results, limitations and unresolved risks. Record owner acceptance separately for the verified scope.

## Visual direction

Reconstructed from the supplied dark-mode reference. This wireframe uses **illustrative demo data**. The authentication path is a design example. Every step in a live answer must come from the selected repository.

```text
┌─────────────────────────────────────────────────────────────────────┐
│  ⚯  GraphTrace Assistant                 Project connected       ⋯   │
│     Project name · revision                                         │
│                                                                     │
│                    Explain the authentication workflow here.        │
│                                                                     │
│  Authentication workflow                                            │
│                                                                     │
│  The controller receives the credentials. The service validates      │
│  them and asks the token service to create a token. [1] [2]          │
│                                                                     │
│  ┌───────────────────────────────────────────────────────────────┐  │
│  │ Implementation path · illustrative demo                       │  │
│  │                                                               │  │
│  │                    AuthenticationController                   │  │
│  │                               ↓                               │  │
│  │                    AuthenticationService                      │  │
│  │                               ↓                               │  │
│  │                          TokenService                         │  │
│  │                               ↓                               │  │
│  │                         UserRepository                        │  │
│  │                                                               │  │
│  │ Explore graph path                                          › │  │
│  └───────────────────────────────────────────────────────────────┘  │
│  Copy     Helpful     Unhelpful     Regenerate      Sources (2)     │
│                                                                     │
│  ┌───────────────────────────────────────────────────────────────┐  │
│  │ Ask anything about your project…                              │  │
│  │                                                               │  │
│  │  +    @    Auto mode ▾                                    ↑   │  │
│  └───────────────────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────────────────┘
```

**Design decisions**

- Keep the existing GraphTrace identity, project switcher and theme tokens. Use a calm near-black canvas in dark mode, a light equivalent, high-contrast text, subtle dividers and one restrained accent for interactive elements. Avoid decorative gradients, badges and repeated cards.
- Right-align questions and left-align explanations in a centered reading column. Use space and typography to distinguish turns. Let a concise answer come first, followed by an optional path, clearly separated citations and quiet actions.
- Keep the header and rounded composer reachable. Let the transcript own conversation scrolling. Check both the document and app shell for extra overflow with expanded excerpts at 1917 × 962, 1440 × 900, 390 × 844 and 844 × 390.
- Place search, rename, delete and chat switching in a collapsible history area. Use a side drawer for desktop evidence and a dismissible full-width sheet on narrow screens. Preserve focus, keyboard navigation and readable code on small screens.
- Show connection status only when verified. Label controls for screen readers, support keyboard dismissal and restore focus. Give disabled actions an explanation. Hide unsupported actions until their contracts exist.

**Processing states** — Show “Understanding your question”, “Identifying relevant software entities”, “Retrieving graph relationships”, “Validating source evidence” and “Preparing response” only for corresponding backend events. Skip unused stages and stop on cancellation or failure. When the backend supplies only request state, show a single honest waiting message.

**Parallel frontend work** — Follow the [frontend development protocol](../FRONTEND_DEVELOPMENT_PROTOCOL.md). Prototype with clearly labelled demo data in the approved frontend scope. Keep mock and live states distinguishable. Record contract gaps and obtain lead approval before major redesigns or cross-boundary changes. A failed live request must remain visible.

## Evaluation

Store a versioned evaluation case with a project and revision, prior turns, expected intent, accepted entities, required and excluded evidence, allowed paths, expected uncertainty and scoring rubric. Prefer assertions on verifiable facts over matching one generated paragraph. Record manually reviewed claims separately from automatic checks.

| Metric | How to measure |
| --- | --- |
| Answer correctness and appropriate uncertainty | Report the 0–2 rubric, correct abstentions on insufficient cases and unnecessary refusals on answerable cases separately. |
| Entity resolution and conversation understanding | Correct subjects and carried intents divided by eligible cases. Include correct clarification and reset behavior. |
| Retrieval precision and recall | Relevant retrieved items divided by retrieved items, and relevant retrieved items divided by labelled relevant items, at a recorded cutoff. |
| Evidence accuracy and hallucination rate | Count supported citations, incorrect references and unsupported factual claims against reviewed totals. Track contradictions separately. |
| Workflow accuracy | Compare ordered, directed steps with independently checked paths. Count missing hops, invented hops and unrelated branches. |
| Inference and cost | Record input, cached input, cache writes, output and embedding tokens, provider calls, retries and LLM-free share. Estimate cost with a dated provider rate card and avoid double-counting cached tokens. |
| Cache effectiveness | Hits divided by eligible lookups per cache, with stale rejections and invalidations. Compare cold and warm workloads. |
| Responsiveness and resources | Record sample size, end-to-end latency, time to first visible answer, p50/p95 when meaningful, peak process memory and storage growth on specified hardware. |
| Usability | Record completion of onboarding tasks, source navigation, error recovery, keyboard use and narrow-screen checks. |

Use **unknown** when telemetry is absent. Report denominators and skipped cases. Compare cost per supported answer at equivalent quality. A cheaper result that fabricates evidence fails acceptance.

### Verification commands

Run from the repository root with the approved development environment. These are existing checks to extend. The full database regression requires a verified disposable instance. Live provider checks require authorization, credentials and an agreed budget.

```powershell
python -m pytest backend/tests/test_retrieval_evaluation.py backend/tests/test_graph_retrieval.py -q
python -m pytest backend/tests -q -rs -p no:cacheprovider
npm --prefix frontend test
npm --prefix frontend run lint
npm --prefix frontend run build
backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --self-check
git diff --check
```

The Chrome self-check uses the committed Git snapshot. Record the snapshot separately from local application edits. Mocked responses can test contracts. Keep live generation, semantic search and claim review as separate evidence.

## Acceptance record

Append one row per reviewed batch. Keep detailed session notes in the [development diary](dev_diary.md). Link test reports, screenshots or redacted logs here. Use PASS, FAIL, SKIPPED, BLOCKED or NOT_RUN per check. Record the missing prerequisite for any blocked check.

| Stage / case | Revision and environment | Command or human task | Observed result | Evidence / gaps | Reviewer and decision |
| --- | --- | --- | --- | --- | --- |
| A · offline retrieval | 84a81bd snapshot, local working tree | Seven-case API replay | FAIL · four ambiguous cases | [Run details](#offline-baseline) | Pending |
| B · ZIP audit | Same snapshot, temporary local store | Run the offline baseline and inspect zip_steps | FAIL · 3 gaps, zero provider calls | [Source comparison](#zip-source-audit) | Pending |
| B · factory mounts | Same local snapshot, updated extractor | `backend/venv/Scripts/python.exe -m scripts.assistant_baseline` | 7/8 located, one missing edge | [ZIP source audit](#zip-source-audit) | Pending |
| B · factory regression | Windows, Python 3.11 | `backend/venv/Scripts/python.exe -m pytest backend/tests/test_api_endpoints.py backend/tests/test_incremental_revisions.py backend/tests/test_assistant_baseline.py backend/tests/test_retrieval_evaluation.py -rs -q --tb=short` | 51 passed, 3 skipped, one warning | Disposable Neo4j NOT_RUN | Pending |
| B · focused regression | Windows, Python 3.11 | `backend/venv/Scripts/python.exe -m pytest backend/tests/test_assistant_baseline.py backend/tests/test_api_endpoints.py backend/tests/test_retrieval_evaluation.py -rs -q --tb=short` | 43 passed, one skipped, one warning | Disposable Neo4j NOT_RUN | Pending |

**Review checklist**

- [ ] Failing regression captured before each behavior change, followed by focused, integration and regression results.
- [ ] Deterministic operation verified with generation and hosted credentials disabled. Relevant provider checks recorded separately.
- [ ] Imported code treated as untrusted. Never execute uploaded scripts, install their dependencies or transmit their content without authorization. Keep credentials and sensitive evidence out of logs.
- [ ] Existing API behavior, project boundaries, edge direction, source provenance and revision isolation preserved. Storage acceptance uses disposable data.
- [ ] Browser review includes populated, loading, empty, ambiguous, unmapped, interrupted, unavailable, error, stale and recovery states.
- [ ] Quality and cost compared on the same labelled inputs. Unsupported claims, privacy failures, unresolved blockers and deferred capabilities explicitly recorded.
- [ ] Human reviewer records the supported scope, decision and any exceptions before closing the milestone.

### Upload workflow checks

| Scope | Environment | Command | Outcome | Limits | Review |
| --- | --- | --- | --- | --- | --- |
| B–G · pinned API replay | Local, no key, fresh store | `backend/venv/Scripts/python.exe -m scripts.assistant_baseline` | PASS for direct, queued and scoped ZIP questions. Standalone handler ambiguous | [Replay and limits](#upload-workflow-review) | Human review pending |
| B–G · regression | Disposable local Neo4j 5.26.0, Java 21 | `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <temporary Neo4j> -JavaDirectory <temporary JRE>` | 291 passed, one dependency warning | No skips in this run | Pending |
| H–I · connected UI | Windows, local API with demo disabled | `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --self-check` | PASS · ZIP branches, impact, candidate label, source line, restored chat, ten sample routes | Graph link presence verified, path playback NOT_RUN | Pending |
| H–I · frontend | Windows, Node 24 | `npm --prefix frontend test`, `npm --prefix frontend run lint`, `npm --prefix frontend run build` | 34 passed, lint and build passed | Build warned about chunk size | Pending |

### References

- [Complete project master specification](GraphTrace%20AI%20%E2%80%94%20Complete%20Project%20Master%20Specification.md) and [module responsibilities](GT_Modules.md)
- [Project closeout plan](PROJECT_CLOSEOUT_PLAN.md) and [hardening acceptance](HARDENING_ACCEPTANCE.md)
- [Development protocol](../DEVELOPMENT_PROTOCOL.md) and [frontend development protocol](../FRONTEND_DEVELOPMENT_PROTOCOL.md)

### Project references and evidence navigation

Type @ followed by part of a symbol in Ask AI. Up and Down change the
selection, Enter inserts the reference, and Escape dismisses suggestions.
Submit the completed question with Enter. The picker uses the selected
project's entity search and shows up to six compatible references.

Explore evidence opens the answer's stored sources and directed graph steps.
Each step links to its graph node. Expand an excerpt to copy it or follow
its editor link. Escape returns focus to the opener. Inline sources remain
available for exports and test and documentation mapping status.

### A–D local acceptance checkpoint

The pinned 84a81bd replay passed 9/9 retrieval checks with four responses
containing claims and zero provider calls. The source audit matched 947
complete symbol excerpts and 266 partial prefixes, with zero mismatches,
zero unavailable excerpts and 166 repeated names. Counts cover indexed
functions, methods and classes only. Cache metrics and live costs are unknown.

File-qualified questions now scope names to the indicated path. An explicit
missing path stops provider rewriting. Keyword ties prefer production over
fixture paths. Identical citations sharing a path and range consume one slot.
The independent full workflow, real embeddings, owner budgets, comprehensive
parser coverage and human acceptance remain outstanding.

### E–G local verification

- E. Ask "Give me an offline project summary" to retrieve current snapshot
  totals and citations for available structure, documents and implementation.
  "The second one" uses the immediately preceding ambiguous turn when its
  candidate has a usable symbol reference. The resolved question is shown.
  Summaries are computed on demand. Incremental module summary reuse, durable
  revision revalidation and deeper comparisons remain open.
- F. Ask checks the focused ID, source text and ranges, path names and stored
  directed hops before workflow enrichment. Literal "a calls b" claims must
  have a cited CALLS hop. Checks include Markdown identifiers, invokes,
  passive "is called by" and relative clauses such as "which calls".
  Literal matching cannot verify arbitrary explanations.
  Claim relevance, evidence allocation across subquestions and manual review
  remain open.
- G. Settings below are optional. A blank setting uses the existing defaults.
  Use the GRAPHTRACE_ prefix for environment variables and omit unset values.

| Setting | Scope |
| --- | --- |
| ASK_MAX_PROVIDER_CALLS | Shared call allowance per Ask request. Zero blocks transport. |
| PROVIDER_INPUT_BYTES | UTF-8 content budget for schema, instructions, evidence and question per generation. |
| PLANNER_OUTPUT_TOKENS | Maximum planner output per request to the model. |
| PROVIDER_OUTPUT_TOKENS | Maximum answer output per request to the model. |
| ANSWER_CACHE_ENTRIES | Zero disables reuse. Up to 1024 entries per runtime, 65536 characters per entry. |

Exact answer reuse includes project ID, provider, models, effort, schema,
instructions, question and serialized evidence. The cache stores validated
answer text in RAM. Hits repeat citation checks and omit historical token
usage. Deletion and mapping review invalidate entries. Reuse still runs
retrieval. Hosted cost ceilings, full revision and access isolation, dynamic
token windows and live cold/warm measurements remain pending.

### B2 archive coverage checkpoint

The pinned local replay accounted for 288 files. Parsed status appeared on
127 files. Another 73 had indexed classes, methods or functions without a
parser status. The remaining files included 58 unassessed, 29 unsupported
and one private exclusion. All tracked symbols had an archive path. No
requirement nodes were recorded. Missing requirements cannot be inferred
from that count alone. TypeScript contributed 42 symbol-only files and
19 unassessed files. The report uses aggregate counts only.

### E–G review evidence · local acceptance

**E · Check comparison recovery.** Ask "Compare FastAPI vs UnknownSDK" on
the sample. Draft the technology lookup and verify it stays editable until
sent. Try "Compare FastAPI and Neo4j" and check both citations in order.
After two individual technology explanations, try "compare both". Missing
context, duplicate subjects and lists longer than three require clarification.

Immediately after a cited pair, ask "How is the latter used?" and verify
the context line names the second technology. Reverse the comparison and
try "What about the former?" The assistant uses the displayed order only
when both claims cite their respective subjects. A topic switch resets focus.

**E · Try a three-turn comparison.** Ask how FastAPI works, follow with
"same for Neo4j" and "same for React", then ask "compare all three".
Only consecutive single-technology resolutions in the active chat contribute.
A clarification or another topic resets the selection. The comparison cites
one indexed entry per technology and marks missing implementation excerpts.
Source mentions alone do not verify runtime use. For a file outline, ask
"Walk me through src/auth_service.py". The answer follows indexed symbols
in line order and links to the selected snapshot. An absent file returns
no entity and bypasses provider planning.

**F · Execution claims.** Generated claims that match explicit test outcome,
deployment result or numeric coverage patterns return insufficient evidence.
Tests use a valid requirement citation with invented outcomes. The check
covers the recorded expressions. Imported reports are untrusted. Semantic
review of unrestricted prose remains an owner task.

**G · Optional request reservation.** For a hosted Ask turn, configure
GRAPHTRACE_ASK_MAX_MICRO_USD in millionths of a dollar. Configure
GRAPHTRACE_INPUT_USD_PER_MILLION, GRAPHTRACE_OUTPUT_USD_PER_MILLION
and GRAPHTRACE_EMBEDDING_USD_PER_MILLION as applicable using the selected
models' rates. Both GRAPHTRACE_PLANNER_OUTPUT_TOKENS and
GRAPHTRACE_PROVIDER_OUTPUT_TOKENS should be set for hosted generation.
When the allowance is configured, a call lacking its required price or
generation output ceiling is blocked before transport. The reserve uses
serialized input bytes plus 256 for framing and the configured output
maximum. It ignores cache discounts. This is a per-question estimate.
Actual bills and token use require provider records. Local inference
reserves zero hosted dollars. Omit the allowance for the existing default.

With an exact answer cache enabled, the runtime fingerprints the graph
snapshot and the prompt context. A mapping review or deletion during retrieval
prevents publishing the earlier result. The controlled replay made one
generation on the first question, zero additional generations on its repeat,
and one additional generation on a revision change. This measures mocked
generation calls only. Hosted billing and semantic retrieval remain unmeasured.

### 2026-12-29 · Additional acceptance evidence

| Check | Observed result | Limits |
| --- | --- | --- |
| D workflow | Full Plombery archive, direct caller, direct callees and test impact all passed locally | Independent pipeline creation workflow. The archive lacks a ZIP handler. |
| D semantic | Live synthetic semantic search ranked Session renewal first | One synthetic query. Repository content stayed local. |
| E context | Chrome followed FastAPI to Neo4j to React and compared their source mentions | Local comparison of three indexed technologies. Human explanation review pending. |
| F evidence | Modified excerpts, reversed calls, invented outcomes, numeric coverage and oversized contexts exercised | Literal claim filters have limited language coverage. |
| G cache | Generation one used 3393 input and 44 output tokens with zero cached. Generation two used 3390 input with 3367 cached and 48 output. Both contained the expected duration. | 99.32% of second input reported cached. Recorded token counts do not establish billed savings. |

For the independent replay run
`backend/venv/Scripts/python.exe -m scripts.replay_plombery plombery-main.zip`.
The script checks the reviewed digest before static analysis. The router
in src/plombery/api/routers/pipelines.py lines 61–92 calls run_pipeline_now
in src/plombery/orchestrator/__init__.py lines 489–529. That function calls
create_pipeline_run in src/plombery/database/repository.py lines 58–65.
The archive's test functions are candidate callers. The import performed
zero provider requests. The original result list used random ID tie breaks.
The regression now swaps IDs and requires stable source order.

For the hosted synthetic check use `backend/venv/Scripts/python.exe -m scripts.live_openai_smoke --live`
only with authorized access. Two generation calls and one embedding call
returned HTTP 200. The correct result was 15 minutes in both phrasings.
The owner still needs to set quality targets and review the results.

### A–B verification report · December 29

Reproduce with backend/venv/Scripts/python.exe -m scripts.assistant_baseline --redacted
from the repository root. The target is the fixed SNAPSHOT in that script.
The engine includes working tree changes. Each case starts without a key.
The scoped impact case takes the resolved handler reference from Q4.
Timings include nested operations and must not be summed. Missing token
counts are unknown. The paid provider transport was blocked.

| Decision | Measurement |
| --- | --- |
| Resolution, directed hops and citation membership | 9/9 retrieval checks passed. Four cases produced claims. |
| First observable gap | Q1, Q2, Q3 and numbered Q2 reached generation with a missing key. Q5 requested clarification. |
| Local API timing | 134.43–395.06 ms across nine single observations. Median 173.55 ms. |
| Stored graph | No duplicate node IDs, repeated edges, missing endpoints or illegal checked directions in the pinned run. |
| Static source | 947 full matches, 266 confirmed prefixes, zero stale, unavailable, unknown or mismatched excerpts. 166 recurring names require qualification. |
| UI | Chrome passed all six shipped themes at 390 and 1440 pixels with the same transcript. Keyboard navigation returned to the composer after a simulated timeout. Long scrolling, excerpts and retry passed. |

The shareable output includes case numbers, outcome, first observed gap,
item omissions, stage durations, provider call counts and selected usage
counters. The detailed local mode contains benchmark questions, paths,
candidates and selected IDs. No provider cache hit can be inferred from
absent usage. The browser uses the Ask response's evidence and answer fields
for transcript rendering, Markdown response saving and citation navigation.
Evidence-report downloads can execute a separate lookup. An exported report
requires its own provenance review.

For owner review, the proposed local regression gates are nine of nine
retrieval checks, zero invalid paths, zero invalid cited IDs, zero provider
calls for deterministic cases and zero stale excerpts on a fresh snapshot.
Quality and cost thresholds require owner agreement. The current graph audit
checks CALLS and IMPLEMENTED_BY directions. Missing symbols cannot establish
absence of runtime behavior. Human acceptance remains pending.

### A–C · Offline replay after compound-question routing

Run the local no-key benchmark with
`backend/venv/Scripts/python.exe -m scripts.assistant_baseline --redacted`.
The earlier run retrieved nine intended outcomes with four claim responses.
After scoped fallback and framework decision routing, all nine retrieval
checks passed again. Eight responses contained claims. The unqualified upload
question returned a clarification. No provider calls occurred. Claim count
does not score explanation quality. Single observations ranged from 151.64
to 558.18 ms with a median of 228.75 ms. Replay output differentiates total
time and nested stage times. Time differences across individual runs have no
acceptance threshold yet.

The file audit found 947 complete matches and 266 retained prefixes confirmed
against SHA-256 of the archived bytes. It found zero unavailable ranges,
mismatches, stale sources and unknown revisions for those indexed symbols.
Duplicate names occurred in 166 name groups. A name collision is distinct
from a duplicate ID. A separate malformed fixture checks orphaned edges.
The snapshot diagnostics count directions for CALLS and IMPLEMENTED_BY.
Manual acceptance will be consolidated after Stage K per the owner decision.

Ask "How does the FastAPI backend work, and why did we choose FastAPI?"
to see the route registration and supporting implementation. A registered
handler verifies the relation. An explicit matching decision sentence can
supply the documentation citation. If absent, the response identifies the
gap in the selected excerpts. For change review, both "What is the impact
of verify_password and which tests should I run?" and the tests-first
wording use one target with directed links and no execution claims.

Chrome audited the six available dark palettes on the local sample at
390 and 1440 pixels with a populated transcript. An injected timeout
retained the retrieved evidence. The keyboard check moved focus into the
last turn and back, then submitted with Enter. The application currently
offers a separate light reading palette within Ask AI. Manual contrast and readability review are pending.

### C3, D3 and D4 · Compound impact checks

The sample change-impact question now handles "What is the impact of
verify_password and which tests should I run?" and the reverse order.
The API regression blocks provider requests, checks the login caller
and indirect test and requires an explicit execution caveat.

The review label uses the final TESTED_BY relationship on the selected
path. A manually verified test mapping indicates review of that link only.
An inferred link retains inferred status even if its properties also carry
a review flag. A test that mentions a route is a candidate. No execution
result follows from a static link.

Overlapping complete lines merge before the item limit when the symbol,
source path, node sequence and edge types agree. Conflicting text and
different graph paths stay separate. This preserves a second distinct
citation in a two-item budget. Full independent ZIP persistence review
and broader comparison evaluation are still open.

### D2–D3 · Independent threadpool ZIP replay

CatalogueCanvas at 0b66703dd1ac4d5cad1e38d9921bf3b600cd6c53 provides a complete independent ZIP-to-file
example. It passes an imported ingestion function to a threadpool. The route
registration, callback text and subsequent static hops have separate checks.
The original direct storage verifier failed. Its directed-edge condition still
applies when --callback is omitted. In callback mode the source excerpt must
identify the reviewed symbol and the answer must disclose execution uncertainty.
No synthetic call edge is inserted into the graph.

Use the checked archive path in $archive with the following command.

~~~powershell
backend/venv/Scripts/python.exe -m scripts.verify_upload_workflow --archive $archive --sha256 012afd4726755dd0e73d36e1b2ceb059923748b91c34838867083127df0dcb01 --route "POST /api/items/upload" --handler "server/src/cataloguecanvas/routers/items.py::upload_item" --callback "server/src/cataloguecanvas/ingest.py::ingest_zip_bytes" --sink "server/src/cataloguecanvas/ingest.py::_write_other_file" --test test_upload_zip_creates_item --test test_upload_zip_dedups_on_reupload --test test_upload_rejects_non_zip --test test_upload_oversize_zip_rejected
~~~

The offline run passed all 14 checks with zero provider calls, including
the four listed route tests, exact impacted endpoint, scoped handler,
original line ranges and sink citation. The archive stayed in temporary
storage. Only static analysis ran. The file write is conditional and does
not establish a successful database transaction. An independent direct
ZIP-to-graph persistence example remains open.

### C, E and K · Exact calls and conversation freshness

Run `backend/venv/Scripts/python.exe -m scripts.assistant_matrix` from the root
with the reviewed Plombery ZIP in place. The command pins the sample Git
tree, the GraphTrace baseline commit and the archive digest. It creates a
temporary local store, rejects provider transport and never runs archive code.

| Static Ask replay | Distinct cases | First and repeat |
| --- | ---: | --- |
| Sample authentication | 4 | PASS 8/8 |
| GraphTrace analysis | 4 | PASS 8/8 |
| Plombery pipeline | 3 | PASS 6/6 |

Each project checks incoming and outgoing calls and a nonexistent identifier.
The sample and GraphTrace also require clarification for a bare colliding
name. Positive cases check the selected node, directed edge, source path,
range bounded by the symbol and the target citation. A long implementation
can return a prefix. The expected edge is checked against the stored graph.
This measures static answer consistency only. A repeat does not establish
a cache hit. Live generation and hybrid comparison on these archives are
NOT_RUN. No archive was sent to a provider.

After a successful mapping review in this tab, open Ask again. Old answers
remain visible with an earlier mapping notice. New questions and retries
exclude retired context. A rejected save keeps the prior context. Revision
imports have separate project IDs. Changes made by another client or with
blocked browser storage are outside this session check.

### H and I acceptance

Desktop evidence review (I2–I4) — READY_FOR_REVIEW. Open a numbered citation
to highlight its source. Filter by symbol or path, clear the filter or select
another citation to reveal its source. Back to answer closes the viewer and
returns to the opening control. Search applies to this reply's retained
sources only. Exports keep the full evidence. Chrome exercised the sample
login path, an empty match, uppercase file lookup and keyboard focus return.

The active project name and Git commit prefix or snapshot ID identify the
conversation. Ask uses the existing single-response endpoint. Stop waiting
aborts the browser request. An already dispatched provider request may finish.
The transcript displays verified replies after receipt. No provisional tokens
or simulated backend stages are displayed.

| Check | Automated result | Scope |
| --- | --- | --- |
| H1 | PASS | Six theme layouts, light reading mode, transcript scrolling and viewport bounds. A synthetic Markdown case exercised code copying, lists, a table and inert HTML and unsafe links. |
| H2 | PASS | Search, reload, edit branch, deletion, mobile history and keyboard focus. Draft-only history and malformed saved records have unit checks. |
| H3–H4 | PASS | Stop and retry, regeneration, branch preservation, copied replies and code, editable suggestions, timeout and connection loss. Network faults and formatting were injected in Chrome. |
| H5 | Local review | Feedback stays with the turn and includes a category and snapshot when available. Review correction notes in History before adopting redacted regression cases. Feedback cannot change stored links. No human failure-frequency assessment has been recorded. |
| I1 | PASS | Keyboard symbol choice, path qualification and a simulated missing selection before submission. The API resolves explicit references against the current project. |
| I2 | PASS | Numbered login citation, focused excerpt, Escape return, editor opening and draft recovery. Upload handler link checked against its retained line. |
| I3 | PASS | The ZIP workflow opened the handler, verified a directed link in the visible graph and selected the analysis function. Browser Back restored the transcript. The trail lives in browser navigation state. A step absent from the current preview is labeled as a saved citation. |
| I4 | Implemented | Inspect the retained results and excerpts, mapping state, truncation and available usage. Save displayed evidence captures the displayed snapshot. Auto, Simple and Technical affect the wording of the submitted request. |

**Retention.** Per-project chat history, citations, drafts, feedback and
reading position use sessionStorage in the browser tab. Reloading restores
them. Closing the session, clearing site data or deleting a project in this
tab removes the corresponding history. Delete a single chat through History.
Editing starts a separate branch and keeps the original. Downloaded exports
remain under the user's control. Storage failures surface an alert.

#### C · Literal caller and callee regression

Retrieval and static answers share the direct-call grammar. The sample API
tests check both edge directions without inference, including numbered
questions and backticks. A parsed Python fixture distinguishes run() and
Run() and leaves RUN() ambiguous. Missing names bypass model planning.

Using backend/venv/Scripts/python.exe from the project root

- `-m pytest backend/tests/test_retrieval_evaluation.py -k "literal_calls or direct_calls or missing_call" -q --tb=short -p no:cacheprovider` — 5 failures before the fix, then 10 passed.
- `-m pytest backend/tests/test_retrieval_evaluation.py backend/tests/test_graph_retrieval.py backend/tests/test_assistant_baseline.py backend/tests/test_api_endpoints.py -rs -q --tb=short -p no:cacheprovider` — 113 passed, one disposable Neo4j check skipped because no instance was configured.
- `-m scripts.assistant_matrix` — exit 0. Human review deferred.

#### Conversation and citation regression

Automated exit rehearsal on the local backend with Chrome and temporary
storage, using the checked-in sample and GraphTrace at f0cb738. The archive
comes from Git HEAD. The UI and browser assertions use the working tree.
Reproduce from the repository root with
`backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check`.

**H automated exit — PASS.** Chrome exercised conversation creation, search,
editing, keyboard return, touch emulation and reload at 390 pixels wide.
It reopened a 15-turn conversation, restored expanded source and scrolling,
and returned focus to the composer. The snapshot switch checked a draft and
a transcript against a second project. The session retains open panel indexes
and the active turn and citation ID alongside the draft. A missing or stale
target cannot supply the return link. No additional source copy is needed.

**I automated exit — PASS for citations rendered in the local benchmark.**
After switching projects and returning, the test opened every distinct
numbered source per answer. For source links it checked the snapshot,
node ID, path, line range and displayed text against the stored file.
Calls near the end of a long function can lie beyond its short graph excerpt.
The full file verifies those lines. Graph-only sources have no editor link.

| Benchmark topic | Distinct numbered citations | Verified ranges | Graph only |
| --- | ---: | ---: | ---: |
| Q1 project purpose | 6 | 5 | 1 |
| Q2 FastAPI | 3 | 2 | 1 |
| Q3 Neo4j (retrieved code only) | 0 | 11 | 0 |
| Q4 ZIP upload | 7 | 7 | 0 |
| Q5 change review | 7 | 7 | 0 |

Across Q1–Q5 Chrome checked 23 distinct citations counted per answer. It
verified 21 numbered ranges and two graph-only entries. Q3 retrieved storage
evidence. Chrome opened all 11 source excerpts and checked their ranges
separately. The offline provider
did not generate an answer. Generated Q3 citations are NOT_RUN. The suite uses
conversational variants and additional clarification turns. It checks navigation,
not the quality of prose. Each implementation step selected its corresponding
graph node, four for the direct upload and three for the queued handoff.
The queued case also checked two additional source citations. Browser Back
restored the conversation. The sample editor round
trip also restored the focused source and unsent draft.

**Manual exit check.** Review touch and keyboard interaction, contrast and
long code in light and dark modes. Visit every benchmark citation after
switching projects. Check revision, file and lines against the selected
snapshot. Confirm the clipboard and downloaded files and review any recurring
corrections using sanitized examples. Record a human decision separately.

### H and I desktop visual follow-up

Use an existing answer at desktop width. The project, snapshot and connection
appear in the header. History and New conversation have icon controls.
The response row groups copy, positive and corrective feedback, regeneration,
save and evidence. Suggested questions follow the row. Hover the user message
or Tab to edit. On a long workflow answer, check the question and the first
route and execution caveat. The local ZIP trace fits the implementation path
above the composer at 1663 x 928. Expand the cited calls below it to inspect
the complete supporting sequences and their numbered sources.

Chrome measured a shared answer and composer width of 864 CSS pixels at
1663 x 928 and 1917 x 962, and 768 at 1440 x 900. The column centers in the
project workspace. Human comparison with the supplied reference is pending.

## Local review packet

**Decision requested** · Review the local implementation together after K.
An empty exit box still needs the evidence or decision named beside it.
Prior observations keep their original dates. The following run uses the
working tree, the local store and the existing pinned inputs.

| Stage | Evidence for the reviewer | Boundary |
| --- | --- | --- |
| A | The redacted replay measures stage time, omissions, best-score ties, selected rank, valid references and provider attempts. Q5 had two top candidates and abstained. | Direct routes can bypass ranking. Missing usage is unknown. |
| B | Current focus and clarification options must match the stored node, including properties. The replay checked 947 full and 266 partial excerpts with zero stale, missing or mismatched ranges. | 166 names repeat. The source audit covers indexed classes, functions and methods. |
| C | Natural caller and callee forms, numbering, literal parentheses, mixed case, missing names and file-qualified follow-ups are covered. Chrome reproduced the lost callee direction before the fix. | Review ambiguous choices in context. |
| D | Hybrid retrieval uses the best passage per current symbol. Unknown IDs are ignored. Failed ranking falls back to keyword retrieval. See the separate two-repository workflow records and the matrix below. | The independent threadpool example ends at a file write. A second direct ZIP-to-graph example and live semantic comparison remain open. |
| E | Summarize module caller.py on both sides of a published draft. An unchanged caller loses the missing callee in the new graph. Asking again on the original returns the same answer. Chrome checks follow-up, edits, mapping retirement and deletion. | Module answers use the selected graph on demand. No cross-revision prose cache. |
| F | Reversed paths, altered rows, stale focus, invalid routes and explicit source anchors are checked. File and line bounds must agree within the same cited row. | Free-form meaning and undocumented rationale still need human assessment. |
| G | Output limits participate in exact answer reuse. Tests cover revision changes, invalidation, concurrency, bounded context, pricing reservations and request ceilings. Deterministic replay blocks transport. | Advanced escalation stays disabled. The owner sets prices and spending limits. |
| H and I | See the conversation and citation regression below and the connected Chrome checks. | Human keyboard, visual and accessibility review deferred. |
| J | The six contributor paths have automated coverage. Module summaries include cited direct calls. File walkthroughs stay within the selected path. | A new contributor still needs to perform the human exit task. |
| K | The replay checks directed calls, matching source lines from pinned ZIPs, abstention, ambiguity, first and repeat timings, and provider outages. | Live model quality and billed savings require a separate run. |

### Reproduction and observations

Use `backend/venv/Scripts/python.exe -m` before each Python command at the repository root.

- `scripts.assistant_baseline --redacted` passed 9/9 retrieval cases. Eight answers
  included claims. One required clarification. Zero invalid paths, invalid citation
  IDs or provider calls. Observed local API times ranged from 122.60 to 515.34 ms.
  The graph audit found zero duplicate IDs, duplicate edges, dangling edges or
  violations of the checked direction rules. All 5,602 candidate relationships
  keep their recorded provenance.
- `scripts.assistant_matrix` passed 22/22 requests across 11 cases with transport
  blocked. Each positive answer had to match the original archive excerpt, directed
  CALLS edge, target ID and expected static claim. The two other outcomes require
  clarification or abstention with zero claims. Logs use case numbers. The summary
  reports each ZIP digest so a reviewer can compare identical inputs.

| Archive | Distinct cases | First median ms | Repeat median ms | Top ties keyword / controlled hybrid / outage |
| --- | ---: | ---: | ---: | --- |
| Sample | 4 | 9.75 | 8.40 | 4 / 1 / 4 |
| GraphTrace | 4 | 177.10 | 182.75 | 10 / 1 / 10 |
| Plombery | 3 | 69.80 | 72.50 | 13 / 1 / 13 |

Each ranking probe injects one known result to test score combination. It
cannot establish real embedding quality. The outage preserved the keyword
rank and tie count on all three probes. Repeats include two slower medians.
No general speedup or billing reduction follows from this sample. All 22
deterministic turns avoided inference. Cost per supported generated response
and live semantic precision are unknown.

- `pytest backend/tests -q -rs --tb=short -p no:cacheprovider` passed 336 tests,
  skipped 30 and emitted one deprecation warning. Disposable Neo4j is BLOCKED
  in this environment. No disposable installation was available under TEMP.
- `npm.cmd --prefix frontend test` passed 51/51. See the H/I record for build
  and lint. `git diff --check` passed.
- `scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check`
  exercised FastAPI, the local graph store and Chrome with an offline provider.
  The first failure on the qualified follow-up was reproduced in the API test.
  The corrected run covered desktop, mobile, theme changes, keyboard navigation,
  error recovery, evidence return, file walkthroughs and technology comparisons.
  The final command exited 0. It verified four direct and three queued path
  steps, scoped impact, clarification, retirement of context after a mapping
  change and project deletion. Q3 supplied eleven retained ranges and no
  generated citation. The generated-answer check for Q3 remains NOT_RUN.

### External checks and human review

Live semantic retrieval and a paired generated-answer replay with provider
billing data are BLOCKED pending a separately authorized evaluation environment
and approved test data. Local model evaluation is deferred by owner decision.
Disposable database regression requires an isolated configured instance.
The human evaluation covers explanation quality, onboarding, accessibility,
cost thresholds and acceptance of the recorded limitations. The tracker records
review readiness for the local changes only. No stage has human acceptance.
