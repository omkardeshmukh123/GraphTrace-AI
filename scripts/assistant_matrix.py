"""Compare cold and repeat static Ask results on three local archives."""

import json
import subprocess
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from time import perf_counter
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.provider import ProviderRuntime
from scripts.assistant_baseline import PARSER, SNAPSHOT
from scripts.replay_plombery import DIGEST


def valid_call(reply, focus, target, edge, location):
    evidence, answer = reply["evidence"], reply["answer"]
    if evidence.get("entity", {}).get("id") != focus or answer["status"] != "generated":
        return False
    for row in evidence["highlights"]:
        if row["id"] != target:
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


def replay(client, label, data, caller, callee):
    uploaded = client.post("/projects/analyze", files={"repository": (label + ".zip", data, "application/zip")})
    uploaded.raise_for_status()
    project = uploaded.json()["id"]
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
    for question, focus, target in cases:
        for run in ("first", "repeat"):
            start = perf_counter()
            response = client.post(f"/projects/{project}/ask", json={"question": question})
            elapsed = round((perf_counter() - start) * 1000, 1)
            response.raise_for_status()
            reply = response.json()
            if target:
                location = tuple(nodes[target].properties.get(key) for key in ("path", "line_start", "line_end"))
                passed = all(location) and valid_call(reply, focus, target, edge, location)
            else:
                passed = (reply["evidence"]["status"] == focus and
                          reply["answer"]["status"] == "insufficient_evidence" and not reply["answer"].get("claims"))
            if not passed:
                raise ValueError(f"{label}: {question} {reply['evidence']['status']} {reply['answer']['status']}")
            print(json.dumps(dict(project=label, question=question, run=run, ms=elapsed, status=reply["answer"]["status"])))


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
