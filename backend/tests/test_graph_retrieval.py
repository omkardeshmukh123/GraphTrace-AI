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
    ("openai", "gpt-6.1-terra"),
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
                if model == "gpt-6.1-terra":
                    assert payload["reasoning"] == {"effort": "low"}
                if model in {"gpt-6-luna", "gpt-6.1-terra"}:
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


def test_directed_question_paths(tmp_path):
    from backend.app.graph.retrieval import retrieve_evidence

    (tmp_path / "service.py").write_text(
        "def validate_token(): pass\ndef authenticate(): validate_token()\n"
        "def checkout(): authenticate()\ndef submit(): checkout()\n"
        "def unrelated(): pass\n", encoding="utf8")
    graph = parse_project(project_id="paths", repository_root=tmp_path, requirements_text=None)
    edges = {(edge.source, edge.target) for edge in graph.relationships if edge.type == "CALLS"}
    for question, expected in [
        ("List callers of authenticate", [["checkout", "authenticate"]]),
        ("Who calls authenticate?", [["checkout", "authenticate"]]),
        ("What does authenticate call?", [["authenticate", "validate_token"]]),
        ("What depends on authenticate?", [["checkout", "authenticate"], ["submit", "checkout", "authenticate"]]),
        ("What does checkout depend on?", [["checkout", "authenticate"], ["checkout", "authenticate", "validate_token"]]),
        ("Who calls submit?", []),
        ("Which functions call authenticate?", [["checkout", "authenticate"]]),
    ]:
        result = retrieve_evidence(graph, question)
        rows = result["highlights"]
        assert [[step["name"] for step in row["graph_path"]] for row in rows] == expected
        for row in rows:
            ids = [step["id"] for step in row["graph_path"]]
            assert all(pair in edges for pair in zip(ids, ids[1:]))
            assert row["edge_types"] == ["CALLS"] * (len(ids) - 1)
            assert row["path"] == "service.py" and row["line_start"]
        assert result["implementations"] == []


    settings = Settings(_env_file=None, data_dir=tmp_path / "data", store="local",
                        ai_provider="openai", openai_api_key="")
    with TestClient(create_app(settings)) as client:
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
        response = client.post("/projects/paths/ask", json={"question": "Who calls authenticate?"})
        assert response.status_code == 200
        payload = response.json()
        assert payload["answer"]["status"] == "missing_key"
        assert [row["name"] for row in payload["evidence"]["highlights"]] == ["checkout"]
        assert not payload["evidence"].get("truncated")


def test_hybrid_project_questions(tmp_path, monkeypatch):
    from backend.app.models import ArtifactGraph, Node, Relationship

    settings = Settings(_env_file=None, data_dir=tmp_path, store="local", ai_provider="openai",
                        openai_api_key="fixture", openai_embedding_model="text-embedding-3-small")
    calls = []

    def embed(runtime, url, *, stage, json, **kwargs):
        if stage == "generation":
            raise httpx.ConnectError("generation offline")
        assert stage == "embedding"
        calls.extend(json["input"])
        vectors = [[1, 0] if "capture" in text or "collect money" in text else [0, 1]
                   for text in json["input"]]
        for i, text in enumerate(json["input"]):
            if "take a fee" in text:
                vectors[i] = [0.4, -0.9165]
        return httpx.Response(200, json={"data": [{"index": i, "embedding": v} for i, v in enumerate(vectors)]},
                              request=httpx.Request("POST", url))

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", embed)
    with TestClient(create_app(settings)) as client:
        for project in ("shop", "other"):
            graph = ArtifactGraph(project_id=project, nodes=[
                Node(id=project, type="PROJECT", name=project),
                Node(id="pay", type="FUNCTION", name="capture_payment",
                     properties={"path": "pay.py", "line_start": 7, "line_end": 8}),
                Node(id="svc", type="SERVICE", name="Billing Gateway"),
                Node(id="docs", type="SECTION", name="Refund policy", properties={"text": "Return funds"}),
                Node(id="test", type="TEST_CASE", name="test_expired_card"),
            ], relationships=[Relationship(source=project, target=key, type="CONTAINS")
                              for key in ("pay", "svc", "docs", "test")])
            assert client.post("/projects/import", json=graph.model_dump()).status_code == 201

        def ask(question, project="shop"):
            return client.post(f"/projects/{project}/ask", json={"question": question}).json()["evidence"]

        for question, target in [("Which service manages billing?", "svc"),
                                 ("Which tests check expired cards?", "test"),
                                 ("Where is the refund policy documented?", "docs")]:
            result = client.get("/projects/shop/evidence", params={"question": question}).json()
            assert result["entity"]["id"] == target
        assert not calls
        for project in ("shop", "shop", "other"):
            before = len(calls)
            result = ask("How do we collect money?", project)
            assert result["entity"]["id"] == "pay"
            assert result["retrieval_mode"] == "hybrid"
            assert result["tests"] == result["documents"] == []
            assert result["highlights"][0]["graph_path"] == [{"id": "pay", "name": "capture_payment"}]
            assert (len(calls) > before) == (project == "other" or before == 0)

        assert ask("How do we take a fee?")["entity"]["id"] == "pay"

        # The fixture gives all non-payment items identical cosine similarity.
        tied = ask("Describe satellite telemetry")
        assert tied["status"] == "ambiguous"
        assert {node["id"] for node in tied["candidates"]} == {"svc", "docs", "test"}

        def offline(*args, **kwargs):
            raise httpx.ConnectError("offline")

        monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", offline)
        fallback = ask("Where is payment captured?")
        assert fallback["entity"]["id"] == "pay"
        assert fallback["retrieval_mode"] == "keyword_fallback"
        assert ask("Describe satellite telemetry")["status"] == "ambiguous"  # cached query
        assert ask("Describe ocean salinity")["status"] == "no_entity"
        assert ask("Which tests support REQ-999?")["status"] == "no_entity"


def test_architecture_path_and_ambiguous_symbols():
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.app.models import ArtifactGraph, Node, Relationship

    graph = ArtifactGraph(project_id="app", nodes=[
        Node(id="app", name="App", type="PROJECT"),
        Node(id="svc", name="OrderGateway", type="SERVICE"),
        Node(id="api", name="GET /orders", type="API_ENDPOINT"),
        Node(id="other", name="GET /stock", type="API_ENDPOINT"),
        Node(id="one", name="submit", type="FUNCTION"),
        Node(id="two", name="submit", type="FUNCTION"),
    ], relationships=[
        Relationship(source="app", target=key, type="CONTAINS") for key in ("svc", "api", "other", "one", "two")
    ] + [Relationship(source="svc", target="api", type="EXPOSES")])
    assert retrieve_evidence(graph, "What calls submit?")["status"] == "ambiguous"
    result = retrieve_evidence(graph, "Which routes does OrderGateway expose?")
    assert [row["id"] for row in result["highlights"]] == ["api"]
    assert result["highlights"][0]["edge_types"] == ["EXPOSES"]


def test_question_planning_is_bounded_and_preserves_user_words(tmp_path, monkeypatch):
    from backend.app.models import ArtifactGraph, Node, Relationship

    graph = ArtifactGraph(project_id="catalog", nodes=[
        Node(id="catalog", name="Catalog", type="PROJECT"),
        Node(id="item", name="track_parcel", type="FUNCTION", properties={"path":"orders.py", "text":"private fixture"}),
    ], relationships=[Relationship(source="catalog", target="item", type="CONTAINS")])
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path,
                        ai_provider="openai", openai_api_key="test-only")
    prompts = []
    question = "Can someone tell me where my shipment went?"
    plan = {"intent": "search", "terms": "track parcel"}

    def provider(runtime, url, *, stage, **kwargs):
        body = kwargs["json"]
        if stage == "embedding":
            raise httpx.ConnectError("offline")
        prompts.append(body)
        if body["text"]["format"]["name"] == "retrieval_plan":
            assert "private fixture" not in str(body)
            payload = plan
        else:
            assert question in body["input"][-1]["content"]
            payload = {"claims": [{"text": "See track_parcel.", "citations": ["item"]}]}
        return httpx.Response(200, request=httpx.Request("POST", url), json={
            "status":"completed", "output":[{"type":"message", "content":[
                {"type":"output_text", "text":json.dumps(payload)}]}]})

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", provider)
    with TestClient(create_app(settings)) as client:
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201

        def ask(text):
            return client.post("/projects/catalog/ask", json={"question": text}).json()

        result = ask(question)
        assert result["evidence"]["entity"]["id"] == "item"
        assert result["answer"]["status"] == "generated"
        assert len(prompts) == 2
        plan["terms"] = "REQ-002"
        assert ask("Where is the warehouse?")["evidence"]["status"] == "no_entity"
        assert len(prompts) == 3
        assert ask("Who implemented REQ-404?")["evidence"]["status"] == "no_entity"
        assert len(prompts) == 3

        plan.update(intent="unsupported", terms="")
        assert ask("What is the capital of Peru?")["evidence"]["status"] == "no_entity"
        assert len(prompts) == 4

        plan.update(intent="search", terms="solar wind")
        assert ask("Describe magnetospheres")["evidence"]["status"] == "no_entity"
        assert len(prompts) == 5

        def offline(*args, **kwargs):
            raise httpx.ConnectError("planner offline")

        monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", offline)
        assert ask("Please locate my shipment")["evidence"]["status"] == "no_entity"
        assert ask("What does track_parcel do?")["evidence"]["entity"]["id"] == "item"
