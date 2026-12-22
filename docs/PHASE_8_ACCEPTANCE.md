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
or an AI provider by this workflow. Remote imports remain synchronous.

### Remaining Phase 8 work

- Extend revision identity and change detection for edited moves, unsupported
  languages, and partial extraction. Owner review of move and rename candidates
  remains necessary.
- Add explicit revision-aware stale-link resolution and evidence updates.
  The current relationship review is read-only.
- Extend Git integration to backend-owned incremental processing and
  durable jobs. Develop backend-owned draft analysis.
  The existing editor draft overlay is a local preview.
- Develop risk assessment and explanations grounded specifically in the
  computed impact report. The stored selection workflow currently provides
  deterministic explanations without sending repository material to a provider.
- Verify larger real-project impact workloads and owner review. Legacy
  architectural placeholders that exist only in the graph presentation can
  return unavailable from the stored-impact endpoint.
