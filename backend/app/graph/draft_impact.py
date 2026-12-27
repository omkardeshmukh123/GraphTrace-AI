"""Fingerprint-verified static review of edited source and baseline paths."""

import ast
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4, uuid5, NAMESPACE_URL
from zipfile import ZIP_DEFLATED, ZipFile, BadZipFile

from fastapi import UploadFile
from pydantic import Field

from backend.app.analysis import analyze
from backend.app.errors import AppError
from backend.app.git_repository import _expected_file_hash
from backend.app.graph.change_impact import assess_impact, traverse_impact
from backend.app.graph.project_evidence import without_excerpt
from backend.app.graph.revisions import revision_items
from backend.app.models import ArtifactGraph, Contract
from backend.app.parser_worker import run_parser
from backend.app.plugins import load_plugin
from backend.app.source_retention import GIT_SOURCE_LOCK, git_source_archive_path, ensure_new_snapshot
from backend.app.uploads import exclusion_reason, extract_repository
from backend.artifact_intelligence.javascript_evidence import JAVASCRIPT_EXTENSIONS, javascript_evidence


class DraftFile(Contract):
    path: str = Field(min_length=1, max_length=2048)
    original: str
    draft: str


class DraftImpactRequest(Contract):
    files: list[DraftFile] = Field(min_length=1)
    max_depth: int = Field(2, ge=1, le=10)
    limit: int = Field(200, ge=1, le=200)


class DraftExplainRequest(DraftImpactRequest):
    question: str = Field(min_length=1, max_length=2000)


def _path_graph(graph, paths):
    nodes = [node for node in graph.nodes if node.id == graph.project_id or node.properties.get("path") in paths]
    ids = {node.id for node in nodes}
    return ArtifactGraph(project_id=graph.project_id, nodes=nodes,
                         relationships=[edge for edge in graph.relationships if edge.source in ids and edge.target in ids])


def verified_drafts(graph, request: DraftImpactRequest, settings):
    if len(request.files) > settings.max_files - 1:
        raise AppError(413, "too_many_files", "Draft contains too many files.")
    verified = []
    total = 0
    seen = set()
    for file in request.files:
        path = file.path
        parts = path.split("/")
        if (path.casefold() in seen or "\\" in path or any(part in {"", ".", ".."} for part in parts)
                or exclusion_reason([part.casefold() for part in parts], 0, settings)):
            raise AppError(422, "draft_path_invalid", "Draft paths must be unique admitted repository files.")
        seen.add(path.casefold())
        original = file.original.encode("utf-8")
        draft = file.draft.encode("utf-8")
        if max(len(original), len(draft)) > settings.max_parse_file_bytes:
            raise AppError(413, "draft_file_too_large", "A draft file exceeds the configured source size limit.")
        total += len(original) + len(draft)
        if total > settings.max_extracted_bytes:
            raise AppError(413, "draft_too_large", "Draft sources exceed the configured size limit.")
        expected = _expected_file_hash(graph, path)
        if expected is None:
            raise AppError(422, "draft_source_unavailable", "The stored snapshot has no complete fingerprint for this draft path.")
        if sha256(original).hexdigest() != expected:
            if sha256(b"\xef\xbb\xbf" + original).hexdigest() != expected:
                raise AppError(409, "stale_draft_source", f"The original draft source differs from the stored snapshot: {path}")
            draft = b"\xef\xbb\xbf" + draft
        verified.append((file, draft))
    return verified


def review_drafts(graph, request: DraftImpactRequest, settings):
    load_plugin(settings.parser, "PARSER")
    file_reports, seeds, editable = [], [], {}
    for file, draft in verified_drafts(graph, request, settings):
        path = file.path
        if file.original == file.draft:
            file_reports.append({"path": path, "status": "unchanged", "reason": "Draft text matches the verified original."})
            continue
        # File-level propagation includes callers and ownership paths in the
        # whole stored graph, even though only edited files are reparsed.
        file_seeds = [node for node in graph.nodes if node.properties.get("path") == path and node.type == "FILE"]
        if not file_seeds:
            file_seeds = [node for node in graph.nodes if node.properties.get("path") == path and node.type in {"TEST_FILE", "DOCUMENT"}]
        seeds.extend(node.id for node in file_seeds if node.id not in seeds)
        suffix = Path(path).suffix.lower()
        if suffix in JAVASCRIPT_EXTENSIONS:
            editable[path] = draft
            file_reports.append({"path": path, "status": "parsed", "reason": "The trusted static parser evaluates this edited file."})
            continue
        if suffix != ".py":
            file_reports.append({"path": path, "status": "file_only", "reason": "File content changed; comparable symbol fingerprints are unavailable for this format."})
            continue
        try:
            ast.parse(draft, filename=path)
        except (SyntaxError, ValueError):
            file_reports.append({"path": path, "status": "not_evaluated", "reason": "Draft Python syntax is invalid. Symbol removal cannot be established."})
            continue
        editable[path] = draft
        file_reports.append({"path": path, "status": "parsed", "reason": "The trusted static parser evaluates this edited file."})

    changes = []
    if editable:
        buffer = BytesIO()
        with ZipFile(buffer, "w", ZIP_DEFLATED) as archive:
            for path, content in editable.items():
                archive.writestr("repository/" + path, content)
        buffer.seek(0)
        with TemporaryDirectory(prefix="graphtrace-draft-") as temporary:
            workspace = Path(temporary)
            root = extract_repository(UploadFile(buffer, filename="draft.zip"), workspace, settings)
            try:
                parsed = run_parser(settings.parser, uuid4().hex, root, None, workspace, settings.parser_timeout_seconds,
                                    memory_mb=settings.parser_memory_mb)
            except AppError:
                raise
            except Exception as exc:
                raise AppError(502, "draft_parser_failed", "The configured parser could not analyze the draft.") from exc
        paths = set(editable)
        baseline_extraction = {node.properties.get("path"): node.properties.get("symbol_extraction")
                               for node in graph.nodes if node.type == "FILE"}
        draft_extraction = {node.properties.get("path"): node.properties.get("symbol_extraction")
                            for node in parsed.nodes if node.type == "FILE"}
        for report in file_reports:
            path = report["path"]
            if path not in editable or Path(path).suffix.lower() not in JAVASCRIPT_EXTENSIONS:
                continue
            if draft_extraction.get(path) == "parse_error":
                report.update(status="not_evaluated", reason="Draft JavaScript/TypeScript syntax is invalid. Symbol removal cannot be established.")
            elif draft_extraction.get(path) != "parsed" or baseline_extraction.get(path) != "parsed":
                report.update(status="file_only", reason="Complete comparable symbol extraction is unavailable for the draft or baseline.")
                if path not in draft_extraction:
                    paths.discard(path)
        changes = [item for item in revision_items(_path_graph(graph, paths), _path_graph(parsed, paths))
                   if item.status != "unchanged"]
    items, truncated = traverse_impact(graph, seeds, request.max_depth, request.limit)
    nodes = {node.id: node for node in graph.nodes}
    assessment = assess_impact(items, truncated)
    if any(file["status"] in {"file_only", "not_evaluated"} for file in file_reports):
        assessment.level = "incomplete"
        assessment.reasons.append("Some draft files have no comparable symbol-level evidence.")
    return {"project_id": graph.project_id, "seeds": [without_excerpt(nodes[node_id]) for node_id in seeds],
            "max_depth": request.max_depth, "limit": request.limit, "truncated": truncated,
            "items": items, "assessment": assessment, "files": file_reports, "changes": changes}


def publish_draft_revision(graph, request: DraftImpactRequest, settings, store):
    edits = {file.path: draft for file, draft in verified_drafts(graph, request, settings) if file.original != file.draft}
    if not edits:
        raise AppError(422, "draft_empty", "Edit at least one source file before creating a revision.")
    js_records = javascript_evidence({path: content for path, content in edits.items()
                                      if Path(path).suffix.lower() in JAVASCRIPT_EXTENSIONS})
    for path, record in js_records.items():
        if record["status"] == "parse_error":
            raise AppError(422, "draft_syntax_invalid", f"Fix the JavaScript/TypeScript syntax before creating a revision: {path}")
    for path, content in edits.items():
        if Path(path).suffix.lower() == ".py":
            try:
                ast.parse(content, filename=path)
            except (SyntaxError, ValueError) as exc:
                raise AppError(422, "draft_syntax_invalid", f"Fix the Python syntax before creating a revision: {path}") from exc
    identity = repr((graph.project_id, sorted((path, sha256(content).hexdigest()) for path, content in edits.items()),
                     settings.parser, settings.archive_excludes, settings.max_parse_file_bytes))
    project_id = uuid5(NAMESPACE_URL, identity).hex
    ensure_new_snapshot(store, project_id)
    buffer = BytesIO()
    requirements = None
    source = git_source_archive_path(settings, graph.project_id)
    with GIT_SOURCE_LOCK:
        try:
            with ZipFile(source) as previous, ZipFile(buffer, "w", ZIP_DEFLATED) as revised:
                manifest = json.loads(previous.read("inputs/manifest.json"))
                if manifest.get("version") != 1:
                    raise ValueError("Unsupported retained source version")
                root_name = manifest.get("root_name", "repository")
                if not isinstance(root_name, str) or not root_name or "/" in root_name or "\\" in root_name:
                    raise ValueError("Invalid retained repository root")
                if manifest.get("requirements"):
                    entry = previous.getinfo("inputs/requirements.md")
                    if entry.file_size > settings.max_sidecar_bytes:
                        raise AppError(413, "sidecar_too_large", "Retained requirements exceed the configured size limit.")
                    requirements = UploadFile(BytesIO(previous.read(entry)), filename="requirements.md")
                remaining = set(edits)
                size = 0
                for entry in previous.infolist():
                    if not entry.filename.startswith("repository/") or entry.is_dir():
                        continue
                    path = entry.filename.removeprefix("repository/")
                    if entry.file_size > settings.max_parse_file_bytes:
                        raise AppError(413, "draft_source_too_large", "Retained source exceeds the current file size limit.")
                    content = previous.read(entry)
                    expected = _expected_file_hash(graph, path)
                    if expected and sha256(content).hexdigest() != expected:
                        raise AppError(409, "retained_source_changed", f"Retained source differs from its snapshot fingerprint: {path}")
                    content = edits.get(path, content)
                    remaining.discard(path)
                    size += len(content)
                    if size > settings.max_extracted_bytes:
                        raise AppError(413, "draft_source_too_large", "Revised source exceeds the configured repository size limit.")
                    revised.writestr(root_name + "/" + path, content)
                if remaining:
                    raise AppError(409, "draft_source_missing", "An edited file is missing from the retained repository source.")
        except (OSError, BadZipFile, KeyError, ValueError) as exc:
            raise AppError(409, "draft_base_source_unavailable", "Reimport the original repository to enable revision publication. Complete retained source and parser inputs are required.") from exc
    buffer.seek(0)
    return analyze(UploadFile(buffer, filename="draft-revision.zip"), requirements, None, settings, store,
                   project_id=project_id, revision_baseline=graph)
