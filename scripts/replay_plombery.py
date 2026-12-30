"""Offline acceptance replay for the supplied Plombery pipeline snapshot."""

from argparse import ArgumentParser
from hashlib import sha256
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.provider import ProviderRuntime
from scripts.assistant_baseline import PARSER, verify_path


DIGEST = "43184005a21b9073e839b2ace5948bf3c9fb7cb0fa334aba51c8d52427f2aac5"
LOCATIONS = {
    "run_pipeline": ("src/plombery/api/routers/pipelines.py", 61, 92),
    "run_pipeline_now": ("src/plombery/orchestrator/__init__.py", 489, 529),
    "create_pipeline_run": ("src/plombery/database/repository.py", 58, 65),
}


def verify(graph, ask):
    nodes = {node.id: node for node in graph.nodes}
    edges = {(edge.source, edge.type, edge.target) for edge in graph.relationships}
    functions = {}
    for name, expected in LOCATIONS.items():
        node, = [item for item in graph.nodes if item.type == "FUNCTION" and item.name == name]
        actual = tuple(node.properties.get(field) for field in ("path", "line_start", "line_end"))
        if actual != expected:
            raise ValueError(f"Unexpected location for {name}")
        functions[name] = node.id
    focus = functions["run_pipeline_now"]
    for question, expected in (
        ("Who calls run_pipeline_now?", "run_pipeline"),
        ("Trace run_pipeline_now through the project.", "create_pipeline_run"),
        ("How does run_pipeline_now process input?", "create_pipeline_run"),
        ("Why might run_pipeline_now fail?", "create_pipeline_run"),
        ("What should I review if I change run_pipeline_now?", "run_pipeline"),
        ("Which functions does run_pipeline_now call?", "create_pipeline_run"),
        ("If I change run_pipeline_now, what could break and which tests should I run?", "run_pipeline"),
    ):
        result = ask(question)
        evidence, answer = result["evidence"], result["answer"]
        if evidence.get("entity", {}).get("id") != focus or answer["status"] != "generated":
            raise ValueError("Unresolved or incorrectly scoped response")
        rows = evidence["highlights"]
        cited = {key for claim in answer["claims"] for key in claim["citations"]}
        allowed = {row["id"] for row in rows + evidence["tests"]} | {focus}
        if not cited <= allowed or functions[expected] not in cited:
            raise ValueError("Missing required symbol or unexpected citation")
        for row in rows:
            if row["id"] == focus:
                # Starting source is a citation, never count it as a verified hop.
                if (row["graph_path"] != [{"id": focus, "name": nodes[focus].name}]
                        or row.get("edge_types") or row["path"] != LOCATIONS["run_pipeline_now"][0]
                        or row["excerpt"] != nodes[focus].properties["source_excerpt"]["text"][:len(row["excerpt"])]
                        or not row["excerpt"]):
                    raise ValueError("Unexpected starting source")
                continue
            if not verify_path(row, nodes, edges):
                raise ValueError("Unverified relationship")
        if question.startswith(("If", "What should")):
            if not any(item["name"].startswith("test_") and item["id"] in cited
                       and (item["id"], "CALLS", focus) in edges for item in rows):
                raise ValueError("No cited direct test caller")
            if not any("unverified" in claim["text"] for claim in answer["claims"]):
                raise ValueError("Missing execution caveat")
        print("PASS", question, len(cited), "unique citations")


def main():
    cli = ArgumentParser(description=__doc__)
    cli.add_argument("archive", type=Path)
    args = cli.parse_args()
    with TemporaryDirectory() as directory:
        settings = Settings(_env_file=None, store="local", data_dir=Path(directory), parser=PARSER,
                            ai_provider="openai", openai_api_key="")
        with args.archive.open("rb") as stream:
            data = stream.read(settings.max_upload_bytes + 1)
        if len(data) > settings.max_upload_bytes or sha256(data).hexdigest() != DIGEST:
            cli.error("Expected the reviewed Plombery snapshot")
        with patch.object(ProviderRuntime, "post", side_effect=AssertionError("External request")) as post, \
                TestClient(create_app(settings)) as client:
            uploaded = client.post("/projects/analyze", files={"repository": ("source.zip", data, "application/zip")})
            uploaded.raise_for_status()
            project = uploaded.json()["id"]

            def ask(question):
                response = client.post(f"/projects/{project}/ask", json={"question":question})
                response.raise_for_status()
                return response.json()

            verify(client.app.state.store.get(project), ask)
            post.assert_not_called()


if __name__ == "__main__":
    main()
