from pathlib import Path

from backend.artifact_intelligence.pipeline import parse_project
from backend.app.graph.test_queries import related_tests
from backend.app.config import Settings
from backend.app.main import create_app
from fastapi.testclient import TestClient
import io
from zipfile import ZipFile
import os
from uuid import uuid4

import pytest


def test_related_tests_only_follow_code_ownership_and_actual_evidence_edges():
    from backend.app.models import ArtifactGraph, Node, Relationship

    graph = ArtifactGraph(project_id="p", nodes=[
        Node(id=key, name=key, type=kind) for key, kind in (
            ("p", "PROJECT"), ("f", "FILE"), ("direct", "FUNCTION"), ("doc", "DOCUMENT"),
            ("other", "CLASS"), ("expected", "TEST_CASE"), ("unrelated", "TEST_CASE"))
    ], relationships=[
        Relationship(source=left, target=right, type=kind) for left, kind, right in (
            ("f", "CONTAINS", "direct"), ("f", "IMPORTS", "direct"), ("direct", "TESTED_BY", "expected"),
            ("f", "CONTAINS", "doc"), ("doc", "CONTAINS", "other"), ("other", "TESTED_BY", "unrelated"))
    ])
    report = related_tests(graph, "f")
    assert report["evidence_paths"] == [["f", "direct", "expected"]]
    assert [node.id for node in report["tests"]] == ["expected"]
    assert {edge.type for edge in report["relationships"]} == {"CONTAINS", "TESTED_BY"}


def test_sample_code_maps_only_authentication_tests():
    root = Path(__file__).resolve().parents[2] / "sample_project"
    graph = parse_project(project_id="test-intelligence", repository_root=root, requirements_text=None)
    login = next(node for node in graph.nodes if node.properties.get("reference") == "src/auth_service.py::AuthService.login")
    result = related_tests(graph, login.id)
    assert {node.name for node in result["tests"]} == {
        "test_auth_service_successful_login", "test_auth_service_invalid_credentials",
    }
    assert result["status"] == "mapped"
    assert all(edge.properties["line_start"] > 0 for edge in result["relationships"])
    repeated = parse_project(project_id=graph.project_id, repository_root=root, requirements_text=None)
    assert {node.id for node in graph.nodes if node.type == "TEST_CASE"} == {
        node.id for node in repeated.nodes if node.type == "TEST_CASE"
    }


def test_unknown_receiver_has_no_guessed_test_link(tmp_path):
    (tmp_path / "app.py").write_text("def login(): pass\n")
    (tmp_path / "test_app.py").write_text("def test_login(service):\n    service.login()\n")
    graph = parse_project(project_id="unresolved", repository_root=tmp_path, requirements_text=None)
    target = next(node for node in graph.nodes if node.properties.get("reference") == "app.py::login")
    assert related_tests(graph, target.id)["status"] == "unmapped"
    assert not any(edge.type == "TESTED_BY" for edge in graph.relationships)


def test_phase5_api_persists_test_paths_and_requirement_mapping(tmp_path):
    root = Path(__file__).resolve().parents[2] / "sample_project"
    graph = parse_project(project_id="phase5-api", repository_root=root,
                          requirements_text=(root / "requirements.md").read_text(encoding="utf-8"))
    from backend.app.analysis import apply_mappings
    from backend.app.models import ManualMapping
    graph = apply_mappings(graph, [ManualMapping(requirement="REQ-001", implementation="src/auth_service.py::AuthService.login")])
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path)
    with TestClient(create_app(settings)) as client:
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
        requirement = next(node for node in graph.nodes if node.properties.get("reference") == "REQ-001")
        response = client.get("/projects/phase5-api/tests", params={"entity_id": requirement.id})
        assert response.status_code == 200
        result = response.json()
        assert len(result["tests"]) == 2
        assert all(path[0] == requirement.id for path in result["evidence_paths"])
        pairs = {(edge["source"], edge["target"]) for edge in result["relationships"]}
        assert all(pair in pairs for path in result["evidence_paths"] for pair in zip(path, path[1:]))
        assert client.get("/projects/phase5-api/tests?entity_id=missing").status_code == 404
        cases = client.get("/projects/phase5-api/tests").json()["cases"]
        assert len(cases) == 9
        mapped = {edge.target for edge in graph.relationships if edge.type == "TESTED_BY"}
        repository_cases = {case["name"]: case["id"] in mapped for case in cases
                            if case["properties"]["path"] == "tests/test_user_repository.py"}
        assert repository_cases == {
            "TestUserRepository.test_unknown_user_returns_none": True,
            "test_email_validation": True,
            "test_fixture_provided_user_lookup": False,
            "test_fixture_provided_user_creation": False,
        }
    with TestClient(create_app(settings)) as client:
        assert client.get("/projects/phase5-api/tests", params={"entity_id": requirement.id}).json() == result


def test_reassigned_receivers_and_nested_helpers_do_not_create_links(tmp_path):
    (tmp_path / "app.py").write_text("class Service:\n    def login(self): pass\n")
    (tmp_path / "test_app.py").write_text(
        "from app import Service\n"
        "def test_login():\n"
        "    service = Service()\n"
        "    service = unknown()\n"
        "    service.login()\n"
        "    def helper():\n"
        "        Service().login()\n"
    )
    graph = parse_project(project_id="reassigned", repository_root=tmp_path, requirements_text=None)
    login = next(node for node in graph.nodes if node.properties.get("reference") == "app.py::Service.login")
    assert related_tests(graph, login.id)["tests"] == []


def test_legacy_snapshot_reports_not_evaluated():
    from backend.app.models import ArtifactGraph, Node
    graph = ArtifactGraph(project_id="legacy", nodes=[
        Node(id="legacy", type="PROJECT", name="Legacy"),
        Node(id="code", type="FUNCTION", name="login"),
    ])
    assert related_tests(graph, "code")["status"] == "not_evaluated"


def test_bundled_cloudscale_demo_includes_static_test_catalog():
    from scripts.make_demo import sample_ecommerce_graph

    graph = sample_ecommerce_graph()
    cases = {node.id: node.name for node in graph.nodes if node.type == "TEST_CASE"}
    mapped = {edge.target for edge in graph.relationships if edge.type == "TESTED_BY"}
    assert len(cases) == 9
    assert len(mapped) == 7
    assert {name for test_id, name in cases.items() if test_id not in mapped} == {
        "test_fixture_provided_user_lookup", "test_fixture_provided_user_creation",
    }
    assert {node.name for node in related_tests(graph, "req-001")["tests"]} == {
        "test_auth_service_successful_login", "test_auth_service_invalid_credentials",
    }


def test_bundled_component_counts_include_packages_and_deduplicate_test_files():
    from backend.app.graph.queries import components
    from scripts.make_demo import sample_ecommerce_graph

    counts = {item.name: item.file_count for item in components(sample_ecommerce_graph())}
    assert counts == {
        "Backend Services": 10, "Frontend App": 4, "Test Suite": 4, "REST API Surface": 0,
    }


def test_phase5_normal_upload_uses_real_parser(tmp_path):
    archive = io.BytesIO()
    with ZipFile(archive, "w") as zipped:
        zipped.writestr("app.py", "def login(): pass\n")
        zipped.writestr("test_app.py", "from app import login\ndef test_login():\n    login()\n")
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path,
                        parser="backend.artifact_intelligence.pipeline:parse_project")
    with TestClient(create_app(settings)) as client:
        response = client.post("/projects/analyze", files={"repository": ("project.zip", archive.getvalue())})
        assert response.status_code == 201, response.text
        prefix = f"/projects/{response.json()['id']}"
        graph = client.get(prefix + "/graph").json()
        target = next(node for node in graph["nodes"] if node["properties"].get("reference") == "app.py::login")
        result = client.get(prefix + "/tests", params={"entity_id": target["id"]}).json()
        assert result["status"] == "mapped"
        assert [test["name"] for test in result["tests"]] == ["test_login"]
        assert client.post("/projects/import", json=graph).status_code == 409


def test_phase5_live_neo4j_round_trip_and_rollback(tmp_path, monkeypatch):
    from backend.knowledge_graph import graph_writer

    uri = os.getenv("GRAPHTRACE_PHASE5_NEO4J_URI")
    if not uri:
        pytest.skip("Set GRAPHTRACE_PHASE5_NEO4J_URI to a disposable loopback database")
    from urllib.parse import urlsplit
    assert urlsplit(uri).hostname in {"localhost", "127.0.0.1", "::1"}
    settings = Settings(
        _env_file=None, store="neo4j", data_dir=tmp_path, neo4j_uri=uri,
        neo4j_password=os.getenv("GRAPHTRACE_PHASE5_NEO4J_PASSWORD", "phase5-disposable"),
        graph_writer="backend.knowledge_graph.graph_writer:write_graph",
    )
    project_id = f"phase5-{uuid4().hex}"
    root = Path(__file__).resolve().parents[2] / "sample_project"
    graph = parse_project(project_id=project_id, repository_root=root, requirements_text=None)
    login = next(node for node in graph.nodes if node.properties.get("reference") == "src/auth_service.py::AuthService.login")
    original_write = graph_writer._create_relationships_batch

    def fail_after_test_links(tx, relationships, project_id):
        original_write(tx, relationships, project_id)
        if any(edge.type == "TESTED_BY" for edge in relationships):
            raise RuntimeError("Intentional rollback after writing test links")

    prefix = f"/projects/{project_id}"
    try:
        with TestClient(create_app(settings), raise_server_exceptions=False) as client:
            with monkeypatch.context() as patch:
                patch.setattr(graph_writer, "_create_relationships_batch", fail_after_test_links)
                assert client.post("/projects/import", json=graph.model_dump()).status_code == 500
            assert client.get(prefix + "/graph").status_code == 404
            assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
            assert client.post("/projects/import", json=graph.model_dump()).status_code == 409
        with TestClient(create_app(settings)) as client:
            response = client.get(prefix + "/tests", params={"entity_id": login.id})
            assert response.status_code == 200
            result = response.json()
            assert {test["name"] for test in result["tests"]} == {
                "test_auth_service_successful_login", "test_auth_service_invalid_credentials",
            }
            expected = {edge.target: edge.properties for edge in graph.relationships
                        if edge.source == login.id and edge.type == "TESTED_BY"}
            assert {edge["target"]: edge["properties"] for edge in result["relationships"]} == expected
    finally:
        with TestClient(create_app(settings)) as client:
            client.delete(prefix)
