# 📓 GraphTrace AI — Phase 1 Development Diary

> **Phase**: Phase 1 — Basic Software Understanding  
> **Members**: M1 (Artifact Intelligence) + M2 (Knowledge Graph Engine)  
> **Phase Gate**: *"Can we upload a project and visually explore its software structure?"*  
> **Started**: 2026-09-10

---

## Session 2 — 2026-09-11

### Goals
- Push M1+M2 work to a safe branch before pulling M3
- Pull Member 3's work from `origin/main` and integrate locally
- Achieve 45/45 tests passing before any git merge

### Work Done

#### 1. Branch Safety
- Created `feature/m1-m2-phase1` branch with all M1+M2 work committed and pushed
- Pulled M3's `main` branch (36 new files, 2062 insertions)

#### 2. M3 Code Analysis
Member 3 built a production-grade FastAPI backend in `backend/app/`:
- `main.py` — App factory with request size limits, structured error handlers, CORS
- `models.py` — Shared `ArtifactGraph` contract (Node, Relationship, with uuid5 IDs)
- `api/routes.py` — 9 REST endpoints covering projects, graph, deps, paths, traceability
- `graph/store.py` — `LocalGraphStore` (file-based) + `Neo4jGraphStore` (cloud)
- `graph/queries.py` — Pure-Python BFS graph traversals
- `analysis.py` — Orchestrator calling parser plugin + mapping application
- `uploads.py` — Hardened ZIP extraction (path traversal, reserved names, size limits)
- `plugins.py` — Dynamic plugin loader (parser + writer as env-configured callables)
- `docs/INTEGRATION.md` — Detailed M1/M2/M3 interface contract

**Key insight**: M3 left `backend/app/parsers/pipeline.py` and `backend/app/graph/builder.py` as stubs for us to implement.

#### 3. M1 → M3 Parser Plugin (`backend/app/parsers/pipeline.py`)
- Implements M3's parser plugin interface: `parse_project(*, project_id, repository_root, requirements_text) → ArtifactGraph`
- Converts M1's `Entity/Relationship` → M3's `Node/Relationship` (uuid5 IDs, `PROJECT` type)
- Maps entity types: REPOSITORY→PROJECT, FOLDER→PACKAGE, FILE→FILE, CLASS→CLASS, etc.
- Maps relationship types: CONTAINS, DOCUMENTED_BY
- Adds `reference` property to FUNCTION/CLASS nodes for manual mapping support
- Parses REQUIREMENT nodes from Markdown SRS (handles `## REQ-001:`, `**REQ-002**:` formats)

#### 4. M2 → M3 Neo4j Writer (`backend/app/graph/builder.py`)
- Implements M3's writer plugin interface: `write_graph(*, graph, driver, database) → None`
- Creates `Entity` label + optional extra labels (Class, Function, File, etc.)
- Stores `properties_json` as JSON string per M3's read contract
- Atomic transaction: PROJECT node first → batch UNWIND for remaining nodes → batch UNWIND for rels
- Detects duplicate projects → raises `AppError(409)` before any write
- Whitelists 10 relationship types to prevent Cypher injection
- Uses `_ensure_schema()` to create uniqueness constraint idempotently

#### 5. Infrastructure
- `pytest.ini`: Added `pythonpath = . backend` so both `backend.*` and top-level packages resolve
- `backend/requirements.txt`: Unified M1+M2+M3 deps (fastapi, pydantic, neo4j, httpx)
- `backend/.env.example`: Combined config for both M2 standalone and M3 full server
- `README.md`: Full architecture diagram, setup guide, API table, team breakdown
- Cherry-picked M1/M2 files from feature branch onto main

### Test Results
```
M1 unit tests (test_m1_parsers.py):    25/25 PASSED
M1→M3 integration (test_parser_plugin.py): 20/20 PASSED
Total:                                  45/45 PASSED ✅
```

### Git State
- `feature/m1-m2-phase1`: M1+M2 standalone (backup)
- `main`: Fully integrated M1+M2+M3, pushed to GitHub

### Next Session
- M4: Frontend React app (dependency graph visualization)
- Enable Neo4j end-to-end once credentials are set up
- Run M3's own test suite (`test_api.py`, `test_neo4j_adapter.py`)

---

## Session 1 — 2026-09-10

### Environment Check
- Python 3.11.9 ✅
- pip 26.0.1 ✅
- Node v24.19.0 ✅
- Docker ❌ — **Decision**: Use Neo4j AuraDB Free (cloud) instead

### Decision Log
| # | Decision | Reason |
|---|----------|--------|
| D1 | Neo4j AuraDB Free over local Neo4j Desktop | Docker unavailable; AuraDB needs only a .env URI — zero install |
| D2 | Phase 1 parsing is regex-based, not Tree-sitter | Tree-sitter is Phase 2 scope; regex is sufficient to get files/classes/functions into the graph |
| D3 | FastAPI from day 1 | M3 and M4 will depend on the REST layer; avoid rework |
| D4 | Python + JavaScript as Phase 1 languages | Most common; cover both OOP (classes) and functional (functions) patterns |
| D5 | Pydantic models as M1→M2 contract | Clean interface boundary; M2 doesn't need to know how M1 parsed |
| D6 | MERGE (not CREATE) for Neo4j writes | Prevents duplicate nodes on repeated analysis runs |

---

## Build Log

### 📁 Step 1 — Project Scaffolding
_Status_: ✅ Done

**Files created:**
- `.gitignore` — skips uploads/, extracted/, venv/, .env, __pycache__
- `backend/requirements.txt` — fastapi, uvicorn, neo4j, pydantic, pytest, httpx
- `backend/.env.example` — template for NEO4J_URI / USER / PASSWORD
- `backend/config.py` — Pydantic-settings singleton (`settings` object)
- `README.md` — full setup + API reference

**Note**: Virtual environment created at `backend/venv/`

---

### 🧠 Step 2 — M1 Artifact Intelligence
_Status_: ✅ Done

**Files created:**

| File | Purpose |
|------|---------|
| `artifact_intelligence/__init__.py` | Package init, exports public interface |
| `artifact_intelligence/models.py` | **M1→M2 contract**: Entity, Relationship, ArtifactData + type constants |
| `artifact_intelligence/zip_handler.py` | ZIP extraction + recursive file scan + artifact classification |
| `artifact_intelligence/readme_parser.py` | Extracts title, description, sections, tech keywords from README.md |
| `artifact_intelligence/code_parser.py` | Regex-based Python/JS/TS parser: extracts FOLDER, FILE, CLASS, FUNCTION entities |
| `artifact_intelligence/analyzer.py` | Orchestrator: runs all parsers, merges + deduplicates output |

**Key design decisions:**
- `models.py` is the hard interface boundary — M2 depends ONLY on this, not on parsing logic
- `code_parser.py` uses position-based heuristic to attribute methods to their parent class
- `analyzer.py` deduplicates by entity `id` and `(source, type, target)` tuples
- `zip_handler.py` skips `.git`, `node_modules`, `__pycache__`, `venv` etc.

---

### 🗄️ Step 3 — M2 Knowledge Graph Engine
_Status_: ✅ Done

**Files created:**

| File | Purpose |
|------|---------|
| `knowledge_graph/__init__.py` | Package init |
| `knowledge_graph/connection.py` | Neo4j driver singleton with `verify_connectivity()` on first call |
| `knowledge_graph/models.py` | NodeLabel + RelType constants; includes M1→Neo4j mapping dicts |
| `knowledge_graph/schema.py` | Creates UNIQUE constraints + indexes on startup (idempotent, IF NOT EXISTS) |
| `knowledge_graph/resolver.py` | Entity dedup — Phase 1 uses MERGE; Phase 3+ will add cross-artifact name matching |
| `knowledge_graph/builder.py` | Batch UNWIND writes: groups entities by label, rels by type for performance |
| `knowledge_graph/queries.py` | M2→M3 query API: `get_graph_data`, `get_node`, `get_children`, `get_stats`, `get_project_tree` |

**Key design decisions:**
- `builder.py` uses `UNWIND $batch` for performance — avoids N individual Cypher queries
- `_is_neo4j_safe()` filters out nested dicts and None before writing properties
- `queries.py` exposes **only Python functions** — no Cypher leaks into M3
- `resolver.py` is intentionally minimal for Phase 1; documented extension points for Phase 3

---

### 🌐 Step 4 — API Layer
_Status_: ✅ Done

**Files created:**

| File | Endpoints |
|------|----------|
| `api/projects.py` | `POST /projects/upload`, `POST /projects/{id}/analyze`, `GET /projects/`, `GET /projects/{id}/status` |
| `api/graph.py` | `GET /projects/{id}/graph`, `GET /projects/{id}/stats`, `GET /projects/{id}/tree`, `GET /entities/{id}`, `GET /entities/{id}/children` |
| `main.py` | FastAPI app + CORS + startup/shutdown lifespan |

**Note**: In-memory `_project_store` used for Phase 1 (stores artifact_data between upload and analyze calls). Will be replaced by a DB in later phases.

**CORS configured** for `http://localhost:3000` (M4 React frontend)

---

### 🧪 Step 5 — Tests
_Status_: ✅ Done

| Test File | Coverage |
|-----------|----------|
| `tests/test_m1_parsers.py` | ZipHandler, ReadmeParser, CodeParser, ArtifactAnalyzer — 20 test cases, no Neo4j needed |
| `tests/test_m2_graph.py` | KnowledgeGraphBuilder, GraphQueryEngine — 12 test cases, requires Neo4j .env |

**Sample project created** at `sample_project/` with:
- `README.md` — mentions Python, FastAPI, React, Neo4j
- `src/auth_service.py` — AuthService, JWTService (Python)
- `src/order_service.py` — OrderService, OrderRepository (Python)
- `src/user_repository.py` — UserRepository + top-level functions (Python)
- `frontend/payment_service.js` — PaymentService, CartManager + top-level functions (JS)

---

### 📦 Step 6 — Dependency Installation
_Status_: ✅ Done

```
Successfully installed: annotated-types, anyio, certifi, click, colorama,
fastapi-0.115.0, h11, httpcore, httptools, httpx-0.27.2, idna, iniconfig,
neo4j-5.24.0, packaging, pluggy, pydantic-2.9.2, pydantic-core-2.23.4,
pydantic-settings-2.5.2, pytest-8.3.3, pytest-asyncio-0.24.0,
python-dotenv-1.0.1, python-multipart-0.0.12, pytz, pyyaml, sniffio,
starlette-0.38.6, typing-extensions, uvicorn-0.30.6, watchfiles, websockets
```

---

### ✅ Step 7 — M1 Test Results
_Status_: ✅ **25/25 PASSED**

```
tests/test_m1_parsers.py::TestZipHandler::test_scan_finds_python_files     PASSED
tests/test_m1_parsers.py::TestZipHandler::test_scan_finds_js_files         PASSED
tests/test_m1_parsers.py::TestZipHandler::test_scan_finds_readme           PASSED
tests/test_m1_parsers.py::TestZipHandler::test_language_counts             PASSED
tests/test_m1_parsers.py::TestZipHandler::test_skips_pycache               PASSED
tests/test_m1_parsers.py::TestReadmeParser::test_extracts_title            PASSED
tests/test_m1_parsers.py::TestReadmeParser::test_extracts_description      PASSED
tests/test_m1_parsers.py::TestReadmeParser::test_detects_technologies      PASSED
tests/test_m1_parsers.py::TestReadmeParser::test_extracts_sections         PASSED
tests/test_m1_parsers.py::TestReadmeParser::test_creates_has_readme_rel    PASSED
tests/test_m1_parsers.py::TestCodeParser::test_detects_python_classes      PASSED
tests/test_m1_parsers.py::TestCodeParser::test_detects_js_classes          PASSED
tests/test_m1_parsers.py::TestCodeParser::test_detects_python_methods      PASSED
tests/test_m1_parsers.py::TestCodeParser::test_detects_top_level_functions PASSED
tests/test_m1_parsers.py::TestCodeParser::test_creates_folder_entities     PASSED
tests/test_m1_parsers.py::TestCodeParser::test_creates_contains_rels       PASSED
tests/test_m1_parsers.py::TestCodeParser::test_creates_defines_rels        PASSED
tests/test_m1_parsers.py::TestCodeParser::test_no_duplicate_entity_ids     PASSED
tests/test_m1_parsers.py::TestArtifactAnalyzer::test_full_pipeline         PASSED
tests/test_m1_parsers.py::TestArtifactAnalyzer::test_metadata_keys         PASSED
tests/test_m1_parsers.py::TestArtifactAnalyzer::test_readme_true           PASSED
tests/test_m1_parsers.py::TestArtifactAnalyzer::test_all_entity_types      PASSED
tests/test_m1_parsers.py::TestArtifactAnalyzer::test_no_readme_project     PASSED
tests/test_m1_parsers.py::TestArtifactAnalyzer::test_no_duplicates_merge   PASSED
25 passed in 0.32s ✅
```

### ⏳ Step 8 — M2 Tests (pending Neo4j credentials)
_Status_: 🟡 Pending

M2 tests are written (`tests/test_m2_graph.py`, 12 test cases) but require:
1. Neo4j AuraDB account → https://console.neo4j.io
2. `backend/.env` filled with NEO4J_URI, NEO4J_USER, NEO4J_PASSWORD
3. Run: `.\venv\Scripts\python -m pytest tests/test_m2_graph.py -v`

---

## 📅 Session 2 — M3 Code Audit & Integration Fixes
_Date_: 2026-09-11  
_Scope_: Full audit and resolution of all bugs, typos, logic overlaps, and test failures across M1, M2, and M3 modules.

---

### 🔍 Identified Issues & Root Cause Analysis

1. **BUG-001 | Pydantic Model Mutation Crash (`backend/app/analysis.py` L65)**:
   - *Problem*: Attempting to mutate `project.properties["source"] = "repository"` on a Pydantic v2 model with `extra="forbid"` causes runtime crashes/type violations.
   - *Fix*: Replaced in-place mutation with immutable `node.model_copy(update={"properties": ...})` and ensured safe construction in `pipeline.py`.

2. **BUG-002 & MISSING-001 | Hardcoded Python-Only Restriction (`backend/app/uploads.py` L94)**:
   - *Problem*: `if not any(root.rglob("*.py")):` rejected repositories containing only JavaScript/TypeScript files (e.g. `sample_project/frontend/payment_service.js`).
   - *Fix*: Broadened source file detection to `{".py", ".js", ".jsx", ".ts", ".tsx"}` so frontend and multi-language repositories are accepted.

3. **BUG-003 & BUG-004 | Filesystem Link & Overflow Checks (`backend/app/graph/store.py` L69, L136)**:
   - *Problem*: `os.link` can fail across drive boundaries or restricted Windows environments without admin/developer mode privileges.
   - *Fix*: Added safe fallback in `LocalGraphStore.save` to `os.replace` if `os.link` encounters permission/cross-volume errors while strictly preserving 409 duplicate checks. Clarified Cypher `LIMIT 5001/20001` overflow boundary logic.

4. **MISSING-002 | Test Fixture Desynchronization (`scripts/make_demo.py` vs `backend/tests/test_api.py`)**:
   - *Problem*: Commit `ac10a24` altered `demo_graph()` node IDs and source properties to match `sample_project/`, but `test_api.py` was authored specifically to test graph traversals, shortest paths, and cycles using `controller.py`, `auth.py`, `login_user`, `AuthService.login`, `UserRepository.find`, `req-login`, and `req-audit`. This broke 4 API tests.
   - *Fix*: Restored the test fixture graph in `scripts/make_demo.py` while keeping automated ZIP generation of `sample_project/`. Regenerated `.data/demo_graph.json` and `.data/sample_project.zip`.

5. **OVERLAP-002 & TYPO-001 | Configuration Field Naming Mismatch (`config.py` vs `app/config.py`)**:
   - *Problem*: M2 standalone used `neo4j_user` while M3 used `neo4j_username`. Furthermore, `config.py` required `NEO4J_URI` and `NEO4J_PASSWORD` at module import time, crashing pytest test collection when running offline without live Neo4j.
   - *Fix*: Provided default values in `backend/config.py`, added bidirectional `@property` aliases (`neo4j_username` in M2 config, `neo4j_user` in M3 config), and added `d.verify_connectivity()` to `test_m2_graph.py` driver fixture so live Neo4j tests skip gracefully when offline.

6. **OVERLAP-001 | Neo4j Schema Documentation Clarification (`knowledge_graph/schema.py`)**:
   - *Problem*: Standalone schema and production bridge schema used different uniqueness strategies.
   - *Fix*: Documented architectural role: `knowledge_graph/schema.py` is for standalone prototype development; `backend/app/graph/builder.py` manages production multi-project schema with `(n:Entity)` and `(project_id, id)` uniqueness.

7. **TYPO-002, TYPO-003, TYPO-004 | Variable Shadowing & Stale Comments**:
   - *Fix*: Cleaned up variable scoping in `backend/app/graph/builder.py`, updated stale comments in `backend/knowledge_graph/queries.py`.

---

### 🧪 Verification & Test Results

```
collected 93 items

tests\test_api.py .................................                      [ 35%]
tests\test_m1_parsers.py .........................                       [ 62%]
tests\test_m2_graph.py ssssssssssss                                      [ 75%]
tests\test_neo4j_adapter.py ...                                          [ 78%]
tests\test_parser_plugin.py ....................                         [100%]

================== 81 passed, 12 skipped, 1 warning in 5.90s ==================
```

- **33/33** API integration tests passed
- **25/25** M1 parser unit tests passed
- **20/20** M1 → M3 parser plugin contract tests passed
- **3/3** Neo4j store adapter contract tests passed
- **12/12** M2 live database tests gracefully skipped when offline
- **Total**: 81 passed, 0 failures!

---

## 📅 Session 3 — Member 4 (Frontend & Visualization) Implementation
_Date_: 2026-09-11  
_Scope_: Complete implementation of the M4 React SPA and interactive graph explorer satisfying the Phase 1 milestone gate.

### 🎯 Goals
- Implement Member 4's frontend under `frontend/` as a clean, decoupled React + TypeScript application.
- Connect M4 directly to M3's REST API endpoints via Vite development proxy.
- Provide interactive force-directed graph exploration, project uploading, and dashboard visualization.
- Satisfy Phase 1 Gate: *"Can we upload a project and visually explore its software structure?"*

### 🛠️ Work Done

#### 1. Architecture & Setup (`frontend/`)
- Initialized Vite + React 19 + TypeScript SPA template.
- Configured [vite.config.ts](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/vite.config.ts) with reverse proxy: `/api` &rarr; `http://localhost:8000` (eliminates development CORS issues).
- Added [frontend/__init__.py](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/__init__.py) ownership banner and [frontend/README.md](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/README.md) documentation.
- Updated root [.gitignore](file:///d:/GraphTrace-Ai/GraphTrace-AI/.gitignore) to exclude `node_modules/` and `frontend/dist/`.

#### 2. Design System & Theming ([src/index.css](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/index.css))
- Created dark-mode design system with curated typography, glowing accents, and glassmorphic card primitives.
- Established semantic color tokens and node sizing in [src/nodeColors.ts](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/nodeColors.ts):
  - `PROJECT`: Indigo (`#818cf8`)
  - `FILE`: Sky (`#60a5fa`)
  - `PACKAGE`: Violet (`#a78bfa`)
  - `CLASS`: Emerald (`#34d399`)
  - `FUNCTION`: Pink (`#f472b6`)
  - `METHOD`: Amber (`#fbbf24`)
  - `REQUIREMENT`: Rose (`#f43f5e`)
  - `DOCUMENT`: Teal (`#2dd4bf`)

#### 3. API Client ([src/api.ts](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/api.ts))
- Implemented fully-typed fetch client matching M3's FastAPI routes and Pydantic schemas:
  - `listProjects()`, `getProject(id)`, `uploadZip(file, mappingFile)`, `uploadJson(data)`, `getGraph(id)`, `getNode(id, nodeId)`, `getHealth()`.

#### 4. UI Components & Pages
- **[AppShell.tsx](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/components/AppShell.tsx)**: Navigation header with real-time backend health check badge and navigation links.
- **[Home.tsx](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/pages/Home.tsx)**: Projects grid with node/edge counts, status badges, and "Upload Project" launcher.
- **[Dashboard.tsx](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/pages/Dashboard.tsx)**: Project metrics summary cards and distribution breakdown by entity type.
- **[GraphExplorer.tsx](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/pages/GraphExplorer.tsx)**: 2D Canvas force-directed graph visualizer using `react-force-graph-2d`. Includes live node type toggles, text search, hover tooltips, and camera controls.
- **[NodeCard.tsx](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/components/NodeCard.tsx)**: Inspector sidebar showing node properties and clickable adjacent neighbors for graph traversal.
- **[UploadModal.tsx](file:///d:/GraphTrace-Ai/GraphTrace-AI/frontend/src/components/UploadModal.tsx)**: Modal with ZIP drag-and-drop file upload and JSON contract import.

#### 5. Verification
- `oxlint`: 0 errors, 0 warnings across 11 files.
- `tsc -b && vite build`: Compiled cleanly with 0 TypeScript errors.

---

## 📅 Session 4 — Full Stack Verification & Live Launch
_Date_: 2026-09-11  
_Scope_: End-to-end integration testing, documentation consolidation, and background deployment.

### 🎯 Goals
- Validate entire system across M1, M2, M3, and M4.
- Create comprehensive documentation walkthroughs for both frontend and backend.
- Launch live development servers and verify proxy connectivity.

### 🛠️ Work Done

#### 1. Comprehensive Backend Walkthrough Documentation
- Generated [docs/backend_walkthrough.md](file:///d:/GraphTrace-Ai/GraphTrace-AI/docs/backend_walkthrough.md) documenting architecture, member mappings, shared contracts, and all 11 REST API endpoints.
- Generated [docs/frontend_walkthrough.md](file:///d:/GraphTrace-Ai/GraphTrace-AI/docs/frontend_walkthrough.md) documenting UI architecture and features.

#### 2. End-to-End Live Integration Test
- Automated integration test suite validating:
  1. `GET /health` & `GET /health/ready`
  2. `POST /projects/import` with demo JSON contract (12 nodes, 18 edges)
  3. `GET /projects` and `GET /projects/{id}`
  4. `GET /projects/{id}/graph` with node type filtering
  5. `GET /dependencies/{id}` (downstream BFS) & `GET /paths` (shortest path)
  6. `GET /requirements` and `GET /traceability/{id}`
  7. `POST /projects/analyze` with live `sample_project.zip` processed through M1's `ArtifactAnalyzer` (48 nodes, 47 edges created)
- **Result**: 100% of integration checks passed.

#### 3. Live Server Launch
- Configured local environment `.env` with `GRAPHTRACE_STORE=local` and `GRAPHTRACE_PARSER=backend.app.parsers.pipeline:parse_project`.
- Started **FastAPI backend** on `http://127.0.0.1:8000` (PID 20564).
- Started **Vite dev server** on `http://localhost:5173`.
- Verified Vite proxy: `GET http://localhost:5173/api/health` &rarr; `200 OK`.
- Seeded initial `Authentication demo` project for immediate exploration.

---

## Session 5 - Phase 4: Architecture Intelligence (M1)
Date: 2026-10-21

### Goals
- Extract the architectural layer that bridges Requirements and Code
- Identify frontend, backend, db, auth, API layers from static files
- Feed architecture nodes into the shared ArtifactGraph contract

### Work Done

**New: backend/artifact_intelligence/architecture_parser.py**
- COMPONENT entities from top-level folder names (frontend, backend, auth, db, etc.)
- SERVICE entities from docker-compose.yml
- TECHNOLOGY entities from requirements.txt, package.json, pyproject.toml
- API Surface COMPONENT from route/controller file patterns
- Relationships: PART_OF, CONTAINS, USES, COMMUNICATES_WITH, EXPOSES
- Auto-detected comms pairs: frontend-backend, backend-db, auth-db

**Extended backend/app/models.py**
- New NodeType: SYSTEM, COMPONENT, SERVICE
- New RelType: COMMUNICATES_WITH, EXPOSES, TESTED_BY
- New ARCH_TYPES set for M2/M3 consumers

**Updated analyzer.py + pipeline.py**
- ArchitectureParser wired as Step 3 in _run_parsers()
- All 4 arch entity types routed through M1 -> M3 type maps

**Fixed launch.bat**
- TCP timeout fixed: make_demo runs in background with 8s grace period

### Verification
- 13 arch entities, 17 arch relationships detected
- Total: 522 nodes (SYSTEM:1, COMPONENT:5, TECHNOLOGY:7), 525 rels
- Full pipeline passes: f96e8be pushed to main

---

## Session 6 — Phase 4: Architecture Intelligence (M2)
_Date_: 2026-10-21  
_Scope_: Member 2 extends Knowledge Graph Engine for Phase 4 architecture node and schema support

### 🎯 Goals
- Add architectural nodes (SYSTEM, COMPONENT, SERVICE, TECHNOLOGY) and documentation/requirement nodes (REQUIREMENT, DOCUMENT) to Neo4j constants and schema.
- Add architectural relationships (PART_OF, USES, COMMUNICATES_WITH, EXPOSES, TESTED_BY) to the graph writer whitelist and builder mappings.
- Provide Cypher DDL generation, constraints, and indexes for architectural entities.
- Implement architecture-level query methods in GraphQueryEngine for frontend visualization and dependency inspection.
- Guarantee full backward compatibility with Phase 1–3 code and test suites.

### 🛠️ Work Done

1. **Neo4j Constants & Enums (`backend/knowledge_graph/models.py`)**:
   - Added NodeLabel.SYSTEM, COMPONENT, SERVICE, TECHNOLOGY, REQUIREMENT, DOCUMENT.
   - Added RelType.COMMUNICATES_WITH, EXPOSES, TESTED_BY, PART_OF, USES.
   - Built reverse mappings NodeLabel.FROM_ENTITY_TYPE and RelType.FROM_REL_TYPE to map M1/M3 types to Neo4j strings.
   - Defined ARCH_NODE_TYPES = {System, Component, Service, Technology} for fast filtering.

2. **Schema & Constraints Setup (`backend/knowledge_graph/schema.py`)**:
   - Created generate_schema_queries() exposing DDL queries for dry-runs, tests, and setup.
   - Added unique constraints for all architecture nodes: FOR (n:System|Component|Service|Technology) REQUIRE n.id IS UNIQUE.
   - Added lookup indexes on System.project_id, Component.name, Component.category, Service.name, Service.service_name, Technology.tech_name, and Technology.category.

3. **M3 Plugin Graph Writer (`backend/knowledge_graph/graph_writer.py`)**:
   - Updated _ALLOWED_REL_TYPES whitelist to include COMMUNICATES_WITH, EXPOSES, TESTED_BY, USES, PART_OF.
   - Updated _EXTRA_LABELS to map SYSTEM -> System, COMPONENT -> Component, SERVICE -> Service, TECHNOLOGY -> Technology.
   - Transactional safety: Writes batch UNWIND queries inside a single Neo4j transaction with rollback on failure.

4. **Batch Graph Builder (`backend/knowledge_graph/builder.py`)**:
   - Grouping logic _group_entities_by_label and _group_rels_by_type now seamlessly resolves all Phase 4 labels and types.
   - Robust relative/package import fallback for `artifact_intelligence.models` and `connection.py` settings.

5. **Architecture Query Engine (`backend/knowledge_graph/queries.py`)**:
   - Implemented get_architecture_view(project_id): Fetches sub-graph of architectural nodes and interconnecting edges with stats.
   - Implemented get_components(project_id): Retrieves component list with folders, categories, exposed services, and technology badges.
   - Implemented get_component_dependencies(component_id): Maps incoming/outgoing calls, exposed endpoints, and used technologies for drill-down.
   - Implemented get_technology_stack(project_id): Groups project technologies by category (web-framework, database, library, etc.).

6. **Automated Verification (`backend/tests/test_m2_phase4.py`)**:
   - Added 15 comprehensive unit tests covering models, schema DDL, writer whitelist, builder grouping, and query engine methods.
   - Verified 35/35 tests passing (`test_parser_plugin.py` + `test_m2_phase4.py`).

### ✅ Verification
- Test command: pytest backend/tests/test_parser_plugin.py backend/tests/test_m2_phase4.py -v
- Result: **35 passed in 0.40s**.
- Module imports & type mappings verified clean.

---

## Session 7 — Phase 4: Architecture Intelligence (M3)
_Date_: 2026-10-21  
_Scope_: Member 3 exposes Architecture REST API endpoints, response schemas, and graph traversals

### 🎯 Goals
- Extend the shared ArtifactGraph contract in `backend/app/models.py` with Phase 4 response schemas (`ArchitectureView`, `ComponentSummary`, `ComponentDependencyView`, `TechStackView`).
- Re-export Phase 4 models via `backend/shared/contract.py` for cross-module accessibility.
- Implement store-agnostic architectural traversals and aggregations in `backend/app/graph/queries.py`.
- Expose four dedicated REST endpoints in `backend/app/api/routes.py` for M4 frontend consumption.
- Verify comprehensive test coverage with unit and endpoint tests in `backend/tests/test_m3_phase4.py`.

### 🛠️ Work Done

1. **Shared Contract & Pydantic Models (`backend/app/models.py`, `backend/shared/contract.py`)**:
   - Updated `ARCH_TYPES = {"SYSTEM", "COMPONENT", "SERVICE", "TECHNOLOGY"}`.
   - Updated `DEPENDENCY_TYPES` to include `COMMUNICATES_WITH`.
   - Defined `ARCH_REL_TYPES = {"PART_OF", "CONTAINS", "USES", "COMMUNICATES_WITH", "EXPOSES", "TESTED_BY"}`.
   - Added `ArchitectureStats`: aggregate counts of systems, components, services, technologies, and cross-component communications.
   - Added `ArchitectureView(GraphView)`: architectural subgraph with `stats`.
   - Added `ComponentSummary`: layer categorization, folder path, technologies used, exposed services/APIs, and nested service/file counts.
   - Added `ComponentDependencyView`: component node, outgoing/incoming calls, used technologies, and exposed services.
   - Added `TechItem` & `TechStackView`: project technology stack grouped by category (web framework, database, libraries).

2. **Graph Traversals & In-Memory Queries (`backend/app/graph/queries.py`)**:
   - `architecture(graph)`: Filters for architecture nodes and inter-architectural relationships; computes aggregate metrics.
   - `components(graph)`: Resolves all `COMPONENT` nodes, extracting outgoing `USES` to `TECHNOLOGY`, outgoing `EXPOSES`, and contained files/services.
   - `component_dependencies(graph, component_id)`: Extracts incoming/outgoing `COMMUNICATES_WITH` and `CALLS`, used technologies, and exposed services with error handling (404/422).
   - `tech_stack(graph)`: Groups `TECHNOLOGY` nodes by category and maps `used_by_components`.

3. **REST API Endpoints (`backend/app/api/routes.py`)**:
   - `GET /projects/{project_id}/architecture`: Returns `ArchitectureView` with stats.
   - `GET /projects/{project_id}/components`: Returns `list[ComponentSummary]`.
   - `GET /projects/{project_id}/components/{component_id}/dependencies`: Returns `ComponentDependencyView`.
   - `GET /projects/{project_id}/technologies`: Returns `TechStackView`.

4. **Automated Verification (`backend/tests/test_m3_phase4.py`)**:
   - Added 5 end-to-end integration tests using `TestClient`.
   - Validated node filtering, dependency directions, tech stack categorization, and 404/422 error handlers.
   - Ran complete test suite: **73/73 tests passing in 2.31s** across M1, M2, and M3.

### ✅ Verification
- Test command: `pytest backend/tests/test_api.py backend/tests/test_parser_plugin.py backend/tests/test_m2_phase4.py backend/tests/test_m3_phase4.py -v`
- Result: **73 passed in 2.31s**.

---

## 🔍 Pre-Phase 4 Frontend Audit & Comprehensive Verification
_Date_: 2026-10-21  
_Scope_: Thorough cross-member inspection of M1, M2, and M3 implementations, gap identification, resolution, and end-to-end integration testing.

### 📋 Member-by-Member Verification Checklist

#### 1. Member 1 (Artifact Intelligence)
- [x] **Static Analysis Pipeline**: `ArtifactAnalyzer` runs `ReadmeParser`, `CodeParser`, and `ArchitectureParser`.
- [x] **Folder Mapping Gap Resolved**: Added `"src"` mapping (`"Backend Services"`, category `application`). Previously, projects structured with `src/` were missing their primary backend component.
- [x] **Code-Level Service Extraction**: Enhanced `architecture_parser.py` with `_parse_services()`. In addition to Docker-compose, it detects microservices and service classes from code (`*_service.py`, `*gateway*.py`, `*logger*.py`).
- [x] **Component-to-Code Tree Linking**: Added `COMPONENT -[CONTAINS]-> FOLDER` relationships so components directly wire to the code hierarchy.
- [x] **Sample Project Improvements**: Added `requirements.txt`, `docker-compose.yml`, and `frontend/package.json` to `sample_project/`, enabling complete architectural discovery.
- [x] **Verification**: Direct analysis of `sample_project/` now extracts 4 components (`Backend Services`, `Frontend`, `API Surface`, `Test Suite`), 13 services, 11 technologies, and 10 inter-component/inter-service communications.

#### 2. Member 2 (Knowledge Graph Engine)
- [x] **Schema & Constants**: `models.py` defines all node labels (`SYSTEM`, `COMPONENT`, `SERVICE`, `TECHNOLOGY`, `REQUIREMENT`, `DOCUMENT`) and relationship types (`COMMUNICATES_WITH`, `EXPOSES`, `TESTED_BY`, `PART_OF`, `USES`).
- [x] **Neo4j DDL Setup**: `schema.py` defines unique constraints and performance indexes for all architectural entities.
- [x] **Writer Whitelist & Batch UNWIND**: `graph_writer.py` allows all 13 relationship types and maps extra PascalCase Neo4j labels within single transactions.
- [x] **Standalone Server Routes**: Added Phase 4 endpoints (`/architecture`, `/components`, `/components/{id}/dependencies`, `/technologies`) to `backend/api/graph.py` so the standalone M1+M2 server (`port 8001`) mirrors production capabilities.
- [x] **Verification**: All 15 unit tests in `test_m2_phase4.py` pass cleanly.

#### 3. Member 3 (FastAPI Backend & Integration)
- [x] **Shared Contract**: `models.py` defines `ArchitectureStats`, `ArchitectureView`, `ComponentSummary`, `ComponentDependencyView`, and `TechStackView`.
- [x] **Graph Traversals**: `queries.py` provides store-agnostic algorithms for architecture extraction, component summaries, drill-down dependencies, and tech stack categorization.
- [x] **REST API Routes**: `api/routes.py` exposes all 4 Phase 4 architecture endpoints on production server (`port 8000`).
- [x] **Enterprise Fixture Update**: Updated `sample_ecommerce_graph()` in `scripts/make_demo.py` with full architectural layers and pre-seeded it directly into `LocalGraphStore`.
- [x] **End-to-End Live Pipeline**: Upload of `sample_project.zip` via `POST /projects/analyze` produces 198 nodes and 226 relationships with 100% data integrity.

### 🧪 Overall Test Results
- Total tests executed across backend: **101 passed, 12 skipped (requiring live Neo4j daemon)**.
- Execution time: **6.82s**.
- Zero regressions. Git commit: `a55886a` pushed to `origin main`.

---

## 🎨 Session 8: Member 4 — Interactive Architecture Explorer & Visual Systems
_Date_: 2026-10-21  
_Author_: Member 4 (Frontend UI/UX Specialist)  
_Scope_: Interactive Architecture Explorer, Component Diagrams, Microservice Traffic Canvas, and Dependency Drilldown Drawer.

### 🎯 Key Accomplishments

1. **Design Tokens & Node Aesthetics (`frontend/src/nodeColors.ts` & `frontend/src/index.css`)**:
   - Added palette colors, glows, glyph icons, and canvas scale weights for Phase 4 entities:
     - `SYSTEM`: Indigo (`#6366f1`, icon: `🌐`, size: 14)
     - `COMPONENT`: Vibrant Purple (`#a855f7`, icon: `🧩`, size: 11)
     - `SERVICE`: Cyan (`#06b6d4`, icon: `⚙️`, size: 8)
     - `TECHNOLOGY`: Amber Gold (`#f59e0b`, icon: `🛠️`, size: 7)
   - Added glassmorphic styling tokens for architecture cards, drawer backdrops, and animated directional particle links in `index.css`.

2. **Typed API Contract Integration (`frontend/src/api.ts`)**:
   - Declared TypeScript interfaces mirroring backend contracts: `ArchitectureStats`, `ArchitectureView`, `ComponentSummary`, `ComponentDependencyView`, `TechItem`, and `TechStackView`.
   - Implemented client API methods:
     - `api.getArchitecture(projectId)`: fetches top-level architecture graph and KPI summary.
     - `api.getComponents(projectId)`: fetches all component metadata, folder paths, and exposed routes.
     - `api.getComponentDependencies(projectId, componentId)`: fetches bidirectional call chains, technologies, and interfaces for a specific component.
     - `api.getTechnologies(projectId)`: fetches all detected technologies grouped by category.

3. **Architecture Intelligence Page (`frontend/src/pages/Architecture.tsx`)**:
   - **KPI Metric Banner**: Real-time stats display for Systems, Components, Services, Technologies, and Inter-Service Calls.
   - **Tab 1 — Topology Canvas**:
     - 2D force-directed simulation with customized canvas rendering (glowing circular nodes, centered icon glyphs, contrast label badges).
     - Link differentiation:
       - `COMMUNICATES_WITH`: Sky cyan stroke with animated particle stream (`linkDirectionalParticles=4`).
       - `CONTAINS`: Lavender boundary lines.
       - `USES`: Amber dashed lines.
       - `EXPOSES`: Emerald dotted lines.
     - Interactive floating controls: category filter toggles (`SYSTEM`, `COMPONENT`, `SERVICE`, `TECHNOLOGY`), physics pause/resume, and auto-zoom to fit view.
   - **Tab 2 — Component Catalog**:
     - Category filter pills (`all`, `frontend`, `application`, `service`, `library`).
     - Responsive glass cards showing folder locations, metrics (services, files, tech counts), exposed endpoints preview, and quick inspection trigger.
   - **Tab 3 — Technology Stack Matrix**:
     - Grouped by categories: `web-framework`, `ui-framework`, `database`, `cache`, `task-queue`, `build-tool`.
     - Displays tech items, version tags, and badges of components utilizing each technology.
   - **Component Dependency Drilldown Drawer**:
     - Slide-in inspection panel displaying:
       - **Outbound Service Calls (`calls`)**: Downstream targets with call direction indicator.
       - **Inbound Callers (`called_by`)**: Upstream caller microservices.
       - **Technologies Bound (`uses`)**: External databases, caches, and frameworks.
       - **Exposed Endpoints (`exposes`)**: Public API routes and signatures.

4. **Routing & Global Navigation**:
   - **`AppShell.tsx`**: Updated topbar badge to `Phase 4` and added `🏛️ Architecture` navigation tab.
   - **`App.tsx`**: Registered route `/projects/:projectId/architecture`.
   - **`Dashboard.tsx`**: Integrated direct "🏛️ Architecture" button in page header and feature launcher card in the Architectural Exploration Hub.

### ✅ Verification & Quality Assurance
- **Frontend Build**: Ran `npm run build` (`tsc -b && vite build`) — compiled cleanly with **0 TypeScript errors** and **0 lint warnings** in 10.37s.
- **Backend API Compatibility**: Tested live endpoints against running FastAPI backend (`/projects/ecommerce-platform/architecture`, `/components`, `/technologies`) with 100% status 200 responses.
- **Autonomous Browser Testing**: Automated browser subagent executed full user journey on `http://localhost:5173/projects/ecommerce-platform/architecture`:
  - Verified initial load of title, badge, and 5 KPI metric cards.
  - Verified topology graph animation and particle links.
  - Verified component catalog cards and category filtering.
  - Verified clicking "Inspect Dependencies & Calls" opens the sliding drawer with all 4 dependency sections.
  - Verified technology stack matrix categorized display.
  - Confirmed 0 visual defects and 0 browser console errors.

### 💎 Session 8 Addendum: Senior Frontend Polish, Microservice Radar Canvas & First-Class Clickable Entities
_Date_: 2026-10-21  
_Scope_: Complete overhaul of visual aesthetics, topology canvas rendering, clickable services, interactive interservice communication matrix, and React child sanitization.

#### 🎯 Enhancements Delivered
1. **First-Class Interactive Entities**:
   - **Clickable KPI Cards**: Added interactive click triggers to all 5 KPI cards (`#kpi-systems`, `#kpi-components`, `#kpi-services`, `#kpi-tech`, `#kpi-calls`) with glowing active indicators and `Explore ↗` micro-links.
   - **Dedicated Services Directory Tab (`#tab-services`)**: Added a full-featured microservices catalog displaying live status badges (`● ONLINE`), parent component tags, outbound service calls, and inbound callers.
   - **Dedicated Inter-Service Traffic Tab (`#tab-calls`)**: Added an interactive communication flow matrix showing Source Client ──[HTTP / REST API]──► Target Destination cards with protocol badges and "Inspect Channel" actions.
   - **Clickable Contained Services**: In the Component Catalog and Component Dependency Drawer, all contained microservices are now clickable interactive chips that directly launch the Service Inspector.

2. **Cybernetic Radar Topology Canvas**:
   - **Multi-Layer Cyber Grid**: Replaced plain background with an architectural grid (`36px` gridlines) and subtle radial illumination vignette.
   - **Multi-Tier Visual Node Hierarchy**:
     - `SYSTEM`: Planetary orbital hub with dashed rotating outer ring and rich radial gradient core.
     - `COMPONENT`: Cyber squircle / rounded capsule with dual neon stroke and specular top highlight.
     - `SERVICE`: Glowing cyan pod with live emerald green status beacon (`●`).
     - `TECHNOLOGY`: Amber crystalline chip with circuit accents.
     - **Connected Focus Mode**: Hovering or selecting any node/link illuminates the neighborhood while gracefully dimming unrelated entities.
   - **Edge Aesthetics & Particle Streams**:
     - `COMMUNICATES_WITH`: Curved arcs (`linkCurvature=0.2`), electric cyan gradient, directional arrows, and high-density animated particle streams (`linkDirectionalParticles=5`).
     - `CONTAINS`: Soft lavender structural lines.
     - `USES`: Amber dashed lines.
     - `EXPOSES`: Emerald dotted lines.
   - **Interactive Edge Clicks**: Clicking ANY edge opens the Inter-Service Communication Drawer with source/target cards and locate buttons.

3. **Robustness & React Bug Fix**:
   - Resolved D3 in-place relationship mutation (`link.source` and `link.target` becoming object references) by introducing `getEntityId()` sanitization across all lookups, keys, and text interpolations, preventing React child rendering crashes.
   - Rebuilt frontend with `npm run build` (100% clean production bundle).

---

## Session 9 — 2026-10-21 (Architecture Extraction Generalization & Project Recovery)

### 📌 Root Cause Investigation
- **User Issue**: Project `API-Validator-main` (`3ad5487d2d504a00b9295fdc89feec78`) had 60 software entities and 59 relationships in other modules, but displayed **0 Systems, 0 Components, 0 Services, 0 Technologies, 0 Calls** in Architecture Intelligence Explorer.
- **Root Cause 1 (Timestamp & Historical Schema)**: The project graph was generated on `2026-09-12` during Phase 1–3 development, before Phase 4 (`ArchitectureParser`) existed. The stored graph JSON contained only Phase 1–3 node types (`PROJECT`, `PACKAGE`, `FILE`, `CLASS`, `FUNCTION`, `DOCUMENT`).
- **Root Cause 2 (Parser Inflexibility)**: `ArchitectureParser` was strictly tailored to hardcoded directory names (`backend`, `frontend`, `api`) and Python service files (`*_service.py`), failing to identify modern full-stack topologies (Supabase edge functions, serverless directories, client gateways, TypeScript/Vite/Tailwind configurations).

### 🛠️ Fixes & Generalizations Delivered
1. **Dynamic Architecture Synthesizer (`queries.ensure_architecture`)**:
   - Added `ensure_architecture(graph)` to `backend/app/graph/queries.py`.
   - If any project graph has 0 `COMPONENT` nodes (legacy imports or projects uploaded with non-standard structures), it dynamically synthesizes the architecture from existing package nodes, code files, and README metadata.
   - Automatically identifies:
     - **SYSTEM**: Top-level project hub with README description.
     - **COMPONENTS**: `Frontend UI` (from Vite/Tailwind/React/src), `Supabase Cloud Platform` (from `supabase/functions`), `Integration Layer` (from `src/integrations`), `Security & Core Library` (from `src/lib`), and `Quality & Test Suite` (from `src/test`). Fallback ensures no project ever has 0 components.
     - **SERVICES**: Discovers edge functions (`supabase/functions/*/index.ts`), API gateways (`client.ts`), and service classes.
     - **TECHNOLOGIES**: Extracted from README badges, package definitions, and configuration files (`vite.config.ts`, `tailwind.config.ts`, `vitest.config.ts`, `tsconfig.json`).
     - **COMMUNICATIONS**: Automatically connects client gateways to edge services, intra-service flows (e.g. `validate_key -> vault`), and inter-component dependencies.
2. **Atomic Store Persistence**:
   - Added `update(graph)` to `GraphStore` / `LocalGraphStore` / `Neo4jGraphStore` in `backend/app/graph/store.py`.
   - Updated FastAPI routes in `backend/app/api/routes.py` (`/architecture`, `/components`, `/technologies`, `/dependencies`) to atomically persist newly synthesized architecture back to disk upon access.
3. **Enhanced Static Architecture Parser (`ArchitectureParser`)**:
   - Updated `backend/artifact_intelligence/architecture_parser.py`:
     - Expanded `FOLDER_COMPONENT_MAP` with `supabase`, `functions`, `integrations`, `lib`, `components`, `hooks`, `pkg`, `modules`, `domain`, `controllers`, `routes`.
     - Added context-aware `src` classification (Frontend UI vs. Application Core based on configs/subdirectories).
     - Added edge function scanner (`**/functions/*/index.ts`), client gateway detection, and TypeScript service scanning.
     - Added config file heuristics for Tailwind, Vite, Vitest, Supabase, and TypeScript.

### 🧪 Verification
- Backend verified:
  - `GET /projects/3ad5487d2d504a00b9295fdc89feec78/architecture` returns 1 System, 5 Components, 4 Services, 10 Technologies, 8 Inter-service calls.
  - Graph file `.data/graphs/graph-1bec166f59f447ccf75edab090327475d62518eaf975733dd822ea1e48fc480e.json` updated on disk to 80 nodes and 105 relationships.
- Frontend visual verified via Chrome subagent:
  - KPI counters show 1 SYSTEM, 5 COMPONENTS, 4 SERVICES, 10 TECHNOLOGIES, 8 INTER-SERVICE CALLS.
  - Interactive Topology Radar canvas renders with live particle traffic and orbital nodes.
  - Component Catalog, Services Directory, and Inter-Service Traffic tabs render correctly.

---

## Session 10 — Phase 5 Test Intelligence

_Date_: 2026-12-12

_Scope_: M1 extraction, M2 persistence, M3 queries, M4 presentation, and sample project integration.

### Implementation

- M1 discovers default pytest filenames and extracts test classes, test definitions,
  source ranges, assertion locations, and file content hashes through static parsing.
- Explicit imports and calls resolve test references to production entities.
  Unknown receivers and fixture-provided calls can remain unmapped.
- M2 stores TEST_FILE, TEST_CLASS, and TEST_CASE nodes with directed
  code → TESTED_BY → test relationships and source provenance.
- M3 exposes project test catalogs and entity queries through
  GET /projects/{project_id}/tests. Requirement queries follow explicit code mappings.
- M4 provides the Tests page using the Requirement Traceability layout, with
  search, mapping filters, a selectable list, source evidence, and graph navigation.
- Expanded the sample to nine test definitions across four files, with seven mapped
  and two unmapped definitions. Parametrization produces ten executable pytest cases.
- Fixed sample authentication dictionary access and password hashing so the sample
  test suite passes.
- Refreshed the existing CloudScale snapshot and demo generator. Architecture
  component file counts now follow owned folders and deduplicate file representations.

### Observed verification

- The sample pytest suite passed all ten executable cases.
- Live Neo4j checks verified evidence persistence, rollback, duplicate rejection,
  and retry after a failed write.
- Chrome verified the running CloudScale catalog, mapped and unmapped filters,
  requirement lookup, source evidence, graph navigation, and responsive layout.
- Frontend build, TypeScript checking, lint, and diff checks passed with existing warnings.

See [Phase 5 acceptance](PHASE_5_ACCEPTANCE.md) for supported analysis patterns,
commands, limitations, and review status.

---

## Session 11 — Phase 6 Documentation Intelligence

_Date_: 2026-12-13

_Scope_: M1 document extraction, M2 graph records, M3 documentation queries, and M4 documentation navigation.

_Record note_: This session date follows the requested diary schedule. The implementation and verification described below were observed on 2026-12-12.

### Implementation

- Added Markdown ATX and Setext headings, relative source-file links, basic
  reStructuredText sections, and Python docstrings.
- Documents and sections retain source paths, ranges, content hashes, and previews.
  Duplicate anchor collisions are resolved deterministically.
- Exact references generate REFERENCES and DOCUMENTED_BY edges. Source docstrings
  produce DESCRIBES edges. Ambiguous and unresolved references are recorded.
- Class and file documentation queries follow bounded ownership. Requirement queries
  follow explicit implementation mappings. The API includes entity filters and pagination.
- Added the Docs page using the shared list-and-detail layout, with search,
  entity filters, source previews, error feedback, and graph navigation.
- Refreshed CloudScale documentation in place and added an authentication guide
  with explicit source references.

### Observed verification and Git

- The complete backend regression passed all 148 tests with zero skips against
  disposable Neo4j Community 5.26.0.
- Live storage checks verified documentation rollback, duplicate import rejection,
  and evidence retrieval after restarting the application.
- Chrome verified the running CloudScale Docs and Tests views, requirement filters,
  source previews, graph navigation, and mobile layout.
- Frontend build, TypeScript checking, lint, and diff checks passed with existing warnings.
- Pushed checkpoint e39df39 before closeout, implementation commit 4efe7b2, and
  diary formatting commit 61b09ba to origin/main.

See [Phase 6 acceptance](PHASE_6_ACCEPTANCE.md) for supported formats and review
status. Semantic retrieval remains Phase 7 work.

---

## Session 12 — Phase 7 GraphRAG and AI Search

_Date_: 2026-12-13

### Implementation

- Replaced predefined Ask AI responses with project-scoped retrieval of
  requirement mappings, implementation paths, tests, and documentation.
  Answers cite stored graph evidence and source locations.
- Added local Ollama and hosted OpenAI generation. The default local model is
  `qwen2.5:3b`. The default hosted model is `gpt-6-luna` with reasoning effort
  set to `none`. Added configuration to the example environment file.
- Added Keyword search and AI search to Docs. Both rank the selected scope
  before pagination. AI search uses embeddings from the configured provider,
  reuses section vectors by content during the backend session, and falls back
  to keyword results when the provider is unavailable.
- Put stable instructions and evidence before each OpenAI question. For GPT-6
  Luna, the evidence ends with an explicit cache breakpoint. The answer panel
  shows the token usage and cache counts returned by OpenAI.

### Observed verification

- After adding semantic Docs search, the full backend suite passed 154 tests
  with zero skips against disposable Neo4j Community 5.26.0.
- After adding prompt caching, the backend suite passed 138 tests with 17
  Neo4j checks skipped. Provider contract tests verified request formats,
  stable prompt prefixes, and cache usage reporting without paid requests.
- Frontend build, lint, and diff checks passed. Live browser interaction,
  model generation, embedding quality, and measured cache savings are pending.

See the [Phase 7 development guide](GRAPHTRACE_CODEX_DEVELOPMENT_GUIDE.md#8-phase-7--graphrag-optional-llm-layer)
for provider configuration and verification details.

---

## Session 13 — Pre–Phase 8 hardening and Ask AI redesign

_Date_: 2026-12-13

- Established the H0 baseline with the pinned CloudScale fixture. Added
  pre-parser path exclusions, a killable parser worker, analysis diagnostics,
  and durable background jobs with cancellation and idempotent submission.
- Added pooled provider requests, persistent embeddings, bounded graph
  previews, cheaper project summaries, source excerpts, scoped search,
  mapping review, backup and restore, and evidence reports.
- Verified hosted OpenAI with synthetic data. GPT-6 Luna answered both
  versions of the test question and reused 4,208 input tokens on the second
  request. OpenAI embeddings ranked the expected documentation first.
- Added project overview questions to Ask AI, reduced the overview evidence
  sent to the model, and moved the detailed evidence behind a disclosure.
  Reworked the screen into a chat layout with a bottom composer and visible
  earlier turns.
- The disposable Neo4j regression passed 172 tests with zero skips during
  hardening. Later focused overview checks and frontend tests, lint, and
  build passed. The running Vite route served the chat assets. Browser
  interaction and live Ollama verification remain open.

The [implementation report](HARDENING_IMPLEMENTATION_REPORT.md) records all
51 items. The [acceptance record](HARDENING_ACCEPTANCE.md) has the commands,
measurements, and remaining gates. Phase 8 remains deferred.

---

## Session 14 — Documentation search and retrieval improvements

_Date_: 2026-12-13

### Implementation

- Improved default keyword search to find terms in any order across the
  section title, path, and text. Queries preserve the project and entity
  scope, apply ranking before pagination, and browse the scope when empty.
- Added hybrid semantic ranking over overlapping passages. The ranker combines
  statement similarity and query-term coverage while preserving literal
  matches. It reuses cached embeddings and falls back to keyword search if the
  provider is unavailable.
- Returned the best matching excerpt with source lines where available. The
  API keeps retrieval matches separate from stored graph paths and provenance.
- Reworked Docs around the Tests list-and-detail layout. The page clears
  stale results, supports keyboard selection, and shows the matching passage,
  the full section, and linked graph evidence.

### Observed verification

- All 178 backend tests passed with zero skips against disposable Neo4j
  Community 5.26.0. The checked-in CloudScale sample verified requirement and
  code-entity scopes on local storage and Neo4j. The semantic sample test used
  controlled vectors to verify the scoped inputs and exclude unrelated sections.
- A live OpenAI `text-embedding-3-small` request on synthetic documentation
  ranked the answer ahead of a section that repeated the question and returned
  the matching source lines. An unrelated section was excluded.
- Frontend tests, lint, production build, and `git diff --check` passed. The
  Vite and FastAPI HTTP smoke verified scoped results and provider fallback.
- Browser and desktop controls remained unavailable. Visual review and live
  semantic verification on the checked-in sample remain open.

See the [Documentation search acceptance record](PHASE_6_ACCEPTANCE.md#documentation-search-and-ui-follow-up)
for ranking behavior, commands, and remaining checks.

---

## Session 15 — Pre–Phase 8 checkpoint, Change Impact trial and repository cleanup

_Date_: 2026-12-15

### Pre–Phase 8 closeout

- Fixed duplicate dashboard entries for identical ZIP uploads. Ask AI now restores the current project's conversation when returning from evidence in the same tab and can save the full response with citations.
- Unified the dashboard and header upload dialogs. Headless Chrome verified status retry after a temporary failure, closing and reloading during analysis, cancellation, resubmission, and background publication. The owner confirmed the upload issue was resolved and accepted the reviewed AI responses and traceability.
- Pushed the hardening checkpoint `e5b57c3` to `origin/main`. The checkpoint records 184 passing backend tests with zero skips on disposable Neo4j. The owner approved Phase 8 entry for trusted local use with exceptions for live Ollama, broader labeled retrieval evaluation, clean setup verification, and comparable performance and memory measurements. [Readiness audit](PRE_PHASE_8_READINESS_AUDIT.md)

### Change Impact trial and rollback

- Built a local Python revision comparison API and a Change Impact dashboard. Chrome compared two revisions of the CloudScale sample and followed the changed login function to its requirement, tests, and documentation. The trial's backend regression passed 187 tests with zero skips.
- At the owner's request, removed both Phase 8 slices, their tests, and their acceptance document. Verified that the working tree matched `e5b57c3` after rollback. GitHub holds the pre–Phase 8 implementation.

### Repository cleanup

- Removed five unused Vite starter files and replaced the incomplete README tree with a directory map and documentation guide. Verified all 27 local links in the new guide. [Project map](../README.md#project-structure)
- After cleanup, both frontend tests, lint, the production build, and `git diff --check` passed. The cleanup and this diary entry are local working-tree changes.

---

## Session 16 — M4 integration and next-session fixes

_Date_: 2026-12-21

- Merged the reviewed M4 frontend into `main` at `d23d644`. The integration record reports 33 passing frontend unit tests, 23 passing demo browser tests, a connected disposable-backend smoke test, lint and production build.
- The normal build uses the live API. CloudScale is an explicit demo mode. Change Impact is a frontend preview pending the Phase 8 backend implementation.

### Next session — Open issues

1. Improve AI Assistant retrieval and natural-language intent handling. The owner's project-wide question about implemented modules returned ambiguous matches for unrelated symbols named `project`. Verify grounded project overview answers and preserve precise entity disambiguation.
2. Open Code Editor at the proper project, file and available source line when a source-code action is selected from graph evidence. Show a clear unavailable-source state when neither retained source nor an excerpt exists.
3. Fix the local draft workflow. Reopen a modified file when reviewing changes, navigate Previous and Next Change across modified files, and expose a clear revert action. Avoid reverting unrelated drafts. The owner observed the editor selecting `AGENTS.md` instead of the changed file.
4. Provide one supported Windows command for the live browser smoke test using the existing disposable-backend harness. Cover ZIP upload, actual source lookup and cleanup with demo mode disabled. Replace the README's pasted Python wrapper with the supported command.
5. Preserve the selected Change Impact requirement when another code entity is selected or its graph reloads. Only reset the requirement when the project changes or the selected requirement is no longer available.

These five items are pending investigation and verification. The owner deferred implementation to the next session.

### Follow-up — Implementation ready for review

- Project-inventory questions now retrieve the matching stored project entities instead of treating generic project wording as a code symbol. Inventory counts disclose omitted entries. The browser smoke imported GraphTrace's Git HEAD and verified the exact reported question through AI Assistant using real graph evidence. Live hosted generation was not exercised.
- The graph source inspector provides an Open in Code Editor action for entities with a source path. The editor opens the qualified file and source line, and a retained excerpt is clearly identified as read only.
- Opening the editor with saved drafts selects a modified file by default. Review Diff selects a changed file, Previous/Next Change can move between modified files, and Revert file clears the selected draft. Chrome verified these actions on two sample files.
- Change Impact retains its selected requirement when the code entity changes. The connected browser test verified the requirement selection before and after switching entities.
- The supported command is `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome 'C:/Program Files/Google/Chrome/Application/chrome.exe'`. Add `--self-check` to include GraphTrace itself. The runner uses temporary storage and explicitly disables demo mode.
- Verification passed 187 backend tests on disposable Neo4j with zero skips, 33 frontend unit tests, all 23 demo E2E tests, the connected smoke with ten project routes and deletion cleanup, frontend lint and build, and `git diff --check`. Human review remains open.

### Phase 8 — Stored graph impact, first implementation

- Added the read-only project-scoped impact API for selected entities and requirements.
  Dependent traversal, explicit ownership, and implementation mapping are bounded
  and preserve the original edge evidence. Linked tests, requirements and
  documentation are categorized separately.
- Connected the live Change Impact workspace to the API. Result tables and JSON
  exports expose evidence paths. Depth changes, loading, unavailable analysis
  and retry are handled explicitly. Editor draft analysis remains a local preview.
- Four focused backend tests passed. The full disposable Neo4j regression passed
  191 tests with zero skips, and 34 frontend unit tests passed. The live browser
  smoke verified the actual CloudScale sample, linked login tests, exclusion of
  unrelated tests, original edge paths, error recovery and requirement selection.
- All 23 demo browser tests passed on the final serial run. Frontend lint,
  production build and diff checks passed. One earlier parallel editor-loading
  timeout passed when rerun in isolation.
- This slice is ready for owner review. Revision comparison, stale-link analysis,
  incremental updates and impact-specific AI reasoning remain open.
  See [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md).

### Phase 8 — Stored revision comparison

- Added full-file, Python syntax, documentation section and recognized SRS
  block fingerprints during static parsing, and a read-only two-snapshot
  comparison endpoint. Qualified identities, unique move/rename candidates,
  ambiguous matches and unavailable evidence have explicit statuses.
- Connected the Snapshot Comparison workspace to the backend with counts,
  filtering, paging, original/current graph links and back navigation. Both
  stored projects remain independent.
- The final backend regression passed 196 tests with zero skips, including
  actual parsed comparisons on temporary local storage and disposable Neo4j.
  All 34 frontend unit tests, lint and production build passed. The connected
  Chrome test uploaded a modified CloudScale revision and verified the
  comparison, retry, pagination, navigation and mobile width.
- All 23 demo browser regression tests passed.
- Stale-link review, incremental updates and impact-specific AI reasoning
  remain open. See [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md).

---

## Session 17 — Phase 8 relationship and revision impact review

_Date_: 2026-12-22

- Added read-only review of historical and current dependency and
  traceability links, with explicit stale-candidate, review-required,
  retained, added, ambiguous and not-evaluated statuses. Each side preserves
  its original edge direction and source provenance.
- Added separate baseline/current impact reports for selected changed
  artifacts, including potential dependents, tests, requirements and
  documentation. The UI exposes the original graph paths, bounded depth,
  filters, retry, pagination and back navigation.
- The final backend regression passed 199 tests with zero skips on the
  disposable Neo4j harness, including real parsed comparison tests on both
  stores. All 34 frontend unit tests, lint and production build passed.
  The live Chrome sample confirmed that removal of a direct test link can
  coexist with a valid alternate class-level impact path.
- All 23 demo browser tests and the final diff check passed.
- The implementation is ready for owner review. Revision-aware link
  resolution, incremental updates and impact-specific risk/AI reasoning
  remain open. See [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md).

### Small follow-up

- Added an Export impact JSON action for the current revision review.
  The connected Chrome test verified that the download preserves both
  complete snapshot reports and original graph evidence, with export disabled
  when analysis is unavailable. All 34 frontend unit tests, lint, build
  and the diff check passed.
- The owner deferred Git-based revision comparison and optional read-only
  GitHub integration to the next session. Implementation has not started.

---

## Session 18 — Local Git revision integration

_Date_: 2026-12-22

- Added configured local repository admission, Git history inspection and
  exact commit snapshot imports through the existing static parser and
  storage pipeline. Git metadata records commit IDs and baseline evidence.
- Added Local Git to the import dialog and a Git file-change table in
  Snapshot Comparison. Git rename candidates can match edited, relocated
  artifacts while preserving their original graph IDs and evidence.
- Kept excluded paths out of the imported source and Git change table,
  reporting omitted change counts. The ignored local environment is
  configured to admit the current GraphTrace repository only.
- Verification passed 201 backend tests with zero skips on the disposable
  Neo4j harness, 34 frontend unit tests, all 23 demo browser tests, the
  actual connected Git/CloudScale smoke, frontend lint/build and diff
  checks. The implementation is ready for owner review.
- The next stage will extend the local workflow to optional read-only
  GitHub access. Incremental updates remain open.

### Folder selection refinement

- Replaced typed Git paths with a folder-browse control matching the ZIP
  import workflow and a discovered repository list. The selected native
  folder is admitted for the running local backend; selecting it loads
  commit history. Cancellation leaves admission unchanged.
- Final backend regression passed 203 tests with zero skips; frontend
  unit tests, lint and build passed. The connected Chrome rerun passed
  actual Git import and comparison with the desktop folder choice simulated
  at its boundary. Tk initialization was verified on a backend worker.
  Visual native-dialog review is still pending.

### Git editor source retention

- Resolved the missing editor source for Git snapshots. Imports retain the
  committed archive in local backend storage and the editor loads complete
  text verified against the graph's file hashes. Older imports recover from
  the original commit, with a reconnect-folder action when necessary.
- The disposable Neo4j regression passed 203 tests with zero skips. Frontend
  tests (34), lint and build passed. The connected Chrome smoke verified both
  committed file revisions in the editor and the existing ZIP and revision
  workflows. The owner's screenshot project was unavailable from the local
  API, so direct owner-snapshot verification remains pending.

### Read-only GitHub ingestion

- Added the GitHub URL source within the Git import workflow and optional
  fine-grained read-only token configuration. Local and remote revision
  imports now use the same parser, graph storage, immutable committed
  source retrieval and baseline comparison. GitHub repository downloads
  use a shallow clone without checkout in backend-local storage.
- The owner approved live access to a small public repository. The
  connected Chrome workflow imported two revisions of `pypa/sampleproject`,
  checked source retrieval in the editor and verified the Git comparison.
  The full disposable Neo4j regression passed 205 tests with zero skips,
  and all 34 frontend unit tests, lint and build passed. Private token
  acceptance remains NOT_RUN. The GitHub slice is ready for owner review.

### Session 18 closeout

- The final connected browser rerun verified GitHub import, source editor
  access to `src/sample/__init__.py`, comparison from commit `8603eaf898a2`
  to `621e4974ca25`, and the 390-pixel mobile layout. Existing ZIP and
  local Git workflows passed in the same run. Final lint, production build
  and diff checks passed.
- Local Git and read-only GitHub integration are ready for owner review.
  Private GitHub authentication and native-dialog interaction still need
  owner verification. Backend-owned draft analysis, durable Git analysis
  jobs, incremental graph updates and revision-aware link resolution are
  the next Phase 8 implementation work.
- See [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md) for the verification
  commands, results and limitations.

---

## Session 19 — Repository cache manager

_Date_: 2026-12-23

- Added GitHub history storage management to the Projects page, including
  per-repository file-byte usage, total usage, confirmation-based clearing
  and a configurable 512 MiB retained history quota. Over-limit downloads
  preserve previous caches; analyzed snapshot archives remain separate.
- The disposable Neo4j regression passed 206 tests with zero skips. All
  34 frontend unit tests, lint, build and diff checks passed. The corrected
  connected Chrome run cleared 171853 bytes of `pypa/sampleproject` history
  and verified both imported graphs, committed editor source and unchanged
  revision comparison. Inventory failure/retry, cancellation and mobile
  width were also checked.
- Ready for owner review. Temporary download space is outside the retained
  cache quota. See [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md).

---

## Session 20 — Phase 8 completion implementation

_Date_: 2026-12-23

- Added deterministic impact review-priority assessments and AI explanations
  grounded in computed graph paths. The configured OpenAI provider returned
  two validated claims in a small synthetic live check.
- Added verified backend draft analysis, immutable revised-snapshot
  publication, retained source for all new repository snapshots, and
  conservative carry-forward of unchanged manual requirement mappings.
  Edited Python files are parsed for preview; full publication refreshes
  the complete graph. Added explicit partial-extraction handling.
- Added persistent versioned relationship decisions keyed by snapshot
  evidence and durable queued imports for local Git and GitHub. Preserved
  the earlier repository cache manager and source isolation.
- Final disposable Neo4j regression passed 210 backend tests with zero
  skips. All 34 frontend unit tests, 23 demo browser tests, lint, build and
  diff checks passed.
  The final connected Chrome rerun passed draft publication, editor source,
  risk, review decisions, queued Git imports, public GitHub comparison and
  cache clearing. Actual static analysis of the checked-in GraphTrace
  commit produced 2442 nodes and 3484 relationships; the bounded impact
  report returned six evidence-backed candidates.
- Core final-phase functionality is ready for owner review. Limitations on
  incremental parser optimization, symbol-level support and pending owner
  checks are recorded in [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md).

### Session 20 closeout

- Consolidated the Session 19 cache manager and Session 20 Phase 8 work
  into the main-branch integration checkpoint. The acceptance record
  includes the final regression commands, live browser and provider results,
  and remaining owner-review checks.

## Session 21 — Phase 8 JavaScript and TypeScript comparison

_Date_: 2026-12-24

- Added static JS, TS, JSX and TSX declaration extraction and versioned
  revision fingerprints using the existing trusted TypeScript compiler.
  Added source ranges and retained project-scoped references.
- Enabled symbol-level editor draft review and immutable revision publication
  for those formats. Malformed syntax and ambiguous declarations retain
  explicit unavailable or partial evidence, and missing compiler support
  falls back to basic structural extraction.
- Nine focused backend tests passed. Disposable Neo4j regression passed all
  214 backend tests with zero skips. All 34 frontend unit tests, lint and
  production build passed. Connected Chrome verified actual TypeScript import,
  editor source, draft analysis and revised-snapshot publication.
- The implementation is ready for owner review. Full incremental parser
  optimization and unsupported JS/TS declaration and dependency analysis
  remain recorded limitations. See [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md).

## Session 22 — Phase 8 dependency resolution and baseline evaluation

_Date_: 2026-12-24

- Added source-located relative ESM import and call edges using the trusted
  TypeScript compiler's symbol binding, restricted to admitted repository
  files. Named/default/namespace aliases, re-exports and uniquely resolved
  methods can participate in backend change impact. Unsupported or ambiguous
  dependencies remain partial or not evaluated.
- Verified two real TypeScript revisions with gained and lost call edges,
  original baseline evidence, and connected Chrome caller impact and revised
  snapshot publication. The browser self-check analyzed the checked-in
  GraphTrace repository and displayed its module inventory.
- Disposable Neo4j regression passed 216 backend tests, zero skipped. All
  34 frontend unit tests, lint and diff checks passed.
- Implemented the documented P8.7 baseline evaluation on the pinned
  CloudScale sample. The graph method found four of six labeled relevant
  artifacts with zero false positives among eight labeled unrelated targets;
  unresolved targets and the traversal bound are disclosed.
- Edited-file preview and full revision import agreed on the modified login
  function. Six historical login links required review, and the unrelated
  order test retained its unchanged status. Measurements and remaining
  limitations are in [Phase 8 acceptance](PHASE_8_ACCEPTANCE.md).

### Session 22 closeout and remaining scope

- Reconciled the original specification, module roadmap, hardening plan and
  acceptance records with the current implementation. Created the consolidated
  [project closeout plan](PROJECT_CLOSEOUT_PLAN.md) with five confirmed
  remaining implementation items, their ownership, acceptance criteria and
  execution order.
- The checkpoint includes Sessions 21 and 22, the Phase 8 evaluation runner,
  connected browser regression and closeout plan. The remaining implementation
  and final owner acceptance are tracked in the plan. PDF ingestion, additional
  languages, additional test frameworks, Ollama and multi-user operation remain
  deferred extensions.

## Session 23 — C5 GitHub Actions dependency installation order

_Date_: 2026-12-24

- Fixed the CI dependency order in `.github/workflows/hardening-checks.yml` by
  moving the pinned frontend `npm ci` step ahead of backend pytest. The backend
  JavaScript/TypeScript parser uses the installed TypeScript compiler.
- Reproduced the incorrect order with a pre-change assertion and verified the
  corrected order. A clean offline install in disposable storage installed 138
  packages and the trusted parser successfully extracted a TypeScript function.
- The existing Python environment passed `pip check`. Disposable Neo4j
  regression passed 216 tests with zero skips; all 34 frontend unit tests, lint,
  build and diff checks passed.
- C5 is READY_FOR_REVIEW. Hosted GitHub Actions execution and clean Python
  installation remain NOT_RUN. Verification commands and results are recorded
  in the [project closeout plan](PROJECT_CLOSEOUT_PLAN.md#c5-implementation-verification--session-23-2026-12-24).

## Session 24 — C1 Python dependency and inheritance extraction

_Date_: 2026-12-24

- Replaced Python regex declaration inventory with AST-derived named classes,
  functions and methods, retaining established qualified references. Added
  repository-local import, call and inheritance edges with original source
  ranges and conservative resolution, including aliases, re-exports, relative
  imports, typed/constructed receivers and known multiple inheritance ordering.
- Added real-import dependency and revision tests for local and Neo4j storage,
  lexical shadowing, duplicate and overwritten bindings, malformed input and
  negative controls. Unresolved runtime behavior remains partial.
- The connected browser exposed two representations of the same source test
  in impact reports. The corrected behavior retains both graph representations
  and counts the TEST_CASE once when it has an actual impact path. The final
  browser self-check passed Python caller evidence, revision impact, source
  navigation, draft publication and the checked-in GraphTrace repository.
- The pinned CloudScale re-evaluation returned 317 nodes and 645 relationships.
  Four of six labeled relevant targets were found, with zero false positives
  among eight labeled negatives. The untyped authentication controller receiver
  and architecture prose without an exact file-qualified reference remain two
  disclosed misses. Nine historical login links required review, and the
  unrelated order test remained unchanged.
- The final disposable Neo4j regression passed 220 backend tests with zero
  skips. All 34 frontend unit tests, lint, build and diff checks passed.
  C1 is READY_FOR_REVIEW within the completed static-analysis scope.
- C1 commands, measurements, acceptance and limitations are recorded in the
  [project closeout plan](PROJECT_CLOSEOUT_PLAN.md#c1-implementation-verification--session-24-2026-12-24).

## Session 25 - C3 HTTP route evidence and change impact

2026-12-24

- Added static FastAPI and Express registration extraction using the Python and
  TypeScript parsers. Imported application code stays inert. Separate method and
  composed path identities retain handler and registration evidence.
- Added API endpoint storage, requirement context, revision comparison and
  historical link review. Change Impact filters affected APIs and links each
  decorator to its source. Architecture links exposed routes to the editor.
- Verified the shared-handler edit on local and disposable Neo4j storage.
  GET and DELETE were affected, the health route was excluded and a changed
  prefix produced added and removed registrations. The disposable regression
  passed 225 backend tests. All 34 frontend tests, lint and build passed.
- See the [C3 verification record](PROJECT_CLOSEOUT_PLAN.md#c3-implementation-and-verification)
  for browser evidence and supported static patterns. C2 and C4 remain open.

## Session 26 — C2 hybrid retrieval and OpenAI upgrade

2026-12-24

- Added source evidence for code, requirements, architecture, tests and
  documentation questions. Caller and dependency explanations use actual
  directed paths. The Ask AI source panel displays the stored edge names.
- Preserved deterministic evidence and project-scoped caching. A live synthetic
  paraphrase exposed an overly restrictive similarity cutoff. Retesting
  recovered the expected payment routine and excluded satellite telemetry.
- Switched OpenAI generation to GPT-6.1 Terra at low reasoning effort and
  retained explicit prompt caching. Local secrets stay in the ignored environment.
- Disposable backend regression passed 235 tests, zero skips. Frontend tests
  passed 34 cases. Build, lint and Chrome checks passed. See the
  [C2 record](PROJECT_CLOSEOUT_PLAN.md#c2-verification--session-26).
  C4 and human review remain open.

### Session 26 follow-up: project summaries and architecture questions

Reproduced the module, technology, implementation and architecture follow-up
questions. Ask AI now prioritizes root documentation, supplies retained symbol
evidence and keeps the prior inventory topic for a scoped architecture recheck.
The local snapshot check found the Neo4j store and writer. Synthetic live
generation distinguished source use from a README-only label. The final
disposable regression passed 237 backend tests. Frontend checks passed 34
tests, lint, build and the connected Chrome workflow. See the C2 verification
record for the temporary runner cleanup issue and evidence limits.

### Session 26 follow-up: conversational questions

Ask AI now interprets informal phrasing before matching entities. A single
optional provider rewrite can suggest a retrieval action after a miss.
Short follow-ups use the preceding project topic or qualified symbol. Tested
direct call direction, unsupported questions, missing references, offline
fallback and a live synthetic Hinglish request. The final regression passed
255 backend tests, 34 frontend tests and connected Chrome. See the
[conversational checks](PROJECT_CLOSEOUT_PLAN.md#conversational-ask-ai-verification)
for provider limits and verification details.

## Session 27 - C4.1 independent rebuild baseline

Compared a published draft with a cold parse in a separate workspace. The
oracle caught a root-name mismatch that affected architecture. Stale caller
links, changed source ranges, missing edges, moved files, duplicate publication
and prior snapshot contents are covered. Four local tests passed. After
registering the disposable fixture, the combined local/Neo4j draft and revision
suite passed 14 tests. C4 remains open. See the [closeout record](PROJECT_CLOSEOUT_PLAN.md#c41---cold-rebuild-comparison-baseline).

## Session 28 - C4.2 verified reuse across published snapshots

2026-12-27

- Added per-snapshot symbols, definition fingerprints, pytest discovery and
  docstring reuse for unchanged Python files in the approved built-in parser.
  Retained source and facts publish together. Every revision recomputes
  project-wide links and preserves historical identities and evidence.
- The real draft and Git baselines matched independent cold builds in the
  local and disposable Neo4j stores. The full backend run passed 264 cases
  with no skips. Connected Chrome verified draft, Git and source workflows.
- On the pinned sample, 13 of 14 Python files reused all eligible passes.
  The three-pair median for the parser was 0.8284 seconds cold and 0.6058
  seconds warm. These are parser measurements only. See the
  [C4.2 record](PROJECT_CLOSEOUT_PLAN.md#c42---verified-local-extraction-reuse)
  for commands, failed checks, resource data and scope. Owner review is open.

## Session 29 - Connected acceptance, 2026-12-27

Local regression passed. The guarded disposable Neo4j workflow described in
C4.2 ran 264 backend tests with zero skips in 121.21 seconds, one Starlette
deprecation warning. Frontend npm test passed 34 cases. Lint and build passed
with the existing chunk-size warning. The C4.2 Chrome command with --self-check
passed ten routes, caller follow-ups, route impact, immutable revisions and
the pinned sample. Native desktop folder selection was simulated. Clean CI,
private GitHub access and owner review remain unverified.

## Session 30 - Parser budget and interrupted publication

Windows worker probe: 160 MiB allocation refused under a 128 MiB Job Object.
The normal default is 1024 MiB. Linux RLIMIT_AS and session cleanup NOT_RUN.
An unfinished publishing job now reclaims only its own named temporary files.
Startup tests preserve completed graphs, retained source and unrelated files.
Both new initial probes failed before implementation.
`backend/venv/Scripts/python.exe -m pytest backend/tests/test_worker_limits.py backend/tests/test_hardening.py backend/tests/test_draft_impact.py backend/tests/test_git_integration.py backend/tests/test_api.py -q --tb=short`
passed 59 cases, four skipped, one dependency warning. Full regression and
physical host interruption NOT_RUN for this batch. Legacy anonymous temporary
files cannot be safely assigned to a job. Owner review pending.

## Session 31 - Linux parser address space and Node 24

The owner reproduced missing TypeScript evidence under Linux RLIMIT_AS at
1024 MiB. The default is now 2048 MiB on Linux and 1024 MiB elsewhere.
Explicit settings and stricter inherited limits still apply. The new ZIP
import test requires both functions and the cross-file run -> validate CALLS
edge. The Linux settings assertion initially failed (1024 instead of 2048).
`backend/venv/Scripts/python.exe -m pytest backend/tests/test_worker_limits.py backend/tests/test_javascript_dependencies.py backend/tests/test_draft_impact.py -q --tb=short` passed 9 cases on Windows with Node 24.19.0, one Neo4j
case skipped and one dependency warning. git diff --check passed. Ubuntu
Node 24 execution and full regression NOT_RUN for this change. The existing
Ubuntu workflow runs the new test through backend/tests after npm ci.

## Session 32 - 2026-12-27 - Provider and storage limits

Total HTTP deadlines and disconnect cancellation cover generation and embeddings.
Added SQLite reclamation, corruption handling and cross-process invalidation,
plus a retained ZIP quota. Initial checks exposed slow streams, invalid vectors,
stale writes and missing quota enforcement. Chrome exposed a parser wrapper
that dropped worker settings. Forwarding those settings restored the smoke run.

- scripts/run_disposable_neo4j_tests.ps1 with temporary Neo4j 5.26.0 and JDK 21
  (in-memory backend path and guarded process cleanup adaptation) passed 277
  backend tests with one Starlette deprecation warning.
- backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check passed ten routes and connected source, revision, evidence and deletion checks.
- After the full run, repeated index damage reproduced a discard failure.
  Handled that case and removed the delay on quick provider responses.
  backend/venv/Scripts/python.exe -m pytest backend/tests/test_closeout_limits.py backend/tests/test_hardening.py backend/tests/test_documentation_intelligence.py backend/tests/test_graph_retrieval.py backend/tests/test_retrieval_evaluation.py -q --tb=short
  passed 81 with two skips outside the disposable runner. git diff --check passed.
  Full suite and Chrome repeat after these two refinements, Ubuntu Node 24,
  hosted cancellation and private repository acceptance NOT_RUN. Pending review.

## Session 33 - 2026-12-28 - Ask AI workflow tracing and change impact

**Status — READY_FOR_REVIEW for the ZIP workflow.** The broader
[AI Intelligence Enhancement milestone](AI_INTELLIGENCE_ENHANCEMENT.md)
remains in progress. Its [acceptance record](AI_INTELLIGENCE_ENHANCEMENT.md#upload-workflow-checks)
lists the commands, environments and remaining checks.

### What changed

- The initial offline replay exposed two symbol-selection errors. Ask AI
  treated `graph` as the upload subject and lost the handler on the next turn.
  Pasted numbering also interfered with technology lookup.
- The pinned source audit located five of eight expected links initially.
  Resolving FastAPI factory mounts raised that to seven. Following a unique
  lifespan-bound service through request state located the eighth. Ambiguous
  assignments stay unresolved. Reanalyze previously imported snapshots.
- The direct ZIP question now follows `POST /projects/analyze`. A queued
  request follows `POST /analysis-jobs`. The answer distinguishes submission
  text, the worker's stored calls and the conditional save operation.
- The change-impact follow-up retains the selected handler. The direct route
  yielded five test candidates from literal HTTP requests and zero mapped
  tests. A fresh conversation leaves both plausible handlers available.
- Ask AI now previews the implementation path, opens the editor at a cited
  line and preserves the chat on return. Technology follow-ups, collapsed
  excerpts and transcript scrolling were checked in the same browser run.

### Observed verification

The local nine-case replay made zero provider calls. Stored multi-hop paths
passed direction checks and generated citation IDs were present in evidence.
The disposable Neo4j run passed 291 backend tests with one dependency warning.
All 34 frontend tests passed. Lint, production build, connected Chrome self-check
and `git diff --check` passed. The build reported a bundle-size warning.

The next acceptance task is an independent repository with different route,
worker and storage names. Hosted generation, runtime coverage, graph playback
and final human acceptance remain unverified.

## Session 34 - 2026-12-28 - ZIP workflow verification

The renamed fixture initially selected the batch handler. A method mismatch
also resolved, and clipped excerpts overstated their line ranges. Retrieval
now respects the requested method and symbol, checks reachable archive readers,
and asks for clarification when handlers tie. Selecting a candidate drafts a
qualified question for review. Comments and string examples are excluded from
call detection. Truncated excerpts cite complete lines.

### Local checks

- `backend/venv/Scripts/python.exe -m pytest backend/tests/test_workflow_portability.py -q --tb=short`
  covered competing routes, explicit misses, source integrity and offline replay.
  The [replay instructions](AI_INTELLIGENCE_ENHANCEMENT.md#replaying-the-zip-workflow-on-another-project)
  describe the labels. All 12 checks passed on the pinned GraphTrace archive
  with zero provider calls. The five observed test suggestions need relevance review.
- `backend/venv/Scripts/python.exe -m scripts.assistant_baseline` ran nine
  offline cases. The ZIP traces and scoped impact returned grounded results.
- The disposable Neo4j launcher timed out before identifying its listener.
  After checking the loopback port, Java process, temporary JRE and database
  directory, the test block from `scripts/run_disposable_neo4j_tests.ps1` ran
  `backend/venv/Scripts/python.exe -m pytest backend/tests -q -rs -p no:cacheprovider`
  against that disposable instance. 301 passed with one deprecation warning.
- `npm --prefix frontend test` passed 34 tests. `npm --prefix frontend run lint`
  and `npm --prefix frontend run build` passed with a build chunk warning.
- `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check`
  timed out on editor draft navigation once. The retry passed, including
  keyboard clarification, source navigation, trace and impact. The intermittent
  editor timeout remains unexplained.

Independent repository acceptance is deferred by request. Human review and
hosted generation remain open.

The owner will place an independent source ZIP in the repository root for the
next session. Inspect it as untrusted input and record its digest and expected
workflow before replay. Its code and tests must remain unexecuted. Keep the
archive out of Git pending inspection for secrets and unrelated content.

## Session 35 - Independent replay and Ask AI history

Plombery returned insufficient evidence for ZIP upload. The independent
FastAPI module passed 12/12 checks after correcting archive root handling.
The focused workflow suite passed 11 tests. Full repository review remains open.

Ask AI now restores earlier chats within the project and browser tab. Users
can search, rename, reopen and delete chats. Interrupted follow-ups retain
the last subject and ambiguous answers clear it.

Frontend tests passed 37/37. The build passed with a bundle size warning.
Lint reported a state update warning in the storage error handler. Browser
verification of history is pending.

## Session 36 - Assistant history, source checks and onboarding

Editing or regenerating a turn saves the original conversation and uses only
the preceding turns for the new answer. Reopening a longer transcript now
assigns the next ID from that transcript. Answers and excerpts can be copied.
Retained excerpts link to the editor.

Generated claims with explicit uppercase HTTP methods and paths now require
matching text in their cited names, references or excerpts. This checks literal
references. A reviewer still needs to judge whether the evidence supports the
surrounding explanation. Simple inventory counts use the indexed total.
“Where should I start reading?” suggests up to four distinct files with
retained excerpts. Both strategies run locally.

- Run backend/venv/Scripts/python.exe -m pytest backend/tests/test_retrieval_evaluation.py backend/tests/test_graph_retrieval.py backend/tests/test_change_impact.py backend/tests/test_workflow_portability.py -q -x --tb=short
  for the focused regression. 66 passed with one dependency warning.
- npm.cmd --prefix frontend test passed 37 tests. npm.cmd --prefix frontend run lint
  passed. npm.cmd --prefix frontend run build passed with a chunk size warning.
- backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check
  passed against the local backend in Chrome. History reload, rename, search,
  branch preservation, copying, mobile fit, Escape focus and selective deletion
  passed. Earlier runs timed out on inventory and impact screens. One run
  found two revision chats matching the deletion selector. The final check
  targets the specific revision and verifies the other survives.
- Live hosted inference, full independent repository review and owner acceptance remain open.

### Direct call lookups

Simple caller and callee questions now render stored CALLS edges in source
order with one citation per result. Questions requesting reasons still use
the explanation route. The regression detected an inference attempt before
the change. The Session 36 focused pytest command passed 68 tests after the
change with one dependency warning. Browser verification of this addition
and live generation remain open.

The connected Chrome self-check passed with explicit caller and callee
answers, citation counts and subject reversal. The subsequent "What does
AuthService.login call?" shortcut initially attempted inference. After extending
the local matcher the focused suite passed 69 tests with one dependency
warning. The final shortcut was verified through the API only.

### Offline benchmark scoring

The pinned assistant_baseline replay at 4f2ef96 with local backend edits
returned eight resolved cases and one clarification (Q5). Four produced
claims, four needed a provider key and the clarification withheld an answer.
Zero provider calls and zero invalid checked paths or citation IDs were
observed. The score distinguishes retrieval from answer availability.
The new scorer regression failed on missing import before implementation.
backend/venv/Scripts/python.exe -m pytest backend/tests/test_assistant_baseline.py -q
passed six tests with one dependency warning.

## Session 37 - Ask AI improvements and A–G verification

### Project references and evidence drawer

The first Chrome check timed out on the missing verify_password suggestion.
After implementation the connected self-check passed. An expanded run failed
the scrolling check after an extra duplicate question. The final scenario
submits the selected reference directly and passed the full connected run.
It verifies keyboard completion, directed CALLS evidence, excerpt text,
editor URL and focus return on Escape.

Run backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check.
npm.cmd --prefix frontend test passed 37 tests. Frontend lint and build
passed with a bundle size warning from the build. Human review pending.

### Private answer feedback

Ask AI stores helpful ratings and correction notes in the tab's project chat.
History search includes saved notes. Feedback belongs to the original answer
when regenerating. A reviewer must verify corrections before using them in
regression cases. Cross-session feedback aggregation remains open.

node --test frontend/tests/conversation.test.ts first failed on a malformed
note. npm.cmd --prefix frontend test then passed 38 tests. Lint and build
passed with the existing chunk warning. The connected Chrome self-check passed note entry, reload, regeneration isolation, original chat
restoration and clearing. The later note search and empty-note rating changes
await browser review.

### A–D retrieval and source checks

backend/venv/Scripts/python.exe -m pytest backend/tests/test_assistant_baseline.py backend/tests/test_graph_retrieval.py backend/tests/test_retrieval_evaluation.py backend/tests/test_workflow_portability.py backend/tests/test_change_impact.py -q -x --tb=short
passed 78 tests with one dependency warning. Regressions caught fixture ties,
duplicate citations displacing evidence and a missing audit function. A missing
graph path caused a clipping regression and now defaults to an empty path.
backend/venv/Scripts/python.exe -m scripts.assistant_baseline passed nine
retrieval cases. The filtered repeat printed the same score then exited 1
through Select-Object -First 3. See the A–D local acceptance checkpoint.

### E–G verification

Ordinal clarification failed before implementation. Citation, local summary
and cache regressions also failed before the corresponding changes.
npm.cmd --prefix frontend test passed 39 tests. Frontend lint and build passed
with the existing build chunk warning. scripts/run_disposable_neo4j_tests.ps1
passed 319 backend tests with one dependency warning. The subsequent stricter
description fallback passed 78 focused tests using the focused pytest command above.
See the E–G local verification section for configuration and remaining gates.
Live providers and browser checks for these additions are pending.

### 2026-12-29 handoff

Session 37 combines the work previously numbered 37 through 40. The milestone
tracker lists the remaining A–G acceptance checks. The 319-test run preceded
the final excerpt guard adjustment, which passed the 78-test focused rerun.

## Session 38 - Archive coverage, context, verification and inference controls

### Archive coverage

The first coverage test failed on a missing audit function. A second test
caught TypeScript symbols being counted as unassessed. The audit now counts
archive members by language and artifact, applies import exclusions and
checks for missing symbol files.

backend/venv/Scripts/python.exe -m pytest backend/tests/test_assistant_baseline.py backend/tests/test_retrieval_evaluation.py -q -x --tb=short
passed 54 tests with one dependency warning. backend/venv/Scripts/python.exe -m scripts.assistant_baseline
passed nine retrieval cases with four answers containing claims.

### Context, verification and inference controls

The assistant can compare three recent technologies and resolve the former
or latter qualified symbol. The local file outline links to retained lines.
A missing file initially invoked the planner. The explicit path guard now
prevents that fallback. Unsupported test results, changed snapshots and
stale cache publishers have dedicated regression checks.

The full Plombery impact question initially required a key. A deterministic
answer now cites stored directed paths and labels static test candidates.
A failing ordering test exposed random ID tie breaks. File and line order
now determine which candidates appear first.

npm.cmd --prefix frontend test passed 41 tests. Lint and build passed with
a large chunk warning. The final scripts/run_disposable_neo4j_tests.ps1 run
passed 326 tests with one dependency warning. The 84-test focused regression
also passed. scripts.audit_sample_workflow with Chrome and --self-check passed
the real local application, three technologies, file line citations, project
cleanup and sample routes. The former and latter check has unit coverage.
scripts.replay_plombery passed three questions on a fresh temporary local import.
scripts.live_openai_smoke --live passed on isolated synthetic data. The archive
stays outside version control. See the tracker for measurement limits.

## Session 39 - Offline diagnostics and retained-source audit

The missing initial-gap check, redaction and stale source
regressions ran before implementation. The offline benchmark now audits
graph integrity and compares retained ranges to the exact archived bytes.
The six-theme check initially assumed Tab would reach an enabled Send button
with an empty draft. The final test navigated backward into the turn and
forward to the composer, then retried using Enter.

The disposable Neo4j script ran 328 backend tests successfully with one
dependency warning. The final redacted replay passed nine resolution cases.
The connected self-check in Chrome passed the sample, revision exercises,
six theme layouts, keyboard recovery and self-import. The timeout used
an injected failure response over real retrieved evidence. Owner review
of the quality thresholds and the observed output remains pending.

## Session 40 - Offline evidence and compound questions

The handler review regression failed on two of three wordings because
the model was invoked. A shared intent predicate now routes tests-first
and impact-first requests through the same static lookup. The framework
question initially returned missing_key. The new answer cites the registered
handler and searches scoped documents for a recorded decision. The no-key
overview can also render stored project facts.

The failing redaction and digest checks now pass. The five focused suites
passed 98 tests using backend/venv/Scripts/python.exe -m pytest -q -x --tb=short
with test_assistant_baseline.py, test_graph_retrieval.py, test_retrieval_evaluation.py,
test_workflow_portability.py and test_change_impact.py under backend/tests.
scripts.assistant_baseline --redacted reported 9/9 retrieval, eight claim-bearing
responses and zero provider calls. See the tracker for scope and observations.

### Verification addendum

The final connected Chrome self-check passed all six palette layouts,
keyboard recovery, offline file citations, FastAPI storage follow-ups and
the three-technology comparison. scripts/run_disposable_neo4j_tests.ps1 passed
332 tests with one dependency warning. The subsequent provenance regression
failed first on the absent counter. All 12 assistant baseline tests then
passed. On the pinned snapshot 5,602 stored relationships were classified
as candidates by the existing impact-review rules. No manual verification
can be assumed from the presence of a stored relationship. The final
redacted replay retained nine successful retrieval cases and eight claim
responses. The local benchmark made zero provider calls.

### Directed test evidence and excerpt limits

The missing mapping label failed the regression before implementation.
The API now supplies the existing snapshot to the static impact renderer.
The change uses the impact engine's review classification. Literal route
matches and actual test execution remain distinct from a mapped test.
The overlapping evidence regression reproduced two copies of a symbol
taking both positions before the fix.

backend/venv/Scripts/python.exe -m pytest -q --tb=short backend/tests/test_retrieval_evaluation.py backend/tests/test_graph_retrieval.py backend/tests/test_workflow_portability.py backend/tests/test_change_impact.py backend/tests/test_assistant_baseline.py
passed 100 focused cases with one dependency warning. The earlier 332-test
database run preceded the mapping and overlap changes.

### Independent ZIP and storage acceptance

The full CatalogueCanvas ZIP initially failed to resolve the handler.
The handler uses a filename extension check and a multiline threadpool
callback. After retrieval located the worker, clipping its registration at
the first argument caused the callback citation to fail. Keeping the closing
parenthesis fixed that regression. Rebinding and unrelated imports now
have focused negative checks. The tracker records the digest and reviewed
labels. The final offline replay passed 14 checks, with zero provider calls.

The focused command above with backend/tests/test_workflow_portability.py
included passed 102 tests with one dependency warning. git diff --check
passed. The final upload changes have focused coverage only. Human review
is deferred to the consolidated A–K check.

### Ask AI comparison recovery

Explicit pairs and triples retain their names through retrieval. Missing,
duplicate and oversized lists and unresolved follow-ups skip planner rewrites.
Chrome passed the missing-name, editable lookup and corrected pair workflow
via `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check`.
The final three backend cases failed before the guard and passed afterward.
`backend/venv/Scripts/python.exe -m pytest backend/tests/test_retrieval_evaluation.py backend/tests/test_graph_retrieval.py backend/tests/test_workflow_portability.py backend/tests/test_change_impact.py backend/tests/test_assistant_baseline.py -q --tb=short`
passed 110 tests with one dependency warning. Frontend tests passed 41/41,
lint and build passed with a bundle size warning. Human review pending.

### Cited technology follow-ups

The first conversation test left "the latter" unresolved. Both references
now use the immediately preceding pair when the two citations agree with
the displayed order. Reversed pairs, reordered citations, incomplete
answers and topic switches have regression checks. Chrome exposed a
second issue with offline replies. A focused test reproduced four generic
overview claims for a single usage question. A keyless OpenAI fallback alone
missed the browser harness using an unavailable local provider. Direct
"How is X used?" questions now use static citations before provider selection
and state when the selected excerpts lack a matching implementation.

The same five pytest files passed 110 tests with one dependency warning.
`npm.cmd --prefix frontend test` passed 42/42. `npm.cmd --prefix frontend run lint`
and `npm.cmd --prefix frontend run build` passed with a bundle size warning
during build.

The Chrome self-check command above passed against the temporary backend
after the fix. It verified the Neo4j context line and answer after the
corrected FastAPI and Neo4j comparison. Human review remains pending.

### E and F · Conversation continuity and call direction

The new frontend test initially treated "former" as a technology. Chrome
now follows the latter and then the former back to FastAPI using the
original comparison. The restored conversation test checks topic changes.
The directed call test initially accepted a reversed Markdown statement.
It now checks active and passive wording and requires both cited hops
for a relative clause. These checks cover explicit English patterns only.

The five pytest files above passed 110 tests with a dependency warning.
Frontend test passed 42/42, lint passed and the build passed with a chunk
warning. The Chrome self-check above passed. The first baseline output
pipe stopped early. A full rerun of
`backend/venv/Scripts/python.exe -m scripts.assistant_baseline --redacted`
through ConvertFrom-Json recorded 9/9 retrieval cases, eight with claims,
zero provider calls. Human review pending.

### Ask AI · Direct call accuracy, mapping reviews and repository replay

The new matrix initially exposed ambiguous login and analyze subjects and a
missing identifier resolved through keyword fallback. Kept both ambiguity
checks and used qualified names for the directed checks. The two negative
API regressions failed before exact lookup. The first matrix unit fixture
lacked graph names. Adding both names let the test exercise reversed paths,
incorrect locations and missing citations. The source check allows a bounded
prefix within the stored symbol range.

- `backend/venv/Scripts/python.exe -m scripts.assistant_matrix` passed all
  22 static requests against three local snapshots with provider access blocked.
- `backend/venv/Scripts/python.exe -m pytest backend/tests -q --tb=short`
  passed 317 tests, skipped 30. The disposable harness
  `./scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory $neoTest.FullName -JavaDirectory (Join-Path $bundle.FullName 'jdk-21.0.13.1+2-jre')`
  passed 347 with one dependency warning. The test directory was a fresh
  temporary copy of the local Neo4j 5.26 bin, lib, conf and plugins only.
- `npm.cmd --prefix frontend test` passed 44/44. The first new test had
  observed missing invalidation after a successful review. Frontend lint
  and build passed with the existing bundle warning.
- Browser checks first hit hidden speaker text and then changed the sample's
  expected mapping. The revised check inspects the outgoing question and
  confirms the original mapping. The browser session keeps earlier messages
  visible but excludes them from resolved follow-ups after saving a review.
  The final `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check`
  passed the mapping round trip, all ten routes and final requirement exclusions.
  Human acceptance pending.

## Session 41 - Ask AI desktop redesign and interactive evidence

### H and I acceptance

The project header and draft restoration initially failed in Chrome and
the conversation tests respectively. Drafts, transcript position and
feedback now use the existing project-specific session history. The composer
has starters, mentions and explanation styles. Answers use a restricted
Markdown renderer. The citation dialog focuses the selected retained range.
The relationship view compares cited steps to visible directed relationships.
The direction test failed before adding the trail helper. Reversed links,
cross-project state and malformed hops have negative checks.

- `npm.cmd --prefix frontend test` passed 47/47.
- `npm.cmd --prefix frontend run lint` passed. `npm.cmd --prefix frontend run build`
  passed with a large chunk warning. `git diff --check` passed.
- `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check`
  passed in Chrome with temporary backend storage. Early runs exposed a nested
  summary selector and incorrect keyboard test order. The rerun covered
  citation focus, source and editor navigation, graph step selection and Back,
  the reading palette, history and edit branches, clipboard, reference
  revalidation, injected network failure, cancellation and retry. The markup
  test used a synthetic claim. No hosted generation or streaming was exercised.
  See the [H and I acceptance notes](AI_INTELLIGENCE_ENHANCEMENT.md#h-and-i-acceptance)
  for review limits. Human review pending.

### Desktop assistant visual review

The comparison used the live sample and the ZIP route flow. The initial
desktop check found six different vertical positions for the
answer controls. The updated acceptance check requires
six aligned actions in a single row. The composer and transcript share the
same column. The project header retains the snapshot and connection state.
Long answers open at the latest question when following new responses.
The existing reading position takes precedence on browser return.

- npm.cmd --prefix frontend test passed 47 tests. npm.cmd --prefix frontend run
  lint passed. npm.cmd --prefix frontend run build passed with the existing
  chunk-size warning.
- Chrome on the disposable local sample measured the same composer and
  answer left edge at 1917 x 962, 1663 x 928 and 1440 x 900. The composer
  was approximately 108 CSS pixels tall. The center offset was zero across
  the three widths. Smoke checks used the existing --self-check command above.
  Set GRAPHTRACE_DESKTOP_PREVIEW to a private directory to capture local
  PNGs during that test. The second image includes GraphTrace workflow
  metadata. Desktop review is the priority. Human design approval is pending.

The initial local ZIP workflow preview showed every call before the diagram.
The desktop follow-up keeps the route and execution caveat visible and moves
repeated static call chains into an expandable list. The first browser check
matched both the primary and expanded answer containers. Scoping the assertion
to the AI answer region fixed the selector. The final Chrome self-check passed
with the entire implementation path above the composer at 1663 x 928,
expandable cited calls, selected graph steps and browser return. This is a
presentation change. The evidence and answer generation contract is intact.

## Session 42 - Ask AI evidence navigation and Stage J contributor workflows

The desktop changes let contributors inspect a source while keeping their
question in view. The Stage J walkthrough starts with a project topic and
keeps the selected implementation in context for debugging and change review.
Human review is deferred to the combined A–K review.

### Desktop focus and evidence review

Focus mode hides the workspace navigation at 1100px and above and remembers
the choice for the tab. At 1280px and above, citations and Explore evidence
open beside the thread. Escape closes the panel and returns to its trigger.
Narrower windows use the modal source viewer.

The Chrome self-check above initially failed on the missing Focus mode button.
The desktop checks passed after implementation, including reload, composing
beside evidence, Escape, the 1024px modal and draft recovery after editor
navigation. One earlier run timed out in the editor before reaching Ask AI.
`npm.cmd --prefix frontend test` passed 47 tests. The same prefix with
`run lint` and `run build` passed with a bundle size warning during build.

### Jump to latest

The Chrome check first timed out waiting for the missing button. After the
change, scrolling to the top and jumping to the bottom passed at 1917, 1440,
390 and 844 pixels wide. The transcript owns the scroll and the composer stays
in view. The control hides within 32px of the bottom. The same frontend checks
passed with 47 tests and the existing build size warning.

### Evidence navigation

Added a sticky source filter, numbered highlights and Back to answer. The
Chrome self-check above failed at the new filter step before implementation
and passed the full run afterward. The build caught nullable evidence paths.
Entries without paths now match by name alone.

### Stage J — local debugging and onboarding

Before implementation the provider guard caught generation on the login
question. The three reading-path cases also failed before the wording and
routing change. Four focused cases passed after the fixes. The sample was
analyzed statically through the local API with a temporary store.

`backend/venv/Scripts/python.exe -m pytest backend/tests/test_retrieval_evaluation.py backend/tests/test_graph_retrieval.py backend/tests/test_assistant_baseline.py backend/tests/test_api_endpoints.py -rs -q --tb=short -p no:cacheprovider`
reported 106 passed and one skipped (disposable Neo4j unavailable), with a
Starlette deprecation warning.

### Stage J — contributor walkthrough and independent replay

Exercised all six J strategies on the sample project. The initial lesson
failed the offline model assertion. Follow-up checks caught missing assignment
and error evidence, unresolved module inputs, a wrong fallback for an unknown
qualified change subject, and missing conversation focus. Added focused local
API cases and a contributor sequence in the checked-in Chrome self-check.
The independent replay initially treated the starting source as an edge.
It now checks the starting path and excerpt directly and verifies each
multi-node path against the stored directed relationships.

- `backend/venv/Scripts/python.exe -m scripts.replay_plombery plombery-main.zip`
  passed seven cases. The parser read the digest-checked ZIP as data.
- `backend/venv/Scripts/python.exe -m scripts.assistant_matrix` passed 22
  offline requests across the sample, GraphTrace and Plombery.
- `npm.cmd --prefix frontend test` passed 49 tests. `npm.cmd --prefix frontend run lint`
  and `npm.cmd --prefix frontend run build` passed with a large chunk warning.
- `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check`
  passed in Chrome against the local backend. This includes review of the
  selected file, learning, onboarding, authentication, inputs, failure and
  change review, plus ZIP upload and the isolated GraphTrace snapshot.
- `backend/venv/Scripts/python.exe -m pytest backend/tests -q -rs --tb=short -p no:cacheprovider`
  passed 322 tests, skipped 30 Neo4j checks and reported one dependency warning.
  No disposable Neo4j installation was found locally. `git diff --check` passed.

Stage J is READY_FOR_REVIEW. Human acceptance is deferred until the combined
review. The automated walkthrough and its limits are in the AI tracker.

## Session 43 - Assistant history and evidence navigation (H and I)

Chrome reproduced two failures before implementation. Reload collapsed an
expanded source and Back from the editor lost the cited row. Saved chats now
restore open panels before applying the scroll position. Citation recovery
uses an existing source control for the saved project and turn. Opening a
different chat recreates the transcript so reused turn numbers do not carry
open panels across conversations.

The first range check compared the workflow handoff with a shorter symbol
excerpt. The archived file confirmed that the handoff begins beyond that
prefix. The stronger test compares the displayed text with the lines of the
project file. It exposed a separate failure in Q5. The handler had retained
source but was missing from the related result groups. The evidence viewer
now uses the cited entity's own retained source in that case.

- `npm.cmd --prefix frontend test` passed 51 tests. The first restoration
  test failed on missing expansion state. The source test initially failed
  on a missing helper. Both passed after implementation.
- `npm.cmd --prefix frontend run lint`, `npm.cmd --prefix frontend run build`
  and `git diff --check` passed. Vite reported large chunks.
- `backend/venv/Scripts/python.exe -m scripts.audit_sample_workflow --chrome "C:/Program Files/Google/Chrome/Application/chrome.exe" --self-check`
  passed the local Chrome workflow. Earlier iterations looked for a revised
  chat without its title prefix and expected a jump button at the end. The
  final run exercised touch emulation, keyboard history, 15 turns, expanded
  evidence, two projects, editor return, 23 distinct citations counted per
  answer, 21 retained ranges and two graph-only entries in Q1–Q5. Q3 had no
  generated answer. All 11 retrieved code ranges were checked separately.
  A queued upload added two citation checks. The graph opened every step
  on the direct (four) and queued (three) paths. No live provider was used.

H and I are ready for combined human review. See the AI tracker's
[regression record](AI_INTELLIGENCE_ENHANCEMENT.md#conversation-and-citation-regression).

Stage C follow-up. Caller and callee questions now share one parser across
retrieval and static answers. Five failures reproduced before the fix.
All ten focused cases passed afterward. The wider suite passed 113 tests
with one disposable Neo4j skip. The offline assistant matrix exited 0.
See [commands and cases](AI_INTELLIGENCE_ENHANCEMENT.md#c--literal-caller-and-callee-regression).

### A–K local review preparation

The updated [AI tracker](AI_INTELLIGENCE_ENHANCEMENT.md#local-review-packet)
collects the local results and lists external checks separately. Human review
remains deferred to the combined session.

- Added anonymous rank diagnostics, archive line checks, repeat measurements
  and a controlled outage comparison. The pinned replay passed 9/9 cases.
  The three archives passed 22/22 Ask requests with no provider transport.
- Fixed stale symbol selection, duplicate passage scoring, explicit file ranges,
  output-limit isolation and file-qualified follow-ups. Module summaries now
  cite current directed calls. The revision regression removes a callee and
  checks the unchanged caller against both snapshots.
- The initial Chrome timeout exposed a qualified symbol routing error.
  The API regression failed before the fix and all six direction cases
  passed afterward. Two suite failures exposed extra citations in file
  walkthroughs. Cross-file calls now belong to explicit module summaries.
- The final backend run passed 336 tests and skipped 30. Frontend tests
  passed 51/51. External store, provider and human checks remain separate.
  Reproduction commands and benchmark limitations are in the tracker.

### AI development wrap-up

Freeze the current AI feature set and move GraphTrace to combined project
review. A–K have local evidence available. Final acceptance remains open.

- D — verify live semantic ranking and a second independent ZIP-to-graph workflow.
- G — compare provider usage and billed cost on equivalent questions.
- K — run the disposable Neo4j suite and review live answer quality, including
  the Neo4j question that returned source ranges without a generated answer.

Human review stays deferred to the combined project check. Record approval
and any exceptions in the [AI tracker](AI_INTELLIGENCE_ENHANCEMENT.md#local-review-packet).

## Session 44 - Project intent and interactive diagrams
## 31-12-2026

"Give me project workflow" retrieved agent instructions. "How does this
project works" returned a presentation pitch. Both now route to application
behavior. A fresh GraphTrace import surfaced the README architecture section
first after we adjusted the documentation ranking.

Ask AI draws one static call path for workflow questions and stored component
relationships for architecture questions. Diagram nodes open the knowledge
graph. Disconnected functions stay separate. "Can you draw it?" uses the
active diagram subject. Provider connection failures now fall back to cited
local evidence for these questions.

- Backend regression passed 347 tests with 30 skips. The final retrieval
  suite passed 86 tests. Frontend tests passed 52/52. Build and lint passed.
- Chrome exposed a missing offline citation. After the fix, the isolated
  self-check passed both prompts and the architecture diagram with graph links.
  An earlier run reported an unhandled Event. Its cause remains unknown.
- Live OpenAI answer quality remains unverified. Human review stays deferred.

## Session 45 - Final acceptance: empty architecture fallback

On a533920, importing a valid project with no relationships and asking for
an architecture diagram raised RecursionError at answers.py:469. The runtime
summary delegated to the local overview, which dispatched back to the same
summary. Four empty or isolated cases failed before the fix. Both populated
controls passed.

The static answer now skips highlights without edges and terminates with
"No architecture relationships indexed in this snapshot." when no claim is
available. It cites the snapshot's project ID. Workflow keeps its existing
disconnected-path response. No UI or contract change was needed.

- Focused pytest with -k runtime_fallback passed 6/6 after the fix. Both
  questions exercised project-only, isolated component and connected snapshots
  with a missing key and a simulated connection failure.
- python -m pytest backend/tests -q --tb=short -p no:cacheprovider passed 354,
  skipped 30 and emitted one Starlette deprecation warning. The 30 skips
  remain unverified. Live provider calls were NOT_RUN.
- npm --prefix frontend test passed 52/52. Frontend lint and production build
  passed. Vite warned about large chunks.
- Headless Chrome through Playwright, Vite and FastAPI with temporary local
  storage passed all four empty/populated architecture and workflow checks.
  Empty answers displayed the status message with zero figures. Populated
  links opened Checkout and save in the graph. No page errors occurred.

Final bug fix only. Combined human acceptance remains pending.
