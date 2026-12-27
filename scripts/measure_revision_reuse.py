"""Local C4 measurement on the pinned fixture. No remote services or imported execution."""

from collections import defaultdict
import gc
from io import BytesIO
import json
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter, process_time
import tracemalloc

from fastapi import UploadFile

from backend.app.config import Settings
from backend.app.uploads import extract_repository
from backend.artifact_intelligence.extraction_cache import ExtractionCache, compatibility
from backend.artifact_intelligence.pipeline import parse_project
from scripts.hardening_baseline import FIXTURE, PARSER, sample_upload


def measure(root, requirements, seed):
    gc.collect()
    tracemalloc.start()
    try:
        start = perf_counter()
        cpu = process_time()
        with ExtractionCache.load(compatibility(PARSER), seed).activate() as cache:
            graph = parse_project(project_id="profile", repository_root=root, requirements_text=requirements)
        exported = cache.dump()
        elapsed = perf_counter() - start
        used = process_time() - cpu
        peak = tracemalloc.get_traced_memory()[1]
    finally:
        tracemalloc.stop()
    return graph, exported, {
        "fully_reused_python_files": len(cache.reused - cache.extracted),
        "recomputed_python_files": len(cache.extracted),
        "hits": dict(cache.hits), "retained_json_bytes": len(exported),
        "seconds": elapsed, "cpu_seconds": used, "peak_traced_bytes": peak,
    }


def main():
    upload = sample_upload()
    with TemporaryDirectory(prefix="graphtrace-c4-") as folder:
        workspace = Path(folder)
        settings = Settings(_env_file=None, data_dir=workspace / "store", store="local", parser=PARSER)
        root = extract_repository(UploadFile(BytesIO(upload["repository"][1]), filename="sample.zip"),
                                  workspace, settings)
        requirements = upload["requirements"][1].decode("utf-8-sig")
        _, seed, _ = measure(root, requirements, None)
        target = root / "src/auth_service.py"
        target.write_bytes(target.read_bytes() + b"\n\ndef checkout_marker(): return 42\n")
        samples = defaultdict(list)
        for trial in range(3):
            builds = {}
            for mode in (["cold", "reuse"] if trial % 2 == 0 else ["reuse", "cold"]):
                graph, _, metrics = measure(root, requirements, seed if mode == "reuse" else None)
                builds[mode] = graph
                samples[mode].append(metrics)
            assert builds["cold"] == builds["reuse"], "Snapshot differs from cold build"
        print(FIXTURE)
        for mode, reports in samples.items():
            medians = {key: median(row[key] for row in reports)
                       for key in ("seconds", "cpu_seconds", "peak_traced_bytes")}
            print(mode, json.dumps({**reports[-1], **medians}, sort_keys=True))


if __name__ == "__main__":
    main()
