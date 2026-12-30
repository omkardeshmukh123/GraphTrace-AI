"""Compare cold and repeat static Ask results on three local archives."""

import json
import subprocess
from io import BytesIO
from statistics import median
from zipfile import ZipFile
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.provider import ProviderRuntime
from scripts.assistant_baseline import PARSER, SNAPSHOT, ranking_diagnostics
from scripts.replay_plombery import DIGEST


def compare_ranking(graph, subject):
    """Exercise fusion with one known hit. This measures wiring, not model quality."""
    from backend.app.graph.retrieval import _rank_candidates

    def controlled(nodes, question):
        return [(node, {"ranking_score": 1.0}) for node in nodes if node.id == subject.id]

    def outage(nodes, question):
        raise ValueError("Embedding unavailable")

    report = {}
    for label, rank in (("keyword", None), ("controlled_hybrid", controlled), ("outage", outage)):
        matches, mode = _rank_candidates(graph, subject.name.replace("_", " "), rank, {subject.type})
        report[label] = ranking_diagnostics(matches, subject.id)
        if label == "outage" and (mode != "keyword_fallback" or report[label] != report["keyword"]):
            raise ValueError("Keyword results changed on provider outage")
    return report


def valid_call(reply, focus, target, edge, location, files=None):
    evidence, answer = reply["evidence"], reply["answer"]
    if evidence.get("entity", {}).get("id") != focus or answer["status"] != "generated":
        return False
    for row in evidence["highlights"]:
        if row["id"] != target:
            continue
        if files is not None and not matches_archive(row, files):
            continue
        path, start, end = location
        if row.get("path") != path or row.get("line_start") != start or not start <= (row.get("line_end") or 0) <= end:
            continue
        if row.get("edge_types") != ["CALLS"] or [step["id"] for step in row["graph_path"]] != [edge[0], edge[2]]:
            continue
        caller, callee = row["graph_path"]
        return any(claim["citations"] == [target] and
                   claim["text"] == f"Static call: {caller['name']} → {callee['name']}."
                   for claim in answer["claims"])
    return False


def public_result(label, case, run, elapsed, reply):
    """Keep symbols, paths, questions and generated content out of shared logs."""
    return dict(project=label, case=case, run=run, ms=elapsed, status=reply["answer"]["status"])


def matches_archive(row, files):
    path = row.get("path")
    start, end = row.get("line_start"), row.get("line_end")
    if not path or not isinstance(start, int) or not isinstance(end, int):
        return False
    matches = [lines for key, lines in files.items() if key == path or key.partition("/")[2] == path]
    return (len(matches) == 1 and 1 <= start <= end <= len(matches[0])
            and bool(row.get("excerpt")) and row["excerpt"] == "\n".join(matches[0][start - 1:end]))


def replay(client, label, data, caller, callee):
    uploaded = client.post("/projects/analyze", files={"repository": (label + ".zip", data, "application/zip")})
    uploaded.raise_for_status()
    project = uploaded.json()["id"]
    with ZipFile(BytesIO(data)) as archive:
        files = {key: archive.read(key).decode("utf-8-sig").splitlines()
                 for key in archive.namelist() if key.endswith(".py")}
    graph = client.app.state.store.get(project)
    nodes = {node.id: node for node in graph.nodes}
    edge, = [(link.source, link.type, link.target) for link in graph.relationships
             if link.type == "CALLS" and nodes[link.source].name == caller and nodes[link.target].name == callee]
    reference = nodes[edge[0]].properties["reference"]
    cases = [(f"Who calls @{nodes[edge[2]].properties['reference']}?", edge[2], edge[0]),
             (f"Which functions does @{reference} call?", edge[0], edge[2]),
             ("Who calls graphtrace_missing_symbol_9f82?", "no_entity", None)]
    if label == "sample":
        cases.append(("Which functions does login call?", "ambiguous", None))
    if label == "graphtrace":
        cases.append(("Who calls analyze?", "ambiguous", None))
    durations = {"first": [], "repeat": []}
    for case, (question, focus, target) in enumerate(cases, 1):
        for run in ("first", "repeat"):
            start = perf_counter()
            response = client.post(f"/projects/{project}/ask", json={"question": question})
            elapsed = round((perf_counter() - start) * 1000, 1)
            response.raise_for_status()
            reply = response.json()
            if target:
                location = tuple(nodes[target].properties.get(key) for key in ("path", "line_start", "line_end"))
                passed = all(location) and valid_call(reply, focus, target, edge, location, files)
            else:
                passed = (reply["evidence"]["status"] == focus and
                          reply["answer"]["status"] == "insufficient_evidence" and not reply["answer"].get("claims"))
            if not passed:
                raise ValueError(f"{label} case {case}: {reply['evidence']['status']} {reply['answer']['status']}")
            print(json.dumps(public_result(label, case, run, elapsed, reply)))
            durations[run].append(elapsed)
    print(json.dumps({"project": label, "cases": len(cases), "archive_sha256": sha256(data).hexdigest(),
                      "ranking": compare_ranking(graph, nodes[edge[0]]),
                      "median_ms": {run: median(times) for run, times in durations.items()}}))


def main():
    root = Path(__file__).resolve().parents[1]
    with TemporaryDirectory() as folder:
        settings = Settings(_env_file=None, store="local", data_dir=Path(folder), parser=PARSER,
                            ai_provider="openai", openai_api_key="")
        with (root / "plombery-main.zip").open("rb") as stream:
            archive = stream.read(settings.max_upload_bytes + 1)
        if len(archive) > settings.max_upload_bytes or sha256(archive).hexdigest() != DIGEST:
            raise ValueError("Expected the reviewed Plombery ZIP")
        with patch.object(ProviderRuntime, "post", side_effect=AssertionError("Unexpected provider call")) as post, \
                TestClient(create_app(settings)) as client:
            for label, ref, caller, callee in (
                ("sample", "34c492d87fa80d97736cdccacba273935bbf2eda", "login", "verify_password"),
                ("graphtrace", SNAPSHOT, "analyze_project", "analyze"),
            ):
                data = subprocess.check_output(["git", "archive", "--format=zip", ref], cwd=root)
                replay(client, label, data, caller, callee)
            replay(client, "plombery", archive, "run_pipeline", "run_pipeline_now")
            post.assert_not_called()


if __name__ == "__main__":
    main()
