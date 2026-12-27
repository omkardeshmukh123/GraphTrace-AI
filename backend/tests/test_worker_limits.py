import io
import subprocess
import sys

import pytest
from fastapi.testclient import TestClient

from backend.app.analysis_jobs import AnalysisJobs
from backend.app.config import Settings
from backend.app.graph.store import LocalGraphStore
from backend.app.main import create_app
from backend.app.source_retention import git_source_archive_path, retain_git_archive
from backend.tests.test_hardening import PARSER, archive


@pytest.mark.parametrize("platform, expected", [("linux", 2048), ("win32", 1024)])
def test_platform_parser_budget(platform, expected, monkeypatch):
    monkeypatch.delenv("GRAPHTRACE_PARSER_MEMORY_MB", raising=False)
    monkeypatch.setattr(sys, "platform", platform)
    assert Settings(_env_file=None).parser_memory_mb == expected
    monkeypatch.setenv("GRAPHTRACE_PARSER_MEMORY_MB", "1536")
    assert Settings(_env_file=None).parser_memory_mb == 1536


def test_default_worker_import_preserves_typescript_calls(tmp_path, monkeypatch):
    monkeypatch.delenv("GRAPHTRACE_PARSER_MEMORY_MB", raising=False)
    settings = Settings(_env_file=None, data_dir=tmp_path, store="local", parser=PARSER)
    files = archive({"src/run.ts": "import { validate } from './check';\nexport function run() { return validate(); }\n",
                     "src/check.ts": "export function validate() { return true; }\n"})
    with TestClient(create_app(settings)) as client:
        result = client.post("/projects/analyze", files=files)
        assert result.status_code == 201, result.text
        graph = client.get(f"/projects/{result.json()['id']}/graph").json()
        functions = {node["name"]: node["id"] for node in graph["nodes"] if node["type"] == "FUNCTION"}
        assert set(functions) == {"run", "validate"}
        assert any(edge["type"] == "CALLS" and edge["source"] == functions["run"]
                   and edge["target"] == functions["validate"] for edge in graph["relationships"])


@pytest.mark.skipif(sys.platform not in {"win32", "linux"}, reason="Windows or Linux only")
def test_worker_rejects_large_allocation_in_child_only():
    probe = """
from backend.app.parser_limits import apply_limit
apply_limit(128)
try:
    block = bytearray(160 * 1024 * 1024)
except MemoryError:
    print('blocked')
"""
    result = subprocess.run([sys.executable, "-c", probe], capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "blocked"


def test_interrupted_publication_cleans_owned_temp_only(tmp_path):
    settings = Settings(_env_file=None, data_dir=tmp_path, store="local")
    jobs = AnalysisJobs(settings, LocalGraphStore(tmp_path))
    with jobs:
        with jobs._db() as db:
            db.execute("INSERT INTO jobs(id, project, state, stage, repository) VALUES "
                       "('job', 'unfinished', 'running', 'publishing', X'01')")
    retain_git_archive(settings, "unfinished", io.BytesIO(b"partial"))
    target = git_source_archive_path(settings, "unfinished")
    pending = target.with_name(target.name + ".part-test.tmp")
    pending.write_bytes(b"partial")
    unrelated = target.parent / "other.tmp"
    unrelated.write_bytes(b"other")
    with jobs:
        assert jobs.get("job")["error"] == "interrupted"
        assert not target.exists() and not pending.exists()
        assert unrelated.read_bytes() == b"other"
        with jobs._db() as db:
            assert db.execute("SELECT repository FROM jobs").fetchone()[0] is None
    with jobs:
        assert jobs.get("job")["state"] == "failed"


def test_restart_keeps_published_snapshot_and_source(tmp_path):
    from backend.app.models import ArtifactGraph, Node

    settings = Settings(_env_file=None, data_dir=tmp_path, store="local")
    store = LocalGraphStore(tmp_path)
    jobs = AnalysisJobs(settings, store)
    with jobs:
        with jobs._db() as db:
            db.execute("INSERT INTO jobs(id, project, state, stage) VALUES "
                       "('job', 'saved', 'running', 'publishing')")
        retain_git_archive(settings, "saved", io.BytesIO(b"original"))
        store.save(ArtifactGraph(project_id="saved", nodes=[Node(id="saved", type="PROJECT", name="Saved")]))
    with jobs:
        assert jobs.get("job")["state"] == "completed"
        assert jobs.get("job")["project_id"] == "saved"
        assert git_source_archive_path(settings, "saved").read_bytes() == b"original"
        assert store.get("saved").nodes[0].name == "Saved"
