import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app


@pytest.fixture
def impact_client(tmp_path):
    nodes = [{"id": "impact", "type": "PROJECT", "name": "Impact"}]
    for node_id, kind in [
        ("changed", "FUNCTION"), ("caller", "FUNCTION"), ("entry", "FUNCTION"),
        ("dependency", "FUNCTION"), ("unrelated", "FUNCTION"), ("req", "REQUIREMENT"),
        ("test", "TEST_CASE"), ("other_test", "TEST_CASE"), ("doc", "SECTION"),
        ("file", "FILE"), ("sibling", "FUNCTION"),
    ]:
        nodes.append({"id": node_id, "type": kind, "name": node_id})
    edges = [
        ("caller", "CALLS", "changed"), ("entry", "CALLS", "caller"),
        ("changed", "CALLS", "entry"), ("changed", "CALLS", "dependency"),
        ("req", "IMPLEMENTED_BY", "changed"), ("req", "IMPLEMENTED_BY", "unrelated"),
        ("caller", "TESTED_BY", "test"), ("unrelated", "TESTED_BY", "other_test"),
        ("changed", "DOCUMENTED_BY", "doc"), ("file", "CONTAINS", "changed"),
        ("file", "CONTAINS", "sibling"),
    ]
    graph = {"project_id": "impact", "nodes": nodes, "relationships": [
        {"source": source, "type": kind, "target": target, "properties": {"provenance": "fixture"}}
        for source, kind, target in edges
    ]}
    settings = Settings(_env_file=None, data_dir=tmp_path, store="local", parser="", graph_writer="")
    with TestClient(create_app(settings)) as client:
        assert client.post("/projects/import", json=graph).status_code == 201
        yield client


def test_impact_reverse_dependency_paths_and_terminal_evidence(impact_client):
    response = impact_client.get("/projects/impact/impact/changed?max_depth=3")
    assert response.status_code == 200, response.text
    result = response.json()
    items = {item["node"]["id"]: item for item in result["items"]}
    assert set(items) == {"caller", "entry", "file", "req", "test", "doc"}
    assert items["caller"]["depth"] == 1
    assert items["entry"]["depth"] == 2
    assert items["test"]["category"] == "test"
    assert items["doc"]["category"] == "documentation"
    assert items["req"]["category"] == "requirement"
    step = items["test"]["path"][0]
    assert (step["from_id"], step["to_id"]) == ("changed", "caller")
    assert step["relationship"] == {
        "source": "caller", "target": "changed", "type": "CALLS", "properties": {"provenance": "fixture"}
    }
    assert items["test"]["status"] == "candidate"
    assert not result["truncated"]
    assessment = result["assessment"]
    assert assessment["score"] == 11
    assert assessment["level"] == "high"
    assert assessment["counts"] == {"direct": 2, "indirect": 1, "tests": 1, "requirements": 1, "documentation": 1}
    assert "runtime" in assessment["limitations"].lower()


def test_requirement_scope_bounds_and_missing_node(impact_client):
    result = impact_client.get("/projects/impact/impact/req?max_depth=2").json()
    items = {item["node"]["id"]: item for item in result["items"]}
    assert {"changed", "unrelated", "caller", "other_test", "doc"} <= set(items)
    assert "dependency" not in items and "sibling" not in items
    assert items["changed"]["path"][0]["relationship"]["type"] == "IMPLEMENTED_BY"
    limited = impact_client.get("/projects/impact/impact/changed?max_depth=1&limit=2").json()
    assert len(limited["items"]) == 2 and limited["truncated"]
    assert limited["assessment"]["level"] == "incomplete"
    isolated = impact_client.get("/projects/impact/impact/dependency?max_depth=1&limit=200").json()
    assert isolated["assessment"]["score"] == 3
    assert impact_client.get("/projects/impact/impact/missing").status_code == 404
    assert impact_client.get("/projects/missing/impact/changed").status_code == 404
    assert impact_client.get("/projects/impact/impact/changed?max_depth=0").status_code == 422


def test_file_seed_includes_owned_symbols(impact_client):
    result = impact_client.get("/projects/impact/impact/file?max_depth=2").json()
    items = {item["node"]["id"]: item for item in result["items"]}
    assert {"changed", "sibling", "caller", "doc"} <= set(items)
    assert "dependency" not in items

def test_owned_scope_still_expands_if_dependency_path_reaches_owner_first():
    from backend.app.graph.change_impact import potential_impact
    from backend.app.models import ArtifactGraph

    graph = ArtifactGraph.model_validate({
        "project_id": "p",
        "nodes": [{"id": node_id, "name": node_id, "type": kind} for node_id, kind in
                  [("p", "PROJECT"), ("file", "FILE"), ("cls", "CLASS"), ("method", "METHOD")]],
        "relationships": [
            {"source": "cls", "target": "file", "type": "DEPENDS_ON"},
            {"source": "file", "target": "cls", "type": "CONTAINS"},
            {"source": "cls", "target": "method", "type": "CONTAINS"},
        ],
    })
    result = potential_impact(graph, "file", 2, 200)
    method = next(item for item in result.items if item.node.id == "method")
    assert [step.relationship.type for step in method.path] == ["CONTAINS", "CONTAINS"]
    assert len(result.items) == 2


def test_impact_does_not_count_same_test_definition_twice():
    from backend.app.graph.change_impact import potential_impact
    from backend.app.models import ArtifactGraph

    graph = ArtifactGraph.model_validate({"project_id": "p", "nodes": [
        {"id": "p", "name": "p", "type": "PROJECT"},
        {"id": "target", "name": "target", "type": "FUNCTION"},
        {"id": "code-test", "name": "test_run", "type": "FUNCTION", "properties": {
            "path": "tests/test_app.py", "line_start": 5, "reference": "tests/test_app.py::test_run"}},
        {"id": "case", "name": "test_run", "type": "TEST_CASE", "properties": {
            "path": "tests/test_app.py", "line_start": 5, "qualified_name": "test_run"}},
        {"id": "other", "name": "test_run", "type": "FUNCTION", "properties": {
            "path": "other/test_app.py", "line_start": 5, "reference": "other/test_app.py::test_run"}},
    ], "relationships": [
        {"source": "code-test", "target": "target", "type": "CALLS"},
        {"source": "other", "target": "target", "type": "CALLS"},
        {"source": "target", "target": "case", "type": "TESTED_BY"},
    ]})
    result = potential_impact(graph, "target", 2, 200)
    assert {item.node.id for item in result.items} == {"case", "other"}
    assert result.assessment.counts["tests"] == 1
    assert result.assessment.counts["direct"] == 1
    assert len(graph.relationships) == 3
    unlinked = graph.model_copy(update={"relationships": graph.relationships[:2]})
    assert {item.node.id for item in potential_impact(unlinked, "target", 2, 200).items} == {"code-test", "other"}


def test_impact_ai_explanation_uses_only_report_paths(impact_client, monkeypatch):
    import json

    def generate(_settings, _runtime, evidence, _question, instructions):
        context = json.loads(evidence)["evidence"]
        assert context["entity"][0]["assessment"]["score"] >= 1
        assert "runtime" in instructions
        allowed = {row["id"] for group in context.values() for row in group}
        assert "caller" in allowed and "unrelated" not in allowed and "other_test" not in allowed
        return json.dumps({"claims": [{"text": "Caller requires review.", "citations": ["caller"]}]}), None

    monkeypatch.setattr("backend.app.graph.answers._generate", generate)
    result = impact_client.post("/projects/impact/impact/changed/explain?max_depth=3", json={"question": "What might be affected?"})
    assert result.status_code == 200, result.text
    assert result.json()["answer"]["status"] == "generated"
    monkeypatch.setattr("backend.app.graph.answers._generate", lambda *args: (
        json.dumps({"claims": [{"text": "Unrelated claim.", "citations": ["unrelated"]}]}), None))
    rejected = impact_client.post("/projects/impact/impact/changed/explain?max_depth=3", json={"question": "What might be affected?"})
    assert rejected.json()["answer"]["status"] == "invalid_citations"
