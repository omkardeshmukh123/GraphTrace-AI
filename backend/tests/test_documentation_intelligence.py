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
        "# Inventory\nCheck warehouse stock.\n# Authentication\nCreate an account session.\n"
        "# Session lifecycle\nClose an account session.\n",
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
        vectors = [[1, 0] if "Inventory" in item else [0.2, 0.9] if "Session lifecycle" in item
                   else [0, 1] for item in inputs]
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
        assert following.json()["sections"][0]["name"] == "Session lifecycle"
        assert following.json()["total"] == 2
        assert len(calls) == 4
        empty = client.post(url + "/search", json={"search": "   "}).json()
        assert empty["search_mode"] == "keyword"
        assert empty["total"] == 3 and len(calls) == 4
        offline = True
        fallback = client.post(url + "/search", json={"search": "warehouse", "offset": 1, "limit": 1})
        assert fallback.json()["search_mode"] == "keyword_fallback"
        assert fallback.json()["offset"] == 0
        assert [node["name"] for node in fallback.json()["sections"]] == ["Inventory"]


def test_semantic_search_returns_the_relevant_passage_before_a_literal_decoy(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from backend.app.config import Settings
    from backend.app.main import create_app

    passage = "Extend an authenticated session by fifteen minutes."
    (tmp_path / "guide.md").write_text(
        "# FAQ\nHow long can I keep a login active? Ask the help desk.\n"
        "# Session renewal\n" + "General background information.\n" * 80 + "\n" + passage + "\n"
        "# Greenhouse\nWater the plants.\n", encoding="utf-8",
    )
    graph = parse_project(project_id="passage-search", repository_root=tmp_path, requirements_text=None)
    question = "How long can I keep a login active?"
    embedded = []

    def embed(_settings, _runtime, texts):
        embedded.extend(texts)
        return [(0, 1) if passage in text or text == question else (1, 0) for text in texts]

    monkeypatch.setattr("backend.app.graph.semantic_documents._embed", embed)
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path / "store")
    with TestClient(create_app(settings)) as client:
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
        url = "/projects/passage-search/documentation"
        assert client.get(url, params={"search": question}).json()["sections"][0]["name"] == "FAQ"
        result = client.post(url + "/search", json={"search": question, "limit": 1}).json()
        section, = result["sections"]
        assert section["name"] == "Session renewal"
        assert any(text.startswith("Session renewal\n") and passage in text for text in embedded)
        faq_embedding = next(text for text in embedded if text.startswith("FAQ\n"))
        assert question not in faq_embedding and "Ask the help desk." in faq_embedding
        match, = result["semantic_matches"]
        assert match["section_id"] == section["id"]
        assert passage in match["excerpt"] and match["line_end"] == 85
        assert section["properties"]["text"].split("\n")[match["line_end"] - section["properties"]["line_start"]] == passage
        assert result["evidence"] == []
        following = client.post(url + "/search", json={"search": question, "offset": 1, "limit": 1}).json()
        assert [node["name"] for node in following["sections"]] == ["FAQ"]
        assert following["total"] == 2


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
    assert [node.name for node in documentation(graph, search="expiry session")["sections"]] == [
        "Session expiry", "Troubleshooting",
    ]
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
    no_results = documentation(graph, requirement.id, search="unrelated")
    assert no_results["total"] == 0 and no_results["status"] == "mapped"
    assert no_results["scope_total"] == 1 and no_results["evidence"] == []
    path = result["evidence"][0]
    assert [node["id"] for node in path["nodes"]] == result["evidence_paths"][0]
    assert [edge.type for edge in path["relationships"]] == ["IMPLEMENTED_BY", "DOCUMENTED_BY"]
    assert path["relationships"][-1].properties["provenance"] == "explicit_reference"


def test_ambiguous_document_reference_does_not_become_a_mapping(tmp_path):
    from backend.artifact_intelligence.documentation import document_artifacts
    from backend.app.graph.document_queries import documentation
    from backend.app.models import ArtifactGraph

    (tmp_path / "app.py").write_text("def login(): pass\n", encoding="utf-8")
    graph = parse_project(project_id="ambiguous-docs", repository_root=tmp_path, requirements_text=None)
    target = next(node for node in graph.nodes if node.properties.get("reference") == "app.py::login")
    nodes = [*graph.nodes, target.model_copy(update={"id": "other-login"})]
    (tmp_path / "guide.md").write_text("# Login\nSee `app.py::login`.\n", encoding="utf-8")
    doc_nodes, doc_edges = document_artifacts(graph.project_id, tmp_path, nodes)
    graph = ArtifactGraph(project_id=graph.project_id, nodes=[*nodes, *doc_nodes],
                          relationships=[*graph.relationships, *doc_edges])
    result = documentation(graph, target.id)
    assert result["status"] == "ambiguous"
    assert result["sections"] == [] and result["relationships"] == []


@pytest.mark.parametrize("storage", ["local", "neo4j"])
def test_checked_in_sample_docs_filters_preserve_provenance(tmp_path, storage, monkeypatch):
    import os
    from urllib.parse import urlsplit

    from fastapi.testclient import TestClient
    from backend.app.config import Settings
    from backend.app.main import create_app
    from scripts.hardening_baseline import PARSER, sample_upload

    question = "How does someone sign in?"
    embedded = []

    def embed(_settings, _runtime, texts):
        embedded.extend(texts)
        return [(0, 1) if "Login implementation" in text or text == question else (1, 0) for text in texts]

    monkeypatch.setattr("backend.app.graph.semantic_documents._embed", embed)
    options = {}
    if storage == "neo4j":
        uri = os.getenv("GRAPHTRACE_PHASE6_NEO4J_URI")
        if not uri:
            pytest.skip("Needs a disposable loopback Neo4j instance")
        assert urlsplit(uri).hostname in {"localhost", "127.0.0.1", "::1"}
        options = {"neo4j_uri": uri,
                   "neo4j_password": os.getenv("GRAPHTRACE_PHASE6_NEO4J_PASSWORD", "disposable"),
                   "graph_writer": "backend.knowledge_graph.graph_writer:write_graph"}
    with TestClient(create_app(Settings(_env_file=None, store=storage, data_dir=tmp_path,
                                       parser=PARSER, **options))) as client:
        upload = client.post("/projects/analyze", files=sample_upload())
        assert upload.status_code == 201, upload.text
        prefix = "/projects/" + upload.json()["id"]
        try:
            nodes = {node["properties"].get("reference"): node["id"]
                     for node in client.get(prefix + "/graph").json()["nodes"]}
            for reference in ("REQ-001", "src/auth_service.py::AuthService.login"):
                response = client.get(prefix + "/documentation", params={
                    "entity_id": nodes[reference], "search": "implementation login",
                })
                assert response.status_code == 200, response.text
                report = response.json()
                assert [section["name"] for section in report["sections"]] == ["Login implementation"]
                assert report["sections"][0]["properties"]["path"] == "authentication.md"
                assert report["evidence"][0]["nodes"][0]["id"] == nodes[reference]
                assert report["evidence"][0]["relationships"][-1]["properties"]["provenance"] == "explicit_reference"
                semantic = client.post(prefix + "/documentation/search", json={
                    "entity_id": nodes[reference], "search": question,
                }).json()
                assert semantic["search_mode"] == "semantic"
                assert [section["name"] for section in semantic["sections"]] == ["Login implementation"]
                assert semantic["semantic_matches"][0]["section_id"] == report["sections"][0]["id"]
                assert semantic["evidence"] == report["evidence"]
            assert not any("Repository lookup" in text for text in embedded)
            assert client.get(prefix + "/documentation", params={
                "entity_id": nodes["REQ-001"], "search": "repository lookup",
            }).json()["sections"] == []
            assert client.get("/projects/wrong-project/documentation", params={
                "entity_id": nodes["REQ-001"],
            }).status_code == 404
        finally:
            assert client.delete(prefix).status_code == 200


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
