"""Offline Ask AI replay on a pinned, statically analyzed Git archive."""

import hashlib
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.provider import ProviderRuntime
from scripts.hardening_baseline import PARSER


SNAPSHOT = "84a81bd127a53eedd08415fc2c2be8f6ab5ad3a4"
API = "How does the FastAPI backend work, and why did we choose it?"
UPLOAD = "Trace a ZIP upload from the API route to graph storage. Show me the code."
HANDLERS = ["analyze_project", "start_analysis_job"]
CASES = [
    ("Q1", "Explain how this project works in simple terms.", ["overview"]),
    ("Q2", API, ["fastapi"]),
    ("Q3", "tell same about neo4j", ["neo4j"]),
    ("Q4", UPLOAD, HANDLERS),
    ("Q5", "If I change the upload handler, what could break and which tests should I run?", HANDLERS),
    ("Q2-numbered", "2. " + API, ["fastapi"]),
    ("Q4-short", "Trace a ZIP upload from the API route to graph", HANDLERS),
]


def verify_path(row, nodes, stored):
    """Validate every hop against the independent stored snapshot, including direction."""
    ids = [step["id"] for step in row["graph_path"]]
    kinds = row.get("edge_types", [])
    if (len(ids) < 2 or len(kinds) != len(ids) - 1 or row["id"] not in {ids[0], ids[-1]}
            or len(set(ids)) != len(ids) or any(key not in nodes for key in ids)):
        return []
    for source, kind, target in zip(ids, kinds, ids[1:]):
        if (source, kind, target) not in stored:
            return []
    return [nodes[key].name for key in ids]


def summarize(evidence, targets):
    subject = evidence.get("entity", {}).get("name")
    if evidence.get("scope") == "project":
        subject = evidence.get("inventory") or "overview"
        if subject == "technologies" and evidence.get("inventory_total") == 1:
            subject = evidence["highlights"][0]["name"]
    groups = ("highlights", "implementations", "tests", "documents")
    return {
        "status": evidence["status"],
        "subject": subject,
        "target_hit": evidence["status"] == "resolved" and (subject or "").casefold() in targets,
        "candidates": [node["name"] for node in evidence.get("candidates", [])[:5]],
        "mode": evidence.get("retrieval_mode"),
        "has_implementation": any(item.get("excerpt") for item in evidence.get("implementations", [])),
        "truncated": evidence.get("truncated", False),
        "evidence_ids": {key: [item["id"] for item in evidence.get(key, [])] for key in groups},
    }


def audit_step(graph, source, kind, target):
    """Compare a source-reviewed expectation to stored evidence without adding edges."""
    step = {"source": source, "type": kind, "target": target}
    endpoints = []
    for name in (source, target):
        matches = [node for node in graph.nodes if (
            node.name == name if node.type == "API_ENDPOINT" else node.properties.get("reference") == name
        )]
        if not matches:
            return dict(step, status="missing_node", missing=name)
        if len(matches) > 1 or matches[0].properties.get("resolution") == "ambiguous":
            return dict(step, status="ambiguous")
        endpoints.append(matches[0].id)
    links = [edge for edge in graph.relationships if edge.type == kind
             and edge.source == endpoints[0] and edge.target == endpoints[1]]
    if not links:
        return dict(step, status="missing_edge")
    locations = [(edge.properties["path"], edge.properties["line_start"]) for edge in links
                 if edge.properties.get("path") and edge.properties.get("line_start")]
    return dict(step, status="located" if locations else "missing_location", locations=locations)


def audit_zip(graph):
    routes = "backend/app/api/routes.py::"
    jobs = "backend/app/analysis_jobs.py::AnalysisJobs."
    analyze = "backend/app/analysis.py::analyze"
    publish = "backend/app/source_retention.py::publish_with_source"
    steps = [
        ("POST /projects/analyze", "DEPENDS_ON", routes + "analyze_project"),
        (routes + "analyze_project", "CALLS", analyze),
        ("POST /analysis-jobs", "DEPENDS_ON", routes + "start_analysis_job"),
        (routes + "start_analysis_job", "CALLS", jobs + "start"),
        (jobs + "_run", "CALLS", analyze),
        (analyze, "CALLS", "backend/app/parser_worker.py::run_parser"),
        (analyze, "CALLS", publish),
        (analyze, "CALLS", "backend/app/graph/store.py::summarize"),
    ]
    return [audit_step(graph, *step) for step in steps]


def main():
    root = Path(__file__).resolve().parents[1]
    archive = subprocess.check_output(["git", "archive", "--format=zip", SNAPSHOT], cwd=root)
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
    with TemporaryDirectory() as folder:
        settings = Settings(_env_file=None, store="local", data_dir=Path(folder), parser=PARSER,
                            ai_provider="openai", openai_api_key="")
        with patch.object(ProviderRuntime, "post", side_effect=AssertionError("Unexpected provider call")) as post, \
                TestClient(create_app(settings)) as client:
            upload = client.post("/projects/analyze", files={"repository": ("snapshot.zip", archive, "application/zip")})
            upload.raise_for_status()
            project = upload.json()["id"]
            graph = client.app.state.store.get(project)
            workflow = audit_zip(graph)
            nodes = {node.id: node for node in graph.nodes}
            stored = {(edge.source, edge.type, edge.target) for edge in graph.relationships}
            results = []

            def replay(case, question, targets):
                start = perf_counter()
                response = client.post(f"/projects/{project}/ask", json={"question": question})
                elapsed = perf_counter() - start
                response.raise_for_status()
                body = response.json()
                evidence = body["evidence"]
                rows = evidence.get("highlights", [])
                paths = [verify_path(row, nodes, stored) for row in rows if len(row["graph_path"]) > 1]
                allowed = {row["id"] for group in ("highlights", "tests", "documents", "implementations")
                           for row in evidence.get(group, [])}
                if evidence.get("entity"):
                    allowed.add(evidence["entity"]["id"])
                claims = body["answer"].get("claims", [])
                results.append({"case": case, "question": question, "ms": round(elapsed * 1000, 2),
                                "claim_count": len(claims),
                                "invalid_citations": sum(not claim["citations"] or
                                                         not set(claim["citations"]) <= allowed for claim in claims),
                                "handler_id": evidence.get("entity", {}).get("id"),
                                "test_status": evidence.get("test_status"),
                                "paths": paths, "invalid_paths": paths.count([]),
                                "linked_tests": len(evidence.get("tests", [])),
                                "suggested_tests": sum(item.get("type") == "TEST_CASE" and not item.get("edge_types")
                                                       for item in rows),
                                "submission_excerpt": any(".submit(" in row["excerpt"] for row in rows),
                                "save_excerpt": any(".save(" in row["excerpt"] for row in rows),
                                "answer": body["answer"]["status"], **summarize(body["evidence"], targets)})
                return evidence

            for case, question, targets in CASES:
                result = replay(case, question, targets)
                if case == "Q4" and result["status"] == "resolved":
                    reference = result["entity"]["properties"].get("reference")
                    if reference:
                        replay("Q5-scoped", CASES[4][1].replace("the upload handler", reference),
                               [result["entity"]["name"].casefold()])
            replay("Q4-job", "Trace a queued ZIP upload from the API route to storage.", ["start_analysis_job"])
            post.assert_not_called()
            print(json.dumps({"snapshot": SNAPSHOT, "engine_head": revision,
                              "engine_dirty": bool(subprocess.check_output(
                                  ["git", "status", "--porcelain", "--", "backend/app"], cwd=root)),
                              "mode": "local, no key, independent except Q5-scoped",
                              "evidence_items_per_type": settings.evidence_items_per_type,
                              "evidence_excerpt_chars": settings.evidence_excerpt_chars,
                              "archive_sha256": hashlib.sha256(archive).hexdigest(), "parser": PARSER,
                              "zip_steps": workflow, "provider_calls": post.call_count, "results": results}, indent=2))


if __name__ == "__main__":
    main()
