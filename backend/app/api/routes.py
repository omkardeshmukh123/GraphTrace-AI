from typing import Annotated, Literal

import httpx
from fastapi import APIRouter, File, Query, Request, UploadFile
from pydantic import BaseModel, Field, StringConstraints

from backend.app.analysis import analyze
from backend.app.graph import queries
from backend.app.graph.store import summarize
from backend.app.models import (
    ArchitectureView, ArtifactGraph, ComponentDependencyView,
    ComponentSummary, DependencyView, GraphView, Identifier,
    NodeType, PathView, ProjectSummary, RelationshipType,
    RequirementSummary, TechStackView, TraceabilityView,
)

router = APIRouter()
Types = Annotated[list[RelationshipType] | None, Query()]
Depth = Annotated[int, Query(ge=1, le=10)]


class ProjectQuestion(BaseModel):
    question: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class SemanticDocSearch(BaseModel):
    search: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    entity_id: Identifier | None = None
    offset: int = Field(0, ge=0)
    limit: int = Field(200, ge=1, le=200)


@router.get("/projects/{project_id}/documentation", tags=["Documentation"])
def documentation(project_id: Identifier, request: Request, entity_id: Identifier | None = None,
                  offset: Annotated[int, Query(ge=0)] = 0, limit: Annotated[int, Query(ge=1, le=200)] = 200,
                  search: Annotated[str, Query(max_length=200)] = ""):
    from backend.app.graph.document_queries import documentation as query
    return query(request.app.state.store.get(project_id), entity_id, offset, limit, search=search)


@router.post("/projects/{project_id}/documentation/search", tags=["Documentation"])
def semantic_documentation(project_id: Identifier, body: SemanticDocSearch, request: Request):
    from backend.app.graph.document_queries import documentation as query

    graph = request.app.state.store.get(project_id)
    index = request.app.state.semantic_documents
    try:
        report = query(graph, body.entity_id, body.offset, body.limit,
                       semantic_rank=lambda sections: index.rank(project_id, sections, body.search))
    except (httpx.HTTPError, ValueError, TypeError, KeyError):
        report = query(graph, body.entity_id, body.offset, body.limit, search=body.search)
        return {**report, "search_mode": "keyword_fallback"}
    return {**report, "search_mode": "semantic"}


@router.get("/projects/{project_id}/evidence", tags=["GraphRAG"])
def project_evidence(project_id: Identifier, request: Request,
                     question: Annotated[str, Query(min_length=1, max_length=500)]):
    from backend.app.graph.retrieval import retrieve_evidence
    return retrieve_evidence(request.app.state.store.get(project_id), question)


@router.post("/projects/{project_id}/ask", tags=["GraphRAG"])
def ask_project(project_id: Identifier, body: ProjectQuestion, request: Request):
    from backend.app.graph.answers import answer_question
    from backend.app.graph.retrieval import retrieve_evidence
    evidence = retrieve_evidence(request.app.state.store.get(project_id), body.question)
    return {"evidence": evidence, "answer": answer_question(request.app.state.settings, body.question, evidence)}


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


@router.post("/projects/import", response_model=ProjectSummary, status_code=201, tags=["Projects"])
def import_project(graph: ArtifactGraph, request: Request):
    """Import the shared JSON contract, including fixtures or externally parsed projects."""
    store = request.app.state.store
    store.check_writable()
    store.save(graph)
    return summarize(graph)


@router.get("/projects/{project_id}", response_model=ProjectSummary, tags=["Projects"])
def project(project_id: Identifier, request: Request):
    return summarize(request.app.state.store.get(project_id))


@router.delete("/projects/{project_id}", tags=["Projects"])
def delete_project(project_id: Identifier, request: Request):
    """Delete a project from the store so it can be re-analyzed or reset."""
    request.app.state.store.delete(project_id)
    request.app.state.semantic_documents.discard(project_id)
    return {"status": "deleted", "id": project_id}


@router.get("/projects/{project_id}/graph", response_model=GraphView, tags=["Graph"])
def graph(project_id: Identifier, request: Request,
          node_type: Annotated[list[NodeType] | None, Query()] = None,
          relationship_type: Types = None, search: Annotated[str | None, Query(max_length=200)] = None):
    graph = queries.ensure_architecture(request.app.state.store.get(project_id))
    return queries.filter_graph(graph, node_type, relationship_type, search)


@router.get("/projects/{project_id}/dependencies/{node_id}", response_model=DependencyView, tags=["Dependencies"])
def dependencies(project_id: Identifier, node_id: Identifier, request: Request,
                 direction: Literal["upstream", "downstream"] = "downstream",
                 max_depth: Depth = 3, relationship_type: Types = None):
    """For A CALLS B: B is downstream of A; A is upstream of B. Root is included."""
    graph = queries.ensure_architecture(request.app.state.store.get(project_id))
    return queries.dependencies(graph, node_id, direction, max_depth, relationship_type)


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

