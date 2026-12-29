/* ───────────────────────────────────────────────
   GraphTrace AI — API Client
   Typed against M3 REST API specifications
   ─────────────────────────────────────────────── */

import { isDemoMode } from './dataMode.ts';
import { clearRetainedSource } from './sourceStore.ts';
import { discardAllDrafts } from './draftStore.ts';
import { restoreChats } from './conversation.ts';
import type { StoredImpact, DraftImpactReport } from './impactEngine.ts';
export { isDemoMode } from './dataMode.ts';

const BASE = '/api';
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
interface CachedRead {
  promise: Promise<unknown>;
  controller: AbortController;
  expires: number;
  consumers: number;
}

const reads = new Map<string, CachedRead>();
const CACHE_TTL = 15_000;

function receive(entry: CachedRead, signal?: AbortSignal | null) {
  if (!signal) return entry.promise;
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    void entry.promise.then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', abort));
  });
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  if (isDemoMode) {
    if (init?.method && init.method !== 'GET') {
      throw new ApiError(501, 'Read-only demo. Connect a backend for this action.');
    }
    const result = await getDemoResponse(path);
    if (result === null) throw new ApiError(501, 'This feature requires the backend.');
    return result as T;
  }
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body?.error?.message ?? `HTTP ${res.status}`);
  }
  return res.json();
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  if (init?.method || !path.startsWith('/projects')) {
    const value = await fetchJson<T>(path, init);
    if (init?.method === 'DELETE' || path === '/projects/import' || path === '/projects/restore'
      || path.endsWith('/mapping-reviews')) reads.clear();
    return value;
  }
  const signal = init?.signal;
  signal?.throwIfAborted();
  const now = Date.now();
  let entry = reads.get(path);
  if (!entry || entry.expires <= now) {
    const controller = new AbortController();
    const promise = fetchJson<T>(path, { signal: controller.signal });
    entry = { promise, controller, expires: Infinity, consumers: 0 };
    reads.set(path, entry);
    const current = entry;
    void promise.then(() => { current.expires = Date.now() + CACHE_TTL; }, () => {
      if (reads.get(path) === current) reads.delete(path);
    });
    while (reads.size > 64) {
      const oldest = reads.keys().next().value;
      if (oldest === undefined) break;
      reads.delete(oldest);
    }
  }
  entry.consumers++;
  try {
    const value = await receive(entry, signal);
    return structuredClone(value) as T;
  } finally {
    entry.consumers--;
    if (signal?.aborted && !entry.consumers && entry.expires === Infinity) {
      if (reads.get(path) === entry) reads.delete(path);
      entry.controller.abort();
    }
  }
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
  analysis?: { files: Record<string, number>; exclusions: Record<string, number> } | null;
  git_revision?: { repository_key: string; repository_name: string; repository_url?: string | null; commit: string; parents: string[]; baseline_commit: string | null } | null;
}

export interface GitInspection {
  repository_name: string;
  repository_key: string;
  repository_url?: string | null;
  head: string;
  refs: string[];
  commits: { commit: string; subject: string }[];
}

export interface GitRepositoryList {
  repositories: { name: string; path: string }[];
  configured_roots: number;
  unavailable_roots: number;
  truncated: boolean;
}

export interface GitHubCacheEntry {
  id: string;
  name: string;
  repository_url: string | null;
  size_bytes: number;
}

export interface GitHubCacheUsage {
  repositories: GitHubCacheEntry[];
  total_bytes: number;
  limit_bytes: number;
}

export interface GitFileChange {
  status: 'A' | 'D' | 'M' | 'R' | 'C' | 'T';
  old_path: string | null;
  new_path: string | null;
  similarity: number | null;
}

export interface AnalysisJob {
  id: string;
  state: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  stage: string;
  project_id: string | null;
  error: string | null;
}

export type SourceExcerpt =
  | { status: 'available'; path: string; line_start: number; line_end: number; text: string; truncated: boolean }
  | { status: 'unavailable' };

export type GitFileSource =
  | { status: 'available'; path: string; text: string; commit: string | null; content_sha256: string }
  | { status: 'unavailable'; reason: string };

export interface GraphNode {
  id: string;
  type: string;
  name: string;
  properties: Record<string, unknown>;
}

export interface EvidenceCitation {
  id: string;
  name: string;
  type?: string;
  path: string | null;
  line_start: number | null;
  line_end: number | null;
  excerpt: string;
  edge_types?: string[];
  graph_path: { id: string; name: string }[];
}

export type ProjectEvidence =
  | { status: 'no_entity' | 'ambiguous'; candidates: GraphNode[] }
  | { status: 'resolved'; entity: GraphNode; implementations: EvidenceCitation[];
      tests: EvidenceCitation[]; documents: EvidenceCitation[]; test_status: string | null;
      documentation_status: string | null; truncated?: boolean; scope?: 'project';
      overview?: { node_count: number; relationship_count: number; counts: Record<string, number> };
      retrieval_mode?: 'exact' | 'keyword' | 'hybrid' | 'keyword_fallback';
      highlight_title?: string;
      highlights?: EvidenceCitation[]; inventory?: string; inventory_total?: number };

export type ProjectAnswer = (
  | { status: 'generated'; model: string; claims: { text: string; citations: string[] }[] }
  | { status: 'insufficient_evidence' | 'provider_unavailable' | 'missing_key' | 'invalid_citations' |
      'provider_busy' | 'provider_timeout' | 'provider_rejected' | 'invalid_output' }
) & { usage?: { input_tokens?: number; output_tokens?: number; cached_input_tokens?: number; cache_write_tokens?: number } };

export interface GraphEdge {
  source: string;
  target: string;
  type: string;
  properties?: Record<string, unknown>;
}

export interface GraphView {
  project_id: string;
  truncated?: boolean;
  nodes: GraphNode[];
  relationships: GraphEdge[];
}

export type RevisionStatus = 'added' | 'removed' | 'modified' | 'moved' | 'renamed' |
  'moved_and_renamed' | 'unchanged' | 'ambiguous' | 'not_evaluated';

export interface RevisionEntity {
  id: string;
  type: string;
  name: string;
  reference: string | null;
  path: string | null;
  line_start: number | null;
  line_end: number | null;
  fingerprint_kind: string | null;
}

export interface RevisionComparisonView {
  baseline_id: string;
  project_id: string;
  counts: Record<RevisionStatus, number>;
  excluded_types: string[];
  total: number;
  offset: number;
  limit: number;
  has_more: boolean;
  items: {
    status: RevisionStatus;
    match_basis: 'qualified_identity' | 'unique_fingerprint_candidate' | 'git_rename_candidate' | 'unmatched' | 'ambiguous';
    before: RevisionEntity | null;
    after: RevisionEntity | null;
    reason: string;
  }[];
  git_evidence?: { baseline_commit: string; current_commit: string; changes: GitFileChange[]; omitted_changes: number } | null;
}

export type LinkReviewStatus = 'stale_candidate' | 'review_required' | 'added' | 'retained' | 'ambiguous' | 'not_evaluated';
export type LinkDecision = 'acknowledge_removed' | 'verify_current' | 'needs_followup';

export interface LinkReviewDecision {
  review_id: string;
  decision: LinkDecision;
  note: string;
  version: number;
  reviewed_at: string;
}

export interface SnapshotRelationship {
  source: RevisionEntity;
  target: RevisionEntity;
  relationship: GraphEdge;
}

export interface LinkReviewView {
  baseline_id: string;
  project_id: string;
  counts: Record<LinkReviewStatus, number>;
  total: number;
  offset: number;
  limit: number;
  has_more: boolean;
  items: {
    review_id: string;
    status: LinkReviewStatus;
    reason: string;
    before: SnapshotRelationship | null;
    after: SnapshotRelationship | null;
    decision: LinkReviewDecision | null;
  }[];
}

export interface RevisionImpactView {
  baseline_id: string;
  project_id: string;
  change: RevisionComparisonView['items'][number];
  baseline: StoredImpact | null;
  current: StoredImpact | null;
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
  evidence?: { section_id: string; nodes: { id: string; name: string }[]; relationships: GraphEdge[] }[];
  semantic_matches?: { section_id: string; excerpt: string; line_start?: number; line_end?: number }[];
  status: string;
  scope_total?: number;
  total: number;
  offset: number;
  limit: number;
  has_more: boolean;
  search_mode?: 'keyword' | 'semantic' | 'keyword_fallback';
  fallback_reason?: 'provider_busy' | 'provider_timeout' | 'provider_unavailable';
}

export const api = {
  sourceExcerpt: (projectId: string, id: string, signal: AbortSignal) =>
    req<SourceExcerpt>(`/projects/${projectId}/source/${encodeURIComponent(id)}`, { signal }),

  gitFile: (projectId: string, path: string, signal?: AbortSignal) =>
    fetchJson<GitFileSource>(`/projects/${encodeURIComponent(projectId)}/git/file?${new URLSearchParams({ path })}`, { signal }),
  retainedFile: (projectId: string, path: string, signal?: AbortSignal) =>
    fetchJson<GitFileSource>(`/projects/${encodeURIComponent(projectId)}/file?${new URLSearchParams({ path })}`, { signal }),
  searchEntities: (projectId: string, search: string, signal?: AbortSignal) =>
    req<{ entities: GraphNode[]; total: number; has_more: boolean }>(
      `/projects/${projectId}/entities?${new URLSearchParams({ search })}`, { method: 'GET', signal }),
  restoreProject: (backup: unknown) => req<ProjectSummary>('/projects/restore', {
    method: 'POST', body: JSON.stringify(backup),
  }),
  mappingReviews: (projectId: string) =>
    req<{ version: number; reviews: { version: number; requirement_id: string; note: string; decision: string }[] }>(
      `/projects/${projectId}/mapping-reviews`),
  saveMappingReview: async (projectId: string, review: {
    version: number; requirement_id: string; implementation_id: string; decision: 'map' | 'remove'; note: string;
  }) => {
    const result = await req(`/projects/${projectId}/mapping-reviews`, { method: 'POST', body: JSON.stringify(review) });
    try {
      const key = 'graphtrace.ask.v1:' + projectId;
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const chats = restoreChats(saved);
        for (const chat of chats) for (const turn of chat.turns) turn.stale = true;
        sessionStorage.setItem(key, JSON.stringify(chats));
      }
    } catch {
      // A blocked session store must not turn a committed mapping into a failed save.
    }
    return result;
  },
  startAnalysis: async (form: FormData, key: string, source: 'zip' | 'git' | 'github' = 'zip') => {
    if (isDemoMode) throw new ApiError(501, 'The demo cannot analyze uploads.');
    const res = await fetch(`${BASE}/analysis-jobs${source === 'zip' ? '' : '/' + source}`, {
      method: 'POST', headers: { 'Idempotency-Key': key }, body: form,
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
    return body as AnalysisJob;
  },
  analysisJob: (id: string, signal?: AbortSignal) => fetchJson<AnalysisJob>(`/analysis-jobs/${id}`, { signal }),
  cancelAnalysis: (id: string, signal?: AbortSignal) =>
    req<AnalysisJob>(`/analysis-jobs/${id}`, { method: 'DELETE', signal }),
  invalidateProjectReads: () => reads.clear(),
  graphPreview: (projectId: string, nodeType?: string, focus?: string, signal?: AbortSignal) => {
    const query = new URLSearchParams();
    if (nodeType) query.set('node_type', nodeType);
    if (focus) query.set('focus', focus);
    return req<GraphView>(`/projects/${projectId}/graph/preview?${query}`, { signal });
  },
  askProject: (projectId: string, question: string, signal?: AbortSignal) =>
    req<{ evidence: ProjectEvidence; answer: ProjectAnswer }>(`/projects/${projectId}/ask`, {
      method: 'POST', body: JSON.stringify({ question }), signal,
    }),
  getDocumentation: (projectId: string, entityId = '', offset = 0, search = '', signal?: AbortSignal, limit = 200) =>
    req<DocumentationReport>(
      `/projects/${projectId}/documentation?offset=${offset}&search=${encodeURIComponent(search)}${entityId ? `&entity_id=${encodeURIComponent(entityId)}` : ''}${limit === 200 ? '' : `&limit=${limit}`}`,
      { signal }),
  searchDocumentationSemantically: (projectId: string, entityId: string, offset: number, search: string, signal: AbortSignal, limit = 200) =>
    req<DocumentationReport>(`/projects/${projectId}/documentation/search`, {
      method: 'POST', body: JSON.stringify({ search, entity_id: entityId || null, offset, limit }), signal,
    }),
  getTests: (projectId: string) => req<{ files: GraphNode[]; cases: GraphNode[] }>(`/projects/${projectId}/tests`),
  getTestsForEntity: (projectId: string, entityId: string) =>
    req<{ status: string; tests: GraphNode[]; relationships: GraphEdge[]; evidence_paths: string[][]; note: string }>(
      `/projects/${projectId}/tests?entity_id=${encodeURIComponent(entityId)}`),
  health: () => req<{ status: string; store: string; parser_configured: boolean }>('/health'),

  listProjects: () => req<ProjectSummary[]>('/projects'),

  getProject: (id: string, signal?: AbortSignal) => req<ProjectSummary>(`/projects/${id}`, { signal }),

  analyzeProject: (formData: FormData) =>
    (isDemoMode ? Promise.reject(new ApiError(501, 'The demo cannot analyze uploads.'))
      : fetch(`${BASE}/projects/analyze`, { method: 'POST', body: formData }))
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          throw new Error(body?.error?.message ?? `HTTP ${res.status}`);
        }
        reads.clear();
        return res.json() as Promise<ProjectSummary>;
      }),

  inspectGit: (path: string, ref: string) => req<GitInspection>('/git/inspect', {
    method: 'POST', body: JSON.stringify({ path, ref }),
  }),

  inspectGitHub: (url: string, ref = 'HEAD', refresh = true) => req<GitInspection>('/git/github/inspect', {
    method: 'POST', body: JSON.stringify({ url, ref, refresh }),
  }),

  githubCache: (signal?: AbortSignal) => req<GitHubCacheUsage>('/git/github/cache', { signal }),

  clearGitHubCache: (id: string) => req<GitHubCacheUsage>(`/git/github/cache/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  }),

  discoverGitRepositories: (signal?: AbortSignal) => req<GitRepositoryList>('/git/repositories', { signal }),

  selectGitRepository: () => req<{ cancelled: boolean; repository: { name: string; path: string } | null }>('/git/select-repository', {
    method: 'POST',
  }),

  analyzeGit: async (formData: FormData, github = false) => {
    if (isDemoMode) throw new ApiError(501, 'The demo cannot import Git snapshots.');
    const res = await fetch(`${BASE}/projects/git/${github ? 'github/' : ''}analyze`, { method: 'POST', body: formData });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(res.status, body?.error?.message ?? `HTTP ${res.status}`);
    reads.clear();
    return body as ProjectSummary;
  },

  importProject: (graph: unknown) =>
    req<ProjectSummary>('/projects/import', {
      method: 'POST',
      body: JSON.stringify(graph),
    }),

  deleteProject: async (projectId: string) => {
    const result = await req<{ status: string; id: string }>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'DELETE',
    });
    discardAllDrafts(projectId);
    await clearRetainedSource(projectId);
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem('graphtrace.ask.v1:' + projectId);
    return result;
  },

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

  getImpact: (projectId: string, nodeId: string, maxDepth: number, signal?: AbortSignal) =>
    req<StoredImpact>(
      `/projects/${encodeURIComponent(projectId)}/impact/${encodeURIComponent(nodeId)}?max_depth=${maxDepth}`,
      { signal },
    ),

  explainImpact: (projectId: string, nodeId: string, maxDepth: number, question: string) =>
    req<{answer: ProjectAnswer}>(`/projects/${encodeURIComponent(projectId)}/impact/${encodeURIComponent(nodeId)}/explain?max_depth=${maxDepth}`, {
      method: 'POST', body: JSON.stringify({question}),
    }),

  getDraftImpact: (projectId: string, files: { path: string; original: string; draft: string }[], maxDepth: number, signal?: AbortSignal) =>
    req<DraftImpactReport>(`/projects/${encodeURIComponent(projectId)}/draft/impact`, {
      method: 'POST', body: JSON.stringify({ files, max_depth: maxDepth }), signal,
    }),

  explainDraftImpact: (projectId: string, files: {path: string; original: string; draft: string}[], maxDepth: number, question: string) =>
    req<{answer: ProjectAnswer}>(`/projects/${encodeURIComponent(projectId)}/draft/explain`, {
      method: 'POST', body: JSON.stringify({files, max_depth: maxDepth, question}),
    }),

  createDraftRevision: async (projectId: string, files: { path: string; original: string; draft: string }[]) => {
    const result = await req<ProjectSummary>(`/projects/${encodeURIComponent(projectId)}/draft/revision`, {
      method: 'POST', body: JSON.stringify({files}),
    });
    reads.clear();
    return result;
  },

  compareRevisions: (projectId: string, baselineId: string, status: RevisionStatus | '', offset: number, signal?: AbortSignal) => {
    const params = new URLSearchParams({ baseline_id: baselineId, offset: String(offset), limit: '25' });
    if (status) params.set('status', status);
    return req<RevisionComparisonView>(`/projects/${encodeURIComponent(projectId)}/revisions/compare?${params}`, { signal });
  },

  reviewRevisionLinks: (projectId: string, baselineId: string, status: LinkReviewStatus | '', offset: number, signal?: AbortSignal) => {
    const params = new URLSearchParams({ baseline_id: baselineId, offset: String(offset), limit: '25' });
    if (status) params.set('status', status);
    return req<LinkReviewView>(`/projects/${encodeURIComponent(projectId)}/revisions/links?${params}`, { signal });
  },

  saveRevisionLinkReview: async (projectId: string, review: {baseline_id: string; review_id: string; version: number; decision: LinkDecision; note: string}) => {
    const result = await req<LinkReviewDecision>(`/projects/${encodeURIComponent(projectId)}/revisions/links/review`, {
      method: 'POST', body: JSON.stringify(review),
    });
    reads.clear();
    return result;
  },

  getRevisionImpact: (projectId: string, baselineId: string, side: 'baseline' | 'current', entityId: string, maxDepth: number, signal?: AbortSignal) => {
    const params = new URLSearchParams({ baseline_id: baselineId, side, entity_id: entityId, max_depth: String(maxDepth) });
    return req<RevisionImpactView>(`/projects/${encodeURIComponent(projectId)}/revisions/impact?${params}`, { signal });
  },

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

/* ── Static Demo Fallback (used on GitHub Pages when no FastAPI backend is present) ── */
interface RawArtifactGraph {
  project_id: string;
  project_name: string;
  source?: string;
  nodes: GraphNode[];
  relationships: GraphEdge[];
}

const STATIC_FIXTURES: Record<string, string> = {
  demo: 'demo_graph.json',
  'ecommerce-platform': 'sample_ecommerce_graph.json',
};
const staticCache = new Map<string, Promise<RawArtifactGraph>>();

function staticBaseUrl(): string {
  return (import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL ?? '/';
}

function loadStaticFixture(projectId: string): Promise<RawArtifactGraph> {
  const existing = staticCache.get(projectId);
  if (existing) return existing;
  const file = STATIC_FIXTURES[projectId];
  if (!file) return Promise.reject(new Error(`Project ${projectId} not found`));
  const promise = fetch(`${staticBaseUrl()}demo-data/${file}`).then((res) => {
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json() as Promise<RawArtifactGraph>;
  });
  staticCache.set(projectId, promise);
  return promise;
}

function toStaticSummary(g: RawArtifactGraph): ProjectSummary {
  const counts: Record<string, number> = {};
  for (const n of g.nodes) counts[n.type] = (counts[n.type] ?? 0) + 1;
  const projectNode = g.nodes.find((n) => n.type === 'PROJECT');
  return {
    id: g.project_id,
    name: g.project_name ?? projectNode?.name ?? g.project_id,
    node_count: g.nodes.length,
    relationship_count: g.relationships.length,
    counts,
    status: 'ready',
    source: 'static_demo',
  };
}

export async function getDemoResponse(path: string): Promise<unknown> {
  const [cleanPath, queryStr = ''] = path.split('?');
  const params = new URLSearchParams(queryStr);

  if (cleanPath === '/health') {
    return { status: 'ok', store: 'static', parser_configured: false };
  }
  if (cleanPath === '/projects') {
    const graphs = await Promise.all(Object.keys(STATIC_FIXTURES).map(loadStaticFixture));
    return graphs.map(toStaticSummary);
  }
  const m = cleanPath.match(/^\/projects\/([^/]+)(\/.*)?$/);
  if (!m) return null;
  const projectId = decodeURIComponent(m[1]);
  const sub = m[2] ?? '';
  const graph = await loadStaticFixture(projectId);

  if (!sub) return toStaticSummary(graph);
  if (sub === '/graph' || sub === '/graph/preview') {
    const types = params.getAll('node_type');
    const search = (params.get('search') ?? '').toLowerCase();
    const focus = params.get('focus');
    if (focus && !graph.nodes.some(node => node.id === focus)) throw new ApiError(404, 'Unknown demo node.');
    const neighbors = new Set([focus, ...graph.relationships.filter(e => e.source === focus || e.target === focus)
      .flatMap(e => [e.source, e.target])]);
    const matched = graph.nodes.filter(n => (!types.length || types.includes(n.type)) &&
      (!search || n.name.toLowerCase().includes(search) || n.id.toLowerCase().includes(search)) &&
      (!focus || neighbors.has(n.id)));
    const offset = Math.max(0, Number(params.get('offset') ?? 0));
    const limit = sub === '/graph/preview' ? Math.min(250, Number(params.get('limit') ?? 150)) : matched.length;
    const nodes = focus ? [matched.find(node => node.id === focus)!, ...matched.filter(n => n.id !== focus)].filter(Boolean).slice(0, limit)
      : matched.slice(offset, offset + limit);
    const ids = new Set(nodes.map((n) => n.id));
    const relationships = graph.relationships.filter((e) => ids.has(e.source) && ids.has(e.target));
    return { project_id: graph.project_id, nodes, relationships, truncated: nodes.length < matched.length } satisfies GraphView;
  }
  if (sub === '/entities') {
    const q = (params.get('search') ?? '').toLowerCase();
    const entities = graph.nodes.filter(
      (n) =>
        n.name.toLowerCase().includes(q) ||
        String(n.properties?.path ?? '').toLowerCase().includes(q) ||
        String(n.properties?.reference ?? '').toLowerCase().includes(q)
    );
    return { entities: entities.slice(0, 40), total: entities.length, has_more: entities.length > 40 };
  }
  if (sub === '/requirements') {
    return graph.nodes
      .filter((n) => n.type === 'REQUIREMENT')
      .map((n) => {
        const linked = graph.relationships.filter(e => e.source === n.id && e.type === 'IMPLEMENTED_BY');
        return {
          requirement: n,
          mapping_status: linked.length ? 'mapped' : 'unmapped',
          implementation_count: linked.length,
        } satisfies RequirementSummary;
      });
  }
  if (sub === '/tests') {
    const entity = params.get('entity_id');
    if (entity) {
      if (!graph.nodes.some(node => node.id === entity)) throw new ApiError(404, 'Unknown demo node.');
      const relationships = graph.relationships.filter(edge => edge.source === entity && edge.type === 'TESTED_BY');
      const tests = graph.nodes.filter(node => node.type === 'TEST_CASE' && relationships.some(edge => edge.target === node.id));
      return { status: tests.length ? 'mapped' : 'not_evaluated', tests, relationships,
        evidence_paths: tests.map(test => [entity, test.id]), note: 'Demo direct links only.' };
    }
    return {
      files: graph.nodes.filter((n) => n.type === 'TEST_FILE'),
      cases: graph.nodes.filter((n) => n.type === 'TEST_CASE'),
    };
  }
  if (sub.startsWith('/traceability/')) {
    const id = decodeURIComponent(sub.slice('/traceability/'.length));
    const requirement = graph.nodes.find(node => node.id === id && node.type === 'REQUIREMENT');
    if (!requirement) throw new ApiError(404, 'Unknown demo requirement.');
    const relationships = graph.relationships.filter(edge => edge.source === id && edge.type === 'IMPLEMENTED_BY');
    const implementation_ids = relationships.map(edge => edge.target);
    return { project_id: graph.project_id, requirement, mapping_status: implementation_ids.length ? 'mapped' : 'unmapped',
      nodes: graph.nodes.filter(node => node.id === id || implementation_ids.includes(node.id)), relationships,
      implementation_ids, evidence_paths: implementation_ids.map(target => [id, target]), depth_limited: true,
      note: 'Demo direct mappings only. Full traceability requires the backend.' } satisfies TraceabilityView;
  }
  if (sub.startsWith('/source/')) return {status: 'unavailable'} satisfies SourceExcerpt;
  return null;
}

