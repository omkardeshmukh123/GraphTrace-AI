from types import SimpleNamespace

from scripts.assistant_baseline import audit_step, summarize, verify_path


def test_path_scoring_rejects_reversed_and_disconnected_steps():
    nodes = {key: SimpleNamespace(name=key) for key in ("route", "handler", "save")}
    stored = {("route", "DEPENDS_ON", "handler"), ("handler", "CALLS", "save")}
    row = {"id": "save", "graph_path": [{"id": key} for key in nodes], "edge_types": ["DEPENDS_ON", "CALLS"]}
    assert verify_path(row, nodes, stored) == ["route", "handler", "save"]
    assert verify_path(row, nodes, {("handler", "CALLS", "save")}) == []
    row["edge_types"] = ["DEPENDS_ON"]
    assert verify_path(row, nodes, stored) == []
    row["graph_path"] = [{"id": "save"}]
    row["edge_types"] = []
    assert verify_path(row, nodes, stored) == []


def test_audit_requires_unique_directed_link_with_source_location():
    nodes = [SimpleNamespace(id=name, type="FUNCTION", name=name, properties={"reference": name})
             for name in ("handler", "analyze")]
    link = SimpleNamespace(source="analyze", target="handler", type="CALLS", properties={})
    graph = SimpleNamespace(nodes=nodes, relationships=[link])
    def result():
        return audit_step(graph, "handler", "CALLS", "analyze")["status"]

    assert result() == "missing_edge"
    link.source, link.target = "handler", "analyze"
    assert result() == "missing_location"
    link.properties.update(path="routes.py", line_start=12)
    assert result() == "located"
    graph.nodes.append(SimpleNamespace(id="other", type="FUNCTION", properties={"reference": "handler"}))
    assert result() == "ambiguous"
    assert audit_step(graph, "POST /upload", "DEPENDS_ON", "analyze")["status"] == "missing_node"


def test_unrelated_symbol_is_a_miss_even_when_resolved():
    evidence = {"status": "resolved", "entity": {"id": "n", "name": "run"},
                "highlights": [{"id": "a", "name": "upload", "path": "private.py", "excerpt": "secret"}]}
    row = summarize(evidence, ["analyze_project", "start_analysis_job"])
    assert row["target_hit"] is False
    assert row["subject"] == "run"
    assert "secret" not in str(row)


def test_ambiguous_candidate_is_not_a_selected_subject():
    row = summarize({"status": "ambiguous", "candidates": [{"name": "graph"}]}, ["graph"])
    assert row["target_hit"] is False
    assert row["candidates"] == ["graph"]


def test_technology_label_alone_does_not_demonstrate_usage():
    evidence = {"status": "resolved", "entity": {"name": "Neo4j"}}
    row = summarize(evidence, ["neo4j"])
    assert row["target_hit"]
    assert not row["has_implementation"]
