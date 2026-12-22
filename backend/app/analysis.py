import logging
from collections import Counter, defaultdict
from pathlib import Path
from tempfile import TemporaryDirectory
from uuid import uuid4

from fastapi import UploadFile
from pydantic import TypeAdapter, ValidationError

from backend.app.config import Settings
from backend.app.errors import AppError
from backend.app.graph.store import GraphStore, summarize
from backend.app.graph.project_evidence import retain_excerpts
from backend.app.models import ArtifactGraph, CODE_TYPES, ManualMapping, Relationship, GitRevision
from backend.app.parser_worker import run_parser
from backend.app.plugins import load_plugin
from backend.app.uploads import extract_repository, read_sidecar

logger = logging.getLogger(__name__)


def apply_mappings(graph: ArtifactGraph, mappings: list[ManualMapping]) -> ArtifactGraph:
    def resolve(reference: str):
        ref_norm = reference.replace("\\", "/")
        matches = [
            node for node in graph.nodes
            if node.id == reference
            or node.properties.get("reference") == reference
            or (isinstance(node.properties.get("reference"), str) and node.properties["reference"].replace("\\", "/") == ref_norm)
        ]
        if len(matches) != 1:
            raise AppError(422, "mapping_unresolved", f"Mapping reference must identify exactly one node: {reference}")
        return matches[0]

    edges = list(graph.relationships)
    seen = {(edge.source, edge.type, edge.target) for edge in edges}
    for mapping in mappings:
        source, target = resolve(mapping.requirement), resolve(mapping.implementation)
        if source.type != "REQUIREMENT" or target.type not in CODE_TYPES:
            raise AppError(422, "invalid_mapping", "Mappings must connect a requirement to a code entity.")
        key = (source.id, "IMPLEMENTED_BY", target.id)
        if key not in seen:
            edges.append(Relationship(source=source.id, target=target.id, type="IMPLEMENTED_BY", properties={"provenance": "manual"}))
            seen.add(key)
    return ArtifactGraph(project_id=graph.project_id, nodes=graph.nodes, relationships=edges)


def analyze(repository: UploadFile, requirements: UploadFile | None, mappings: UploadFile | None,
            settings: Settings, store: GraphStore, *, project_id=None, stage=None, check_cancel=None,
            publish=None, git_revision: GitRevision | None = None):
    def report(value):
        if stage:
            stage(value)

    report("validating")
    load_plugin(settings.parser, "PARSER")
    store.check_writable()
    requirements_text = read_sidecar(requirements, {".md", ".markdown"}, settings.max_sidecar_bytes)
    mappings_text = read_sidecar(mappings, {".json"}, settings.max_sidecar_bytes)
    try:
        manual_mappings = TypeAdapter(list[ManualMapping]).validate_json(mappings_text) if mappings_text is not None else []
    except ValidationError as exc:
        raise AppError(422, "invalid_mappings", "Mappings must be a JSON array of requirement/implementation objects.") from exc
    project_id = project_id or uuid4().hex
    # Extracted Python files must stay out of the checkout watched by Uvicorn.
    with TemporaryDirectory(prefix="graphtrace-analysis-") as temporary:
        inventory = Counter()
        report("extracting")
        root = extract_repository(repository, Path(temporary), settings, inventory)
        try:
            report("parsing")
            graph = run_parser(settings.parser, project_id, root, requirements_text,
                               Path(temporary), settings.parser_timeout_seconds, check_cancel)
            if graph.project_id != project_id:
                raise ValueError("Parser returned another project ID")
        except AppError:
            raise
        except Exception as exc:
            logger.warning("Parser failed for project %s (%s)", project_id, type(exc).__name__)
            raise AppError(502, "parser_failed", "Parser failed or returned an invalid artifact graph. Check backend logs.") from exc
        report("mapping")
        graph = apply_mappings(graph, manual_mappings)
        graph = retain_excerpts(graph, root)
        status_by_file = defaultdict(set)
        for node in graph.nodes:
            if node.type in {"DOCUMENT", "TEST_FILE"} and (path := node.properties.get("path")):
                status_by_file[path].add(node.properties.get("status"))
        states = Counter()
        for file in root.rglob("*"):
            if not file.is_file():
                continue
            statuses = status_by_file[file.relative_to(root).as_posix()]
            failed = bool(statuses & {"parse_error", "unreadable"})
            if "parsed" in statuses:
                states["partial" if failed else "parsed"] += 1
            elif failed:
                states["failed"] += 1
            elif file.suffix.lower() not in {".py", ".js", ".jsx", ".ts", ".tsx", ".md", ".markdown",
                                             ".rst", ".txt", ".json", ".yaml", ".yml", ".toml", ".ini", ".cfg"}:
                states["unsupported"] += 1
            else:
                states["not_evaluated"] += 1
        diagnostics = {
            "files": dict(states),
            "exclusions": {key: count for key, count in inventory.items() if key != "included"},
        }
        if git_revision:
            diagnostics["exclusions"] = dict(Counter(diagnostics["exclusions"]) + Counter(git_revision.exclusions))
        metadata = {"source": "repository", "analysis": diagnostics}
        if git_revision:
            metadata.update(source="git", git_revision=git_revision.model_dump(mode="json"))
        updated_nodes = [
            node.model_copy(update={"properties": {**node.properties, **metadata},
                                    **({"name": f"{git_revision.repository_name} · {git_revision.commit[:8]}"} if git_revision else {})})
            if node.id == project_id else node
            for node in graph.nodes
        ]
        graph = ArtifactGraph(
            schema_version=graph.schema_version,
            project_id=graph.project_id,
            nodes=updated_nodes,
            relationships=graph.relationships,
        )
        if publish:
            publish(graph)
        else:
            report("publishing")
            store.save(graph)
    return summarize(graph)
