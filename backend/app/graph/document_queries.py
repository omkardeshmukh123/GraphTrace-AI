"""Retrieve explicit document references with their stored source evidence."""

from backend.app.graph.queries import find_node


def documentation(graph, entity_id=None, offset=0, limit=200):
    entity = find_node(graph, entity_id) if entity_id else None
    targets = {entity_id}
    if entity and entity.type == "REQUIREMENT":
        targets.update(edge.target for edge in graph.relationships
                       if edge.source == entity_id and edge.type == "IMPLEMENTED_BY")
    edges = [edge for edge in graph.relationships if edge.type == "DOCUMENTED_BY"
             and (not entity or edge.source in targets)]
    section_ids = {edge.target for edge in edges}
    available = sorted(
        (node for node in graph.nodes if node.type == "SECTION" and (not entity or node.id in section_ids)),
        key=lambda node: (str(node.properties.get("path", "")), node.properties.get("line_start", 0)),
    )
    sections = available[offset:offset + limit]
    selected_ids = {section.id for section in sections}
    edges = [edge for edge in edges if edge.target in selected_ids]
    document_ids = {edge.source for edge in graph.relationships
                    if edge.type == "CONTAINS" and edge.target in selected_ids}
    paths = []
    for edge in edges:
        paths.append([edge.source, edge.target] if not entity or edge.source == entity_id
                     else [entity_id, edge.source, edge.target])
    return {
        "project_id": graph.project_id,
        "documents": [node for node in graph.nodes if node.type == "DOCUMENT"
                      and (not entity or node.id in document_ids)],
        "sections": sections,
        "relationships": edges,
        "status": "mapped" if edges else "unmapped",
        "evidence_paths": paths,
        "total": len(available), "offset": offset, "limit": limit,
        "has_more": offset + len(sections) < len(available),
    }
