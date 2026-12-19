import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, forwardRef } from 'react';
import type { GraphEdge, GraphNode } from '../api';
import { computeSubgraphFocusCamera, edgePairKey, isInferredEdge } from '../graphLayout';
import type { GraphLayoutMode, PositionedNode } from '../graphLayout';
import { nodeColor } from '../nodeColors';
import { Icon } from './Icon';
import type { IconName } from './Icon';

export interface FlowGraphHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  fit: () => void;
  focusNode: (id: string, zoom?: number, neighborIds?: string[], rightInset?: number) => void;
  getCamera: () => { x: number; y: number; z: number };
  setCamera: (cam: { x: number; y: number; z: number }) => void;
}

interface Props {
  nodes: PositionedNode[];
  edges: GraphEdge[];
  layout: GraphLayoutMode;
  motion: boolean;
  showLabels: boolean;
  selectedId: string | null;
  multiSelectedIds?: Set<string>;
  hoverId: string | null;
  impactIds: Set<string>;
  impactActive: boolean;
  tracedNodeIds: string[];
  tracedEdgeKeys: Set<string>;
  focusNeighborsMode: boolean;
  collapsedGroups: Set<string>;
  nodeColorOverrides?: Record<string, string>;
  edgeColorOverrides?: Record<string, string>;
  dashedEdgeKeys?: Set<string>;
  nodeSizeScale?: number;
  edgeVisibility?: number;
  labelDensity?: number;
  repulsionStrength?: number;
  animSpeed?: number;
  showRelationships?: boolean;
  showDirectionalFlow?: boolean;
  showClusterBoundaries?: boolean;
  colorBy?: 'type' | 'module' | 'impact' | 'verification';
  onCameraChange?: (cam: { x: number; y: number; z: number }) => void;
  onSelectNode: (node: PositionedNode | null, additive?: boolean) => void;
  onDoubleClickNode?: (node: PositionedNode) => void;
  onContextMenuNode?: (node: PositionedNode | null, screenPos: { x: number; y: number }) => void;
  onHoverNode: (node: PositionedNode | null, screenPos: { x: number; y: number } | null) => void;
  onToggleCollapseGroup: (key: string) => void;
  onZoomChange: (pct: number) => void;
  onSemanticTierChange?: (tier: string) => void;
}

function entityIconName(type: string): IconName {
  const t = type?.toUpperCase() ?? '';
  if (t === 'REQUIREMENT') return 'traceability';
  if (t === 'TEST_FILE' || t === 'TEST_CASE' || t === 'TEST_CLASS') return 'tests';
  if (t === 'DOCUMENT' || t === 'SECTION') return 'document';
  if (t === 'SERVICE' || t === 'COMPONENT' || t === 'SYSTEM' || t === 'TECHNOLOGY') return 'service';
  if (t === 'CLASS' || t === 'INTERFACE') return 'class';
  if (t === 'FUNCTION' || t === 'METHOD') return 'function';
  return 'file';
}

interface PointState {
  x: number;
  y: number;
  tx: number;
  ty: number;
  vx: number;
  vy: number;
  dx: number;
  dy: number;
  r: number;
  root: string;
}

const TAU = Math.PI * 2;

function rnd(i: number): number {
  const v = Math.sin(i * 12.3 + 1.7) * 1623.23;
  return v - Math.floor(v);
}

function hashStr(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

const FlowGraphCanvas = forwardRef<FlowGraphHandle, Props>(function FlowGraphCanvas(
  {
    nodes,
    edges,
    layout,
    motion,
    showLabels,
    selectedId,
    multiSelectedIds,
    hoverId,
    impactIds,
    impactActive,
    tracedNodeIds,
    tracedEdgeKeys,
    focusNeighborsMode,
    collapsedGroups,
    nodeColorOverrides,
    edgeColorOverrides,
    dashedEdgeKeys,
    nodeSizeScale = 1,
    edgeVisibility = 1,
    labelDensity = 1,
    repulsionStrength = 1,
    animSpeed = 1,
    showRelationships = true,
    showDirectionalFlow = true,
    showClusterBoundaries = true,
    colorBy = 'module',
    onCameraChange,
    onSelectNode,
    onDoubleClickNode,
    onContextMenuNode,
    onHoverNode,
    onToggleCollapseGroup,
    onZoomChange,
    onSemanticTierChange,
  },
  ref
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);
  const [zoomTier, setZoomTier] = useState<'Modules' | 'Files' | 'Classes' | 'Functions'>('Modules');

  const stateRef = useRef({
    W: 0,
    H: 0,
    dpr: 1,
    points: new Map<string, PointState>(),
    cam: { x: 0, y: 0, z: 1 },
    goal: { x: 0, y: 0, z: 1 },
    clock: 0,
    stamp: 0,
    dirty: true,
    drag: null as null | {
      id: string | null;
      x: number;
      y: number;
      cam: { x: number; y: number; z: number };
      px: number;
      py: number;
      moved: boolean;
    },
    lastZoomPct: 100,
    lastTier: 'Modules',
    lastLayout: layout as GraphLayoutMode,
    layoutAnim: null as null | {
      startTime: number;
      duration: number;
      starts: Map<string, { x: number; y: number }>;
    },
  });

  // Latest props ref for rAF loop
  const propsRef = useRef({
    nodes,
    edges,
    layout,
    motion,
    showLabels,
    selectedId,
    multiSelectedIds,
    hoverId,
    impactIds,
    impactActive,
    tracedNodeIds,
    tracedEdgeKeys,
    focusNeighborsMode,
    collapsedGroups,
    nodeColorOverrides,
    edgeColorOverrides,
    dashedEdgeKeys,
    nodeSizeScale,
    edgeVisibility,
    labelDensity,
    repulsionStrength,
    animSpeed,
    showRelationships,
    showDirectionalFlow,
    showClusterBoundaries,
    colorBy,
    onCameraChange,
    onSelectNode,
    onDoubleClickNode,
    onContextMenuNode,
    onHoverNode,
    onToggleCollapseGroup,
    onZoomChange,
    onSemanticTierChange,
  });
  useEffect(() => {
    propsRef.current = {
      nodes,
      edges,
      layout,
      motion,
      showLabels,
      selectedId,
      multiSelectedIds,
      hoverId,
      impactIds,
      impactActive,
      tracedNodeIds,
      tracedEdgeKeys,
      focusNeighborsMode,
      collapsedGroups,
      nodeColorOverrides,
      edgeColorOverrides,
      dashedEdgeKeys,
      nodeSizeScale,
      edgeVisibility,
      labelDensity,
      repulsionStrength,
      animSpeed,
      showRelationships,
      showDirectionalFlow,
      showClusterBoundaries,
      colorBy,
      onCameraChange,
      onSelectNode,
      onDoubleClickNode,
      onContextMenuNode,
      onHoverNode,
      onToggleCollapseGroup,
      onZoomChange,
      onSemanticTierChange,
    };
    stateRef.current.dirty = true;
  });

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);
  const nodeIndexById = useMemo(() => new Map(nodes.map((n, i) => [n.id, i])), [nodes]);

  const placeNodes = useCallback(() => {
    const s = stateRef.current;
    const { W, H } = s;
    if (!W || !H) return;

    const currentNodes = propsRef.current.nodes;
    const currentLayout = propsRef.current.layout;
    const paused = !propsRef.current.motion;

    const hubs = currentNodes.filter((n) => n.isClusterHub);
    const hubByGroup = new Map<string, PositionedNode>();
    const groupIndex = new Map<string, number>();
    hubs.forEach((h, idx) => {
      const k = h.clusterKey ?? h.id;
      hubByGroup.set(k, h);
      groupIndex.set(k, idx);
    });

    const mobile = W < 610;
    const padX = mobile ? 36 : 74;
    const padTop = mobile ? 96 : 76;
    const padBot = W < 1000 ? 132 : 124;
    const availW = Math.max(220, W - padX * 2);
    const availH = Math.max(200, H - padTop - padBot);

    // Compute world bounds from graphLayout.ts fx/fy
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const n of currentNodes) {
      const wx = n.fx ?? n.x ?? 0;
      const wy = n.fy ?? n.y ?? 0;
      if (wx < minX) minX = wx;
      if (wx > maxX) maxX = wx;
      if (wy < minY) minY = wy;
      if (wy > maxY) maxY = wy;
    }
    const spanX = Math.max(120, maxX - minX);
    const spanY = Math.max(120, maxY - minY);
    const scale = Math.min(availW / spanX, availH / spanY);
    const cxWorld = (minX + maxX) / 2;
    const cyWorld = (minY + maxY) / 2;
    const cxCanvas = W / 2;
    const cyCanvas = padTop + availH / 2;

    const layoutChanged = s.lastLayout !== currentLayout;
    const starts = new Map<string, { x: number; y: number }>();
    if (layoutChanged && !paused) {
      for (const [id, pt] of s.points) {
        starts.set(id, { x: pt.x, y: pt.y });
      }
      s.layoutAnim = {
        startTime: performance.now(),
        duration: 850 / Math.max(0.25, propsRef.current.animSpeed),
        starts,
      };
    }
    s.lastLayout = currentLayout;

    for (const n of currentNodes) {
      const gKey = n.clusterKey ?? n.type;
      const g = groupIndex.get(gKey) ?? 0;
      const isHub = Boolean(n.isClusterHub);
      const wx = n.fx ?? n.x ?? 0;
      const wy = n.fy ?? n.y ?? 0;
      const tx = cxCanvas + (wx - cxWorld) * scale;
      const ty = cyCanvas + (wy - cyWorld) * scale;

      const rootId = hubByGroup.get(gKey)?.id ?? n.id;
      const numericId = hashStr(n.id);
      const r = isHub ? (g === 0 ? 20 : 14) : 3.6 + rnd(numericId) * 3.0;

      let p = s.points.get(n.id);
      if (!p) {
        p = { x: tx, y: ty, tx, ty, vx: 0, vy: 0, dx: 0, dy: 0, r, root: rootId };
        s.points.set(n.id, p);
      } else {
        p.tx = tx;
        p.ty = ty;
        p.r = r;
        p.root = rootId;
      }

      if (isHub) {
        p.tx += p.dx || 0;
        p.ty += p.dy || 0;
      }
      if (paused) {
        p.x = p.tx;
        p.y = p.ty;
      }
    }
    s.dirty = true;
  }, []);

  useEffect(() => {
    placeNodes();
  }, [nodes, layout, placeNodes]);

  const zoomBy = useCallback((factor: number, cx?: number, cy?: number) => {
    const s = stateRef.current;
    const x = cx ?? s.W / 2;
    const y = cy ?? s.H / 2;
    const z = Math.max(0.3, Math.min(4, s.goal.z * factor));
    const ratio = z / s.goal.z;
    s.goal = {
      z,
      x: s.goal.x * ratio + (1 - ratio) * (x - s.W / 2),
      y: s.goal.y * ratio + (1 - ratio) * (y - s.H / 2),
    };
    s.dirty = true;
  }, []);

  const focusNode = useCallback((id: string, z = 1.65, neighborIds?: string[], rightInset = 0) => {
    const s = stateRef.current;
    const p = s.points.get(id);
    if (!p) return;

    const directIds = new Set<string>(neighborIds ?? []);
    if (!neighborIds) {
      for (const e of propsRef.current.edges) {
        const src = typeof e.source === 'object' ? (e.source as GraphNode).id : e.source;
        const tgt = typeof e.target === 'object' ? (e.target as GraphNode).id : e.target;
        if (src === id && tgt !== id) directIds.add(tgt);
        else if (tgt === id && src !== id) directIds.add(src);
      }
    }

    const pts: Array<{ x: number; y: number; r?: number }> = [{ x: p.x, y: p.y, r: p.r }];
    for (const nid of directIds) {
      const np = s.points.get(nid);
      if (np) pts.push({ x: np.x, y: np.y, r: np.r });
    }

    s.goal = computeSubgraphFocusCamera(pts, s.W, s.H, {
      isolatedZoom: z,
      rightInset,
    });
    s.dirty = true;
  }, []);

  const fit = useCallback(() => {
    const s = stateRef.current;
    s.goal = { x: 0, y: 0, z: 1 };
    for (const p of s.points.values()) {
      p.dx = 0;
      p.dy = 0;
    }
    placeNodes();
  }, [placeNodes]);

  useImperativeHandle(
    ref,
    () => ({
      zoomIn: () => zoomBy(1.28),
      zoomOut: () => zoomBy(1 / 1.28),
      zoomReset: () => {
        const s = stateRef.current;
        s.goal = { x: 0, y: 0, z: 1 };
        s.dirty = true;
      },
      fit,
      focusNode,
      getCamera: () => ({ ...stateRef.current.cam }),
      setCamera: (cam: { x: number; y: number; z: number }) => {
        const s = stateRef.current;
        if (Math.abs(s.cam.x - cam.x) < 0.25 && Math.abs(s.cam.y - cam.y) < 0.25 && Math.abs(s.cam.z - cam.z) < 0.002) {
          return;
        }
        s.cam = { ...cam };
        s.goal = { ...cam };
        s.dirty = true;
      },
    }),
    [zoomBy, fit, focusNode]
  );

  // Resize observer
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const s = stateRef.current;
      s.W = rect.width;
      s.H = rect.height;
      s.dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = s.W * s.dpr;
      canvas.height = s.H * s.dpr;
      const ctx = canvas.getContext('2d');
      ctx?.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
      placeNodes();
    };

    resize();
    const obs = new ResizeObserver(resize);
    obs.observe(canvas);
    return () => obs.disconnect();
  }, [placeNodes]);

  // Main animation & physics loop (exact GraphTrace-Flow.zip engine)
  useEffect(() => {
    let rafId = 0;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const screen = (p: PointState): [number, number] => {
      const { W, H, cam } = stateRef.current;
      return [(p.x - W / 2) * cam.z + W / 2 + cam.x, (p.y - H / 2) * cam.z + H / 2 + cam.y];
    };

    const arc = (x: number, y: number, r: number, fill: string | CanvasGradient | null, stroke?: string | null, width = 1) => {
      ctx.beginPath();
      ctx.arc(x, y, r, 0, TAU);
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill();
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = width;
        ctx.stroke();
      }
    };

    const glow = (x: number, y: number, r: number, c: string) => {
      const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, c + '28');
      grad.addColorStop(1, c + '00');
      arc(x, y, r, grad);
    };

    const frame = (t: number) => {
      rafId = requestAnimationFrame(frame);
      if (typeof document !== 'undefined' && document.hidden) return;
      const s = stateRef.current;
      const pr = propsRef.current;
      const paused = !pr.motion;

      if (!s.W || !s.H || t - s.stamp < 22 || (paused && !s.dirty)) return;
      s.stamp = t;
      s.dirty = false;
      if (!paused) s.clock += 0.016 * pr.animSpeed;

      // Smooth camera interpolation
      const prevCamX = s.cam.x;
      const prevCamY = s.cam.y;
      const prevCamZ = s.cam.z;
      (['x', 'y', 'z'] as const).forEach((k) => {
        s.cam[k] += (s.goal[k] - s.cam[k]) * (paused ? 1 : 0.18);
        if (Math.abs(s.goal[k] - s.cam[k]) < 0.001) s.cam[k] = s.goal[k];
      });
      if (
        pr.onCameraChange
        && (Math.abs(s.cam.x - prevCamX) > 0.15 || Math.abs(s.cam.y - prevCamY) > 0.15 || Math.abs(s.cam.z - prevCamZ) > 0.001)
      ) {
        pr.onCameraChange({ ...s.cam });
      }

      // Smooth 850ms easeInOutCubic layout transition or spring-damper physics
      const anim = s.layoutAnim;
      if (anim && !paused) {
        const raw = Math.min(1, (performance.now() - anim.startTime) / anim.duration);
        const ease = raw < 0.5 ? 4 * raw * raw * raw : 1 - Math.pow(-2 * raw + 2, 3) / 2;
        for (const n of pr.nodes) {
          const p = s.points.get(n.id);
          if (!p || s.drag?.id === n.id) continue;
          const st = anim.starts.get(n.id);
          if (st) {
            p.x = st.x + (p.tx - st.x) * ease;
            p.y = st.y + (p.ty - st.y) * ease;
            p.vx = 0;
            p.vy = 0;
          } else {
            p.x = p.tx;
            p.y = p.ty;
          }
        }
        if (raw >= 1) s.layoutAnim = null;
      } else {
        for (const n of pr.nodes) {
          const p = s.points.get(n.id);
          if (!p) continue;
          if (s.drag?.id === n.id) continue;
          const root = s.points.get(p.root) ?? p;
          const tx = p.tx + (!n.isClusterHub ? root.x - root.tx + (root.dx || 0) : 0);
          const ty = p.ty + (!n.isClusterHub ? root.y - root.ty + (root.dy || 0) : 0);
          if (paused) {
            p.x = tx;
            p.y = ty;
            continue;
          }
          p.vx = 0.79 * (p.vx + 0.054 * (tx - p.x));
          p.vy = 0.79 * (p.vy + 0.054 * (ty - p.y));
          if (Math.abs(tx - p.x) < 0.15 && Math.abs(ty - p.y) < 0.15 && Math.abs(p.vx) < 0.15 && Math.abs(p.vy) < 0.15) {
            p.x = tx;
            p.y = ty;
            p.vx = 0;
            p.vy = 0;
          } else {
            p.x += p.vx;
            p.y += p.vy;
          }
        }
      }

      // Spatial-hash repulsion (disabled during layoutAnim for crisp easing)
      if (!paused && !s.layoutAnim) {
        const cell = 38;
        const grid = new Map<string, PointState[]>();
        for (let i = 0; i < pr.nodes.length; i++) {
          const p = s.points.get(pr.nodes[i].id);
          if (!p) continue;
          const key = `${Math.floor(p.x / cell)},${Math.floor(p.y / cell)}`;
          const bucket = grid.get(key);
          if (bucket) bucket.push(p);
          else grid.set(key, [p]);
        }
        for (const a of s.points.values()) {
          const cx = Math.floor(a.x / cell);
          const cy = Math.floor(a.y / cell);
          for (let ox = -1; ox <= 1; ox++) {
            for (let oy = -1; oy <= 1; oy++) {
              const neighbors = grid.get(`${cx + ox},${cy + oy}`);
              if (!neighbors) continue;
              for (const b of neighbors) {
                if (a === b) continue;
                const dx = a.x - b.x;
                const dy = a.y - b.y;
                const m = a.r + b.r + 8;
                if (Math.abs(dx) > m || Math.abs(dy) > m) continue;
                const d = Math.sqrt(dx * dx + dy * dy) || 1;
                const f = ((Math.max(0, m - d) * 0.055) / d) * pr.repulsionStrength;
                if (a.r < 12) {
                  a.vx += dx * f;
                  a.vy += dy * f;
                }
              }
            }
          }
        }
      }

      // Clear & atmospheric technical grid
      ctx.clearRect(0, 0, s.W, s.H);
      const activeTheme = typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined;
      const isAlpine = activeTheme === 'alpine';
      const isChatGpt = activeTheme === 'chatgpt';
      if (isAlpine || isChatGpt) {
        ctx.strokeStyle = isChatGpt ? 'rgba(255, 255, 255, 0.035)' : 'rgba(185, 208, 227, 0.045)';
        ctx.lineWidth = 1;
        const step = 48;
        ctx.beginPath();
        for (let x = ((s.cam.x % step) + step) % step; x < s.W; x += step) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, s.H);
        }
        for (let y = ((s.cam.y % step) + step) % step; y < s.H; y += step) {
          ctx.moveTo(0, y);
          ctx.lineTo(s.W, y);
        }
        ctx.stroke();
      }
      ctx.fillStyle = isChatGpt ? 'rgba(255, 255, 255, 0.09)' : isAlpine ? 'rgba(183, 213, 236, 0.14)' : '#8697c030';
      for (let x = ((s.cam.x % 24) + 24) % 24; x < s.W; x += 24) {
        for (let y = ((s.cam.y % 24) + 24) % 24; y < s.H; y += 24) {
          ctx.fillRect(x, y, 1.1, 1.1);
        }
      }

      const active = pr.hoverId ?? pr.selectedId;
      const neighbors = new Set<string>(active ? [active] : []);
      if (active) {
        for (const e of pr.edges) {
          const src = typeof e.source === 'object' ? (e.source as GraphNode).id : e.source;
          const tgt = typeof e.target === 'object' ? (e.target as GraphNode).id : e.target;
          if (src === active) neighbors.add(tgt);
          if (tgt === active) neighbors.add(src);
        }
      }

      const pos = new Map<string, [number, number]>();
      for (const n of pr.nodes) {
        const p = s.points.get(n.id);
        if (p) pos.set(n.id, screen(p));
      }

      // Orbit layout concentric guide rings
      if (pr.layout === 'Orbit') {
        const cx = s.W / 2 + s.cam.x;
        const cy = (s.H * 0.5) + s.cam.y;
        const maxR = Math.min(s.W, s.H) * 0.42 * s.cam.z;
        ctx.save();
        ctx.strokeStyle = isChatGpt ? 'rgba(255, 255, 255, 0.14)' : isAlpine ? 'rgba(183, 213, 236, 0.18)' : 'rgba(45, 223, 193, 0.12)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 6]);
        for (const frac of [0.34, 0.56, 0.78, 0.98]) {
          ctx.beginPath();
          ctx.arc(cx, cy, maxR * frac, 0, TAU);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Ambient radial cluster glows (non-Alpine only) + translucent cluster boundaries for expanded clusters
      for (const n of pr.nodes) {
        if (!n.isClusterHub) continue;
        const pt = pos.get(n.id);
        if (!pt) continue;
        const c = n.clusterColor ?? nodeColor(n.type);
        const glowR = Math.min(s.W * 0.22, 185) * Math.sqrt(s.cam.z);
        if (!isAlpine && !isChatGpt) glow(pt[0], pt[1], glowR, c);
        if (pr.showClusterBoundaries && n.clusterKey && !pr.collapsedGroups.has(n.clusterKey)) {
          ctx.save();
          ctx.beginPath();
          ctx.arc(pt[0], pt[1], glowR * 0.72, 0, TAU);
          ctx.fillStyle = c + '08';
          ctx.fill();
          ctx.setLineDash([4, 6]);
          ctx.strokeStyle = c + '28';
          ctx.lineWidth = 1;
          ctx.stroke();
          ctx.restore();
        }
      }

      const traceSet = new Set(pr.tracedNodeIds);
      const isTrace = pr.tracedNodeIds.length > 0;
      const isImpact = pr.impactActive;

      // Quadratic Bezier two-stop gradient edges + directional particles
      if (pr.showRelationships) for (const e of pr.edges) {
        const aId = typeof e.source === 'object' ? (e.source as GraphNode).id : e.source;
        const bId = typeof e.target === 'object' ? (e.target as GraphNode).id : e.target;
        const ptA = pos.get(aId);
        const ptB = pos.get(bId);
        const nodeA = nodeById.get(aId);
        const nodeB = nodeById.get(bId);
        if (!ptA || !ptB || !nodeA || !nodeB) continue;

        const [x, y] = ptA;
        const [u, v] = ptB;
        // Viewport culling for edges completely outside visible bounds
        if (
          (x < -60 && u < -60) ||
          (x > s.W + 60 && u > s.W + 60) ||
          (y < -60 && v < -60) ||
          (y > s.H + 60 && v > s.H + 60)
        ) {
          continue;
        }
        const main = Boolean(nodeA.isClusterHub && nodeB.isClusterHub);
        const bridge = (nodeA.clusterKey ?? nodeA.type) !== (nodeB.clusterKey ?? nodeB.type);
        const lit = active === aId || active === bId;
        const hit =
          pr.tracedEdgeKeys.has(edgePairKey(aId, bId)) ||
          (isImpact && pr.impactIds.has(aId) && pr.impactIds.has(bId));

        const colA = pr.nodeColorOverrides?.[aId] ?? (isChatGpt ? '#737373' : isAlpine ? '#718BA2' : (nodeA.clusterColor ?? nodeColor(nodeA.type)));
        const colB = pr.nodeColorOverrides?.[bId] ?? (isChatGpt ? '#D4D4D4' : isAlpine ? '#B9D0E3' : (nodeB.clusterColor ?? nodeColor(nodeB.type)));
        const edgeOverride = pr.edgeColorOverrides?.[edgePairKey(aId, bId)];
        const c = edgeOverride ?? (hit ? (isChatGpt ? '#FFFFFF' : '#FF9857') : colA);
        const idxSum = (nodeIndexById.get(aId) ?? 0) + (nodeIndexById.get(bId) ?? 0);
        const bend = (rnd(idxSum) - 0.5) * (main ? 0.54 : 0.28);
        const cx = (x + u) / 2 + (v - y) * bend;
        const cy = (y + v) / 2 - (u - x) * bend;
        const inf = isInferredEdge(e) || Boolean(pr.dashedEdgeKeys?.has(edgePairKey(aId, bId)));

        ctx.globalAlpha = (hit
          ? 0.98
          : lit
            ? 0.9
            : (active != null && pr.focusNeighborsMode) || isTrace || isImpact
              ? 0.1
              : e.type === 'CONTAINS'
                ? 0.14
                : main
                  ? 0.72
                  : bridge
                    ? 0.45
                    : 0.28) * pr.edgeVisibility;

        const grad = ctx.createLinearGradient(x, y, u, v);
        grad.addColorStop(0, c);
        grad.addColorStop(1, hit ? c : colB);

        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(cx, cy, u, v);
        ctx.strokeStyle = grad;
        ctx.lineWidth = hit ? 2.8 : main || lit ? 1.65 : 1;
        ctx.setLineDash(inf ? [4, 5] : []);
        ctx.stroke();
        ctx.setLineDash([]);

        // Directional arrowhead for semantic/highlighted edges
        if (e.type !== 'CONTAINS' && (hit || lit || main || s.cam.z >= 0.85)) {
          const tEnd = 0.86;
          const hEnd = 1 - tEnd;
          const ax = hEnd * hEnd * x + 2 * hEnd * tEnd * cx + tEnd * tEnd * u;
          const ay = hEnd * hEnd * y + 2 * hEnd * tEnd * cy + tEnd * tEnd * v;
          const tx = 2 * hEnd * (cx - x) + 2 * tEnd * (u - cx);
          const ty = 2 * hEnd * (cy - y) + 2 * tEnd * (v - cy);
          const ang = Math.atan2(ty, tx);
          const aLen = hit ? 7 : 5;
          ctx.beginPath();
          ctx.moveTo(ax, ay);
          ctx.lineTo(ax - aLen * Math.cos(ang - 0.45), ay - aLen * Math.sin(ang - 0.45));
          ctx.lineTo(ax - aLen * Math.cos(ang + 0.45), ay - aLen * Math.sin(ang + 0.45));
          ctx.closePath();
          ctx.fillStyle = hit ? '#ffdc8b' : colB;
          ctx.fill();
        }

        if (pr.showDirectionalFlow && !paused && (hit || lit || (e.type !== 'CONTAINS' && (main || (!inf && idxSum % 3 === 0))))) {
          const f = (s.clock * (hit ? 0.66 : 0.22) + rnd(idxSum)) % 1;
          const h = 1 - f;
          arc(
            h * h * x + 2 * h * f * cx + f * f * u,
            h * h * y + 2 * h * f * cy + f * f * v,
            hit ? 3 : main || lit ? 2.15 : 1.2,
            '#e3f9ff'
          );
        }
      }

      ctx.globalAlpha = 1;

      // Glowing nodes + concentric halos + pulse rings (with viewport culling)
      for (const n of pr.nodes) {
        const pt = pos.get(n.id);
        const p = s.points.get(n.id);
        if (!pt || !p) continue;
        const [x, y] = pt;
        if (x < -48 || x > s.W + 48 || y < -48 || y > s.H + 48) continue;
        let r = p.r * Math.pow(s.cam.z, 0.38) * pr.nodeSizeScale;
        const on = active === n.id || Boolean(pr.multiSelectedIds?.has(n.id));
        const em = traceSet.has(n.id) || (isImpact && pr.impactIds.has(n.id));
        const semanticColor =
          pr.colorBy === 'type'
            ? nodeColor(n.type)
            : pr.colorBy === 'impact'
              ? (pr.impactIds.has(n.id) ? '#F5B84B' : '#475569')
              : pr.colorBy === 'verification'
                ? (n.properties?.verified === false || n.properties?.inferred === true ? '#F5B84B' : '#36E5A7')
                : (n.clusterColor ?? nodeColor(n.type));
        const baseColor = pr.nodeColorOverrides?.[n.id] ?? semanticColor;
        const c = pr.nodeColorOverrides?.[n.id] ? baseColor : (em || on ? '#FF9857' : baseColor);
        if (on) r += 3;

        ctx.globalAlpha =
          (active != null && pr.focusNeighborsMode && !neighbors.has(n.id) && !em) ||
          ((isTrace || isImpact) && !em)
            ? 0.26
            : 1;

        if (em || on) {
          glow(x, y, r * 2.5, c);
          arc(x, y, r + 5, c + '18', c + '88');
          if (!paused) {
            const phase = (s.clock * 0.53) % 1;
            const alphaHex = Math.round((1 - phase) * 120)
              .toString(16)
              .padStart(2, '0');
            arc(x, y, r + 7 + phase * 20, null, c + alphaHex, 1.3);
          }
        } else if (n.isClusterHub) {
          const isCollapsed = Boolean(n.clusterKey && pr.collapsedGroups.has(n.clusterKey));
          arc(
            x,
            y,
            r + 4,
            isChatGpt ? 'rgba(255, 255, 255, 0.06)' : isAlpine ? 'rgba(185, 208, 227, 0.08)' : c + '14',
            isChatGpt ? 'rgba(255, 255, 255, 0.32)' : isAlpine ? 'rgba(185, 208, 227, 0.35)' : c + '65'
          );
          // Living Cluster: subtle boundary + representative satellite entities for collapsed modules
          if (isCollapsed && (n.collapsedCount ?? 0) > 1) {
            const satCount = Math.min(5, n.collapsedCount ?? 0);
            const orbitR = r + 15;
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, orbitR + 6, 0, TAU);
            ctx.setLineDash([2, 4]);
            ctx.strokeStyle = isChatGpt ? 'rgba(255, 255, 255, 0.18)' : isAlpine ? 'rgba(185, 208, 227, 0.22)' : c + '35';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.setLineDash([]);
            for (let si = 0; si < satCount; si += 1) {
              const ang = (si * TAU) / satCount - Math.PI / 2 + (paused ? 0 : s.clock * 0.12);
              const sx = x + orbitR * Math.cos(ang);
              const sy = y + orbitR * Math.sin(ang);
              ctx.beginPath();
              ctx.moveTo(x, y);
              ctx.lineTo(sx, sy);
              ctx.strokeStyle = isChatGpt ? 'rgba(255, 255, 255, 0.15)' : isAlpine ? 'rgba(185, 208, 227, 0.18)' : c + '28';
              ctx.stroke();
              ctx.beginPath();
              ctx.arc(sx, sy, 2.3, 0, TAU);
              ctx.fillStyle = isChatGpt ? '#D4D4D4' : isAlpine ? '#B9D0E3' : c;
              ctx.fill();
            }
            ctx.restore();
          }
        }

        const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.36, 0, x, y, r);
        grad.addColorStop(0, n.isClusterHub ? '#ffffff' : c);
        grad.addColorStop(0.52, c);
        grad.addColorStop(1, c + '80');

        ctx.shadowColor = c;
        ctx.shadowBlur = n.isClusterHub ? 10 : 4;
        arc(x, y, r, grad, c + 'da', 1);
        ctx.shadowBlur = 0;
      }

      ctx.globalAlpha = 1;

      // Collision-avoidance positioning for floating #labels
      const labelsEl = labelsRef.current;
      if (labelsEl && pr.showLabels) {
        const used: [number, number, number][] = [];
        const children = [...labelsEl.children] as HTMLElement[];
        const priorityOf = (el: HTMLElement) => {
          const id = el.dataset.node;
          if (id === pr.selectedId || id === pr.hoverId) return 3;
          if (id && neighbors.has(id)) return 2;
          if (id && nodeById.get(id)?.isClusterHub) return 1;
          return 0;
        };
        children.sort((a, b) => priorityOf(b) - priorityOf(a));

        for (const el of children) {
          const id = el.dataset.node;
          if (!id) continue;
          const pt = pos.get(id);
          const n = nodeById.get(id);
          const p = s.points.get(id);
          if (!pt || !n || !p) continue;
          let [x] = pt;
          const [, y] = pt;
          const isAlwaysVisible = id === pr.selectedId || id === pr.hoverId;

          if (!isAlwaysVisible && (x < -40 || x > s.W + 40 || y < -40 || y > s.H + 40)) {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
            continue;
          }

          const bw = el.offsetWidth || 90;
          const bh = el.offsetHeight || 26;
          const minX = bw / 2 + 6;
          const maxX = Math.max(minX, s.W - bw / 2 - 6);
          const minY = bh / 2 + 6;
          const maxY = Math.max(minY, s.H - bh / 2 - 6);
          x = Math.max(minX, Math.min(maxX, x));

          const baseOffset = !n.isClusterHub
            ? -(p.r * Math.pow(s.cam.z, 0.35) + 18)
            : p.r * Math.pow(s.cam.z, 0.38) + 22;
          let cy = y + baseOffset;
          if (cy < minY) cy = y + Math.abs(baseOffset);
          cy = Math.max(minY, Math.min(maxY, cy));

          const pad = Math.max(2, Math.round(4 + (1 - pr.labelDensity) * 28));
          const overlaps = (tx: number, ty: number, pPad: number) =>
            used.some(([u, v, w]) => Math.abs(tx - u) < (w + bw) / 2 + pPad && Math.abs(ty - v) < bh + pPad);

          if (!isAlwaysVisible && !n.isClusterHub && pr.labelDensity < 0.95 && overlaps(x, cy, pad)) {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
            continue;
          }

          for (let attempt = 1; attempt <= 4 && overlaps(x, cy, 4); attempt++) {
            const dir = attempt % 2 === 1 ? -1 : 1;
            const step = Math.ceil(attempt / 2) * (bh + 4);
            cy = Math.max(minY, Math.min(maxY, y + baseOffset + dir * step));
          }

          if (!isAlwaysVisible && !n.isClusterHub && overlaps(x, cy, 2)) {
            el.style.opacity = '0';
            el.style.pointerEvents = 'none';
            continue;
          }

          used.push([x, cy, bw]);
          el.style.left = `${x}px`;
          el.style.top = `${cy}px`;
          el.style.transform = 'translate(-50%, -50%)';
          el.style.zIndex = isAlwaysVisible ? '12' : n.isClusterHub ? '6' : '4';
          el.style.pointerEvents = 'auto';
          el.style.opacity = isAlwaysVisible
            ? '1'
            : active != null && pr.focusNeighborsMode && !neighbors.has(id) && !traceSet.has(id)
              ? '0.45'
              : '1';
        }
      }

      const pct = Math.round(s.cam.z * 100);
      if (pct !== s.lastZoomPct) {
        s.lastZoomPct = pct;
        pr.onZoomChange(pct);
      }
      const tier =
        s.cam.z < 0.75
          ? 'Modules'
          : s.cam.z < 1.25
            ? 'Files'
            : s.cam.z < 1.85
              ? 'Classes'
              : 'Functions';
      if (tier !== s.lastTier) {
        s.lastTier = tier;
        setZoomTier(tier);
        pr.onSemanticTierChange?.(tier);
      }

      // Render compact interactive minimap
      const mm = minimapRef.current;
      const mctx = mm?.getContext('2d');
      if (mm && mctx && s.W > 0 && s.H > 0) {
        const mw = mm.width;
        const mh = mm.height;
        mctx.clearRect(0, 0, mw, mh);
        let minX = 0;
        let maxX = s.W;
        let minY = 0;
        let maxY = s.H;
        for (const p of s.points.values()) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        const spanX = Math.max(1, maxX - minX + 40);
        const spanY = Math.max(1, maxY - minY + 40);
        const scale = Math.min((mw - 8) / spanX, (mh - 8) / spanY);
        const ox = (mw - spanX * scale) / 2 - (minX - 20) * scale;
        const oy = (mh - spanY * scale) / 2 - (minY - 20) * scale;

        for (const n of pr.nodes) {
          const p = s.points.get(n.id);
          if (!p) continue;
          mctx.beginPath();
          mctx.arc(p.x * scale + ox, p.y * scale + oy, n.isClusterHub ? 2.8 : 1.3, 0, TAU);
          mctx.fillStyle = n.clusterColor ?? nodeColor(n.type);
          mctx.fill();
        }

        // Viewport rectangle in world coords
        const vx0 = ((0 - s.W / 2 - s.cam.x) / s.cam.z + s.W / 2) * scale + ox;
        const vy0 = ((0 - s.H / 2 - s.cam.y) / s.cam.z + s.H / 2) * scale + oy;
        const vw = (s.W / s.cam.z) * scale;
        const vh = (s.H / s.cam.z) * scale;
        mctx.strokeStyle = '#60A5FA';
        mctx.lineWidth = 1;
        mctx.strokeRect(vx0, vy0, vw, vh);
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [nodeById, nodeIndexById]);

  // Pointer interactions: wheel zoom, pan, node/hub drag, click, hover
  useEffect(() => {
    const field = wrapRef.current;
    const canvas = canvasRef.current;
    if (!field || !canvas) return;

    const screen = (p: PointState): [number, number] => {
      const { W, H, cam } = stateRef.current;
      return [(p.x - W / 2) * cam.z + W / 2 + cam.x, (p.y - H / 2) * cam.z + H / 2 + cam.y];
    };

    const pick = (e: PointerEvent): string | null => {
      const targetEl = e.target as HTMLElement | null;
      const lbl = targetEl?.closest<HTMLElement>('[data-node]');
      if (lbl?.dataset.node) return lbl.dataset.node;

      const r = canvas.getBoundingClientRect();
      const s = stateRef.current;
      let best: string | null = null;
      let d = 1e9;
      for (const n of propsRef.current.nodes) {
        const p = s.points.get(n.id);
        if (!p) continue;
        const [x, y] = screen(p);
        const dist = Math.hypot(x + r.left - e.clientX, y + r.top - e.clientY);
        if (dist < Math.max(12, p.r * Math.pow(s.cam.z, 0.38) + 6) && dist < d) {
          d = dist;
          best = n.id;
        }
      }
      return best;
    };

    const onWheel = (e: WheelEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (targetEl !== canvas && !targetEl?.closest('[data-node]')) return;
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomBy(Math.exp(-e.deltaY * 0.0017), e.clientX - r.left, e.clientY - r.top);
    };

    const onDown = (e: PointerEvent) => {
      const targetEl = e.target as HTMLElement | null;
      if (targetEl !== canvas && !targetEl?.closest('[data-node]')) return;
      const s = stateRef.current;
      if (s.drag) return;
      const id = pick(e);
      const p = id ? s.points.get(id) : undefined;
      s.drag = {
        id,
        x: e.clientX,
        y: e.clientY,
        cam: { ...s.cam },
        px: p?.x ?? 0,
        py: p?.y ?? 0,
        moved: false,
      };
      canvas.setPointerCapture(e.pointerId);
      propsRef.current.onHoverNode(null, null);
    };

    const onMove = (e: PointerEvent) => {
      const s = stateRef.current;
      if (s.drag) {
        const dx = e.clientX - s.drag.x;
        const dy = e.clientY - s.drag.y;
        s.dirty = true;
        if (Math.hypot(dx, dy) > 4) s.drag.moved = true;
        if (s.drag.id === null) {
          s.cam = { ...s.drag.cam, x: s.drag.cam.x + dx, y: s.drag.cam.y + dy };
          s.goal = { ...s.cam };
        } else {
          const p = s.points.get(s.drag.id);
          if (p) {
            p.x = s.drag.px + dx / s.cam.z;
            p.y = s.drag.py + dy / s.cam.z;
            p.vx = 0;
            p.vy = 0;
          }
        }
        return;
      }

      const targetEl = e.target as HTMLElement | null;
      if (targetEl !== canvas && !targetEl?.closest('[data-node]')) {
        propsRef.current.onHoverNode(null, null);
        return;
      }

      const id = pick(e);
      canvas.style.cursor = id == null ? 'grab' : 'pointer';
      s.dirty = true;
      if (id == null) {
        propsRef.current.onHoverNode(null, null);
        return;
      }
      const node = nodeById.get(id) ?? null;
      const r = canvas.getBoundingClientRect();
      propsRef.current.onHoverNode(node, { x: e.clientX - r.left, y: e.clientY - r.top });
    };

    const onUp = (e: PointerEvent) => {
      const s = stateRef.current;
      if (!s.drag) return;
      const { id, moved } = s.drag;
      s.drag = null;
      if (moved && id != null) {
        const node = nodeById.get(id);
        const p = s.points.get(id);
        if (node?.isClusterHub && p) {
          p.dx = (p.dx || 0) + p.x - p.tx;
          p.dy = (p.dy || 0) + p.y - p.ty;
          placeNodes();
        }
      }
      if (!moved && e.button === 0) {
        if (id != null) {
          const node = nodeById.get(id) ?? null;
          if (node) propsRef.current.onSelectNode(node, e.shiftKey || e.metaKey || e.ctrlKey);
        } else {
          propsRef.current.onSelectNode(null, false);
        }
      }
      s.dirty = true;
    };

    const onDblClick = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      const s = stateRef.current;
      let best: string | null = null;
      let d = 1e9;
      for (const n of propsRef.current.nodes) {
        const p = s.points.get(n.id);
        if (!p) continue;
        const [x, y] = screen(p);
        const dist = Math.hypot(x + r.left - e.clientX, y + r.top - e.clientY);
        if (dist < Math.max(14, p.r * Math.pow(s.cam.z, 0.38) + 8) && dist < d) {
          d = dist;
          best = n.id;
        }
      }
      if (best) {
        const node = nodeById.get(best);
        if (node) propsRef.current.onDoubleClickNode?.(node);
      }
    };

    const onContextMenu = (e: MouseEvent) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      const s = stateRef.current;
      let best: string | null = null;
      let d = 1e9;
      for (const n of propsRef.current.nodes) {
        const p = s.points.get(n.id);
        if (!p) continue;
        const [x, y] = screen(p);
        const dist = Math.hypot(x + r.left - e.clientX, y + r.top - e.clientY);
        if (dist < Math.max(14, p.r * Math.pow(s.cam.z, 0.38) + 8) && dist < d) {
          d = dist;
          best = n.id;
        }
      }
      const node = best ? nodeById.get(best) ?? null : null;
      propsRef.current.onContextMenuNode?.(node, { x: e.clientX - r.left, y: e.clientY - r.top });
    };

    const onLeave = () => propsRef.current.onHoverNode(null, null);
    const onCancel = () => {
      stateRef.current.drag = null;
    };

    field.addEventListener('wheel', onWheel, { passive: false });
    field.addEventListener('pointerdown', onDown);
    field.addEventListener('pointermove', onMove);
    field.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onCancel);
    canvas.addEventListener('dblclick', onDblClick);
    field.addEventListener('contextmenu', onContextMenu);

    return () => {
      field.removeEventListener('wheel', onWheel);
      field.removeEventListener('pointerdown', onDown);
      field.removeEventListener('pointermove', onMove);
      field.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
      canvas.removeEventListener('dblclick', onDblClick);
      field.removeEventListener('contextmenu', onContextMenu);
    };
  }, [nodeById, placeNodes, zoomBy]);

  // Visible labels: cluster hubs + active/selected/traced/neighbor nodes + semantic zoom tier nodes
  const visibleLabels = useMemo(() => {
    if (!showLabels) return [];
    const activeSet = new Set<string>(tracedNodeIds);
    if (selectedId) activeSet.add(selectedId);
    if (hoverId) activeSet.add(hoverId);
    const focusAnchor = hoverId ?? selectedId;
    if (focusAnchor && focusNeighborsMode) {
      for (const e of edges) {
        const src = typeof e.source === 'object' ? (e.source as GraphNode).id : e.source;
        const tgt = typeof e.target === 'object' ? (e.target as GraphNode).id : e.target;
        if (src === focusAnchor) activeSet.add(tgt);
        else if (tgt === focusAnchor) activeSet.add(src);
      }
    }

    const tierTypes = new Set<string>();
    if (zoomTier === 'Files' || zoomTier === 'Classes' || zoomTier === 'Functions') {
      tierTypes.add('FILE');
      tierTypes.add('TEST_FILE');
      tierTypes.add('REQUIREMENT');
      tierTypes.add('SERVICE');
    }
    if (zoomTier === 'Classes' || zoomTier === 'Functions') {
      tierTypes.add('CLASS');
      tierTypes.add('API_ENDPOINT');
      tierTypes.add('SECTION');
    }
    if (zoomTier === 'Functions') {
      tierTypes.add('METHOD');
      tierTypes.add('FUNCTION');
      tierTypes.add('TEST_CASE');
      tierTypes.add('DOCUMENT');
    }

    let tierCount = 0;
    return nodes.filter((n) => {
      if (n.isClusterHub || activeSet.has(n.id)) return true;
      if (tierTypes.has(n.type.toUpperCase()) && tierCount < 36) {
        tierCount += 1;
        return true;
      }
      return false;
    });
  }, [nodes, edges, showLabels, selectedId, hoverId, tracedNodeIds, focusNeighborsMode, zoomTier]);

  useEffect(() => {
    stateRef.current.dirty = true;
  }, [visibleLabels]);

  return (
    <div ref={wrapRef} className="flow-canvas-host">
      <canvas ref={canvasRef} className="flow-canvas-el" />
      <div ref={labelsRef} className="v2-labels-layer">
        {visibleLabels.map((n) => {
          const color = n.clusterColor ?? nodeColor(n.type);
          if (n.isClusterHub && n.clusterKey) {
            const isCollapsed = collapsedGroups.has(n.clusterKey);
            const count = Number(n.properties?.count ?? 0);
            return (
              <button
                key={n.id}
                type="button"
                data-node={n.id}
                className={`v2-cluster-pill ${isCollapsed ? 'collapsed' : ''}`}
                style={{ '--c': color, opacity: 1 } as React.CSSProperties}
                onClick={() => onToggleCollapseGroup(n.clusterKey!)}
                title={isCollapsed ? `Expand ${n.name} (${count})` : `Collapse ${n.name} (${count})`}
              >
                <span className="v2-dot" style={{ background: color }} />
                <span className="v2-pill-name">{n.name}</span>
                <em className="v2-pill-count">{isCollapsed ? `+${count}` : count}</em>
              </button>
            );
          }
          return (
            <button
              key={n.id}
              type="button"
              data-node={n.id}
              className="v2-node-pill"
              style={{ opacity: 1, pointerEvents: 'auto', cursor: 'pointer' }}
              onClick={(e) => onSelectNode(n, e.shiftKey || e.metaKey || e.ctrlKey)}
            >
              <Icon name={entityIconName(n.type)} size={12} />
              <span>{n.name}</span>
            </button>
          );
        })}
      </div>
      <canvas
        ref={minimapRef}
        width={138}
        height={88}
        className="v2-minimap"
        aria-label="Graph minimap"
        title="Click to pan viewport"
        onClick={(e) => {
          const mm = minimapRef.current;
          const s = stateRef.current;
          if (!mm || !s.W || !s.H) return;
          const rect = mm.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          let minX = 0, maxX = s.W, minY = 0, maxY = s.H;
          for (const p of s.points.values()) {
            if (p.x < minX) minX = p.x;
            if (p.x > maxX) maxX = p.x;
            if (p.y < minY) minY = p.y;
            if (p.y > maxY) maxY = p.y;
          }
          const spanX = Math.max(1, maxX - minX + 40);
          const spanY = Math.max(1, maxY - minY + 40);
          const scale = Math.min((mm.width - 8) / spanX, (mm.height - 8) / spanY);
          const ox = (mm.width - spanX * scale) / 2 - (minX - 20) * scale;
          const oy = (mm.height - spanY * scale) / 2 - (minY - 20) * scale;
          const wx = (mx - ox) / scale;
          const wy = (my - oy) / scale;
          s.goal = { ...s.goal, x: (s.W / 2 - wx) * s.goal.z, y: (s.H / 2 - wy) * s.goal.z };
          s.dirty = true;
        }}
      />
    </div>
  );
});

export default FlowGraphCanvas;
