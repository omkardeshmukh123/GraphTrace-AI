"""Offline Ask AI replay on a pinned, statically analyzed Git archive."""

import hashlib
from collections import Counter
from io import BytesIO
from zipfile import ZipFile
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


def initial_gap(row):
    """First observable unsuccessful gate. A missing key is an environment gap."""
    if row["case"] == "Q5" and row["status"] == "ambiguous":
        return None if row["answer"] == "insufficient_evidence" and not row["claim_count"] else "clarification"
    if row["status"] != "resolved" or not row["target_hit"]:
        return "resolution"
    if row["invalid_paths"]:
        return "retrieval"
    if row["invalid_citations"] or row["answer"] == "invalid_citations":
        return "validation"
    if not row["claim_count"]:
        return "generation"
    return None


def audit_integrity(nodes, edges):
    from backend.app.graph.change_impact import edge_status
    from backend.app.models import CODE_TYPES
    by_id = {node.id: node for node in nodes}
    counts = Counter(duplicate_ids=len(nodes) - len(by_id), dangling_edges=0, illegal_directions=0,
                     duplicate_edges=0, ambiguous=0, unresolved=0)
    provenance = Counter()
    seen = set()
    for node in nodes:
        resolution = node.properties.get("resolution")
        if resolution in ("ambiguous", "unresolved"):
            counts[resolution] += 1
    for edge in edges:
        key = (edge.source, edge.type, edge.target)
        if key in seen:
            counts["duplicate_edges"] += 1
        seen.add(key)
        left, right = by_id.get(edge.source), by_id.get(edge.target)
        if not left or not right:
            counts["dangling_edges"] += 1
            continue
        props = getattr(edge, "properties", {})
        if props.get("manually_verified") is True:
            provenance["manual"] += 1
        elif props:
            provenance[edge_status(edge)] += 1
        else:
            provenance["candidate"] += 1
        if edge.type == "IMPLEMENTED_BY" and (left.type != "REQUIREMENT" or right.type not in CODE_TYPES):
            counts["illegal_directions"] += 1
        elif edge.type == "CALLS" and (left.type not in CODE_TYPES or right.type not in CODE_TYPES):
            counts["illegal_directions"] += 1
    return {**counts, "provenance": dict(provenance)}


def score_replay(rows):
    """Score retrieval and reference integrity independently of generated prose."""
    handler = next((row["handler_id"] for row in rows if row["case"] == "Q4"), None)
    failed = []
    for row in rows:
        matched = row["status"] == "resolved" and row["target_hit"]
        if row["case"] == "Q5":
            matched = (row["status"] == "ambiguous" and row["answer"] == "insufficient_evidence"
                       and not row["claim_count"])
        elif row["case"] == "Q5-scoped":
            matched = matched and handler and row["handler_id"] == handler
        if not matched or row["invalid_paths"] or row["invalid_citations"]:
            failed.append(row["case"])
    return {"passed": len(rows) - len(failed), "failed": failed,
            "with_claims": sum(bool(row["claim_count"]) for row in rows)}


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


def audit_sources(nodes, files, digests=None):
    """Check indexed symbol excerpts against the pinned archive without logging bodies."""
    totals = Counter(verified=0, mismatched=0, unavailable=0, partial=0, stale=0, unknown_revision=0)
    names = Counter()
    for node in nodes:
        if node.type not in {"FUNCTION", "METHOD", "CLASS"}:
            continue
        names[node.name] += 1
        props = node.properties
        excerpt = props.get("source_excerpt") or {}
        lines = files.get(props.get("path"))
        if lines is None or excerpt.get("status") != "available":
            totals["unavailable"] += 1
            continue
        start, end = props.get("line_start"), props.get("line_end")
        if (not isinstance(start, int) or not isinstance(end, int) or not 1 <= start <= end <= len(lines)
                or excerpt.get("path", props["path"]) != props["path"]
                or excerpt.get("line_start", start) != start):
            totals["mismatched"] += 1
            continue
        if digests is not None:
            recorded = excerpt.get("content_sha256")
            if not recorded or not digests.get(props["path"]):
                totals["unknown_revision"] += 1
                continue
            if recorded != digests[props["path"]]:
                totals["stale"] += 1
                continue
        original = "\n".join(lines[start - 1:end])
        snippet = excerpt.get("text")
        if not isinstance(snippet, str) or excerpt.get("line_end", end) != start + snippet.count("\n"):
            totals["mismatched"] += 1
        elif excerpt.get("truncated") and snippet and original.startswith(snippet):
            totals["partial"] += 1
        elif original and original == snippet:
            totals["verified"] += 1
        else:
            totals["mismatched"] += 1
    return {**totals, "ambiguous_names": sum(count > 1 for count in names.values())}


def audit_coverage(nodes, members, excluded=None):
    """Account for archive files independently of whether the parser emitted symbols."""
    paths = {path for path in members if path and not path.endswith("/")}
    languages = {".py": "Python", ".ts": "TypeScript", ".tsx": "TypeScript",
                 ".js": "JavaScript", ".jsx": "JavaScript"}
    statuses = {}
    missing = set()
    symbol_paths = set()
    for node in nodes:
        path = node.properties.get("path")
        if node.type in {"DOCUMENT", "TEST_FILE"}:
            statuses.setdefault(path, set()).add(node.properties.get("status"))
        if node.type in {"FUNCTION", "METHOD", "CLASS"}:
            if path in paths:
                symbol_paths.add(path)
            else:
                missing.add(path or node.id)
    by_language, by_artifact = {}, {}
    for path in sorted(paths):
        file = Path(path)
        suffix = file.suffix.lower()
        language = languages.get(suffix, "other")
        if suffix in {".md", ".markdown", ".rst", ".txt"}:
            artifact = "documentation"
        elif "tests" in file.parts or file.name.startswith("test_") or ".spec." in file.name:
            artifact = "tests"
        elif suffix in languages:
            artifact = "source"
        else:
            artifact = "other"
        states = statuses.get(path, set())
        failed = bool(states & {"parse_error", "unreadable"})
        if excluded and path in excluded:
            state = "excluded"
        elif "parsed" in states:
            state = "partial" if failed else "parsed"
        elif path in symbol_paths:
            state = "partial" if failed else "symbols_only"
        elif failed:
            state = "failed"
        elif artifact == "other" and suffix not in {".json", ".yaml", ".yml", ".toml", ".ini", ".cfg"}:
            state = "unsupported"
        else:
            state = "unassessed"
        by_language.setdefault(language, Counter())[state] += 1
        by_artifact.setdefault(artifact, Counter())[state] += 1
    return {"by_language": by_language, "by_artifact": by_artifact,
            "missing_symbol_files": len(missing), "requirements": sum(n.type == "REQUIREMENT" for n in nodes),
            "exclusion_reasons": Counter((excluded or {}).values())}


def ranking_diagnostics(matches, selected):
    """Report competition rank, counting a symbol once at its best score."""
    best = {}
    for score, node in matches:
        best[node.id] = max(score, best.get(node.id, score))
    top = max(best.values(), default=None)
    return {"candidate_count": len(best), "top_ties": sum(value == top for value in best.values()),
            "selected_rank": 1 + sum(value > best[selected] for value in best.values()) if selected in best else None}


def shareable_results(rows):
    """Export benchmark outcomes without questions, symbols, file names or code."""
    output = []
    fields = ("case", "ms", "status", "mode", "first_gap", "invalid_paths", "invalid_citations",
              "truncated", "claim_count", "provider_calls", "answer", "omitted_by_group",
              "candidate_count", "top_ties", "selected_rank")
    for row in rows:
        public = {key: row[key] for key in fields if key in row}
        usage = row.get("usage")
        public["usage"] = None if usage is None else {
            key: usage[key] for key in ("input_tokens", "output_tokens", "cached_input_tokens", "cache_write_tokens")
            if isinstance(usage.get(key), int)}
        public["timings_ms"] = {stage: duration for stage, duration in row.get("timings_ms", {}).items()
                                if stage in {"normalize", "retrieve", "rewrite", "bound", "answer", "generate"}
                                and isinstance(duration, (float, int))}
        output.append(public)
    return output


def main():
    from argparse import ArgumentParser
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--redacted", action="store_true", help="Report only aggregate counts and anonymized case outcomes")
    args = parser.parse_args()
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
            with ZipFile(BytesIO(archive)) as snapshot:
                files, digests = {}, {}
                for path in snapshot.namelist():
                    if path.endswith((".py", ".ts", ".tsx", ".js", ".jsx")):
                        data = snapshot.read(path)
                        digests[path] = hashlib.sha256(data).hexdigest()
                        files[path] = data.decode("utf-8-sig").splitlines()
                source_audit = audit_sources(graph.nodes, files, digests)
                from backend.app.uploads import exclusion_reason
                excluded = {entry.filename: reason for entry in snapshot.infolist() if not entry.is_dir()
                            and (reason := exclusion_reason(entry.filename.split("/"), entry.file_size, settings))}
                coverage = audit_coverage(graph.nodes, snapshot.namelist(), excluded)
            nodes = {node.id: node for node in graph.nodes}
            stored = {(edge.source, edge.type, edge.target) for edge in graph.relationships}
            results = []

            def replay(case, question, targets):
                from backend.app.graph.retrieval import bound_evidence
                omitted = {}
                def measure(evidence, *args):
                    groups = ("highlights", "implementations", "documents", "tests", "candidates")
                    before = {group: len(evidence.get(group, [])) for group in groups}
                    bounded = bound_evidence(evidence, *args)
                    omitted.update({key: count - len(bounded.get(key, [])) for key, count in before.items()})
                    return bounded

                from contextlib import ExitStack
                from backend.app.graph import retrieval, answers
                timings = Counter()
                rankings = []
                resolve = retrieval._resolve_candidates

                def record_candidates(graph, matches, question, mode):
                    matches = list(matches)
                    result = resolve(graph, matches, question, mode)
                    rankings.append(ranking_diagnostics(matches, getattr(result.get("entity"), "id", None)))
                    return result

                def timed(stage, operation):
                    def wrapped(*args, **kwargs):
                        tick = perf_counter()
                        try:
                            return operation(*args, **kwargs)
                        finally:
                            timings[stage] += round((perf_counter() - tick) * 1000, 3)
                    return wrapped

                previous_calls = post.call_count
                start = perf_counter()
                with ExitStack() as trace:
                    trace.enter_context(patch.object(retrieval, "_resolve_candidates", record_candidates))
                    for module, name, stage in (
                        (retrieval, "_conversation_text", "normalize"),
                        (retrieval, "retrieve_evidence", "retrieve"),
                        (answers, "plan_search", "rewrite"),
                        (retrieval, "bound_evidence", "bound"),
                        (answers, "answer_question", "answer"),
                        (answers, "_generate", "generate"),
                    ):
                        operation = measure if stage == "bound" else getattr(module, name)
                        trace.enter_context(patch.object(module, name, timed(stage, operation)))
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
                                "retrieval_mode": evidence.get("retrieval_mode"),
                                **(rankings[-1] if rankings else {}),
                                "candidate_ids": [node["id"] for node in evidence.get("candidates", [])],
                                "provider_calls": post.call_count - previous_calls,
                                "timings_ms": dict(timings),
                                "omitted_by_group": omitted,
                                "usage": body["answer"].get("usage"),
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
                results[-1]["first_gap"] = initial_gap(results[-1])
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
            if args.redacted:
                print(json.dumps({"snapshot": SNAPSHOT, "engine_head": revision, "provider_calls": post.call_count,
                                  "source_audit": source_audit, "coverage": coverage,
                                  "integrity": audit_integrity(graph.nodes, graph.relationships),
                                  "retrieval_score": score_replay(results),
                                  "results": shareable_results(results)}, indent=2))
                return
            print(json.dumps({"snapshot": SNAPSHOT, "engine_head": revision,
                              "engine_dirty": bool(subprocess.check_output(
                                  ["git", "status", "--porcelain", "--", "backend/app"], cwd=root)),
                              "mode": "local, no key, independent except Q5-scoped",
                              "evidence_items_per_type": settings.evidence_items_per_type,
                              "evidence_excerpt_chars": settings.evidence_excerpt_chars,
                              "archive_sha256": hashlib.sha256(archive).hexdigest(), "parser": PARSER,
                              "zip_steps": workflow, "provider_calls": post.call_count,
                              "integrity": audit_integrity(graph.nodes, graph.relationships),
                              "source_audit": source_audit, "coverage": coverage,
                              "retrieval_score": score_replay(results), "results": results}, indent=2))


if __name__ == "__main__":
    main()
