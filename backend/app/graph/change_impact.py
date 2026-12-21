"""Read-only potential impact over persisted graph evidence."""

from collections import deque
from typing import Literal

from backend.app.graph.project_evidence import without_excerpt
from backend.app.graph.queries import find_node
from backend.app.models import ARCH_TYPES, CODE_TYPES, DEPENDENCY_TYPES, ArtifactGraph, Contract, Node, Relationship

Status = Literal["candidate", "inferred", "verified"]
Category = Literal["dependent", "test", "documentation", "requirement"]
PROPAGATING_TYPES = CODE_TYPES | (ARCH_TYPES - {"TECHNOLOGY"})
TEST_TYPES = {"TEST_CASE", "TEST_CLASS", "TEST_FILE"}
DOC_TYPES = {"DOCUMENT", "SECTION"}


class ImpactStep(Contract):
    from_id: str
    to_id: str
    relationship: Relationship
    status: Status


class ImpactItem(Contract):
    node: Node
    depth: int
    category: Category
    path: list[ImpactStep]
    status: Status


class ImpactView(Contract):
    project_id: str
    seed: Node
    max_depth: int
    limit: int
    truncated: bool
    items: list[ImpactItem]


def edge_status(edge: Relationship) -> Status:
    props = edge.properties
    if props.get("inferred") is True or props.get("provenance") == "frontend_draft_inferred":
        return "inferred"
    confidence = props.get("confidence")
    if isinstance(confidence, (int, float)) and not isinstance(confidence, bool) and confidence < 1:
        return "inferred"
    if props.get("manually_verified") is True or props.get("verified") is True:
        return "verified"
    return "candidate"


def potential_impact(graph: ArtifactGraph, node_id: str, max_depth: int, limit: int) -> ImpactView:
    seed = find_node(graph, node_id)
    nodes = {node.id: node for node in graph.nodes}
    adjacent: dict[str, list[tuple[str, Relationship, Category]]] = {}
    owned: dict[str, list[tuple[str, Relationship, Category]]] = {}

    def add(index, source, target, edge, category):
        index.setdefault(source, []).append((target, edge, category))

    for edge in sorted(graph.relationships, key=lambda e: (e.source, e.target, e.type)):
        source, target = nodes[edge.source], nodes[edge.target]
        if edge.type in DEPENDENCY_TYPES and source.type in PROPAGATING_TYPES and target.type in PROPAGATING_TYPES:
            add(adjacent, target.id, source.id, edge, "dependent")
        elif edge.type == "CONTAINS" and source.type in PROPAGATING_TYPES and target.type in PROPAGATING_TYPES:
            add(adjacent, target.id, source.id, edge, "dependent")
            add(owned, source.id, target.id, edge, "dependent")
        elif edge.type == "IMPLEMENTED_BY":
            add(adjacent, target.id, source.id, edge, "requirement")
            if source.id == node_id:
                add(owned, source.id, target.id, edge, "dependent")
        elif edge.type == "TESTED_BY" and target.type in TEST_TYPES:
            add(adjacent, source.id, target.id, edge, "test")
        elif edge.type == "DOCUMENTED_BY" and target.type in DOC_TYPES:
            add(adjacent, source.id, target.id, edge, "documentation")

    # Only explicitly selected ownership scopes expand downwards. A discovered
    # ancestor or dependent cannot fan out to its unrelated siblings.
    pending = deque([(node_id, [], True)])
    seen = {node_id}
    owned_expanded = {node_id}
    items = []
    omitted = set()
    while pending:
        current, path, expand_owned = pending.popleft()
        neighbors = [(target, edge, category, expand_owned and edge.source == current
                      and edge.type in {"CONTAINS", "IMPLEMENTED_BY"})
                     for target, edge, category in
                     (owned.get(current, []) if expand_owned else []) + adjacent.get(current, [])]
        for target, edge, category, expand_target in neighbors:
            new_item = target not in seen
            new_owned_scope = expand_target and target not in owned_expanded
            if not new_item and not new_owned_scope:
                continue
            if len(path) >= max_depth or (new_item and len(items) >= limit):
                if new_item:
                    omitted.add(target)
                continue
            steps = path + [ImpactStep(from_id=current, to_id=target, relationship=edge, status=edge_status(edge))]
            if new_item:
                seen.add(target)
                statuses = {step.status for step in steps}
                status = "inferred" if "inferred" in statuses else "candidate" if "candidate" in statuses else "verified"
                items.append(ImpactItem(node=without_excerpt(nodes[target]), depth=len(steps), category=category,
                                        path=steps, status=status))
            if new_owned_scope:
                owned_expanded.add(target)
            if category == "dependent":
                pending.append((target, steps, expand_target))
    return ImpactView(project_id=graph.project_id, seed=without_excerpt(seed), max_depth=max_depth,
                      limit=limit, truncated=bool(omitted - seen), items=items)
