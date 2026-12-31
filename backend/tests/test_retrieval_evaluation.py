"""Versioned sample cases for deterministic GraphRAG retrieval."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from scripts.hardening_baseline import PARSER, sample_upload


CASES = json.loads((Path(__file__).parent / "fixtures" / "retrieval_eval_v1.json").read_text(encoding="utf-8"))


@pytest.mark.parametrize("offline", [False, True], ids=["disabled", "unavailable"])
@pytest.mark.parametrize("shape", ["empty", "isolated", "connected"])
def test_runtime_fallback_terminates(tmp_path, monkeypatch, shape, offline):
    import httpx

    def unavailable(*args, **kwargs):
        assert offline
        raise httpx.ConnectError("offline")

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", unavailable)
    config = Settings(_env_file=None, store="local", data_dir=tmp_path, ai_provider="openai",
                      openai_api_key="fixture" if offline else "")
    nodes = [{"id": "root", "type": "PROJECT", "name": "Shop"}]
    edges = []
    if shape != "empty":
        nodes.append({"id": "shop", "type": "COMPONENT", "name": "Checkout"})
    if shape == "connected":
        nodes.extend([{"id": key, "type": "FUNCTION", "name": key} for key in ("submit", "save")])
        edges = [{"source": "root", "type": "CONTAINS", "target": "shop"},
                 {"source": "submit", "type": "CALLS", "target": "save"}]
    with TestClient(create_app(config)) as client:
        imported = client.post("/projects/import", json={"project_id":"root", "nodes":nodes, "relationships":edges})
        assert imported.status_code == 201, imported.text
        for kind, group in (("architecture", "highlights"), ("workflow", "implementations")):
            response = client.post("/projects/root/ask", json={"question": f"Draw the project {kind} diagram"})
            assert response.status_code == 200
            reply = response.json()
            claims = reply["answer"]["claims"]
            rows = reply["evidence"][group]
            if shape == "connected":
                assert rows[-1]["edge_types"] == ["CONTAINS" if kind == "architecture" else "CALLS"]
                assert rows[-1]["id"] in claims[-1]["citations"]
            else:
                assert not any(row.get("edge_types") for row in rows)
                assert claims[0]["text"].startswith("No architecture relationships indexed" if kind == "architecture" else "No connected")
                assert claims[0]["citations"] == ["root"]


@pytest.fixture(scope="module")
def project(tmp_path_factory):
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path_factory.mktemp("evaluation"), parser=PARSER)
    with TestClient(create_app(settings)) as client:
        response = client.post("/projects/analyze", files=sample_upload())
        assert response.status_code == 201, response.text
        yield client, response.json()["id"]


@pytest.mark.parametrize("case", CASES, ids=[case["question"] for case in CASES])
def test_deterministic_retrieval_cases(project, case):
    client, project_id = project
    response = client.get(f"/projects/{project_id}/evidence", params={"question": case["question"]})
    assert response.status_code == 200
    evidence = response.json()
    assert evidence["status"] == case["status"]
    if case["status"] == "resolved":
        assert {row["path"] for row in evidence["implementations"]} == {case["implementation"]}


@pytest.mark.parametrize("prompt", [
    "give me project workflow", "how does this project works", "How does this project work?",
    "2. Can you walk me through the workflow of this repo?", "Show me the project's workflow",
])
def test_runtime_intent_prefers_application_behavior_to_agent_rules(tmp_path, prompt):
    from backend.artifact_intelligence.pipeline import parse_project
    from backend.app.graph.retrieval import retrieve_evidence, bound_evidence
    from backend.app.graph.answers import answer_question

    (tmp_path / "AGENTS.md").write_text("# Mandatory workflow\nRead git status before editing.\n")
    (tmp_path / "docs/presentation").mkdir(parents=True)
    (tmp_path / "docs/presentation/guide.md").write_text("# Project workflow\nPitch a visual map.\n")
    (tmp_path / "docs/notes.md").write_text("# Upload workflow review\nOnly the trial archive passed.\n")
    (tmp_path / "docs/demo.md").write_text("# Replaying a workflow on another project\nRun the evaluation.\n")
    (tmp_path / "README.md").write_text("# Project structure\n|File|Role|\n## Architecture\n"
                                      "The basket sends requests to the payment service.\n")
    first = parse_project(project_id="store", repository_root=tmp_path, requirements_text=None)
    retrieved = retrieve_evidence(first, prompt)
    assert retrieved["documents"][0]["path"] == "README.md"
    assert retrieved["documents"][0]["name"] == "Architecture"
    assert "docs/demo.md" not in {section["path"] for section in retrieved["documents"][:2]}
    (tmp_path / "README.md").write_text("# Introduction\nA store.\n## Order workflow\n"
                                      "The checkout form submits orders to the payment service.\n")
    (tmp_path / "app.py").write_text("def checkout(order): return save(order)\ndef save(order): return order\n")
    graph = parse_project(project_id="shop", repository_root=tmp_path, requirements_text=None)
    evidence = retrieve_evidence(graph, prompt, rank=lambda *_: pytest.fail("Unexpected semantic search"))
    assert evidence.get("scope") == "project"
    bounded = bound_evidence(evidence, 1, 400)
    assert [item["name"] for item in bounded["documents"]] == ["Order workflow"]
    answer = answer_question(Settings(_env_file=None, ai_provider="openai", openai_api_key=""), None, prompt, bounded)
    assert any("checkout form" in claim["text"] and bounded["documents"][0]["id"] in claim["citations"]
               for claim in answer["claims"])


@pytest.mark.parametrize("question,title", [
    ("Draw a flowchart for this project", "Project workflow"),
    ("Make a workflow diagram", "Project workflow"),
    ("Show me the architecture diagram of the project", "Project architecture"),
    ("Explain the architecture", "Project architecture"),
])
def test_diagram_paths_come_from_stored_relationships(project, question, title):
    from backend.app.graph.retrieval import retrieve_evidence, validate_snapshot
    client, project_id = project
    graph = client.app.state.store.get(project_id)
    evidence = retrieve_evidence(graph, question)
    assert evidence.get("highlight_title") == title
    assert validate_snapshot(graph, evidence)
    rows = evidence["implementations"] if title == "Project workflow" else evidence["highlights"]
    assert any(row.get("edge_types") for row in rows)
    assert all(len(row["graph_path"]) == len(row["edge_types"]) + 1 for row in rows)
    assert all(row.get("path") != "AGENTS.md" for row in evidence["documents"])


def test_runtime_explanation_keeps_evidence_when_generation_is_offline(project, monkeypatch):
    import httpx
    client, project_id = project

    def disconnected(*args, **kwargs):
        raise httpx.ConnectError("offline")

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", disconnected)
    response = client.post(f"/projects/{project_id}/ask", json={"question": "How does this project work?"})
    assert response.status_code == 200
    data = response.json()
    assert data["answer"]["model"] == "Static graph"
    assert data["answer"]["claims"]
    assert all(claim["citations"] for claim in data["answer"]["claims"])


def test_disconnected_project_does_not_turn_unrelated_functions_into_a_sequence(project):
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.app.graph.answers import answer_question
    client, project_id = project
    graph = client.app.state.store.get(project_id)
    detached = graph.model_copy(update={"relationships": []})
    question = "Give me a project workflow diagram."
    evidence = retrieve_evidence(detached, question)
    assert not any(item.get("edge_types") for item in evidence["implementations"])
    offline = Settings(_env_file=None, ai_provider="openai", openai_api_key="")
    answer = answer_question(offline, None, question, evidence)
    assert any("no connected" in item["text"].lower() for item in answer["claims"])


def test_architecture_generation_receives_the_same_directed_edges_as_the_diagram(project, monkeypatch):
    import httpx

    client, project_id = project

    def answer(_runtime, url, *, stage, **request):
        assert stage == "generation"
        messages = request["json"]["messages"]
        assert "architecture" in messages[0]["content"].lower()
        context = json.loads(messages[1]["content"])["evidence"]
        link = context["highlights"][0]
        assert len(link["graph_path"]) == 2 and len(link["edge_types"]) == 1
        content = json.dumps({"claims": [{"text": "Indexed relationship.", "citations": [link["id"]]}]})
        return httpx.Response(200, json={"message": {"content": content}}, request=httpx.Request("POST", url))

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", answer)
    result = client.post(f"/projects/{project_id}/ask", json={"question": "Show the project architecture."}).json()
    assert result["answer"]["status"] == "generated"


def test_project_overview_uses_graph_facts_even_when_provider_fails(project, monkeypatch):
    import httpx

    client, project_id = project
    graph = client.get(f"/projects/{project_id}/backup").json()["graph"]

    def unavailable(*args, **kwargs):
        raise httpx.ConnectError("Test provider offline")

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", unavailable)
    result = client.post(f"/projects/{project_id}/ask",
                         json={"question": "explain me the project in short"}).json()
    evidence = result["evidence"]
    assert result["answer"]["status"] == "provider_unavailable"
    assert evidence["scope"] == "project"
    assert evidence["entity"]["id"] == project_id
    assert evidence["overview"]["node_count"] == len(graph["nodes"])
    assert evidence["overview"]["relationship_count"] == len(graph["relationships"])
    assert evidence["documents"] and evidence["highlights"]
    edges = {(edge["source"], edge["target"]) for edge in graph["relationships"]}
    for citation in evidence["documents"] + evidence["highlights"]:
        path = [node["id"] for node in citation["graph_path"]]
        assert path[-1] == citation["id"]
        assert all(pair in edges for pair in zip(path, path[1:]))
    unknown = client.get(f"/projects/{project_id}/evidence", params={"question": "What is REQ-999?"}).json()
    assert unknown["status"] == "no_entity"

    def answer(_runtime, url, *, stage, **request):
        assert stage == "generation"
        messages = request["json"]["messages"]
        assert "user journey" in messages[0]["content"]
        sources = json.loads(messages[1]["content"])["evidence"]
        assert sources["entity"][0]["overview"] == evidence["overview"]
        assert 0 < len(sources["documents"]) <= 3 < len(evidence["documents"])
        overview_titles = {item["name"] for item in sources["documents"]}
        assert "System Overview" in overview_titles
        assert "Setup & Execution" not in overview_titles
        assert all("graph_path" not in item for item in sources["highlights"])
        citation = sources["highlights"][0]["id"]
        content = json.dumps({"claims": [{"text": "See the project architecture.", "citations": [citation]}]})
        return httpx.Response(200, json={"message": {"content": content}}, request=httpx.Request("POST", url))

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", answer)
    generated = client.post(f"/projects/{project_id}/ask", json={"question": "Summarize this repository."}).json()
    assert generated["answer"]["status"] == "generated"


@pytest.mark.parametrize("question", [
    "tell me all the modules implemented in the project",
    "What modules are in this repository?",
    "List the project's components.",
    "List down all the modules in the project based on architecture and source code",
])
def test_project_inventory_questions_retrieve_graph_entities(project, question):
    client, project_id = project
    result = client.get(f"/projects/{project_id}/evidence", params={"question": question}).json()
    assert result["status"] == "resolved"
    assert result["scope"] == "project"
    assert result["highlights"]
    assert result["inventory_total"] >= len(result["highlights"])
    assert all(item["type"] in {"MODULE", "PACKAGE", "COMPONENT", "SERVICE"} for item in result["highlights"])


def test_inventory_count_skips_inference_and_uses_full_total(project, monkeypatch):
    client, project_id = project
    def unexpected(*args, **kwargs):
        pytest.fail("Counting indexed modules must stay local")

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", unexpected)
    response = client.post(f"/projects/{project_id}/ask", json={"question": "How many modules are in this project?"})
    response.raise_for_status()
    reply = response.json()
    evidence = reply["evidence"]
    assert reply["answer"]["model"] == "Static graph"
    claim, = reply["answer"]["claims"]
    assert str(evidence["inventory_total"]) in claim["text"]
    assert claim["citations"] == [evidence["entity"]["id"]]


@pytest.mark.parametrize("question, expected", [
    ("Who calls verify_password?", ["login"]),
    ("Which functions does login call?", None),
    ("Which functions does AuthService.login call?", ["verify_password", "find_by_username"]),
    ("What does AuthService.verify_password do?", ["verify_password"]),
    ("Which class applies rate limits?", ["RateLimiter"]),
    ("How does the satellite telemetry collector work?", []),
])
def test_sample_graph_paths(project, question, expected):
    client, project_id = project
    response = client.get(f"/projects/{project_id}/evidence", params={"question": question})
    assert response.status_code == 200
    evidence = response.json()
    if expected is None:
        assert evidence["status"] == "ambiguous"
        return
    if not expected:
        assert evidence["status"] == "no_entity"
        return
    assert evidence["status"] == "resolved", [node["name"] for node in evidence.get("candidates", [])]
    assert sorted(item["name"].split(".")[-1] for item in evidence["highlights"]) == sorted(expected)


def test_upload_workflow_and_impact_ignore_incidental_symbols(tmp_path):
    from backend.app.graph.project_evidence import retain_excerpts
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.artifact_intelligence.pipeline import parse_project

    (tmp_path / "api.py").write_text(
        "from fastapi import FastAPI, UploadFile\napp = FastAPI()\n"
        "def graph(): pass\ndef run(): pass\ndef save(data): pass\n"
        "def parse(data): save(data)\n"
        "@app.post('/import')\ndef ingest(archive: UploadFile): parse(archive)\n"
        "@app.post('/avatar')\ndef avatar(photo: UploadFile): pass\n"
    )
    (tmp_path / "test_api.py").write_text(
        "def test_import(client): client.post('/import')\n"
        "def test_read(client): client.get('/import')\n"
        "def test_other(client): client.post('/import/extra')\n"
    )
    graph = retain_excerpts(parse_project(project_id="trace", repository_root=tmp_path,
                                          requirements_text=None), tmp_path)
    trace = retrieve_evidence(graph, "4. Trace a ZIP upload from the API route to graph storage. Show me the code.")
    assert trace["entity"].name == "ingest"
    assert [row["name"] for row in trace["highlights"]] == ["POST /import", "ingest", "parse", "save"]
    assert trace["highlights"][-1]["edge_types"] == ["DEPENDS_ON", "CALLS", "CALLS"]
    assert trace["highlights"][-1]["excerpt"] == "def save(data): pass"
    impact = retrieve_evidence(graph, "If I change the upload handler, what could break and which tests should I run?")
    assert impact["entity"].id == trace["entity"].id
    assert [row["name"] for row in impact["highlights"]] == ["POST /import", "test_import"]
    assert len(impact["highlights"][-1]["graph_path"]) == 1
    assert not impact["tests"]
    from backend.app.graph.answers import answer_question
    review = answer_question(None, None, "Which tests should I run?", impact)
    assert "test_import" in str(review["claims"])
    assert "candidate" in str(review["claims"]).lower()
    assert retrieve_evidence(graph, "Who calls run?")["entity"].name == "run"
    missing = graph.model_copy(update={
        "relationships": [edge for edge in graph.relationships if edge.type != "DEPENDS_ON"]
    })
    assert retrieve_evidence(missing, "Trace a ZIP upload to the graph.")["status"] == "no_entity"
    assert retrieve_evidence(graph, "What could break if I change api.py::ingest?")["entity"].name == "ingest"


def test_trace_distinguishes_submission_from_direct_storage(tmp_path):
    from backend.app.graph.project_evidence import retain_excerpts
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.artifact_intelligence.pipeline import parse_project

    (tmp_path / "server.py").write_text(
        "from fastapi import FastAPI, UploadFile\napp = FastAPI()\n"
        "def persist(data): store.save(data)\n"
        "def enqueue(data):\n    executor.submit(worker, data)\n"
        "def worker(data): persist(data)\n"
        "@app.post('/batch')\ndef queue(archive: UploadFile): enqueue(archive)\n"
        "@app.post('/now')\ndef direct(archive: UploadFile): persist(archive)\n"
    )
    graph = retain_excerpts(parse_project(project_id="trace", repository_root=tmp_path,
                                          requirements_text=None), tmp_path)
    result = retrieve_evidence(graph, "Trace a ZIP upload from the API route to graph storage.")
    assert result["entity"].name == "direct"
    assert any(row["name"] == "persist" for row in result["highlights"])
    assert any(row["name"] == "POST /batch" for row in result["highlights"])
    queued = retrieve_evidence(graph, "Trace a queued ZIP upload from the API route to storage.")
    assert queued["entity"].name == "queue"
    assert all(row["name"] != "worker" for row in queued["highlights"])
    from backend.app.graph.retrieval import enrich_workflow
    from backend.app.config import Settings
    from backend.app.source_retention import git_source_archive_path
    from zipfile import ZipFile

    settings = Settings(_env_file=None, data_dir=tmp_path)
    archive = git_source_archive_path(settings, graph.project_id)
    archive.parent.mkdir(exist_ok=True, parents=True)
    with ZipFile(archive, "w") as bundle:
        bundle.write(tmp_path / "server.py", "repository/server.py")
    enrich_workflow(graph, queued, settings)
    callback = next(row for row in queued["highlights"] if row["name"] == "worker")
    assert callback["edge_types"] == []
    assert [item["name"] for item in callback["graph_path"]] == ["worker"]
    assert "executor.submit" in next(row["excerpt"] for row in queued["highlights"] if row["name"] == "enqueue")
    assert "store.save(data)" in next(row["excerpt"] for row in queued["highlights"] if row["name"] == "persist")
    from backend.app.graph.answers import answer_question

    answer = answer_question(settings, None, "Trace a queued ZIP upload.", queued)
    assert answer["status"] == "generated"
    assert all(set(claim["citations"]) <= {item["id"] for item in queued["highlights"]}
               for claim in answer["claims"])
    assert "callback" in str(answer["claims"]).casefold()
    assert "store.save" in str(answer["claims"])
    with ZipFile(archive, "w") as bundle:
        bundle.writestr("repository/server.py", "def worker(data): pass")
    stale = retrieve_evidence(graph, "Trace a queued ZIP upload from the API route to storage.")
    enrich_workflow(graph, stale, settings)
    assert all(row["name"] != "worker" for row in stale["highlights"])
    assert retrieve_evidence(graph, "What could break if I change the upload handler?")["status"] == "ambiguous"
    result = retrieve_evidence(graph, "What could break if I change server.py::direct? Which tests should I run?")
    assert result["entity"].name == "direct"
    assert result["highlights"][0]["name"] == "POST /now"


def test_framework_explanation_uses_registered_handler_and_scoped_docs(tmp_path):
    from backend.app.graph.project_evidence import retain_excerpts
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.artifact_intelligence.pipeline import parse_project

    (tmp_path / "README.md").write_text("# Stack\nFastAPI powers the backend.\n## Storage\nRedis only.\n")
    (tmp_path / "main.py").write_text(
        "from fastapi import FastAPI\napp = FastAPI()\n"
        "@app.get('/users')\ndef users():\n    return ['Ada']\n"
        "@app.delete('/users')\ndef remove_users(): pass\n"
    )
    (tmp_path / "other.py").write_text("def unrelated(): return 0\n")
    graph = retain_excerpts(parse_project(project_id="demo", repository_root=tmp_path,
                                          requirements_text=None), tmp_path)
    for question in ("how does the fast api backend works ? why fastapi ?",
                     "how does the Fastapi backend works ?", "how does the Fastapi  works ?",
                     "How does the FastAPI backend work, and why did we choose FastAPI?"):
        result = retrieve_evidence(graph, question)
        assert result.get("inventory") == "technologies"
        assert [item["name"].lower() for item in result["highlights"]] == ["fastapi"]
        assert [item["name"] for item in result["documents"]] == ["Stack"]
        route, handler = result["implementations"][:2]
        assert route["name"] == "GET /users"
        assert "return ['Ada']" in handler["excerpt"]
        assert [step["id"] for step in handler["graph_path"]] == [route["id"], handler["id"]]
        assert all(item["path"] == "main.py" for item in result["implementations"])
    assert retrieve_evidence(graph, "who calls users in FastAPI?").get("inventory") is None
    from backend.app.graph.answers import answer_question
    answer = answer_question(Settings(_env_file=None, ai_provider="openai", openai_api_key=""), None, question, result)
    assert answer["model"] == "Static graph"
    assert "GET /users" in answer["claims"][0]["text"]
    assert "main.py" in answer["claims"][0]["text"]
    assert "rationale" in answer["claims"][-1]["text"]
    assert "not recorded" in answer["claims"][-1]["text"]
    result["documents"][0]["excerpt"] = "Redis was selected because it supports expiry. We chose FastAPI because it provides validation."
    cited = answer_question(None, None, question, result)["claims"][-1]
    assert "provides validation" in cited["text"] and "Redis" not in cited["text"]
    assert cited["citations"] == [result["documents"][0]["id"]]


def test_project_architecture_uses_source_over_labels(tmp_path):
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.artifact_intelligence.pipeline import parse_project

    files = {
        "README.md": "# Demo\n\n## Technologies\nPython, Neo4j, Redis, Go\n",
        "frontend/README.md": "# Frontend\n\n## Modules\nUI controls only\n",
        "architecture.md": "# System Architecture\nThe application persists projects using Neo4j.\n",
        "requirements.txt": "neo4j>=5.0\n",
        "backend/store.py": "def connect(uri):\n    from neo4j import GraphDatabase\n    return GraphDatabase.driver(uri)\n",
        "backend/view.py": "def architecture(): pass\n",
        "backend/login.py": "def logout(): return 1\n",
    }
    for name, content in files.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf8")
    graph = parse_project(project_id="demo", repository_root=tmp_path, requirements_text=None)
    from backend.app.graph.project_evidence import retain_excerpts
    graph = retain_excerpts(graph, tmp_path)
    modules = retrieve_evidence(graph, "list down all the modules in the project")
    assert modules["inventory"] == "modules"
    assert modules["documents"][0]["path"] == "architecture.md"
    technology = retrieve_evidence(graph, "how is neo4j implemented")
    assert technology["scope"] == "project"
    assert technology["implementations"][0]["path"] == "backend/store.py"
    assert "GraphDatabase.driver" in technology["implementations"][0]["excerpt"]
    assert technology["implementations"][0]["line_start"] == 1
    assert all(len(item["graph_path"]) == 1 for item in technology["implementations"])
    go = retrieve_evidence(graph, "how is Go implemented")
    assert go["scope"] == "project" and go["implementations"] == []
    comparison = retrieve_evidence(graph, "Compare project evidence for Neo4j, Go, Redis")
    assert [row["name"].lower() for row in comparison["highlights"]] == ["neo4j", "go", "redis"]
    assert comparison["implementations"][0]["path"] == "backend/store.py"
    from backend.app.graph.answers import answer_question
    for subject, expected in (("Neo4j", "backend/store.py"), ("Go", "no matching implementation")):
        prompt = f"How is {subject} used?"
        evidence = retrieve_evidence(graph, prompt)
        result = answer_question(None, None, prompt, evidence)
        assert result["status"] == "generated"
        assert len(result["claims"]) == 1
        assert expected in result["claims"][0]["text"]
        assert result["claims"][0]["citations"][0] == evidence["highlights"][0]["id"]
    answer = answer_question(None, None, "Compare project evidence for Neo4j, Go, Redis", comparison)
    assert len(answer["claims"]) == 3
    assert "backend/store.py" in answer["claims"][0]["text"]
    assert "no matching implementation" in answer["claims"][1]["text"]
    assert "backend/store.py" not in answer["claims"][1]["text"]
    for prompt in ("Compare Go and Neo4j", "Compare Go vs. Neo4j?", "please compare Go, Neo4j"):
        pair = retrieve_evidence(graph, prompt)
        assert [node["name"].casefold() for node in pair["highlights"]] == ["go", "neo4j"]
        claims = answer_question(None, None, prompt, pair)["claims"]
        assert len(claims) == 2
        assert [row["citations"][0] for row in claims] == [item["id"] for item in pair["highlights"]]
    assert retrieve_evidence(graph, "Compare Go, Go, Neo4j")["status"] == "no_entity"
    architecture = retrieve_evidence(graph, "Explain the architecture of this project")
    assert architecture["scope"] == "project"
    assert architecture["documents"][0]["path"] == "architecture.md"


@pytest.mark.parametrize("question, inventory", [
    ("hey can u walk me through what this project actually does?", None),
    ("I just joined the team, can you give me the big picture?", None),
    ("can you break down how this app is put together?", "components"),
    ("what's the tech stack here btw?", "technologies"),
    ("what all have you guys used to build this app?", "technologies"),
    ("could you list out the main modules for me please", "modules"),
    ("how are we using Neo4j here?", "technologies"),
    ("can u tell me about the architecture of this project?", "components"),
    ("tell me in plain English what this thing does", None),
])
def test_conversational_project_requests(project, question, inventory):
    client, project_id = project
    result = client.get(f"/projects/{project_id}/evidence", params={"question": question}).json()
    assert result.get("scope") == "project", result.get("status")
    assert result.get("inventory") == inventory
    if "Neo4j" in question:
        assert [row["name"].lower() for row in result["highlights"]] == ["neo4j"]


@pytest.mark.parametrize("question, direction, names", [
    ("If I tweak AuthService.verify_password, what else might break?", "Dependents", {"login", "test_auth_service_successful_login", "test_auth_service_invalid_credentials"}),
    ("Can you tell me who's calling verify_password?", "Direct callers", {"login"}),
    ("Where does AuthService.login get called from?", "Direct callers", {"test_auth_service_successful_login", "test_auth_service_invalid_credentials"}),
    ("What functions are called by AuthService.login?", "Direct callees", {"find_by_username", "verify_password"}),
    ("What is AuthService.login dependent on?", "Dependencies", {"find_by_username", "verify_password", "hash_password"}),
    ("Where is verify_password used?", "Direct callers", {"login"}),
    ("What would happen if I changed verify_password?", "Dependents",
     {"login", "test_auth_service_successful_login", "test_auth_service_invalid_credentials"}),
    ("What's AuthService.login calling internally?", "Direct callees", {"find_by_username", "verify_password"}),
])
def test_conversation_direction(project, question, direction, names):
    client, project_id = project
    data = client.get(f"/projects/{project_id}/evidence", params={"question": question}).json()
    assert data.get("highlight_title") == direction
    assert {item["name"] for item in data["highlights"]} == names


@pytest.mark.parametrize("question", ["I'm new here, where should I start reading?",
                                      "I just joined the team, where should I start reading this repo?",
                                      "Walk me through the files I should read first."])
def test_first_reading_path_uses_available_sources_only(project, monkeypatch, question):
    client, project_id = project
    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post",
                        lambda *args, **kwargs: pytest.fail("Reading path should be local"))
    body = client.post(f"/projects/{project_id}/ask", json={"question": question}).json()
    assert body["answer"]["model"] == "Static graph"
    sources = {item["id"]: item for key in ("documents", "implementations") for item in body["evidence"][key]}
    claims = body["answer"]["claims"]
    assert 1 <= len(claims) <= 4
    paths = set()
    for claim in claims:
        row = sources[claim["citations"][0]]
        assert row["path"] in claim["text"] and row["excerpt"]
        assert "Look for" in claim["text"] and row["name"] in claim["text"]
        assert row["path"] not in paths
        paths.add(row["path"])


@pytest.mark.parametrize("question, pairs", [
    ("Who calls verify_password?", [("login", "verify_password")]),
    ("What does src/auth_service.py::AuthService.login call?", [("login", "verify_password"), ("login", "find_by_username")]),
    ("What calls verify_password()?", [("login", "verify_password")]),
    ("2. Please   WHICH functions does `AuthService.login()` call?", [("login", "verify_password"), ("login", "find_by_username")]),
    ("What does AuthService.login call?", [("login", "verify_password"), ("login", "find_by_username")]),
    ("Which functions does AuthService.login call?", [("login", "verify_password"), ("login", "find_by_username")]),
])
def test_direct_calls_are_local_and_directional(project, monkeypatch, question, pairs):
    client, project_id = project
    calls = []
    def record(*args, **kwargs):
        calls.append(kwargs.get("stage"))
        raise AssertionError("Unexpected inference")

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", record)
    reply = client.post(f"/projects/{project_id}/ask", json={"question": question}).json()
    assert calls == []
    assert reply["answer"]["model"] == "Static graph"
    rows = {row["id"]: row for row in reply["evidence"]["highlights"]}
    claims = reply["answer"]["claims"]
    assert len(claims) == len(pairs)
    for claim in claims:
        row = rows[claim["citations"][0]]
        caller, callee = [step["name"].split(".")[-1] for step in row["graph_path"]]
        assert (caller, callee) in pairs
        assert claim["text"].index(caller) < claim["text"].index(callee)
        assert row["edge_types"] == ["CALLS"]


def test_debugging_uses_source_and_static_calls_without_inference(project, monkeypatch):
    client, project_id = project
    def unexpected(*args, **kwargs):
        raise AssertionError("Static debugging should not contact a provider")

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", unexpected)
    for question in ("Why might AuthService.login fail?", "Help me debug AuthService.login"):
        reply = client.post(f"/projects/{project_id}/ask", json={"question": question}).json()
        answer = reply["answer"]
        assert answer["status"] == "generated"
        assert answer["model"] == "Static graph"
        rows = {row["id"]: row for row in reply["evidence"]["highlights"]}
        claims = answer["claims"]
        clue = next(c for c in claims if "ValueError" in c["text"])
        source = rows[clue["citations"][0]]
        assert source["path"] == "src/auth_service.py" and "raise ValueError" in source["excerpt"]
        assert "verify_password" in " ".join(c["text"] for c in claims)
        assert "traceback" in claims[0]["text"].lower()
        assert all(c["citations"] for c in claims)

    clean = client.post(f"/projects/{project_id}/ask", json={"question": "Why does AuthService.verify_password() fail?"}).json()
    assert clean["answer"]["model"] == "Static graph"
    assert all("ValueError" not in c["text"] for c in clean["answer"]["claims"])
    for name, status in [("login", "ambiguous"), ("missing.login", "no_entity")]:
        reply = client.post(f"/projects/{project_id}/ask", json={"question": f"Why does {name} fail?"}).json()
        assert reply["evidence"]["status"] == status
        assert reply["answer"]["status"] == "insufficient_evidence"


def test_contributor_walkthrough(project, monkeypatch):
    client, project_id = project
    def reject(*args, **kwargs):
        raise AssertionError("Unexpected inference")

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", reject)

    def ask(question):
        response = client.post(f"/projects/{project_id}/ask", json={"question": question})
        assert response.status_code == 200, response.text
        data = response.json()
        assert data["answer"].get("model") == "Static graph", data["answer"]
        evidence = data["evidence"]
        sources = {evidence["entity"]["id"]}
        sources.update(row["id"] for key in ("highlights", "tests", "documents", "implementations")
                       for row in evidence[key])
        for claim in data["answer"]["claims"]:
            assert claim["citations"] and set(claim["citations"]) <= sources
        return evidence, "\n".join(c["text"] for c in data["answer"]["claims"])

    styles = [ask("Teach me how this repository works" + suffix)
              for suffix in (" in simple terms", "", " in detail")]
    assert len({body for _, body in styles}) == 3
    assert "e-commerce" in styles[0][1].lower() and "prerequisite" in styles[0][1].lower()
    assert "Architecture" in styles[1][1] and "trade-off" in styles[2][1].lower()
    assert "calls" in styles[2][1] and "src/" in styles[2][1]
    assert all(data["documents"][0]["id"] == styles[0][0]["documents"][0]["id"] for data, _ in styles)
    trace, body = ask("Trace authentication through the project.")
    assert trace["entity"]["properties"]["reference"] == "src/auth_service.py::AuthService.login"
    assert "find_by_username" in body and "verify_password" in body
    assert "generate_token" in body and "unresolved" in body.lower()
    assert any(row["edge_types"] == ["CALLS", "CALLS"] for row in trace["highlights"][1:])
    assert all(row["graph_path"][0]["id"] == trace["entity"]["id"] for row in trace["highlights"])
    _, developer = ask("How does AuthService.login process input?")
    assert "username" in developer and "password" in developer and "return" in developer.lower()
    assert "find_by_username(username)" in developer
    _, debug = ask("Why did @src/auth_service.py::AuthService.login fail with ValueError?")
    assert "ValueError" in debug and "test_auth_service_invalid_credentials" in debug
    assert "runtime" in debug and "unverified" in debug.lower()
    assert "if not user" in debug and "verify_password" in debug
    _, mismatch = ask("Why did AuthService.login fail with TimeoutError?")
    assert "not found" in mismatch and "ValueError" in mismatch
    _, impact = ask("What should I review if I change @src/auth_service.py::AuthService.verify_password?")
    assert "Direct" in impact and "Indirect" in impact and "login" in impact
    assert "review" in impact.lower() and "unverified" in impact.lower()
    assert "return" in impact.lower() and "login" in impact


def test_tutor_boundaries(project, monkeypatch):
    client, project_id = project
    def offline(*args, **kwargs):
        raise AssertionError("No provider should receive diagnostic text")
    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", offline)
    def ask(question):
        result = client.post(f"/projects/{project_id}/ask", json={"question": question}).json()
        return result["evidence"]["status"], " ".join(c["text"] for c in result["answer"].get("claims", []))

    assert ask("Trace login.") == ("ambiguous", "")
    assert ask("Trace the login workflow.") == ("ambiguous", "")
    assert ask("Trace purchase_not_here.") == ("no_entity", "")
    assert ask("Trace authentication through the project.")[0] == "resolved"
    assert ask("Trace this.") == ("no_entity", "")
    assert ask("What should I review if I change missing.login?") == ("no_entity", "")
    assert ask("Why might login fail?") == ("ambiguous", "")
    assert ask("Traceback (most recent call last):\nValueError: PRIVATE_TEXT") == ("no_entity", "")
    status, text = ask("How does src/auth_service.py process input?")
    assert status == "resolved" and "username" in text and "verify_password" in text
    assert "src/controllers.py" not in text and "src/auth_service.py" in text
    assert ask("How does missing/billing.py process input?") == ("no_entity", "")
    _, js = ask("How does AuthContext.login process input?")
    assert "username" in js and "password" in js and "apiClient.post" in js
    assert "return true" in js and "return false" in js
    _, module = ask("How does frontend/auth_context.js process input?")
    assert "username" in module and "login" in module
    assert "src/auth_service.py" not in module
    status, text = ask('Traceback (most recent call last):\n  File "src/auth_service.py", line 20, in login\n'
                       'ValueError: PRIVATE_TEXT')
    assert status == "resolved" and "ValueError" in text and "PRIVATE_TEXT" not in text
    assert "line 20" in text and "unverified" in text.lower()
    assert ask('File "missing.py", line 20, in login\nValueError: PRIVATE_TEXT') == ("no_entity", "")
    assert ask('File "src/auth_service.py", line 999, in login\nValueError: PRIVATE_TEXT') == ("no_entity", "")


def test_exact_path_and_fixture_disambiguation(project):
    from types import SimpleNamespace
    from backend.app.models import Node
    from backend.app.graph.retrieval import retrieve_evidence, _rank_candidates

    nodes = [Node(id=key, name="dispatch", type="FUNCTION",
                  properties={"path": path, "reference": path + "::dispatch"})
             for key, path in (("example", "fixtures/demo.py"), ("real", "src/core.py"))]
    graph = SimpleNamespace(nodes=nodes, relationships=[])
    matches, _ = _rank_candidates(graph, "dispatch", None, set())
    assert max(matches, key=lambda pair: pair[0])[1].id == "real"
    assert retrieve_evidence(graph, "Where is dispatch defined?")["status"] == "ambiguous"
    assert retrieve_evidence(graph, "Explain dispatch in missing/core.py")["status"] == "no_entity"
    client, project_id = project
    response = client.get(f"/projects/{project_id}/evidence",
                          params={"question": "Who calls verify_password in src/auth_service.py?"})
    assert response.json()["entity"]["name"].endswith("verify_password")


def test_duplicate_citations_do_not_displace_distinct_paths():
    from backend.app.graph.retrieval import bound_evidence
    row = {"id":"a", "excerpt":"one", "graph_path":[{"id":"a"}]}
    other = dict(row, id="b", excerpt="two", graph_path=[{"id":"b"}])
    result = bound_evidence({"status":"resolved", "highlights":[row,row.copy(),other]}, 2, 100)
    assert [item["id"] for item in result["highlights"]] == ["a","b"]
    top = dict(row, path="code.py", line_start=5, line_end=6, excerpt="start\nshared")
    bottom = dict(row, path="code.py", line_start=6, line_end=7, excerpt="shared\nend")
    clipped = bound_evidence({"status":"resolved","highlights":[top,bottom,other]}, 2, 100)
    assert [item["id"] for item in clipped["highlights"]] == ["a","b"]
    assert clipped["highlights"][0]["excerpt"] == "start\nshared\nend"
    assert clipped["highlights"][0]["line_end"] == 7
    conflict = dict(bottom, excerpt="changed\nend")
    distinct = bound_evidence({"status":"resolved","highlights":[top,conflict]}, 2, 100)
    assert len(distinct["highlights"]) == 2


def test_local_project_summary_cites_only_snapshot_entities(project, monkeypatch):
    client, project_id = project
    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", lambda *a, **k: pytest.fail("Provider call"))
    result = client.post(f"/projects/{project_id}/ask", json={"question":"Give me an offline project summary"}).json()
    assert result["answer"]["model"] == "Static graph"
    evidence = result["evidence"]
    assert str(evidence["overview"]["node_count"]) in result["answer"]["claims"][0]["text"]
    allowed = {item["id"] for group in ("documents","highlights","implementations") for item in evidence[group]}
    allowed.add(evidence["entity"]["id"])
    assert all(set(claim["citations"]) <= allowed for claim in result["answer"]["claims"])


def test_cached_generation_reuses_only_identical_context(project, monkeypatch):
    from backend.app.graph.answers import answer_question
    from backend.app.provider import AnswerCache
    from types import SimpleNamespace
    import json
    client, project_id = project
    graph = client.app.state.store.get(project_id)
    from backend.app.graph.retrieval import retrieve_evidence
    evidence = retrieve_evidence(graph, "What does verify_password do?")
    settings = client.app.state.settings.model_copy(update={"answer_cache_entries": 2})
    runtime = SimpleNamespace(answers=AnswerCache(2))
    calls = []

    def generate(*args):
        calls.append(1)
        return json.dumps({"claims":[{"text":"Review verify_password.","citations":[evidence["entity"].id]}]}), {"input_tokens":21}

    monkeypatch.setattr("backend.app.graph.answers._generate", generate)
    def ask(prompt):
        return answer_question(settings, runtime, prompt, evidence, project_id=project_id)
    assert ask("Explain")["usage"]["input_tokens"] == 21
    assert "usage" not in ask("Explain")
    assert len(calls) == 1
    ask("Do not explain")
    assert len(calls) == 2
    runtime.answers.invalidate(project_id)
    ask("Explain")
    assert len(calls) == 3
    ask("Explain")
    assert len(calls) == 3
    answer_question(settings, runtime, "Explain", evidence, project_id=project_id, snapshot="new-revision")
    assert len(calls) == 4
    prior_epoch = runtime.answers.epoch()
    runtime.answers.invalidate(project_id)
    answer_question(settings, runtime, "Explain", evidence, project_id=project_id, snapshot="new-revision",
                    read_epoch=prior_epoch)
    answer_question(settings, runtime, "Explain", evidence, project_id=project_id, snapshot="new-revision")
    assert len(calls) == 6
    limited = settings.model_copy(update={"provider_output_tokens": 16})
    answer_question(limited, runtime, "Explain", evidence, project_id=project_id, snapshot="new-revision")
    assert len(calls) == 7


def test_module_summary_uses_current_symbols_and_never_rewrites_a_missing_path(project, monkeypatch):
    client, project_id = project
    def reject(*args, **kwargs):
        pytest.fail("Module inventory must be local")

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", reject)
    def ask(path):
        return client.post(f"/projects/{project_id}/ask", json={
            "question": f"2. Please summarize the module `{path}`."
        }).json()

    reply = ask("src/auth_service.py")
    assert reply["answer"]["model"] == "Static graph"
    rows = reply["evidence"]["implementations"]
    assert rows and all(row["path"] == "src/auth_service.py" for row in rows)
    assert "verify_password" in {row["name"] for row in rows}
    assert {row["id"] for row in rows + reply["evidence"]["highlights"]} == {
        key for claim in reply["answer"]["claims"] for key in claim["citations"]}
    assert ask("old/auth_service.py")["evidence"]["status"] == "no_entity"


def test_file_walkthrough_is_local_scoped_and_cited(project, monkeypatch):
    client, project_id = project
    def reject(*args, **kwargs):
        pytest.fail("Unexpected inference")
    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", reject)
    result = client.post(f"/projects/{project_id}/ask", json={"question": "Walk me through src/auth_service.py"}).json()
    assert result["answer"]["model"] == "Static graph"
    implementations = result["evidence"]["implementations"]
    assert implementations and all(item["path"] == "src/auth_service.py" for item in implementations)
    assert any("verify_password" in claim["text"] for claim in result["answer"]["claims"])
    assert {item["id"] for item in implementations} == {key for claim in result["answer"]["claims"] for key in claim["citations"]}
    missing = client.post(f"/projects/{project_id}/ask", json={"question":"Walk me through absent/example.py"}).json()
    assert missing["evidence"]["status"] == "no_entity"


@pytest.mark.parametrize("prompt", [
    "If I change verify_password, what could break and which tests should I run?",
    "What is the impact of verify_password and which tests should I run?",
    "Which tests should I run and who is affected by verify_password?",
])
def test_change_with_tests_distinguishes_indirect_review_from_execution(project, monkeypatch, prompt):
    client, project_id = project
    calls = []
    def unexpected(*args, **kwargs):
        calls.append(1)
        raise ValueError("unexpected generation")
    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", unexpected)
    result = client.post(f"/projects/{project_id}/ask", json={
        "question": prompt}).json()
    assert not calls
    assert result["answer"]["model"] == "Static graph"
    report = " ".join(row["text"] for row in result["answer"]["claims"])
    assert "Direct" in report and "login" in report
    assert "Indirect" in report and "test_auth_service_successful_login" in report
    assert "unverified" in report


def test_dependency_order_uses_source_names_before_random_ids():
    from backend.app.models import Node, Relationship
    from types import SimpleNamespace
    from backend.app.graph.retrieval import _dependency_highlights
    focus = Node(id="entry", type="FUNCTION", name="verify_password")
    for values in [("z","a"), ("a","z")]:
        nodes = {focus.id:focus}
        links = []
        for identifier,name in zip(values, ["process","validate"]):
            nodes[identifier] = Node(id=identifier, type="FUNCTION", name=name)
            links.append(Relationship(source=identifier,target=focus.id,type="CALLS"))
        result = _dependency_highlights(SimpleNamespace(relationships=links),nodes,focus,"who calls verify_password?")
        assert [row["name"] for row in result["highlights"]] == ["process","validate"]


def test_missing_comparison_subject_does_not_trigger_rewrite(project, monkeypatch):
    client, project_id = project
    def reject(*args, **kwargs):
        pytest.fail("An explicit comparison must preserve all three requested technologies")
    monkeypatch.setattr("backend.app.graph.answers.plan_search", reject)
    result = client.post(f"/projects/{project_id}/ask", json={
        "question": "Compare FastAPI, Redis, and MissingFramework?"}).json()
    assert result["evidence"]["status"] == "no_entity"


def test_offline_summary_answers_without_hosted_key(project):
    client, project_id = project
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.app.graph.answers import answer_question
    graph = client.app.state.store.get(project_id)
    config = Settings(_env_file=None, ai_provider="openai",openai_api_key="")
    question = "Explain how this project works in simple terms."
    response = answer_question(config, None, question, retrieve_evidence(graph,question))
    assert response["status"] == "generated"
    assert response["model"] == "Static graph"
    assert all(item["citations"] for item in response["claims"])


@pytest.mark.parametrize("question", [
    "Compare FastAPI and UnknownSDK", "Compare FastAPI vs UnknownSDK",
    "Please compare Redis, redis and FastAPI", "Compare FastAPI vs Redis vs Unlisted",
    "Compare FastAPI, Go, Redis and Neo4j", "Compare both", "Compare all three",
])
def test_explicit_comparison_never_rewrites_missing_names(project, monkeypatch, question):
    client, project_id = project
    attempts = []
    def reject(*args, **kwargs):
        attempts.append(1)
        return None, {}
    monkeypatch.setattr("backend.app.graph.answers.plan_search", reject)
    reply = client.post(f"/projects/{project_id}/ask", json={"question":question}).json()
    assert not attempts
    assert reply["evidence"]["status"] == "no_entity"
    assert reply["answer"]["status"] == "insufficient_evidence"


@pytest.mark.parametrize("question", ["Who calls graphtrace_missing_symbol_9f82?",
                                     "What calls missing.login()?",
                                     "What does missing.login() call?",
                                     "Which functions does unknown_worker_32 call?"])
def test_missing_call_subject_never_selects_a_similar_name(project, question, monkeypatch):
    client, project_id = project
    attempts = []
    monkeypatch.setattr("backend.app.graph.answers.plan_search", lambda *args: attempts.append(question) or (None, {}))
    reply = client.post(f"/projects/{project_id}/ask", json={"question": question}).json()
    assert reply["evidence"]["status"] == "no_entity"
    assert not attempts


def test_literal_calls_preserve_symbol_case_and_direction(tmp_path):
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.artifact_intelligence.pipeline import parse_project

    (tmp_path / "utility.py").write_text(
        "def graph(): pass\ndef run(): graph()\ndef Run(): pass\ndef other(): Run()\n",
        encoding="utf-8",
    )
    graph = parse_project(project_id="literal", repository_root=tmp_path, requirements_text=None)
    for question, focus, neighbor in (
        ("What does run() call?", "run", "graph"),
        ("Who calls graph()?", "graph", "run"),
        ("Who calls Run()?", "Run", "other"),
    ):
        result = retrieve_evidence(graph, question)
        assert result["entity"].name == focus
        assert [item["name"] for item in result["highlights"]] == [neighbor]
    assert retrieve_evidence(graph, "Who calls RUN()?")["status"] == "ambiguous"
