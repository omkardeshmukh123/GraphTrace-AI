import io
import json
import os
import stat
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from threading import Barrier
from urllib.parse import urlsplit
from uuid import uuid4
from zipfile import ZipFile, ZipInfo

import pytest
from fastapi.testclient import TestClient
from neo4j.exceptions import ServiceUnavailable

from backend.app.config import Settings
from backend.app.graph.store import LocalGraphStore
from backend.app.main import create_app
from backend.app.models import ArtifactGraph, Node
from scripts.make_demo import demo_graph


@pytest.fixture
def settings(tmp_path):
    return Settings(_env_file=None, data_dir=tmp_path, store="local", parser="", graph_writer="")


@pytest.fixture
def client(settings):
    with TestClient(create_app(settings)) as active:
        yield active


@pytest.fixture
def phase4_neo4j_settings(tmp_path):
    uri = os.environ.get("GRAPHTRACE_PHASE4_NEO4J_URI")
    if not uri:
        pytest.skip("Needs an explicitly configured disposable Neo4j instance")
    parsed_uri = urlsplit(uri)
    assert parsed_uri.scheme == "bolt" and parsed_uri.hostname in {"127.0.0.1", "::1", "localhost"}
    return Settings(
        _env_file=None, store="neo4j", data_dir=tmp_path, neo4j_uri=uri,
        neo4j_username="neo4j", neo4j_password=os.environ.get("GRAPHTRACE_PHASE4_NEO4J_PASSWORD", ""),
        neo4j_database="neo4j", graph_writer="backend.knowledge_graph.graph_writer:write_graph",
    )


@pytest.fixture
def seeded(client):
    assert client.post("/projects/import", json=demo_graph().model_dump()).status_code == 201
    return client


def zip_bytes(entries):
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        for name, content in entries:
            if isinstance(name, str):
                info = ZipInfo(name)
                # Preserve raw ZIP names instead of the Windows writer normalizing them.
                info.filename = name
                archive.writestr(info, content)
            else:
                archive.writestr(name, content)
    return output.getvalue()


@pytest.fixture
def integrated(settings, monkeypatch):
    def parse(*, project_id, repository_root, requirements_text):
        assert (repository_root / "auth.py").read_text() == "def login(): pass"
        return ArtifactGraph(project_id=project_id, nodes=[
            Node(id=project_id, type="PROJECT", name="Uploaded sample"),
            Node(id="login", type="FUNCTION", name="login", properties={"reference": "auth.py::login"}),
            Node(id="req", type="REQUIREMENT", name="Login", properties={"reference": "REQ-001", "description": requirements_text}),
        ])
    monkeypatch.setattr("backend.app.analysis.load_plugin", lambda *args: parse)
    def run_fixture(_parser, project_id, root, requirements, _workspace, _timeout, _check_cancel, **limits):
        return ArtifactGraph.model_validate(
            parse(project_id=project_id, repository_root=root, requirements_text=requirements)
        )
    monkeypatch.setattr("backend.app.analysis.run_parser", run_fixture)
    with TestClient(create_app(settings)) as active:
        yield active


def test_health_and_openapi(client):
    assert client.get("/health").json() == {"status": "ok", "store": "local", "parser_configured": False}
    assert client.get("/health/ready").status_code == 200
    assert "/projects/analyze" in client.get("/openapi.json").json()["paths"]


def test_import_summary_filters_and_persistence(seeded, settings):
    project = seeded.get("/projects/demo").json()
    assert project["counts"]["REQUIREMENT"] == 2
    assert project["source"] == "hand_authored_demo"
    assert seeded.get("/projects").json() == [project]
    graph = seeded.get("/projects/demo/graph", params={"node_type": "CLASS", "relationship_type": "DEPENDS_ON"}).json()
    assert len(graph["nodes"]) == 2
    assert len(graph["relationships"]) == 1
    result = seeded.get("/projects/demo/graph", params={"search": "AUTHSERVICE"}).json()
    assert {n["id"] for n in result["nodes"]} == {"class-auth", "method-login"}
    assert LocalGraphStore(settings.data_dir).get("demo") == demo_graph()
    assert seeded.post("/projects/import", json=demo_graph().model_dump()).status_code == 409
    assert not list((settings.data_dir / "graphs").glob("*.tmp"))


def test_dependency_direction_depth_and_cycles(seeded):
    result = seeded.get("/projects/demo/dependencies/method-find", params={"direction": "upstream"}).json()
    assert result["distances"] == {"method-find": 0, "method-login": 1, "function-login": 2}
    result = seeded.get("/projects/demo/dependencies/function-login", params={"max_depth": 1}).json()
    assert result["distances"] == {"function-login": 0, "method-login": 1}
    assert result["depth_limited"] is True
    assert seeded.get("/projects/demo/dependencies/method-find").json()["distances"] == {"method-find": 0}
    graph = demo_graph().model_dump()
    graph["project_id"] = "cyclic"
    graph["nodes"][0]["id"] = "cyclic"
    for edge in graph["relationships"]:
        if edge["source"] == "demo":
            edge["source"] = "cyclic"
    graph["relationships"].append({"source": "method-find", "target": "function-login", "type": "CALLS"})
    assert seeded.post("/projects/import", json=graph).status_code == 201
    result = seeded.get("/projects/cyclic/dependencies/function-login").json()
    assert len(result["nodes"]) == 3
    assert result["depth_limited"] is False


def test_shortest_paths(seeded):
    url = "/projects/demo/paths"
    params = {"source": "function-login", "target": "method-find"}
    assert seeded.get(url, params=params).json()["node_ids"] == ["function-login", "method-login", "method-find"]
    assert seeded.get(url, params={**params, "max_depth": 1}).json()["found"] is False
    reverse = {"source": "method-find", "target": "function-login"}
    assert seeded.get(url, params=reverse).json()["found"] is False
    assert seeded.get(url, params={**reverse, "directed": False}).json()["found"] is True
    assert seeded.get(url, params={"source": "method-find", "target": "method-find"}).json()["node_ids"] == ["method-find"]


def test_requirement_mapping_and_evidence(seeded):
    requirements = seeded.get("/projects/demo/requirements").json()
    assert [r["mapping_status"] for r in requirements] == ["mapped", "unmapped"]
    trace = seeded.get("/projects/demo/traceability/req-login").json()
    assert trace["implementation_ids"] == ["function-login"]
    assert ["req-login", "function-login", "method-login", "method-find"] in trace["evidence_paths"]
    unmapped = seeded.get("/projects/demo/traceability/req-audit").json()
    assert unmapped["mapping_status"] == "unmapped"
    assert unmapped["evidence_paths"] == []
    assert len(unmapped["nodes"]) == 1
    assert seeded.get("/projects/demo/traceability/class-auth").status_code == 422


def test_project_isolation(seeded):
    isolated = {"project_id": "other", "nodes": [{"id": "other", "name": "Other", "type": "PROJECT"}]}
    assert seeded.post("/projects/import", json=isolated).status_code == 201
    assert seeded.get("/projects/other/dependencies/method-find").status_code == 404
    assert seeded.get("/projects/other/requirements").json() == []
    assert len(seeded.get("/projects/other/graph").json()["nodes"]) == 1
    assert seeded.get("/projects/missing/graph").status_code == 404


def test_portable_storage_ids(client, settings):
    graph = {"project_id": "project:windows", "nodes": [{"id": "project:windows", "name": "Portable", "type": "PROJECT"}]}
    assert client.post("/projects/import", json=graph).status_code == 201
    assert client.get("/projects/project:windows").json()["id"] == "project:windows"
    assert client.get("/projects").json()[0]["id"] == "project:windows"
    assert all(":" not in path.name for path in (settings.data_dir / "graphs").iterdir())


@pytest.mark.parametrize("mutation", ["duplicate_node", "missing_endpoint", "duplicate_edge", "wrong_mapping", "no_project"])
def test_invalid_graph_contract(client, mutation):
    graph = demo_graph().model_dump()
    if mutation == "duplicate_node":
        graph["nodes"].append(graph["nodes"][0])
    elif mutation == "missing_endpoint":
        graph["relationships"][0]["target"] = "missing"
    elif mutation == "duplicate_edge":
        graph["relationships"].append(graph["relationships"][0])
    elif mutation == "wrong_mapping":
        graph["relationships"][-1]["source"] = "method-find"
    else:
        graph["nodes"].pop(0)
    result = client.post("/projects/import", json=graph)
    assert result.status_code == 422
    assert client.get("/projects").json() == []


def test_query_validation(seeded):
    assert seeded.get("/projects/demo/graph?node_type=INVALID").status_code == 422
    assert seeded.get("/projects/demo/dependencies/method-find?max_depth=999").status_code == 422
    assert seeded.get("/projects/demo/dependencies/method-find?direction=sideways").status_code == 422


def test_missing_parser_is_explicit(client):
    result = client.post("/projects/analyze", files={"repository": ("project.zip", zip_bytes([("auth.py", "pass")]))})
    assert result.status_code == 503
    assert result.json()["error"]["code"] == "integration_not_configured"
    assert client.get("/projects").json() == []


def test_upload_parser_mapping_and_cleanup(integrated, analysis_scratch):
    files = {
        "repository": ("project.zip", zip_bytes([("wrapped/auth.py", "def login(): pass")])),
        "requirements": ("requirements.md", "REQ-001: Login"),
        "mappings": ("mappings.json", json.dumps([{"requirement": "REQ-001", "implementation": "auth.py::login"}])),
    }
    response = integrated.post("/projects/analyze", files=files)
    assert response.status_code == 201, response.text
    project_id = response.json()["id"]
    assert response.json()["source"] == "repository"
    trace = integrated.get(f"/projects/{project_id}/traceability/req").json()
    assert trace["implementation_ids"] == ["login"]
    assert trace["relationships"][0]["properties"]["provenance"] == "manual"
    assert list(analysis_scratch.iterdir()) == []


@pytest.mark.parametrize("store_mode", ["local", "neo4j"])
def test_uploaded_sample_dependency_preserves_source_evidence(settings, store_mode, request):
    if store_mode == "neo4j":
        settings = request.getfixturevalue("phase4_neo4j_settings")
    sample = Path(__file__).resolve().parents[2] / "sample_project"
    entries = [(path.relative_to(sample).as_posix(), path.read_bytes())
               for path in sorted(sample.rglob("*")) if path.is_file()
               and "__pycache__" not in path.parts]
    settings.parser = "backend.artifact_intelligence.pipeline:parse_project"
    with TestClient(create_app(settings)) as active, ExitStack() as cleanup:
        response = active.post("/projects/analyze", files={
            "repository": ("sample.zip", zip_bytes(entries)),
            "requirements": ("requirements.md", (sample / "requirements.md").read_bytes()),
            "mappings": ("mappings.json", (sample / "mappings.json").read_bytes()),
        })
        assert response.status_code == 201, response.text
        project = f"/projects/{response.json()['id']}"
        cleanup.callback(active.delete, project)
        graph = active.get(f"{project}/graph").json()
        assert active.post("/projects/import", json=graph).status_code == 409
        assert active.get(f"{project}/graph").json() == graph
        nodes = {node["properties"].get("reference"): node for node in graph["nodes"]}
        login = nodes["src/auth_service.py::AuthService.login"]
        lookup = nodes["src/user_repository.py::UserRepository.find_by_username"]
        preview = active.get(f"{project}/graph/preview", params={"focus": login["id"], "limit": 100})
        assert preview.status_code == 200, preview.text
        assert preview.json()["nodes"][0]["id"] == login["id"]
        assert any(edge["source"] == login["id"] and edge["target"] == lookup["id"]
                   and edge["type"] == "CALLS" for edge in preview.json()["relationships"])
        summaries = active.get("/projects").json()
        assert next(summary for summary in summaries if summary["id"] == project.split("/")[-1]) == (
            active.get(project).json()
        )
        response = active.get(f"{project}/dependencies/{login['id']}", params={"max_depth": 1})
        trace = active.get(f"{project}/traceability/{nodes['REQ-001']['id']}").json()
        component = next(node for node in graph["nodes"] if node["type"] == "COMPONENT"
                         and node["properties"].get("folder") == "src")
        components = active.get(f"{project}/components").json()
        review = {"requirement_id": nodes["REQ-001"]["id"], "implementation_id": login["id"],
                  "version": 0, "decision": "remove", "note": "Acceptance fixture review"}
        removed = active.post(f"{project}/mapping-reviews", json=review)
        assert removed.status_code == 200, removed.text
        assert removed.json()["previous"] == "mapped"
        assert active.post(f"{project}/mapping-reviews", json=review).status_code == 409
        review.update(version=1, decision="map")
        assert active.post(f"{project}/mapping-reviews", json=review).status_code == 200
        assert active.get(f"{project}/mapping-reviews").json()["version"] == 2
        backup = active.get(f"{project}/backup").json()
        assert active.post("/projects/restore", json=backup).status_code == 409
        assert active.delete(project).status_code == 200
        assert active.post("/projects/restore", json=backup).status_code == 201
        assert active.get(f"{project}/mapping-reviews").json()["version"] == 2

    assert response.status_code == 200, response.text
    dependency = response.json()
    assert dependency["distances"].get(lookup["id"]) == 1
    assert all(node["properties"].get("path") not in {
        "src/order_service.py", "src/inventory_service.py",
    } for node in dependency["nodes"])
    edge = next(edge for edge in dependency["relationships"]
                if edge["source"] == login["id"] and edge["target"] == lookup["id"])
    assert edge["type"] == "CALLS"
    evidence = edge["properties"]
    source = (sample / evidence["path"]).read_text(encoding="utf-8").splitlines()
    assert "self.user_repository.find_by_username(username)" in source[evidence["line_start"] - 1]
    assert login["properties"]["line_start"] < evidence["line_start"] <= login["properties"]["line_end"]
    assert trace["implementation_ids"] == [login["id"]]
    architecture_path = next(path for path in trace["evidence_paths"] if component["id"] in path)
    assert architecture_path[0:2] == [nodes["REQ-001"]["id"], component["id"]]
    assert architecture_path[-1] == login["id"]
    directed_edges = {(edge["source"], edge["target"]) for edge in trace["relationships"]}
    assert all(pair in directed_edges for pair in zip(architecture_path, architecture_path[1:]))
    assert nodes["src/order_service.py"]["id"] not in {node["id"] for node in trace["nodes"]}
    summary = next(item for item in components if item["id"] == component["id"])
    assert summary["file_count"] == sum(name.startswith("src/") for name, _ in entries if name.endswith(".py"))


def test_phase4_neo4j_rollback_and_legacy_read(phase4_neo4j_settings, monkeypatch):
    from backend.knowledge_graph import graph_writer

    project_id = f"phase4-{uuid4().hex}"
    graph = {
        "project_id": project_id,
        "nodes": [
            {"id": project_id, "type": "PROJECT", "name": "Legacy"},
            {"id": "app", "type": "FILE", "name": "app.py", "properties": {"path": "backend/app.py"}},
        ],
        "relationships": [{"source": project_id, "target": "app", "type": "CONTAINS"}],
    }
    original_write = graph_writer._create_relationships_batch

    def fail_after_writes(tx, relationships, project_id):
        original_write(tx, relationships, project_id)
        raise RuntimeError("Intentional rollback after graph writes")

    app = create_app(phase4_neo4j_settings)
    path = f"/projects/{project_id}"
    with TestClient(app, raise_server_exceptions=False) as active, ExitStack() as cleanup:
        cleanup.callback(active.delete, path)
        with monkeypatch.context() as patch:
            patch.setattr(graph_writer, "_create_relationships_batch", fail_after_writes)
            assert active.post("/projects/import", json=graph).status_code == 500
        assert active.get(f"{path}/graph").status_code == 404
        assert active.post("/projects/import", json=graph).status_code == 201
        before = app.state.store.get(project_id)
        assert active.get(f"{path}/architecture").json()["stats"]["total_components"] == 1
        assert app.state.store.get(project_id) == before


def test_local_create_only_when_hardlinks_unavailable(tmp_path, monkeypatch):
    from backend.app.errors import AppError
    from backend.app.graph.store import LocalGraphStore
    from backend.app.models import ArtifactGraph, Node

    store = LocalGraphStore(tmp_path)
    graph = ArtifactGraph(project_id="same", nodes=[Node(id="same", type="PROJECT", name="A")])
    barrier = Barrier(2, timeout=5)
    original = os.replace

    def unavailable(*args):
        raise NotImplementedError("no hard links")

    def simultaneous_replace(*args):
        barrier.wait()
        original(*args)

    monkeypatch.setattr(os, "link", unavailable)
    monkeypatch.setattr(os, "replace", simultaneous_replace)

    def publish(_):
        try:
            store.save(graph)
            return 201
        except AppError as error:
            return error.status

    with ThreadPoolExecutor(max_workers=2) as workers:
        statuses = sorted(workers.map(publish, range(2)))
    if os.name == "nt":
        assert statuses == [201, 409]
        assert store.get("same") == graph
    else:
        assert statuses == [503, 503]
        assert store.list_projects() == []


def test_phase4_neo4j_concurrent_duplicate_import_is_a_conflict(phase4_neo4j_settings, monkeypatch):
    from backend.knowledge_graph import graph_writer

    project_id = f"phase4-{uuid4().hex}"
    graph = {"project_id": project_id, "nodes": [{"id": project_id, "type": "PROJECT", "name": "Concurrent"}]}
    original_create = graph_writer._create_node
    both_checked = Barrier(2, timeout=10)

    def create_together(tx, node, project_id):
        # Synchronize after both transactions have passed the initial existence check.
        both_checked.wait()
        return original_create(tx, node, project_id)

    monkeypatch.setattr(graph_writer, "_create_node", create_together)
    with TestClient(create_app(phase4_neo4j_settings)) as active, ExitStack() as cleanup:
        cleanup.callback(active.delete, f"/projects/{project_id}")
        with ThreadPoolExecutor(max_workers=2) as workers:
            responses = list(workers.map(lambda _: active.post("/projects/import", json=graph), range(2)))
        assert sorted(response.status_code for response in responses) == [201, 409]
        assert active.get(f"/projects/{project_id}").json()["node_count"] == 1


@pytest.mark.parametrize("name", ["../escape.py", "/escape.py", "C:/escape.py", "folder\\escape.py", "CON.py", "folder/../escape.py", "folder./escape.py"])
def test_zip_unsafe_paths(integrated, analysis_scratch, name):
    response = integrated.post("/projects/analyze", files={"repository": ("project.zip", zip_bytes([(name, "pass")]))})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "unsafe_archive"
    assert list(analysis_scratch.iterdir()) == []
    assert integrated.get("/projects").json() == []


def test_symlink_case_collision_and_bad_zip(integrated):
    symlink = ZipInfo("link.py")
    symlink.create_system = 3
    symlink.external_attr = (stat.S_IFLNK | 0o777) << 16
    for content in [zip_bytes([(symlink, "../outside")]), zip_bytes([("a/file.py", "pass"), ("A/other.py", "pass")]), b"not a ZIP"]:
        assert integrated.post("/projects/analyze", files={"repository": ("project.zip", content)}).status_code == 422


def test_extraction_limits(integrated, settings, analysis_scratch):
    settings.max_extracted_bytes = 4
    response = integrated.post("/projects/analyze", files={"repository": ("project.zip", zip_bytes([("auth.py", "def login(): pass")]))})
    assert response.status_code == 413
    assert list(analysis_scratch.iterdir()) == []


def test_unresolved_mapping_is_atomic(integrated, analysis_scratch):
    response = integrated.post("/projects/analyze", files={
        "repository": ("project.zip", zip_bytes([("auth.py", "def login(): pass")])),
        "mappings": ("mapping.json", '[{"requirement":"missing","implementation":"login"}]'),
    })
    assert response.status_code == 422
    assert integrated.get("/projects").json() == []
    assert list(analysis_scratch.iterdir()) == []


def test_parser_failure_cleans_up(integrated, analysis_scratch, monkeypatch):
    def fail(*args):
        raise ValueError("invalid graph")
    monkeypatch.setattr("backend.app.analysis.run_parser", fail)
    result = integrated.post("/projects/analyze", files={"repository": ("project.zip", zip_bytes([("auth.py", "pass")]))})
    assert result.status_code == 502
    assert integrated.get("/projects").json() == []
    assert list(analysis_scratch.iterdir()) == []


def test_neo4j_unavailable_returns_503(client, monkeypatch):
    def fail():
        raise ServiceUnavailable("Do not expose connection details")
    monkeypatch.setattr(client.app.state.store, "ping", fail)
    result = client.get("/health/ready")
    assert result.status_code == 503
    assert "connection details" not in result.text


def test_cors(client):
    result = client.options("/projects", headers={"Origin": "http://localhost:3000", "Access-Control-Request-Method": "GET"})
    assert result.headers["access-control-allow-origin"] == "http://localhost:3000"


def test_total_body_limit(client, settings):
    limit = settings.max_upload_bytes + 2 * settings.max_sidecar_bytes + 1024 * 1024
    result = client.post("/projects/import", content=b"x" * (limit + 1), headers={"Content-Type": "application/json"})
    assert result.status_code == 413


def test_multipart_body_limit(client, settings):
    limit = settings.max_upload_bytes + 2 * settings.max_sidecar_bytes + 1024 * 1024
    result = client.post("/projects/analyze", files={"repository": ("project.zip", b"x" * limit)})
    assert result.status_code == 413


@pytest.mark.parametrize("mappings", ["not json", "{}", '[{"requirement":"REQ-001"}]'])
def test_invalid_mapping_file(integrated, mappings):
    result = integrated.post("/projects/analyze", files={
        "repository": ("project.zip", zip_bytes([("auth.py", "def login(): pass")])),
        "mappings": ("mapping.json", mappings),
    })
    assert result.status_code == 422
    assert integrated.get("/projects").json() == []


def test_delete_project(seeded):
    assert seeded.get("/projects/demo").status_code == 200
    res = seeded.delete("/projects/demo")
    assert res.status_code == 200
    assert res.json() == {"status": "deleted", "id": "demo"}
    assert seeded.get("/projects/demo").status_code == 404
    assert seeded.delete("/projects/demo").status_code == 404
