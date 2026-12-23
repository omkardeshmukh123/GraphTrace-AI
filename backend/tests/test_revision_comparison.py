from contextlib import ExitStack
import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.tests.test_hardening import PARSER, archive
from backend.tests.test_api import phase4_neo4j_settings


def upload(client, entries, requirements):
    response = client.post("/projects/analyze", files={
        **archive(entries),
        "requirements": ("requirements.md", requirements, "text/markdown"),
    })
    assert response.status_code == 201, response.text
    return response.json()["id"]


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_real_parsed_revision_comparison(tmp_path, request, store):
    settings = (Settings(_env_file=None, data_dir=tmp_path, store="local", parser=PARSER)
                if store == "local" else request.getfixturevalue("phase4_neo4j_settings"))
    if store == "neo4j":
        settings = settings.model_copy(update={"parser": PARSER})
    before = {
        "app.py": "def changed():\n    return 1\n\ndef stable():\n    return 7\n\ndef old_name():\n    return 42\n",
        "old_file.py": "def moved():\n    return 99\n",
        "deleted.py": "def removed():\n    return 'gone'\n",
        "docs.md": "# Help\nOriginal instructions\n",
        "tests/test_app.py": "def test_demo():\n    assert 1 == 1\n",
    }
    after = {
        "app.py": "# shifted locations\ndef changed():\n    return 2\n\ndef stable():\n    return 7\n\ndef new_name():\n    return 42\n",
        "new_file.py": before["old_file.py"],
        "added.py": "def added():\n    return 'new'\n",
        "docs.md": "# Help\nUpdated instructions\n",
        "tests/test_app.py": "def test_demo():\n    assert 2 == 2\n",
    }
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        old = upload(client, before, "## REQ-001: Authentication\nOriginal body\n")
        cleanup.callback(client.delete, f"/projects/{old}")
        new = upload(client, after, "## REQ-001: Authentication\nChanged body\n")
        cleanup.callback(client.delete, f"/projects/{new}")
        baseline = client.get(f"/projects/{old}/backup").json()
        current = client.get(f"/projects/{new}/backup").json()
        url = f"/projects/{new}/revisions/compare"
        response = client.get(url, params={"baseline_id": old, "limit": 200})
        assert response.status_code == 200, response.text
        view = response.json()
        assert view["baseline_id"] == old and view["project_id"] == new
        items = {(item["after"] or item["before"])["type"] + ":" +
                 (item["after"] or item["before"])["name"]: item for item in view["items"]}
        assert items["FUNCTION:changed"]["status"] == "modified"
        assert items["FUNCTION:new_name"]["status"] == "renamed"
        assert items["FUNCTION:moved"]["status"] == "moved"
        assert items["FILE:new_file.py"]["status"] == "moved"
        assert items["FUNCTION:removed"]["status"] == "removed"
        assert items["FUNCTION:added"]["status"] == "added"
        assert items["REQUIREMENT:Authentication"]["status"] == "modified"
        assert items["SECTION:Help"]["status"] == "modified"
        assert items["TEST_CASE:test_demo"]["status"] == "modified"
        assert items["FUNCTION:new_name"]["match_basis"] == "unique_fingerprint_candidate"
        assert items["FUNCTION:moved"]["before"]["id"] != items["FUNCTION:moved"]["after"]["id"]
        same = client.get(url, params={"baseline_id": old, "status": "unchanged"}).json()
        assert any(item["after"]["name"] == "stable" for item in same["items"])
        page = client.get(url, params={"baseline_id": old, "limit": 1, "offset": 1}).json()
        assert page["items"] == view["items"][1:2] and page["has_more"]
        assert client.get(url, params={"baseline_id": new}).status_code == 422
        assert client.get(url, params={"baseline_id": "missing"}).status_code == 404
        assert client.get(f"/projects/{old}/backup").json() == baseline
        assert client.get(f"/projects/{new}/backup").json() == current


def test_ambiguous_identity_and_legacy_fingerprints(tmp_path):
    settings = Settings(_env_file=None, data_dir=tmp_path, store="local", parser=PARSER)
    with TestClient(create_app(settings)) as client:
        old = upload(client, {"app.py": "def one():\n    return 1\n\ndef two():\n    return 1\n"}, "")
        new = upload(client, {"app.py": "def three():\n    return 1\n\ndef four():\n    return 1\n"}, "")
        url = f"/projects/{new}/revisions/compare"
        response = client.get(url, params={"baseline_id": old, "status": "ambiguous"})
        assert response.status_code == 200, response.text
        assert response.json()["counts"]["ambiguous"] == 4
        assert all(item["before"] is None or item["after"] is None for item in response.json()["items"])
        graph = client.get(f"/projects/{old}/backup").json()["graph"]
        graph["project_id"] = "legacy"
        graph["nodes"][0]["id"] = "legacy"
        for edge in graph["relationships"]:
            for end in ("source", "target"):
                if edge[end] == old:
                    edge[end] = "legacy"
        for node in graph["nodes"]:
            node["properties"].pop("revision_fingerprint", None)
        assert client.post("/projects/import", json=graph).status_code == 201
        legacy = client.get(f"/projects/{old}/revisions/compare", params={"baseline_id": "legacy"}).json()
        assert legacy["counts"]["not_evaluated"] >= 3
        assert legacy["counts"]["modified"] == 0


def test_static_fingerprints_include_decorators_and_ignore_shifted_locations():
    from backend.artifact_intelligence.revision_evidence import definition_fingerprints

    original = definition_fingerprints(b"@cache\ndef run():\n    return 1\n")[(2, "run")]
    shifted = definition_fingerprints(b"# added comment\n@cache\ndef run():\n    return 1\n")[(3, "run")]
    changed_decorator = definition_fingerprints(b"@trace\ndef run():\n    return 1\n")[(2, "run")]
    renamed = definition_fingerprints(b"@cache\ndef renamed():\n    return 1\n")[(2, "renamed")]
    assert original == shifted
    assert original["digest"] != changed_decorator["digest"]
    assert original["digest"] != renamed["digest"]
    assert original["rename_digest"] == renamed["rename_digest"]
    assert definition_fingerprints(b"def broken(") == {}


def test_partial_extraction_never_claims_symbol_removal(tmp_path):
    settings = Settings(_env_file=None, data_dir=tmp_path, parser=PARSER)
    with TestClient(create_app(settings)) as client:
        first = client.post("/projects/analyze", files=archive({"app.py": "def login():\n    return 1\n",
                                                              "client.js": "function checkout() { return 1; }"})).json()["id"]
        second = client.post("/projects/analyze", files=archive({"app.py": "def broken(",
                                                               "client.js": "function broken("})).json()["id"]
        report = client.get(f"/projects/{second}/revisions/compare", params={"baseline_id": first, "limit": 200}).json()
        for name in ("login", "checkout"):
            row = next(item for item in report["items"] if item["before"] and item["before"]["name"] == name)
            assert row["status"] == "not_evaluated", row


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_javascript_typescript_revision_symbols(tmp_path, request, store):
    settings = (Settings(_env_file=None, data_dir=tmp_path, store="local", parser=PARSER)
                if store == "local" else request.getfixturevalue("phase4_neo4j_settings").model_copy(update={"parser": PARSER}))
    before = {
        "client.js": "export function checkout() { return 1; }\nfunction removed() { return 99; }\n",
        "service.ts": "export class Service {\n  run(value: number) { return value + 1; }\n}\nconst oldName = () => 42;\n",
        "view.tsx": "export const View = () => <div>hello</div>;\n",
        "widget.jsx": "export function Widget() { return <span>ok</span>; }\n",
    }
    after = {
        "client.js": "export function checkout() { return 2; }\n",
        "service.ts": "// shifted\nexport class Service {\n  run(value: number) { return value + 2; }\n}\nconst newName = () => 42;\n",
        "view.tsx": "// comment\nexport const View = () => <div>hello</div>;\n",
        "widget.jsx": "export function Widget() { return <span>new</span>; }\n",
    }
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        old = upload(client, before, "")
        cleanup.callback(client.delete, f"/projects/{old}")
        new = upload(client, after, "")
        cleanup.callback(client.delete, f"/projects/{new}")
        result = client.get(f"/projects/{new}/revisions/compare", params={"baseline_id": old, "limit": 200}).json()
        rows = {(row["after"] or row["before"])["name"]: row for row in result["items"]}
        for name, status in {"checkout": "modified", "removed": "removed", "run": "modified",
                             "Service": "modified", "newName": "renamed", "Widget": "modified"}.items():
            assert rows[name]["status"] == status, rows[name]
        unchanged = client.get(f"/projects/{new}/revisions/compare", params={"baseline_id": old, "status": "unchanged"}).json()
        assert any(row["after"]["name"] == "View" for row in unchanged["items"])
        graph = client.get(f"/projects/{new}/backup").json()["graph"]
        method = next(node for node in graph["nodes"] if node["name"] == "run")
        assert method["properties"]["reference"] == "service.ts::Service.run"
        assert method["properties"]["line_start"] == 3
        owner = next(node for node in graph["nodes"] if node["name"] == "Service")
        assert any(edge["source"] == owner["id"] and edge["target"] == method["id"] and edge["type"] == "CONTAINS"
                   for edge in graph["relationships"])


def test_docstring_with_multiple_described_symbols_is_ambiguous():
    from backend.app.graph.revisions import compare_revisions
    from backend.app.models import ArtifactGraph

    def graph(project_id, targets):
        return ArtifactGraph.model_validate({
            "project_id": project_id,
            "nodes": [
                {"id": project_id, "type": "PROJECT", "name": project_id},
                {"id": "a", "type": "FUNCTION", "name": "a", "properties": {"reference": "app.py::a"}},
                {"id": "b", "type": "FUNCTION", "name": "b", "properties": {"reference": "app.py::b"}},
                {"id": "section", "type": "SECTION", "name": "docstring",
                 "properties": {"path": "app.py", "format": "python_docstring"}},
            ],
            "relationships": [{"source": "section", "target": target, "type": "DESCRIBES"} for target in targets],
        })

    result = compare_revisions(graph("old", ["a", "b"]), graph("new", ["b"]), None, 0, 100)
    section = next(item for item in result.items if item.before and item.before.id == "section")
    assert section.status == "ambiguous"
    assert section.after is None


def test_javascript_fallback_and_ambiguous_declarations(tmp_path, monkeypatch):
    from backend.artifact_intelligence import javascript_evidence as evidence
    from backend.artifact_intelligence.pipeline import parse_project

    (tmp_path / "service.ts").write_text("class Service {\n  run() { return 1; }\n  static run() { return 2; }\n}\n"
                                        "function load(value: string): string;\nfunction load(value: string) { return value; }\n", encoding="utf-8")
    graph = parse_project(project_id="ambiguity", repository_root=tmp_path, requirements_text=None)
    file = next(node for node in graph.nodes if node.type == "FILE")
    assert file.properties["symbol_extraction"] == "partial"
    assert not any(node.name in {"run", "load"} for node in graph.nodes)
    (tmp_path / "service.ts").write_text("function run() { return 1; }\n", encoding="utf-8")
    monkeypatch.setattr(evidence.shutil, "which", lambda _: None)
    fallback = parse_project(project_id="fallback", repository_root=tmp_path, requirements_text=None)
    file = next(node for node in fallback.nodes if node.type == "FILE")
    assert file.properties["symbol_extraction"] == "partial"
    run = next(node for node in fallback.nodes if node.name == "run")
    assert "revision_fingerprint" not in run.properties
