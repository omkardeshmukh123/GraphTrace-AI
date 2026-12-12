"""Retrieve bounded, project-scoped graph evidence for named entities."""

import re

from backend.app.graph.document_queries import documentation
from backend.app.graph.test_queries import related_tests
from backend.app.models import CODE_TYPES, ArtifactGraph

REQUIREMENT_REFERENCE = re.compile(r"(?<![\w-])req-[\w-]+", re.IGNORECASE)
QUESTION_WORDS = {"about", "could", "describe", "documentation", "explain", "implemented",
                  "implementation", "project", "requirement", "support", "tests", "their",
                  "these", "where", "which", "would"}


def _search_terms(text: str) -> set[str]:
    text = re.sub(r"\b(?:sign[ -]?in|log[ -]?in|authentication)\b", "authentication", text.casefold())
    return {word for word in re.findall(r"[^\W_]+", text)
            if len(word) >= 5 and word not in QUESTION_WORDS}


def retrieve_evidence(graph: ArtifactGraph, question: str):
    question = " ".join(question.casefold().split())
    references = set(REQUIREMENT_REFERENCE.findall(question))
    matches = []
    requirement_matches = []
    terms = _search_terms(question)
    for node in graph.nodes:
        if node.type not in CODE_TYPES | {"REQUIREMENT"}:
            continue
        reference = str(node.properties.get("reference") or "").casefold()
        if references:
            if node.type == "REQUIREMENT" and reference in references:
                matches.append((0, node))
            continue
        names = {reference, node.name.casefold()}
        for name in names - {""}:
            if re.search(rf"(?<![\w-]){re.escape(name)}(?![\w-])", question):
                matches.append((len(name), node))
        if node.type == "REQUIREMENT":
            overlap = terms & _search_terms(node.name)
            if overlap:
                requirement_matches.append((len(overlap), node))
    if not matches and not references:
        matches = requirement_matches
    strongest = max((rank for rank, _ in matches), default=0)
    candidates = {node.id: node for rank, node in matches if rank == strongest}
    if len(candidates) != 1:
        return {
            "status": "ambiguous" if candidates else "no_entity",
            "candidates": sorted(candidates.values(), key=lambda node: node.id),
        }

    entity = next(iter(candidates.values()))
    nodes = {node.id: node for node in graph.nodes}
    test_report = related_tests(graph, entity.id)
    docs_report = documentation(graph, entity.id, limit=None)
    implementation_ids = sorted({edge.target for edge in graph.relationships
                                 if edge.source == entity.id and edge.type == "IMPLEMENTED_BY"})

    def cite(node, paths):
        properties = node.properties
        return {
            "id": node.id, "name": node.name, "path": properties.get("path"),
            "line_start": properties.get("line_start"), "line_end": properties.get("line_end"),
            "excerpt": str(properties.get("text") or ""),
            "graph_path": [{"id": part, "name": nodes[part].name} for part in paths],
        }

    def related(items, report):
        paths = {}
        for path in report["evidence_paths"]:
            previous = paths.get(path[-1])
            if previous is None or (len(path), path) < (len(previous), previous):
                paths[path[-1]] = path
        return [cite(node, paths[node.id]) for node in items]

    return {
        "status": "resolved", "entity": entity,
        "implementations": [cite(nodes[target], [entity.id, target]) for target in implementation_ids],
        "tests": related(test_report["tests"], test_report),
        "documents": related(docs_report["sections"], docs_report),
        "test_status": test_report["status"], "documentation_status": docs_report["status"],
    }
