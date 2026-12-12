"""Benchmark the primary API on an isolated, pinned CloudScale snapshot."""

import argparse
import hashlib
import json
import math
from pathlib import Path
from statistics import median
import subprocess
from tempfile import TemporaryDirectory
from time import perf_counter
import tracemalloc
from zipfile import ZipFile
from io import BytesIO

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.models import ArtifactGraph, Node, Relationship


FIXTURE = "cfc2766a7ee6d8ba2a48984abdf6608ac9bef34f:sample_project"
PARSER = "backend.artifact_intelligence.pipeline:parse_project"


def sample_upload():
    archive = subprocess.check_output(["git", "archive", "--format=zip", "--mtime=2026-12-13T00:00:00Z", FIXTURE])
    with ZipFile(BytesIO(archive)) as files:
        return {
            "repository": ("sample.zip", archive, "application/zip"),
            "requirements": ("requirements.md", files.read("requirements.md"), "text/markdown"),
            "mappings": ("mappings.json", files.read("mappings.json"), "application/json"),
        }


def verify_fixture(client, project_id):
    root = f"/projects/{project_id}"
    result = client.get(f"{root}/evidence", params={"question": "Which tests and docs support REQ-001?"})
    result.raise_for_status()
    evidence = result.json()
    assert evidence["status"] == "resolved"
    assert [row["name"] for row in evidence["implementations"]] == ["login"]
    assert {row["name"] for row in evidence["tests"]} == {
        "test_auth_service_successful_login", "test_auth_service_invalid_credentials",
    }
    assert any(row["name"] == "Login implementation" for row in evidence["documents"])
    for row in evidence["tests"] + evidence["documents"]:
        assert row["path"] and row["line_start"]
        assert all(word not in row["path"].casefold() for word in ("order", "inventory"))
    return evidence["implementations"][0]["id"]


def benchmark(client, url, samples, warmups):
    def measure():
        start = perf_counter()
        response = client.get(url)
        elapsed = (perf_counter() - start) * 1000
        response.raise_for_status()
        return elapsed, len(response.content)

    first, size = measure()
    for _ in range(warmups):
        measure()
    results = sorted(measure()[0] for _ in range(samples))
    return {"first_ms": round(first, 3), "median_ms": round(median(results), 3),
            "p95_ms": round(results[math.ceil(samples * 0.95) - 1], 3), "response_bytes": size}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--samples", type=int, default=30)
    parser.add_argument("--warmups", type=int, default=5)
    parser.add_argument("--extra-nodes", type=int, choices=(0, 1000, 4999), default=0)
    args = parser.parse_args()
    if args.samples < 1 or args.warmups < 0:
        parser.error("samples must be positive and warmups nonnegative")

    files = sample_upload()
    with TemporaryDirectory(prefix="graphtrace-baseline-") as directory:
        settings = Settings(_env_file=None, store="local", data_dir=Path(directory), parser=PARSER)
        with TestClient(create_app(settings)) as client:
            response = client.post("/projects/analyze", files=files)
            response.raise_for_status()
            project = response.json()
            entity = verify_fixture(client, project["id"])
            if args.extra_nodes:
                synthetic = ArtifactGraph(project_id="synthetic-scale", nodes=[
                    Node(id="synthetic-scale", type="PROJECT", name="Synthetic scale fixture"),
                    *(Node(id=f"file-{i}", type="FILE", name=f"file-{i}.py") for i in range(args.extra_nodes)),
                ], relationships=[
                    Relationship(source="synthetic-scale", target=f"file-{i}", type="CONTAINS")
                    for i in range(args.extra_nodes)
                ])
                client.post("/projects/import", json=synthetic.model_dump()).raise_for_status()
            root = f"/projects/{project['id']}"
            endpoints = {"project_list": "/projects", "graph": f"{root}/graph",
                         "bounded_dependencies": f"{root}/dependencies/{entity}?max_depth=2"}
            if client.get(f"{root}/graph/preview").status_code == 200:
                endpoints["focused_preview"] = f"{root}/graph/preview?focus={entity}"
            if args.extra_nodes:
                endpoints["synthetic_graph"] = "/projects/synthetic-scale/graph"
                endpoints["synthetic_preview"] = "/projects/synthetic-scale/graph/preview"
            timings = {name: benchmark(client, url, args.samples, args.warmups)
                       for name, url in endpoints.items()}
            tracemalloc.start()
            try:
                client.get(f"{root}/graph").raise_for_status()
                _, python_peak = tracemalloc.get_traced_memory()
            finally:
                tracemalloc.stop()
    print(json.dumps({
        "fixture": FIXTURE, "input_sha256": {name: hashlib.sha256(item[1]).hexdigest()
                                             for name, item in files.items()},
        "nodes": project["node_count"], "relationships": project["relationship_count"],
        "synthetic_nodes": args.extra_nodes + 1 if args.extra_nodes else 0,
        "samples": args.samples, "warmups": args.warmups, "storage": "temporary local JSON",
        "provider_calls": 0, "python_graph_allocation_peak_bytes": python_peak, "endpoints": timings,
    }, indent=2))


if __name__ == "__main__":
    main()
