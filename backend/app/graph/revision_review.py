"""Read-only relationship and impact review between two stored snapshots."""

from collections import Counter
from hashlib import sha256
import json
from typing import Literal

from backend.app.errors import AppError
from backend.app.graph.change_impact import ImpactView, potential_impact
from backend.app.graph.revisions import RevisionEntity, RevisionItem, revision_items, summarize
from backend.app.graph.review_decisions import ReviewRecord, ReviewRequest, write_decision
from backend.app.models import DEPENDENCY_TYPES, ArtifactGraph, Contract, Relationship


LinkStatus = Literal["stale_candidate", "review_required", "added", "retained", "ambiguous", "not_evaluated"]
LINK_STATUSES = ("stale_candidate", "review_required", "added", "retained", "ambiguous", "not_evaluated")
LINK_TYPES = DEPENDENCY_TYPES | {"IMPLEMENTED_BY", "TESTED_BY", "DOCUMENTED_BY", "REFERENCES", "DESCRIBES"}
CHANGE_STATUSES = {"added", "removed", "modified", "moved", "renamed", "moved_and_renamed"}
LOCATION_PROPERTIES = {"path", "line_start", "line_end", "content_sha256"}


class SnapshotRelationship(Contract):
    source: RevisionEntity
    target: RevisionEntity
    relationship: Relationship


class LinkReviewItem(Contract):
    review_id: str
    status: LinkStatus
    reason: str
    before: SnapshotRelationship | None = None
    after: SnapshotRelationship | None = None
    decision: ReviewRecord | None = None


class LinkReviewView(Contract):
    baseline_id: str
    project_id: str
    counts: dict[str, int]
    total: int
    offset: int
    limit: int
    has_more: bool
    items: list[LinkReviewItem]


class RevisionImpactView(Contract):
    baseline_id: str
    project_id: str
    change: RevisionItem
    baseline: ImpactView | None
    current: ImpactView | None


def edge_key(edge: Relationship):
    return edge.source, edge.type, edge.target


def evidence_properties(edge: Relationship):
    # Whole-file hashes and line positions can change when another definition
    # in the same file is edited. Preserve them in the response but compare the
    # evidence semantics separately from source-location metadata.
    return {key: value for key, value in edge.properties.items() if key not in LOCATION_PROPERTIES}


def classify_link(endpoints: tuple[RevisionItem | None, RevisionItem | None],
                  before: Relationship | None, after: Relationship | None) -> tuple[LinkStatus, str]:
    if any(item and item.status == "ambiguous" for item in endpoints):
        return "ambiguous", "At least one endpoint has ambiguous cross-snapshot identity."
    if any(item is None for item in endpoints):
        return "not_evaluated", "At least one endpoint is outside the supported identity comparison."

    statuses = {item.status for item in endpoints if item}
    tentative = any(item and item.match_basis in {"unique_fingerprint_candidate", "git_rename_candidate"} for item in endpoints)
    if tentative:
        return "review_required", "Endpoint correspondence is a move or rename candidate."
    if before and after:
        if "modified" in statuses or evidence_properties(before) != evidence_properties(after):
            return "review_required", "The relationship appears in both snapshots, but endpoint content or evidence properties changed."
        if "not_evaluated" in statuses:
            return "not_evaluated", "The relationship appears in both snapshots; comparable endpoint content evidence is unavailable."
        return "retained", "Both snapshots contain this directed relationship with matching endpoint fingerprints and evidence properties."
    if "not_evaluated" in statuses and any(item and not (item.before and item.after) and item.status == "not_evaluated"
                                             for item in endpoints):
        return "not_evaluated", "A qualified endpoint identity could not be established."
    if before:
        return "stale_candidate", "The historical directed relationship is absent from the current extracted graph."
    return "added", "The directed relationship is present only in the current extracted graph."


def _link_items(baseline: ArtifactGraph, current: ArtifactGraph):
    revisions = revision_items(baseline, current)
    old_matches = {item.before.id: item for item in revisions if item.before}
    new_matches = {item.after.id: item for item in revisions if item.after}
    old_nodes = {node.id: node for node in baseline.nodes}
    new_nodes = {node.id: node for node in current.nodes}
    new_edges = {edge_key(edge): edge for edge in current.relationships if edge.type in LINK_TYPES}
    matched_edges = set()
    items = []

    def snapshot_edge(edge, nodes):
        if edge is None:
            return None
        return SnapshotRelationship(source=summarize(nodes[edge.source]), target=summarize(nodes[edge.target]),
                                    relationship=edge)

    def record(endpoints, before, after):
        state, reason = classify_link(endpoints, before, after)
        evidence = []
        for edge, nodes in ((before, old_nodes), (after, new_nodes)):
            if edge:
                evidence.append([edge.model_dump(mode="json"), *[
                    nodes[id].model_dump(mode="json") for id in (edge.source, edge.target)
                ]])
            else:
                evidence.append(None)
        review_id = sha256(json.dumps([baseline.project_id, current.project_id, state, evidence], sort_keys=True,
                                      ensure_ascii=False).encode("utf-8")).hexdigest()
        items.append(LinkReviewItem(review_id=review_id, status=state, reason=reason,
                                    before=snapshot_edge(before, old_nodes), after=snapshot_edge(after, new_nodes)))

    for edge in baseline.relationships:
        if edge.type not in LINK_TYPES:
            continue
        source, target = old_matches.get(edge.source), old_matches.get(edge.target)
        counterpart = None
        if source and source.after and target and target.after:
            counterpart = new_edges.get((source.after.id, edge.type, target.after.id))
        if counterpart:
            matched_edges.add(edge_key(counterpart))
        record((source, target), edge, counterpart)

    for key, edge in new_edges.items():
        if key not in matched_edges:
            record((new_matches.get(edge.source), new_matches.get(edge.target)), None, edge)
    return items


def resolve_link(baseline, current, settings, review: ReviewRequest):
    item = next((item for item in _link_items(baseline, current) if item.review_id == review.review_id), None)
    if item is None:
        raise AppError(404, "revision_link_not_found", "The selected relationship evidence changed or is unavailable.")
    if ((review.decision == "acknowledge_removed" and item.status != "stale_candidate") or
            (review.decision == "verify_current" and (item.after is None or item.status in {"ambiguous", "not_evaluated"}))):
        raise AppError(422, "revision_review_invalid", "This decision requires matching relationship evidence in the selected snapshot.")
    return write_decision(settings, current.project_id, review)


def review_links(baseline: ArtifactGraph, current: ArtifactGraph, status: LinkStatus | None,
                 offset: int, limit: int, decisions=None) -> LinkReviewView:
    items = _link_items(baseline, current)
    if decisions:
        for item in items:
            item.decision = decisions.get(item.review_id)

    counts = Counter(item.status for item in items)
    selected = [item for item in items if item.status == status] if status else [
        item for item in items if item.status != "retained"
    ]

    def sort_key(item):
        edge = item.after or item.before
        return (LINK_STATUSES.index(item.status), edge.relationship.type, edge.source.reference or edge.source.name,
                edge.target.reference or edge.target.name, edge.source.id, edge.target.id)

    selected.sort(key=sort_key)
    return LinkReviewView(baseline_id=baseline.project_id, project_id=current.project_id,
                          counts={state: counts[state] for state in LINK_STATUSES},
                          total=len(selected), offset=offset, limit=limit,
                          has_more=offset + limit < len(selected), items=selected[offset:offset + limit])


def revision_impact(baseline: ArtifactGraph, current: ArtifactGraph, side: Literal["baseline", "current"],
                    entity_id: str, max_depth: int, limit: int) -> RevisionImpactView:
    items = revision_items(baseline, current)
    change = next((item for item in items if
                   (entity := item.before if side == "baseline" else item.after) and entity.id == entity_id), None)
    if change is None:
        raise AppError(404, "revision_entity_not_found", "Entity is not part of this snapshot comparison.")
    if change.status not in CHANGE_STATUSES:
        raise AppError(422, "revision_change_unavailable", "Select an added, removed, modified, moved or renamed artifact.")
    return RevisionImpactView(
        baseline_id=baseline.project_id, project_id=current.project_id, change=change,
        baseline=potential_impact(baseline, change.before.id, max_depth, limit) if change.before else None,
        current=potential_impact(current, change.after.id, max_depth, limit) if change.after else None,
    )
