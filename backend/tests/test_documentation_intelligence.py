"""Phase 6 source extraction and explicit reference acceptance."""

import pytest

from backend.artifact_intelligence.pipeline import parse_project


@pytest.mark.parametrize("provider", ["ollama", "openai"])
def test_semantic_document_search_ranks_paraphrases_and_reuses_vectors(tmp_path, monkeypatch, provider):
    import httpx
    from fastapi.testclient import TestClient
    from backend.app.config import Settings
    from backend.app.main import create_app

    (tmp_path / "guide.md").write_text(
        "# Inventory\nCheck warehouse stock.\n# Authentication\nCreate an account session.\n",
        encoding="utf-8",
    )
    graph = parse_project(project_id="semantic-docs", repository_root=tmp_path, requirements_text=None)
    calls = []
    offline = False

    def embed(_runtime, url, **kwargs):
        if offline:
            raise httpx.ConnectError("offline")
        inputs = kwargs["json"]["input"]
        calls.extend(inputs)
        vectors = [[1, 0] if "Inventory" in item else [0, 1] for item in inputs]
        if provider == "ollama":
            assert url == "http://127.0.0.1:11434/api/embed"
            payload = {"embeddings": vectors}
        else:
            assert url == "https://api.openai.com/v1/embeddings"
            assert kwargs["headers"]["Authorization"] == "Bearer test-key"
            # The provider uses explicit indexes to identify each vector.
            payload = {"data": list(reversed([
                {"index": index, "embedding": vector} for index, vector in enumerate(vectors)
            ]))}
        return httpx.Response(200, json=payload, request=httpx.Request("POST", url))

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", embed)
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path / "store",
                        ai_provider=provider, openai_api_key="test-key")
    with TestClient(create_app(settings)) as client:
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
        url = "/projects/semantic-docs/documentation"
        assert client.get(url, params={"search": "sign in"}).json()["sections"] == []
        assert not calls
        result = client.post(url + "/search", json={"search": "sign in", "limit": 1})
        assert result.status_code == 200
        assert result.json()["search_mode"] == "semantic"
        assert result.json()["sections"][0]["name"] == "Authentication"
        following = client.post(url + "/search", json={"search": "sign in", "offset": 1, "limit": 1})
        assert following.json()["sections"][0]["name"] == "Inventory"
        assert len(calls) == 3
        offline = True
        fallback = client.post(url + "/search", json={"search": "warehouse"})
        assert fallback.json()["search_mode"] == "keyword_fallback"
        assert [node["name"] for node in fallback.json()["sections"]] == ["Inventory"]


def test_document_search_ranks_all_sections_before_pagination(tmp_path):
    from backend.app.graph.document_queries import documentation

    (tmp_path / "a-guide.md").write_text(
        "".join(f"# Section {index}\nGeneral setup.\n" for index in range(205))
        + "# Troubleshooting\nThe session expiry may be configured.\n"
        + "# Session expiry\nThe default is thirty minutes.\n",
        encoding="utf-8",
    )
    graph = parse_project(project_id="docs-search", repository_root=tmp_path, requirements_text=None)
    assert documentation(graph)["total"] == 207
    ranked = documentation(graph, search="  SESSION   expiry ", limit=1)
    assert ranked["total"] == 2
    assert ranked["has_more"]
    assert [node.name for node in ranked["sections"]] == ["Session expiry"]
    assert documentation(graph, search="unknown setting")["sections"] == []


def test_malformed_url_preserves_other_links_in_section(tmp_path):
    (tmp_path / "app.py").write_text("def login(): pass\n", encoding="utf-8")
    (tmp_path / "guide.md").write_text(
        "# Guide\n[broken](https://[invalid) and [source](app.py)\n", encoding="utf-8",
    )
    graph = parse_project(project_id="docs", repository_root=tmp_path, requirements_text=None)
    references = [edge.properties["reference"] for edge in graph.relationships if edge.type == "REFERENCES"]
    assert references == ["app.py"]


def test_markdown_sections_keep_source_ranges_and_exact_links(tmp_path):
    (tmp_path / "app.py").write_text("def login(): pass\n", encoding="utf-8")
    (tmp_path / "guide.md").write_text(
        "# Guide\n\n## Login\nSee `app.py::login`.\n"
        "\n## Login\nUnrelated text.\n"
        "\n```python\n# Not a heading\n```\n", encoding="utf-8",
    )
    graph = parse_project(project_id="docs", repository_root=tmp_path, requirements_text=None)
    sections = [node for node in graph.nodes if node.type == "SECTION"]
    assert [(node.name, node.properties["anchor"], node.properties["line_start"]) for node in sections] == [
        ("Guide", "guide", 1), ("Login", "login", 3), ("Login", "login-1", 6),
    ]
    login = next(node for node in graph.nodes if node.properties.get("reference") == "app.py::login")
    links = [edge for edge in graph.relationships if edge.type == "REFERENCES" and edge.target == login.id]
    assert len(links) == 1
    assert links[0].properties["line_start"] == 4
    assert links[0].properties["provenance"] == "explicit_reference"
    assert links[0].source == sections[1].id
    assert any(edge.type == "DOCUMENTED_BY" and edge.source == login.id and edge.target == sections[1].id
               for edge in graph.relationships)
    repeated = parse_project(project_id="docs", repository_root=tmp_path, requirements_text=None)
    assert {node.id for node in sections} == {node.id for node in repeated.nodes if node.type == "SECTION"}


def test_markdown_empty_unicode_and_code_fences(tmp_path):
    (tmp_path / "empty.md").write_text("", encoding="utf-8")
    (tmp_path / "guide.markdown").write_text("# Café\nText.\n~~~\n# Ignored\n~~~\n", encoding="utf-8")
    graph = parse_project(project_id="unicode", repository_root=tmp_path, requirements_text=None)
    docs = [node for node in graph.nodes if node.type == "DOCUMENT"]
    assert {node.properties["path"] for node in docs} == {"empty.md", "guide.markdown"}
    assert [node.name for node in graph.nodes if node.type == "SECTION"] == ["Café"]
    assert not any(edge.type == "REFERENCES" for edge in graph.relationships)


def test_deleted_reference_does_not_survive_a_fresh_snapshot(tmp_path):
    source = tmp_path / "app.py"
    source.write_text("def login(): pass\n", encoding="utf-8")
    (tmp_path / "guide.md").write_text("# Login\n`app.py::login`\n", encoding="utf-8")
    first = parse_project(project_id="changed", repository_root=tmp_path, requirements_text=None)
    assert any(edge.type == "REFERENCES" for edge in first.relationships)
    source.write_text("def logout(): pass\n", encoding="utf-8")
    second = parse_project(project_id="changed", repository_root=tmp_path, requirements_text=None)
    assert not any(edge.type == "REFERENCES" for edge in second.relationships)


def test_documentation_api_round_trip_and_unknown_entity(tmp_path):
    from fastapi.testclient import TestClient
    from backend.app.config import Settings
    from backend.app.main import create_app

    root = tmp_path / "source"
    root.mkdir()
    (root / "app.py").write_text("def login(): pass\n", encoding="utf-8")
    (root / "guide.md").write_text("# Authentication\nSee `app.py::login`.\n", encoding="utf-8")
    graph = parse_project(project_id="docs-api", repository_root=root, requirements_text=None)
    target = next(node for node in graph.nodes if node.properties.get("reference") == "app.py::login")
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path / "data")
    with TestClient(create_app(settings)) as client:
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
        response = client.get("/projects/docs-api/documentation", params={"entity_id": target.id})
        assert response.status_code == 200
        result = response.json()
        assert result["status"] == "mapped"
        assert [section["name"] for section in result["sections"]] == ["Authentication"]
        matching = client.get("/projects/docs-api/documentation", params={"search": "authentication", "limit": 1})
        assert matching.status_code == 200
        assert [section["name"] for section in matching.json()["sections"]] == ["Authentication"]
        assert client.get("/projects/docs-api/documentation", params={"search": "inventory"}).json()["total"] == 0
        assert client.get("/projects/docs-api/documentation?entity_id=missing").status_code == 404
    with TestClient(create_app(settings)) as client:
        assert client.get("/projects/docs-api/documentation", params={"entity_id": target.id}).json() == result


def test_colliding_heading_anchors_and_unresolved_references(tmp_path):
    (tmp_path / "guide.md").write_text(
        "# Login\n`missing.py::login`\n# Login\nText\n# Login-1\nText\n", encoding="utf-8",
    )
    graph = parse_project(project_id="anchors", repository_root=tmp_path, requirements_text=None)
    sections = [node for node in graph.nodes if node.type == "SECTION"]
    assert len(sections) == 3
    assert len({node.properties["anchor"] for node in sections}) == 3
    assert any(node.properties.get("unresolved_references") for node in sections)


def test_requirement_documents_exclude_unrelated_sections(tmp_path):
    from backend.app.analysis import apply_mappings
    from backend.app.models import ManualMapping
    from backend.app.graph.document_queries import documentation

    (tmp_path / "app.py").write_text("def login(): pass\n", encoding="utf-8")
    (tmp_path / "guide.md").write_text("# Login\n`app.py::login`\n# Unrelated\nOther notes.\n", encoding="utf-8")
    graph = parse_project(project_id="requirement-docs", repository_root=tmp_path, requirements_text="## REQ-001: Login")
    graph = apply_mappings(graph, [ManualMapping(requirement="REQ-001", implementation="app.py::login")])
    requirement = next(node for node in graph.nodes if node.type == "REQUIREMENT")
    result = documentation(graph, requirement.id, limit=1)
    assert [section.name for section in result["sections"]] == ["Login"]
    assert result["evidence_paths"][0][0] == requirement.id
    assert len(result["documents"]) == 1


def test_setext_and_relative_source_links(tmp_path):
    (tmp_path / "app.py").write_text("def login(): pass\n", encoding="utf-8")
    (tmp_path / "docs").mkdir()
    (tmp_path / "docs" / "guide.md").write_text(
        "Login\n=====\nSee [implementation](../app.py).\n\nNotes\n-----\nText\n", encoding="utf-8")
    graph = parse_project(project_id="relative", repository_root=tmp_path, requirements_text=None)
    sections = [node for node in graph.nodes if node.type == "SECTION"]
    assert [node.name for node in sections] == ["Login", "Notes"]
    source = next(node for node in graph.nodes if node.properties.get("reference") == "app.py")
    assert any(edge.source == source.id and edge.type == "DOCUMENTED_BY" for edge in graph.relationships)


def test_class_document_lookup_traverses_only_owned_code(tmp_path):
    from backend.app.graph.document_queries import documentation
    (tmp_path / "app.py").write_text("class Service:\n    def login(self): pass\n", encoding="utf-8")
    (tmp_path / "guide.md").write_text("# Login\n`app.py::Service.login`\n", encoding="utf-8")
    graph = parse_project(project_id="class-docs", repository_root=tmp_path, requirements_text=None)
    owner = next(node for node in graph.nodes if node.properties.get("reference") == "app.py::Service")
    assert documentation(graph, owner.id)["status"] == "mapped"


def test_python_docstrings_and_rst_sections(tmp_path):
    (tmp_path / "app.py").write_text('def login():\n    """Authenticate a user."""\n    pass\n', encoding="utf-8")
    (tmp_path / "guide.rst").write_text("Authentication\n==============\nSee `app.py::login`.\n", encoding="utf-8")
    graph = parse_project(project_id="source-docs", repository_root=tmp_path, requirements_text=None)
    sections = [node for node in graph.nodes if node.type == "SECTION"]
    assert {node.name for node in sections} == {"Authentication", "login"}
    docstring = next(node for node in sections if node.name == "login")
    assert docstring.properties["line_start"] == 2
    assert docstring.properties["text"] == "Authenticate a user."
    assert any(edge.type == "DESCRIBES" and edge.source == docstring.id for edge in graph.relationships)


def test_live_document_sections_and_evidence_round_trip(tmp_path, monkeypatch):
    import os
    from uuid import uuid4
    import pytest
    from fastapi.testclient import TestClient
    from backend.app.config import Settings
    from backend.app.main import create_app
    from backend.knowledge_graph import graph_writer

    uri = os.getenv("GRAPHTRACE_PHASE6_NEO4J_URI")
    if not uri:
        pytest.skip("Needs a disposable loopback Neo4j instance")
    from urllib.parse import urlsplit
    assert urlsplit(uri).hostname in {"localhost", "127.0.0.1", "::1"}
    (tmp_path / "app.py").write_text("def login(): pass\n", encoding="utf-8")
    (tmp_path / "guide.md").write_text("# Login\n`app.py::login`\n", encoding="utf-8")
    graph = parse_project(project_id="phase6-" + uuid4().hex, repository_root=tmp_path, requirements_text=None)
    target = next(node for node in graph.nodes if node.properties.get("reference") == "app.py::login")
    settings = Settings(_env_file=None, store="neo4j", neo4j_uri=uri,
                        neo4j_password="phase5-disposable",
                        graph_writer="backend.knowledge_graph.graph_writer:write_graph")
    prefix = f"/projects/{graph.project_id}"
    original_write = graph_writer._create_relationships_batch

    def fail_after_references(tx, relationships, project_id):
        original_write(tx, relationships, project_id)
        raise RuntimeError("Intentional documentation rollback")

    try:
        with TestClient(create_app(settings), raise_server_exceptions=False) as client:
            with monkeypatch.context() as patch:
                patch.setattr(graph_writer, "_create_relationships_batch", fail_after_references)
                assert client.post("/projects/import", json=graph.model_dump()).status_code == 500
            assert client.get(prefix).status_code == 404
            assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
            assert client.post("/projects/import", json=graph.model_dump()).status_code == 409
        with TestClient(create_app(settings)) as client:
            result = client.get(prefix + "/documentation", params={"entity_id": target.id}).json()
            assert result["sections"][0]["properties"]["text"] == "# Login\n`app.py::login`"
            assert result["relationships"][0]["properties"]["line_start"] == 2
    finally:
        with TestClient(create_app(settings)) as client:
            client.delete(prefix)
