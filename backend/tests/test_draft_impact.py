from io import BytesIO
import json
from zipfile import ZipFile

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.tests.test_hardening import PARSER
from backend.tests.test_hardening import archive


def test_verified_editor_draft_uses_parser_and_preserves_snapshot(tmp_path):
    original = "def login():\n    return 1\n\ndef unchanged():\n    return 0\n"
    buffer = BytesIO()
    with ZipFile(buffer, "w") as archive:
        archive.writestr("repo/auth.py", original)
        archive.writestr("repo/caller.py", "from auth import login\n\ndef caller():\n    return login()\n")
        archive.writestr("repo/tests/test_auth.py", "from auth import login\n\ndef test_login():\n    assert login()\n")
        archive.writestr("repo/unrelated.py", "def unrelated(): return 1\n")
    settings = Settings(_env_file=None, data_dir=tmp_path / "store", parser=PARSER)
    with TestClient(create_app(settings)) as client:
        imported = client.post("/projects/analyze", files={"repository": ("repo.zip", buffer.getvalue()),
            "requirements": ("requirements.md", "## REQ-001: Login behavior\n## REQ-002: Stable behavior\n"),
            "mappings": ("mappings.json", json.dumps([{"requirement": "REQ-001", "implementation": "auth.py::login"},
                                                    {"requirement": "REQ-002", "implementation": "auth.py::unchanged"}]))})
        assert imported.status_code == 201, imported.text
        project = imported.json()["id"]
        graph_url = f"/projects/{project}/graph"
        before = client.get(graph_url).json()
        url = f"/projects/{project}/draft/impact"
        payload = {"files": [{"path": "auth.py", "original": original, "draft": original.replace("return 1", "return 2")}]}
        response = client.post(url, json=payload)
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["files"][0]["status"] == "parsed"
        assert any(change["status"] == "modified" and change["before"]["name"] == "login" for change in result["changes"])
        assert not any(change["before"] and change["before"]["name"] == "unchanged" for change in result["changes"])
        assert any(item["node"]["name"] == "test_login" and item["category"] == "test" for item in result["items"])
        assert not any(item["node"]["name"] == "unrelated" for item in result["items"])
        assert client.get(graph_url).json() == before
        assert len(client.get("/projects").json()) == 1
        revised = client.post(f"/projects/{project}/draft/revision", json=payload)
        assert revised.status_code == 201, revised.text
        current = revised.json()["id"]
        assert current != project and revised.json()["source"] == "draft"
        source = client.get(f"/projects/{current}/file", params={"path": "auth.py"}).json()
        assert source["text"] == payload["files"][0]["draft"]
        compare = client.get(f"/projects/{current}/revisions/compare", params={"baseline_id": project}).json()
        assert any(item["status"] == "modified" and item["before"]["name"] == "login" for item in compare["items"])
        revised_graph = client.get(f"/projects/{current}/graph").json()
        nodes = {node["id"]: node for node in revised_graph["nodes"]}
        assert {node["properties"]["reference"] for node in nodes.values() if node["type"] == "REQUIREMENT"} == {"REQ-001", "REQ-002"}
        mapped = {nodes[edge["source"]]["properties"]["reference"] for edge in revised_graph["relationships"] if edge["type"] == "IMPLEMENTED_BY"}
        assert mapped == {"REQ-002"}
        assert client.get(graph_url).json() == before
        assert client.post(f"/projects/{project}/draft/revision", json=payload).status_code == 409
        payload["files"][0]["original"] = "forged baseline"
        assert client.post(url, json=payload).status_code == 409
        payload["files"][0]["original"] = original
        payload["files"][0]["draft"] = "def broken("
        broken = client.post(url, json=payload).json()
        assert broken["files"][0]["status"] == "not_evaluated"
        assert not any(change["status"] == "removed" for change in broken["changes"])
        assert client.get(graph_url).json() == before


def test_typescript_draft_review_and_publication(tmp_path):
    original = "export const calculate = (value: number) => value + 1;\n"
    draft = original.replace("+ 1", "+ 2")
    settings = Settings(_env_file=None, data_dir=tmp_path, parser=PARSER)
    with TestClient(create_app(settings)) as client:
        imported = client.post("/projects/analyze", files=archive({"calculate.ts": original}))
        assert imported.status_code == 201, imported.text
        project = imported.json()["id"]
        payload = {"files": [{"path": "calculate.ts", "original": original, "draft": draft}]}
        url = f"/projects/{project}/draft/impact"
        result = client.post(url, json=payload).json()
        assert result["files"][0]["status"] == "parsed", result
        assert any(row["status"] == "modified" and row["before"]["name"] == "calculate" for row in result["changes"])
        revision = client.post(f"/projects/{project}/draft/revision", json=payload)
        assert revision.status_code == 201, revision.text
        current = revision.json()["id"]
        assert client.get(f"/projects/{current}/file", params={"path": "calculate.ts"}).json()["text"] == draft
        assert client.get(f"/projects/{project}/file", params={"path": "calculate.ts"}).json()["text"] == original
        payload["files"][0]["draft"] = "export const calculate = ("
        broken = client.post(url, json=payload).json()
        assert broken["files"][0]["status"] == "not_evaluated"
        assert not any(row["status"] == "removed" for row in broken["changes"])
        assert client.post(f"/projects/{project}/draft/revision", json=payload).status_code == 422
