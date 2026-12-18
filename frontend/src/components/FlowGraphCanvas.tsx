import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, forwardRef } from 'react';
import type { GraphEdge, GraphNode } from '../api';
import { edgePairKey, isInferredEdge } from '../graphLayout';
import type { GraphLayoutMode, PositionedNode } from '../graphLayout';
import { nodeColor } from '../nodeColors';

export interface FlowGraphHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  zoomReset: () => void;
  fit: () => void;
  focusNode: (id: string, zoom?: number) => void;
}

interface Props {
  nodes: PositionedNode[];
  edges: GraphEdge[];
  layout: GraphLayoutMode;
  motion: boolean;
  showLabels: boolean;
  selectedId: string | null;
  hoverId: string | null;
  impactIds: Set<string>;
  impactActive: boolean;
  tracedNodeIds: string[];
  tracedEdgeKeys: Set<string>;
  focusNeighborsMode: boolean;
  collapsedGroups: Set<string>;
  onSelectNode: (node: PositionedNode | null) => void;
  onHoverNode: (node: PositionedNode | null, screenPos: { x: number; y: number } | null) => void;
  onToggleCollapseGroup: (key: string) => void;
  onZoomChange: (pct: number) => void;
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
const COORDS: [number, number][] = [
  [0.49, 0.47],
  [0.184, 0.207],
  [0.787, 0.196],
  [0.174, 0.63],
  [0.806, 0.647],
  [0.437, 0.788],
  [0.517, 0.065],
];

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
    hoverId,
    impactIds,
    impactActive,
    tracedNodeIds,
    tracedEdgeKeys,
    focusNeighborsMode,
    collapsedGroups,
    onSelectNode,
    onHoverNode,
    onToggleCollapseGroup,
    onZoomChange,
  },
  ref
) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const labelsRef = useRef<HTMLDivElement>(null);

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
  });

  // Latest props ref for rAF loop
  const propsRef = useRef({
    nodes,
    edges,
    layout,
    motion,
    showLabels,
    selectedId,
    hoverId,
    impactIds,
    impactActive,
    tracedNodeIds,
    tracedEdgeKeys,
    focusNeighborsMode,
    onSelectNode,
    onHoverNode,
    onToggleCollapseGroup,
    onZoomChange,
  });
  useEffect(() => {
    propsRef.current = {
      nodes,
      edges,
      layout,
      motion,
      showLabels,
      selectedId,
      hoverId,
      impactIds,
      impactActive,
      tracedNodeIds,
      tracedEdgeKeys,
      focusNeighborsMode,
      onSelectNode,
      onHoverNode,
      onToggleCollapseGroup,
      onZoomChange,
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
    const top = mobile ? 120 : 84;
    const bottom = W < 1000 ? 120 : 96;
    const w = W;
    const h = Math.max(180, H - top - bottom);
    const radius = Math.min(w * 0.15, h * 0.25, 145);

    const counts = hubs.map(
      (hub) => Math.max(1, currentNodes.filter((n) => !n.isClusterHub && (n.clusterKey ?? n.type) === hub.clusterKey).length)
    );
    const counters = hubs.map(() => 0);

    const layoutIdx = currentLayout === 'Clustered' ? 0 : currentLayout === 'Orbit' ? 1 : 2;

    for (const n of currentNodes) {
      const gKey = n.clusterKey ?? n.type;
      const g = groupIndex.get(gKey) ?? 0;
      const isHub = Boolean(n.isClusterHub);
      const idx = isHub ? 0 : (counters[g] = (counters[g] ?? 0) + 1);
      const count = counts[g] || 1;
      const a = idx * 2.4 + g * 7;
      const dist = isHub ? 0 : radius * (g === 0 ? 1.06 : 0.9) * Math.sqrt(idx / count);

      let target: [number, number] = COORDS[g % COORDS.length];
      if (hubs.length !== 7 && layoutIdx === 0) {
        target =
          g === 0
            ? [0.5, 0.48]
            : [
                0.5 + 0.32 * Math.cos(((g - 1) * TAU) / Math.max(1, hubs.length - 1) - Math.PI / 2),
                0.48 + 0.36 * Math.sin(((g - 1) * TAU) / Math.max(1, hubs.length - 1) - Math.PI / 2),
              ];
      }
      if (layoutIdx === 1) {
        target = [
          0.5 + 0.348 * Math.cos((g * TAU) / Math.max(1, hubs.length) - 1.57),
          0.5 + 0.39 * Math.sin((g * TAU) / Math.max(1, hubs.length) - 1.57),
        ];
      }
      if (layoutIdx === 2) {
        target = [0.5, (g + 0.5) / Math.max(1, hubs.length)];
      }

      const dScaled = layoutIdx === 1 ? dist * 0.62 : layoutIdx === 2 ? 0 : dist;
      let tx = w * target[0] + dScaled * Math.cos(a);
      let ty = top + h * target[1] + dScaled * Math.sin(a);

      if (!isHub && layoutIdx !== 2) {
        tx = Math.max(20, Math.min(W - 20, tx));
        ty = Math.max(top - 8, Math.min(top + h + 16, ty));
      }
      if (layoutIdx === 2) {
        tx = isHub ? w * 0.09 : w * (0.15 + (0.8 * idx) / (count + 1));
      }

      const rootId = hubByGroup.get(gKey)?.id ?? n.id;
      const numericId = hashStr(n.id);
      const r = isHub ? (g === 0 ? 23 : 16) : 3.6 + rnd(numericId) * 3.4;

      let p = s.points.get(n.id);
      if (!p) {
        p = { x: W / 2, y: H / 2, tx, ty, vx: 0, vy: 0, dx: 0, dy: 0, r, root: rootId };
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

  const focusNode = useCallback((id: string, z = 1.65) => {
    const s = stateRef.current;
    const p = s.points.get(id);
    if (!p) return;
    s.goal = { x: (s.W / 2 - p.x) * z, y: (s.H / 2 - p.y) * z, z };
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
      const s = stateRef.current;
      const pr = propsRef.current;
      const paused = !pr.motion;

      if (!s.W || !s.H || t - s.stamp < 22 || (paused && !s.dirty)) return;
      s.stamp = t;
      s.dirty = false;
      if (!paused) s.clock += 0.016;

      // Smooth camera interpolation
      (['x', 'y', 'z'] as const).forEach((k) => {
        s.cam[k] += (s.goal[k] - s.cam[k]) * (paused ? 1 : 0.18);
        if (Math.abs(s.goal[k] - s.cam[k]) < 0.001) s.cam[k] = s.goal[k];
      });

      // Spring-damper physics + pairwise repulsion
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
        p.x += p.vx;
        p.y += p.vy;
      }

      if (!paused) {
        for (let i = 0; i < pr.nodes.length; i++) {
          const a = s.points.get(pr.nodes[i].id);
          if (!a) continue;
          for (let j = i + 1; j < pr.nodes.length; j++) {
            const b = s.points.get(pr.nodes[j].id);
            if (!b) continue;
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const m = a.r + b.r + 8;
            if (Math.abs(dx) > m || Math.abs(dy) > m) continue;
            const d = Math.sqrt(dx * dx + dy * dy) || 1;
            const f = (Math.max(0, m - d) * 0.055) / d;
            if (a.r < 12) {
              a.vx += dx * f;
              a.vy += dy * f;
            }
            if (b.r < 12) {
              b.vx -= dx * f;
              b.vy -= dy * f;
            }
          }
        }
      }

      // Clear & dot grid
      ctx.clearRect(0, 0, s.W, s.H);
      ctx.fillStyle = '#8697c030';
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

      // Ambient radial cluster glows
      for (const n of pr.nodes) {
        if (!n.isClusterHub) continue;
        const pt = pos.get(n.id);
        if (!pt) continue;
        const c = n.clusterColor ?? nodeColor(n.type);
        glow(pt[0], pt[1], Math.min(s.W * 0.24, 196) * Math.sqrt(s.cam.z), c);
      }

      const traceSet = new Set(pr.tracedNodeIds);
      const isTrace = pr.tracedNodeIds.length > 0;
      const isImpact = pr.impactActive;

      // Quadratic Bezier two-stop gradient edges + #e3f9ff particles
      for (const e of pr.edges) {
        const aId = typeof e.source === 'object' ? (e.source as GraphNode).id : e.source;
        const bId = typeof e.target === 'object' ? (e.target as GraphNode).id : e.target;
        const ptA = pos.get(aId);
        const ptB = pos.get(bId);
        const nodeA = nodeById.get(aId);
        const nodeB = nodeById.get(bId);
        if (!ptA || !ptB || !nodeA || !nodeB) continue;

        const [x, y] = ptA;
        const [u, v] = ptB;
        const main = Boolean(nodeA.isClusterHub && nodeB.isClusterHub);
        const bridge = (nodeA.clusterKey ?? nodeA.type) !== (nodeB.clusterKey ?? nodeB.type);
        const lit = active === aId || active === bId;
        const hit =
          pr.tracedEdgeKeys.has(edgePairKey(aId, bId)) ||
          (isImpact && pr.impactIds.has(aId) && pr.impactIds.has(bId));

        const colA = nodeA.clusterColor ?? nodeColor(nodeA.type);
        const colB = nodeB.clusterColor ?? nodeColor(nodeB.type);
        const c = hit ? '#ffdc8b' : colA;
        const idxSum = (nodeIndexById.get(aId) ?? 0) + (nodeIndexById.get(bId) ?? 0);
        const bend = (rnd(idxSum) - 0.5) * (main ? 0.54 : 0.28);
        const cx = (x + u) / 2 + (v - y) * bend;
        const cy = (y + v) / 2 - (u - x) * bend;
        const inf = isInferredEdge(e);

        ctx.globalAlpha = hit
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
                    : 0.28;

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

        if (!paused && (hit || lit || (e.type !== 'CONTAINS' && (main || (!inf && idxSum % 3 === 0))))) {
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

      // Glowing nodes + concentric halos + pulse rings
      for (const n of pr.nodes) {
        const pt = pos.get(n.id);
        const p = s.points.get(n.id);
        if (!pt || !p) continue;
        const [x, y] = pt;
        let r = p.r * Math.pow(s.cam.z, 0.38);
        const on = active === n.id;
        const em = traceSet.has(n.id) || (isImpact && pr.impactIds.has(n.id));
        const baseColor = n.clusterColor ?? nodeColor(n.type);
        const c = em ? '#ffbc67' : baseColor;
        if (on) r += 3;

        ctx.globalAlpha =
          (active != null && pr.focusNeighborsMode && !neighbors.has(n.id) && !em) ||
          ((isTrace || isImpact) && !em)
            ? 0.32
            : 1;

        if (n.isClusterHub || em || on) {
          glow(x, y, r * 3, c);
          arc(x, y, r + 5, c + '18', c + '75');
          arc(x, y, r + 10, null, c + '40');
          if (!paused && (on || em || n.isPrimaryHub)) {
            const phase = (s.clock * 0.53 + (n.isPrimaryHub ? 0 : 0.2)) % 1;
            const alphaHex = Math.round((1 - phase) * 132)
              .toString(16)
              .padStart(2, '0');
            arc(x, y, r + 9 + phase * 25, null, c + alphaHex, 1.3);
          }
        }

        const grad = ctx.createRadialGradient(x - r * 0.3, y - r * 0.36, 0, x, y, r);
        grad.addColorStop(0, n.isClusterHub ? '#ffffff' : c);
        grad.addColorStop(0.52, c);
        grad.addColorStop(1, c + '80');

        ctx.shadowColor = c;
        ctx.shadowBlur = n.isClusterHub ? 18 : 7;
        arc(x, y, r, grad, c + 'da', 1);
        ctx.shadowBlur = 0;
      }

      ctx.globalAlpha = 1;

      // Collision-avoidance positioning for floating #labels
      const labelsEl = labelsRef.current;
      if (labelsEl && pr.showLabels) {
        const used: [number, number, number][] = [];
        const children = [...labelsEl.children] as HTMLElement[];
        children.sort((a, b) => Number(b.dataset.node === active) - Number(a.dataset.node === active));

        for (const el of children) {
          const id = el.dataset.node;
          if (!id) continue;
          const pt = pos.get(id);
          const n = nodeById.get(id);
          const p = s.points.get(id);
          if (!pt || !n || !p) continue;
          let [x] = pt;
          const [, y] = pt;
          const bw = el.offsetWidth || 90;
          const bh = el.offsetHeight || 26;
          let cy = y + (!n.isClusterHub ? -28 : p.r * Math.pow(s.cam.z, 0.38) + 26);

          if (x > -10 && x < s.W + 10) {
            x = Math.max(bw / 2 + 4, Math.min(s.W - bw / 2 - 4, x));
          }
          for (let attempt = 0; attempt < 4 && used.some(([u, v, w]) => Math.abs(x - u) < (w + bw) / 2 + 2 && Math.abs(cy - v) < bh + 2); attempt++) {
            cy += !n.isClusterHub ? -bh - 3 : bh + 3;
          }
          used.push([x, cy, bw]);
          el.style.left = `${x}px`;
          el.style.top = `${cy}px`;
          el.style.transform = 'translate(-50%, -50%)';
          el.style.opacity =
            active != null && pr.focusNeighborsMode && !neighbors.has(id) && !traceSet.has(id) ? '0.54' : '1';
        }
      }

      const pct = Math.round(s.cam.z * 100);
      if (pct !== s.lastZoomPct) {
        s.lastZoomPct = pct;
        pr.onZoomChange(pct);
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

    const onUp = () => {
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
      if (!moved) {
        if (id != null) {
          const node = nodeById.get(id) ?? null;
          if (node) propsRef.current.onSelectNode(node);
        } else {
          propsRef.current.onSelectNode(null);
        }
      }
      s.dirty = true;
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

    return () => {
      field.removeEventListener('wheel', onWheel);
      field.removeEventListener('pointerdown', onDown);
      field.removeEventListener('pointermove', onMove);
      field.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onCancel);
    };
  }, [nodeById, placeNodes, zoomBy]);

  // Visible labels: cluster hubs + active/selected/traced child nodes
  const visibleLabels = useMemo(() => {
    if (!showLabels) return [];
    const activeSet = new Set<string>(tracedNodeIds);
    if (selectedId) activeSet.add(selectedId);
    if (hoverId) activeSet.add(hoverId);

    return nodes.filter((n) => n.isClusterHub || activeSet.has(n.id));
  }, [nodes, showLabels, selectedId, hoverId, tracedNodeIds]);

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
              onClick={() => onSelectNode(n)}
            >
              <code>&lt;/&gt;</code>
              <span>{n.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
});

export default FlowGraphCanvas;
