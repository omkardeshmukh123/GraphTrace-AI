"""Retain bounded excerpts and query evidence by stored identifiers."""

from hashlib import sha256
from datetime import datetime, timezone

from backend.app.errors import AppError
from backend.app.models import CODE_TYPES


def mapping_review(properties, source_type, target_type, prior, review):
    if source_type != "REQUIREMENT" or target_type not in CODE_TYPES:
        raise AppError(422, "invalid_mapping", "A review connects a requirement to code.")
    version = properties.get("mapping_version", 0)
    if version != review.version:
        raise AppError(409, "review_conflict", "This mapping changed. Reload review details.")
    if review.decision == "remove" and not prior:
        raise AppError(409, "mapping_missing", "This mapping does not exist.")
    action = {
        "version": version + 1, "requirement_id": review.requirement_id, "implementation_id": review.implementation_id,
        "previous": "mapped" if prior else "unmapped", "decision": review.decision,
        "reviewer": "local profile", "note": review.note, "time": datetime.now(timezone.utc).isoformat(),
    }
    records = [*properties.get("mapping_reviews", []), action]
    return {**properties, "mapping_version": version + 1, "mapping_reviews": records}, action


def retain_excerpts(graph, root, maximum=1200):
    files = {}
    nodes = []
    for node in graph.nodes:
        path = node.properties.get("path")
        start = node.properties.get("line_start")
        if not isinstance(path, str) or not isinstance(start, int) or start < 1:
            nodes.append(node)
            continue
        if path not in files:
            file = (root / path).resolve()
            try:
                if not file.is_relative_to(root):
                    raise OSError
                content = file.read_bytes()
                files[path] = (content.decode("utf-8-sig").splitlines(), sha256(content).hexdigest())
            except (OSError, UnicodeError):
                files[path] = None
        if files[path] is None:
            nodes.append(node)
            continue
        lines, content_hash = files[path]
        end = node.properties.get("line_end")
        if not isinstance(end, int) or end < start:
            end = start
        if start > len(lines):
            nodes.append(node)
            continue
        bounded_end = min(end, len(lines))
        text = "\n".join(lines[start - 1:bounded_end])
        retained = text[:maximum]
        excerpt = {
            "status": "available", "path": path, "line_start": start,
            "line_end": start + retained.count("\n"), "content_sha256": content_hash,
            "text": retained, "truncated": len(text) > maximum,
        }
        nodes.append(node.model_copy(update={"properties": {**node.properties, "source_excerpt": excerpt}}))
    return graph.model_copy(update={"nodes": nodes})


def entity_search(graph, search, offset, limit):
    term = search.casefold().strip()
    matches = []
    for node in graph.nodes:
        name = node.name.casefold()
        fields = (name, *(str(node.properties.get(key) or "").casefold() for key in ("reference", "path")))
        if any(term in value for value in fields):
            rank = 0 if term in fields else 1 if any(value.startswith(term) for value in fields) else 2
            matches.append((rank, name, node.id, node))
    return {"entities": [without_excerpt(item[-1]) for item in sorted(matches)[offset:offset + limit]],
            "total": len(matches), "has_more": offset + limit < len(matches)}


def without_excerpt(node):
    properties = node["properties"] if isinstance(node, dict) else node.properties
    if "source_excerpt" not in properties:
        return node
    summary = {key: value for key, value in properties.items() if key != "source_excerpt"}
    if isinstance(node, dict):
        return {**node, "properties": summary}
    return node.model_copy(update={"properties": summary})
