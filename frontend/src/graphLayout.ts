import type { GraphEdge, GraphNode } from './api';

export type GraphLayoutMode = 'Clustered' | 'Orbit' | 'Layers';
export type GraphGroupMode = 'Module' | 'Type';

export const MODULE_PALETTE = [
  '#53f5ce', // mint
  '#ad91ff', // violet
  '#ffb65f', // amber
  '#55beff', // sky blue
  '#ff80aa', // rose
  '#85e890', // lime
  '#e5a1ff', // lavender
  '#fbbf24', // gold
];

export interface PositionedNode extends GraphNode {
  fx?: number;
  fy?: number;
  x?: number;
  y?: number;
  isClusterHub?: boolean;
  isPrimaryHub?: boolean;
  collapsedCount?: number;
  clusterKey?: string;
  clusterColor?: string;
}

export interface ClusterHub {
  key: string;
  label: string;
  color: string;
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

export function getModuleGroup(node: GraphNode): string {
  const rawPath = typeof node.properties?.path === 'string' ? node.properties.path.trim() : '';
  if (rawPath) {
    const clean = rawPath.replaceAll('\\', '/').replace(/^\.\//, '');
    const parts = clean.split('/').filter(Boolean);
    if (parts.length >= 2) {
      // Skip generic root wrappers like sample_project or src
      const first = parts[0].toLowerCase();
      if ((first === 'sample_project' || first === 'src' || first === 'app') && parts.length >= 3) {
        return `${parts[1]}/`;
      }
      return `${parts[0]}/`;
    }
    if (parts.length === 1) return parts[0];
  }

  const t = node.type?.toUpperCase() ?? '';
  if (t === 'REQUIREMENT') return 'Requirements';
  if (t === 'DOCUMENT' || t === 'SECTION') return 'Docs';
  if (t.startsWith('TEST_')) return 'Tests';
  if (t === 'SYSTEM' || t === 'PROJECT' || t === 'COMPONENT' || t === 'SERVICE' || t === 'TECHNOLOGY') {
    return 'Architecture';
  }
  return formatTypeLabel(node.type);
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
  collapsedGroups: Set<string>,
  groupBy: GraphGroupMode = 'Module'
): { nodes: PositionedNode[]; edges: GraphEdge[]; hubs: ClusterHub[] } {
  const groupsMap = new Map<string, GraphNode[]>();
  for (const n of filteredNodes) {
    const key = groupBy === 'Module' ? getModuleGroup(n) : n.type;
    const list = groupsMap.get(key) ?? [];
    list.push(n);
    groupsMap.set(key, list);
  }

  const keys = [...groupsMap.keys()].sort((a, b) => {
    if (groupBy === 'Type') {
      const la = LAYER_ORDER[a.toUpperCase()] ?? 99;
      const lb = LAYER_ORDER[b.toUpperCase()] ?? 99;
      return la !== lb ? la - lb : a.localeCompare(b);
    }
    // In Module mode, sort by size descending so largest/central module anchors first
    const diff = (groupsMap.get(b)?.length ?? 0) - (groupsMap.get(a)?.length ?? 0);
    return diff !== 0 ? diff : a.localeCompare(b);
  });

  if (!keys.length) {
    return { nodes: [], edges: [], hubs: [] };
  }

  const positioned: PositionedNode[] = [];
  const hubs: ClusterHub[] = [];
  const collapsedMap = new Map<string, string>(); // childId -> hubId
  const extraHubEdges: GraphEdge[] = [];

  if (layout === 'Layers') {
    let currentY = 0;
    const rowSpacing = 44;
    const colSpacing = 54;
    const maxCols = 10;

    keys.forEach((key, gIdx) => {
      const members = groupsMap.get(key)!;
      const color = MODULE_PALETTE[gIdx % MODULE_PALETTE.length];
      const isCollapsed = collapsedGroups.has(key) && members.length > 0;
      const cols = isCollapsed ? 1 : Math.min(maxCols, Math.max(3, Math.ceil(Math.sqrt(members.length) * 1.4)));
      const rows = isCollapsed ? 1 : Math.ceil(members.length / cols);
      const blockHeight = Math.max(68, rows * rowSpacing);
      const hubX = -240;
      const hubY = currentY + blockHeight / 2;
      const hubId = `__cluster__:${key}`;

      hubs.push({
        key,
        label: groupBy === 'Module' ? key : formatTypeLabel(key),
        color,
        x: hubX,
        y: hubY,
        radius: isCollapsed ? 48 : Math.max(72, Math.min(180, cols * 24)),
        count: members.length,
        collapsed: isCollapsed,
      });

      positioned.push({
        id: hubId,
        type: 'MODULE',
        name: groupBy === 'Module' ? key : formatTypeLabel(key),
        properties: { hub: true, collapsed: isCollapsed, count: members.length },
        x: hubX,
        y: hubY,
        fx: hubX,
        fy: hubY,
        isClusterHub: true,
        isPrimaryHub: gIdx === 0,
        collapsedCount: isCollapsed ? members.length : undefined,
        clusterKey: key,
        clusterColor: color,
      });

      if (isCollapsed) {
        for (const m of members) collapsedMap.set(m.id, hubId);
      } else {
        members.forEach((node, idx) => {
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const fx = -90 + col * colSpacing;
          const fy = currentY + 24 + row * rowSpacing;
          positioned.push({ ...node, x: fx, y: fy, fx, fy, clusterKey: key, clusterColor: color });
          extraHubEdges.push({ source: hubId, target: node.id, type: 'CONTAINS', properties: {} });
        });
      }
      currentY += blockHeight + 36;
    });

    const midY = currentY / 2;
    for (const n of positioned) {
      if (typeof n.y === 'number') { n.y -= midY; n.fy = n.y; }
    }
    for (const h of hubs) h.y -= midY;
  } else {
    // Clustered (#self style: group 0 near center, others radially) or Orbit (all on ring)
    const maxCount = Math.max(1, ...keys.map((k) => (collapsedGroups.has(k) ? 1 : groupsMap.get(k)!.length)));
    const clusterSpread = Math.sqrt(maxCount) * 32;
    const ringRadius =
      keys.length === 1
        ? 0
        : layout === 'Orbit'
          ? Math.max(250, keys.length * 46)
          : Math.max(230, (clusterSpread * 1.45) / Math.sin(Math.PI / Math.max(2, keys.length - 1)));

    keys.forEach((key, gIdx) => {
      const members = groupsMap.get(key)!;
      const color = MODULE_PALETTE[gIdx % MODULE_PALETTE.length];
      const isCollapsed = collapsedGroups.has(key) && members.length > 0;

      let hubX = 0;
      let hubY = 0;
      if (layout === 'Clustered' && keys.length > 2) {
        if (gIdx === 0) {
          hubX = 0;
          hubY = 0;
        } else {
          const angle = ((gIdx - 1) * 2 * Math.PI) / (keys.length - 1) - Math.PI / 2;
          hubX = ringRadius * Math.cos(angle);
          hubY = ringRadius * Math.sin(angle);
        }
      } else if (keys.length > 1) {
        const angle = (gIdx * 2 * Math.PI) / keys.length - Math.PI / 2;
        hubX = ringRadius * Math.cos(angle);
        hubY = ringRadius * Math.sin(angle);
      }

      const clusterR = isCollapsed ? 48 : Math.max(62, 30 * Math.sqrt(members.length) + 26);
      const hubId = `__cluster__:${key}`;

      hubs.push({
        key,
        label: groupBy === 'Module' ? key : formatTypeLabel(key),
        color,
        x: hubX,
        y: hubY,
        radius: clusterR,
        count: members.length,
        collapsed: isCollapsed,
      });

      positioned.push({
        id: hubId,
        type: 'MODULE',
        name: groupBy === 'Module' ? key : formatTypeLabel(key),
        properties: { hub: true, collapsed: isCollapsed, count: members.length },
        x: hubX,
        y: hubY,
        fx: hubX,
        fy: hubY,
        isClusterHub: true,
        isPrimaryHub: gIdx === 0,
        collapsedCount: isCollapsed ? members.length : undefined,
        clusterKey: key,
        clusterColor: color,
      });

      if (isCollapsed) {
        for (const m of members) collapsedMap.set(m.id, hubId);
      } else if (layout === 'Orbit') {
        members.forEach((node, idx) => {
          const ring = Math.floor(idx / 12);
          const countInRing = Math.min(12, members.length - ring * 12);
          const theta = (idx % 12) * ((2 * Math.PI) / Math.max(1, countInRing));
          const r = 46 + ring * 32;
          const fx = hubX + r * Math.cos(theta);
          const fy = hubY + r * Math.sin(theta);
          positioned.push({ ...node, x: fx, y: fy, fx, fy, clusterKey: key, clusterColor: color });
          extraHubEdges.push({ source: hubId, target: node.id, type: 'CONTAINS', properties: {} });
        });
      } else {
        // Clustered: golden-angle spiral around hub orb
        members.forEach((node, idx) => {
          const theta = idx * 2.399963229728653 + gIdx * 1.1;
          const r = 36 + 24 * Math.sqrt(idx + 0.5);
          const fx = hubX + r * Math.cos(theta);
          const fy = hubY + r * Math.sin(theta);
          positioned.push({ ...node, x: fx, y: fy, fx, fy, clusterKey: key, clusterColor: color });
          extraHubEdges.push({ source: hubId, target: node.id, type: 'CONTAINS', properties: {} });
        });
      }
    });
  }

  // Remap edges if any endpoints were collapsed into cluster hubs
  const seenEdges = new Set<string>();
  const remappedEdges: GraphEdge[] = [];
  for (const edge of [...filteredEdges, ...extraHubEdges]) {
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
