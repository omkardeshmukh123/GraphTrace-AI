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

### Remaining Phase 8 work

- Extend revision identity and change detection for edited moves, unsupported
  languages, and partial extraction. Owner review of move and rename candidates
  remains necessary.
- Add explicit revision-aware stale-link resolution and evidence updates.
  The current relationship review is read-only.
- Develop backend-owned draft/revision comparison and incremental processing.
  The existing editor draft overlay is a local preview.
- Develop risk assessment and explanations grounded specifically in the
  computed impact report. The stored selection workflow currently provides
  deterministic explanations without sending repository material to a provider.
- Verify larger real-project impact workloads and owner review. Legacy
  architectural placeholders that exist only in the graph presentation can
  return unavailable from the stored-impact endpoint.
