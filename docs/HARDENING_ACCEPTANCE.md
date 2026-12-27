# Pre-Phase 8 Hardening Evidence

See the [Session 13 implementation report](HARDENING_IMPLEMENTATION_REPORT.md)
for a numbered account of all 51 items.

## H0 — Baseline

**State: IN_PROGRESS.** Backend and frontend verification prerequisites are
available. Browser automation is BLOCKED. The Computer Use native pipe and
browser access host were unavailable. Whole-process memory remains NOT_RUN.

The local Python launcher works with Python 3.11.9. No environment repair or
dependency installation was needed. Node is 24.19.0. The benchmark ran on an
Intel Core i5-12500H with temporary local JSON storage. It uses an in-process
HTTP test client and does not execute the analyzed source or contact a provider.

| Check | Command from repository root | Observed result |
| --- | --- | --- |
| Offline backend | `backend/venv/Scripts/python -m pytest backend/tests --ignore=backend/tests/test_m2_graph.py -q -rs -p no:cacheprovider` | 138 passed. Five opt-in Neo4j cases skipped, covering API import/rollback/concurrency, documentation, and tests. |
| Full backend | `backend/venv/Scripts/python -m pytest backend/tests -q -rs -p no:cacheprovider` | 155 passed, zero skips. Both test configurations pointed to disposable Neo4j Community 5.26.0 at `bolt://127.0.0.1:17687`, as described in the plan. |
| Frontend | `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build` | Both passed. Three existing lint warnings. Entry JS 579.86 kB, 170.45 kB gzip. |
| Timings and fixture | `backend/venv/Scripts/python -m scripts.hardening_baseline` | Pinned archive upload and evidence assertions passed. |

Fixture tree `34c492d87fa80d97736cdccacba273935bbf2eda` at `cfc2766`
produced 317 nodes and 611 edges. The benchmark prints SHA-256 for the ZIP,
requirements, and mappings. REQ-001 returned the login implementation, the
two expected auth tests, and the linked login documentation. Order and
inventory source paths were excluded. The primary API archived and parsed
the fixture without running its code.

| Local API endpoint | First measured (ms) | Warm median (ms) | Warm p95 (ms) | Response bytes |
| --- | ---: | ---: | ---: | ---: |
| Project listing | 6.287 | 5.595 | 6.398 | 355 |
| Full graph | 9.981 | 13.198 | 38.747 | 213833 |
| Directed dependency view, depth 2 | 6.931 | 7.518 | 10.012 | 1067 |

Each endpoint had five warmups and 30 measured calls. First-request timings
use an already-created application and fixture, so they do not measure
process startup or a cold filesystem. A separate graph read peaked at
2,744,019 bytes of allocations tracked by Python. Whole-process memory and
provider cache latency are NOT_RUN. The benchmark made zero provider calls.

Use standard-library SQLite for new app-owned operational records when a
batch needs durable indexed metadata. Keep graph JSON and Neo4j contracts as
they are. Chrome is installed. Connected browser tooling still needs a
successful handshake before E2E evidence can be recorded.

## H1 — Upload and API safety

**State: IN_PROGRESS.** Added parser isolation and file size limits, path
exclusions, diagnostic counts, configurable CORS methods and the mappings
input. The synchronous upload contract and create-only graph write remain
available. Scope includes items 19, 23, 28, 32, 36, 38, 39 and 41.

The focused command `backend/venv/Scripts/python -m pytest backend/tests/test_hardening.py backend/tests/test_api.py backend/tests/test_parser_plugin.py -q -rs -p no:cacheprovider`
passed 63 tests with three opt-in Neo4j skips. Initial targeted failures
were missing exclusions, no parser timeout and rejected DELETE preflight.
Frontend build and `git diff --check` passed. Browser mappings upload
is BLOCKED by browser tooling. The upload parser subprocess has a wall-clock
deadline and reads only validated files. Path exclusions do not detect secrets
embedded inside otherwise supported content. Code parsers without explicit
file outcome records are shown as not evaluated.

## H2 — Provider runtime

**State: IN_PROGRESS.** Added a lifespan-owned HTTP client, connection pool,
bounded admission, stage timeouts, typed generation failures, and evidence
budgets. Items 4, 7–9, 11, 13, 19 and 33 are covered in part. Existing
generation token policy and provider selection stay in place. No automatic
generation retries or provider switching.

`backend/venv/Scripts/python -m pytest backend/tests -q -rs -p no:cacheprovider`
passed 142 tests with 17 Neo4j checks skipped. A focused test proves that
saturation rejects new work and a failure releases the capacity. Provider
contract tests are offline. Live caching savings and browser verification
remain unmeasured. An in-progress synchronous call is bounded by transport
timeouts and may outlive a disconnected browser.

## H3 — Retrieval caches

**State: IN_PROGRESS.** SQLite stores vectors under application data with
project scope and provider/model/content fingerprints. Per-project locking
prevents duplicate provider work and serializes deletion with indexing.
The configured budget limits serialized vector payload bytes. SQLite page
overhead and transient ranking memory are separate. Frontend project reads
are deduplicated and expire after 15 seconds. Mutations invalidate the cache.

Focused hardening, documentation, and retrieval tests passed 21 cases, with
one disposable Neo4j case skipped. The restart test verifies that a warm
section is not sent to the provider again. Frontend build and diff checks
passed. Concurrent slow-provider evaluation, cache eviction/corruption
coverage and browser navigation were still open at that point. Subsequent
tests verified same-project deduplication, independent work in a second
project, payload eviction and deletion. Corruption recovery and browser
navigation still need acceptance evidence. Answer caching remains optional
and deferred pending usage measurements.

## H4 — Targeted graph access

**State: IN_PROGRESS.** Local listing caches verified file summaries. Neo4j
listing aggregates counts and the bounded preview queries selected nodes and
their stored edges. Graph Explorer offers bounded overview, neighbor focus,
and full graph views.

The H0 benchmark repeated with 30 measured requests. Warm listing median
changed from 5.595 ms to 1.468 ms, with p95 changing from 6.398 ms to 2.677 ms.
Full graph median was 10.208 ms and p95 was 36.159 ms. Bounded dependency
median was 8.646 ms and p95 was 34.698 ms, so rerun before interpreting the
apparent regression. Focused preview was 6.583 ms median, 11.609 ms p95 and
4,683 bytes. Listing now includes diagnostics, so response size increased
from 355 to 424 bytes. The committed fixture tree and sidecars were unchanged.
The ZIP transport timestamp is now pinned for subsequent comparisons.
Frontend build passed. Multi-size performance and virtualization assessment
remain open.

## H5 — Analysis jobs

**State: IN_PROGRESS.** Added durable queued/running/terminal records with
short-lived input blobs, bounded admission, idempotency, and cancellable
parsing. The synchronous upload route remains available. Publication is the
commit boundary. The upload UI polls observed stages and remembers the job
ID for a reopened tab session.

`backend/venv/Scripts/python -m pytest backend/tests/test_hardening.py -q -p no:cacheprovider`
passed eight tests, including job retry, conflict, status after restart,
deletion and cancellation without publication. Browser workflows are
BLOCKED. The tests do not yet simulate process crashes after publication.

### Uploads with development auto-reload

Uploaded Python files previously landed under `.data/uploads`, where Uvicorn
watched them as application changes. Analysis now extracts into the system
temporary directory. A regression checks that scratch paths stay outside the
checkout and are removed afterward.

The exact reported `GraphTrace-AI-main.zip` completed through the background
job API on an isolated Uvicorn server with `--reload` enabled. The stored graph
contained 1,866 entities and 2,619 relationships. The server did not restart.
The focused hardening and API suite passed 48 tests with three opt-in Neo4j
cases skipped.

## H6 — Evidence, review and transfer

**State: IN_PROGRESS.** Scoped search returns typed nodes and distinguishes
duplicate names through path and reference. Tests catalog links preserve the
entity filter, keyword, mapping status, and selected test. Source excerpts are retained on
uploaded graph nodes and retrieved by project/node ID. Graph Explorer loads
the excerpt only when Source is selected. Legacy nodes can return unavailable.
Manual mappings have an optimistic review version and a transaction-bound audit
record. Backup/restore includes retained node evidence and audit metadata.
The existing import path rejects duplicate IDs. Ask AI can download bounded
Markdown and JSON graph evidence reports.

Local focused tests covered source and backup round trip. The disposable
Neo4j regression covered mapping removal/addition, version conflict, backup
conflict and restore. Unified state sharing and consistent evidence labels
across all screens remain partial. Browser verification is BLOCKED.

## H7 — UI recovery and accessibility

**State: IN_PROGRESS.** Project routes now load separately. A route boundary
provides reload on failure. The upload dialog has a name, keyboard file
selection, focus trapping/restoration and an Escape behavior. Some stale
response guards and reduced-motion behavior were added. Existing lint
warnings were resolved and the bundle warning cleared.

`npm.cmd --prefix frontend test` passed two request behavior tests, including
deduplication, mutation isolation, invalidation and cancellation of one
consumer. The frontend build and lint passed. Final entry JS is 287.89 kB
(90.51 kB gzip), down from 579.86 kB (170.45 kB gzip). The 186.59 kB graph
library is a separate chunk needed only by graph routes. Connected UI checks
for all loading, empty, error, ambiguous, unmapped and legacy states are BLOCKED.

## H8 — Regression, measurement and gates

**State: IN_PROGRESS.** The versioned deterministic retrieval fixture ran five
cases and all five matched the expected result. The expected results were
derived from checked-in mappings and need human review. This does not measure
generator claim support or broad embedding relevance. Live Ollama execution is
BLOCKED because there was no installed executable or local service.
The browser access host and native pipe were unavailable. The workflow file
uses the verified test commands and a disposable service. Remote CI is NOT_RUN.

### Hosted OpenAI smoke test

`backend/venv/Scripts/python -m scripts.live_openai_smoke --live` passed using
an isolated synthetic project and the locally configured OpenAI key. It made
three successful requests. No user repository content was used.

| Check | Observed result |
| --- | --- |
| GPT-6 Luna, first question | Generated the expected 15-minute duration. 4,234 input tokens, 48 output tokens, 4,208 cache-write tokens. |
| GPT-6 Luna, rephrased question | Generated the same duration. 4,231 input tokens, 53 output tokens, 4,208 cached input tokens and zero cache-write tokens. |
| `text-embedding-3-small` | Ranked Session renewal first for “duration for extending a sign-in.” 2,685 input tokens in one embedding request. |

This verifies a live cache hit for one matching prefix and one semantic
ranking case. Browser checks, Ollama acceptance, and broader model
evaluation remain open.

### Project overview retrieval

Ask AI recognizes overview questions such as “explain me the project in
short.” It returns graph counts, architecture and requirement highlights,
and stored document sections. The selected provider can use that evidence
to generate a cited summary. The overview stays visible if generation
fails. Unknown requirement IDs still return no match.

A read-only check against the existing CloudScale snapshot resolved the
reported wording to 144 entities and 260 relationships. The regression
tests cover the overview through Ask AI with a provider contract double and
with a provider failure. The subsequent offline suite passed 156 cases with
five Neo4j-dependent skips. Frontend tests, build, and lint passed.

Brief overviews now pass a focused set of overview and architecture sources
to the model and ask for a short explanation centered on the user's workflow.
The page displays the answer first with numbered citations. Source excerpts,
graph details, exports, and usage are available on demand.

The final backend suite passed **172 tests with zero skips** against the
disposable Neo4j Community 5.26.0 instance. The only warning was Starlette's
existing AnyIO alias deprecation. This included the pinned upload and evidence
fixture, summary and neighborhood parity, Neo4j and local review/restore, and
focused job and cache regressions.

For a full local regression from the repository root, run the following with
an existing disposable Neo4j and its compatible Java runtime. The runner
requires unauthenticated loopback Bolt on port 17687 and disabled HTTP/HTTPS.

```powershell
scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <disposable-directory> -JavaDirectory <java-directory>
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
git diff --check
```

The command `backend/venv/Scripts/python -m scripts.hardening_baseline` was
repeated after separating excerpts from the graph read paths. On the pinned
CloudScale fixture with five warmups and 30 measured requests, listing median
was 2.774 ms, full graph was 13.604 ms, and depth-2 dependencies was 8.505 ms.
P95 values were 3.403 ms, 36.680 ms, and 10.950 ms. The full graph payload was
213,902 bytes after separating excerpts, compared with 311,533 bytes when
excerpts were included in the main graph view. The dependency payload returned
to the H0 value of 1,067 bytes. Earlier measurements shifted in both directions,
so the dependency latency guardrail remains open. The final full-graph read
peaked at 2,753,433 bytes of Python-tracked allocations. Whole-process memory
remain NOT_RUN. The hosted smoke test recorded token usage separately from
the H0/H8 local benchmark.

Run the same benchmark with `--extra-nodes 1000` or `--extra-nodes 4999`
for synthetic graphs. The observed 1,001-node full graph and preview were
24.298 ms and 7.673 ms median, with payloads of 308,703 and 10,388 bytes.
The observed 5,000-node full graph and preview after fixing an oversized
optional legacy projection were 113.378 ms and 45.256 ms median, with payloads
of 771,666 and 10,680 bytes. These are local measurements on synthetic file graphs.
Virtualization remains an assessment item because browser rendering was blocked.

## Disposition of all 51 items

The plan retains the full item names and dependencies. A verified slice is
**READY_FOR_REVIEW**. Overall milestone acceptance remains open.

| Original items | Current disposition |
| --- | --- |
| 1–4 | Persistent vectors, payload eviction, content/model keys, project isolation and deletion have focused tests. Whole SQLite file size and cross-process concurrency are not established. |
| 5–6 | Shared frontend reads, invalidation, deduplication and cancellation have Node tests. Connected navigation remains BLOCKED. |
| 7–9, 11 | Managed HTTP client, provider queue, bounded evidence, and generation errors are implemented and tested with provider contract doubles. |
| 10 | Optional answer caching remains DEFERRED pending evidence of benefit and a retention decision. |
| 12–13 | Five deterministic cases and API/bundle metrics recorded. Broader human-labeled relevance, supported claims, live model use and process memory remain open. |
| 14–15 | Summary aggregates and bounded reads tested on local and disposable Neo4j. |
| 16–18 | Durable jobs, observed stages and idempotency tested through the API. Browser retry/reload is BLOCKED. |
| 19–20 | Parser timeout, job cancellation, total provider deadlines and disconnect cancellation covered locally in backend/tests/test_closeout_limits.py and backend/tests/test_worker_limits.py. Hosted cancellation and Ubuntu worker execution remain unverified. |
| 21–22 | Bounded preview and neighbor navigation implemented. Virtualization assessment remains open pending connected browser measurements. |
| 23–24 | Archive/file/time limits and near-limit scale runs verified. OS-level process memory limits and whole-process memory are open. |
| 25–26 | Lazy pages and on-demand bounded source excerpts are implemented. |
| 27–29 | Graph and requirement deep links and diagnostic counts are implemented. Broader shareable page state and unified evidence labels are partial. |
| 30–32 | Scoped entity search, audited mapping review and upload sidecar wiring implemented. Connected form verification is BLOCKED. |
| 33–37 | Provider/job fallbacks, route recovery, evidence reports, demo copy and accessible controls implemented. Full browser matrix is BLOCKED. |
| 38–41 | Path exclusions, temporary cleanup, delete/invalidation, backup/restore and CORS preflight verified in backend tests. Abrupt worker scratch cleanup and broader retention acceptance remain open. |
| 42–43 | Reproducible commands, automated backend/frontend checks and local CI configuration provided. Remote CI is NOT_RUN. |
| 44–46 | D1 remains CONDITIONAL on a shared-deployment decision. |
| 47 | Hosted OpenAI generation, embedding, and cache smoke checks passed. Local-model and browser acceptance remain BLOCKED. |
| 48–51 | DEFERRED to Phase 8. |
