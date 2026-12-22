import subprocess
from contextlib import ExitStack

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.errors import AppError
from backend.app.main import create_app
from backend.tests.test_api import phase4_neo4j_settings
from backend.tests.test_git_integration import git
from backend.tests.test_hardening import PARSER


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_github_snapshot_import(tmp_path, monkeypatch, request, store):
    repo = tmp_path / "remote-fixture"
    repo.mkdir()
    git(repo, "init", "-b", "main")
    git(repo, "config", "user.email", "test@example.invalid")
    git(repo, "config", "user.name", "GraphTrace test")
    (repo / "app.py").write_text("def login():\n    return 1\n", encoding="utf-8")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "baseline")
    old = git(repo, "rev-parse", "HEAD")
    (repo / "app.py").write_text("def login():\n    return 2\n", encoding="utf-8")
    (repo / ".env").write_text("PRIVATE=excluded", encoding="utf-8")
    git(repo, "add", ".")
    git(repo, "commit", "-m", "update")
    new = git(repo, "rev-parse", "HEAD")
    settings = (Settings(_env_file=None, data_dir=tmp_path / "store", parser=PARSER) if store == "local" else
                request.getfixturevalue("phase4_neo4j_settings").model_copy(update={"parser": PARSER}))
    url = "https://github.com/example/fixture"
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        for invalid in ("http://github.com/example/fixture", "https://github.com.evil.test/example/fixture",
                        "https://user:password@github.com/example/fixture", "https://github.com/example/fixture/tree/main",
                        "https://github.com/example/../fixture", "file:///tmp/repo"):
            assert client.post("/git/github/inspect", json={"url": invalid}).status_code == 422
        from backend.app import github_repository

        downloads = []

        def clone_fixture(remote, destination, settings):
            downloads.append(remote)
            subprocess.run(["git", "clone", "--no-checkout", "--no-local", str(repo), str(destination)],
                           check=True, capture_output=True)

        monkeypatch.setattr(github_repository, "clone_github", clone_fixture)
        assert client.post("/projects/git/github/analyze", data={"url": url, "commit": new}).status_code == 409
        history = client.post("/git/github/inspect", json={"url": url + ".git"})
        assert history.status_code == 200, history.text
        assert history.json()["head"] == new
        assert history.json()["repository_url"] == url
        assert history.json()["repository_name"] == "example/fixture"
        assert client.post("/git/github/inspect", json={"url": url, "refresh": False,
                                                        "ref": "refs/remotes/origin/main"}).json()["head"] == new
        first = client.post("/projects/git/github/analyze", data={"url": url, "commit": old})
        assert first.status_code == 201, first.text
        cleanup.callback(client.delete, f"/projects/{first.json()['id']}")
        second = client.post("/projects/git/github/analyze", data={"url": url, "commit": new, "baseline_commit": old})
        assert second.status_code == 201, second.text
        cleanup.callback(client.delete, f"/projects/{second.json()['id']}")
        new_id, old_id = second.json()["id"], first.json()["id"]
        revision = second.json()["git_revision"]
        assert revision["repository_url"] == url and revision["repository_key"] == history.json()["repository_key"]
        source = client.get(f"/projects/{new_id}/git/file", params={"path": "app.py"}).json()
        assert source["text"] == "def login():\n    return 2\n" and source["commit"] == new
        assert client.get(f"/projects/{new_id}/git/file", params={"path": ".env"}).json()["status"] == "unavailable"
        comparison = client.get(f"/projects/{new_id}/revisions/compare", params={"baseline_id": old_id}).json()
        assert comparison["git_evidence"]["changes"][0]["new_path"] == "app.py"
        assert client.post("/projects/git/github/analyze", data={"url": url.upper(), "commit": new,
                                                               "baseline_commit": old}).status_code == 409
        assert downloads == [url]

        def unavailable(*args):
            raise AppError(504, "github_timeout", "fixture download failed")

        monkeypatch.setattr(github_repository, "clone_github", unavailable)
        assert client.post("/git/github/inspect", json={"url": url}).status_code == 504
        assert client.post("/git/github/inspect", json={"url": url, "refresh": False}).json()["head"] == new
        from backend.app.git_repository import git_source_archive_path
        git_source_archive_path(settings, new_id).unlink()
        assert client.get(f"/projects/{new_id}/git/file", params={"path": "app.py"}).json() == source
