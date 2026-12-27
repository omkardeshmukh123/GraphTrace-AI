import io
from zipfile import ZipFile

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app


PARSER = "backend.artifact_intelligence.pipeline:parse_project"


def archive(entries):
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as zipped:
        for path, text in entries.items():
            zipped.writestr(path, text)
    return {"repository": ("sample.zip", buffer.getvalue(), "application/zip")}


def test_upload_excludes_sensitive_and_large_files_before_parsing(tmp_path, analysis_scratch):
    settings = Settings(_env_file=None, data_dir=tmp_path, parser=PARSER,
                        archive_excludes=["private"], max_parse_file_bytes=128)
    files = archive({
        "repo/app.py": "def login(): pass",
        "repo/.env.production": "SECRET_FIXTURE=secret",
        "repo/keys/service.pem": "PRIVATE_KEY_FIXTURE",
        "repo/private/hidden.md": "# PRIVATE_DOC_FIXTURE",
        "repo/oversized.md": "X" * 129,
    })
    with TestClient(create_app(settings)) as client:
        result = client.post("/projects/analyze", files=files)
        assert result.status_code == 201, result.text
        data = result.json()
        assert data["analysis"]["exclusions"] == {"private_path": 3, "file_size": 1}
        graph = client.get(f"/projects/{data['id']}/graph")
        assert all(marker not in graph.text for marker in ("SECRET_FIXTURE", "PRIVATE_KEY_FIXTURE",
                                                           "PRIVATE_DOC_FIXTURE", "oversized.md"))
        assert list(analysis_scratch.iterdir()) == []


def test_parser_timeout_publishes_nothing(tmp_path, analysis_scratch):
    settings = Settings(_env_file=None, data_dir=tmp_path, parser=PARSER, parser_timeout_seconds=0.001)
    with TestClient(create_app(settings)) as client:
        response = client.post("/projects/analyze", files=archive({"app.py": "def login(): pass"}))
        assert response.status_code == 504
        assert response.json()["error"]["code"] == "parser_timeout"
        assert client.get("/projects").json() == []
        assert list(analysis_scratch.iterdir()) == []


def test_upload_scratch_stays_outside_the_checkout(tmp_path, monkeypatch):
    from backend.app import analysis

    checkout = tmp_path / "checkout"
    settings = Settings(_env_file=None, data_dir=checkout / ".data", parser=PARSER)
    workspaces = []
    run_parser = analysis.run_parser

    def observe(parser_path, project_id, root, requirements, workspace, timeout, check_cancel, **limits):
        workspaces.append(workspace)
        assert (root / "app.py").is_file()
        return run_parser(parser_path, project_id, root, requirements, workspace, timeout, check_cancel, **limits)

    monkeypatch.setattr(analysis, "run_parser", observe)
    with TestClient(create_app(settings)) as client:
        response = client.post("/projects/analyze", files=archive({"archive-root/app.py": "def login(): pass"}))
        assert response.status_code == 201, response.text
    assert len(workspaces) == 1
    assert not workspaces[0].is_relative_to(checkout)
    assert not workspaces[0].exists()


def test_delete_preflight_respects_origins(tmp_path):
    settings = Settings(_env_file=None, data_dir=tmp_path)
    with TestClient(create_app(settings)) as client:
        request = {"Access-Control-Request-Method": "DELETE"}
        allowed = client.options("/projects/sample", headers={**request, "Origin": "http://localhost:5173"})
        denied = client.options("/projects/sample", headers={**request, "Origin": "http://unknown.test"})
        assert allowed.status_code == 200
        assert allowed.headers["access-control-allow-origin"] == "http://localhost:5173"
        assert denied.status_code == 400 and "access-control-allow-origin" not in denied.headers


def test_provider_queue_releases_permit_after_timeout():
    from backend.app.provider import ProviderBusy, ProviderRuntime

    settings = Settings(_env_file=None, provider_concurrency=1, provider_queue_size=0)
    with ProviderRuntime(settings) as runtime:
        with runtime.slot():
            with pytest.raises(ProviderBusy):
                with runtime.slot():
                    pytest.fail("Saturated provider accepted another request")
        with pytest.raises(TimeoutError):
            with runtime.slot():
                raise TimeoutError
        with runtime.slot():
            pass


def test_embedding_vectors_survive_backend_restart(tmp_path, monkeypatch):
    import httpx

    calls = []

    def embed(_runtime, url, **kwargs):
        inputs = kwargs["json"]["input"]
        calls.extend(inputs)
        return httpx.Response(200, json={"embeddings": [[1.0, 0.0] for _ in inputs]},
                              request=httpx.Request("POST", url))

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", embed)
    settings = Settings(_env_file=None, data_dir=tmp_path, parser=PARSER)
    with TestClient(create_app(settings)) as client:
        data = client.post("/projects/analyze", files=archive({"app.py": "pass", "guide.md": "# Guide"})).json()
        url = f"/projects/{data['id']}/documentation/search"
        assert client.post(url, json={"search": "first"}).json()["search_mode"] == "semantic"
    first_count = len(calls)
    with TestClient(create_app(settings)) as client:
        assert client.post(url, json={"search": "second"}).json()["search_mode"] == "semantic"
        assert calls[first_count:] == ["second"]
        assert client.delete(f"/projects/{data['id']}").status_code == 200
        from sqlite3 import connect
        with connect(tmp_path / "embeddings.sqlite3") as database:
            assert database.execute("SELECT count(*) FROM vectors").fetchone()[0] == 0


def test_cache_payload_eviction_and_project_scope(tmp_path):
    from backend.app.graph.embedding_cache import EmbeddingCache

    settings = Settings(_env_file=None, data_dir=tmp_path, embedding_cache_bytes=10)
    cache = EmbeddingCache(settings)
    key = cache.key("document contents")
    cache.write("a", {key: (1.0, 0.0)})
    assert cache.read("b", [key]) == {}
    cache.write("b", {key: (0.0, 1.0)})
    assert cache.read("b", [key]) == {key: (0.0, 1.0)}
    assert cache.read("a", [key]) == {}
    settings.ollama_embedding_model = "other-embedding"
    assert EmbeddingCache(settings).key("document contents") != key


def test_slow_embedding_does_not_hold_other_project(tmp_path, monkeypatch):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Event

    import httpx
    from backend.artifact_intelligence.pipeline import parse_project

    entered, release = Event(), Event()
    requests = []

    def embed(_runtime, url, **kwargs):
        chunks = kwargs["json"]["input"]
        requests.extend(chunks)
        if any("Slow content" in chunk for chunk in chunks):
            entered.set()
            assert release.wait(5)
        return httpx.Response(200, request=httpx.Request("POST", url),
                              json={"embeddings": [[1, 0] for _ in chunks]})

    monkeypatch.setattr("backend.app.provider.ProviderRuntime.post", embed)
    settings = Settings(_env_file=None, data_dir=tmp_path / "data")
    with TestClient(create_app(settings)) as client, ThreadPoolExecutor(max_workers=3) as workers:
        for project, content in [("slow", "Slow content"), ("fast", "Quick content")]:
            root = tmp_path / project
            root.mkdir()
            (root / "guide.md").write_text(f"# {content}", encoding="utf-8")
            graph = parse_project(project_id=project, repository_root=root, requirements_text=None)
            assert client.post("/projects/import", json=graph.model_dump()).status_code == 201

        def search(project):
            return client.post(f"/projects/{project}/documentation/search", json={"search": "Find"})

        slow = workers.submit(search, "slow")
        try:
            assert entered.wait(3)
            duplicate = workers.submit(search, "slow")
            assert workers.submit(search, "fast").result(timeout=2).json()["search_mode"] == "semantic"
        finally:
            release.set()
        assert slow.result().json()["search_mode"] == duplicate.result().json()["search_mode"] == "semantic"
        assert sum("Slow content" in item for item in requests) == 1


def test_graph_preview_respects_bounds_and_scope(tmp_path):
    from scripts.make_demo import demo_graph

    with TestClient(create_app(Settings(_env_file=None, data_dir=tmp_path))) as client:
        graph = demo_graph()
        assert client.post("/projects/import", json=graph.model_dump()).status_code == 201
        url = f"/projects/{graph.project_id}/graph/preview"
        first = client.get(url, params={"limit": 5}).json()
        assert first["truncated"] and len(first["nodes"]) == 5
        target = graph.relationships[-1].target
        rooted = client.get(url, params={"limit": 5, "focus": target})
        assert rooted.status_code == 200
        ids = {node["id"] for node in rooted.json()["nodes"]}
        assert target in ids and len(ids) <= 5
        assert all(edge["source"] in ids and edge["target"] in ids for edge in rooted.json()["relationships"])
        assert client.get(url, params={"focus": "another-project-node"}).status_code == 404


def test_analysis_jobs_are_retry_safe(tmp_path):
    from time import monotonic, sleep

    settings = Settings(_env_file=None, data_dir=tmp_path, parser=PARSER)
    with TestClient(create_app(settings)) as client:
        endpoint = "/analysis-jobs"
        headers = {"Idempotency-Key": "same-upload"}
        files = archive({"app.py": "def login(): pass"})
        response = client.post(endpoint, files=files, headers=headers)
        assert response.status_code == 202, response.text
        job_id = response.json()["id"]
        assert client.post(endpoint, files=files, headers=headers).json()["id"] == job_id
        assert client.post(endpoint, files=archive({"other.py": "pass"}), headers=headers).status_code == 409
        deadline = monotonic() + 10
        while monotonic() < deadline:
            job = client.get(f"{endpoint}/{job_id}").json()
            if job["state"] in {"completed", "failed"}:
                break
            sleep(0.02)
        assert job["state"] == "completed", job
        duplicate = client.post(endpoint, files=files, headers={"Idempotency-Key": "new-upload"})
        assert duplicate.status_code == 409, duplicate.text
        assert duplicate.json()["error"]["code"] == "duplicate_repository"
        assert len(client.get("/projects").json()) == 1
    with TestClient(create_app(settings)) as client:
        assert client.get(f"{endpoint}/{job_id}").json()["project_id"] == job["project_id"]
        assert client.post(endpoint, files=files, headers={"Idempotency-Key": "after-restart"}).status_code == 409
        assert client.post(endpoint, files=archive({"app.py": "def logout(): pass"}),
                           headers={"Idempotency-Key": "different-upload"}).status_code == 202
        assert client.delete(f"/projects/{job['project_id']}").status_code == 200
        assert client.get(f"{endpoint}/{job_id}").status_code == 404
        assert client.post(endpoint, files=files, headers={"Idempotency-Key": "after-delete"}).status_code == 202


def test_running_analysis_can_cancel_before_publication(tmp_path, monkeypatch, analysis_scratch):
    from threading import Event
    from time import sleep

    parsing = Event()

    def wait_for_cancel(_parser, _id, _root, _requirements, _workspace, _timeout, check_cancel, **limits):
        parsing.set()
        for _ in range(500):
            sleep(0.01)
            check_cancel()
        pytest.fail("Parser did not observe cancellation")

    monkeypatch.setattr("backend.app.analysis.run_parser", wait_for_cancel)
    settings = Settings(_env_file=None, data_dir=tmp_path, parser=PARSER)
    with TestClient(create_app(settings)) as client:
        files = archive({"app.py": "pass"})
        result = client.post("/analysis-jobs", files=files,
                             headers={"Idempotency-Key": "cancel-test"})
        assert parsing.wait(5)
        job_url = f"/analysis-jobs/{result.json()['id']}"
        duplicate = client.post("/analysis-jobs", files=files,
                                headers={"Idempotency-Key": "parallel-upload"})
        assert duplicate.status_code == 409
        assert "already in progress" in duplicate.json()["error"]["message"]
        assert client.delete(job_url).json()["state"] == "cancelled"
    assert list(analysis_scratch.iterdir()) == []
    with TestClient(create_app(settings)) as client:
        assert client.get("/projects").json() == []


def test_source_excerpt_and_backup_round_trip(tmp_path):
    settings = Settings(_env_file=None, data_dir=tmp_path, parser=PARSER)
    with TestClient(create_app(settings)) as client:
        response = client.post("/projects/analyze", files=archive({"app.py": "def login():\n    return True\n"}))
        assert response.status_code == 201
        project = response.json()["id"]
        url = f"/projects/{project}"
        hits = client.get(f"{url}/entities", params={"search": "login"}).json()["entities"]
        node = next(node for node in hits if node["type"] == "FUNCTION")
        source = client.get(f"{url}/source/{node['id']}").json()
        assert source["status"] == "available"
        assert source["path"] == "app.py" and source["line_start"] == 1
        assert "return True" in source["text"]
        assert all("source_excerpt" not in node["properties"] for node in client.get(f"{url}/graph").json()["nodes"])
        backup = client.get(f"{url}/backup").json()
        assert client.post("/projects/restore", json=backup).status_code == 409
        assert client.delete(url).status_code == 200
        assert client.post("/projects/restore", json=backup).status_code == 201
        assert client.get(f"{url}/source/{node['id']}").json() == source


def test_legacy_graph_at_node_limit_keeps_stored_nodes_readable():
    from backend.app.graph.queries import ensure_architecture
    from backend.app.models import ArtifactGraph, Node

    graph = ArtifactGraph(project_id="legacy-limit", nodes=[
        Node(id="legacy-limit", type="PROJECT", name="Legacy project"),
        *(Node(id=f"file-{i}", type="FILE", name=f"file-{i}.py") for i in range(4999)),
    ])
    assert ensure_architecture(graph) == graph


def test_publishing_job_survives_transient_store_error(tmp_path):
    from unittest.mock import Mock
    import sqlite3
    import pytest
    from backend.app.analysis_jobs import AnalysisJobs
    from backend.app.config import Settings
    from backend.app.errors import AppError

    store = Mock()
    jobs = AnalysisJobs(Settings(_env_file=None, data_dir=tmp_path), store)
    with jobs:
        with sqlite3.connect(jobs.path) as db:
            db.execute("INSERT INTO jobs(id,project,state,stage) VALUES ('j','p','running','publishing')")
    store.get.side_effect = AppError(503, "graph_unavailable", "temporarily unavailable")
    with pytest.raises(AppError):
        with jobs:
            pass
    store.get.side_effect = None
    with jobs:
        assert jobs.get("j")["state"] == "completed"
