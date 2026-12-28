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


def test_score_replay_requires_scoped_identity_and_safe_abstention():
    from scripts.assistant_baseline import score_replay

    rows = [{"case": name, "status": "resolved", "target_hit": True,
             "invalid_paths": 0, "invalid_citations": 0, "handler_id": "handler",
             "answer": "generated", "claim_count": 1} for name in ("Q4", "Q5-scoped")]
    rows.append(dict(rows[0], case="Q5", status="ambiguous", target_hit=False,
                     answer="insufficient_evidence", claim_count=0))
    assert score_replay(rows)["passed"] == 3
    rows[1]["handler_id"] = "wrong"
    rows[2]["claim_count"] = 1
    assert score_replay(rows)["failed"] == ["Q5-scoped", "Q5"]
    rows[0]["invalid_paths"] = 1
    assert score_replay(rows)["passed"] == 0


def test_snapshot_checks_ranges_without_exposing_source():
    from scripts.assistant_baseline import audit_sources

    def symbol(key, start):
        return SimpleNamespace(id=key, type="FUNCTION", name="same", properties={
            "path": "src/api.py", "line_start": start, "line_end": start,
            "source_excerpt": {"status": "available", "text": "private value"},
        })

    result = audit_sources([symbol("one", 1), symbol("two", 2)], {"src/api.py": ["private value", "changed"]})
    assert result["verified"] == 1
    assert result["mismatched"] == 1
    assert result["ambiguous_names"] == 1
    assert "private value" not in str(result)
