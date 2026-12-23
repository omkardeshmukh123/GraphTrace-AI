"""Evaluate static impact against a changed-file heuristic on the pinned sample."""

import argparse
from collections import Counter
from io import BytesIO
import json
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter
import tracemalloc
from zipfile import ZipFile

from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from scripts.hardening_baseline import FIXTURE, PARSER, sample_upload

CHANGED_FILE = "src/auth_service.py"
SEED = "AuthService.login"
# Source-inspected review targets. The controller's untyped receiver and the
# architecture prose are intentionally included even if extraction misses them.
POSITIVE = {
    ("FUNCTION", "src/controllers.py", "handle_login"),
    ("TEST_CASE", "tests/test_auth.py", "test_auth_service_successful_login"),
    ("TEST_CASE", "tests/test_auth.py", "test_auth_service_invalid_credentials"),
    ("SECTION", "authentication.md", "Login implementation"),
    ("SECTION", "architecture.md", "Traceability & Dependency Chains"),
    ("REQUIREMENT", "", "REQ-001"),
}
NEGATIVE = {
    ("FUNCTION", CHANGED_FILE, "logout"),
    ("FUNCTION", CHANGED_FILE, "verify_token"),
    ("FUNCTION", CHANGED_FILE, "verify_password"),
    ("FUNCTION", "src/controllers.py", "handle_checkout"),
    ("TEST_CASE", "tests/test_orders.py", "test_order_service_creation_and_payment"),
    ("TEST_CASE", "tests/test_inventory.py", "test_inventory_reservation_success"),
    ("SECTION", "authentication.md", "Repository lookup"),
    ("REQUIREMENT", "", "REQ-002"),
}


def label(node):
    props = node["properties"]
    if node["type"] == "REQUIREMENT":
        return "REQUIREMENT", "", props["reference"]
    return node["type"], props.get("path", ""), node["name"]


def score(predicted):
    hits = predicted & POSITIVE
    false_positives = predicted & NEGATIVE
    misses = POSITIVE - predicted
    return {"true_positives": sorted(hits), "false_positives": sorted(false_positives),
            "false_negatives": sorted(misses), "outside_labeled_scope": sorted(predicted - POSITIVE - NEGATIVE),
            "precision_on_labeled_targets": len(hits) / (len(hits) + len(false_positives)) if hits or false_positives else None,
            "recall_on_labeled_targets": len(hits) / len(POSITIVE)}


def measured(fn, samples):
    values = []
    result = fn()
    for _ in range(samples):
        start = perf_counter()
        assert fn() == result
        values.append((perf_counter() - start) * 1000)
    tracemalloc.start()
    try:
        fn()
        _, peak = tracemalloc.get_traced_memory()
    finally:
        tracemalloc.stop()
    return result, {"median_ms": round(median(values), 3), "python_request_allocation_peak_bytes": peak}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--samples", type=int, default=10)
    args = cli.parse_args()
    if args.samples < 1:
        cli.error("samples must be positive")
    files = sample_upload()
    with ZipFile(BytesIO(files["repository"][1])) as archive:
        original = archive.read(CHANGED_FILE).decode("utf-8")
        draft = original.replace('raise ValueError("Invalid credentials")', 'raise ValueError("Authentication denied")')
        assert original != draft
        revised_zip = BytesIO()
        with ZipFile(revised_zip, "w") as revised:
            for info in archive.infolist():
                revised.writestr(info, draft.encode("utf-8") if info.filename == CHANGED_FILE else archive.read(info))
    with TemporaryDirectory(prefix="graphtrace-phase8-baseline-") as folder:
        settings = Settings(_env_file=None, store="local", data_dir=Path(folder), parser=PARSER)
        with TestClient(create_app(settings)) as client:
            def upload(payload):
                start = perf_counter()
                response = client.post("/projects/analyze", files=payload)
                response.raise_for_status()
                return response.json()["id"], round((perf_counter() - start) * 1000, 3)

            baseline, baseline_import_ms = upload(files)
            root = f"/projects/{baseline}"
            def get(path, **params):
                response = client.get(path, params=params)
                response.raise_for_status()
                return response.json()

            def paged_items(path, **params):
                offset = 0
                while True:
                    page = get(path, limit=200, offset=offset, **params)
                    yield from page["items"]
                    if not page["has_more"]:
                        break
                    offset += len(page["items"])

            graph = get(root + "/graph")
            seed = next(node for node in graph["nodes"] if node["properties"].get("reference") == f"{CHANGED_FILE}::{SEED}")
            labels = [label(node) for node in graph["nodes"]]
            assert all(labels.count(item) == 1 for item in POSITIVE | NEGATIVE)

            def file_heuristic():
                return {label(node) for node in get(root + "/graph")["nodes"]
                        if node["properties"].get("path") == CHANGED_FILE and node["id"] != seed["id"]}

            def graph_impact():
                result = get(root + "/impact/" + seed["id"], max_depth=3, limit=200)
                for item in result["items"]:
                    assert all(step["relationship"] in graph["relationships"] for step in item["path"])
                return {label(item["node"]) for item in result["items"]}, result["truncated"]

            baseline_predictions, heuristic_metrics = measured(file_heuristic, args.samples)
            (graph_predictions, truncated), graph_metrics = measured(graph_impact, args.samples)
            start = perf_counter()
            preview = client.post(root + "/draft/impact", json={"files": [{"path": CHANGED_FILE, "original": original, "draft": draft}]})
            preview.raise_for_status()
            preview_ms = round((perf_counter() - start) * 1000, 3)
            current, full_rebuild_ms = upload({**files, "repository": ("revision.zip", revised_zip.getvalue(), "application/zip")})
            comparison_url = f"/projects/{current}/revisions/compare"
            comparison = list(paged_items(comparison_url, baseline_id=baseline))
            preview_symbols = {row["after"]["reference"] for row in preview.json()["changes"]
                               if row["status"] == "modified" and row["after"]["type"] == "FUNCTION"}
            rebuilt_symbols = {row["after"]["reference"] for row in comparison
                               if row["status"] == "modified" and row["after"]["type"] == "FUNCTION"}
            assert preview_symbols == rebuilt_symbols == {f"{CHANGED_FILE}::{SEED}"}
            unchanged = list(paged_items(comparison_url, baseline_id=baseline, status="unchanged"))
            assert any(row["after"]["type"] == "TEST_CASE" and row["after"]["name"] == "test_order_service_creation_and_payment"
                       for row in unchanged)
            links = paged_items(f"/projects/{current}/revisions/links", baseline_id=baseline)
            login_links = [row for row in links if row["before"] and seed["id"] in
                           {row["before"]["source"]["id"], row["before"]["target"]["id"]}]
            assert login_links and all(row["status"] != "retained" for row in login_links)
            assert get(root + "/graph") == graph
    print(json.dumps({"fixture": FIXTURE, "edit": f"{CHANGED_FILE} — login error message", "samples": args.samples,
                      "labeled_positive": sorted(POSITIVE), "labeled_negative": sorted(NEGATIVE),
                      "changed_file_heuristic": {**score(baseline_predictions), **heuristic_metrics},
                      "stored_graph_impact": {**score(graph_predictions), **graph_metrics, "max_depth": 3, "limit": 200, "truncated": truncated},
                      "input_graph_nodes": len(graph["nodes"]), "input_graph_relationships": len(graph["relationships"]),
                      "baseline_import_ms": baseline_import_ms, "edited_file_preview_ms": preview_ms,
                      "full_revision_import_ms": full_rebuild_ms, "matching_modified_functions": sorted(preview_symbols),
                      "login_link_statuses": dict(Counter(row["status"] for row in login_links)),
                      "unrelated_order_test_unchanged": True, "provider_calls": 0}, indent=2))


if __name__ == "__main__":
    main()
