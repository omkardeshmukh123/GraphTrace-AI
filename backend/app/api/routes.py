from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, File, Form, Header, Query, Request, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field, StringConstraints

from backend.app.analysis import analyze
from backend.app.graph import queries
from backend.app.graph.change_impact import ImpactView, potential_impact, impact_evidence
from backend.app.graph.draft_impact import DraftImpactRequest, DraftExplainRequest, review_drafts, publish_draft_revision
from backend.app.graph.revisions import RevisionStatus, RevisionView, compare_revisions
from backend.app.graph.revision_review import LinkReviewView, LinkStatus, RevisionImpactView, review_links, revision_impact, resolve_link
from backend.app.graph.review_decisions import ReviewRequest, ReviewRecord, read_decisions, delete_project_decisions
from backend.app.git_repository import (LocalGitRepository, analyze_git, discover_repositories, select_repository_folder,
                                        read_git_file, git_source_archive_path, GIT_SOURCE_LOCK)
from backend.app.github_repository import analyze_github, inspect_github, list_github_cache, clear_github_cache, start_github_job
from backend.app.errors import AppError
from backend.app.graph.store import summarize
from backend.app.models import (
    ArchitectureView, ArtifactGraph, ComponentDependencyView,
    ComponentSummary, DependencyView, GraphView, Identifier,
    NodeType, PathView, ProjectSummary, RelationshipType,
    RequirementSummary, TechStackView, TraceabilityView,
)
from backend.app.provider import ProviderBusy, cancel_on_disconnect

router = APIRouter()
Types = Annotated[list[RelationshipType] | None, Query()]
Depth = Annotated[int, Query(ge=1, le=10)]


class ProjectQuestion(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]


class GitInspection(BaseModel):
    path: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2048)]
    ref: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)] = "HEAD"


class GitHubInspection(BaseModel):
    url: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2048)]
    ref: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)] = "HEAD"
    refresh: bool = True


class SemanticDocSearch(BaseModel):
    search: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)]
    entity_id: Identifier | None = None
    offset: int = Field(0, ge=0)
    limit: int = Field(200, ge=1, le=200)


class GraphBackup(BaseModel):
    version: Literal["1"]
    graph: ArtifactGraph


class MappingReview(BaseModel):
    requirement_id: Identifier
    implementation_id: Identifier
    version: int = Field(ge=0)
    decision: Literal["map", "remove"]
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]


@router.get("/projects/{project_id}/documentation", tags=["Documentation"])
def documentation(project_id: Identifier, request: Request, entity_id: Identifier | None = None,
                  offset: Annotated[int, Query(ge=0)] = 0, limit: Annotated[int, Query(ge=1, le=200)] = 200,
                  search: Annotated[str, Query(max_length=200)] = ""):
    from backend.app.graph.document_queries import documentation as query
    return query(request.app.state.store.get(project_id), entity_id, offset, limit, search=search)


@router.post("/projects/{project_id}/documentation/search", tags=["Documentation"])
@cancel_on_disconnect
def semantic_documentation(project_id: Identifier, body: SemanticDocSearch, request: Request):
    from backend.app.graph.document_queries import documentation as query

    index = request.app.state.semantic_documents
    with index.project_lock(project_id):
        graph = request.app.state.store.get(project_id)
        if not body.search:
            return {**query(graph, body.entity_id, body.offset, body.limit), "search_mode": "keyword"}
        try:
            report = query(graph, body.entity_id, body.offset, body.limit, search=body.search,
                           semantic_rank=lambda sections: index.rank(project_id, sections, body.search))
        except (ProviderBusy, httpx.HTTPError, ValueError, TypeError, KeyError) as error:
            report = query(graph, body.entity_id, body.offset, body.limit, search=body.search)
            if body.offset and body.offset >= report["total"]:
                report = query(graph, body.entity_id, 0, body.limit, search=body.search)
            reason = ("provider_busy" if isinstance(error, ProviderBusy) else
                      "provider_timeout" if isinstance(error, httpx.TimeoutException) else "provider_unavailable")
            return {**report, "search_mode": "keyword_fallback", "fallback_reason": reason}
    return {**report, "search_mode": "semantic"}


@router.get("/projects/{project_id}/evidence", tags=["GraphRAG"])
def project_evidence(project_id: Identifier, request: Request,
                     question: Annotated[str, Query(min_length=1, max_length=500)]):
    from backend.app.graph.retrieval import bound_evidence, enrich_workflow, retrieve_evidence
    settings = request.app.state.settings
    graph = request.app.state.store.get(project_id)
    evidence = retrieve_evidence(graph, question)
    enrich_workflow(graph, evidence, settings)
    return bound_evidence(evidence, settings.evidence_items_per_type, settings.evidence_excerpt_chars)


@router.post("/projects/{project_id}/ask", tags=["GraphRAG"])
@cancel_on_disconnect
def ask_project(project_id: Identifier, body: ProjectQuestion, request: Request):
    from backend.app.provider import request_budget
    settings = request.app.state.settings
    with request_budget(settings.ask_max_provider_calls, settings.ask_max_micro_usd):
        return _ask_snapshot(project_id, body, request)


def _ask_snapshot(project_id, body, request):
    from backend.app.graph.answers import answer_question, plan_search
    from backend.app.graph.retrieval import (FILE_FOCUS, FILE_TOUR, REQUIREMENT_REFERENCE, ROUTE_FOCUS, SYMBOL_FOCUS,
                                             bound_evidence, enrich_workflow, planned_evidence, retrieve_evidence,
                                             exact_function_subject, technology_comparison, TRACE_FRAME)
    settings = request.app.state.settings
    index = request.app.state.semantic_documents

    def rank(nodes, query):
        # Short symbol titles have less shared context than Docs passages.
        threshold = 0.32 if (settings.ai_provider == "openai" and
                             settings.openai_embedding_model == "text-embedding-3-small") else 0.55
        return index.rank(project_id, nodes, query, min_similarity=threshold, include_score=True)

    runtime = request.app.state.provider
    with index.project_lock(project_id):
        read_epoch = runtime.answers.epoch()
        graph = request.app.state.store.get(project_id)
        evidence = retrieve_evidence(graph, body.question, rank=rank)
    usage = {}
    explicit = any(pattern.search(body.question) for pattern in (FILE_FOCUS, FILE_TOUR, REQUIREMENT_REFERENCE, ROUTE_FOCUS, SYMBOL_FOCUS))
    if (evidence["status"] == "no_entity" and not explicit and not technology_comparison(body.question)
            and not TRACE_FRAME.search(body.question) and not body.question.casefold().startswith("traceback (most recent call last):")
            and not exact_function_subject(body.question)):
        plan, usage = plan_search(settings, runtime, body.question)
        if plan:
            with index.project_lock(project_id):
                read_epoch = runtime.answers.epoch()
                graph = request.app.state.store.get(project_id)
                evidence = planned_evidence(graph, plan, body.question, rank) or evidence
    from backend.app.graph.retrieval import validate_snapshot
    if not validate_snapshot(graph, evidence):
        evidence = {"status": "no_entity", "candidates": [], "truncated": True}
    enrich_workflow(graph, evidence, settings)
    evidence = bound_evidence(evidence, settings.evidence_items_per_type, settings.evidence_excerpt_chars)
    snapshot = None
    if settings.answer_cache_entries:
        from hashlib import sha256
        snapshot = sha256(graph.model_dump_json().encode()).hexdigest()
    answer = answer_question(settings, runtime, body.question, evidence, project_id=project_id, graph=graph,
                             snapshot=snapshot, read_epoch=read_epoch)
    if usage:
        totals = answer.setdefault("usage", {})
        for key, count in usage.items():
            totals[key] = totals.get(key, 0) + count
    return {"evidence": evidence, "answer": answer}


@router.get("/projects/{project_id}/tests", tags=["Tests"])
def tests(project_id: Identifier, request: Request, entity_id: Identifier | None = None):
    from backend.app.graph.test_queries import related_tests
    graph = request.app.state.store.get(project_id)
    if entity_id:
        return related_tests(graph, entity_id)
    return {"project_id": project_id, "files": [node for node in graph.nodes if node.type == "TEST_FILE"],
            "cases": [node for node in graph.nodes if node.type == "TEST_CASE"]}


@router.get("/health", tags=["Health"])
def health(request: Request):
    return {"status": "ok", "store": request.app.state.settings.store,
            "parser_configured": bool(request.app.state.settings.parser)}


@router.get("/health/ready", tags=["Health"])
def ready(request: Request):
    request.app.state.store.ping()
    return {"status": "ready", "store": request.app.state.settings.store}


@router.get("/projects", response_model=list[ProjectSummary], tags=["Projects"])
def list_projects(request: Request):
    return request.app.state.store.list_projects()


@router.post("/projects/analyze", response_model=ProjectSummary, status_code=201, tags=["Projects"])
def analyze_project(request: Request, repository: Annotated[UploadFile, File()],
                    requirements: Annotated[UploadFile | None, File()] = None,
                    mappings: Annotated[UploadFile | None, File()] = None):
    """Synchronous small-project analysis. Requires the teammate's configured parser."""
    return analyze(repository, requirements, mappings, request.app.state.settings, request.app.state.store)


@router.get("/git/repositories", tags=["Projects"])
def list_git_repositories(request: Request):
    return discover_repositories(request.app.state.settings)


@router.post("/git/select-repository", tags=["Projects"])
def choose_git_repository(request: Request):
    return select_repository_folder(request.app.state.settings)


@router.post("/git/inspect", tags=["Projects"])
def inspect_git(body: GitInspection, request: Request):
    return LocalGitRepository(body.path, request.app.state.settings).inspect(body.ref)


@router.post("/projects/git/analyze", response_model=ProjectSummary, status_code=201, tags=["Projects"])
def import_git_commit(request: Request, path: Annotated[str, Form(max_length=2048)],
                      commit: Annotated[str, Form(max_length=64)],
                      baseline_commit: Annotated[str | None, Form(max_length=64)] = None,
                      requirements: Annotated[UploadFile | None, File()] = None,
                      mappings: Annotated[UploadFile | None, File()] = None):
    return analyze_git(path, commit, baseline_commit, requirements, mappings,
                       request.app.state.settings, request.app.state.store)


@router.post("/git/github/inspect", tags=["Projects"])
def inspect_github_repository(body: GitHubInspection, request: Request):
    return inspect_github(body.url, body.ref, request.app.state.settings, body.refresh)


@router.get("/git/github/cache", tags=["Projects"])
def github_cache(request: Request):
    return list_github_cache(request.app.state.settings)


@router.delete("/git/github/cache/{cache_id}", tags=["Projects"])
def delete_github_cache(cache_id: str, request: Request):
    return clear_github_cache(cache_id, request.app.state.settings)


@router.post("/projects/git/github/analyze", response_model=ProjectSummary, status_code=201, tags=["Projects"])
def import_github_commit(request: Request, url: Annotated[str, Form(max_length=2048)],
                         commit: Annotated[str, Form(max_length=64)],
                         baseline_commit: Annotated[str | None, Form(max_length=64)] = None,
                         requirements: Annotated[UploadFile | None, File()] = None,
                         mappings: Annotated[UploadFile | None, File()] = None):
    return analyze_github(url, commit, baseline_commit, requirements, mappings,
                          request.app.state.settings, request.app.state.store)


@router.post("/analysis-jobs", status_code=202, tags=["Projects"])
def start_analysis_job(request: Request, repository: Annotated[UploadFile, File()],
                       idempotency_key: Annotated[str, Header(min_length=1, max_length=160)],
                       requirements: Annotated[UploadFile | None, File()] = None,
                       mappings: Annotated[UploadFile | None, File()] = None):
    return request.app.state.analysis_jobs.start(idempotency_key, repository, requirements, mappings)


@router.post("/analysis-jobs/git", status_code=202, tags=["Projects"])
def start_git_analysis_job(request: Request, path: Annotated[str, Form(max_length=2048)],
                           commit: Annotated[str, Form(max_length=64)],
                           idempotency_key: Annotated[str, Header(min_length=1, max_length=160)],
                           baseline_commit: Annotated[str | None, Form(max_length=64)] = None,
                           requirements: Annotated[UploadFile | None, File()] = None,
                           mappings: Annotated[UploadFile | None, File()] = None):
    repo = LocalGitRepository(path, request.app.state.settings)
    return request.app.state.analysis_jobs.start_git(idempotency_key, repo, commit, baseline_commit, requirements, mappings)


@router.post("/analysis-jobs/github", status_code=202, tags=["Projects"])
def start_github_analysis_job(request: Request, url: Annotated[str, Form(max_length=2048)],
                              commit: Annotated[str, Form(max_length=64)],
                              idempotency_key: Annotated[str, Header(min_length=1, max_length=160)],
                              baseline_commit: Annotated[str | None, Form(max_length=64)] = None,
                              requirements: Annotated[UploadFile | None, File()] = None,
                              mappings: Annotated[UploadFile | None, File()] = None):
    return start_github_job(url, commit, baseline_commit, requirements, mappings, request.app.state.settings,
                            request.app.state.analysis_jobs, idempotency_key)


@router.get("/analysis-jobs/{job_id}", tags=["Projects"])
def analysis_job(job_id: Identifier, request: Request):
    return request.app.state.analysis_jobs.get(job_id)


@router.delete("/analysis-jobs/{job_id}", tags=["Projects"])
def cancel_analysis_job(job_id: Identifier, request: Request):
    return request.app.state.analysis_jobs.cancel(job_id)


@router.post("/projects/import", response_model=ProjectSummary, status_code=201, tags=["Projects"])
def import_project(graph: ArtifactGraph, request: Request):
    """Import the shared JSON contract, including fixtures or externally parsed projects."""
    store = request.app.state.store
    store.check_writable()
    store.save(graph)
    return summarize(graph)


@router.get("/projects/{project_id}/backup", response_model=GraphBackup, tags=["Projects"])
def backup_project(project_id: Identifier, request: Request):
    return {"version": "1", "graph": request.app.state.store.get(project_id)}


@router.post("/projects/restore", response_model=ProjectSummary, status_code=201, tags=["Projects"])
def restore_project(backup: GraphBackup, request: Request):
    return import_project(backup.graph, request)


@router.get("/projects/{project_id}/entities", tags=["Graph"])
def entities(project_id: Identifier, request: Request, search: Annotated[str, Query(max_length=200)] = "",
             offset: Annotated[int, Query(ge=0)] = 0, limit: Annotated[int, Query(ge=1, le=200)] = 50):
    from backend.app.graph.project_evidence import entity_search

    return entity_search(request.app.state.store.get(project_id), search, offset, limit)


@router.get("/projects/{project_id}/source/{node_id}", tags=["Graph"])
def source_excerpt(project_id: Identifier, node_id: Identifier, request: Request):
    node = queries.find_node(request.app.state.store.get(project_id), node_id)
    return node.properties.get("source_excerpt") or {"status": "unavailable"}


@router.get("/projects/{project_id}/git/file", tags=["Graph"])
def git_committed_file(project_id: Identifier, request: Request, path: Annotated[str, Query(min_length=1, max_length=2048)]):
    return read_git_file(request.app.state.store, request.app.state.settings, project_id, path)


@router.get("/projects/{project_id}/file", tags=["Graph"])
def retained_snapshot_file(project_id: Identifier, request: Request, path: Annotated[str, Query(min_length=1, max_length=2048)]):
    return read_git_file(request.app.state.store, request.app.state.settings, project_id, path, require_git=False)


@router.get("/projects/{project_id}/mapping-reviews", tags=["Requirements"])
def mapping_reviews(project_id: Identifier, request: Request):
    root = queries.find_node(request.app.state.store.get(project_id), project_id)
    return {"version": root.properties.get("mapping_version", 0),
            "reviews": root.properties.get("mapping_reviews", [])}


@router.post("/projects/{project_id}/mapping-reviews", tags=["Requirements"])
def review_mapping(project_id: Identifier, body: MappingReview, request: Request):
    index = request.app.state.semantic_documents
    with index.project_lock(project_id):
        result = request.app.state.store.review_mapping(project_id, body)
        index.discard(project_id)
        request.app.state.provider.answers.invalidate(project_id)
    return result


@router.get("/projects/{project_id}/evidence-report", tags=["GraphRAG"])
def evidence_report(project_id: Identifier, request: Request,
                    question: Annotated[str, Query(min_length=1, max_length=500)],
                    format: Literal["json", "markdown"] = "json"):
    evidence = project_evidence(project_id, request, question)
    if format == "json":
        return evidence
    lines = ["# Project evidence", "", f"Status: {evidence['status']}"]
    if evidence.get("scope") == "project":
        overview = evidence["overview"]
        lines.extend(("", f"{overview['node_count']} graph entities and {overview['relationship_count']} relationships."))
    groups = ("highlights", "documents") if evidence.get("scope") == "project" else (
        "highlights", "implementations", "tests", "documents"
    )
    for label in groups:
        lines.extend(("", f"## {evidence.get('highlight_title', label.title()) if label == 'highlights' else label.title()}"))
        for item in evidence.get(label, []):
            path = " → ".join(step["name"] for step in item["graph_path"])
            lines.append(f"- {item['name']} ({item['path'] or 'source unavailable'}:{item['line_start'] or '?'}) · {path}")
    if evidence.get("truncated"):
        lines.extend(("", "Some evidence was omitted to fit the report budget."))
    return Response("\n".join(lines), media_type="text/markdown",
                    headers={"Content-Disposition": 'attachment; filename="graphtrace-evidence.md"'})


@router.get("/projects/{project_id}", response_model=ProjectSummary, tags=["Projects"])
def project(project_id: Identifier, request: Request):
    return summarize(request.app.state.store.get(project_id))


@router.delete("/projects/{project_id}", tags=["Projects"])
def delete_project(project_id: Identifier, request: Request):
    """Delete a project from the store so it can be re-analyzed or reset."""
    index = request.app.state.semantic_documents
    with index.project_lock(project_id):
        with GIT_SOURCE_LOCK:
            request.app.state.analysis_jobs.delete_project(project_id)
            git_source_archive_path(request.app.state.settings, project_id).unlink(missing_ok=True)
            delete_project_decisions(request.app.state.settings, project_id)
            index.discard(project_id)
            request.app.state.provider.answers.invalidate(project_id)
    return {"status": "deleted", "id": project_id}


@router.get("/projects/{project_id}/graph", response_model=GraphView, tags=["Graph"])
def graph(project_id: Identifier, request: Request,
          node_type: Annotated[list[NodeType] | None, Query()] = None,
          relationship_type: Types = None, search: Annotated[str | None, Query(max_length=200)] = None):
    graph = queries.ensure_architecture(request.app.state.store.get(project_id))
    return queries.filter_graph(graph, node_type, relationship_type, search)


@router.get("/projects/{project_id}/graph/preview", tags=["Graph"])
def graph_preview(project_id: Identifier, request: Request, focus: Identifier | None = None,
                  node_type: NodeType | None = None,
                  offset: Annotated[int, Query(ge=0)] = 0,
                  limit: Annotated[int, Query(ge=2, le=250)] = 150):
    from backend.app.graph.project_evidence import without_excerpt

    result = request.app.state.store.graph_slice(project_id, focus, node_type, offset, limit)
    result["nodes"] = [without_excerpt(node) for node in result["nodes"]]
    return result


@router.get("/projects/{project_id}/dependencies/{node_id}", response_model=DependencyView, tags=["Dependencies"])
def dependencies(project_id: Identifier, node_id: Identifier, request: Request,
                 direction: Literal["upstream", "downstream"] = "downstream",
                 max_depth: Depth = 3, relationship_type: Types = None):
    """For A CALLS B: B is downstream of A; A is upstream of B. Root is included."""
    graph = queries.ensure_architecture(request.app.state.store.get(project_id))
    return queries.dependencies(graph, node_id, direction, max_depth, relationship_type)


@router.get("/projects/{project_id}/impact/{node_id}", response_model=ImpactView, tags=["Change Impact"])
def impact(project_id: Identifier, node_id: Identifier, request: Request,
           max_depth: Depth = 2, limit: Annotated[int, Query(ge=1, le=200)] = 200):
    """Review potential impact using stored graph edges without modifying the project."""
    graph = request.app.state.store.get(project_id)
    return potential_impact(graph, node_id, max_depth, limit)


@router.post("/projects/{project_id}/impact/{node_id}/explain", tags=["Change Impact"])
@cancel_on_disconnect
def explain_impact(project_id: Identifier, node_id: Identifier, body: ProjectQuestion, request: Request,
                   max_depth: Depth = 2, limit: Annotated[int, Query(ge=1, le=200)] = 200):
    from backend.app.graph.answers import answer_question
    report = potential_impact(request.app.state.store.get(project_id), node_id, max_depth, limit)
    evidence = impact_evidence([report.seed], report.items, report.assessment)
    return {"answer": answer_question(request.app.state.settings, request.app.state.provider, body.question, evidence)}


@router.post("/projects/{project_id}/draft/impact", tags=["Change Impact"])
def draft_impact(project_id: Identifier, body: DraftImpactRequest, request: Request):
    return review_drafts(request.app.state.store.get(project_id), body, request.app.state.settings)


@router.post("/projects/{project_id}/draft/explain", tags=["Change Impact"])
@cancel_on_disconnect
def explain_draft_impact(project_id: Identifier, body: DraftExplainRequest, request: Request):
    from backend.app.graph.answers import answer_question
    report = review_drafts(request.app.state.store.get(project_id), body, request.app.state.settings)
    evidence = impact_evidence(report["seeds"], report["items"], report["assessment"])
    return {"answer": answer_question(request.app.state.settings, request.app.state.provider, body.question, evidence)}


@router.post("/projects/{project_id}/draft/revision", response_model=ProjectSummary, status_code=201, tags=["Change Impact"])
def create_draft_revision(project_id: Identifier, body: DraftImpactRequest, request: Request):
    store = request.app.state.store
    return publish_draft_revision(store.get(project_id), body, request.app.state.settings, store)


@router.get("/projects/{project_id}/revisions/compare", response_model=RevisionView, tags=["Change Impact"])
def revision_comparison(project_id: Identifier, baseline_id: Identifier, request: Request,
                        status: RevisionStatus | None = None,
                        offset: Annotated[int, Query(ge=0)] = 0,
                        limit: Annotated[int, Query(ge=1, le=200)] = 100):
    """Compare two explicitly selected snapshots without changing either graph."""
    if project_id == baseline_id:
        raise AppError(422, "same_snapshot", "Select a different baseline snapshot.")
    store = request.app.state.store
    return compare_revisions(store.get(baseline_id), store.get(project_id), status, offset, limit)


@router.get("/projects/{project_id}/revisions/links", response_model=LinkReviewView, tags=["Change Impact"])
def revision_links(project_id: Identifier, baseline_id: Identifier, request: Request,
                   status: LinkStatus | None = None,
                   offset: Annotated[int, Query(ge=0)] = 0,
                   limit: Annotated[int, Query(ge=1, le=200)] = 100):
    if project_id == baseline_id:
        raise AppError(422, "same_snapshot", "Select a different baseline snapshot.")
    store = request.app.state.store
    decisions = read_decisions(request.app.state.settings, project_id, baseline_id)
    return review_links(store.get(baseline_id), store.get(project_id), status, offset, limit, decisions)


@router.post("/projects/{project_id}/revisions/links/review", response_model=ReviewRecord, tags=["Change Impact"])
def save_revision_link_review(project_id: Identifier, body: ReviewRequest, request: Request):
    if project_id == body.baseline_id:
        raise AppError(422, "same_snapshot", "Select a different baseline snapshot.")
    store = request.app.state.store
    return resolve_link(store.get(body.baseline_id), store.get(project_id), request.app.state.settings, body)


@router.get("/projects/{project_id}/revisions/impact", response_model=RevisionImpactView, tags=["Change Impact"])
def revision_change_impact(project_id: Identifier, baseline_id: Identifier, request: Request,
                           side: Literal["baseline", "current"], entity_id: Identifier,
                           max_depth: Depth = 2, limit: Annotated[int, Query(ge=1, le=200)] = 200):
    if project_id == baseline_id:
        raise AppError(422, "same_snapshot", "Select a different baseline snapshot.")
    store = request.app.state.store
    return revision_impact(store.get(baseline_id), store.get(project_id), side, entity_id, max_depth, limit)


@router.get("/projects/{project_id}/paths", response_model=PathView, tags=["Dependencies"])
def paths(project_id: Identifier, request: Request, source: Identifier, target: Identifier,
          max_depth: Depth = 6, directed: bool = True, relationship_type: Types = None):
    """Return one shortest path within max_depth. Empty paths are not proof of disconnection."""
    graph = queries.ensure_architecture(request.app.state.store.get(project_id))
    return queries.shortest_path(graph, source, target, max_depth, directed, relationship_type)


@router.get("/projects/{project_id}/requirements", response_model=list[RequirementSummary], tags=["Requirements"])
def requirements(project_id: Identifier, request: Request):
    return queries.requirements(request.app.state.store.get(project_id))


@router.get("/projects/{project_id}/traceability/{requirement_id}", response_model=TraceabilityView, tags=["Requirements"])
def traceability(project_id: Identifier, requirement_id: Identifier, request: Request, max_depth: Depth = 5):
    return queries.traceability(request.app.state.store.get(project_id), requirement_id, max_depth)


# ─── Phase 4 — Architecture Intelligence Endpoints ───────────────────────────

@router.get("/projects/{project_id}/architecture", response_model=ArchitectureView, tags=["Architecture"])
def get_architecture(project_id: Identifier, request: Request):
    """
    Returns the high-level architecture view of the project:
    All SYSTEM, COMPONENT, SERVICE, and TECHNOLOGY nodes, their interconnecting
    relationships, and aggregate architectural metrics.
    """
    return queries.architecture(request.app.state.store.get(project_id))


@router.get("/projects/{project_id}/components", response_model=list[ComponentSummary], tags=["Architecture"])
def list_components(project_id: Identifier, request: Request):
    """
    Lists all architectural components with layer categorization, folder paths,
    used technologies, exposed endpoints, and nested service/file counts.
    """
    return queries.components(request.app.state.store.get(project_id))


@router.get("/projects/{project_id}/components/{component_id}/dependencies", response_model=ComponentDependencyView, tags=["Architecture"])
def get_component_dependencies(project_id: Identifier, component_id: Identifier, request: Request):
    """
    Drill-down dependency analysis for a single component:
    outgoing/incoming calls, used technologies, and exposed services.
    """
    return queries.component_dependencies(request.app.state.store.get(project_id), component_id)


@router.get("/projects/{project_id}/technologies", response_model=TechStackView, tags=["Architecture"])
def get_technologies(project_id: Identifier, request: Request):
    """
    Returns the project's technology stack categorized by layer (web framework,
    database, utilities, etc.) and lists which components use each technology.
    """
    return queries.tech_stack(request.app.state.store.get(project_id))

