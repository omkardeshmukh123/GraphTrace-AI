from contextlib import ExitStack
import json

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.tests.test_api import phase4_neo4j_settings
from backend.tests.test_hardening import PARSER, archive


def upload(client, code, tests, docs):
    files = archive({"app.py": code, "tests/test_app.py": tests, "guide.md": docs})
    files["requirements"] = ("requirements.md", "## REQ-001: Authentication\nRequire valid credentials.\n", "text/markdown")
    files["mappings"] = ("mappings.json", json.dumps([
        {"requirement": "REQ-001", "implementation": "app.py::login"}
    ]), "application/json")
    result = client.post("/projects/analyze", files=files)
    assert result.status_code == 201, result.text
    return result.json()["id"]


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_revision_links_and_impact_from_parsed_snapshots(tmp_path, request, store):
    settings = (Settings(_env_file=None, data_dir=tmp_path, store="local", parser=PARSER)
                if store == "local" else request.getfixturevalue("phase4_neo4j_settings").model_copy(update={"parser": PARSER}))
    old_code = "def login():\n    return 1\n\ndef unrelated():\n    return 7\n\ndef removed():\n    return 99\n"
    new_code = "def login():\n    return 2\n\ndef unrelated():\n    return 7\n\ndef added():\n    return 101\n"
    imports = "from app import login, unrelated\n\n"
    old_tests = imports + "def test_keep():\n    assert login()\n\ndef test_lost():\n    assert login()\n\ndef test_unrelated():\n    assert unrelated()\n"
    new_tests = imports + "def test_keep():\n    assert login()\n\ndef test_lost():\n    assert unrelated()\n\ndef test_unrelated():\n    assert unrelated()\n\ndef test_added():\n    assert login()\n"
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        old = upload(client, old_code, old_tests, "# Login\nSee `app.py::login`.\n")
        cleanup.callback(client.delete, f"/projects/{old}")
        new = upload(client, new_code, new_tests, "# Login\nReference removed.\n")
        cleanup.callback(client.delete, f"/projects/{new}")
        old_backup = client.get(f"/projects/{old}/backup").json()
        new_backup = client.get(f"/projects/{new}/backup").json()
        root = f"/projects/{new}/revisions"
        links = client.get(root + "/links", params={"baseline_id": old, "limit": 200})
        assert links.status_code == 200, links.text
        review = links.json()
        assert review["project_id"] == new and review["baseline_id"] == old
        by_edge = {(item["before"] or item["after"])["source"]["name"] + ":" +
                   (item["before"] or item["after"])["relationship"]["type"] + ":" +
                   (item["before"] or item["after"])["target"]["name"]: item for item in review["items"]}
        assert by_edge["login:TESTED_BY:test_lost"]["status"] == "stale_candidate"
        assert by_edge["login:TESTED_BY:test_lost"]["after"] is None
        assert by_edge["login:TESTED_BY:test_lost"]["before"]["relationship"]["properties"]["provenance"] == "static_reference"
        assert by_edge["login:TESTED_BY:test_keep"]["status"] == "review_required"
        assert by_edge["login:TESTED_BY:test_added"]["status"] == "added"
        assert by_edge["login:DOCUMENTED_BY:Login"]["status"] == "stale_candidate"
        assert by_edge["Authentication:IMPLEMENTED_BY:login"]["status"] == "review_required"
        retained = client.get(root + "/links", params={"baseline_id": old, "status": "retained"}).json()
        assert any(item["after"]["target"]["name"] == "test_unrelated" for item in retained["items"])
        page = client.get(root + "/links", params={"baseline_id": old, "limit": 1, "offset": 1}).json()
        assert page["items"] == review["items"][1:2] and page["has_more"]
        changes = client.get(root + "/compare", params={"baseline_id": old, "limit": 200}).json()["items"]
        login = next(item for item in changes if item["after"] and item["after"]["reference"] == "app.py::login")
        params = {"baseline_id": old, "entity_id": login["after"]["id"], "side": "current", "max_depth": 3}
        impact = client.get(root + "/impact", params=params)
        assert impact.status_code == 200, impact.text
        result = impact.json()
        assert result["change"] == login
        assert result["baseline"]["project_id"] == old and result["current"]["project_id"] == new
        for side, backup, expected in [("baseline", old_backup, {"test_keep", "test_lost"}),
                                       ("current", new_backup, {"test_keep", "test_added"})]:
            report = result[side]
            assert {row["node"]["name"] for row in report["items"] if row["category"] == "test"} == expected
            for row in report["items"]:
                assert all(step["relationship"] in backup["graph"]["relationships"] for step in row["path"])
        removed = next(item for item in changes if item["before"] and item["before"]["reference"] == "app.py::removed")
        removed_result = client.get(root + "/impact", params={**params, "side": "baseline", "entity_id": removed["before"]["id"]}).json()
        assert removed_result["current"] is None and removed_result["baseline"]["seed"]["id"] == removed["before"]["id"]
        added = next(item for item in changes if item["after"] and item["after"]["reference"] == "app.py::added")
        added_result = client.get(root + "/impact", params={**params, "entity_id": added["after"]["id"]}).json()
        assert added_result["baseline"] is None and added_result["current"]["seed"]["id"] == added["after"]["id"]
        assert client.get(root + "/impact", params={**params, "entity_id": "missing"}).status_code == 404
        assert client.get(root + "/links", params={"baseline_id": new}).status_code == 422
        assert client.get(f"/projects/{old}/backup").json() == old_backup
        assert client.get(f"/projects/{new}/backup").json() == new_backup
        stale = by_edge["login:TESTED_BY:test_lost"]
        decision = {"baseline_id": old, "review_id": stale["review_id"], "decision": "acknowledge_removed",
                    "note": "Reviewed the changed test reference.", "version": 0}
        saved = client.post(root + "/links/review", json=decision)
        assert saved.status_code == 200, saved.text
        assert saved.json()["version"] == 1
        assert client.post(root + "/links/review", json=decision).status_code == 409
        reviewed = client.get(root + "/links", params={"baseline_id": old, "status": "stale_candidate"}).json()
        matched = next(item for item in reviewed["items"] if item["review_id"] == stale["review_id"])
        assert matched["decision"]["decision"] == "acknowledge_removed"
        assert matched["status"] == "stale_candidate" and matched["after"] is None
        assert client.post(root + "/links/review", json={**decision, "version": 1, "decision": "verify_current"}).status_code == 422
        assert client.get(f"/projects/{old}/backup").json() == old_backup
        assert client.get(f"/projects/{new}/backup").json() == new_backup


def test_link_direction_ambiguity_and_legacy_evidence(tmp_path):
    from backend.app.models import ArtifactGraph
    from backend.app.graph.revision_review import review_links

    def graph(project_id, reverse, duplicate=False):
        nodes = [{"id": project_id, "type": "PROJECT", "name": project_id}]
        for name in ("a", "b", "legacy"):
            properties = {"reference": f"app.py::{name}"}
            if name != "legacy":
                properties["revision_fingerprint"] = {"kind": "fixture", "digest": name}
            nodes.append({"id": project_id + name, "type": "FUNCTION", "name": name, "properties": properties})
        if duplicate:
            nodes.append({"id": project_id + "dup", "type": "FUNCTION", "name": "a", "properties": {"reference": "app.py::a"}})
        edges = [("b", "a") if reverse else ("a", "b"), ("legacy", "b")]
        return ArtifactGraph.model_validate({"project_id": project_id, "nodes": nodes, "relationships": [
            {"source": project_id + source, "target": project_id + target, "type": "CALLS"}
            for source, target in edges
        ]})

    old, new = graph("old", False), graph("new", True)
    result = review_links(old, new, None, 0, 200)
    assert result.counts["stale_candidate"] == 1
    assert result.counts["added"] == 1
    assert result.counts["not_evaluated"] == 1
    stale = next(item for item in result.items if item.status == "stale_candidate")
    assert stale.before.relationship.source == "olda" and stale.before.relationship.target == "oldb"
    ambiguous = review_links(old, graph("new", True, duplicate=True), None, 0, 200)
    assert ambiguous.counts["ambiguous"] == 2
    assert ambiguous.counts["stale_candidate"] == 0
