"""Versioned sample cases for deterministic GraphRAG retrieval."""

import json
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from scripts.hardening_baseline import PARSER, sample_upload


CASES = json.loads((Path(__file__).parent / "fixtures" / "retrieval_eval_v1.json").read_text(encoding="utf-8"))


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
