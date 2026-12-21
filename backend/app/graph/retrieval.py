"""Retrieve bounded graph evidence for project overviews and named entities."""

from collections import Counter
import re

from backend.app.graph.document_queries import documentation
from backend.app.graph.queries import adjacency, traverse
from backend.app.graph.test_queries import related_tests
from backend.app.models import CODE_TYPES, ArtifactGraph

REQUIREMENT_REFERENCE = re.compile(r"(?<![\w-])req-[\w-]+", re.IGNORECASE)
PROJECT_SUBJECT = r"(?:the |this |my )?(?:project|repository|repo|codebase|system)"
OVERVIEW_QUESTION = re.compile(
    rf"(?:"
    rf"(?:please )?(?:(?:briefly )?(?:explain|describe|summarize|summarise)(?: me)?|"
    rf"tell me about|give me (?:a brief |a short |an? )?(?:overview|summary) (?:of|for)) {PROJECT_SUBJECT}"
    rf"|(?:overview|summary) (?:of|for) {PROJECT_SUBJECT}"
    rf"|{PROJECT_SUBJECT} (?:overview|summary)"
    rf"|what (?:does {PROJECT_SUBJECT} do|is {PROJECT_SUBJECT}(?: about)?)"
    rf")(?: (?:in short|briefly|in a few words|at a high level))?[.?!]*"
)
QUESTION_WORDS = {"about", "could", "describe", "documentation", "explain", "implemented",
                  "implementation", "project", "requirement", "support", "tests", "their",
                  "these", "where", "which", "would"}
INVENTORY_TYPES = {
    "modules": {"MODULE", "PACKAGE", "COMPONENT", "SERVICE"},
    "packages": {"PACKAGE", "MODULE"},
    "components": {"COMPONENT", "SERVICE"},
    "services": {"SERVICE"},
    "technologies": {"TECHNOLOGY"},
    "requirements": {"REQUIREMENT"},
}
INVENTORY_QUESTION = re.compile(
    rf"(?:please )?(?:list|show(?: me)?|tell me|describe|explain|give me (?:a |the )?list of|"
    rf"what(?: are)?|which|how many) (?:all (?:of )?)?(?:the )?"
    rf"(?:(?:project|repository|repo|codebase|system)'s )?"
    rf"(?P<kind>{'|'.join(INVENTORY_TYPES)})"
    rf"(?: (?:are |have been )?(?:implemented|defined|used|present|there)| are| exist)?"
    rf"(?: (?:in|of|for|by) {PROJECT_SUBJECT})?[.?!]*"
)


def bound_evidence(evidence, max_items, max_excerpt):
    truncated = False
    if evidence["status"] == "resolved":
        for group in ("implementations", "tests", "documents", "highlights"):
            if group not in evidence:
                continue
            items = evidence[group]
            evidence[group] = items[:max_items]
            truncated |= len(items) > len(evidence[group])
            for item in evidence[group]:
                excerpt = item["excerpt"]
                item["excerpt"] = excerpt[:max_excerpt]
                truncated |= len(excerpt) > len(item["excerpt"])
    else:
        candidates = evidence["candidates"]
        evidence["candidates"] = candidates[:max_items]
        truncated = len(candidates) > len(evidence["candidates"])
    if truncated:
        evidence["truncated"] = True
    return evidence


def _search_terms(text: str) -> set[str]:
    text = re.sub(r"\b(?:sign[ -]?in|log[ -]?in|authentication)\b", "authentication", text.casefold())
    return {word for word in re.findall(r"[^\W_]+", text)
            if len(word) >= 5 and word not in QUESTION_WORDS}


def _cite(nodes, node, path):
    properties = node.properties
    return {
        "id": node.id, "name": node.name, "path": properties.get("path"),
        "line_start": properties.get("line_start"), "line_end": properties.get("line_end"),
        "excerpt": str(properties.get("text") or ""),
        "graph_path": [{"id": part, "name": nodes[part].name} for part in path],
    }


def _project_overview(graph, inventory=None):
    nodes = {node.id: node for node in graph.nodes}
    root = nodes[graph.project_id]
    _, parents, _ = traverse(root.id, adjacency(graph.relationships, {"CONTAINS"}), 6)

    def cite(node):
        path = [node.id]
        while path[-1] in parents:
            path.append(parents[path[-1]][0])
        item = _cite(nodes, node, reversed(path))
        return {**item, "type": node.type,
                "excerpt": item["excerpt"] or str(node.properties.get("description") or "")}

    categories = {"SYSTEM": 0, "COMPONENT": 1, "REQUIREMENT": 2}
    if inventory:
        categories = {kind: index for index, kind in enumerate(sorted(INVENTORY_TYPES[inventory]))}
    highlights = sorted((node for node in graph.nodes if node.type in categories),
                        key=lambda node: (categories[node.type], node.name.casefold(), node.id))
    inventory_terms = {inventory, inventory.rstrip("s")} if inventory else set()
    if inventory in {"modules", "packages", "components", "services"}:
        inventory_terms.update({"module", "modules", "member", "architecture", "component", "components", "service"})
    documents = sorted((node for node in graph.nodes if node.type == "SECTION"),
                       key=lambda node: (
                           not bool(inventory_terms & set(re.findall(r"[a-z]+", node.name.casefold()))) if inventory else False,
                           not str(node.properties.get("path", "")).casefold().startswith("readme."),
                           str(node.properties.get("path", "")), node.properties.get("line_start") or 0, node.id,
                       ))
    evidence = {
        "status": "resolved", "scope": "project", "entity": root,
        "overview": {"node_count": len(nodes), "relationship_count": len(graph.relationships),
                     "counts": dict(Counter(node.type for node in graph.nodes))},
        "highlights": [cite(node) for node in highlights],
        "documents": [cite(node) for node in documents],
        "implementations": [], "tests": [],
        "test_status": None, "documentation_status": None,
    }
    if inventory:
        evidence["inventory"] = inventory
        evidence["inventory_total"] = len(highlights)
    return evidence


def retrieve_evidence(graph: ArtifactGraph, question: str):
    question = " ".join(question.casefold().split())
    references = set(REQUIREMENT_REFERENCE.findall(question))
    inventory = INVENTORY_QUESTION.fullmatch(question)
    if not references and inventory:
        return _project_overview(graph, inventory.group("kind"))
    if not references and OVERVIEW_QUESTION.fullmatch(question):
        return _project_overview(graph)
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

    def related(items, report):
        paths = {}
        for path in report["evidence_paths"]:
            previous = paths.get(path[-1])
            if previous is None or (len(path), path) < (len(previous), previous):
                paths[path[-1]] = path
        return [_cite(nodes, node, paths[node.id]) for node in items]

    return {
        "status": "resolved", "entity": entity,
        "implementations": [_cite(nodes, nodes[target], [entity.id, target]) for target in implementation_ids],
        "tests": related(test_report["tests"], test_report),
        "documents": related(docs_report["sections"], docs_report),
        "test_status": test_report["status"], "documentation_status": docs_report["status"],
    }
