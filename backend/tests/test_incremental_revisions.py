"""C4 oracle: a separate, cold parse is authoritative for a revised snapshot."""

from collections import Counter
from contextlib import ExitStack
import json

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.graph.project_evidence import retain_excerpts
from backend.app.main import create_app
from backend.artifact_intelligence.pipeline import parse_project
from backend.tests.test_api import phase4_neo4j_settings  # noqa: F401 - register disposable fixture
from backend.tests.test_hardening import PARSER, archive


def rebuild(root, files, project_id):
    """Use a new tree, no retained parser state and no store writes."""
    for path, content in files.items():
        target = root / path
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(content.encode("utf-8"))
    graph = parse_project(project_id=project_id, repository_root=root, requirements_text=None)
    return retain_excerpts(graph, root)


def normalized(graph):
    """Drop only publication metadata and snapshot-specific opaque IDs."""
    def record(value):
        return json.dumps(value, sort_keys=True, ensure_ascii=False)

    by_id = {}
    for node in graph.nodes:
        properties = dict(node.properties)
        name = node.name
        if node.id == graph.project_id:
            name = "snapshot"
            for key in ("source", "revision_baseline_id", "analysis", "extraction", "git_revision"):
                properties.pop(key, None)
        by_id[node.id] = record([node.type, name, properties])
    assert all(edge.source in by_id and edge.target in by_id for edge in graph.relationships)
    edges = Counter((by_id[edge.source], edge.type, by_id[edge.target], record(edge.properties))
                    for edge in graph.relationships)
    return graph.schema_version, Counter(by_id.values()), edges


def assert_same_extraction(actual, expected):
    assert normalized(actual) == normalized(expected)


BASE = {
    "service.py": "def charge(): return 1\n",
    "caller.py": "from service import charge\n\ndef checkout(): return charge()\n",
    "obsolete.py": "def remove_me(): return 0\n",
    "old.py": "def moved(): return 11\n",
    "stable.py": "def unchanged(): return 3\n",
    "tests/test_checkout.py": "from caller import checkout\n\ndef test_checkout(): assert checkout()\n",
    "README.md": "# Checkout\nSee caller.py and service.py.\n",
}


def test_clean_comparison_catches_changed_and_stale_evidence(tmp_path):
    files = {**BASE, "service.py": "def debit(): return 2\n",
             "added.py": "def added(): return 7\n", "new.py": BASE["old.py"]}
    del files["old.py"], files["obsolete.py"]
    old = rebuild(tmp_path / "before" / "repo", BASE, "old")
    new = rebuild(tmp_path / "after" / "repo", files, "new")
    independent = rebuild(tmp_path / "clean" / "repo", files, "clean")
    assert_same_extraction(new, independent)
    with pytest.raises(AssertionError):
        assert_same_extraction(old, new)

    def calls(snapshot):
        names = {node.id: node.name for node in snapshot.nodes}
        return {(names[edge.source], names[edge.target]) for edge in snapshot.relationships if edge.type == "CALLS"}

    assert ("checkout", "charge") in calls(old)
    assert ("checkout", "debit") not in calls(new)
    assert ("checkout", "charge") not in calls(new)
    assert {"added", "moved", "debit", "unchanged"} <= {node.name for node in new.nodes}
    assert {"charge", "remove_me"}.isdisjoint(node.name for node in new.nodes)
    assert not any(node.properties.get("path") == "old.py" for node in new.nodes)
    target = next(node for node in new.nodes if node.name == "unchanged")
    altered = target.model_copy(update={"properties": {**target.properties, "line_start": 99}})
    stale = new.model_copy(update={"nodes": [altered if node == target else node for node in new.nodes]})
    with pytest.raises(AssertionError):
        assert_same_extraction(stale, independent)
    for damaged in (new.model_copy(update={"relationships": new.relationships[:-1]}),
                    new.model_copy(update={"nodes": new.nodes[:-1]})):
        with pytest.raises(AssertionError):
            assert_same_extraction(damaged, independent)


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_published_draft_matches_cold_parse(tmp_path, request, store):
    settings = (Settings(_env_file=None, data_dir=tmp_path / "local", store="local", parser=PARSER)
                if store == "local" else request.getfixturevalue("phase4_neo4j_settings").model_copy(update={"parser": PARSER}))
    files = {**BASE, "service.py": "def debit(): return 9\n"}
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        response = client.post("/projects/analyze", files=archive(BASE))
        assert response.status_code == 201, response.text
        original = response.json()["id"]
        cleanup.callback(client.delete, f"/projects/{original}")
        previous = client.app.state.store.get(original)
        payload = {"files": [{"path": "service.py", "original": BASE["service.py"], "draft": files["service.py"]}]}
        url = f"/projects/{original}/draft/revision"
        published = client.post(url, json=payload)
        assert published.status_code == 201, published.text
        current = published.json()["id"]
        cleanup.callback(client.delete, f"/projects/{current}")
        graph = client.app.state.store.get(current)
        # This is read from the real worker, not inferred by comparing graph nodes.
        root = next(node for node in graph.nodes if node.id == current)
        stats = root.properties["extraction"]
        assert stats["reused_files"] == 5
        def summary(snapshot):
            response = client.post(f"/projects/{snapshot}/ask", json={"question": "Summarize module caller.py"})
            response.raise_for_status()
            return response.json()

        prior = summary(original)
        revised = summary(current)
        assert any("checkout" in claim["text"] and "charge" in claim["text"]
                   for claim in prior["answer"]["claims"])
        assert any(row["edge_types"] == ["CALLS"] and row["path"] == "service.py"
                   for row in prior["evidence"]["highlights"])
        assert not revised["evidence"]["highlights"]
        assert "no direct calls" in str(revised["answer"]["claims"]).lower()
        assert summary(original)["answer"] == prior["answer"]
        assert stats["extracted_files"] == 1
        assert stats["reused"]["pytest"] == 1
        assert stats["reused"]["definitions"] >= 4
        assert stats["reused"]["symbols"] >= 4
        assert stats["reused"]["docstrings"] >= 4
        expected = rebuild(tmp_path / "fresh" / "repository", files, "rebuilt")
        assert_same_extraction(graph, expected)
        assert graph.project_id != original
        assert client.post(url, json=payload).status_code == 409
        assert client.app.state.store.get(original) == previous
        for snapshot, sources in [(original, BASE), (current, files)]:
            source = client.get(f"/projects/{snapshot}/file", params={"path":"service.py"})
            assert source.json()["text"] == sources["service.py"]



def test_versioned_input_never_reuses_wrong_facts():
    from backend.artifact_intelligence.extraction_cache import ExtractionCache, MAX_BYTES

    initial = ExtractionCache("tool-v1")
    initial.fact("x.py", b"same", "symbols", lambda: ["x"])
    encoded = initial.dump()
    restored = ExtractionCache.load("tool-v1", encoded)
    assert restored.fact("x.py", b"same", "symbols", lambda: pytest.fail("unexpected extraction")) == ["x"]
    for path, content in [("x.py", b"diff"), ("moved/x.py", b"same"), ("X.py", b"same")]:
        assert restored.fact(path, content, "symbols", lambda: ["new"]) == ["new"]
    for version, seed in [("tool-v2", encoded), ("tool-v1", b"{bad"),
                          ("tool-v1", None), ("tool-v1", b"x" * (MAX_BYTES + 1))]:
        fresh = ExtractionCache.load(version, seed)
        assert fresh.fact("x.py", b"same", "symbols", lambda: ["cold"]) == ["cold"]
        assert not fresh.hits


def test_mixed_tree_invalidations_match_rebuild(tmp_path):
    from backend.artifact_intelligence.extraction_cache import ExtractionCache
    from backend.app.graph.revisions import revision_items

    files = {**BASE, "stable.py": 'def unchanged():\n    """Stable help."""\n    return 3\n',
             "README.md": "# Checkout\nSee `service.py::charge`.\n",
             "tests/test_service.py": "from service import charge\n\ndef test_charge(): assert charge()\n",
             "routes.py": "from fastapi import FastAPI\napp = FastAPI()\n@app.get('/pay')\ndef pay(): pass\n"}
    with ExtractionCache("same").activate() as first:
        old = rebuild(tmp_path / "old" / "repo", files, "original")
    old_bytes = old.model_dump_json()
    assert any(edge.type == "REFERENCES" for edge in old.relationships)
    assert any(edge.type == "DOCUMENTED_BY" for edge in old.relationships)
    for label, replacement in [
        ("rename", "def debit(): return 1\n"),
        ("syntax", "def invalid(:\n"),
        ("ambiguous", "def charge(): return 1\ndef charge(): return 2\n"),
    ]:
        changed = {**files, "service.py": replacement, "added.py": "def extra(): pass\n",
                   "new.py": files["old.py"]}
        del changed["obsolete.py"], changed["old.py"]
        with ExtractionCache.load("same", first.dump()).activate() as warm:
            result = rebuild(tmp_path / label / "repo", changed, "warm")
        cold = rebuild(tmp_path / label / "cold" / "repo", changed, "cold")
        assert_same_extraction(result, cold)
        assert warm.reused == {"stable.py", "caller.py", "routes.py", "tests/test_checkout.py", "tests/test_service.py"}
        assert warm.extracted == {"added.py", "new.py", "service.py"}
        assert set(warm.entries) == set(warm.reused) | set(warm.extracted)
        assert old.model_dump_json() == old_bytes
        assert not any(edge.type == "REFERENCES" for edge in result.relationships)
        assert [item.model_dump(exclude={"before", "after"}) for item in revision_items(old, result)] == [
            item.model_dump(exclude={"before", "after"}) for item in revision_items(old, cold)]


def test_corrupt_retained_cache_reparses_without_changing_baseline(tmp_path):
    from zipfile import ZipFile
    from backend.app.source_retention import git_source_archive_path
    from backend.artifact_intelligence.extraction_cache import MEMBER

    settings = Settings(_env_file=None, data_dir=tmp_path / "local", store="local", parser=PARSER)
    with TestClient(create_app(settings)) as client:
        upload = client.post("/projects/analyze", files=archive(BASE))
        assert upload.status_code == 201
        original = upload.json()["id"]
        retained = git_source_archive_path(settings, original)
        with ZipFile(retained) as previous:
            members = {key: previous.read(key) for key in previous.namelist()}
        assert MEMBER in members
        members[MEMBER] = members[MEMBER].replace(b"unchanged", b"incorrect")
        with ZipFile(retained, "w") as damaged:
            for key, data in members.items():
                damaged.writestr(key, data)
        revised = "def debit(): return 3\n"
        response = client.post(f"/projects/{original}/draft/revision", json={"files": [
            {"path": "service.py", "original": BASE["service.py"], "draft": revised}]})
        assert response.status_code == 201, response.text
        graph = client.app.state.store.get(response.json()["id"])
        assert graph.nodes[0].properties["extraction"]["reused_files"] == 0
        assert_same_extraction(graph, rebuild(tmp_path / "repository", {**BASE, "service.py": revised}, "cold"))
        assert client.get(f"/projects/{original}/file", params={"path": "stable.py"}).json()["text"] == BASE["stable.py"]



@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_git_tree_reuse_and_move_matches_cold_build(tmp_path, request, store):
    from backend.tests.test_git_integration import git

    repo = tmp_path / "checkout"
    repo.mkdir()
    git(repo, "init", "-b", "main")
    git(repo, "config", "user.email", "test@example.invalid")
    git(repo, "config", "user.name", "Snapshot test")
    git(repo, "config", "core.autocrlf", "false")
    for path, content in BASE.items():
        target = repo / path
        target.parent.mkdir(exist_ok=True, parents=True)
        target.write_bytes(content.encode())
    git(repo, "add", ".")
    git(repo, "commit", "-m", "Original")
    baseline = git(repo, "rev-parse", "HEAD")
    files = {**BASE, "service.py": "def split(): return 1\n", "new.py": BASE["old.py"],
             "added.py": "def new_handler(): return 4\n"}
    del files["obsolete.py"], files["old.py"]
    git(repo, "mv", "old.py", "new.py")
    git(repo, "rm", "obsolete.py")
    for path in ("added.py", "service.py"):
        (repo / path).write_bytes(files[path].encode())
    git(repo, "add", ".")
    git(repo, "commit", "-m", "Revise service and move module")
    commit = git(repo, "rev-parse", "HEAD")
    settings = (Settings(_env_file=None, store="local", data_dir=tmp_path / "db", parser=PARSER,
                         git_repository_roots=[repo]) if store == "local" else
                request.getfixturevalue("phase4_neo4j_settings").model_copy(
                    update={"parser": PARSER, "git_repository_roots": [repo]}))
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        def publish(commit_id, **kwargs):
            response = client.post("/projects/git/analyze", data={
                "path": str(repo), "commit": commit_id, **kwargs})
            assert response.status_code == 201, response.text
            key = response.json()["id"]
            cleanup.callback(client.delete, f"/projects/{key}")
            return client.app.state.store.get(key)

        previous = publish(baseline)
        actual = publish(commit, baseline_commit=baseline)
        root = next(n for n in actual.nodes if n.id == actual.project_id)
        assert root.properties["git_revision"]["baseline_commit"] == baseline
        assert root.properties["git_revision"]["commit"] == commit
        assert root.properties["extraction"]["reused_files"] == 3
        assert root.properties["extraction"]["extracted_files"] == 3
        assert_same_extraction(actual, rebuild(tmp_path / "fresh" / "repository", files, "cold"))
        assert normalized(previous) == normalized(rebuild(tmp_path / "old" / "repository", BASE, "original"))
        assert client.app.state.store.get(previous.project_id) == previous
        assert client.get(f"/projects/{actual.project_id}/git/file", params={"path": "old.py"}).json()["status"] == "unavailable"



def test_reuse_config_invalidation_and_publication_failure(tmp_path):
    from io import BytesIO
    from fastapi import UploadFile
    from backend.app.analysis import analyze
    from backend.app.source_retention import git_source_archive_path

    settings = Settings(_env_file=None, store="local", data_dir=tmp_path / "local", parser=PARSER)
    with TestClient(create_app(settings)) as client:
        store = client.app.state.store
        source = client.post("/projects/analyze", files=archive(BASE))
        assert source.status_code == 201, source.text
        original = store.get(source.json()["id"])
        retained = git_source_archive_path(settings, original.project_id)
        before = retained.read_bytes()
        files = {**BASE, "service.py": "def new_payment(): return 7\n"}

        def submit(config, publish=None):
            content = archive(files)["repository"][1]
            return analyze(UploadFile(BytesIO(content), filename="repo.zip"), None, None,
                           config, store, project_id="candidate", revision_baseline=original, publish=publish)

        def failed_publication(graph):
            assert graph.nodes[0].properties["extraction"]["reused_files"] == 5
            raise RuntimeError("publication interrupted")

        with pytest.raises(RuntimeError, match="publication interrupted"):
            submit(settings, failed_publication)
        assert not git_source_archive_path(settings, "candidate").exists()
        assert [item.id for item in store.list_projects()] == [original.project_id]
        assert retained.read_bytes() == before
        assert store.get(original.project_id) == original
        config = settings.model_copy(update={"archive_excludes": ["ignored"]})
        submit(config)
        result = store.get("candidate")
        assert result.nodes[0].properties["extraction"]["reused_files"] == 0
        assert_same_extraction(result, rebuild(tmp_path / "fresh" / "repository", files, "cold"))
