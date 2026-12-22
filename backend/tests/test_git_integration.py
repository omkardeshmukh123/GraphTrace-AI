import subprocess
from contextlib import ExitStack
import pytest

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.tests.test_hardening import PARSER
from backend.tests.test_api import phase4_neo4j_settings


def git(repo, *args):
    return subprocess.check_output(["git", "-C", str(repo), *args], stderr=subprocess.PIPE).decode().strip()


def test_git_repository_picker_discovery(tmp_path):
    workspace = tmp_path / "workspace"
    first = workspace / "first"
    nested = workspace / "group" / "nested"
    ignored = workspace / "node_modules" / "dependency"
    outside = tmp_path / "outside"
    for repo in (first, nested, ignored, outside):
        repo.mkdir(parents=True)
        git(repo, "init", "-b", "main")
    settings = Settings(_env_file=None, data_dir=tmp_path / "store", store="local",
                        git_repository_roots=[workspace, nested, tmp_path / "missing"])
    with TestClient(create_app(settings)) as client:
        response = client.get("/git/repositories")
        assert response.status_code == 200, response.text
        result = response.json()
        assert {item["path"] for item in result["repositories"]} == {str(first.resolve()), str(nested.resolve())}
        assert len(result["repositories"]) == 2
        assert result["unavailable_roots"] == 1
        assert not result["truncated"]
        assert client.post("/git/inspect", json={"path": str(outside)}).status_code == 403
    with TestClient(create_app(settings.model_copy(update={"git_repository_roots": []}))) as client:
        result = client.get("/git/repositories").json()
        assert result["repositories"] == [] and result["configured_roots"] == 0


def test_native_folder_selection_admits_only_selected_repository(tmp_path, monkeypatch):
    from backend.app import git_repository

    chosen = tmp_path / "chosen"
    other = tmp_path / "other"
    for repo in (chosen, other):
        repo.mkdir()
        git(repo, "init", "-b", "main")
    git(chosen, "config", "user.email", "test@example.invalid")
    git(chosen, "config", "user.name", "GraphTrace test")
    (chosen / "app.py").write_text("def hello(): return 1\n", encoding="utf-8")
    git(chosen, "add", ".")
    git(chosen, "commit", "-m", "first")
    settings = Settings(_env_file=None, data_dir=tmp_path / "store", store="local")
    with TestClient(create_app(settings)) as client:
        assert client.post("/git/inspect", json={"path": str(chosen)}).status_code == 403
        monkeypatch.setattr(git_repository, "_choose_local_folder", lambda initial: None)
        assert client.post("/git/select-repository").json() == {"cancelled": True, "repository": None}
        assert not settings.git_repository_roots
        monkeypatch.setattr(git_repository, "_choose_local_folder", lambda initial: str(chosen))
        selected = client.post("/git/select-repository")
        assert selected.status_code == 200, selected.text
        assert selected.json()["repository"]["path"] == str(chosen.resolve())
        assert client.post("/git/inspect", json={"path": str(chosen)}).status_code == 200
        assert client.post("/git/inspect", json={"path": str(other)}).status_code == 403
        listed = client.get("/git/repositories").json()["repositories"]
        assert [repo["path"] for repo in listed] == [str(chosen.resolve())]


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_git_commit_import_and_file_evidence(tmp_path, request, store):
    repo = tmp_path / "repo"
    repo.mkdir()
    git(repo, "init", "-b", "main")
    git(repo, "config", "user.email", "test@example.invalid")
    git(repo, "config", "user.name", "GraphTrace test")
    original = "def login():\n    return 1\n" + "\n".join(f"# stable line {i}" for i in range(20)) + "\n"
    (repo / "old.py").write_text(original, encoding="utf-8")
    (repo / ".env").write_text("PRIVATE_FIXTURE=old", encoding="utf-8")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "baseline")
    old = git(repo, "rev-parse", "HEAD")
    git(repo, "mv", "old.py", "new.py")
    (repo / "new.py").write_text(original.replace("return 1", "return 2"), encoding="utf-8")
    (repo / ".env").write_text("PRIVATE_FIXTURE=new", encoding="utf-8")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "rename and edit")
    new = git(repo, "rev-parse", "HEAD")
    (repo / "new.py").write_text("def uncommitted(): pass\n", encoding="utf-8")
    settings = (Settings(_env_file=None, store="local", data_dir=tmp_path / "store",
                         parser=PARSER, git_repository_roots=[repo]) if store == "local" else
                request.getfixturevalue("phase4_neo4j_settings").model_copy(
                    update={"parser": PARSER, "git_repository_roots": [repo]}))
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        inspect = client.post("/git/inspect", json={"path": str(repo)})
        assert inspect.status_code == 200, inspect.text
        assert inspect.json()["head"] == new
        assert [item["commit"] for item in inspect.json()["commits"][:2]] == [new, old]
        baseline = client.post("/projects/git/analyze", data={"path": str(repo), "commit": old})
        assert baseline.status_code == 201, baseline.text
        cleanup.callback(client.delete, f"/projects/{baseline.json()['id']}")
        current = client.post("/projects/git/analyze", data={"path": str(repo), "commit": new, "baseline_commit": old})
        assert current.status_code == 201, current.text
        cleanup.callback(client.delete, f"/projects/{current.json()['id']}")
        baseline_id, current_id = baseline.json()["id"], current.json()["id"]
        assert current.json()["git_revision"]["commit"] == new
        assert current.json()["analysis"]["exclusions"]["private_path"] == 1
        assert any(project["id"] == current_id and project["git_revision"]["commit"] == new
                   for project in client.get("/projects").json())
        graph = client.get(f"/projects/{current_id}/graph").json()
        names = {node["name"] for node in graph["nodes"]}
        assert "login" in names and "uncommitted" not in names and ".env" not in names
        login = next(node for node in graph["nodes"] if node["properties"].get("reference") == "new.py::login")
        assert "return 2" in client.get(f"/projects/{current_id}/source/{login['id']}").json()["text"]
        source_url = f"/projects/{current_id}/git/file"
        source = client.get(source_url, params={"path": "new.py"})
        assert source.status_code == 200, source.text
        assert source.json()["text"] == original.replace("return 1", "return 2")
        assert source.json()["commit"] == new
        assert client.get(source_url, params={"path": ".env"}).json()["status"] == "unavailable"
        assert client.get(source_url, params={"path": "../old.py"}).json()["status"] == "unavailable"
        assert client.get(source_url, params={"path": "old.py"}).json()["status"] == "unavailable"
        from backend.app.git_repository import git_source_archive_path
        retained_path = git_source_archive_path(settings, current_id)
        assert retained_path.is_file()
        # Simulate a snapshot imported before full source retention.
        retained_path.unlink()
        recovered = client.get(source_url, params={"path": "new.py"}).json()
        assert recovered == source.json() and retained_path.is_file()
        allowed = settings.git_repository_roots
        settings.git_repository_roots = []
        try:
            assert client.get(source_url, params={"path": "new.py"}).json() == source.json()
        finally:
            settings.git_repository_roots = allowed
        compare = client.get(f"/projects/{current_id}/revisions/compare", params={"baseline_id": baseline_id}).json()
        assert compare["git_evidence"]["baseline_commit"] == old
        assert compare["git_evidence"]["current_commit"] == new
        assert compare["git_evidence"]["omitted_changes"] == 1
        assert compare["git_evidence"]["changes"] == [
            {"status": "R", "old_path": "old.py", "new_path": "new.py", "similarity": compare["git_evidence"]["changes"][0]["similarity"]}
        ]
        assert compare["git_evidence"]["changes"][0]["similarity"] >= 50
        renamed = next(item for item in compare["items"] if item["after"] and item["after"]["reference"] == "new.py::login")
        assert renamed["before"]["reference"] == "old.py::login"
        assert renamed["match_basis"] == "git_rename_candidate"
        assert "content fingerprint also changed" in renamed["reason"]
        duplicate = client.post("/projects/git/analyze", data={"path": str(repo), "commit": new, "baseline_commit": old})
        assert duplicate.status_code == 409
        assert client.post("/git/inspect", json={"path": str(tmp_path)}).status_code == 403
        assert client.post("/projects/git/analyze", data={"path": str(repo), "commit": "--all"}).status_code == 422
        assert git(repo, "rev-parse", "HEAD") == new
        assert "uncommitted" in (repo / "new.py").read_text(encoding="utf-8")
    assert not retained_path.exists()
