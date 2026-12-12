# Phase 4 acceptance and Phase 5 handoff

Human review status is **PASS** for the documented acceptance scope.

The acceptance scope is the primary FastAPI and React application using the checked-in Python and JavaScript sample repository. The sample ZIP contains source from `sample_project/`. The requirements and manual mappings are supplied as sidecars. The tests and browser use the parser output rather than the hand-authored demo.

## Phase 4 behavior

| Area | Accepted behavior |
| --- | --- |
| M1 extraction | Repeating the same source under the same project scope preserves architecture node IDs. Different project scopes produce different IDs. The closest unambiguous component owns each matching code file. Services with a known source file point to that file. |
| M2 persistence | Local JSON and the primary Neo4j adapter round-trip call-site evidence and architecture links. A repeated import of an existing project ID returns 409. A failed Neo4j write rolls back the graph transaction. |
| M3 traceability | The explicit mapping for REQ-001 points to `AuthService.login`. The architecture route through `Application Core`, `auth_service.py`, and `AuthService` is derived from ownership of that mapped code. Other files in the component do not become implementation evidence. Legacy architecture reads compute a projection and leave the stored snapshot intact. |
| M4 browser | The traceability screen distinguishes mapped code from derived component context and displays the Python definition line. A path link and the component drawer both open the graph on the selected component. The topology describes inferred connections without claiming runtime health or an observed protocol. |

The live sample upload returned **198 nodes and 295 relationships**. The architecture view contained **1 system, 4 components, 13 services, 11 technologies, and 43 heuristic communication links**. The browser verified `REQ-001 → Application Core → auth_service.py → AuthService → login` and showed `src/auth_service.py:17` for the linked implementation. The dependency response also preserved the static call site for `login → find_by_username`.

The subsequent Phase 6 closeout passed all 148 backend tests on a disposable
Neo4j instance. The counts above record the original Phase 4 checkpoint.

## Observed results

| Check | Result |
| --- | --- |
| Full backend regression on Neo4j Community 5.26.0 | **125 passed**. Includes primary upload, duplicate and concurrent import, rollback, read-only legacy projection, and the standalone graph regression tests. One Starlette deprecation warning. |
| Development requirements offline dry run | Passed against the installed Python 3.11 environment. |
| Frontend lint and production build | Both passed. Four existing React lint warnings and one Vite chunk-size warning. |
| Live browser smoke test | Passed for the mapped authentication path and component drilldown. The FastAPI upload was driven by the test harness. |

## Reproduce the checks

Run from the repository root with Python 3.11 and the backend environment set up. The development requirements include the runtime requirements.

```powershell
.\backend\venv\Scripts\python.exe -m pip install -r backend/requirements-dev.txt
.\backend\venv\Scripts\python.exe -m pytest backend/tests --ignore=backend/tests/test_m2_graph.py -v -p no:cacheprovider
```

For the complete suite, point both sets of test settings at the **same disposable loopback Neo4j instance**. The primary acceptance fixture is opt-in. The older M2 suite also reads the standalone environment variables.

```powershell
$env:GRAPHTRACE_STORE = 'local'
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:GRAPHTRACE_PHASE4_NEO4J_URI = 'bolt://127.0.0.1:17687'
$env:GRAPHTRACE_PHASE4_NEO4J_PASSWORD = '<disposable database password>'
$env:NEO4J_URI = $env:GRAPHTRACE_PHASE4_NEO4J_URI
$env:NEO4J_USER = 'neo4j'
$env:NEO4J_PASSWORD = $env:GRAPHTRACE_PHASE4_NEO4J_PASSWORD
.\backend\venv\Scripts\python.exe -m pytest backend/tests -q -rs -p no:cacheprovider
```

From `frontend/`, run `npm.cmd run lint` and `npm.cmd run build`. The production build includes TypeScript checking. For the browser path, open the project traceability view, select REQ-001, follow the Application Core evidence link, and check the architecture component drawer's **View component and code in graph** action. Set the primary parser and writer plugins described in [INTEGRATION.md](INTEGRATION.md).

## Phase 5 entry conditions

- Keep the real sample path and its negative assertions as regression tests. Use the unrelated order and inventory tests as negative controls for authentication mapping.
- Uploads currently create independent snapshots. Keep duplicate import rejection separate from a future same-project replacement workflow. Confirm revision and stale-link behavior before introducing test-relationship updates.
- Agree on the test vocabulary and one canonical direction before changing the shared schema. The existing `TESTED_BY` value is reserved. Pytest is the proposed first framework because the fixture already contains relevant source examples.
- Preserve source path, line range, and provenance. A statically resolved reference, a manual mapping, and measured execution coverage have distinct meanings.

Phase 4 supports the demonstrated source patterns. Topology remains heuristic and the Python call resolver handles a limited set of typed receivers. Whole-graph limits and broader language support remain separate work. Phase 5 has started with [static pytest discovery and extraction](GRAPHTRACE_CODEX_DEVELOPMENT_GUIDE.md#6-phase-5--test-intelligence).
