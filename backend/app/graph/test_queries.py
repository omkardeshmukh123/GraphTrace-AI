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
    paths = {}
    code_ids = {node.id for node in graph.nodes if node.type in CODE_TYPES}
    owners = adjacency(sorted((edge for edge in graph.relationships if edge.type == "CONTAINS"
                               and (edge.source not in code_ids or edge.target in code_ids)),
                              key=lambda edge: (edge.source, edge.target)), {"CONTAINS"})
    for root in sorted(roots):
        distances, parents, _ = traverse(root, owners, 10)
        for target in distances:
            if target not in code_ids:
                continue
            path = [target]
            while path[-1] != root:
                path.append(parents[path[-1]][0])
            candidate = prefix[root] + list(reversed(path))[1:]
            if target not in paths or (len(candidate), candidate) < (len(paths[target]), paths[target]):
                paths[target] = candidate
    cases = {node.id for node in graph.nodes if node.type == "TEST_CASE"}
    edges = [edge for edge in graph.relationships if edge.type == "TESTED_BY"
             and edge.source in paths and edge.target in cases]
    test_ids = {edge.target for edge in edges}
    evidence_paths = [paths[edge.source] + [edge.target] for edge in edges]
    steps = {(edge.source, edge.type, edge.target) for edge in edges}
    for edge in edges:
        path = paths[edge.source]
        for source, target in zip(path, path[1:]):
            kind = "IMPLEMENTED_BY" if source == entity_id and entity.type == "REQUIREMENT" else "CONTAINS"
            steps.add((source, kind, target))
    evidence = [edge for edge in graph.relationships if (edge.source, edge.type, edge.target) in steps]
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
