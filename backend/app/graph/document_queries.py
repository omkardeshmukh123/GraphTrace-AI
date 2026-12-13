"""Retrieve explicit document references with their stored source evidence."""

import re

from backend.app.graph.queries import find_node, adjacency, traverse
from backend.app.models import CODE_TYPES


def _rank_document_sections(sections, search: str):
    """Prefer phrases, then matches for every term across a section."""
    query = " ".join(search.casefold().split())
    if not query:
        return list(sections)
    ranked = []
    terms = set(re.findall(r"[^\W_]+", query))
    for section in sections:
        fields = [" ".join(str(field or "").casefold().split()) for field in (
            section.name, section.properties.get("path"), section.properties.get("text"),
        )]
        field_terms = [set(re.findall(r"[^\W_]+", field)) for field in fields]
        phrase_rank = next((index for index, field in enumerate(fields) if query in field), None)
        if phrase_rank is not None:
            ranked.append(((0, phrase_rank), section))
        elif terms and terms <= set.union(*field_terms):
            ranked.append(((1, -len(terms & field_terms[0]), -len(terms & field_terms[1])), section))
    return [section for _, section in sorted(ranked, key=lambda match: match[0])]


def documentation(graph, entity_id=None, offset=0, limit=200, *, search="", semantic_rank=None):
    entity = find_node(graph, entity_id) if entity_id else None
    targets = {entity_id}
    prefixes = {entity_id: [entity_id]}
    if entity and entity.type == "REQUIREMENT":
        targets.update(edge.target for edge in graph.relationships
                       if edge.source == entity_id and edge.type == "IMPLEMENTED_BY")
        prefixes.update({target: [entity_id, target] for target in targets if target != entity_id})
    nodes = {node.id: node for node in graph.nodes}
    code_ids = {node.id for node in nodes.values() if node.type in CODE_TYPES}
    edge_index = {(edge.source, edge.target, edge.type): edge for edge in graph.relationships}
    containment = adjacency(sorted(
        (edge for edge in graph.relationships if edge.type == "CONTAINS"
         and edge.source in code_ids and edge.target in code_ids),
        key=lambda edge: (edge.source, edge.target),
    ), {"CONTAINS"})
    for root in sorted(targets & code_ids):
        distances, parents, _ = traverse(root, containment, 10)
        for descendant in distances:
            path = [descendant]
            while path[-1] != root:
                path.append(parents[path[-1]][0])
            candidate = prefixes[root] + list(reversed(path))[1:]
            previous = prefixes.get(descendant)
            if previous is None or (len(candidate), candidate) < (len(previous), previous):
                prefixes[descendant] = candidate
            targets.add(descendant)
    edges = [edge for edge in graph.relationships if edge.type == "DOCUMENTED_BY"
             and (not entity or edge.source in targets)]
    section_ids = {edge.target for edge in edges}
    scope = sorted(
        (node for node in graph.nodes if node.type == "SECTION" and (not entity or node.id in section_ids)),
        key=lambda node: (str(node.properties.get("path", "")),
                          (node.properties.get("line_start")
                           if isinstance(node.properties.get("line_start"), int) else 0), node.id),
    )
    available = scope
    semantic_matches = {}
    if semantic_rank:
        semantic = semantic_rank(available)
        available = [node for node, _ in semantic]
        semantic_matches = {node.id: match for node, match in semantic}
    elif search.strip():
        available = _rank_document_sections(available, search)
    sections = available[offset:] if limit is None else available[offset:offset + limit]
    selected_ids = {section.id for section in sections}
    document_ids = {edge.source for edge in graph.relationships
                    if edge.type == "CONTAINS" and edge.target in selected_ids}
    evidence, paths, path_edges = [], [], {}
    order = {node.id: index for index, node in enumerate(sections)}
    for edge in sorted((edge for edge in edges if edge.target in selected_ids),
                       key=lambda edge: (order[edge.target], edge.source)):
        prefix = prefixes[edge.source] if entity else [edge.source]
        path = [*prefix, edge.target]
        steps = []
        for index, (source, target) in enumerate(zip(prefix, prefix[1:])):
            kind = "IMPLEMENTED_BY" if entity and entity.type == "REQUIREMENT" and index == 0 else "CONTAINS"
            steps.append(edge_index[source, target, kind])
        steps.append(edge)
        paths.append(path)
        path_edges.update(((step.source, step.target, step.type), step) for step in steps)
        evidence.append({"section_id": edge.target,
                         "nodes": [{"id": part, "name": nodes[part].name} for part in path],
                         "relationships": steps})
    analyzed = any(node.type == "PROJECT" and node.properties.get("documentation_analysis") == "static"
                   for node in graph.nodes)
    target_references = {nodes[target].properties.get("reference") for target in targets if target in nodes
                         and isinstance(nodes[target].properties.get("reference"), str)}
    ambiguous = not edges and any(
        isinstance(reference, dict) and reference.get("status") == "ambiguous"
        and (not entity or (isinstance(reference.get("reference"), str)
                            and reference["reference"] in target_references))
        for node in nodes.values() if node.type == "SECTION"
        for reference in (node.properties.get("unresolved_references")
                          if isinstance(node.properties.get("unresolved_references"), list) else [])
    )
    return {
        "project_id": graph.project_id,
        "documents": [node for node in graph.nodes if node.type == "DOCUMENT"
                      and (not entity or node.id in document_ids)],
        "sections": sections,
        "relationships": list(path_edges.values()),
        "status": "mapped" if edges else "ambiguous" if ambiguous else "unmapped" if analyzed else "not_evaluated",
        "evidence_paths": paths,
        "evidence": evidence,
        **({"semantic_matches": [semantic_matches[node.id] for node in sections]} if semantic_rank else {}),
        "scope_total": len(scope),
        "total": len(available), "offset": offset, "limit": limit,
        "has_more": offset + len(sections) < len(available),
    }
