from pathlib import Path
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.app.analysis import apply_mappings
from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.models import ManualMapping
from backend.artifact_intelligence.pipeline import parse_project


def test_malformed_provider_envelope_keeps_project_evidence(tmp_path, monkeypatch):
    from backend.app.models import ArtifactGraph, Node

    project = Node(id="example", name="Example", type="PROJECT")
    graph = ArtifactGraph(project_id=project.id, nodes=[project])
    settings = Settings(_env_file=None, data_dir=tmp_path, store="local", ai_provider="openai", openai_api_key="test")
    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", lambda *a, **kw:
                        httpx.Response(200, json=[], request=httpx.Request("POST", "http://fixture")))
    with TestClient(create_app(settings), raise_server_exceptions=False) as client:
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
        response = client.post("/projects/example/ask", json={"question": "Summarize this project."})
        assert response.status_code == 200
        assert response.json()["answer"]["status"] == "invalid_output"
        assert response.json()["evidence"]["entity"]["id"] == project.id


@pytest.mark.parametrize(("provider", "model"), [
    ("ollama", ""),
    ("openai", "gpt-6-luna"),
    ("openai", "gpt-5.2"),
])
def test_requirement_evidence_uses_only_project_mappings(tmp_path, monkeypatch, provider, model):
    graph = parse_project(
        project_id="retrieval",
        repository_root=Path(__file__).resolve().parents[2] / "sample_project",
        requirements_text="## REQ-001: User Authentication\n\n## REQ-002: Inventory",
    )
    graph = apply_mappings(graph, [
        ManualMapping(requirement="REQ-001", implementation="src/auth_service.py::AuthService.login"),
    ])
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path, ai_provider=provider,
                        openai_api_key="test-key", openai_model=model)
    with TestClient(create_app(settings)) as client:
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
        endpoint = "/projects/retrieval/evidence"
        response = client.get(endpoint, params={"question": "Which tests and docs support REQ-001?"})
        assert response.status_code == 200, response.text
        evidence = response.json()
        assert evidence["status"] == "resolved"
        assert len(evidence["implementations"]) == 1
        assert {row["name"] for row in evidence["tests"]} == {
            "test_auth_service_successful_login", "test_auth_service_invalid_credentials",
        }
        assert any(row["name"] == "Login implementation" for row in evidence["documents"])
        assert all(row["name"] != "Repository lookup" for row in evidence["documents"])
        edges = {(edge.source, edge.target) for edge in graph.relationships}
        for row in evidence["tests"] + evidence["documents"]:
            assert row["path"] and row["line_start"]
            path = [step["id"] for step in row["graph_path"]]
            assert path[0] == evidence["entity"]["id"] and path[-1] == row["id"]
            assert all(pair in edges for pair in zip(path, path[1:]))
        unmapped = client.get(endpoint, params={"question": "REQ-002"}).json()
        assert unmapped["test_status"] == "unmapped" and unmapped["tests"] == []
        assert client.get(endpoint, params={"question": "REQ-001 and REQ-002"}).json()["status"] == "ambiguous"
        assert client.get(endpoint, params={"question": "REQ-999"}).json()["status"] == "no_entity"
        natural = client.get(endpoint, params={"question": "Where is sign-in implemented?"}).json()
        assert natural["entity"]["id"] == evidence["entity"]["id"]
        assert client.get("/projects/missing/evidence", params={"question": "REQ-001"}).status_code == 404
        assert client.get(endpoint, params={"question": "x" * 501}).status_code == 422

        expected_id = evidence["documents"][0]["id"]
        citation_id = expected_id
        failed = False
        calls = []
        prompts = []

        def provider_post(_client, url, **kwargs):
            payload = kwargs["json"]
            calls.append(url)
            if failed:
                raise httpx.ConnectError("unavailable")
            if provider == "ollama":
                assert url == "http://127.0.0.1:11434/api/chat"
                assert "headers" not in kwargs
                context = payload["messages"][1]["content"]
            else:
                assert url == "https://api.openai.com/v1/responses"
                assert kwargs["headers"]["Authorization"] == "Bearer test-key"
                assert payload["store"] is False
                assert "max_output_tokens" not in payload
                instructions, sources, question = payload["input"]
                assert instructions["role"] == "developer" and "untrusted data" in instructions["content"]
                assert sources["role"] == question["role"] == "user"
                assert "REQ-001" in question["content"]
                if model == "gpt-6-luna":
                    assert payload["prompt_cache_options"] == {"mode": "explicit"}
                    block, = sources["content"]
                    assert block["prompt_cache_breakpoint"] == {"mode": "explicit"}
                    context = block["text"]
                else:
                    assert "prompt_cache_options" not in payload
                    context = sources["content"]
                prompts.append((payload["input"][:-1], question))
            assert expected_id in context and "test-key" not in context
            content = json.dumps({"claims": [{"text": "Login has mapped documentation.",
                                              "citations": [citation_id]}]})
            output = {"message": {"content": content}} if provider == "ollama" else {
                "status": "completed", "output": [{"type": "message", "content": [
                    {"type": "output_text", "text": content},
                ]}],
                "usage": {"input_tokens": 1600, "output_tokens": 75,
                          "input_tokens_details": {"cached_tokens": 1200, "cache_write_tokens": 0}},
            }
            return httpx.Response(200, json=output, request=httpx.Request("POST", url))

        monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", provider_post)
        ask = "/projects/retrieval/ask"
        assert client.post(ask, json={"question": "REQ-999"}).json()["answer"]["status"] == "insufficient_evidence"
        assert not calls
        result = client.post(ask, json={"question": "Which docs support REQ-001?"}).json()
        assert result["answer"]["status"] == "generated"
        assert result["answer"]["claims"][0]["citations"] == [expected_id]
        if provider == "openai":
            assert result["answer"]["usage"] == {
                "input_tokens": 1600, "output_tokens": 75,
                "cached_input_tokens": 1200, "cache_write_tokens": 0,
            }
        else:
            assert "usage" not in result["answer"]
        citation_id = "invented"
        rejected = client.post(ask, json={"question": "REQ-001"}).json()["answer"]
        assert rejected["status"] == "invalid_citations"
        if provider == "openai":
            assert prompts[0][0] == prompts[1][0] and prompts[0][1] != prompts[1][1]
            assert rejected["usage"] == result["answer"]["usage"]
        failed = True
        result = client.post(ask, json={"question": "REQ-001"}).json()
        assert result["answer"]["status"] == "provider_unavailable"
        assert result["evidence"] == evidence
