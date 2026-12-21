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
])
def test_project_inventory_questions_retrieve_graph_entities(project, question):
    client, project_id = project
    result = client.get(f"/projects/{project_id}/evidence", params={"question": question}).json()
    assert result["status"] == "resolved"
    assert result["scope"] == "project"
    assert result["highlights"]
    assert result["inventory_total"] >= len(result["highlights"])
    assert all(item["type"] in {"MODULE", "PACKAGE", "COMPONENT", "SERVICE"} for item in result["highlights"])
