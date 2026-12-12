# GraphTrace AI

> An Explainable Software Engineering Intelligence Platform based on a Software Knowledge Graph.

---

## Project Structure

```
graphtrace-ai/
├── backend/
│   ├── artifact_intelligence/          ← M1: Parse artifacts → ArtifactGraph
│   │   ├── models.py                   ← Internal Entity/Relationship models
│   │   ├── zip_handler.py              ← File scanning & inventory
│   │   ├── readme_parser.py            ← README.md extraction
│   │   ├── code_parser.py              ← Python/JS/TS class+function extraction
│   │   └── analyzer.py                 ← M1 orchestrator
│   │
│   ├── app/                            ← M3: Primary FastAPI server
│   │   ├── main.py                     ← App factory (CORS, error handling, lifespan)
│   │   ├── config.py                   ← Settings via GRAPHTRACE_* env vars
│   │   ├── models.py                   ← ArtifactGraph contract (shared by all modules)
│   │   ├── analysis.py                 ← Upload → parse → store pipeline
│   │   ├── uploads.py                  ← Secure ZIP extraction
│   │   ├── plugins.py                  ← Plugin loader (parser + graph_writer)
│   │   ├── errors.py                   ← AppError class
│   │   ├── api/routes.py               ← All REST endpoints
│   │   ├── graph/
│   │   │   ├── store.py                ← LocalGraphStore + Neo4jGraphStore
│   │   │   ├── queries.py              ← BFS traversals (deps, paths, traceability)
│   │   │   └── builder.py             ← [M2] Neo4j writer plugin
│   │   └── parsers/
│   │       └── pipeline.py             ← [M1] Parser plugin (M1 → M3 bridge)
│   │
│   ├── tests/
│   │   ├── test_m1_parsers.py          ← 25 M1 unit tests
│   │   ├── test_parser_plugin.py       ← 20 M1→M3 integration tests
│   │   ├── test_m2_graph.py            ← M2 Neo4j tests (needs .env)
│   │   ├── test_api.py                 ← M3 API tests
│   │   └── test_neo4j_adapter.py       ← M3 Neo4j adapter tests
│   │
│   ├── requirements.txt                ← Unified deps (M1+M2+M3)
│   └── .env.example                    ← Copy to .env and fill in credentials
│
├── docs/
│   ├── INTEGRATION.md                  ← M1/M2/M3 interface contracts & checklist
│   ├── dev_diary.md                    ← Phase 1 development diary
│   ├── GT_Modules.md                   ← Module & phase breakdown
│   └── GraphTrace AI — Complete Project Master Specification.md
│
├── sample_project/                     ← Test repo: e-commerce app (Python + JS)
│   ├── src/
│   │   ├── auth_service.py
│   │   ├── order_service.py
│   │   └── user_repository.py
│   ├── frontend/
│   │   └── payment_service.js
│   └── README.md
│
├── scripts/
│   ├── make_demo.py                    ← Generates .data/demo_graph.json + sample_project.zip
│   └── generate_contract.py            ← Generates shared/artifact_schema.json
│
├── shared/
│   └── artifact_schema.json            ← JSON Schema for ArtifactGraph (auto-generated)
│
├── .gitignore
├── pytest.ini
└── README.md
```

---

## Architecture: How M1, M2, M3 Connect

```
Upload project.zip + optional SRS.md + mappings.json
              ↓ POST /projects/analyze
M3 FastAPI (backend/app/main.py)
              ↓ calls plugin
M1 Parser Plugin (backend/artifact_intelligence/pipeline.py)
              ↓ uses
M1 ArtifactAnalyzer (backend/artifact_intelligence/)
              ↓ produces
ArtifactGraph (backend/app/models.py)  ← shared contract
              ↓
M2 Graph Writer Plugin (backend/knowledge_graph/graph_writer.py)
              ↓ writes to
Neo4j AuraDB
              ↓ queried by
M3 GraphQueryEngine (backend/app/graph/queries.py)
              ↓ served via
REST API → M4 Frontend (Phase 1+)
```

**Key integration points:**
- `backend/app/models.py` → single source of truth for the `ArtifactGraph` contract
- `backend/artifact_intelligence/pipeline.py` → M1 parser plugin
- `backend/knowledge_graph/graph_writer.py` → M2 primary Neo4j writer plugin
- `docs/INTEGRATION.md` → detailed interface contract and checklist

---

## Quick Start (Windows One-Click)

Launch or stop the entire platform (FastAPI backend + Vite frontend + seeded demo data) with a single command:

```cmd
:: Start all services and launch browser:
launch.bat   (or start.bat)

:: Stop all running services and free ports 8000 & 5173:
stop.bat
```

---

## Manual Setup

### 1. Install Dependencies

```bash
cd backend
python -m venv venv
venv\Scripts\activate          # Windows
pip install -r requirements.txt

cd ../frontend
npm install
```

### 2. Configure Environment

```bash
copy .env.example .env
# GRAPHTRACE_STORE=local (default for local storage)
# Fill in NEO4J credentials if using Neo4j AuraDB
```

### 3. Start Servers Manually

```bash
# Terminal 1 — Backend (FastAPI):
uvicorn backend.app.main:app --reload --port 8000

# Terminal 2 — Frontend (Vite):
cd frontend && npm run dev
```

- **Web Application**: [http://localhost:5173](http://localhost:5173)
- **Interactive API Docs**: [http://127.0.0.1:8000/docs](http://127.0.0.1:8000/docs)

---

## Running Tests

```bash
# From project root:

# M1 unit tests (no Neo4j required)
.\backend\venv\Scripts\python -m pytest backend/tests/test_m1_parsers.py -v

# M1→M3 integration tests (no Neo4j required)
.\backend\venv\Scripts\python -m pytest backend/tests/test_parser_plugin.py -v

# Offline regression (live primary tests skip when no disposable database is configured)
.\backend\venv\Scripts\python.exe -m pytest backend/tests --ignore=backend/tests/test_m2_graph.py -v -p no:cacheprovider
```

See [Phase 4 acceptance and Phase 5 handoff](docs/PHASE_4_ACCEPTANCE.md) for the
live Neo4j command, the browser workflow, and the current acceptance status.

---

## API Endpoints (M3)

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/health` | Health check |
| `GET` | `/health/ready` | Neo4j connectivity check |
| `GET` | `/projects` | List all analyzed projects |
| `POST` | `/projects/analyze` | Upload ZIP + analyze (requires parser plugin) |
| `POST` | `/projects/import` | Import pre-built ArtifactGraph JSON |
| `GET` | `/projects/{id}` | Project summary |
| `GET` | `/projects/{id}/graph` | Full graph (filterable by type/search) |
| `GET` | `/projects/{id}/dependencies/{node_id}` | Upstream/downstream deps |
| `GET` | `/projects/{id}/paths` | Shortest path between two nodes |
| `GET` | `/projects/{id}/requirements` | All requirements + mapping status |
| `GET` | `/projects/{id}/traceability/{req_id}` | Requirement → code trace |

---

## Hardening verification

From the repository root, use the existing backend environment and Node 24.
The commands below run GraphTrace's trusted tests. An uploaded repository is
read for analysis and its scripts and tests are never launched.

```powershell
backend/venv/Scripts/python -m pytest backend/tests --ignore=backend/tests/test_m2_graph.py -q -rs -p no:cacheprovider
npm.cmd --prefix frontend test
npm.cmd --prefix frontend run lint
npm.cmd --prefix frontend run build
backend/venv/Scripts/python -m scripts.hardening_baseline
```

For full storage verification, use the
[disposable Neo4j runner](scripts/run_disposable_neo4j_tests.ps1) and an existing
disposable Community 5.26 installation with the loopback configuration
documented in the [hardening evidence](docs/HARDENING_ACCEPTANCE.md).
Never point its tests at a database you use for other work.

The upload dialog supports optional Markdown requirements and JSON manual
mappings. The background job status can be reopened in the same tab session.
Before publication, Cancel analysis asks the backend to stop the job.
Project backups include graph evidence, retained source excerpts, and mapping
review notes. Keep backups private and use the JSON import panel to restore one.

This app is configured for trusted local use. Shared deployment remains a
separate decision.

## Development Team

| Member | Layer | Responsibility |
|--------|-------|---------------|
| **M1** | Artifact Intelligence | `backend/artifact_intelligence/` |
| **M2** | Knowledge Graph Engine | `backend/knowledge_graph/` |
| **M3** | FastAPI Backend | `backend/app/` (main, routes, queries, store, models) |
| **M4** | Frontend & Visualization | React dashboard (Phase 1+) |
