# Phase 8 — Change Impact

## Selected-entity and requirement impact

Status: READY_FOR_REVIEW, pending owner acceptance.

The first backend slice implements the initial selection workflow described in
Phase 8 of GT_Modules.md and the master specification. It uses the existing
project graph through M2 storage, M3 traversal, and M4 presentation.

### Contract and behavior

- `GET /projects/{project_id}/impact/{node_id}?max_depth=2&limit=200` reads the
  stored graph. Depth is bounded from 1 to 10 and the returned candidate limit
  from 1 to 200. Missing projects or entities return 404.
- The response includes the seed, depth and result limits, truncation, and
  categorized candidates with source metadata. Each path preserves original
  edge endpoints, type, properties, and traversal direction.
- Dependencies propagate from a changed dependency to its dependent. Selected
  ownership scopes expand to owned code. Ancestors discovered during propagation
  do not expand to unrelated siblings. Requirement seeds follow explicit
  implementation mappings. Tests, documentation and other requirements are
  terminal evidence categories.
- The live Entity Impact and Requirement Impact workflows consume the backend
  result. Loading, errors, retry, and depth changes retain project scope.
  Evidence paths are available in the result tables; exports identify the analysis
  source and include test, requirement and documentation paths.
- All results are potential review candidates. Edge verification and inference
  status apply to the evidence used. Runtime behavior is unevaluated.

### Observed verification

| Command | Result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_change_impact.py -q -p no:cacheprovider` | 4 passed. Initial missing-route tests failed; an additional overlapping ownership/dependency regression also failed before its fix. |
| `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <disposable Neo4j directory> -JavaDirectory <disposable JDK directory>` | 191 passed, zero skips, one existing Starlette deprecation warning. The impact endpoint tests use temporary local storage; the shared regression includes disposable Neo4j integration. |
| `npm.cmd --prefix frontend test` | 34 passed, including stored impact report provenance. |
| `npm.cmd --prefix frontend run lint` | Passed. |
| `npm.cmd --prefix frontend run build` | Passed, existing large-chunk warning. |
| `$env:PLAYWRIGHT_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'; npm.cmd --prefix frontend run test:e2e -- --workers=1 --timeout=30000 --reporter=list` | 23 passed. The first two-worker run had 22 passes and one editor-loading timeout; the isolated editor suite passed 3/3 before the final serial run. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'` | Passed against the real local API and pinned sample `cfc2766a7ee6d8ba2a48984abdf6608ac9bef34f:sample_project`. |

The live Chrome test checked ZIP analysis, the stored login impact path, the
expected login test and exclusion of unrelated order and inventory tests,
original graph edges, requirement selection, depth changes, failure recovery,
and deletion cleanup. The first requirement assertion used a different selected
requirement than the API lookup; explicit selection corrected the test.

Final `git diff --check` passed. Existing working-tree edits from the M4 follow-up
remain present. No commit, push, or deployment was performed.

## Stored snapshot comparison

Status: READY_FOR_REVIEW, pending owner acceptance.

Upload two versions of the same repository as separate projects. Open the newer
project, select Change Impact → Snapshot Comparison, and select the older
project as the baseline. The comparison is read-only and works without an LLM.

- `GET /projects/{project_id}/revisions/compare?baseline_id={older_id}` supports
  a status filter and bounded `offset` / `limit` pagination (1–200). Both
  original project IDs and entity IDs are retained. The same snapshot returns
  422; unavailable snapshots return 404.
- The static parser worker retains SHA-256 fingerprints of complete source
  files, Python definition ASTs (including decorators), documentation section
  text and recognized requirement blocks. Python fingerprints are versioned
  by the interpreter's major and minor version. Line shifts and ordinary
  comments do not change the AST fingerprint.
- Exact qualified identities are compared across snapshots. A unique matching
  fingerprint can suggest a move or rename. Duplicate identity/content matches
  are ambiguous. Missing or incompatible fingerprints are not evaluated.
- Status counts include unchanged entities. The default table contains review
  items, and filters and pagination allow explicit unchanged review. Original
  and current entity links open their respective project graphs. The current
  comparison selection, filter and page are retained in the URL for back navigation.
- Added and removed labels describe presence in the extracted graphs. A
  modified fingerprint records a static artifact change. It cannot establish
  runtime behavioral equivalence or guarantee extraction completeness.
- Existing imports are not retroactively changed. Legacy graphs, unsupported
  symbol languages, and derived architecture can lack comparable evidence.
  Moves combined with code edits may remain separate additions/removals.
  Requirement hashes follow the existing recognized SRS block boundaries.

### Observed snapshot comparison verification

| Command | Result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_revision_comparison.py -q -p no:cacheprovider` | Initial 2 tests failed with the missing route; both passed after implementation. The subsequent ambiguous docstring test failed before the fix. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_revision_comparison.py -k 'not neo4j' -q -p no:cacheprovider` | 4 passed, one deliberately deselected. |
| `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <disposable Neo4j directory> -JavaDirectory <disposable JDK directory>` | Final full backend regression passed 196 tests with zero skips and one existing Starlette deprecation warning. Revision comparison tests covered both temporary local storage and disposable Neo4j. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` | Passed. |
| `npm.cmd --prefix frontend run build` | Passed with the existing large-chunk warning. |
| `$env:PLAYWRIGHT_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'; npm.cmd --prefix frontend run test:e2e -- --workers=1 --timeout=30000 --reporter=list` | 23 passed. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'` | Passed against the pinned sample and a second ZIP differing by one edit to the login error message. |

The revision tests verified modified Python definitions, unchanged shifted
definitions, file moves, renamed symbols, additions and removals, changed
documentation, tests and requirement bodies, ambiguous fingerprints and
docstring identities, legacy
graphs, pagination, invalid requests, and immutable backups. The connected
Chrome test checked actual ZIP analysis, the correct login change and exclusion
of unrelated order and inventory changes, before/after graph links, Back
navigation, retry, pagination and narrow-screen layout. The second project was
deleted from disposable storage after the check.

The disposable regression command was run from the repository root:

```powershell
$bundle = (Get-ChildItem $env:TEMP -Directory -Filter 'graphtrace-phase5-*' | Select-Object -First 1).FullName
$java = (Get-ChildItem -LiteralPath $bundle -Directory -Filter 'jdk-*' | Select-Object -First 1).FullName
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory "$bundle/neo4j-community-5.26.0" -JavaDirectory $java
```

Final `git diff --check` passed. Changes remain local.

## Revision relationship and impact review

Status: READY_FOR_REVIEW, pending owner acceptance.

The Snapshot Comparison workspace now provides two complementary review
workflows. Relationship review compares stored dependency and traceability
links. Review impact opens independent baseline and current impact reports
for a selected changed artifact.

### Contract and behavior

- `GET /projects/{project_id}/revisions/links?baseline_id={older_id}` returns
  categorized relationship review items, with status filtering and bounded
  pagination (1–200). The comparison covers dependency links and explicit
  implementation, test, documentation, reference and description links.
- Relationship matches use the cross-snapshot entity comparison, original
  edge direction and relationship type. Historical and current evidence
  properties and original endpoint IDs are preserved. Ownership and other
  structural edges are outside this link-review scope.
- **Stale candidate** identifies a historical link absent from the current
  extracted graph. **Review required** identifies an edited endpoint,
  changed evidence properties, or tentative moved/renamed identity.
  **Retained** identifies independently present links with matching
  endpoint fingerprints and evidence semantics. Added, ambiguous and
  not-evaluated links are also explicit. Whole-file hashes and line
  positions remain in the returned evidence but are excluded from the
  evidence-property comparison to avoid treating unrelated edits in the
  same file as changed link semantics.
- `GET /projects/{project_id}/revisions/impact?baseline_id={older_id}&side=current&entity_id={id}`
  returns the selected artifact change and separate impact reports, using
  the stored graph on each side. Depth is bounded from 1 to 10 and candidates
  from 1 to 200 per snapshot. Removed entities have only a baseline report;
  added entities have only a current report. Unchanged, ambiguous and
  not-evaluated selections return 422.
- The UI exposes status counts, link direction, endpoints, stored provenance,
  before/after graph navigation, impact paths, limits, retry and pagination.
  Selection and filters persist through browser back navigation.
- No evidence properties, mappings, or graph identities are copied,
  automatically approved, modified or removed. A missing link is an
  extraction observation requiring review. Another valid path can still
  connect a related test or documentation item.

### Observed relationship and impact verification

Implementation files in this batch:

- Backend: `backend/app/graph/revision_review.py`, `backend/app/graph/revisions.py`,
  `backend/app/api/routes.py`.
- Frontend: `frontend/src/api.ts`, `frontend/src/pages/RevisionComparison.tsx`,
  `frontend/src/pages/RevisionLinkReview.tsx`, `frontend/src/pages/RevisionImpactReview.tsx`,
  `frontend/src/pages/ChangeImpact.css`.
- Verification: `backend/tests/test_revision_review.py`, `frontend/e2e/live_smoke.mjs`.
- Documentation: this record, `docs/dev_diary.md`, `frontend/README.md`.

| Command | Result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_revision_review.py -k 'not neo4j' -q -p no:cacheprovider` | Initial 2 failures due to missing routes/module; after implementation 2 passed, one Neo4j case deliberately deselected. |
| `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <disposable Neo4j directory> -JavaDirectory <disposable JDK directory>` | Full backend regression passed 199 tests with zero skips, one existing Starlette deprecation warning. Both local and disposable Neo4j revision link/impact tests passed. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` | Passed. |
| `npm.cmd --prefix frontend run build` | Passed, existing large-chunk warning. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'` | Final connected run passed with the pinned sample and a modified CloudScale revision. |
| `$env:PLAYWRIGHT_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'; npm.cmd --prefix frontend run test:e2e -- --workers=1 --timeout=30000 --reporter=list` | 23 passed. |

The backend acceptance tests used actual parsed ZIPs to verify retained,
added, missing and changed links, original provenance, independent impact
paths, removed/added entities, pagination and immutable backups. A synthetic
graph checked reverse-direction changes, ambiguous identity and legacy
missing fingerprints.

The live CloudScale fixture changed the login error message and changed
the invalid-credentials test's direct login call to a token verification
call. The first browser assertion expected the test to disappear entirely
from the current impact report and failed. Direct inspection of the real
stored graph found the valid alternate path from login through AuthService
ownership to its linked test. The corrected browser check confirmed that
the direct TESTED_BY edge was absent from the current graph, its historical
edge was shown as a stale candidate, and the current impact report correctly
retained the independently evidenced class-level candidate. It also checked
retry, before/after evidence navigation, pagination, back navigation and
mobile layout.

Final `git diff --check` passed. Changes remain local.

### Revision impact report export

The Revision impact review panel now has an Export impact JSON action. The
versioned local download preserves both complete API reports, original graph
paths and provenance, snapshot IDs, change status, depth and truncation
metadata. Export is unavailable while analysis is loading or has failed.

- Changed `frontend/src/pages/RevisionImpactReview.tsx` and
  `frontend/e2e/live_smoke.mjs`.
- `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'`
  initially failed on the missing export button. After implementation it
  passed, including a comparison of the downloaded baseline, current and
  selected change objects against the real API responses, and disabled
  export during a simulated request failure.
- `npm.cmd --prefix frontend test` passed 34 tests.
  `npm.cmd --prefix frontend run lint`, `npm.cmd --prefix frontend run build`
  and `git diff --check` passed. The production build retains its existing
  large-chunk warning. Full backend and demo browser regressions were
  NOT_RUN for this frontend-only follow-up.

Status: READY_FOR_REVIEW, pending owner acceptance.

## Local Git integration

Status: READY_FOR_REVIEW, pending owner acceptance.

### Workflow

1. Open Import Project → Local Git and click the folder-selection area.
   Choose the repository directory in the native desktop dialog. The
   explicit folder choice admits that repository for the running backend.
   Optionally configure `GRAPHTRACE_GIT_REPOSITORY_ROOTS` with saved local
   directories, for example `["D:/Projects"]`, to discover repositories.
2. Choose the branch or tag and commit from its loaded history.
3. Inspect history, select and import the older commit.
4. Import the newer commit with the older commit selected as Git baseline.
   Optional requirements and manual mapping files use the existing inputs.
5. Open the newer project → Change Impact → Snapshot Comparison and select
   the older imported snapshot. Git file changes appear alongside artifact
   comparison and relationship/impact review.

- `POST /git/inspect` inspects recent commits and refs in an explicitly
  admitted local repository. The history view returns up to 100 commits and
  200 refs. Imported commits from that repository can also be selected as
  the baseline.
- `GET /git/repositories` discovers standard local repositories from
  admitted roots, avoiding hidden, private and generated folders and
  stopping at each discovered repository. Discovery inspects up to 2,000
  entries, four directory levels and 200 repositories, and discloses
  incomplete results.
- `POST /git/select-repository` opens a local native folder chooser.
  It accepts no repository path from the HTTP caller. Cancelling leaves
  admission unchanged. Choosing a valid repository admits that selected
  directory in memory for the backend run. The saved-repository list is
  available when the desktop chooser cannot open.
- `POST /projects/git/analyze` imports one exact full commit hash using the
  existing static analyzer. The optional baseline hash captures directed
  Git file-change evidence from that baseline to the selected commit.
  The snapshot ID is deterministic for the repository, commit, baseline and
  analysis inputs. Duplicate inputs return 409.
- Git object inspection reads committed blobs and never checks out a
  worktree. Private/generated/oversized paths remain excluded, symlinks and
  submodules are skipped, and Git changes involving excluded paths are
  omitted with a count. The process prevents protocol access and uses
  bounded commands. Only locally trusted Git metadata inside allowed roots
  is supported. Source files remain untrusted parser input.
- Original graph identities and immutable evidence stay project-scoped.
  The root records the repository key, commit, parents, optional baseline,
  included Git changes and exclusions. Git rename candidates can correlate
  qualified artifacts even when their content also changed. The
  correspondence remains a review candidate with separate fingerprint
  evidence, and historical link verification is not transferred.
- Git evidence is available for the exact captured commit pair. Other
  pairs retain the existing fingerprint comparison and disclose unavailable
  Git file evidence.
- Git commands were verified against the installed Git 2.50.1 and the
  [ls-tree](https://git-scm.com/docs/git-ls-tree),
  [cat-file](https://git-scm.com/docs/git-cat-file) and
  [diff](https://git-scm.com/docs/git-diff) documentation.

This slice uses a synchronous small-project import, as the existing
synchronous ZIP analysis does. Git imports provide stored source excerpts
and locally retained committed files for the editor (see source follow-up).
Durable Git analysis jobs, arbitrary commit-pair diffs after import,
shared-object repositories/worktrees and incremental graph mutation remain
follow-up work. The read-only GitHub transport is covered below.

### Verification

| Command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_git_integration.py -k 'not neo4j' -q -p no:cacheprovider` | Initial missing-endpoint failure; later omission-count regression failed before its fix. Final local case passed with one Neo4j case deliberately deselected. |
| `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <disposable installation> -JavaDirectory <disposable JDK>` | 201 passed, zero skips. Actual Git imports and metadata persistence tested against local storage and disposable Neo4j. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` | Passed. |
| `npm.cmd --prefix frontend run build` | Passed; existing large-chunk warning. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'` | Passed. Real browser selected both commits of a Git repository derived from the pinned CloudScale sample, imported both snapshots, verified README rename evidence and mobile width, then cleaned up temporary projects. |
| `$env:PLAYWRIGHT_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'; npm.cmd --prefix frontend run test:e2e -- --workers=1 --timeout=30000 --reporter=list` | 23 passed. |
| `git diff --check` | Passed. |

The backend test confirmed committed source is used instead of uncommitted
edits, Git rename-with-edit evidence survives storage, private files and
their changes are excluded, duplicate import returns 409, and repository
admission and malformed commit hashes are rejected. Git commands never
changed the fixture's current commit or worktree.

Implementation files include `backend/app/git_repository.py`,
`backend/app/analysis.py`, `backend/app/api/routes.py`,
`backend/app/models.py`, `backend/app/config.py`,
`backend/app/graph/store.py`, `backend/app/graph/revisions.py`,
`backend/app/graph/revision_review.py`, `backend/.env.example`,
`frontend/src/api.ts`, `frontend/src/components/UploadModal.tsx`,
`frontend/src/pages/RevisionComparison.tsx`, and the Git acceptance test
and connected smoke harness. The local ignored environment was configured
for the current GraphTrace repository. Changes remain local.

### Folder-picker follow-up

Status: READY_FOR_REVIEW, pending owner acceptance.

The Local Git tab now uses a ZIP-style folder-selection area. Choosing a
folder through the native desktop dialog admits that standard Git repository
for the current backend run and loads its history immediately. Saved
repositories are selectable without typing a path. Refresh, branch selection,
loading, cancelled selection and unavailable desktop chooser states are handled.

| Command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_git_integration.py -k 'not neo4j' -q -p no:cacheprovider` | 3 passed, one Neo4j case deliberately deselected. Discovery and desktop-choice boundary tests initially failed before implementation. |
| Disposable Neo4j regression command recorded above | 203 passed, zero skips. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build` | Passed. Existing large-chunk build warning. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'` | First concurrent run timed out in the existing editor-navigation check. The serial rerun passed the entire workflow, including desktop-choice simulation at the native boundary, repository discovery, actual Git imports and comparison. |
| `git diff --check` | Passed. |

Tk 8.6.12 initialization was verified on the actual local Python backend
runtime, including a worker thread. The automated browser test substitutes
the selected folder at the native-dialog boundary and exercises the real
backend admission and import. Visually selecting a folder in the actual
native desktop dialog remains NOT_RUN and awaits owner review. Full demo
browser regression was NOT_RUN for this follow-up.

### Git editor source follow-up

Status: READY_FOR_REVIEW, pending owner acceptance.

New Git imports retain the admitted commit archive under the backend data
directory. The project-scoped `GET /projects/{id}/git/file?path=...` endpoint
returns complete UTF-8 text only when its bytes match the stored file
fingerprint. The editor uses this endpoint automatically and labels the
commit. Older Git imports can reconstruct their retained source from the
original admitted repository and exact commit. If the repository is no
longer admitted, the editor provides a reconnect-folder action. Deleted
projects have their retained Git archive removed. Excluded, binary,
oversized and unverified files remain unavailable.

| Command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_git_integration.py -k 'not neo4j' -q -p no:cacheprovider` (focused import case) | Initially failed with HTTP 404 for the missing file endpoint. After implementation, the focused import case passed. |
| Disposable Neo4j regression command recorded above | 203 passed, zero skips, one existing dependency deprecation warning. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build` | Passed, with the existing large-chunk warning. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'` | Passed, including opening both Git revisions in the real editor, verifying their distinct committed text, and the existing ZIP source and revision workflows. |

The storage regression also verifies legacy archive recovery, excluded and
out-of-scope paths, retained reads after repository admission is removed,
and archive cleanup after project deletion. The owner's screenshot project
returned HTTP 404 from the running local API, so direct verification of that
snapshot is NOT_RUN. The actual Git fixture and browser workflow passed.
Native folder-dialog interaction remains pending owner review.

### Read-only GitHub ingestion

Status: READY_FOR_REVIEW, pending owner acceptance.

- The Git / GitHub import tab now accepts an HTTPS GitHub repository URL.
  The backend canonicalizes repository identity, rejects other hosts,
  embedded credentials, paths and protocols, then downloads a shallow
  clone into its local data directory without checkout, submodules or
  repository execution. Refresh replaces the generated history cache only
  after a successful download and commit resolution.
- The inspection and import endpoints reuse the existing Git object and
  graph pipeline. Stored metadata includes the canonical repository URL,
  repository key, exact commit, real parent IDs even at shallow boundaries,
  and optional baseline evidence. Duplicate imports remain create-only.
- The optional `GRAPHTRACE_GITHUB_TOKEN` setting supports a fine-grained
  read-only token. Git transport receives it through process environment
  configuration scoped to GitHub. Credentials are excluded from URLs,
  command arguments, responses and saved Git configuration. Public
  repositories work without a token. Private-token live testing was
  NOT_RUN because no private-repository token was supplied for acceptance.
- Importing a previously inspected commit uses the local Git cache. The
  existing fingerprint-verified source endpoint and editor work for both
  local and GitHub projects. The stored snapshot graph and retained source
  survive subsequent repository refreshes.

| Command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_github_integration.py -q -p no:cacheprovider` | Initial regression failed with HTTP 404 for the missing GitHub inspection endpoint. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_github_integration.py backend/tests/test_git_integration.py -k 'not neo4j' -q -p no:cacheprovider` | Initial implementation passed four local tests, with one Neo4j case deliberately deselected. |
| Disposable Neo4j regression command recorded above | Final 205 passed, zero skips, one existing dependency deprecation warning. Includes GitHub URL validation, cached transport boundary, local/Neo4j revision imports, duplicate prevention, excluded paths, failed-refresh recovery and source restoration. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build` | Passed with the existing large-chunk build warning. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --github-check 'https://github.com/pypa/sampleproject'` | Passed against a real public GitHub repository with owner authorization, including invalid URL feedback, two actual GitHub commits, editor source and Git comparison, and existing ZIP and local Git workflows. Temporary storage was cleaned up by the runner. |

The rerun also verified 390-pixel document width and recorded baseline
`8603eaf898a2db2c89c36ad6b302f2994700ad6a`, current commit
`621e4974ca25ce531773def586ba3ed8e736b3fc`, and editor source
`src/sample/__init__.py`. The final frontend lint/build and
`git diff --check` passed.

GitHub history is shallow (100 commits per branch are exposed in the
selector), tags and arbitrary older commit fetching remain future work,
and downloaded object-cache size is checked after the download. The cache
contains original Git objects, including potentially excluded historical
files, under the local data directory. The analyzed graph and retained
editor archive still enforce the snapshot exclusions. The generated
GitHub repository cache is retained for later imports, independently of
individual project deletion. No repository contents are sent to GitHub
or an AI provider by this workflow. Remote imports used synchronous parsing
in this initial slice; see the durable job follow-up below.

### Repository cache manager (P8-GIT-CACHE)

Status: READY_FOR_REVIEW, pending owner acceptance.

The Projects page exposes **Repository cache**, showing each managed
GitHub history directory, its file-byte usage, total retained usage and
the configured storage limit. Existing repositories are identified from
their canonical origin and directory hash; interrupted downloads and
unidentified cache entries can also be cleared. Cache deletion requires UI
confirmation and targets only an inspected directory within the generated
GitHub cache root. Listing, clearing and refresh use the GitHub lock;
clearing also coordinates with committed-source recovery. Local Git folders,
graph storage and retained per-snapshot source archives are independent.

`GRAPHTRACE_GITHUB_CACHE_MAX_BYTES` defaults to 536870912 (512 MiB).
Publication checks the actual staged file bytes against the remaining
retained budget, accounting for replacement of the same repository.
Over-limit downloads are rejected without evicting saved repositories.
Existing caches over a reduced limit remain available for cleanup. Temporary
download space can exceed the retained limit during staging. Source archives
are excluded from this quota. A snapshot whose retained archive is already
missing may require reconnecting its original repository after a cache clear.

| Command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_github_integration.py -k 'not neo4j' -q -p no:cacheprovider` | Initial two failures for missing cache endpoints; after implementation two passed, one Neo4j case deliberately deselected. |
| Disposable Neo4j regression command recorded above | 206 passed with zero skips, one existing dependency deprecation warning. GitHub import/cache clear checked on both graph stores. Total limit rejection, net replacement accounting and successful download after clearing space verified. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build` | Passed with the existing large-chunk warning. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --github-check 'https://github.com/pypa/sampleproject'` | First run passed the imports and comparison but timed out waiting for an injected inventory error during React's development double mount. The corrected rerun passed the entire connected workflow, including inventory error/retry, confirmation cancellation, mobile width, actual cache deletion, empty inventory, both editor source views and unchanged graph/comparison responses. |

The live rerun cleared 171853 measured file bytes of downloaded history
for `pypa/sampleproject`, reducing its cache inventory to zero. Both
`8603eaf898a2db2c89c36ad6b302f2994700ad6a` and
`621e4974ca25ce531773def586ba3ed8e736b3fc` remained accessible, including
`src/sample/__init__.py` and the captured Git comparison. The final diff
check passed. All destructive checks used disposable data only.

### Phase 8 completion implementation

Status: READY_FOR_REVIEW. Owner acceptance is pending.

- **Impact reasoning.** Selected-entity, requirement, revision and draft
  reports include a deterministic review-priority assessment. Score equals
  three times direct dependents plus indirect dependents, twice linked
  requirements, linked tests and linked documentation. Scores 1–3 are low,
  4–9 moderate, and 10 or higher high. Bounded or partially evaluated
  reports are incomplete; no evidence is not evaluated. These are static
  review priorities, with no runtime probability or coverage interpretation.
  AI explanations use the configured provider and only the computed impact
  evidence, with validated citation IDs and a deterministic UI fallback.
- **Editor draft analysis.** The backend validates original source against
  the stored file hash, rejects stale or excluded input, and reparses edited
  Python files through the configured static parser in a temporary directory.
  It compares the scoped artifacts and traverses the original graph from
  changed files using one bounded multi-seed traversal. Syntax failures and
  languages without comparable symbol fingerprints remain explicitly partial.
  The frontend overlay continues to provide local visual diff context.
- **Independent revised snapshots.** New imports retain admitted source and
  requirement inputs in a backend-local source bundle. The editor can
  publish verified edits into a new complete snapshot, using the trusted
  full parser to refresh cross-file dependencies. Unchanged manual mappings
  can carry forward with baseline provenance; changed mappings need review.
  The original snapshot and source remain intact. The Code Editor retrieves
  fingerprint-verified full text from ZIP, Git and draft snapshots.
- **Durable Git jobs.** Local and GitHub commit imports use the existing
  bounded SQLite job queue, including status, idempotency and cancellation.
  Captured immutable archives are stored in the job payload, independent of
  subsequent history-cache clearance. Existing synchronous import endpoints
  remain compatible. Source archives are published with the graph under the
  existing source lock; failed publication removes its incomplete archive.
- **Revision link resolution.** Reviewers can acknowledge a historical
  removal, verify existing current evidence or mark a link for follow-up
  with a note. Local versioned review records are keyed to the actual pair of
  snapshots, relationships and endpoint evidence; stale versions are rejected.
  These human decisions preserve original graph edges. The existing manual
  mapping workflow remains available for actual requirement-link changes.
- **Partial extraction.** Python syntax errors and languages without complete
  comparable symbol evidence are recorded as not evaluated when matching
  symbols disappear, preserving file-level evidence without claiming a
  definitive symbol removal.

### Completion verification

| Command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_change_impact.py backend/tests/test_draft_impact.py -q -p no:cacheprovider` and focused Git/revision/hardening regressions | Initial missing assessment, draft and job endpoints failed as expected. Corrected local regression passed 26 tests with three Neo4j cases deliberately deselected before the full suite. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_revision_review.py -k 'not neo4j' -q -p no:cacheprovider` | Initial missing review identifiers failed; the final full suite verified persistent decisions and version conflicts on both graph stores. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_revision_comparison.py -k partial -q -p no:cacheprovider` | Initial malformed/partial-symbol regression failed because a symbol was reported removed. Final full regression passed after extraction-status handling was added. |
| Disposable Neo4j regression command recorded above | Initial integration run 208 passed; final 210 passed, zero skips, one existing dependency deprecation warning. Includes risk, source-preserving draft publication, requirements/mapping carry-forward, Git job cancellation, provider citation checks and revision-link decisions. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` and `npm.cmd --prefix frontend run build` | Passed, with existing large-chunk build warning. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --github-check 'https://github.com/pypa/sampleproject'` | First run created and opened the revised snapshot and saved a review, but the review-note locator matched both the saved note and the textarea. Corrected rerun passed every connected workflow, including source-preserving publication, review persistence, mobile width, local Git and real GitHub jobs, cache clear, and the existing ZIP/traceability workflows. |
| `$env:PLAYWRIGHT_CHROME='C:/Program Files/Google/Chrome/Application/chrome.exe'; npm.cmd --prefix frontend run test:e2e -- --workers=1 --timeout=30000 --reporter=list` | 23 passed, including editor and impact preview, mobile navigation, graph rendering, theme switching and walkthrough recording. |
| `backend/venv/Scripts/python.exe -` (synthetic provider acceptance through the real `/projects/{id}/impact/{node_id}/explain` endpoint) | Configured OpenAI provider returned `generated` with two validated cited claims for a four-node synthetic project containing a call and a linked test. Only synthetic graph evidence was used; no repository source was transmitted. |
| `backend/venv/Scripts/python.exe -` (larger local acceptance using `git archive --format=zip 185f2f3a87a47320facf4dde5cfc57a16c97b889` and the real parser/API) | Passed. Actual repository produced 2442 nodes and 3484 relationships. At depth 3, seed `backend/app/graph/change_impact.py::potential_impact` returned six unique review candidates with `truncated=true`; every returned path edge occurred in the stored graph. |
| `git diff --check` | Passed. |

The configured hosted provider test used the real route with a synthetic
`PROJECT`, `FUNCTION` seed, `FUNCTION` caller and `TEST_CASE`. The caller
had a `CALLS` edge to the seed and the seed a `TESTED_BY` edge to the test.
The request asked which tests and calling functions should be reviewed.
The test used a temporary local graph and a 30-second test timeout.
The larger repository acceptance used the checked-in commit, not the working
tree, and verified static evidence rather than elapsed-time or scalability claims.

### Remaining limitations and owner checks

- Draft preview incrementally parses edited Python, JavaScript and TypeScript
  files (including JSX and TSX); publication uses
  a full static reparse to preserve cross-file dependency correctness.
  Incremental parser optimization and in-place graph mutation remain future
  engineering work. The supported revision workflow creates immutable
  snapshots. Older imports without complete retained parser inputs require
  reimport before publishing a draft revision.
- JS/TS static declaration comparison supports named top-level functions,
  classes, direct named methods, constructors and named arrow/function
  variables. Overloads, ambiguous declarations, unsupported declaration
  forms and legacy graph-only nodes have limited or unavailable evidence.
  Static relative ES module imports and supported symbol calls are now
  resolved within admitted repository files. Runtime behavior and type
  correctness remain unevaluated. Edited moves and renames without comparable evidence
  need manual review. Reimport older JS/TS snapshots for AST fingerprints.
- Runtime execution, test coverage and actual probability of breakage are
  outside static analysis. Private GitHub token verification, native desktop
  dialog interaction and owner acceptance remain pending. Local model use remains the owner's
  deferred exception. Hosted-provider verification passed with synthetic
  graph evidence; repository-specific hosted impact answers were NOT_RUN.

## Session 21 — JavaScript and TypeScript revision evidence

Status: READY_FOR_REVIEW (owner acceptance pending).

The parser uses the existing application-owned TypeScript compiler, versioned
fingerprints and exact source line ranges. It reads source text only. Missing
Node.js/compiler dependencies retain the basic structural scan with partial
extraction status. Syntax errors and ambiguous declarations cannot establish
symbol removal. Existing class/function references and ownership edge direction
are retained. The backend draft review uses the same parser, and publication
rejects JS/TS syntax errors detected by the compiler. The current snapshot is
never altered by publication.

| Command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_revision_comparison.py -k 'javascript_typescript_revision_symbols and local' -q -p no:cacheprovider` | Failed before implementation because comparable fingerprint evidence was missing. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_draft_impact.py -k typescript -q -p no:cacheprovider` | Failed before draft implementation; the report returned `file_only`. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_revision_comparison.py backend/tests/test_draft_impact.py -k 'not neo4j' -q -p no:cacheprovider` | 9 passed, 2 deselected. Covers JS/TS/JSX/TSX comparisons, source locations, ownership, malformed syntax, duplicate/overloaded declarations, unavailable compiler fallback and immutable TypeScript publication. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'` | Connected Chrome test passed, including real TypeScript import, opening source, backend symbol comparison, revised snapshot creation and retained edited source, alongside the existing connected workflows. |
| `npm.cmd --prefix frontend test` | 34 passed. |
| `npm.cmd --prefix frontend run lint` | Passed. |
| `npm.cmd --prefix frontend run build` | Passed with the existing large-chunk warning. |
| `powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory "$bundle/neo4j-community-5.26.0" -JavaDirectory $java` | Initial startup check failed before pytest. The temporary Neo4j instance started afterwards. Its executable, command line, configuration path and loopback-only Bolt settings were verified before testing. |
| `backend/venv/Scripts/python.exe -m pytest backend/tests -q -rs -p no:cacheprovider` | 214 passed, zero skipped, against the verified disposable Neo4j 5.26.0 instance on port 17687. The runner's existing `NEO4J_URI`, `NEO4J_USER`, `NEO4J_PASSWORD`, `GRAPHTRACE_STORE` and `GRAPHTRACE_PHASE{4,5,6}_NEO4J_{URI,PASSWORD}` variables were set to the disposable test configuration. The test instance was stopped afterwards. |
| `git diff --check` | Passed. |

The runtime was Node.js 24.19.0 with TypeScript 6.0.3 from the existing
frontend installation. Public GitHub and hosted AI checks were NOT_RUN in
this slice. The earlier owner exceptions and review requirements remain.

## Session 22 — JavaScript/TypeScript dependencies and Phase 8 evaluation

Status: READY_FOR_REVIEW (owner acceptance pending).

The existing compiler now binds source declarations in a closed virtual
filesystem of admitted repository files. It records `IMPORTS` from the
importing file to the uniquely resolved relative module or re-export and
`CALLS` from a modeled caller to a uniquely bound modeled target. Source
locations, original edge direction and `static_analysis` provenance are
retained. Supported calls include named, default and namespace imports,
local functions and resolvable class methods. Cross-file calls require a
reachable static module path. Ambiguous modules, shadowed bindings, type-only
value calls and missing or external modules do not create guessed edges.
`dependency_extraction` reports parsed, partial or not evaluated on source
files. Dynamic imports, CommonJS, indirect runtime dispatch, package aliases,
unmodeled declarations and type correctness remain limited. A fresh import
is needed to obtain evidence for previously analyzed snapshots.

| Command | Observed result |
| --- | --- |
| `backend/venv/Scripts/python.exe -m pytest backend/tests/test_javascript_dependencies.py -k local -q -p no:cacheprovider` | Initially failed because no import or call edges existed. Additional tests exposed a call through an unsupported `require` and a malformed re-export. The corrected local run passed, including ambiguous explicit and extensionless imports, type-only and shadowed bindings, module index/default exports, reverse impact paths, changed call-target link review and baseline preservation. |
| `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe' --self-check` | Passed all connected browser checks, including TypeScript caller impact with original `CALLS` evidence, draft publication, and analysis of the checked-in GraphTrace repository with a natural-language module inventory. |
| `backend/venv/Scripts/python.exe -m scripts.phase8_baseline --samples 10` | Passed the pinned two-revision evaluation below. An initial run incorrectly asserted traversal could not be depth-limited. The final command records the actual truncation status. |
| `scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <temporary Neo4j 5.26.0 directory> -JavaDirectory <temporary JDK directory>` | 216 backend tests passed, zero skips, one existing Starlette deprecation warning. The runner stopped its verified disposable instance. |
| `npm.cmd --prefix frontend test` and `npm.cmd --prefix frontend run lint` | 34 tests passed and lint passed. |
| `npm.cmd --prefix frontend run build` | Passed with the existing large-chunk warning. |
| `node --check backend/artifact_intelligence/javascript_ast.cjs` and `node --check backend/artifact_intelligence/javascript_dependencies.cjs` | Passed. |
| `git diff --check` | Passed. |

### P8.7 measured baseline evaluation

`scripts/phase8_baseline.py` uses the local parser and API on a disposable
JSON store. The dataset is the pinned
`cfc2766a7ee6d8ba2a48984abdf6608ac9bef34f:sample_project`; the baseline graph
contained 317 nodes and 614 relationships. The revision changes only the
login error message in `src/auth_service.py`. The script labels six relevant
and eight unrelated review targets from inspected source, tests, requirement
mappings and documentation. The changed-file heuristic returns review
artifacts in the edited file excluding the selected symbol. Graph impact
uses depth 3 and a 200-candidate bound; the returned traversal was truncated.
Results outside the explicitly labeled targets are reported separately.

| Measure | Changed-file heuristic | Stored graph impact |
| --- | ---: | ---: |
| Labeled true positives | 0 | 4 |
| Labeled false positives | 3 | 0 |
| Labeled false negatives | 6 | 2 |
| Precision on labeled targets | 0% | 100% |
| Recall on labeled targets | 0% | 66.7% |
| Median of 10 local API measurements | 26.036 ms | 17.702 ms |
| Python request allocation peak | 3,317,659 bytes | 2,986,176 bytes |

The missed targets were `src/controllers.py::AuthController.handle_login`
(untyped injected receiver) and the `Traceability & Dependency Chains`
section of `architecture.md` (no file-qualified login reference). This is a
small source-reviewed fixture, with no runtime coverage or project-wide
accuracy claim. Allocation measurements cover the Python request process,
not compiler subprocesses. Neither provider calls nor repository code execution
were needed. Six historical login links returned `review_required`, the
unrelated order test remained unchanged, and all returned impact path edges
existed in the baseline graph. No historical login link was silently retained.

In the same run, the initial full import took 1,004.217 ms, edited-file
preview took 595.990 ms, and independent full revised import took 1,080.446 ms.
Both preview and full revised analysis reported exactly the modified function
`src/auth_service.py::AuthService.login`. The preview and publication have
different output scopes, so these measurements establish an observed
edited-file preview advantage for this fixture only. Full graph publication
still rebuilds cross-file evidence to preserve correctness.

### Current Phase 8 disposition

| Development guide item | Implementation evidence | Status |
| --- | --- | --- |
| P8.1 Baseline change review | Stored entity and requirement impact, original paths and evidence states | READY_FOR_REVIEW |
| P8.2 Change detection | Immutable ZIP, Git and editor revisions, Python and JS/TS declaration fingerprints, conservative move/rename candidates | READY_FOR_REVIEW |
| P8.3 Impact traversal | Bounded reverse dependency and ownership traversal, including new static TypeScript imports and calls | READY_FOR_REVIEW |
| P8.4 Test and documentation impact | Stored linked artifacts, scoped exclusions and evidence paths | READY_FOR_REVIEW |
| P8.5 Evidence and before/after | Separate graphs, gained/stale/retained/review-required links and persistent review decisions | READY_FOR_REVIEW |
| P8.6 Review UI | Connected browser verified Change Impact, source navigation, draft publication and revision/link review | READY_FOR_REVIEW |
| P8.7 Baseline evaluation | Reproducible pinned two-revision comparison and disclosed labeled metrics | READY_FOR_REVIEW |

The supported workflow includes incremental edited-file preview and immutable
full reconstruction on publication. Further cross-revision parser reuse and
in-place graph mutation are optimization work. Private GitHub credentials and
native desktop picker interaction remain owner checks. Local model verification
remains the previously accepted exception. No owner acceptance is recorded for
Session 21 or Session 22.
