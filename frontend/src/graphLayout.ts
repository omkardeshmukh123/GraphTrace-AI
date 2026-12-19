import type { GraphEdge, GraphNode } from './api';

export type GraphLayoutMode = 'Radial' | 'Orbit' | 'Hex' | 'Force' | 'Clustered' | 'Layers';
export type GraphGroupMode = 'Module' | 'Type';

export const MODULE_PALETTE = [
  '#8CB8D4', // Alpine blue
  '#B9D0E3', // Ice blue
  '#A8D5DA', // Glacier teal
  '#8BC5B0', // Muted mint
  '#E6BDD0', // Soft rose
  '#E7B47D', // Warm amber
  '#B5C8DB', // Slate mist
  '#C8D8E5', // Frost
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
    const clean = rawPath.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
    const parts = clean.split('/').filter(Boolean);
    if (parts.length >= 2) {
      const first = parts[0].toLowerCase();
      if ((first === 'sample_project' || first === 'app') && parts.length >= 3) {
        return parts[1].toLowerCase();
      }
      if (first === 'src' && parts.length >= 3) {
        return parts[1].toLowerCase();
      }
      return first;
    }
    if (parts.length === 1) {
      const single = parts[0].replace(/\/+$/, '');
      if (/^(src|frontend|tests|docs|backend)$/i.test(single)) {
        return single.toLowerCase();
      }
      return single;
    }
  }

  const t = node.type?.toUpperCase() ?? '';
  if (t === 'REQUIREMENT') return 'Requirements';
  if (t === 'DOCUMENT' || t === 'SECTION') return 'Docs';
  if (t.startsWith('TEST_')) return 'tests';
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
  } else if (layout === 'Hex') {
    // Axial hex spiral coordinates for module hubs + local hex packing for children
    const hexDirs: Array<[number, number]> = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
    const hexSpiral = (count: number): Array<[number, number]> => {
      const coords: Array<[number, number]> = [[0, 0]];
      let ring = 1;
      while (coords.length < count) {
        let q = -ring;
        let r = ring;
        for (let side = 0; side < 6 && coords.length < count; side++) {
          for (let step = 0; step < ring && coords.length < count; step++) {
            coords.push([q, r]);
            q += hexDirs[side][0];
            r += hexDirs[side][1];
          }
        }
        ring += 1;
      }
      return coords;
    };

    const hexCenters = hexSpiral(keys.length);
    const hexRadius = Math.max(150, 95 + Math.sqrt(Math.max(1, ...keys.map(k => (collapsedGroups.has(k) ? 1 : groupsMap.get(k)!.length)))) * 22);

    keys.forEach((key, gIdx) => {
      const members = groupsMap.get(key)!;
      const color = MODULE_PALETTE[gIdx % MODULE_PALETTE.length];
      const isCollapsed = collapsedGroups.has(key) && members.length > 0;
      const [q, r] = hexCenters[gIdx];
      const hubX = hexRadius * Math.sqrt(3) * (q + r / 2);
      const hubY = hexRadius * 1.5 * r;
      const hubId = `__cluster__:${key}`;
      const clusterR = isCollapsed ? 48 : Math.max(66, 28 * Math.sqrt(members.length) + 28);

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
      } else {
        const localCoords = hexSpiral(members.length + 1).slice(1);
        const cellStep = 26;
        members.forEach((node, idx) => {
          const [lq, lr] = localCoords[idx];
          const fx = hubX + cellStep * Math.sqrt(3) * (lq + lr / 2);
          const fy = hubY + cellStep * 1.5 * lr;
          positioned.push({ ...node, x: fx, y: fy, fx, fy, clusterKey: key, clusterColor: color });
          extraHubEdges.push({ source: hubId, target: node.id, type: 'CONTAINS', properties: {} });
        });
      }
    });
  } else {
    // Radial / Clustered / Orbit / Force base distribution
    const maxCount = Math.max(1, ...keys.map((k) => (collapsedGroups.has(k) ? 1 : groupsMap.get(k)!.length)));
    const clusterSpread = Math.sqrt(maxCount) * 32;
    const ringRadius =
      keys.length === 1
        ? 0
        : layout === 'Orbit'
          ? Math.max(220, keys.length * 40)
          : Math.max(250, (clusterSpread * 1.55) / Math.sin(Math.PI / Math.max(2, keys.length - 1)));

    const orbitRingNodes: Record<number, PositionedNode[]> = { 1: [], 2: [], 3: [] };

    keys.forEach((key, gIdx) => {
      const members = groupsMap.get(key)!;
      const color = MODULE_PALETTE[gIdx % MODULE_PALETTE.length];
      const isCollapsed = collapsedGroups.has(key) && members.length > 0;

      let hubX = 0;
      let hubY = 0;
      if ((layout === 'Clustered' || layout === 'Radial' || layout === 'Force') && keys.length > 2) {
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
        hubX = (layout === 'Orbit' ? 185 : ringRadius) * Math.cos(angle);
        hubY = (layout === 'Orbit' ? 185 : ringRadius) * Math.sin(angle);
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
        members.forEach((node) => {
          const t = node.type?.toUpperCase() ?? '';
          const tier = t === 'FILE' || t === 'CLASS' || t === 'INTERFACE' || t === 'SERVICE'
            ? 1
            : t === 'FUNCTION' || t === 'METHOD'
              ? 2
              : 3;
          const pNode: PositionedNode = { ...node, x: hubX, y: hubY, fx: hubX, fy: hubY, clusterKey: key, clusterColor: color };
          orbitRingNodes[tier].push(pNode);
          positioned.push(pNode);
          extraHubEdges.push({ source: hubId, target: node.id, type: 'CONTAINS', properties: {} });
        });
      } else if (layout === 'Radial') {
        const baseAngle = gIdx === 0 ? 0 : ((gIdx - 1) * 2 * Math.PI) / Math.max(1, keys.length - 1) - Math.PI / 2;
        members.forEach((node, idx) => {
          const ring = Math.floor(idx / 10);
          const span = gIdx === 0 ? Math.PI * 2 : Math.PI * 0.68;
          const countInRing = Math.min(10, members.length - ring * 10);
          const frac = countInRing <= 1 ? 0 : (idx % 10) / (countInRing - 1) - 0.5;
          const theta = baseAngle + frac * span;
          const r = 52 + ring * 38;
          const fx = hubX + r * Math.cos(theta);
          const fy = hubY + r * Math.sin(theta);
          positioned.push({ ...node, x: fx, y: fy, fx, fy, clusterKey: key, clusterColor: color });
          extraHubEdges.push({ source: hubId, target: node.id, type: 'CONTAINS', properties: {} });
        });
      } else {
        // Clustered / Force initial golden-angle spiral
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

    // Distribute Orbit concentric rings evenly around (0,0)
    if (layout === 'Orbit') {
      const radii: Record<number, number> = { 1: 315, 2: 445, 3: 565 };
      for (const tier of [1, 2, 3] as const) {
        const list = orbitRingNodes[tier];
        const r = radii[tier];
        list.forEach((n, idx) => {
          const theta = (idx * 2 * Math.PI) / Math.max(1, list.length) - Math.PI / 2;
          n.x = r * Math.cos(theta);
          n.y = r * Math.sin(theta);
          n.fx = n.x;
          n.fy = n.y;
        });
      }
    }

    // Force-directed settling pass (deterministic, bounded spatial repulsion + edge attraction)
    if (layout === 'Force' && positioned.length > 1 && positioned.length <= 2500) {
      const posById = new Map(positioned.map(n => [n.id, n]));
      const cell = 72;
      for (let iter = 0; iter < 24; iter++) {
        const grid = new Map<string, PositionedNode[]>();
        for (const n of positioned) {
          const gx = Math.floor((n.fx ?? 0) / cell);
          const gy = Math.floor((n.fy ?? 0) / cell);
          const k = `${gx},${gy}`;
          const b = grid.get(k);
          if (b) b.push(n);
          else grid.set(k, [n]);
        }
        for (const a of positioned) {
          const ax = a.fx ?? 0;
          const ay = a.fy ?? 0;
          const gx = Math.floor(ax / cell);
          const gy = Math.floor(ay / cell);
          let vx = -ax * 0.015;
          let vy = -ay * 0.015;
          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              for (const b of grid.get(`${gx + ox},${gy + oy}`) ?? []) {
                if (a === b) continue;
                const dx = ax - (b.fx ?? 0);
                const dy = ay - (b.fy ?? 0);
                const distSq = dx * dx + dy * dy + 1;
                if (distSq < cell * cell) {
                  const rep = (a.isClusterHub || b.isClusterHub ? 950 : 280) / distSq;
                  vx += dx * rep;
                  vy += dy * rep;
                }
              }
            }
          }
          if (!a.isPrimaryHub) {
            a.fx = ax + Math.max(-18, Math.min(18, vx));
            a.fy = ay + Math.max(-18, Math.min(18, vy));
          }
        }
        for (const e of filteredEdges) {
          const s = posById.get(e.source);
          const t = posById.get(e.target);
          if (!s || !t || s === t) continue;
          const dx = (t.fx ?? 0) - (s.fx ?? 0);
          const dy = (t.fy ?? 0) - (s.fy ?? 0);
          const pull = 0.025;
          if (!s.isPrimaryHub) { s.fx = (s.fx ?? 0) + dx * pull; s.fy = (s.fy ?? 0) + dy * pull; }
          if (!t.isPrimaryHub) { t.fx = (t.fx ?? 0) - dx * pull; t.fy = (t.fy ?? 0) - dy * pull; }
        }
      }
      for (const n of positioned) {
        n.x = n.fx;
        n.y = n.fy;
      }
    }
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

export interface FocusCameraTarget {
  x: number;
  y: number;
  z: number;
}

/**
 * Computes a smooth camera target (x, y, z) that fits and centers the bounding box
 * of a focused entity and its directly connected neighbors inside the usable viewport.
 */
export function computeSubgraphFocusCamera(
  points: Array<{ x: number; y: number; r?: number }>,
  viewportW: number,
  viewportH: number,
  options?: {
    padding?: number;
    minZoom?: number;
    maxZoom?: number;
    isolatedZoom?: number;
    rightInset?: number;
  }
): FocusCameraTarget {
  if (points.length === 0 || viewportW <= 0 || viewportH <= 0) {
    return { x: 0, y: 0, z: 1 };
  }
  const padding = options?.padding ?? 72;
  const minZoom = options?.minZoom ?? 0.45;
  const maxZoom = options?.maxZoom ?? 2.35;
  const isolatedZoom = Math.max(minZoom, Math.min(maxZoom, options?.isolatedZoom ?? 1.65));
  const rightInset = Math.max(0, Math.min(viewportW * 0.45, options?.rightInset ?? 0));

  const targetCenterX = (viewportW - rightInset) / 2;
  const targetCenterY = viewportH / 2;

  if (points.length === 1) {
    const pt = points[0];
    return {
      x: targetCenterX - viewportW / 2 - (pt.x - viewportW / 2) * isolatedZoom,
      y: targetCenterY - viewportH / 2 - (pt.y - viewportH / 2) * isolatedZoom,
      z: isolatedZoom,
    };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    const r = (pt.r ?? 12) + 18;
    if (pt.x - r < minX) minX = pt.x - r;
    if (pt.x + r > maxX) maxX = pt.x + r;
    if (pt.y - r < minY) minY = pt.y - r;
    if (pt.y + r > maxY) maxY = pt.y + r;
  }

  const spanX = Math.max(40, maxX - minX);
  const spanY = Math.max(40, maxY - minY);
  const usableW = Math.max(120, viewportW - rightInset - padding * 2);
  const usableH = Math.max(120, viewportH - padding * 2);

  const z = Math.max(minZoom, Math.min(maxZoom, Math.min(usableW / spanX, usableH / spanY)));
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  return {
    x: targetCenterX - viewportW / 2 - (midX - viewportW / 2) * z,
    y: targetCenterY - viewportH / 2 - (midY - viewportH / 2) * z,
    z,
  };
}
