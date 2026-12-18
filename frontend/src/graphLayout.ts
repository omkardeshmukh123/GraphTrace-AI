import type { GraphEdge, GraphNode } from './api';

export type GraphLayoutMode = 'Clustered' | 'Orbit' | 'Layers';

export interface PositionedNode extends GraphNode {
  fx?: number;
  fy?: number;
  x?: number;
  y?: number;
  isClusterHub?: boolean;
  collapsedCount?: number;
  clusterType?: string;
}

export interface ClusterHub {
  type: string;
  label: string;
  x: number;
  y: number;
  radius: number;
  count: number;
  collapsed: boolean;
}

const LAYER_ORDER: Record<string, number> = {
  REQUIREMENT: 0,
  DOCUMENT: 1,
  SECTION: 2,
  SYSTEM: 3,
  PROJECT: 4,
  COMPONENT: 5,
  SERVICE: 6,
  PACKAGE: 7,
  MODULE: 8,
  TECHNOLOGY: 9,
  FILE: 10,
  INTERFACE: 11,
  CLASS: 12,
  FUNCTION: 13,
  METHOD: 14,
  TEST_FILE: 15,
  TEST_CLASS: 16,
  TEST_CASE: 17,
};

export function formatTypeLabel(type: string): string {
  if (!type) return 'Entity';
  return type[0] + type.slice(1).toLowerCase().replaceAll('_', ' ');
}

export function isInferredEdge(edge: GraphEdge): boolean {
  const props = edge.properties ?? {};
  if (props.inferred === true) return true;
  if (typeof props.confidence === 'number' && props.confidence < 1) return true;
  return /inferred|may_/i.test(edge.type);
}

export function computeGraphLayout(
  filteredNodes: GraphNode[],
  filteredEdges: GraphEdge[],
  layout: GraphLayoutMode,
  collapsedTypes: Set<string>
): { nodes: PositionedNode[]; edges: GraphEdge[]; hubs: ClusterHub[] } {
  const groupsMap = new Map<string, GraphNode[]>();
  for (const n of filteredNodes) {
    const list = groupsMap.get(n.type) ?? [];
    list.push(n);
    groupsMap.set(n.type, list);
  }

  const types = [...groupsMap.keys()].sort((a, b) => {
    const la = LAYER_ORDER[a.toUpperCase()] ?? 99;
    const lb = LAYER_ORDER[b.toUpperCase()] ?? 99;
    return la !== lb ? la - lb : a.localeCompare(b);
  });

  if (!types.length) {
    return { nodes: [], edges: [], hubs: [] };
  }

  const positioned: PositionedNode[] = [];
  const hubs: ClusterHub[] = [];
  const collapsedMap = new Map<string, string>(); // nodeId -> synthetic hub id

  // Compute hub centers & member positions per layout
  if (layout === 'Layers') {
    let currentY = 0;
    const rowSpacing = 44;
    const colSpacing = 54;
    const maxCols = 10;

    for (const type of types) {
      const members = groupsMap.get(type)!;
      const isCollapsed = collapsedTypes.has(type) && members.length > 1;
      const cols = isCollapsed ? 1 : Math.min(maxCols, Math.max(3, Math.ceil(Math.sqrt(members.length) * 1.4)));
      const rows = isCollapsed ? 1 : Math.ceil(members.length / cols);
      const blockHeight = Math.max(64, rows * rowSpacing);
      const hubX = -220;
      const hubY = currentY + blockHeight / 2;

      hubs.push({
        type,
        label: formatTypeLabel(type),
        x: hubX,
        y: hubY,
        radius: isCollapsed ? 48 : Math.max(70, Math.min(180, cols * 24)),
        count: members.length,
        collapsed: isCollapsed,
      });

      if (isCollapsed) {
        const hubId = `__cluster__:${type}`;
        for (const m of members) collapsedMap.set(m.id, hubId);
        positioned.push({
          id: hubId,
          type,
          name: `${formatTypeLabel(type)} (+${members.length})`,
          properties: { collapsed: true, count: members.length },
          x: hubX,
          y: hubY,
          fx: hubX,
          fy: hubY,
          isClusterHub: true,
          collapsedCount: members.length,
          clusterType: type,
        });
      } else {
        members.forEach((node, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const fx = -80 + col * colSpacing;
          const fy = currentY + 24 + row * rowSpacing;
          positioned.push({ ...node, x: fx, y: fy, fx, fy, clusterType: type });
        });
      }
      currentY += blockHeight + 36;
    }

    // Center vertically around y = 0
    const midY = currentY / 2;
    for (const n of positioned) {
      if (typeof n.y === 'number') { n.y -= midY; n.fy = n.y; }
    }
    for (const h of hubs) h.y -= midY;
  } else {
    // Clustered or Orbit
    const maxCount = Math.max(1, ...types.map((t) => (collapsedTypes.has(t) ? 1 : groupsMap.get(t)!.length)));
    const clusterSpread = Math.sqrt(maxCount) * 32;
    const ringRadius =
      types.length === 1
        ? 0
        : layout === 'Orbit'
          ? Math.max(260, types.length * 46)
          : Math.max(210, (clusterSpread * 1.35) / Math.sin(Math.PI / types.length));

    types.forEach((type, gIdx) => {
      const members = groupsMap.get(type)!;
      const isCollapsed = collapsedTypes.has(type) && members.length > 1;
      const angle = (gIdx * 2 * Math.PI) / types.length - Math.PI / 2;
      const hubX = ringRadius * Math.cos(angle);
      const hubY = ringRadius * Math.sin(angle);
      const clusterR = isCollapsed ? 46 : Math.max(58, 32 * Math.sqrt(members.length) + 22);

      hubs.push({
        type,
        label: formatTypeLabel(type),
        x: hubX,
        y: hubY,
        radius: clusterR,
        count: members.length,
        collapsed: isCollapsed,
      });

      if (isCollapsed) {
        const hubId = `__cluster__:${type}`;
        for (const m of members) collapsedMap.set(m.id, hubId);
        positioned.push({
          id: hubId,
          type,
          name: `${formatTypeLabel(type)} (+${members.length})`,
          properties: { collapsed: true, count: members.length },
          x: hubX,
          y: hubY,
          fx: hubX,
          fy: hubY,
          isClusterHub: true,
          collapsedCount: members.length,
          clusterType: type,
        });
      } else if (layout === 'Orbit') {
        members.forEach((node, idx) => {
          const ring = Math.floor(idx / 12);
          const countInRing = Math.min(12, members.length - ring * 12);
          const theta = (idx % 12) * ((2 * Math.PI) / Math.max(1, countInRing));
          const r = members.length === 1 ? 0 : 42 + ring * 34;
          const fx = hubX + r * Math.cos(theta);
          const fy = hubY + r * Math.sin(theta);
          positioned.push({ ...node, x: fx, y: fy, fx, fy, clusterType: type });
        });
      } else {
        // Clustered: golden-angle starburst around hub center
        members.forEach((node, idx) => {
          const theta = idx * 2.399963229728653;
          const r = members.length === 1 ? 0 : 26 * Math.sqrt(idx + 0.5);
          const fx = hubX + r * Math.cos(theta);
          const fy = hubY + r * Math.sin(theta);
          positioned.push({ ...node, x: fx, y: fy, fx, fy, clusterType: type });
        });
      }
    });
  }

  // Remap edges if any endpoints were collapsed into cluster hubs
  const seenEdges = new Set<string>();
  const remappedEdges: GraphEdge[] = [];
  for (const edge of filteredEdges) {
    const src = collapsedMap.get(edge.source) ?? edge.source;
    const tgt = collapsedMap.get(edge.target) ?? edge.target;
    if (src === tgt) continue;
    const key = `${src}|${tgt}|${edge.type}`;
    if (seenEdges.has(key)) continue;
    seenEdges.add(key);
    remappedEdges.push({ ...edge, source: src, target: tgt });
  }

  return { nodes: positioned, edges: remappedEdges, hubs };
}

export function edgePairKey(a: string, b: string): string {
  return a < b ? `${a}::${b}` : `${b}::${a}`;
}

export function findShortestPath(
  startId: string,
  endId: string,
  edges: GraphEdge[]
): { nodeIds: string[]; edgeKeys: Set<string> } | null {
  if (startId === endId) return { nodeIds: [startId], edgeKeys: new Set() };

  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const s = typeof e.source === 'object' ? (e.source as GraphNode).id : e.source;
    const t = typeof e.target === 'object' ? (e.target as GraphNode).id : e.target;
    if (!adj.has(s)) adj.set(s, []);
    if (!adj.has(t)) adj.set(t, []);
    adj.get(s)!.push(t);
    adj.get(t)!.push(s);
  }

  const prev = new Map<string, string | null>([[startId, null]]);
  const queue = [startId];
  let found = false;

  while (queue.length && !found) {
    const cur = queue.shift()!;
    for (const nxt of adj.get(cur) ?? []) {
      if (prev.has(nxt)) continue;
      prev.set(nxt, cur);
      if (nxt === endId) {
        found = true;
        break;
      }
      queue.push(nxt);
    }
  }

  if (!found) return null;

  const nodeIds: string[] = [];
  let cur: string | null = endId;
  while (cur) {
    nodeIds.push(cur);
    cur = prev.get(cur) ?? null;
  }
  nodeIds.reverse();

  const edgeKeys = new Set<string>();
  for (let i = 0; i < nodeIds.length - 1; i++) {
    edgeKeys.add(edgePairKey(nodeIds[i], nodeIds[i + 1]));
  }
  return { nodeIds, edgeKeys };
}

export function computeImpactSet(focalId: string, edges: GraphEdge[], maxDepth = 3): Set<string> {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    const s = typeof e.source === 'object' ? (e.source as GraphNode).id : e.source;
    const t = typeof e.target === 'object' ? (e.target as GraphNode).id : e.target;
    if (!adj.has(s)) adj.set(s, []);
    if (!adj.has(t)) adj.set(t, []);
    adj.get(s)!.push(t);
    adj.get(t)!.push(s);
  }

  const visited = new Set<string>([focalId]);
  let frontier = [focalId];
  for (let depth = 0; depth < maxDepth && frontier.length; depth++) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const n of adj.get(id) ?? []) {
        if (!visited.has(n)) {
          visited.add(n);
          next.push(n);
        }
      }
    }
    frontier = next;
  }
  return visited;
}
