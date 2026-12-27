"""Compare independent, immutable project snapshots using explicit evidence."""

from collections import Counter, defaultdict
from typing import Literal

from pydantic import ValidationError

from backend.app.models import ArtifactGraph, Contract, Node, GitRevision, GitFileChange

RevisionStatus = Literal[
    "added", "removed", "modified", "moved", "renamed", "moved_and_renamed",
    "unchanged", "ambiguous", "not_evaluated",
]
STATUSES = ("added", "removed", "modified", "moved", "renamed", "moved_and_renamed",
            "unchanged", "ambiguous", "not_evaluated")
SYMBOL_TYPES = {"CLASS", "FUNCTION", "METHOD", "INTERFACE"}
TRACKED_TYPES = SYMBOL_TYPES | {"API_ENDPOINT", "FILE", "TEST_FILE", "TEST_CLASS", "TEST_CASE",
                                "DOCUMENT", "SECTION", "REQUIREMENT"}


class RevisionEntity(Contract):
    id: str
    type: str
    name: str
    reference: str | None = None
    path: str | None = None
    line_start: int | None = None
    line_end: int | None = None
    fingerprint_kind: str | None = None


class RevisionItem(Contract):
    status: RevisionStatus
    match_basis: Literal["qualified_identity", "unique_fingerprint_candidate", "git_rename_candidate", "unmatched", "ambiguous"]
    before: RevisionEntity | None = None
    after: RevisionEntity | None = None
    reason: str


class GitComparisonEvidence(Contract):
    baseline_commit: str
    current_commit: str
    changes: list[GitFileChange]
    omitted_changes: int


class RevisionView(Contract):
    baseline_id: str
    project_id: str
    counts: dict[str, int]
    excluded_types: list[str]
    total: int
    offset: int
    limit: int
    has_more: bool
    items: list[RevisionItem]
    git_evidence: GitComparisonEvidence | None = None


def git_comparison(baseline: ArtifactGraph, current: ArtifactGraph) -> GitComparisonEvidence | None:
    try:
        old, new = [
            GitRevision.model_validate(next(node for node in graph.nodes if node.id == graph.project_id).properties.get("git_revision"))
            for graph in (baseline, current)
        ]
    except ValidationError:
        return None
    if old.repository_key == new.repository_key and old.commit == new.baseline_commit:
        return GitComparisonEvidence(baseline_commit=old.commit, current_commit=new.commit,
                                     changes=new.changes, omitted_changes=new.omitted_changes)
    return None


def string(value) -> str | None:
    return value if isinstance(value, str) and value else None


def fingerprint(node: Node):
    record = node.properties.get("revision_fingerprint")
    if not isinstance(record, dict):
        return None
    kind, digest = string(record.get("kind")), string(record.get("digest"))
    return (kind, digest) if kind and digest else None


def identity(node: Node, doc_targets: dict[str, str]):
    props = node.properties
    path = string(props.get("path"))
    reference = string(props.get("reference"))
    if node.type in SYMBOL_TYPES | {"REQUIREMENT", "API_ENDPOINT"}:
        key = reference
    elif node.type in {"FILE", "TEST_FILE"}:
        key = path or reference
    elif node.type in {"TEST_CLASS", "TEST_CASE"}:
        name = string(props.get("qualified_name"))
        key = f"{path}::{name}" if path and name else None
    elif node.type == "SECTION" and props.get("format") == "python_docstring":
        key = doc_targets.get(node.id)
    elif node.type == "SECTION":
        anchor = string(props.get("anchor"))
        key = f"{path}#{anchor}" if path and anchor else None
    elif node.type == "DOCUMENT":
        key = f"{path}::docstrings" if path and props.get("format") == "python_docstring" else path
    else:
        key = None
    return (node.type, key) if key else None


def fingerprints_for_moves(node: Node):
    record = fingerprint(node)
    if node.type == "REQUIREMENT" or not record:
        return None
    kind, digest = record
    rename = string(node.properties["revision_fingerprint"].get("rename_digest"))
    return node.type, kind, rename or digest


def summarize(node: Node | None):
    if node is None:
        return None
    props = node.properties
    record = fingerprint(node)
    return RevisionEntity(id=node.id, type=node.type, name=node.name,
                          reference=string(props.get("reference")) or string(props.get("qualified_name")),
                          path=string(props.get("path")),
                          line_start=props.get("line_start") if type(props.get("line_start")) is int else None,
                          line_end=props.get("line_end") if type(props.get("line_end")) is int else None,
                          fingerprint_kind=record[0] if record else None)


def indexed(graph: ArtifactGraph):
    nodes = {node.id: node for node in graph.nodes if node.type in TRACKED_TYPES}
    described = defaultdict(set)
    for edge in graph.relationships:
        if edge.type == "DESCRIBES" and edge.source in nodes and edge.target in nodes:
            section = nodes[edge.source]
            if section.type == "SECTION" and section.properties.get("format") == "python_docstring":
                described[section.id].add(edge.target)
    ambiguous_docs = {node_id for node_id, targets in described.items() if len(targets) > 1}
    doc_targets = {node_id: reference for node_id, targets in described.items() if len(targets) == 1
                   and (reference := string(nodes[next(iter(targets))].properties.get("reference")))}
    keys, moves = defaultdict(list), defaultdict(list)
    for node in nodes.values():
        if key := identity(node, doc_targets):
            keys[key].append(node)
            if move_key := fingerprints_for_moves(node):
                moves[move_key].append(node)
    return nodes, keys, moves, ambiguous_docs


def revision_items(baseline: ArtifactGraph, current: ArtifactGraph) -> list[RevisionItem]:
    before, old_keys, old_moves, old_ambiguous_docs = indexed(baseline)
    after, new_keys, new_moves, new_ambiguous_docs = indexed(current)
    items = []
    matched_old, matched_new = set(), set()

    def record(state, basis, reason, old=None, new=None):
        items.append(RevisionItem(status=state, match_basis=basis, reason=reason,
                                  before=summarize(old), after=summarize(new)))
        if old:
            matched_old.add(old.id)
        if new:
            matched_new.add(new.id)

    for node_id in sorted(old_ambiguous_docs):
        record("ambiguous", "ambiguous", "Docstring describes multiple symbols.", old=before[node_id])
    for node_id in sorted(new_ambiguous_docs):
        record("ambiguous", "ambiguous", "Docstring describes multiple symbols.", new=after[node_id])

    for key in sorted(old_keys.keys() | new_keys.keys()):
        old_group, new_group = old_keys.get(key, []), new_keys.get(key, [])
        if len(old_group) <= 1 and len(new_group) <= 1 and (not old_group or not new_group):
            continue
        if len(old_group) != 1 or len(new_group) != 1:
            for old in old_group:
                record("ambiguous", "ambiguous", "Multiple entities share this qualified identity.", old=old)
            for new in new_group:
                record("ambiguous", "ambiguous", "Multiple entities share this qualified identity.", new=new)
            continue
        old, new = old_group[0], new_group[0]
        old_hash, new_hash = fingerprint(old), fingerprint(new)
        if not old_hash or not new_hash or old_hash[0] != new_hash[0]:
            state, reason = "not_evaluated", "Comparable content fingerprints are unavailable."
        elif old_hash == new_hash:
            state, reason = "unchanged", "Qualified identity and content fingerprint match."
        else:
            state, reason = "modified", "Content fingerprint changed at the same qualified identity."
        record(state, "qualified_identity", reason, old, new)

    git_evidence = git_comparison(baseline, current)
    if git_evidence:
        renames = {change.old_path: change.new_path for change in git_evidence.changes
                   if change.status == "R" and change.old_path and change.new_path}
        for (kind, key), old_group in sorted(old_keys.items()):
            if len(old_group) != 1 or old_group[0].id in matched_old:
                continue
            path = string(old_group[0].properties.get("path"))
            if path not in renames:
                continue
            new_path = renames[path]
            if key != path and not key.startswith((path + "::", path + "#")):
                continue
            new_group = new_keys.get((kind, new_path + key[len(path):]), [])
            if len(new_group) != 1 or new_group[0].id in matched_new:
                continue
            old, new = old_group[0], new_group[0]
            old_hash, new_hash = fingerprint(old), fingerprint(new)
            if not old_hash or not new_hash or old_hash[0] != new_hash[0]:
                detail = " Comparable content fingerprints are unavailable."
            elif old_hash == new_hash:
                detail = " The artifact content fingerprint matches."
            else:
                detail = " The artifact content fingerprint also changed."
            record("moved", "git_rename_candidate",
                   "Git detected a file rename; this qualified artifact correspondence requires review." + detail,
                   old, new)

    for key in sorted(old_moves.keys() & new_moves.keys()):
        old_group, new_group = old_moves[key], new_moves[key]
        old_remaining = [node for node in old_group if node.id not in matched_old]
        new_remaining = [node for node in new_group if node.id not in matched_new]
        if not old_remaining or not new_remaining:
            continue
        if len(old_group) != 1 or len(new_group) != 1:
            for old in old_remaining:
                record("ambiguous", "ambiguous", "Multiple entities have matching content fingerprints.", old=old)
            for new in new_remaining:
                record("ambiguous", "ambiguous", "Multiple entities have matching content fingerprints.", new=new)
            continue
        old, new = old_remaining[0], new_remaining[0]
        path_changed = old.properties.get("path") != new.properties.get("path")
        name_changed = old.name != new.name
        # A file moving to a differently named path is one file move.
        if old.type in {"FILE", "TEST_FILE", "DOCUMENT"} and path_changed:
            state = "moved"
        elif path_changed and name_changed:
            state = "moved_and_renamed"
        elif name_changed:
            state = "renamed"
        else:
            state = "moved"
        record(state, "unique_fingerprint_candidate",
               "Unique matching content suggests a changed location or name; review identity.", old, new)

    for nodes, matched, keys, side, counterpart in ((before, matched_old, old_keys, "before", after),
                                                    (after, matched_new, new_keys, "after", before)):
        identifiable = {node.id for group in keys.values() for node in group}
        file_extraction = {node.properties.get("path"): node.properties.get("symbol_extraction")
                           for node in counterpart.values() if node.type in {"FILE", "TEST_FILE"}}
        for node in nodes.values():
            if node.id in matched:
                continue
            if node.id not in identifiable:
                state, reason = "not_evaluated", "A qualified cross-snapshot identity is unavailable."
            elif (node.type in SYMBOL_TYPES | {"TEST_CLASS", "TEST_CASE"} or
                  (node.type in {"DOCUMENT", "SECTION"} and node.properties.get("format") == "python_docstring")) and (
                    not fingerprint(node) or (node.properties.get("path") in file_extraction and
                                              file_extraction[node.properties.get("path")] != "parsed")):
                state, reason = "not_evaluated", "Comparable symbol evidence or complete counterpart extraction is unavailable."
            else:
                state = "removed" if side == "before" else "added"
                reason = "Qualified identity is present in only one extracted snapshot."
            record(state, "unmatched", reason, old=node if side == "before" else None,
                   new=node if side == "after" else None)

    return items


def compare_revisions(baseline: ArtifactGraph, current: ArtifactGraph, status: RevisionStatus | None,
                      offset: int, limit: int) -> RevisionView:
    items = revision_items(baseline, current)
    counts = Counter(item.status for item in items)
    selected = [item for item in items if item.status == status] if status else [
        item for item in items if item.status != "unchanged"
    ]
    selected.sort(key=lambda item: (STATUSES.index(item.status), (item.after or item.before).type,
                                    (item.after or item.before).path or "", (item.after or item.before).name,
                                    (item.after or item.before).id))
    return RevisionView(baseline_id=baseline.project_id, project_id=current.project_id,
                        counts={state: counts[state] for state in STATUSES},
                        excluded_types=sorted({node.type for node in baseline.nodes + current.nodes}
                                              - TRACKED_TYPES),
                        total=len(selected), offset=offset, limit=limit,
                        has_more=offset + limit < len(selected), items=selected[offset:offset + limit],
                        git_evidence=git_comparison(baseline, current))
