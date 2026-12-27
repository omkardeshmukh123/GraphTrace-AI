"""Run the configured trusted parser in a killable process."""

import json
import os
from pathlib import Path
import signal
import subprocess
import sys
from hashlib import sha256
from time import monotonic

from backend.app.errors import AppError
from backend.app.models import ArtifactGraph
from backend.app.parser_limits import default_parser_memory_mb
from backend.app.plugins import load_plugin


def run_parser(parser_path, project_id, root, requirements, workspace, timeout, check_cancel=None, *, memory_mb=None):
    if memory_mb is None:
        memory_mb = default_parser_memory_mb()
    input_file = workspace / "parser_input.json"
    output_file = workspace / "parser_output.json"
    input_file.write_text(json.dumps({"parser": parser_path, "project_id": project_id,
                                     "root": str(root), "requirements": requirements, "memory_mb": memory_mb}), encoding="utf-8")
    process = subprocess.Popen(
        [sys.executable, "-m", "backend.app.parser_worker", str(input_file), str(output_file)],
        cwd=Path(__file__).resolve().parents[2], stderr=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
        start_new_session=sys.platform == "linux",
    )
    deadline = monotonic() + timeout
    try:
        while True:
            if check_cancel:
                check_cancel()
            remaining = deadline - monotonic()
            if remaining <= 0:
                raise AppError(504, "parser_timeout", "Repository parsing exceeded its time limit.")
            try:
                code = process.wait(timeout=min(remaining, 0.1))
                break
            except subprocess.TimeoutExpired:
                continue
        if code == 73:
            raise AppError(413, "parser_memory_limit", "Parsing exceeded the worker memory budget.")
        if code:
            raise ValueError("Parser worker failed")
    finally:
        if sys.platform == "linux":
            # The compiler can outlive the Python worker during cancellation.
            try:
                os.killpg(process.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
            process.wait()
        elif process.poll() is None:
            process.kill()
            process.wait()
    return ArtifactGraph.model_validate_json(output_file.read_bytes())


def main(input_file, output_file):
    from backend.artifact_intelligence.extraction_cache import ExtractionCache, OUTPUT, SEED, compatibility

    request = json.loads(Path(input_file).read_text(encoding="utf-8"))
    from backend.app.parser_limits import apply_limit
    apply_limit(request["memory_mb"])
    parser = load_plugin(request["parser"], "PARSER")
    workspace = Path(input_file).parent
    arguments = dict(project_id=request["project_id"], repository_root=Path(request["root"]),
                     requirements_text=request["requirements"])
    if request["parser"] in {"backend.artifact_intelligence.pipeline:parse_project",
                             "backend.app.parsers.pipeline:parse_project"}:
        seed = workspace / SEED
        previous = seed.read_bytes() if seed.is_file() else None
        cache = ExtractionCache.load(compatibility(request["parser"]), previous)
        with cache.activate():
            graph = ArtifactGraph.model_validate(parser(**arguments))
        facts = cache.dump()
        if facts and cache.entries:
            (workspace / OUTPUT).write_bytes(facts)
            project = next(node for node in graph.nodes if node.id == graph.project_id)
            project.properties["extraction"] = {
                "sha256": sha256(facts).hexdigest(),
                "reused_files": len(cache.reused - cache.extracted),
                "extracted_files": len(cache.extracted),
                "reused": dict(cache.hits),
            }
    else:
        graph = ArtifactGraph.model_validate(parser(**arguments))
    Path(output_file).write_text(graph.model_dump_json(), encoding="utf-8")


if __name__ == "__main__":
    try:
        main(*sys.argv[1:])
    except MemoryError:
        sys.exit(73)
