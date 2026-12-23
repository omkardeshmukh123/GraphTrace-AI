import type { GraphEdge, GraphNode, GraphView, RevisionComparisonView } from './api';

function isInferred(edge: GraphEdge): boolean {
  const props = edge.properties ?? {};
  if (props.inferred === true) return true;
  if (props.provenance === 'frontend_draft_inferred' || props.draft_status === 'added') return true;
  if (typeof props.confidence === 'number' && props.confidence < 1) return true;
  return /inferred|may_/i.test(edge.type);
}

export type ImpactStatus = 'verified' | 'inferred' | 'candidate';

export interface ImpactStep {
  fromId: string;
  toId: string;
  edgeType: string;
  status: ImpactStatus;
  relationship?: GraphEdge;
}

export interface ImpactedEntity {
  node: GraphNode;
  depth: number;
  seedId: string;
  seedName: string;
  path: ImpactStep[];
  reason: string;
  status: ImpactStatus;
}

export interface TestRecommendation {
  testNode: GraphNode;
  testFile: string;
  relatedEntityName: string;
  distance: number;
  relationship: string;
  reason: string;
  direct: boolean;
  path?: ImpactStep[];
  status?: ImpactStatus;
}

export interface StoredImpact {
  project_id: string;
  seed: GraphNode;
  max_depth: number;
  limit: number;
  truncated: boolean;
  assessment?: ImpactAssessment;
  items: {
    node: GraphNode;
    depth: number;
    category: 'dependent' | 'test' | 'documentation' | 'requirement';
    status: ImpactStatus;
    path: { from_id: string; to_id: string; relationship: GraphEdge; status: ImpactStatus }[];
  }[];
}

export interface ImpactAssessment {
  score: number;
  level: 'low' | 'moderate' | 'high' | 'incomplete' | 'not_evaluated';
  counts: Record<string, number>;
  reasons: string[];
  limitations: string;
}

export interface DraftImpactReport extends Omit<StoredImpact, 'seed'> {
  seeds: GraphNode[];
  files: { path: string; status: 'parsed' | 'file_only' | 'not_evaluated' | 'unchanged'; reason: string }[];
  changes: RevisionComparisonView['items'];
}

export function fromStoredImpact(result: StoredImpact | DraftImpactReport): ImpactAnalysisResult {
  const seeds = 'seeds' in result ? result.seeds : [result.seed];
  const seedNames = new Map(seeds.map(seed => [seed.id, seed.name]));
  const entities = result.items.map(item => ({
    category: item.category,
    node: item.node,
    depth: item.depth,
    seedId: item.path[0].from_id,
    seedName: seedNames.get(item.path[0].from_id) ?? item.path[0].from_id,
    status: item.status,
    path: item.path.map(step => ({
      fromId: step.from_id, toId: step.to_id, edgeType: step.relationship.type,
      status: step.status, relationship: step.relationship,
    })),
    reason: item.path.map(step => step.relationship.type).join(' → '),
  }));
  const dependents = entities.filter(item => item.category === 'dependent');
  return {
    seedIds: seeds.map(seed => seed.id), maxDepth: result.max_depth, limit: result.limit,
    source: 'seeds' in result ? 'backend_draft' : 'stored_graph',
    assessment: result.assessment,
    truncated: result.truncated,
    directDependents: dependents.filter(item => item.depth === 1),
    transitiveDependents: dependents.filter(item => item.depth > 1),
    connectedRequirements: entities.filter(item => item.category === 'requirement'),
    relatedDocs: entities.filter(item => item.category === 'documentation'),
    affectedTests: entities.filter(item => item.category === 'test').map(item => ({
      testNode: item.node, testFile: String(item.node.properties?.path ?? 'Unknown test file'),
      relatedEntityName: item.seedName, distance: item.depth,
      relationship: item.path.at(-1)!.edgeType, reason: item.reason, direct: item.depth === 1,
      path: item.path, status: item.status,
    })),
    allImpactedIds: new Set([...seeds.map(seed => seed.id), ...entities.map(item => item.node.id)]),
  };
}

export interface ImpactAnalysisResult {
  source?: 'stored_graph' | 'backend_draft';
  assessment?: ImpactAssessment;
  seedIds: string[];
  maxDepth: number;
  limit: number;
  truncated: boolean;
  directDependents: ImpactedEntity[];
  transitiveDependents: ImpactedEntity[];
  affectedTests: TestRecommendation[];
  connectedRequirements: ImpactedEntity[];
  relatedDocs: ImpactedEntity[];
  allImpactedIds: Set<string>;
}

export interface GraphDiffResult {
  addedNodes: GraphNode[];
  removedNodes: GraphNode[];
  modifiedNodes: GraphNode[];
  addedEdges: GraphEdge[];
  removedEdges: GraphEdge[];
  changedRequirements: GraphNode[];
  changedTests: GraphNode[];
}

function edgeStatus(edge: GraphEdge): ImpactStatus {
  const props = edge.properties ?? {};
  if (isInferred(edge)) return 'inferred';
  if (props.manually_verified === true || props.verified === true) return 'verified';
  if (typeof props.confidence === 'number' && props.confidence < 0.9) return 'candidate';
  return 'candidate';
}

const PASSIVE_DEPENDENT_EDGES = new Set(['TESTED_BY', 'DOCUMENTED_BY', 'VERIFIED_BY']);
const GLOBAL_HUB_TYPES = new Set(['REPOSITORY', 'DIRECTORY', 'MODULE', 'PROJECT']);

// Determine dependent propagation: if A depends on B (A -> CALLS/IMPORTS/TESTS/IMPLEMENTS -> B),
// then changing B affects A. Passive edges (B -> TESTED_BY/DOCUMENTED_BY -> A) flow forward B -> A.
// CONTAINS/DEFINES only climbs to immediate enclosing code/test containers (never global repo/module hubs).
function buildDependentAdjacency(
  edges: GraphEdge[],
  nodeMap: Map<string, GraphNode>
): Map<string, { targetId: string; edge: GraphEdge; label: string }[]> {
  const adj = new Map<string, { targetId: string; edge: GraphEdge; label: string }[]>();
  const push = (from: string, to: string, edge: GraphEdge, label: string) => {
    const list = adj.get(from) ?? [];
    list.push({ targetId: to, edge, label });
    adj.set(from, list);
  };

  for (const e of edges) {
    const s = e.source;
    const t = e.target;
    if (s === t) continue;
    const typeUpper = e.type.toUpperCase();

    if (typeUpper === 'CONTAINS' || typeUpper === 'DEFINES') {
      const parentType = nodeMap.get(s)?.type?.toUpperCase() ?? '';
      if (!GLOBAL_HUB_TYPES.has(parentType)) {
        push(t, s, e, 'contained in');
        push(s, t, e, 'contains');
      }
    } else if (PASSIVE_DEPENDENT_EDGES.has(typeUpper)) {
      // s is tested/documented/verified by t => changing s affects t
      push(s, t, e, e.type);
    } else {
      // s depends on t (e.g. s CALLS t, s IMPORTS t, s TESTS t, s IMPLEMENTS t) => change in t affects s
      push(t, s, e, e.type);
    }
  }
  return adj;
}

export function analyzeImpact(
  seedIds: string[],
  allNodes: GraphNode[],
  allEdges: GraphEdge[],
  maxDepth = 3,
  limit = 200
): ImpactAnalysisResult {
  const nodeMap = new Map(allNodes.map((n) => [n.id, n]));
  const validSeeds = seedIds.filter((id) => nodeMap.has(id));
  const adj = buildDependentAdjacency(allEdges, nodeMap);

  const visited = new Set<string>(validSeeds);
  const queue: { id: string; depth: number; seedId: string; path: ImpactStep[]; climbedUp: boolean }[] = validSeeds.map((id) => ({
    id,
    depth: 0,
    seedId: id,
    path: [],
    climbedUp: false,
  }));

  const impacted: ImpactedEntity[] = [];
  let truncated = false;

  while (queue.length > 0) {
    const cur = queue.shift()!;
    if (cur.depth >= maxDepth) continue;

    for (const next of adj.get(cur.id) ?? []) {
      // Never climb up into an enclosing file/class and then fan back down into unrelated siblings
      if (cur.climbedUp && next.label === 'contains') continue;
      if (visited.has(next.targetId)) continue;
      const targetNode = nodeMap.get(next.targetId);
      if (!targetNode) continue;

      if (impacted.length >= limit) {
        truncated = true;
        break;
      }

      visited.add(next.targetId);
      const stepStatus = edgeStatus(next.edge);
      const nextPath: ImpactStep[] = [
        ...cur.path,
        { fromId: cur.id, toId: next.targetId, edgeType: next.edge.type, status: stepStatus },
      ];
      const nextDepth = cur.depth + 1;
      const seedNode = nodeMap.get(cur.seedId);
      const prevNode = nodeMap.get(cur.id);
      const edgeTypeUpper = next.edge.type.toUpperCase();

      const overallStatus: ImpactStatus = nextPath.some((s) => s.status === 'inferred')
        ? 'inferred'
        : nextPath.some((s) => s.status === 'candidate')
          ? 'candidate'
          : 'verified';

      const reason =
        next.label === 'contained in'
          ? `${targetNode.name} contains ${prevNode?.name ?? cur.id}`
          : next.label === 'contains'
            ? `${targetNode.name} is defined inside ${prevNode?.name ?? cur.id}`
            : PASSIVE_DEPENDENT_EDGES.has(edgeTypeUpper)
              ? `${prevNode?.name ?? cur.id} is ${next.edge.type.toLowerCase().replaceAll('_', ' ')} ${targetNode.name}`
              : `${targetNode.name} ${next.edge.type.toLowerCase().replaceAll('_', ' ')} ${prevNode?.name ?? cur.id}`;

      const entry: ImpactedEntity = {
        node: targetNode,
        depth: nextDepth,
        seedId: cur.seedId,
        seedName: seedNode?.name ?? cur.seedId,
        path: nextPath,
        reason,
        status: overallStatus,
      };
      impacted.push(entry);
      queue.push({
        id: next.targetId,
        depth: nextDepth,
        seedId: cur.seedId,
        path: nextPath,
        climbedUp: cur.climbedUp || next.label === 'contained in',
      });
    }
    if (truncated) break;
  }

  const directDependents = impacted.filter((i) => i.depth === 1);
  const transitiveDependents = impacted.filter((i) => i.depth >= 2);
  const connectedRequirements = impacted.filter((i) => i.node.type === 'REQUIREMENT');
  const relatedDocs = impacted.filter((i) => i.node.type === 'DOCUMENT' || i.node.type === 'SECTION');

  const affectedTests: TestRecommendation[] = impacted
    .filter((i) => i.node.type.startsWith('TEST_'))
    .map((i) => ({
      testNode: i.node,
      testFile: String(i.node.properties?.path ?? 'Unknown test file'),
      relatedEntityName: i.seedName,
      distance: i.depth,
      relationship: i.path[i.path.length - 1]?.edgeType ?? 'TESTS',
      reason: i.reason,
      direct: i.depth === 1,
    }));

  return {
    seedIds: validSeeds,
    maxDepth,
    limit,
    truncated,
    directDependents,
    transitiveDependents,
    affectedTests,
    connectedRequirements,
    relatedDocs,
    allImpactedIds: visited,
  };
}

export function diffGraphs(before: GraphView, after: GraphView): GraphDiffResult {
  if (before.project_id !== after.project_id) {
    throw new Error('Cross-project revision comparison requires backend identity resolution.');
  }
  const beforeMap = new Map(before.nodes.map((n) => [n.id, n]));
  const afterMap = new Map(after.nodes.map((n) => [n.id, n]));

  const addedNodes = after.nodes.filter((n) => !beforeMap.has(n.id));
  const removedNodes = before.nodes.filter((n) => !afterMap.has(n.id));
  const modifiedNodes = after.nodes.filter((n) => {
    const prev = beforeMap.get(n.id);
    if (!prev) return false;
    return prev.name !== n.name || JSON.stringify(prev.properties) !== JSON.stringify(n.properties);
  });

  const edgeKey = (e: GraphEdge) => `${e.source}|${e.target}|${e.type}`;
  const beforeEdges = new Set(before.relationships.map(edgeKey));
  const afterEdges = new Set(after.relationships.map(edgeKey));

  const addedEdges = after.relationships.filter((e) => !beforeEdges.has(edgeKey(e)));
  const removedEdges = before.relationships.filter((e) => !afterEdges.has(edgeKey(e)));

  const changedRequirements = [...addedNodes, ...removedNodes, ...modifiedNodes].filter(
    (n) => n.type === 'REQUIREMENT'
  );
  const changedTests = [...addedNodes, ...removedNodes, ...modifiedNodes].filter((n) =>
    n.type.startsWith('TEST_')
  );

  return {
    addedNodes,
    removedNodes,
    modifiedNodes,
    addedEdges,
    removedEdges,
    changedRequirements,
    changedTests,
  };
}

export function buildImpactReportJson(
  projectId: string,
  projectName: string,
  mode: string,
  modifiedFiles: string[],
  result: ImpactAnalysisResult
) {
  return {
    report_type: 'graphtrace_change_impact',
    generated_at: new Date().toISOString(),
    project: { id: projectId, name: projectName },
    analysis_mode: mode,
    analysis_source: result.source ?? 'frontend_preview',
    depth_limit: result.maxDepth,
    truncated: result.truncated,
    assessment: result.assessment,
    modified_files: modifiedFiles,
    seed_entities: result.seedIds,
    summary: {
      direct_dependents: result.directDependents.length,
      transitive_dependents: result.transitiveDependents.length,
      affected_tests: result.affectedTests.length,
      connected_requirements: result.connectedRequirements.length,
      related_docs: result.relatedDocs.length,
    },
    direct_impact: result.directDependents.map((d) => ({
      id: d.node.id,
      name: d.node.name,
      type: d.node.type,
      distance: d.depth,
      status: d.status,
      reason: d.reason,
      path: d.path,
    })),
    indirect_impact: result.transitiveDependents.map((d) => ({
      id: d.node.id,
      name: d.node.name,
      type: d.node.type,
      distance: d.depth,
      status: d.status,
      reason: d.reason,
      path: d.path,
    })),
    recommended_tests: result.affectedTests.map((t) => ({
      id: t.testNode.id,
      name: t.testNode.name,
      file: t.testFile,
      distance: t.distance,
      relationship: t.relationship,
      reason: t.reason,
      path: t.path,
      status: t.status,
    })),
    connected_requirements: result.connectedRequirements.map((r) => ({
      id: r.node.id,
      name: r.node.name,
      distance: r.depth,
      status: r.status,
      reason: r.reason,
      path: r.path,
    })),
    related_documentation: result.relatedDocs.map(d => ({
      id: d.node.id, name: d.node.name, distance: d.depth, status: d.status,
      reason: d.reason, path: d.path, source: d.node.properties,
    })),
    limitations: [
      'Potential impact represents graph-based review candidates, not confirmed runtime failures.',
      ...(result.source === 'stored_graph' ? [] : ['Draft edits use baseline graph relationships unless re-parsed by the backend analyzer.']),
      ...(result.truncated ? [`Results bounded by depth (${result.maxDepth}) or entity limit (${result.limit}).`] : []),
    ],
  };
}
