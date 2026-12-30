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


def test_coverage_accounts_for_missing_symbols_and_partial_files():
    from scripts.assistant_baseline import audit_coverage
    nodes = [SimpleNamespace(type="DOCUMENT", properties={"path":"src/a.py","status":state})
             for state in ("parsed", "parse_error")]
    nodes.append(SimpleNamespace(type="FUNCTION", properties={"path":"gone.py"}))
    report = audit_coverage(nodes, ["src/a.py","tests/test_x.py","README.md","file.bin",""])
    assert report["by_language"]["Python"]["partial"] == 1
    assert report["by_artifact"]["tests"]["unassessed"] == 1
    assert report["by_artifact"]["documentation"]["unassessed"] == 1
    assert report["by_language"]["other"]["unsupported"] == 1
    assert report["missing_symbol_files"] == 1
    files = audit_coverage([SimpleNamespace(type="FUNCTION", properties={"path":"lib.ts"})],
                           ["lib.ts", "private.py"], {"private.py":"private_path"})
    assert files["by_language"]["TypeScript"]["symbols_only"] == 1
    assert files["by_language"]["Python"]["excluded"] == 1
    assert report["requirements"] == 0


def test_first_unsatisfied_gate_redacts_question_and_reports_snapshot_break():
    from scripts.assistant_baseline import initial_gap, audit_integrity
    row = dict(status="resolved", target_hit=True, answer="missing_key", invalid_citations=0,
               invalid_paths=0, question="secret", case="Q1", claim_count=0)
    assert initial_gap(row) == "generation"
    assert initial_gap(dict(row,invalid_paths=1)) == "retrieval"
    assert initial_gap(dict(row,status="ambiguous",case="Q5",answer="insufficient_evidence",claim_count=0)) is None
    node = SimpleNamespace(id="n",type="METHOD",name="secret",properties={})
    edge = SimpleNamespace(source="n",target="foreign",type="CALLS")
    reversed_edge = SimpleNamespace(source="n",target="n",type="IMPLEMENTED_BY")
    report = audit_integrity([node,node],[edge,reversed_edge])
    assert report["duplicate_ids"] == report["dangling_edges"] == report["illegal_directions"] == 1
    assert "secret" not in str(report)


def test_shareable_baseline_uses_allowlist_for_redaction():
    from scripts.assistant_baseline import shareable_results
    row = {"case":"Q9", "question":"secret", "subject":"private", "paths":[["secret"]],
           "usage":{"input_tokens":8,"trace":"secret"}, "provider_calls":0, "answer":"missing_key"}
    result = shareable_results([row])
    assert "secret" not in str(result) and "private" not in str(result)
    assert result[0]["case"] == "Q9" and result[0]["usage"] == {"input_tokens":8}
    assert result[0]["provider_calls"] == 0


def test_ranking_diagnostics_keep_ties_and_selected_rank_without_identifiers():
    from scripts.assistant_baseline import ranking_diagnostics
    from types import SimpleNamespace

    candidates = [(1, SimpleNamespace(id="private")), (3, SimpleNamespace(id="winner")),
                  (1, SimpleNamespace(id="other"))]
    assert ranking_diagnostics(candidates, "other") == {
        "candidate_count": 3, "top_ties": 1, "selected_rank": 2}
    assert ranking_diagnostics(candidates, None)["selected_rank"] is None
    assert ranking_diagnostics([], "private")["top_ties"] == 0


def test_truncated_source_requires_valid_end_and_snapshot_digest():
    from scripts.assistant_baseline import audit_sources
    node = SimpleNamespace(name="a",type="FUNCTION",properties={
        "path":"code.py","line_start":1,"line_end":3,
        "source_excerpt":{"status":"available","text":"one","line_end":1,"truncated":True,"content_sha256":"old"}})
    result = audit_sources([node],{"code.py":["one","two","three"]},{"code.py":"new"})
    assert result["stale"] == 1
    node.properties["source_excerpt"].update(content_sha256="new",line_end=3)
    assert audit_sources([node],{"code.py":["one","two","three"]},{"code.py":"new"})["mismatched"] == 1


def test_provenance_counts_only_edges_with_local_endpoints_and_preserves_review_state():
    from scripts.assistant_baseline import audit_integrity
    from backend.app.models import Node, Relationship
    nodes = [Node(id=key, name=key, type="FUNCTION") for key in ("a","b","c","d")]
    edges = [Relationship(source="a",type="CALLS",target=key,properties=props)
             for key,props in (("b",{"manually_verified":True}),("c",{"inferred":True}),
                               ("d",{}),("foreign",{}))]
    report = audit_integrity(nodes,edges)
    assert report["provenance"] == {"manual":1,"inferred":1,"candidate":1}
    assert report["dangling_edges"] == 1
    assert report["duplicate_edges"] == 0


def test_matrix_result_excludes_untrusted_question_and_provider_fields():
    from scripts.assistant_matrix import public_result
    reply = {"answer": {"status": "generated", "claims": [{"text": "private"}]},
             "evidence": {"entity": {"name": "private"}}}
    assert public_result("sample", 1, "first", 12, reply) == {
        "project": "sample", "case": 1, "run": "first", "ms": 12, "status": "generated"}


def test_matrix_checks_the_actual_cited_slice_even_for_prefixed_zip_members():
    from scripts.assistant_matrix import matches_archive

    files = {"repo/src/api.py": ["# heading", "def run():", "    save()"]}
    row = {"path": "src/api.py", "line_start": 2, "line_end": 3, "excerpt": "def run():\n    save()"}
    assert matches_archive(row, files)
    assert not matches_archive({**row, "excerpt": "def run():\n    drop()"}, files)
    assert not matches_archive({**row, "line_end": 4}, files)
    assert not matches_archive(row, {**files, "other/src/api.py": ["# unrelated"]})


def test_ranking_comparison_keeps_ties_and_checks_fallback():
    from types import SimpleNamespace
    from backend.app.models import Node
    from scripts.assistant_matrix import compare_ranking
    graph = SimpleNamespace(nodes=[Node(id=key, type="FUNCTION", name="save_order") for key in ("a", "b")])
    report = compare_ranking(graph, graph.nodes[0])
    assert report["keyword"]["top_ties"] == 2
    assert report["controlled_hybrid"]["top_ties"] == 1
    assert report["controlled_hybrid"]["selected_rank"] == 1
    assert report["outage"] == report["keyword"]
    assert "save_order" not in str(report)


def test_repository_matrix_rejects_wrong_direction_and_uncited_sources():
    from scripts.assistant_matrix import valid_call
    row = {"id":"b", "path":"store.py", "line_start":4, "line_end":6,
           "graph_path":[{"id":"a","name":"save"},{"id":"b","name":"write"}], "edge_types":["CALLS"]}
    reply = {"evidence":{"entity":{"id":"a"}, "highlights":[row]},
             "answer":{"status":"generated","claims":[{"citations":["b"], "text":"Static call: save → write."}]}}
    assert valid_call(reply, "a", "b", ("a","CALLS","b"), ("store.py",4,6))
    assert not valid_call(reply, "a", "b", ("b","CALLS","a"), ("store.py",4,6))
    assert not valid_call(reply, "a", "b", ("a","CALLS","b"), ("store.py",5,6))
    reply["answer"]["claims"][0]["citations"] = ["a"]
    assert not valid_call(reply, "a", "b", ("a","CALLS","b"), ("store.py",4,6))
