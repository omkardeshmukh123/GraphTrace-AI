# GraphTrace AI — M4 Frontend

**Owner: Member 4** · Phase 1 implementation

Vite + React + TypeScript frontend that connects to the M3 FastAPI backend and lets you visually explore the software knowledge graph.

## Quick start

```bash
# 1. Install deps (one-time)
npm install

# 2. Start M3 backend first (from project root)
uvicorn backend.app.main:app --reload --port 8000

# 3. Start M4 frontend
npm run dev
# → http://localhost:5173
```

The dev server proxies `/api/*` → `http://localhost:8000` (configured in `vite.config.ts`).

## Pages

| Route | Description |
|---|---|
| `/` | Project list. Upload ZIP or import JSON graph. |
| `/projects/:id` | Dashboard — node counts, type breakdown, quick actions. |
| `/projects/:id/graph` | **Interactive graph explorer** — force layout, node coloring, click to explore, search + type filter. |

## Architecture

```
src/
├── api.ts              ← typed fetch wrappers for all M3 endpoints
├── nodeColors.ts       ← node type → colour/size constants
├── index.css           ← dark-mode design system (CSS variables)
├── App.tsx             ← router
├── main.tsx            ← entry point
├── pages/
│   ├── Home.tsx        ← project list + upload modal
│   ├── Dashboard.tsx   ← project stats
│   └── GraphExplorer.tsx ← force graph + detail panel
└── components/
    ├── AppShell.tsx    ← topbar layout
    ├── UploadModal.tsx ← ZIP/JSON import
    └── NodeCard.tsx    ← selected node details + neighbours
```

## M3 API endpoints used

- `GET  /projects` — list all projects
- `POST /projects/analyze` — upload ZIP (calls M1 pipeline)
- `POST /projects/import` — import ArtifactGraph JSON
- `GET  /projects/:id` — project summary/stats
- `GET  /projects/:id/graph` — full graph for visualization
- `GET  /projects/:id/dependencies/:nodeId` — dependency traversal
- `GET  /projects/:id/requirements` — requirement nodes
- `GET  /projects/:id/traceability/:reqId` — traceability path

## Build

```bash
npm run build   # outputs to dist/
npm run preview # preview production build
```

## M4.1 — Direct connections

From Knowledge Graph, search the project and select a qualified result, or click a canvas node and choose **Explore direct connections**. The graph route with `?nodeId=<id>` opens the map. Select a neighbor to move the focus. Browser Back returns to the previous entity. **Open canvas** shows the returned neighborhood including cross-links. **Overview** returns to the project preview.

The map consumes the existing project-scoped `graph/preview?focus=...`, `entities?search=...` and `source/{id}` endpoints through `src/api.ts`. It uses exact endpoint IDs and preserves direction. A loop is listed once under outgoing. Each side shows up to five links per page. Filters and counts apply to the returned slice. A limited preview can omit further neighbors. The source panel displays the retained excerpt and reports missing evidence separately from request failures. Test links indicate static references and do not establish pass/fail or coverage.

### Verify locally on macOS

Use Node 24 and Python 3.12. From the repository root, use a clean development environment and local storage. In one terminal run:

```bash
python3.12 -m venv backend/venv
source backend/venv/bin/activate
python -m pip install -r backend/requirements.txt
GRAPHTRACE_STORE=local GRAPHTRACE_PARSER=backend.artifact_intelligence.pipeline:parse_project python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

In another terminal at the repository root:

```bash
npm ci --prefix frontend
npm --prefix frontend test
npm --prefix frontend run lint
npm --prefix frontend run build
(cd sample_project && zip -qr ../cloudscale-m4.zip .)
npm --prefix frontend run dev
```

Open http://localhost:5173 and upload the ZIP with the two sidecars from `sample_project` (requirements.md and mappings.json). Search for `login` and choose `src/auth_service.py::AuthService.login`. Inspect the incoming and outgoing links, including the manual REQ-001 mapping and the source-backed `CALLS` relationship to `AuthService.verify_password`. Filter to TESTED BY and verify that the two linked tests open their own source. Check that the separate JavaScript login does not inherit the Python edges. Confirm that the source line numbers match the sample file.

### Review record

On the M4 branch snapshot fe67c94, Chromium loaded Home and all eight project routes using Vite and the real FastAPI parser with disposable local storage. The sample produced 317 nodes and 611 links. The canvas previously overflowed after resizing from 1440 to 390 pixels. The revised canvas measured 390 pixels wide. The browser checks covered search and selection, direct links, source, test filtering, Back, the details drawer, full graph, layout switching, reset and missing-node recovery. Five frontend tests, lint and production build passed. Live Neo4j, live LLM generation, Safari, large-graph performance and exhaustive interaction checks on other pages remain unverified.

## GraphTrace Studio

The Studio theme covers Projects, project import, Overview, Knowledge graph and direct connections, Architecture, Dependencies, Traceability, Tests, Documentation and AI assistant. The app keeps its existing routes and API client. All counts and evidence come from the selected project. An uploaded source archive requires the project's existing backend.

- `src/theme.css` defines the dark palette, text hierarchy, glass, spacing, radii and motion. Filled buttons use a darker blue for white text contrast.
- `src/index.css` imports the shared tokens, shell and project layouts. It supplies controls, forms, dialogs, focus styles and reduced motion. Route styles remain alongside their pages.
- `src/navigation.ts` drives project navigation and overview shortcuts. `Icon.tsx` supplies inline SVGs. `Inspector.tsx` uses the native dialog for architecture details.
- `src/canvasTheme.ts` reads resolved theme colors for canvas drawing. Keep the semantic entity palette in `src/nodeColors.ts`. Filters, counts, entity names, source locations and direction labels complement the colors.

For a quick review, collapse and expand the rail, open the import dialog, press Escape, search for an entity and inspect its relationships. Check mobile navigation at 390 px, Architecture tabs and the no-match reset. Try Tab, Enter, Space and Escape with reduced motion enabled. Large projects may still need filters and zoom. The graph preview is a subset of the full project.

## Integration follow-up (2026-12-21)

The normal build uses the live API. A static demo is selected explicitly using `VITE_DEMO_MODE=1`. For the GitHub Pages preview, set both `VITE_DEMO_MODE=1` and the deployment's `VITE_BASE_PATH` before building. The demo uses separate local draft and source stores, identifies its data in the shell, and reports backend-dependent operations as unavailable. Live API errors remain visible. Demo requirement traceability shows direct fixture mappings only.

The editor retains source from normal ZIP uploads only for paths present in the analyzed graph. Explicit local ZIP and folder selections apply private-path exclusions and retention bounds. Deleting a project clears its browser source, drafts and chat in the current tab.

Change Impact uses the live backend for entity, requirement, editor draft and stored snapshot review. It reports directed evidence paths, linked tests, requirements and documentation, and a reproducible static review-priority score. Explanation questions use the configured AI provider with the computed impact evidence and fall back to deterministic graph explanations. To compare revisions, upload both versions of the same repository, open the newer project, select Change Impact → Snapshot Comparison, then select the older project as the baseline. Select Relationship review to inspect historical links and save a versioned human review decision with a note, or Review impact on a changed artifact to inspect independent baseline and current graph paths. New uploads retain content fingerprints. Older and partially evaluated imports may report Not evaluated. Moves and renames are review candidates, and the two stored graphs are preserved. See [Phase 8 acceptance](../docs/PHASE_8_ACCEPTANCE.md) for the supported comparisons and test evidence.

From Code Editor, modify an admitted source file and choose **Analyze Impact**. The backend checks the original file fingerprint and reparses changed Python, JavaScript, TypeScript, JSX and TSX files. Other file formats provide file-level review where comparable symbol fingerprints are unavailable. Impact paths come from the original graph. The visual draft overlay remains a frontend preview. Choose **Create revised snapshot** to publish an independent, fully parsed graph from verified edits and the locally retained repository and requirement inputs. Unchanged manual requirement mappings can carry forward; changed or unresolved mappings need review. The application opens Snapshot Comparison with the original project as baseline. Existing imports that lack the complete retained bundle must be reimported to enable publication. The full repository is reparsed for publication so cross-file dependency evidence is refreshed.

For local Git, open Import Project → Git / GitHub → Local folder and click the folder-selection area to choose a repository using the local native folder dialog. This admits the chosen repository for the running backend and loads its commit history. Optionally set `GRAPHTRACE_GIT_REPOSITORY_ROOTS=["D:/Projects"]` in the backend environment and restart to discover saved local repositories. Import the older commit, then import the newer commit with the older commit as its Git baseline. Snapshot Comparison displays captured Git file changes and rename candidates alongside the stored graph comparison. Local import uses committed blobs and requires trusted local Git metadata.

For GitHub, select **GitHub** in the same import tab, enter the HTTPS repository URL, and choose **Fetch GitHub history**. Public repositories require no credentials. For a private repository, configure `GRAPHTRACE_GITHUB_TOKEN` in `backend/.env` with a fine-grained personal access token that has read-only Contents and Metadata access to the repository, then restart the backend. Choose a branch and exact commit, optionally selecting an older commit from the retrieved history as the comparison baseline. Each imported revision retains its canonical repository URL and commit hash. GitHub history is downloaded into the local backend data directory with a shallow, checkout-free clone. The cached Git objects can contain source that is excluded from the analyzed snapshot. Graph analysis and editor source remain local. The GitHub history view currently shows up to 100 recent commits per selected branch and uses the existing Git timeout and repository size settings. Older stored snapshots can still use graph comparison when their commit is outside the retrieved history.

Local Git and GitHub imports submit immutable commit inputs to the same durable analysis-job queue as ZIP uploads. The interface supports closing, reopening, checking status and cancellation before publication. The source capture itself is synchronous; the static parsing and publication use the job worker. The Code Editor automatically loads complete, fingerprint-verified source from new repository snapshots, including ZIP, Git and revised drafts. Existing Git snapshots can recover their source from the original commit. If the backend no longer has access to that repository, use the corresponding reconnect action in the editor. The editor's changes are local drafts until the owner creates a revised snapshot. Deleted projects remove their retained source archive and revision-review records.

Open **Projects → Repository cache** to view the retained GitHub history size for each repository, total usage, and the configured limit. Use **Clear history** to remove a downloaded repository's local Git objects after confirmation. Analyzed snapshots, retained committed source archives and captured Git comparison evidence remain available. A new import from that repository will need its history fetched again. The default retained history limit is 512 MiB (`GRAPHTRACE_GITHUB_CACHE_MAX_BYTES=536870912` in `backend/.env`). A new or refreshed download exceeding the limit is rejected before publication and the previous cache is preserved. Temporary downloads can use additional space until the operation finishes. Existing caches over a newly reduced limit remain available for manual cleanup.

### Local verification (Windows)

```powershell
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
$env:PLAYWRIGHT_CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
npm.cmd --prefix frontend run test:e2e -- --workers=2 --timeout=30000 --reporter=list
```

Playwright starts an isolated demo server on port 4179. The walkthrough recording test requires the matching Playwright FFmpeg binary. The live smoke script `e2e/live_smoke.mjs` uses the existing acceptance harness and its disposable sample ZIP, sidecars and cancellation archive.

```powershell
backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'
```

Add `--self-check` to also test natural-language module retrieval against a disposable ZIP of the project's current Git HEAD. The runner disables demo mode and uses temporary local storage.

With permission to access GitHub over the network, add `--github-check https://github.com/pypa/sampleproject` to exercise real GitHub transport, two commit imports, repository cache clearing, retained editor source and revision comparison against a disposable backend.

Observed in the integration follow-up: 33 unit tests and all 23 demo browser tests passed. The connected browser run passed status retry, reload, cancellation, upload with sidecars, ten project routes, scoped documentation, narrow-screen layout, and project deletion with browser-storage cleanup. Lint, production build and branch diff whitespace checks passed. Vite still reports large Monaco and TypeScript chunks. Subsequent Change Impact acceptance is tracked in the [Phase 8 record](../docs/PHASE_8_ACCEPTANCE.md). Live hosted model generation was outside these checks.
