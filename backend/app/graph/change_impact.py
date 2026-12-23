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


class ImpactAssessment(Contract):
    score: int
    level: Literal["low", "moderate", "high", "incomplete", "not_evaluated"]
    counts: dict[str, int]
    reasons: list[str]
    limitations: str


class ImpactView(Contract):
    project_id: str
    seed: Node
    max_depth: int
    limit: int
    truncated: bool
    items: list[ImpactItem]
    assessment: ImpactAssessment


def assess_impact(items: list[ImpactItem], truncated: bool) -> ImpactAssessment:
    counts = {
        "direct": sum(item.category == "dependent" and item.depth == 1 for item in items),
        "indirect": sum(item.category == "dependent" and item.depth > 1 for item in items),
        "tests": sum(item.category == "test" for item in items),
        "requirements": sum(item.category == "requirement" for item in items),
        "documentation": sum(item.category == "documentation" for item in items),
    }
    # Review priority rubric: direct dependencies and requirements warrant
    # extra attention. The score is a weighted count, not a probability.
    score = 3 * counts["direct"] + counts["indirect"] + counts["tests"] + 2 * counts["requirements"] + counts["documentation"]
    level = ("incomplete" if truncated else "not_evaluated" if not items else
             "high" if score >= 10 else "moderate" if score >= 4 else "low")
    reasons = [f"{counts['direct']} direct and {counts['indirect']} indirect dependent candidates.",
               f"{counts['requirements']} linked requirements, {counts['tests']} linked tests and {counts['documentation']} documentation candidates."]
    if not counts["tests"]:
        reasons.append("No linked tests were found within the selected bounds.")
    if truncated:
        reasons.append("The traversal was bounded; the score is a lower bound for the selected graph review.")
    return ImpactAssessment(score=score, level=level, counts=counts, reasons=reasons,
                            limitations="Static graph review priority only; runtime behavior, test coverage and probability of failure are not evaluated.")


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


def traverse_impact(graph: ArtifactGraph, seed_ids: list[str], max_depth: int, limit: int):
    seeds = set(seed_ids)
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
            if source.id in seeds:
                add(owned, source.id, target.id, edge, "dependent")
        elif edge.type == "TESTED_BY" and target.type in TEST_TYPES:
            add(adjacent, source.id, target.id, edge, "test")
        elif edge.type == "DOCUMENTED_BY" and target.type in DOC_TYPES:
            add(adjacent, source.id, target.id, edge, "documentation")

    # Only explicitly selected ownership scopes expand downwards. A discovered
    # ancestor or dependent cannot fan out to its unrelated siblings.
    pending = deque((node_id, [], True) for node_id in seed_ids)
    seen = set(seeds)
    owned_expanded = set(seeds)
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
    # A discovered pytest definition may also exist as a FUNCTION with resolved
    # CALLS edges. When its canonical TEST_CASE has an actual impact path, count
    # the source definition once. Keep both nodes and every stored relationship;
    # a code-only dependent remains visible when no test case path was found.
    test_definitions = set()
    for item in items:
        props = item.node.properties
        if (item.node.type == "TEST_CASE" and isinstance(props.get("path"), str)
                and isinstance(props.get("qualified_name"), str) and isinstance(props.get("line_start"), int)):
            test_definitions.add((f"{props['path']}::{props['qualified_name']}", props["line_start"]))
    items = [item for item in items if not (item.node.type in {"FUNCTION", "METHOD"}
             and isinstance(item.node.properties.get("reference"), str)
             and isinstance(item.node.properties.get("line_start"), int)
             and (item.node.properties.get("reference"), item.node.properties.get("line_start")) in test_definitions)]
    return items, bool(omitted - seen)


def potential_impact(graph: ArtifactGraph, node_id: str, max_depth: int, limit: int) -> ImpactView:
    seed = find_node(graph, node_id)
    items, truncated = traverse_impact(graph, [node_id], max_depth, limit)
    return ImpactView(project_id=graph.project_id, seed=without_excerpt(seed), max_depth=max_depth,
                      limit=limit, truncated=truncated, items=items, assessment=assess_impact(items, truncated))


def impact_evidence(seeds, items, assessment):
    """Only derived graph evidence is sent to the configured answer provider."""
    if not seeds:
        return {"status": "insufficient_evidence"}
    evidence = {"status": "resolved", "scope": "impact", "entity": seeds[0],
                "seeds": [{"id": seed.id, "name": seed.name} for seed in seeds],
                "assessment": assessment.model_dump(mode="json"),
                "implementations": [], "tests": [], "documents": []}
    for item in items:
        group = "tests" if item.category == "test" else "documents" if item.category == "documentation" else "implementations"
        evidence[group].append({"id": item.node.id, "name": item.node.name, "type": item.node.type,
                                "category": item.category, "depth": item.depth, "status": item.status,
                                "path": [{"from": step.from_id, "to": step.to_id, "source": step.relationship.source,
                                          "target": step.relationship.target, "type": step.relationship.type,
                                          "status": step.status} for step in item.path]})
    return evidence
