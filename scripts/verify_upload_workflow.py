"""Replay two labelled questions on an explicitly selected local source ZIP."""

from argparse import ArgumentParser
from collections import Counter
from hashlib import sha256
from io import BytesIO
import json
import re
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.provider import ProviderRuntime
from scripts.assistant_baseline import PARSER, verify_path


def check_workflow(graph, trace, review, files, *, route, handler, sink, tests, callback=None):
    """Score against independent labels, stored edges and original source, not answer prose."""
    nodes = {node.id: node for node in graph.nodes}
    edges = {(edge.source, edge.type, edge.target) for edge in graph.relationships}
    checks = {}
    selected = []
    for case, reply in (("trace", trace), ("impact", review)):
        evidence = reply["evidence"]
        subject = evidence.get("entity", {}).get("id")
        checks[case + "_subject"] = (evidence["status"] == "resolved" and subject in nodes
                                      and nodes[subject].properties.get("reference") == handler)
        if not checks[case + "_subject"]:
            continue
        selected.append(subject)
        rows = evidence["highlights"]
        paths = [verify_path(item, nodes, edges) for item in rows if len(item["graph_path"]) > 1]
        checks[case + "_directions"] = bool(paths) and all(paths)
        claims = reply["answer"].get("claims", [])
        supplied = {item["id"] for item in rows + evidence["tests"]} | {subject}
        checks[case + "_citations"] = bool(claims) and all(
            claim["citations"] and set(claim["citations"]) <= supplied for claim in claims)
        checks[case + "_ranges"] = all(matches_source(item, files, nodes) for item in rows + evidence["tests"])
        if case == "trace":
            if callback:
                # Require independent route registration, dispatch excerpt and worker storage path.
                # A threadpool reference must never be counted as a directed CALLS hop.
                from backend.app.graph.retrieval import workflow_code
                cited = {key for claim in claims for key in claim["citations"]}
                checks["route_registration"] = any(
                    row["id"] == subject and row["edge_types"] == ["DEPENDS_ON"]
                    and verify_path(row, nodes, edges) == [route, nodes[subject].name] for row in rows)
                worker = [node for node in graph.nodes if node.type == "FUNCTION"
                          and node.properties.get("reference") == callback]
                if len(worker) != 1:
                    checks["callback_identity"] = False
                    continue
                statement = re.compile(rf"\bawait\s+run_in_threadpool\s*\(\s*{re.escape(worker[0].name)}\s*,")
                checks["callback_reference"] = any(
                    row["id"] == subject and statement.search(workflow_code(row["excerpt"])) for row in rows
                ) and any(subject in claim["citations"] and worker[0].name in claim["text"]
                          and "unverified" in claim["text"] for claim in claims)
                checks["callback_storage_path"] = any(
                    row["graph_path"][0]["id"] == worker[0].id and row["graph_path"][-1]["id"] == row["id"]
                    and row["id"] in cited and nodes[row["id"]].properties.get("reference") == sink
                    and row["edge_types"] == ["CALLS"] * (len(row["graph_path"]) - 1)
                    and bool(verify_path(row, nodes, edges)) for row in rows)
                continue
            checks["storage_path"] = any(
                path and path[0] == route and path[1] == nodes[subject].name
                and nodes[row["id"]].properties.get("reference") == sink
                and row["graph_path"][1]["id"] == subject
                and row["edge_types"] == ["DEPENDS_ON"] + ["CALLS"] * (len(path) - 2)
                and row["id"] == row["graph_path"][-1]["id"]
                and row["id"] in {key for claim in claims for key in claim["citations"]}
                for row in rows if len(path := verify_path(row, nodes, edges)) >= 3)
        else:
            checks["affected_routes"] = {row["name"] for row in rows
                                         if row.get("type") == "API_ENDPOINT"} == {route}
            checks["test_selection"] = sorted(item["name"] for item in rows + evidence["tests"]
                                               if item.get("type") == "TEST_CASE" or item in evidence["tests"]) == sorted(tests)
    checks["same_handler"] = len(selected) == 2 and selected[0] == selected[1]
    return {"passed": all(checks.values()), "checks": checks}


def archive_paths(names):
    """Match the importer's single enclosing directory removal."""
    roots = {name.split("/", 1)[0] for name in names}
    prefix = next(iter(roots)) + "/" if len(roots) == 1 else ""
    return {name.removeprefix(prefix): name for name, count in Counter(names).items()
            if count == 1 and not name.endswith("/")}


def matches_source(row, files, nodes=None):
    path, start, end = row["path"], row["line_start"], row["line_end"]
    if path not in files or not row["excerpt"] or not isinstance(start, int) or not isinstance(end, int):
        return False
    if nodes is not None:
        node = nodes.get(row["id"])
        if not node or node.name != row["name"] or node.properties.get("path") != path:
            return False
        first, last = node.properties.get("line_start"), node.properties.get("line_end")
        if not isinstance(first, int) or not isinstance(last, int) or not first <= start <= end <= last:
            return False
    lines = files[path].splitlines()
    return 1 <= start <= end <= len(lines) and "\n".join(lines[start - 1:end]) == row["excerpt"]


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("--archive", type=Path, required=True)
    cli.add_argument("--sha256", required=True, help="Previously reviewed archive digest")
    cli.add_argument("--route", required=True, help="Expected HTTP method and path")
    cli.add_argument("--handler", required=True, help="Qualified handler reference")
    cli.add_argument("--sink", required=True, help="Qualified storage function reference")
    cli.add_argument("--callback", help="Reviewed threadpool callback reference with a separate stored path")
    cli.add_argument("--test", dest="tests", action="append", default=[], help="Expected test name, repeatable")
    args = cli.parse_args()
    with TemporaryDirectory() as tmp:
        settings = Settings(_env_file=None, store="local", data_dir=Path(tmp), parser=PARSER,
                            ai_provider="openai", openai_api_key="")
        with args.archive.open("rb") as stream:
            data = stream.read(settings.max_upload_bytes + 1)
        if len(data) > settings.max_upload_bytes or sha256(data).hexdigest() != args.sha256.casefold():
            cli.error("Archive exceeds the upload limit or its SHA-256 differs from the reviewed revision.")
        with patch.object(ProviderRuntime, "post", side_effect=AssertionError("Provider call")) as post, \
                TestClient(create_app(settings)) as client:
            uploaded = client.post("/projects/analyze", files={"repository": ("snapshot.zip", data, "application/zip")})
            uploaded.raise_for_status()
            project = uploaded.json()["id"]
            graph = client.app.state.store.get(project)

            def ask(question):
                response = client.post(f"/projects/{project}/ask", json={"question": question})
                response.raise_for_status()
                return response.json()

            destination = "storage" if args.callback else "graph storage"
            trace = ask(f"Trace a ZIP upload from the API route to {destination}. Show me the code.")
            selected = trace["evidence"].get("entity", {}).get("properties", {}).get("reference")
            review = ask(f"If I change {selected or 'the upload handler'}, what could break and which tests should I run?")
            post.assert_not_called()
            # Only inspect admitted, bounded files after normal import validation.
            files = {}
            with ZipFile(BytesIO(data)) as zipped:
                names = archive_paths(zipped.namelist())
                for body in (trace, review):
                    evidence = body["evidence"]
                    for item in evidence.get("highlights", []) + evidence.get("tests", []):
                        path = item["path"]
                        if not path or path in files or path not in names:
                            continue
                        if zipped.getinfo(names[path]).file_size <= settings.max_parse_file_bytes:
                            files[path] = zipped.read(names[path]).decode("utf-8-sig")
            report = check_workflow(graph, trace, review, files, route=args.route, handler=args.handler,
                                    sink=args.sink, tests=args.tests, callback=args.callback)
            print(json.dumps({"sha256": args.sha256, "provider_calls": post.call_count, **report}, indent=2))
            if not report["passed"]:
                raise SystemExit(1)


if __name__ == "__main__":
    main()
