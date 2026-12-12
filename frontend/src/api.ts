/* ───────────────────────────────────────────────
   GraphTrace AI — API Client
   Typed against M3 REST API specifications
   ─────────────────────────────────────────────── */

const BASE = '/api';

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
  }
  return res.json();
}

/* ── Shared types (mirrors backend/app/models.py) ── */

export interface ProjectSummary {
  id: string;
  name: string;
  node_count: number;
  relationship_count: number;
  counts: Record<string, number>;
  status?: string;
  source: string;
}

export interface GraphNode {
  id: string;
  type: string;
  name: string;
  properties: Record<string, unknown>;
}

export interface EvidenceCitation {
  id: string;
  name: string;
  path: string | null;
  line_start: number | null;
  line_end: number | null;
  excerpt: string;
  graph_path: { id: string; name: string }[];
}

export type ProjectEvidence =
  | { status: 'no_entity' | 'ambiguous'; candidates: GraphNode[] }
  | { status: 'resolved'; entity: GraphNode; implementations: EvidenceCitation[];
      tests: EvidenceCitation[]; documents: EvidenceCitation[]; test_status: string;
      documentation_status: string };

export type ProjectAnswer = (
  | { status: 'generated'; model: string; claims: { text: string; citations: string[] }[] }
  | { status: 'insufficient_evidence' | 'provider_unavailable' | 'missing_key' | 'invalid_citations' }
) & { usage?: { input_tokens?: number; output_tokens?: number; cached_input_tokens?: number; cache_write_tokens?: number } };

export interface GraphEdge {
  source: string;
  target: string;
  type: string;
  properties?: Record<string, unknown>;
}

export interface GraphView {
  project_id: string;
  nodes: GraphNode[];
  relationships: GraphEdge[];
}

export interface DependencyView {
  project_id: string;
  root: string;
  direction: 'upstream' | 'downstream';
  nodes: GraphNode[];
  relationships: GraphEdge[];
  distances: Record<string, number>;
  depth_limited: boolean;
}

export interface PathView {
  project_id: string;
  found: boolean;
  node_ids: string[];
  relationships: GraphEdge[];
  max_depth: number;
  directed: boolean;
}

export interface RequirementSummary {
  requirement: GraphNode;
  mapping_status: 'mapped' | 'unmapped';
  implementation_count: number;
}

export interface TraceabilityView {
  project_id: string;
  nodes: GraphNode[];
  relationships: GraphEdge[];
  requirement: GraphNode;
  mapping_status: 'mapped' | 'unmapped';
  implementation_ids: string[];
  evidence_paths: string[][];
  depth_limited: boolean;
  note?: string;
}

export interface ArchitectureStats {
  total_systems: number;
  total_components: number;
  total_services: number;
  total_technologies: number;
  total_communications: number;
}

export interface ArchitectureView extends GraphView {
  stats: ArchitectureStats;
}

export interface ComponentSummary {
  id: string;
  name: string;
  category: string;
  folder: string | null;
  technologies: string[];
  exposes: string[];
  service_count: number;
  file_count: number;
}

export interface ComponentDependencyView {
  component: GraphNode;
  calls: GraphNode[];
  called_by: GraphNode[];
  uses: GraphNode[];
  exposes: GraphNode[];
}

export interface TechItem {
  id: string;
  name: string;
  tech_name: string;
  category: string;
  used_by_components: string[];
}

export interface TechStackView {
  project_id: string;
  all: TechItem[];
  by_category: Record<string, TechItem[]>;
}

/* ── Endpoints ── */

interface DocumentationReport {
  documents: GraphNode[];
  sections: GraphNode[];
  relationships: GraphEdge[];
  evidence_paths: string[][];
  status: string;
  total: number;
  has_more: boolean;
  search_mode?: 'semantic' | 'keyword_fallback';
}

export const api = {
  askProject: (projectId: string, question: string, signal?: AbortSignal) =>
    req<{ evidence: ProjectEvidence; answer: ProjectAnswer }>(`/projects/${projectId}/ask`, {
      method: 'POST', body: JSON.stringify({ question }), signal,
    }),
  getDocumentation: (projectId: string, entityId = '', offset = 0, search = '', signal?: AbortSignal) =>
    req<DocumentationReport>(
      `/projects/${projectId}/documentation?offset=${offset}&search=${encodeURIComponent(search)}${entityId ? `&entity_id=${encodeURIComponent(entityId)}` : ''}`,
      { signal }),
  searchDocumentationSemantically: (projectId: string, entityId: string, offset: number, search: string, signal: AbortSignal) =>
    req<DocumentationReport>(`/projects/${projectId}/documentation/search`, {
      method: 'POST', body: JSON.stringify({ search, entity_id: entityId || null, offset }), signal,
    }),
  getTests: (projectId: string) => req<{ files: GraphNode[]; cases: GraphNode[] }>(`/projects/${projectId}/tests`),
  getTestsForEntity: (projectId: string, entityId: string) =>
    req<{ status: string; tests: GraphNode[]; relationships: GraphEdge[]; evidence_paths: string[][]; note: string }>(
      `/projects/${projectId}/tests?entity_id=${encodeURIComponent(entityId)}`),
  health: () => req<{ status: string; store: string; parser_configured: boolean }>('/health'),

  listProjects: () => req<ProjectSummary[]>('/projects'),

  getProject: (id: string) => req<ProjectSummary>(`/projects/${id}`),

  analyzeProject: (formData: FormData) =>
    fetch(`${BASE}/projects/analyze`, { method: 'POST', body: formData })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
        }
        return res.json() as Promise<ProjectSummary>;
      }),

  importProject: (graph: unknown) =>
    req<ProjectSummary>('/projects/import', {
      method: 'POST',
      body: JSON.stringify(graph),
    }),

  deleteProject: (projectId: string) =>
    req<{ status: string; id: string }>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    }),

  getGraph: (
    projectId: string,
    opts?: { nodeTypes?: string[]; search?: string }
  ) => {
    const params = new URLSearchParams();
    opts?.nodeTypes?.forEach((t) => params.append('node_type', t));
    if (opts?.search) params.set('search', opts.search);
    const qs = params.toString() ? `?${params}` : '';
    return req<GraphView>(`/projects/${projectId}/graph${qs}`);
  },

  getDependencies: (
    projectId: string,
    nodeId: string,
    direction: 'upstream' | 'downstream' = 'downstream',
    maxDepth = 3
  ) =>
    req<DependencyView>(
      `/projects/${projectId}/dependencies/${nodeId}?direction=${direction}&max_depth=${maxDepth}`
    ),

  getPaths: (
    projectId: string,
    source: string,
    target: string,
    maxDepth = 6,
    directed = true
  ) =>
    req<PathView>(
      `/projects/${projectId}/paths?source=${encodeURIComponent(source)}&target=${encodeURIComponent(target)}&max_depth=${maxDepth}&directed=${directed}`
    ),

  getRequirements: (projectId: string) =>
    req<RequirementSummary[]>(`/projects/${projectId}/requirements`),

  getTraceability: (projectId: string, requirementId: string, maxDepth = 5) =>
    req<TraceabilityView>(
      `/projects/${projectId}/traceability/${encodeURIComponent(requirementId)}?max_depth=${maxDepth}`
    ),

  /* ── Phase 4: Architecture Intelligence Endpoints ── */
  getArchitecture: (projectId: string) =>
    req<ArchitectureView>(`/projects/${projectId}/architecture`),

  getComponents: (projectId: string) =>
    req<ComponentSummary[]>(`/projects/${projectId}/components`),

  getComponentDependencies: (projectId: string, componentId: string) =>
    req<ComponentDependencyView>(
      `/projects/${projectId}/components/${encodeURIComponent(componentId)}/dependencies`
    ),

  getTechnologies: (projectId: string) =>
    req<TechStackView>(`/projects/${projectId}/technologies`),
};

