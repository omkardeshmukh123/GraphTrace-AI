"""Use the application's installed TypeScript compiler for static source evidence."""

import json
import os
from pathlib import Path
import shutil
import subprocess

from .models import Entity, EntityType, Relationship, RelationshipType

JAVASCRIPT_EXTENSIONS = {".js", ".jsx", ".ts", ".tsx"}


def javascript_evidence(sources: dict[str, bytes]) -> dict[str, dict]:
    """Return per-file results, omitting unavailable compiler/input evidence."""
    node = shutil.which("node")
    if not node or not sources:
        return {}
    inputs = []
    for path, content in sources.items():
        try:
            inputs.append({"path": path, "source": content.decode("utf-8-sig")})
        except UnicodeError:
            continue
    if not inputs:
        return {}
    script = Path(__file__).with_name("javascript_ast.cjs").resolve()
    env = {key: value for key, value in os.environ.items() if key.upper() not in {"NODE_OPTIONS", "NODE_PATH"}}
    try:
        result = subprocess.run([node, str(script)], input=json.dumps(inputs).encode("utf-8"),
                                stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, check=True,
                                cwd=script.parent, env=env, timeout=20)
        records = json.loads(result.stdout)
        return {item["path"]: record for item, record in zip(inputs, records, strict=True)}
    except (OSError, subprocess.SubprocessError, ValueError):
        return {}


def repository_javascript_evidence(files: list[Path], root: Path) -> dict[str, dict]:
    sources = {}
    for file in files:
        if file.suffix.lower() in JAVASCRIPT_EXTENSIONS:
            try:
                sources[file.relative_to(root).as_posix()] = file.read_bytes()
            except OSError:
                continue
    return javascript_evidence(sources)


def javascript_relationships(records: dict[str, dict], entities: list[Entity]) -> list[Relationship]:
    nodes = {}
    for entity in entities:
        if entity.properties.get("language") not in {"JavaScript", "TypeScript"}:
            continue
        if entity.type == EntityType.FILE:
            nodes[Path(entity.properties["relative_path"]).as_posix(), None, None] = entity.id
        elif entity.type == EntityType.FUNCTION:
            nodes[Path(entity.properties["file_path"]).as_posix(), entity.properties.get("parent_class"), entity.name] = entity.id

    def key(path, symbol):
        return (path, symbol["parent"], symbol["name"]) if symbol else (path, None, None)

    edges = {}
    for path, record in records.items():
        for dependency in record.get("dependencies", []):
            source = nodes.get(key(path, dependency.get("source")))
            target = nodes.get(key(dependency["target_path"], dependency.get("target")))
            if not source or not target or source == target:
                continue
            edge_type = RelationshipType.IMPORTS if dependency["type"] == "IMPORTS" else RelationshipType.CALLS
            identity = source, edge_type, target
            if identity not in edges:
                edges[identity] = Relationship(source=source, type=edge_type, target=target, properties={
                    "path": path, "line_start": dependency["line_start"], "line_end": dependency["line_end"],
                    "provenance": "static_analysis", "resolution": dependency["resolution"],
                })
    return list(edges.values())
