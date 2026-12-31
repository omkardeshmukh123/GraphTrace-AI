# GraphTrace AI

> An Explainable Software Engineering Intelligence Platform based on a Software Knowledge Graph.

---

## Member 4 — Frontend & visualization

[![Open GraphTrace Studio Live](https://img.shields.io/badge/Open-GraphTrace%20Studio%20Live-0D0D0D?style=for-the-badge&logoColor=white)](https://shrikantjathar2005.github.io/graphtrace-studio/)
[![Launch interactive frontend](https://img.shields.io/badge/Launch-Interactive%20Frontend-087F73?style=for-the-badge)](https://graphtrace-flow-sj-9127.blondbuttercup256.chatgpt.site/)
[![Browse frontend code](https://img.shields.io/badge/Browse-Frontend%20Source-161B22?style=for-the-badge)](frontend/)

> **Public Live Website:** [https://shrikantjathar2005.github.io/graphtrace-studio/](https://shrikantjathar2005.github.io/graphtrace-studio/) — ChatGPT Monochrome (Black & White) default UI/UX (with Alpine & 4 other themes selectable), Living Clusters knowledge graph, integrated Monaco Code Editor, and Change Impact workspace.

[Explore GraphTrace V2's own source graph](https://graphtrace-flow-sj-9127.blondbuttercup256.chatgpt.site/#self)

The hosted V2 preview demonstrates the proposed UI, animated knowledge graph and local source visualization. It uses sample or browser-local data and is separate from the team's live FastAPI/Neo4j application. This branch integrates the graph rendering upgrades into the existing React Graph Explorer. See the setup instructions below to run the integrated application.

---

## Project structure

| Directory | Contents |
| --- | --- |
| [backend/app](backend/app/) | Primary FastAPI server, analysis jobs, graph queries and storage adapters |
| [backend/artifact_intelligence](backend/artifact_intelligence/) | Repository scanning and static extraction of code, tests and documentation |
| [backend/knowledge_graph](backend/knowledge_graph/) | Neo4j graph construction, persistence and queries |
| [backend/api](backend/api/) | Routers for the separate backend/main.py entry point |
| [frontend](frontend/) | React application, project pages and frontend tests |
| [backend/tests](backend/tests/) | Backend regression suites and retrieval evaluation fixtures |
| [sample_project](sample_project/) | CloudScale sample source, requirements, documentation, mappings and tests |
| [shared](shared/) | Generated artifact graph schema |
| [scripts](scripts/) | Demo generation, contract generation and acceptance checks |

Local project data lives in `.data/`. Local configuration, uploaded archives, extracted repositories, dependency installations and build outputs are excluded from Git.

## Finding project documentation

| Looking for | Start here |
| --- | --- |
| Confirmed remaining implementation and completion criteria | [Project closeout plan](docs/PROJECT_CLOSEOUT_PLAN.md) |
| Ask AI roadmap, benchmark, interface design and acceptance checklist | [AI Intelligence Enhancement](docs/AI_INTELLIGENCE_ENHANCEMENT.md) |
| Current checkpoint, owner decisions and deferred checks | [Pre–Phase 8 readiness audit](docs/PRE_PHASE_8_READINESS_AUDIT.md) |
| Change Impact implementation and revision comparison | [Phase 8 acceptance](docs/PHASE_8_ACCEPTANCE.md) |
| Product scope and team ownership | [Master specification](docs/GraphTrace%20AI%20%E2%80%94%20Complete%20Project%20Master%20Specification.md) and [module breakdown](docs/GT_Modules.md) |
| Development rules and integration contracts | [Repository instructions](AGENTS.md), [development protocol](DEVELOPMENT_PROTOCOL.md) and [integration guide](docs/INTEGRATION.md) |
| Hardening scope, implementation and verification | [Plan](docs/PRE_PHASE_8_HARDENING_PLAN.md), [implementation report](docs/HARDENING_IMPLEMENTATION_REPORT.md), [acceptance evidence](docs/HARDENING_ACCEPTANCE.md) and [audit ledger](docs/PRE_PHASE_8_AUDIT_LEDGER.csv) |
| Earlier phase acceptance | [Architecture](docs/PHASE_4_ACCEPTANCE.md), [Tests](docs/PHASE_5_ACCEPTANCE.md) and [Documentation](docs/PHASE_6_ACCEPTANCE.md) |
| Session history and earlier design discussions | [Development diary](docs/dev_diary.md) and [restructuring proposal](docs/project_restructuring_report.md) |
| Earlier walkthroughs and presentation material | [Backend walkthrough](docs/backend_walkthrough.md), [frontend walkthrough](docs/frontend_walkthrough.md) and [Phase 4 presentation guide](docs/presentation/00_MASTER_GUIDE.md) |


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

The backend also uses the installed frontend TypeScript compiler and Node.js
for static JavaScript, TypeScript, JSX and TSX declaration fingerprints.
If these are unavailable, imports retain the existing basic structural scan
and mark symbol comparisons as partial. Earlier snapshots need a fresh import
for comparable AST evidence. The parser reads source text without loading
the imported project's configuration or executing its code.
The same compiler resolves static relative ESM imports, re-exports and
unambiguous symbol calls against admitted files only. Dynamic, CommonJS and
external dependency resolution is limited. Reimport older JS/TS snapshots
to obtain these dependency edges.

Python source declarations, imports, statically resolved calls and class
inheritance use the Python AST. A fresh import obtains this dependency evidence
for earlier snapshots. Dynamic or ambiguous runtime bindings remain partial.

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

# Phase 8 impact evaluation on the pinned CloudScale sample
.\backend\venv\Scripts\python.exe -m scripts.phase8_baseline --samples 10
```

See [Phase 4 acceptance and Phase 5 handoff](docs/PHASE_4_ACCEPTANCE.md) for the
live Neo4j command and browser workflow. See [Phase 8 acceptance](docs/PHASE_8_ACCEPTANCE.md)
for current revision and dependency checks and the labeled evaluation results.

---

## Reusing analysis across revisions

Publish an editor draft or select a previously imported baseline commit from
the same Git repository. The built-in parser verifies file paths, content
hashes, parser version and import settings before reusing unchanged Python
symbols, docstrings, pytest discovery results and definition fingerprints.
Old snapshots without retained facts and incompatible inputs rebuild safely.

Each revision keeps its own source and graph. GraphTrace recomputes dependencies,
routes and traceability links across the current tree, including unchanged callers
of edited functions. JavaScript and TypeScript analysis still runs in full.
See the [verification and benchmark](docs/PROJECT_CLOSEOUT_PLAN.md#c42---verified-local-extraction-reuse).

## Parser resource limits

Set `GRAPHTRACE_PARSER_MEMORY_MB` in the backend environment and restart
the server. Remove an existing 1024 MiB override on Linux to use the new
2048 MiB default. Node 24 needs room for V8 virtual address reservations.
Windows defaults to 1024 MiB and limits committed memory across
the worker job and its children. Linux limits virtual address space per
process, including inherited limits for the Node compiler. Other platforms
retain the worker timeout only. A caught allocation failure returns HTTP 413.
An abrupt OS termination can still surface as a generic parser failure.

## Local storage and provider limits

`GRAPHTRACE_RETAINED_SOURCE_MAX_BYTES` defaults to 4 GiB across retained
source ZIPs. An import that would exceed it returns HTTP 507
(`retained_source_limit`). Existing snapshots stay available. Increase the
limit or remove unneeded snapshots to make space. Allow separate space for
temporary copies, Git history, graph data and caches.

`GRAPHTRACE_EMBEDDING_CACHE_BYTES` defaults to 32 MiB. The SQLite index
uses a minimum of four pages when enabled. Temporary journals, the lock
database and one quarantined damaged index are outside this budget.
Repeated corruption disables cache reuse until the damaged files are reviewed.

Generation and embedding timeouts apply to each complete HTTP request,
including streaming reads. Queue time has its own limit. Disconnecting the
browser cancels active local HTTP work. Remote processing and billing may
continue after the connection closes.

## Ask AI and model settings

Ask **Give me project workflow** to see one example call path, or **Draw an
architecture diagram for this project** to see indexed relationships. Select
a diagram node to open it in the knowledge graph. The workflow follows static
links and may stop at a queue, framework boundary or unresolved call. Missing
links leave a gap. Ask about a particular feature, such as **Trace a ZIP upload
from the API route to graph storage**, to narrow the example.

For project behavior, the assistant prioritizes architecture and workflow
sections in project documentation. Questions about development instructions
can still target contributor documents explicitly.

Ask **Who calls verify_password?** on the sample snapshot. Expand the source
panel to check the stored call direction, original file and line. Qualify
ambiguous symbols, for example **Which functions does AuthService.login call?**

You can follow **Who calls verify_password?** with **And what does it call?**
The conversation shows the resolved question and uses the last resolved
subject in this project's tab. Start a new conversation to reset it.

Ask AI first tries the stored graph and search index. When no match is found,
the configured model can make one extra generation request to interpret an
informal question. It sees only the question during that step. The backend
validates the proposed category or keywords, searches the selected snapshot
and sends the original question with evidence for a cited answer. Missing
requirement IDs and ambiguous matches bypass the rewrite. A successful retry
can therefore cost two generation calls plus uncached embeddings. The usage
panel combines reported generation tokens. It excludes embedding usage.

When OpenAI is selected, the generation defaults are `GRAPHTRACE_OPENAI_MODEL=gpt-6.1-terra`
and `GRAPHTRACE_OPENAI_REASONING_EFFORT=low`. Restart the backend after changing
the local environment. The embedding model remains `text-embedding-3-small`.
The first semantic question can embed many symbol titles, paths and descriptions.
The configured provider receives the query and retrieved evidence for generation.
Use the local provider for private inputs. Keyword evidence and stored paths
remain available during provider outages. See [retrieval checks](docs/PROJECT_CLOSEOUT_PLAN.md#c2-verification--session-26).

## Reviewing HTTP routes in imported projects

Select a handler in **Change Impact** and open **Affected APIs** to see the methods
and full paths that depend on it. Expand an evidence path or open the registration
in the editor. New snapshots support [static FastAPI and Express registrations](docs/PROJECT_CLOSEOUT_PLAN.md#c3-implementation-and-verification).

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
