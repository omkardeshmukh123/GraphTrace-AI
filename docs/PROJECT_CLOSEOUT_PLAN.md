# GraphTrace AI — Remaining Work and Project Closeout Plan

Date: 2026-12-24

Status: Confirmed remaining implementation scope. C1 through C5 are READY_FOR_REVIEW within their verified local scopes. Remote CI acceptance and final owner acceptance remain open.

The eight core phases have been implemented within their documented supported scopes. Phase 8 is currently READY_FOR_REVIEW. The latest recorded disposable Neo4j regression passed 216 backend tests with zero skips, and all 34 frontend unit tests, lint, production build and connected Chrome acceptance passed. Sessions 21 and 22 were pushed in checkpoint `6267e04`.

This document consolidates the project specification, module roadmap, development guide, hardening plan, acceptance records, repository implementation and the owner's latest scope clarification. The five items below define the remaining implementation required for project closeout. Broader refinements and extensions require their own prioritization.

## 1. Confirmed remaining implementation

| ID | Priority | Ownership | Remaining feature | Current state |
| --- | --- | --- | --- | --- |
| C1 | High | M1, M2 | Complete Python dependency and inheritance extraction | READY_FOR_REVIEW. Python AST declarations, relative/absolute imports, aliases, direct and resolved method calls, and known inheritance paths are implemented. Dynamic or ambiguous behavior remains explicitly partial. |
| C2 | High | M3, M4 | Strengthen GraphRAG retrieval beyond entity-name matching | READY_FOR_REVIEW. Keyword and semantic ranking, directed paths, cited answers and fallback tested. See C2 verification. |
| C3 | High | M1, M2, M3, M4 | Implement individual API endpoint intelligence and API impact analysis | READY_FOR_REVIEW. Static FastAPI and Express routes now have individual graph identities, handler evidence and a dedicated Change Impact view. See C3 verification below. |
| C4 | High | M1, M2, M3 | Implement incremental graph updates across revisions | READY_FOR_REVIEW for verified Python file-local reuse with full relationship reconstruction. Local and disposable Neo4j comparison passed. See C4.2. |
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

#### C2 verification — Session 26

READY_FOR_REVIEW for static retrieval in one snapshot. Exact requirement IDs,
symbols and project inventories retain priority. GET evidence stays deterministic.
Ask AI can combine keyword matches with cached project-scoped embeddings of
symbol titles, paths and compact descriptive text. Source excerpts are searched
lexically and included in answer evidence. The first semantic question on a
new project can embed many titles. Configuring OpenAI sends this material and
the question to the configured provider. Use local processing for private inputs.
Provider failure preserves keyword matches. Equivalent scores remain ambiguous.

For a resolved symbol, direct call questions follow CALLS edges. Dependency and
impact paths use up to three hops. Service exposure and route handlers use
EXPOSES and DEPENDS_ON. Ask AI shows stored direction, edge types, source ranges
when available and missing evidence. Ranking never creates links. Saved responses
carry the displayed paths. Hybrid JSON downloads use the submitted evidence
because the deterministic report endpoint can return different matches.

- Six checked-in sample cases cover callers, qualified callees, duplicate login
  names, code behavior, rate limiting and unsupported telemetry. The two login
  targets verified against source were find_by_username and verify_password.
  Token generation appears in source but has no stored CALLS edge in this fixture.
- The directed and hybrid fixtures check services, test cases, document sections,
  composed route handlers, unrelated endpoints, provider outage, equal ranks and
  separate project caches. An initial test treated a cached query as unavailable
  during an outage. The corrected case checks both cached and fresh queries.
- Live synthetic OpenAI check with four functions and one stored CALLS edge.
  The first paraphrase missed capture_payment at 0.55. With text-embedding-3-small
  the observed target cosine was 0.425. At 0.32 the payment paraphrase resolved
  with the expected citation, the direct caller answer cited send_receipt and
  unrelated satellite telemetry returned insufficient evidence. This is a
  small calibration example. The threshold is model-specific and false
  positives and misses on larger projects remain possible. No repository was
  sent for this live provider check.
- The OpenAI generation default is now gpt-6.1-terra with low reasoning. A
  synthetic structured response passed citation validation with 139 input and
  26 output tokens. Embedding model, provider selection and Docs defaults remain
  configurable. Live Ollama verification is deferred by owner request.
- `backend/venv/Scripts/python.exe -m pytest backend/tests/test_graph_retrieval.py backend/tests/test_retrieval_evaluation.py -q --tb=short`
  and the endpoint tests are included in the full guarded disposable Neo4j
  run using the C3 runner command. 235 passed, zero skipped, one Starlette
  deprecation warning. `npm.cmd --prefix frontend test` passed 34 tests.
  `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build`
  passed with the existing Vite bundle-size warning.
- `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --self-check`
  passed the real API and browser workflow including sample caller direction,
  source location and project inventory. Hosted tests used a synthetic graph
  separately. A browser rerun after export changes exited nonzero with only
  the subprocess error retained. A repeat passed the Ask AI path check and
  finished with exit 0. The intermittent failure remains unexplained.
  Generalized accuracy and owner acceptance remain unverified.

#### C2 follow-up - Project understanding and implementation evidence

The original transcript showed a generic overview, a module list derived from
an isolated frontend README, a technology label for an implementation question
and an ambiguous architecture match on a follow-up. Regression checks now cover
the supplied wording. A project overview can explain a concrete workflow at
the requested level of detail. Inventory questions prefer root architecture
and documentation ahead of nested UI documents. The generation context includes
up to six retained symbols from different files with source ranges. Their
individual citations do not imply graph links. Labels alone cannot establish
deployment, runtime selection or implementation.

Ask AI expands a short architecture recheck after a resolved inventory using
only the preceding inventory kind in the same project's conversation. The
original question remains visible. No previous answer text enters the query.
This is limited follow-up resolution. A separate question about a named
technology still needs that technology in the question or snapshot evidence.

- The parser regression initially failed on "list down" and then exposed
  missing excerpts. The regression now uses the same excerpt retention step
  as upload analysis. A second failure matched Go inside logout. Matching
  identifier boundaries fixed it. A local nine-file GraphTrace inspection
  retrieved Neo4jGraphStore in backend/app/graph/store.py and write_graph
  in backend/knowledge_graph/graph_writer.py. Stored excerpts can be incomplete.
- Two live Terra prompts used a synthetic example only. The driver explanation
  cited the function and qualified its connection status. The technology
  inventory identified Redis as documentation-only and cited the README.
  No hosted rerun used the private uploaded project.
- The initial Chrome test timed out at the technology follow-up. The C2
  Chrome command with self-check passed the real upload, modules, technology
  inventory, misspelled follow-up and GraphTrace inventory. Generation was
  unavailable during browser verification. The synthetic provider checks
  and connected local workflow are independent.

- Final regression: `backend/venv/Scripts/python.exe -m pytest backend/tests -q -rs -p no:cacheprovider`
  with the disposable runner environment passed 237 tests with zero skips and
  one Starlette warning. The first sandbox launch timed out checking ownership.
  The resumed test block verified the temporary Java installation and loopback
  listener before running. PowerShell Stop-Process raised a cleanup error.
  After verifying the exact PID, start time and installation path, the test
  process exited via System.Diagnostics.Process and port 17687 was free.
  Frontend test passed 34 cases. Lint, build and diff checks passed with
  Vite size and Git line-ending warnings.

#### Conversational Ask AI verification

The first provider instructions covered evidence and citations only. A new
read-only query interpretation prompt can request an overview, architecture,
an allowlisted inventory or a keyword search once after a miss. It cannot
run code or author graph edges. The original question is preserved for
generation. Missing references, ambiguity, unsupported intents and provider
failures do not trigger a second rewrite. The browser uses the last resolved
topic in the same project for short follow-ups and displays the expansion.
There is no general multi-turn memory. A weak resolved match can still prevent
a rewrite. Keyword search without a provider has limited language coverage.

- Initially 11 of 12 conversational requests failed. After implementation,
  extra downstream functions and test callers were checked against the
  sample graph and expected results corrected. New cases caught incorrect
  passive calls, change questions, colloquial summaries and architecture.
  `backend/venv/Scripts/python.exe -m pytest backend/tests/test_graph_retrieval.py backend/tests/test_retrieval_evaluation.py -q --tb=short`
  passed 43 cases. Mock checks include rejection of invented requirement
  terms, unsupported and unresolved searches, one retry, original wording,
  planner input isolation and offline fallback.
- Live synthetic Terra checks interpreted an informal Hinglish project summary
  as overview, an informal subsystem request as component inventory and
  customer identification as customer identity verification. A generated
  caller answer cited the stored caller. Impact wording qualified what
  could break. No uploaded code was sent during live model checks.
- The C2 Chrome workflow with self-check failed waiting for direct callees
  before the context fix. It passed after the fix, including caller-to-callee
  follow-up, technology inventory and scoped architecture recheck with local
  evidence. The hosted synthetic checks were separate.
- The disposable Neo4j runner was invoked with the same temporary installation,
  ownership and listener guards as C3. An in-memory variant used the working
  directory for the venv and System.Diagnostics.Process cleanup for the verified
  Java child. Backend regression passed 255 cases with no skips and one
  dependency deprecation warning. Frontend tests passed 34 cases. Lint and
  production build passed with the existing bundle size warning.

### C3 — API endpoint intelligence and impact

- Start with statically identifiable routes in the supported Python and JavaScript/TypeScript code. Extract method, route path, framework, handler reference and evidence location.
- Establish endpoint-to-handler and appropriate component relationships. Introduce the necessary shared contract additions with compatibility and schema checks.
- Include affected API endpoints in dependency, architecture, requirement and change-impact results when the graph contains a supporting path.
- Make endpoint identities stable within each snapshot, distinguish route changes across revisions and retain original evidence for link review.
- Acceptance: real fixtures have multiple routes, shared handlers, route parameters and unrelated endpoints. Verify endpoint identity, source navigation, impacted API inclusion and exclusion, and compatible local/Neo4j storage and frontend reports. Dynamic or unresolved routes remain explicit limitations.

#### Acceptance case — Composed FastAPI routes

Use a two-revision fixture with `app.include_router(users, prefix="/api/v1")`
and `users = APIRouter(prefix="/users")`. Register the same handler for
`GET /{id}` and `DELETE /{id}`. Register an unrelated handler for `GET /health`
on the same router. In the second revision, edit only the shared handler body.

- Verify two distinct endpoint IDs for `GET /api/v1/users/{id}` and
  `DELETE /api/v1/users/{id}`. Both must link to the same handler. Check that
  the graph contains no extra endpoint for the unmounted path `/{id}`.
- Select the changed handler in Change Impact. The affected endpoint set must
  contain exactly those two method and path pairs. Exclude
  `GET /api/v1/users/health` even though it shares the router and prefix.
- On both local and disposable Neo4j storage, verify the stored evidence paths
  and follow each affected endpoint's source link from the frontend report.

#### C3 implementation and verification

New analyses identify an `API_ENDPOINT` by application file, application binding,
HTTP method and composed path. The project ID scopes its graph ID. The registration
file and lines, mount locations, framework and handler reference are retained.
`COMPONENT/SERVICE -[EXPOSES]-> API_ENDPOINT -[DEPENDS_ON]-> FUNCTION` uses existing
edge types. Requirement results include route context while keeping direct
implementation IDs separate. A handler edit triggers link review. A prefix
change removes the previous identities and adds new ones.

To review, analyze a fresh snapshot, select the handler in Change Impact and
open **Affected APIs**. Expand **Evidence path** and use **Open in Editor** to
inspect the registration. Counts reflect the current traversal depth and limits.
Older stored snapshots require fresh analysis for these facts.

Supported cases include module-level FastAPI decorators with literal prefixes,
local and imported routers, and same-file Express registrations with named
handlers and literal mounts in JS/TS. Application factories, computed routes,
runtime middleware, cross-file Express bindings and anonymous callbacks can
leave gaps. Conflicting handlers are excluded from confirmed results. A file
with recognized but unresolved registrations can carry `endpoint_extraction=partial`.
An empty result cannot establish that a project exposes no routes.

- `backend/venv/Scripts/python.exe -m pytest backend/tests/test_api_endpoints.py -k "not neo4j" -q --tb=short`
  passed four local cases. Initial failures exposed missing endpoints and an
  oversized path that could reject the entire import. The final checks cover
  registration order, distinct methods, aliases, partial extraction and path changes.
- `npm.cmd --prefix frontend test` passed 34 tests. `npm.cmd --prefix frontend run lint`
  and `npm.cmd --prefix frontend run build` passed with a Vite chunk-size warning.
- `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --self-check`
  passed on local storage with the real API. Chrome verified two affected methods,
  the stored DEPENDS_ON edge, exclusion of health and navigation to lines 3 and 4.
  The sample workflow and Git HEAD inventory passed.

- `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory "$bundle/neo4j-community-5.26.0" -JavaDirectory $java`
  passed 225 backend tests with zero skips and one dependency deprecation
  warning. The local and Neo4j cases each checked both revisions, stored source
  excerpts, directed edges, review flags and exclusion of the unrelated handler.
- For Chrome on Neo4j, an in-memory variant of the same guarded runner used a
  fresh temporary copy of the disposable installation (bin, lib and conf only).
  The first attempt called a pytest fixture directly and failed before startup.
  With explicit settings the reused test database contained extra projects and
  failed the single-project assertion. The fresh installation passed the full
  browser workflow, including both editor links. The temporary runner replaced
  the pytest line with the following invocation from the repository root.
  The standard browser command continues to use local storage.

```powershell
& backend/venv/Scripts/python.exe -c "from scripts import audit_sample_workflow as audit; from backend.app.config import Settings; audit.Settings=lambda **kwargs: Settings(**dict(kwargs,store='neo4j',neo4j_uri='bolt://127.0.0.1:17687',neo4j_password='disposable',graph_writer='backend.knowledge_graph.graph_writer:write_graph')); audit.main()" --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'
```

### C4 — Incremental graph updates across revisions

- Establish an independent full-rebuild comparator for changed, added, removed, moved and renamed files.
- Use verified content fingerprints and parser/configuration compatibility to reuse unchanged extraction work. Recompute affected dependencies, architecture context, test/doc mappings and revision-link evidence when their inputs change.
- Preserve complete immutable historical snapshots, create-only imports and current duplicate rejection. A revised snapshot should contain the same evidence as a correct full re-analysis. In-place graph mutation is a separate architectural decision if it would compromise historical review.
- Handle invalidated files, ambiguous symbol matches, parser version changes, interrupted jobs and rollback. Retain the full rebuild path when incremental reconstruction cannot be established safely.
- Acceptance: compare incremental and independent full-rebuild artifacts and edges on both graph stores. Verify stale-edge removal, unchanged artifacts, original source preservation and provider-independent operation. Record actual reuse, latency, resource measurements and equivalence limitations.

#### C4.1 - Cold rebuild comparison baseline

In progress. `backend/tests/test_incremental_revisions.py` constructs a separate
source tree, runs the checked-in static parser from scratch and retains source
excerpts. It compares node and directed relationship multisets with all their
properties, including fingerprints, stored locations and snippets. Snapshot
IDs, project display name, import origin, baseline ID and publication analysis
statistics are excluded. Nodes with indistinguishable type, name and properties
share a comparison key. The check does not prove identity for ambiguous nodes.

The control case edits a function, removes and adds files, moves a file and
keeps a caller unchanged. The stale call must disappear. Negative controls
remove a node or edge or shift a source line. The publication case exercises
a real editor revision, duplicate rejection, an immutable original and both
retained source versions. Both builds still use full extraction. The test
does not demonstrate cache hits or a speedup. File-set changes are exercised
as independent repository trees. The editor continues to publish edits only.

- Initial checks failed with an absent comparator, a dangling endpoint and a
  mismatched system name. The cold tree now uses the real upload root name.
  The first database run exposed an unregistered disposable fixture. Registering
  the guarded fixture corrected it.
- `backend/venv/Scripts/python.exe -m pytest backend/tests/test_incremental_revisions.py backend/tests/test_draft_impact.py -q -k "not neo4j" --tb=short`
  passed four local cases, one deselected.
- The session 26 disposable runner with `backend/tests/test_incremental_revisions.py backend/tests/test_draft_impact.py backend/tests/test_revision_comparison.py -q -rs -p no:cacheprovider`
  passed 14 cases, no skips, one dependency warning. The guard checked the
  temporary installation, loopback port and Java process ownership. The
  temporary command used the repository working directory and the verified
  Java child cleanup documented under C2.
- This was the comparison-only checkpoint. See C4.2 for the production integration and results.

#### C4.2 - Verified local extraction reuse

READY_FOR_REVIEW for immutable draft publication and explicitly based Git
revisions. The initial upload builds local Python facts in the parser subprocess.
The next draft uses only its original snapshot. Git can use an already imported
baseline commit from the same repository key. A plain ZIP has no inferred
predecessor. A Git import without an explicit baseline gets a cold build.

The built-in parser stores a bounded JSON member in the same local ZIP as
the admitted source. The metadata lives under inputs, outside repository/.
Publication and removal therefore share the existing archive lifecycle. The
source archive remains local even with a Neo4j graph store. The prior PROJECT
node supplies the expected SHA-256 checksum. Compatibility covers the parser
entry point, Python version, file-fact format, static parser source digests,
archive exclusions and per-file admission limit. Each lookup additionally
requires an exact relative path, byte hash and fact kind. Moved, renamed, new
and modified inputs miss. Removed inputs disappear from the next cache. Old
snapshots, a mismatched configuration, corrupt bytes or missing optional facts
fall back to extraction. The JSON budget is 8 MiB per snapshot. Cached facts
may include docstrings and private symbol names and require the same protection
as the source archive. No repository-supplied cache, pickle, AST or DB query
is loaded. The checksum is an integrity check against the trusted stored graph,
not an authenticity guarantee against local access to both storage layers.

Only Python symbols, pytest discovery, docstring locations/text and revision
definition fingerprints are eligible. The Python resolver still reads syntax
to bind imports, calls and routes against the revised tree. The JS/TS compiler
runs afresh. Cross-file resolution, references, architecture, test links,
requirements, manual-evidence carryover rules and excerpts run again. This
conservative strategy invalidates dependent edges globally. The database
receives a complete new graph and the old snapshot remains immutable.
The root node's extraction properties report counts by operation. A reused
file means every requested cacheable pass hit. It does not imply zero syntax
parsing or zero graph work. The oracle separately checks the counters and
excludes these publication properties, plus Git origin checked by the Git test,
from the cold-graph comparison.

**Observed verification**

- The API draft test initially failed with a missing extraction record. With
  the worker enabled, the six-Python-file example recorded five reused and
  one recomputed file. A configuration change initially reused five files
  incorrectly. After adding the admission signature the same test observed
  zero hits. Injected publication failure removed the candidate archive,
  preserved the previous one and allowed retry.
- Repository-tree tests cover malformed Python, duplicate declarations,
  deletion and movement, docstring and pytest links and stale document targets.
  The Git API fixture exercised a real rename, addition, removal and edit. It
  recorded three eligible hits and three recomputations. The first comparison
  exposed snapshot-specific Git properties. The test now verifies the exact
  commit pair before comparing extraction. Both draft and Git publication
  tests ran against local and disposable Neo4j with separate cold builds.
- `backend/venv/Scripts/python.exe -m pytest backend/tests/test_incremental_revisions.py -k "not neo4j" -q --tb=short`
  initially passed five cases with the store-specific cases excluded. The
  Git and configuration tests were added afterwards and run individually.
  The full guarded disposable database run below supersedes these subsets.
- `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory "$bundle/neo4j-community-5.26.0" -JavaDirectory $java`
  used an in-memory runner copy with repository-relative backend paths and
  System.Diagnostics.Process cleanup inside the runner's verified Java guard.
  The attempted subset substitution did not match the runner flags, so the
  full command `backend/venv/Scripts/python.exe -m pytest backend/tests -q -rs -p no:cacheprovider`
  ran. **264 passed, no skips**, one dependency warning, 116.63 s for the suite.
- `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --self-check`
  passed ten SPA routes on the pinned sample, editor draft publication,
  TypeScript revision creation, stale evidence and original/current source
  navigation, Git selection with simulated desktop input and repository
  inventory. No hosted inference or external download was required.
- `backend/venv/Scripts/python.exe -m scripts.measure_revision_reuse` appended
  one function to a temporary copy of src/auth_service.py from
  `cfc2766a7ee6d8ba2a48984abdf6608ac9bef34f:sample_project`. Three alternating pairs
  yielded equal artifacts. Median wall, Python process CPU and peak traced
  Python allocations were 0.8284 s, 0.546875 s and 1,673,928 bytes cold versus
  0.6058 s, 0.328125 s and 1,583,711 bytes with reuse. Both generated 40,601
  bytes of uncompressed JSON. The warm run reused 13 of 14 Python files
  (13 symbol, 13 fingerprint, 13 docstring and 4 pytest lookups).
  Measurements include static analysis and JSON handling. They exclude worker
  startup, child CPU/RSS, ZIP persistence, graph storage, publication and UI.
  These results describe this small fixture only.

Limitations: no persistent cross-file edge reuse, no JS/TS file-local reuse,
no background prewarming and no in-place mutation. Crash recovery for abrupt
host loss during the archive-to-store publication window is NOT_RUN. Remote
CI and human acceptance remain open. No provider, graph schema or editor
operation is required to use the cache.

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
| 51 | C4.2 covers verified Python file-local reuse and full relationship invalidation. Independent JS/TS extraction caching and in-place updates are outside the verified scope. |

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

## Session 29 - Connected acceptance, 2026-12-27

Local regression passed. The guarded disposable Neo4j workflow described in
C4.2 ran 264 backend tests with zero skips in 121.21 seconds, one Starlette
deprecation warning. Frontend npm test passed 34 cases. Lint and build passed
with the existing chunk-size warning. The C4.2 Chrome command with --self-check
passed ten routes, caller follow-ups, route impact, immutable revisions and
the pinned sample. Native desktop folder selection was simulated. Clean CI,
private GitHub access and owner review remain unverified.
