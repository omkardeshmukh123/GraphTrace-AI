"""Static test mappings with explicit paths and bounded ownership expansion."""

from backend.app.graph.queries import find_node, adjacency, traverse
from backend.app.models import ArtifactGraph, CODE_TYPES


def related_tests(graph: ArtifactGraph, entity_id: str):
    entity = find_node(graph, entity_id)
    roots = {entity_id}
    prefix = {entity_id: [entity_id]}
    if entity.type == "REQUIREMENT":
        prefix = {edge.target: [entity_id, edge.target] for edge in graph.relationships
                  if edge.source == entity_id and edge.type == "IMPLEMENTED_BY"}
        roots = set(prefix)
    owners = adjacency(graph.relationships, {"CONTAINS"})
    paths = {}
    code_ids = {node.id for node in graph.nodes if node.type in CODE_TYPES}
    for root in roots:
        distances, parents, _ = traverse(root, owners, 10)
        for target in distances:
            if target not in code_ids:
                continue
            path = [target]
            while path[-1] != root:
                path.append(parents[path[-1]][0])
            paths[target] = prefix[root] + list(reversed(path))[1:]
    edges = [edge for edge in graph.relationships if edge.type == "TESTED_BY" and edge.source in paths]
    test_ids = {edge.target for edge in edges}
    evidence_paths = [paths[edge.source] + [edge.target] for edge in edges]
    pairs = {pair for path in evidence_paths for pair in zip(path, path[1:])}
    evidence = [edge for edge in graph.relationships if (edge.source, edge.target) in pairs]
    analyzed = any(node.type == "PROJECT" and node.properties.get("test_analysis") == "pytest_static"
                   for node in graph.nodes)
    return {
        "project_id": graph.project_id, "entity": entity,
        "status": "mapped" if edges else ("unmapped" if analyzed else "not_evaluated"),
        "tests": [node for node in graph.nodes if node.id in test_ids],
        "relationships": evidence,
        "evidence_paths": evidence_paths,
        "note": "Static references identify mapped tests. Execution and runtime coverage have not been evaluated.",
    }
