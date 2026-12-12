# Phase 5 implementation and acceptance

Phase 5 is implemented for a bounded Python/pytest static analysis slice.
Phase 5 technical acceptance passed for this slice. Human review is pending.
The subsequent full backend acceptance run passed all 148 tests on the
disposable Neo4j instance, including earlier-phase regression.

M1 discovers default pytest filenames and parses definitions without importing
repository modules. File content hashes and source ranges accompany the records.
Empty files and parse errors have different states. Parametrization is recorded
as one source definition. Runtime parameter cases and pytest plugins are outside
the supported slice.

The canonical relationship is code → TESTED_BY → TEST_CASE. TEST_FILE contains
TEST_CLASS and TEST_CASE nodes. Identity uses the existing project-scoped UUID
generator. Explicit absolute Python imports, direct imported function calls,
and methods on directly constructed local instances provide static reference
evidence. Ambiguous symbols and unknown receivers remain unmapped. Fixtures,
relative imports, helpers, inheritance, and dynamic rebinding can leave mappings
unresolved. Test execution and measured coverage are not evaluated.

M2's primary writer stores the new nodes under Entity with additional TestFile,
TestClass, and TestCase labels. The local store round-trips evidence. Uploads
create independent snapshots and duplicate imports retain the existing 409
contract. Same-project revision updates remain outside the supported workflow.

M3 exposes GET /projects/{project_id}/tests. Without entity_id it returns files
and cases. With entity_id it returns mapped tests, supporting edges and paths.
Requirements expand only their explicit code mappings. Ownership expansion is
bounded to ten levels. Missing IDs return 404. A legacy snapshot returns
not_evaluated, and an analyzed entity without a resolved link returns unmapped.

M4 adds a Tests navigation tab and a test query page with loading and error
feedback, unmapped and not-evaluated states, source locations, and graph links.

## Validation

Run only the Phase 5 suites from the repository root.

```powershell
.\backend\venv\Scripts\python.exe -m pytest backend/tests/test_test_intelligence.py backend/tests/test_pytest_discovery.py -q -p no:cacheprovider
```

The suites exercise real M1 parsing, known authentication links, unrelated-test
exclusion, deterministic identity, local API persistence, requirements, normal
ZIP upload, duplicate rejection, and unresolved receivers.

For live storage verification, set `GRAPHTRACE_PHASE5_NEO4J_URI` to a disposable
loopback Bolt endpoint and set `GRAPHTRACE_PHASE5_NEO4J_PASSWORD` if required by that
instance. Run the same command. With Neo4j Community 5.26.0, **11 tests passed**.
The live test verifies rollback after writing test links, retry, duplicate rejection,
and persistence of evidence across an app restart.

Frontend checks are npm.cmd run lint and npm.cmd run build from frontend.
The build includes TypeScript checking. Existing React lint and Vite bundle-size
warnings remain. Both commands passed. `git diff --check` also passed.

The browser check used the production build and the primary FastAPI app on a
disposable Neo4j instance. Upload the checked-in sample ZIP with the requirements
and mapping sidecars, open Tests, and select REQ-001. The page lists five test
definitions and shows exactly the two authentication tests for REQ-001, with
source locations and a requirement-to-test path. The check also opened a test in
the graph, exercised an unmapped entity and an invalid project, and verified the
selector label and keyboard focus. This was a targeted browser check.

Status is READY_FOR_REVIEW.

## Sample catalog update

The current sample contains nine static test definitions across four files.
Seven have at least one production code mapping. The two fixture-provided
repository tests appear under Unmapped. The sample pytest suite executes ten
cases because the email validation definition has two parameter values.

The Tests page opens with the full catalog. Search accepts names and file
paths. The mapped and unmapped tabs filter the project catalog. Selecting a
requirement or code entity scopes the results to its mapped tests. The list and
detail layout matches Requirement Traceability. Select a test to see its source
location, mapping evidence, and links into the graph.

Architecture component cards count distinct source files through their owned
packages and services. A pytest file represented by both a source file node
and a test file node counts once.
