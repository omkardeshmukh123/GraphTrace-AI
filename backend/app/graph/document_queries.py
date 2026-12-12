"""Retrieve explicit document references with their stored source evidence."""

from backend.app.graph.queries import find_node, adjacency, traverse
from backend.app.models import CODE_TYPES


def _rank_document_sections(sections, search: str):
    """Rank literal matches across the supplied sections, preserving ties."""
    query = " ".join(search.casefold().split())
    if not query:
        return list(sections)
    ranked = []
    for section in sections:
        fields = (section.name, section.properties.get("path"), section.properties.get("text"))
        for rank, field in enumerate(fields):
            if query in " ".join(str(field or "").casefold().split()):
                ranked.append((rank, section))
                break
    return [section for _, section in sorted(ranked, key=lambda match: match[0])]


def documentation(graph, entity_id=None, offset=0, limit=200, *, search="", semantic_rank=None):
    entity = find_node(graph, entity_id) if entity_id else None
    targets = {entity_id}
    prefixes = {entity_id: [entity_id]}
    if entity and entity.type == "REQUIREMENT":
        targets.update(edge.target for edge in graph.relationships
                       if edge.source == entity_id and edge.type == "IMPLEMENTED_BY")
        prefixes.update({target: [entity_id, target] for target in targets if target != entity_id})
    code_ids = {node.id for node in graph.nodes if node.type in CODE_TYPES}
    containment = adjacency([edge for edge in graph.relationships
                             if edge.source in code_ids and edge.target in code_ids], {"CONTAINS"})
    for root in list(targets & code_ids):
        distances, parents, _ = traverse(root, containment, 10)
        for descendant in distances:
            path = [descendant]
            while path[-1] != root:
                path.append(parents[path[-1]][0])
            prefixes.setdefault(descendant, prefixes[root] + list(reversed(path))[1:])
            targets.add(descendant)
    edges = [edge for edge in graph.relationships if edge.type == "DOCUMENTED_BY"
             and (not entity or edge.source in targets)]
    section_ids = {edge.target for edge in edges}
    available = sorted(
        (node for node in graph.nodes if node.type == "SECTION" and (not entity or node.id in section_ids)),
        key=lambda node: (str(node.properties.get("path", "")), node.properties.get("line_start", 0)),
    )
    if semantic_rank:
        available = semantic_rank(available)
    elif search.strip():
        available = _rank_document_sections(available, search)
    sections = available[offset:] if limit is None else available[offset:offset + limit]
    selected_ids = {section.id for section in sections}
    edges = [edge for edge in edges if edge.target in selected_ids]
    document_ids = {edge.source for edge in graph.relationships
                    if edge.type == "CONTAINS" and edge.target in selected_ids}
    paths = []
    for edge in edges:
        paths.append((prefixes[edge.source] if entity else [edge.source]) + [edge.target])
    pairs = {pair for path in paths for pair in zip(path, path[1:])}
    edges = [edge for edge in graph.relationships if (edge.source, edge.target) in pairs]
    analyzed = any(node.type == "PROJECT" and node.properties.get("documentation_analysis") == "static"
                   for node in graph.nodes)
    return {
        "project_id": graph.project_id,
        "documents": [node for node in graph.nodes if node.type == "DOCUMENT"
                      and (not entity or node.id in document_ids)],
        "sections": sections,
        "relationships": edges,
        "status": "mapped" if edges else ("unmapped" if analyzed else "not_evaluated"),
        "evidence_paths": paths,
        "total": len(available), "offset": offset, "limit": limit,
        "has_more": offset + len(sections) < len(available),
    }
