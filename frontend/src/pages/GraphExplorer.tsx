import { canvasTheme as palette } from '../canvasTheme';
import { Icon } from '../components/Icon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import ForceGraph2D from 'react-force-graph-2d';
import { api } from '../api';
import type { GraphNode, GraphEdge, GraphView } from '../api';
import { nodeColor, nodeSize } from '../nodeColors';
import RelationshipMap from '../components/RelationshipMap';
import { incident } from '../relationships';
import './GraphExplorer.css';
import NodeCard from '../components/NodeCard';
import {
  computeGraphLayout,
  computeImpactSet,
  edgePairKey,
  findShortestPath,
  formatTypeLabel,
  isInferredEdge,
} from '../graphLayout';
import type { ClusterHub, GraphLayoutMode, PositionedNode } from '../graphLayout';

const GOLD = '#fbbf24';

export default function GraphExplorer() {
  const { projectId } = useParams();
  const [params] = useSearchParams();
  return <ProjectGraph key={projectId + '?' + params.toString()} />;
}

function ProjectGraph() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [fullGraph, setFullGraph] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const focusedId = searchParams.get('nodeId');
  const [mapMode, setMapMode] = useState(Boolean(focusedId));
  const [graphData, setGraphData] = useState<GraphView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const viewport = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const host = viewport.current;
    if (!host) return;
    const observer = new ResizeObserver(([{ contentRect }]) => {
      setSize({ width: contentRect.width, height: contentRect.height });
    });
    observer.observe(host);
    return () => observer.disconnect();
  }, [mapMode, error, attempt]);

  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [hoverNode, setHoverNode] = useState<GraphNode | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [search, setSearch] = useState('');
  const [projectMatches, setProjectMatches] = useState<GraphNode[]>([]);
  const [searchError, setSearchError] = useState('');

  const [activeTypes, setActiveTypes] = useState<Set<string>>(new Set());
  const [collapsedTypes, setCollapsedTypes] = useState<Set<string>>(new Set());
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);

  const [isPhysicsPaused, setIsPhysicsPaused] = useState(false);
  const [focusNeighborsMode, setFocusNeighborsMode] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [feedOpen, setFeedOpen] = useState(() => window.innerWidth >= 1100);
  const [zoomPct, setZoomPct] = useState(100);

  // Impact & Path Trace state
  const [impactNodeId, setImpactNodeId] = useState<string | null>(null);
  const [pathStartId, setPathStartId] = useState<string | null>(null);
  const [pathEndId, setPathEndId] = useState<string | null>(null);
  const [pathStepIdx, setPathStepIdx] = useState(0);
  const [isPathPlaying, setIsPathPlaying] = useState(false);

  const [layout, setLayout] = useState<GraphLayoutMode>('Clustered');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [motion, setMotion] = useState(!reduced);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fgRef = useRef<any>(null);
  const labelsLayerRef = useRef<HTMLDivElement>(null);

  // Focus mode body class + 'F' shortcut
  useEffect(() => {
    document.body.classList.toggle('graph-focus-mode', focusMode);
    return () => {
      document.body.classList.remove('graph-focus-mode');
    };
  }, [focusMode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (e.key === 'f' || e.key === 'F') {
        setFocusMode((v) => !v);
      } else if (e.key === 'Escape') {
        setFiltersOpen(false);
        if (pathStartId && !pathEndId) setPathStartId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pathStartId, pathEndId]);

  function focus(id: string) {
    if (id === focusedId) {
      setSelectedNode(graphData?.nodes.find((n) => n.id === id) ?? null);
      if (fullGraph) {
        setLoading(true);
        setFullGraph(false);
      }
      setMapMode(true);
    } else {
      setSearchParams({ nodeId: id });
    }
  }

  useEffect(() => {
    if (!projectId || !search.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api.searchEntities(projectId, search, controller.signal)
        .then((result) => {
          if (!controller.signal.aborted) setProjectMatches(result.entities);
        })
        .catch(() => {
          if (!controller.signal.aborted) setSearchError('Project search could not load.');
        });
    }, 200);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [projectId, search]);

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    const controller = new AbortController();
    const nodeType = searchParams.get('nodeType');

    const request = fullGraph
      ? api.getGraph(projectId, nodeType ? { nodeTypes: [nodeType] } : undefined)
      : api.graphPreview(projectId, focusedId ? undefined : (nodeType ?? undefined), focusedId ?? undefined, controller.signal);

    request
      .then((data) => {
        if (!active) return;
        setGraphData(data);
        setActiveTypes(new Set(data.nodes.map((n) => n.type)));
        setSelectedNode(data.nodes.find((node) => node.id === focusedId) ?? null);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [projectId, searchParams, fullGraph, focusedId, attempt]);

  // Derived: filtered + laid out graph
  const { nodes, links, edges, hubs } = useMemo(() => {
    if (!graphData) return { nodes: [] as PositionedNode[], links: [] as GraphEdge[], edges: [] as GraphEdge[], hubs: [] as ClusterHub[] };

    const searchLower = search.trim().toLowerCase();
    const filtered = graphData.nodes.filter(
      (n) =>
        activeTypes.has(n.type) &&
        (!searchLower ||
          n.name.toLowerCase().includes(searchLower) ||
          String(n.properties?.path ?? '').toLowerCase().includes(searchLower) ||
          String(n.properties?.reference ?? '').toLowerCase().includes(searchLower))
    );
    const filteredIds = new Set(filtered.map((n) => n.id));
    const filteredLinks = graphData.relationships.filter(
      (e) =>
        filteredIds.has(e.source) &&
        filteredIds.has(e.target) &&
        (!verifiedOnly || !isInferredEdge(e))
    );

    const laidOut = computeGraphLayout(filtered, filteredLinks, layout, collapsedTypes);
    return {
      nodes: laidOut.nodes,
      edges: laidOut.edges,
      links: laidOut.edges.map((edge) => ({ ...edge })) as GraphEdge[],
      hubs: laidOut.hubs,
    };
  }, [graphData, activeTypes, search, layout, collapsedTypes, verifiedOnly]);

  const scene = useMemo(() => ({ nodes, links }), [nodes, links]);

  const nodeDegree = useMemo(() => {
    const deg = new Map<string, number>();
    for (const e of edges) {
      deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
      deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
    }
    return deg;
  }, [edges]);

  // Impact set
  const impactIds = useMemo(() => {
    if (!impactNodeId) return new Set<string>();
    return computeImpactSet(impactNodeId, edges, 2);
  }, [impactNodeId, edges]);

  // Traced shortest path
  const tracedPath = useMemo(() => {
    if (!pathStartId || !pathEndId) return null;
    return findShortestPath(pathStartId, pathEndId, edges);
  }, [pathStartId, pathEndId, edges]);

  const tracedNodeSet = useMemo(() => new Set(tracedPath?.nodeIds ?? []), [tracedPath]);

  // Playback timer for Path Trace Dock
  useEffect(() => {
    if (!isPathPlaying || !tracedPath?.nodeIds.length) return;
    const timer = window.setInterval(() => {
      setPathStepIdx((prev) => (prev + 1) % tracedPath.nodeIds.length);
    }, 1400);
    return () => window.clearInterval(timer);
  }, [isPathPlaying, tracedPath]);

  // Center camera on active path step
  const activePathNodeId = tracedPath?.nodeIds[pathStepIdx] ?? null;
  useEffect(() => {
    if (!activePathNodeId) return;
    const fgNode = nodes.find((n) => n.id === activePathNodeId);
    if (fgNode?.x !== undefined && fgNode?.y !== undefined && fgRef.current?.centerAt) {
      fgRef.current.centerAt(fgNode.x, fgNode.y, reduced ? 0 : 280);
    }
  }, [activePathNodeId, nodes, reduced]);

  const fitView = useCallback(() => {
    const graph = fgRef.current;
    const bounds = graph?.getGraphBbox();
    if (!bounds) return;
    const { x, y } = bounds;
    const duration = reduced ? 0 : 260;
    const dx = Math.max(40, x[1] - x[0]);
    const dy = Math.max(40, y[1] - y[0]);
    const scale = Math.min(2.6, (size.width - 140) / dx, (size.height - 140) / dy);
    graph.centerAt((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, duration);
    graph.zoom(Math.max(0.1, scale), duration);
  }, [size, reduced]);

  const didInitialFitRef = useRef(false);
  useEffect(() => {
    didInitialFitRef.current = false;
  }, [projectId, layout, fullGraph]);

  useEffect(() => {
    if (loading || mapMode || !size.width || !nodes.length) return;
    const frame = requestAnimationFrame(fitView);
    const timer = window.setTimeout(() => {
      if (!didInitialFitRef.current) {
        fitView();
        didInitialFitRef.current = true;
      }
    }, 180);
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(timer);
    };
  }, [nodes.length, layout, size.width, mapMode, loading, fitView]);

  // Highlight neighborhood on hover or selection
  const highlightedIds = useMemo(() => {
    if (impactNodeId) return impactIds;
    if (tracedPath) return tracedNodeSet;
    const focal = hoverNode || selectedNode;
    if (!focal) return new Set<string>();

    const ids = new Set<string>([focal.id]);
    for (const e of edges) {
      if (e.source === focal.id) ids.add(e.target);
      if (e.target === focal.id) ids.add(e.source);
    }
    return ids;
  }, [impactNodeId, impactIds, tracedPath, tracedNodeSet, selectedNode, hoverNode, edges]);

  const focalId = (hoverNode ?? selectedNode)?.id;
  const hasActiveFocus = Boolean(impactNodeId || tracedPath || hoverNode || (selectedNode && focusNeighborsMode));

  const focusCameraOnNode = useCallback(
    (id: string, zoomLevel = 2.0) => {
      const fgNode = nodes.find((n) => n.id === id);
      if (fgNode?.x !== undefined && fgNode?.y !== undefined && fgRef.current?.centerAt) {
        fgRef.current.centerAt(fgNode.x, fgNode.y, reduced ? 0 : 240);
        fgRef.current.zoom(zoomLevel, reduced ? 0 : 240);
      }
    },
    [nodes, reduced]
  );

  const handleNodeClick = useCallback(
    (node: PositionedNode) => {
      if (node.isClusterHub && node.clusterType) {
        setCollapsedTypes((prev) => {
          const next = new Set(prev);
          if (next.has(node.clusterType!)) next.delete(node.clusterType!);
          else next.add(node.clusterType!);
          return next;
        });
        return;
      }

      // If waiting for second node in Path Trace mode
      if (pathStartId && !pathEndId && node.id !== pathStartId) {
        setPathEndId(node.id);
        setPathStepIdx(0);
        setIsPathPlaying(false);
        return;
      }

      const match = graphData?.nodes.find((n) => n.id === node.id);
      setSelectedNode(match ?? null);
      if (node.x !== undefined && node.y !== undefined) {
        fgRef.current?.centerAt(node.x, node.y, reduced ? 0 : 240);
        fgRef.current?.zoom(Math.max(1.55, fgRef.current.zoom()), reduced ? 0 : 240);
      }
    },
    [graphData, pathStartId, pathEndId, reduced]
  );

  const handleNodeClickById = useCallback(
    (id: string) => {
      const match = graphData?.nodes.find((n) => n.id === id);
      setSelectedNode(match ?? null);
      focusCameraOnNode(id, 2.05);
    },
    [graphData, focusCameraOnNode]
  );

  const allTypes = useMemo(() => {
    if (!graphData) return [];
    return Array.from(new Set(graphData.nodes.map((n) => n.type))).sort();
  }, [graphData]);

  function toggleType(type: string) {
    if (selectedNode?.type === type) setSelectedNode(null);
    setActiveTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }

  function toggleCollapseType(type: string) {
    setCollapsedTypes((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }

  const handleZoomIn = () => {
    if (fgRef.current?.zoom) fgRef.current.zoom(fgRef.current.zoom() * 1.28, reduced ? 0 : 180);
  };
  const handleZoomOut = () => {
    if (fgRef.current?.zoom) fgRef.current.zoom(fgRef.current.zoom() / 1.28, reduced ? 0 : 180);
  };
  const handleZoomReset = () => {
    if (fgRef.current?.zoom) fgRef.current.zoom(1, reduced ? 0 : 200);
  };
  const handleTogglePhysics = () => {
    setMotion((v) => !v);
    if (fgRef.current?.pauseAnimation && fgRef.current?.resumeAnimation) {
      if (isPhysicsPaused) fgRef.current.resumeAnimation();
      else fgRef.current.pauseAnimation();
      setIsPhysicsPaused(!isPhysicsPaused);
    }
  };

  // Sync floating HTML pill positions on every canvas frame without React re-renders
  const syncOverlayPositions = useCallback(() => {
    const graph = fgRef.current;
    const layer = labelsLayerRef.current;
    if (!graph || !layer) return;

    const currentZoom = graph.zoom?.();
    if (typeof currentZoom === 'number') {
      const pct = Math.round(currentZoom * 100);
      setZoomPct((prev) => (prev !== pct ? pct : prev));
    }

    const pills = layer.querySelectorAll<HTMLElement>('[data-gx][data-gy]');
    pills.forEach((el) => {
      const gx = Number(el.dataset.gx);
      const gy = Number(el.dataset.gy);
      const pt = graph.graph2ScreenCoords(gx, gy);
      if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
        el.style.transform = `translate3d(${pt.x}px, ${pt.y}px, 0) translate(-50%, -50%)`;
        el.style.opacity = '1';
      }
    });

    if (hoverNode) {
      const fgNode = nodes.find((n) => n.id === hoverNode.id);
      if (fgNode?.x !== undefined && fgNode?.y !== undefined) {
        const pt = graph.graph2ScreenCoords(fgNode.x, fgNode.y);
        if (pt) setHoverPos({ x: pt.x, y: pt.y });
      }
    }
  }, [hoverNode, nodes]);

  // Custom V2 Node Canvas Renderer
  const paintNode = useCallback(
    (node: PositionedNode, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const { x = 0, y = 0, type } = node;
      const isCluster = Boolean(node.isClusterHub);
      const baseRadius = isCluster
        ? Math.max(14, 15 / Math.sqrt(Math.max(0.4, globalScale)))
        : Math.max(nodeSize(type) * 1.15, 3.8 / globalScale);

      const isSelected = selectedNode?.id === node.id || activePathNodeId === node.id;
      const isHovered = hoverNode?.id === node.id;
      const isImpacted = impactNodeId ? impactIds.has(node.id) : false;
      const isPathNode = tracedNodeSet.has(node.id);
      const isHighlighted = highlightedIds.has(node.id);
      const dim = hasActiveFocus && !isHighlighted;

      ctx.save();
      ctx.globalAlpha = dim ? 0.14 : 1;

      const color = nodeColor(type);
      const isHubType = isCluster || ['SYSTEM', 'PROJECT', 'COMPONENT', 'SERVICE', 'REQUIREMENT'].includes(type.toUpperCase());

      // Warm gold ring for selected / impacted / path nodes
      if (isSelected || isImpacted || isPathNode || isHovered) {
        const ringColor = isSelected || isImpacted || isPathNode ? GOLD : color;
        ctx.beginPath();
        ctx.arc(x, y, baseRadius + 6 / Math.max(0.6, globalScale), 0, 2 * Math.PI);
        ctx.fillStyle = `${ringColor}28`;
        ctx.fill();
        ctx.lineWidth = 1.6 / Math.max(0.5, globalScale);
        ctx.strokeStyle = ringColor;
        ctx.stroke();

        if (isSelected || isImpacted) {
          ctx.beginPath();
          ctx.arc(x, y, baseRadius + 10 / Math.max(0.6, globalScale), 0, 2 * Math.PI);
          ctx.lineWidth = 0.9 / Math.max(0.5, globalScale);
          ctx.strokeStyle = `${GOLD}66`;
          ctx.stroke();
        }
      } else if (isHubType) {
        // Subtle concentric halo around key hub nodes
        ctx.beginPath();
        ctx.arc(x, y, baseRadius + 4.5, 0, 2 * Math.PI);
        ctx.fillStyle = `${color}1e`;
        ctx.fill();
        ctx.lineWidth = 0.8 / Math.max(0.5, globalScale);
        ctx.strokeStyle = `${color}55`;
        ctx.stroke();
      }

      // Glowing sphere fill
      const grad = ctx.createRadialGradient(
        x - baseRadius * 0.28,
        y - baseRadius * 0.28,
        baseRadius * 0.1,
        x,
        y,
        baseRadius
      );
      grad.addColorStop(0, '#ffffffcc');
      grad.addColorStop(0.35, color);
      grad.addColorStop(1, color);

      ctx.beginPath();
      ctx.arc(x, y, baseRadius, 0, 2 * Math.PI);
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.lineWidth = 1 / Math.max(0.6, globalScale);
      ctx.strokeStyle = isSelected ? GOLD : '#070a11';
      ctx.stroke();

      ctx.restore();
    },
    [
      selectedNode,
      activePathNodeId,
      hoverNode,
      impactNodeId,
      impactIds,
      tracedNodeSet,
      highlightedIds,
      hasActiveFocus,
    ]
  );

  // Floating HTML pills for active/selected/path file nodes
  const activeNodePills = useMemo(() => {
    if (!showLabels) return [];
    const seen = new Set<string>();
    const list: PositionedNode[] = [];
    for (const n of nodes) {
      if (n.isClusterHub) continue;
      if (
        n.id === selectedNode?.id ||
        n.id === hoverNode?.id ||
        tracedNodeSet.has(n.id)
      ) {
        if (!seen.has(n.id)) {
          seen.add(n.id);
          list.push(n);
        }
      }
    }
    return list;
  }, [nodes, selectedNode, hoverNode, tracedNodeSet, showLabels]);

  if (error) {
    return (
      <div className="graph-message" role="alert">
        {error}
        <button
          className="btn btn-secondary"
          onClick={() => {
            setError('');
            setLoading(true);
            setAttempt((v) => v + 1);
          }}
        >
          Retry
        </button>
        {searchParams.size > 0 && (
          <button className="btn btn-secondary" onClick={() => setSearchParams({})}>
            Back to overview
          </button>
        )}
      </div>
    );
  }

  if (!loading && mapMode && graphData && selectedNode && projectId) {
    return (
      <RelationshipMap
        key={selectedNode.id}
        project={projectId}
        data={graphData}
        node={selectedNode}
        onSelect={focus}
        overview={() => setSearchParams({})}
        canvas={() => {
          setMapMode(false);
          setSelectedNode(null);
          setSearch('');
          setHoverNode(null);
          setIsPhysicsPaused(false);
        }}
      />
    );
  }

  return (
    <div className="graph-observatory v2-graph">
      {/* Top Floating Header Chrome */}
      <div className="floating-toolbar v2-topbar">
        <div className="toolbar-group">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => navigate(`/projects/${projectId}`)}
            style={{ color: 'var(--text-primary)', fontWeight: 600 }}
          >
            ← Overview
          </button>
          <div className="v2-title-block">
            <span className="v2-title">Knowledge graph</span>
            <span className="v2-count">
              {nodes.length} nodes · {links.length} edges
              {graphData?.truncated && ' · preview'}
            </span>
          </div>

          <button
            className={`btn btn-sm ${feedOpen ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={feedOpen}
            onClick={() => setFeedOpen((v) => !v)}
            title="Toggle left entity feed and trace summary"
          >
            Feed
          </button>

          <button
            className={`btn btn-sm ${focusNeighborsMode ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={focusNeighborsMode}
            onClick={() => setFocusNeighborsMode(!focusNeighborsMode)}
            title="Dim nodes not directly connected to the selected entity"
          >
            Neighbor Focus
          </button>

          <button
            className="btn btn-sm btn-secondary"
            onClick={() => {
              setError('');
              setLoading(true);
              setFullGraph(!fullGraph);
              setIsPhysicsPaused(false);
              setHoverNode(null);
            }}
          >
            {fullGraph ? 'Show preview' : 'Load full graph'}
          </button>
        </div>

        <div className="toolbar-group" style={{ position: 'relative' }}>
          {/* Search */}
          <div className="search-input-wrapper">
            <span className="search-icon-inside">
              <Icon name="search" size={16} />
            </span>
            <input
              type="text"
              className="search-input"
              onKeyDown={(event) => {
                if (event.key === 'Escape') setSearch('');
              }}
              aria-label="Search graph entities"
              placeholder="Search graph entities…"
              value={search}
              maxLength={200}
              onChange={(e) => {
                setSelectedNode(null);
                setSearch(e.target.value);
                setProjectMatches([]);
                setSearchError('');
              }}
            />
            {search && (
              <button
                aria-label="Clear search"
                onClick={() => setSearch('')}
                style={{
                  position: 'absolute',
                  right: 12,
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                }}
              >
                ✕
              </button>
            )}
          </div>

          {/* Layout Selector */}
          <select
            aria-label="Graph layout"
            className="v2-layout-select"
            value={layout}
            onChange={(e) => setLayout(e.target.value as GraphLayoutMode)}
          >
            <option value="Clustered">Layout: Clustered</option>
            <option value="Orbit">Layout: Orbit</option>
            <option value="Layers">Layout: Layers</option>
          </select>

          {/* Filters Popover Trigger */}
          <button
            className={`btn btn-sm ${filtersOpen || verifiedOnly || activeTypes.size < allTypes.length ? 'btn-primary' : 'btn-secondary'}`}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            Filters
          </button>

          {/* Focus Mode Toggle */}
          <button
            className={`btn btn-sm ${focusMode ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={focusMode}
            onClick={() => setFocusMode((v) => !v)}
            title="Toggle full-bleed Focus mode (F)"
          >
            {focusMode ? 'Exit focus' : 'Focus (F)'}
          </button>

          {/* Filters Popover */}
          {filtersOpen && (
            <div className="v2-filters-popover" role="dialog" aria-label="Graph filters">
              <div className="v2-pop-head">
                <strong>Visible entity groups</strong>
                <button
                  type="button"
                  className="v2-link-btn"
                  onClick={() => {
                    setActiveTypes(new Set(allTypes));
                    setCollapsedTypes(new Set());
                    setVerifiedOnly(false);
                    setSearch('');
                  }}
                >
                  Reset filters
                </button>
              </div>
              <label className="v2-pop-check v2-pop-verified">
                <input
                  type="checkbox"
                  checked={verifiedOnly}
                  onChange={(e) => setVerifiedOnly(e.target.checked)}
                />
                <span>Verified links only (hide inferred)</span>
              </label>
              <div className="v2-pop-grid">
                {allTypes.map((type) => (
                  <label key={type} className="v2-pop-check">
                    <input
                      type="checkbox"
                      checked={activeTypes.has(type)}
                      onChange={() => toggleType(type)}
                    />
                    <span className="v2-dot" style={{ background: nodeColor(type) }} />
                    <span>{formatTypeLabel(type)}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {!!search.trim() && (!!projectMatches.length || !!searchError) && (
            <details open className="graph-results">
              <summary>Project matches ({projectMatches.length})</summary>
              {searchError && <p role="alert">{searchError}</p>}
              <ul>
                {projectMatches.map((node) => (
                  <li key={node.id}>
                    <button
                      type="button"
                      onClick={() => {
                        setSearch('');
                        focus(node.id);
                      }}
                    >
                      {node.type} · {String(node.properties.reference ?? node.name)}
                    </button>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>

      {/* Mode Banners (Impact / Picking Path Target) */}
      {(impactNodeId || (pathStartId && !pathEndId)) && (
        <div className="v2-mode-banner" role="status">
          {impactNodeId ? (
            <>
              <span>
                <strong>Potential impact</strong> · {impactIds.size} entities within 2 hops
              </span>
              <button className="btn btn-sm btn-secondary" onClick={() => setImpactNodeId(null)}>
                End analysis
              </button>
            </>
          ) : (
            <>
              <span>
                <strong>Path trace</strong> · Click any target node on the graph to trace shortest path
              </span>
              <button className="btn btn-sm btn-secondary" onClick={() => setPathStartId(null)}>
                Cancel
              </button>
            </>
          )}
        </div>
      )}

      {/* Loading overlay */}
      {loading && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--shade)',
            zIndex: 15,
            gap: 12,
          }}
        >
          <div className="spinner" /> Loading graph dataset…
        </div>
      )}

      <div className="graph-workspace">
        {feedOpen && (
          <aside className="spatial-feed" aria-label="Entity feed and trace summary">
            <div className="spatial-card">
              <div className="spatial-card-head">
                <strong>Entities</strong>
                <span className="spatial-badge">{nodes.length}</span>
              </div>
              <div className="spatial-feed-list">
                {nodes.slice(0, 60).map((n) => {
                  const isActive = selectedNode?.id === n.id;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      className={`spatial-feed-row ${isActive ? 'active' : ''}`}
                      onClick={() => handleNodeClick(n)}
                    >
                      <span className="v2-dot" style={{ background: nodeColor(n.type) }} />
                      <span className="spatial-row-name">{n.name}</span>
                      <span className="spatial-row-meta">{formatTypeLabel(n.type)}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="spatial-kpi-pair">
              <div className="spatial-kpi-card">
                <span>Active nodes</span>
                <strong>{nodes.length}</strong>
              </div>
              <div className="spatial-kpi-card">
                <span>Graph links</span>
                <strong>{links.length}</strong>
              </div>
            </div>

            {selectedNode && (
              <div className="spatial-card spatial-detail-card">
                <div className="spatial-card-head">
                  <strong>Selected trace</strong>
                  <span className="spatial-badge">{nodeDegree.get(selectedNode.id) ?? 0} links</span>
                </div>
                <div className="spatial-timeline">
                  <div className="spatial-tl-item">
                    <i className="tl-dot origin" />
                    <div>
                      <span>{formatTypeLabel(selectedNode.type)}</span>
                      <strong>{selectedNode.name}</strong>
                    </div>
                  </div>
                  <div className="spatial-tl-item">
                    <i className="tl-dot target" />
                    <div>
                      <span>Connected neighbors</span>
                      <strong>
                        {edges.filter((e) => e.source === selectedNode.id || e.target === selectedNode.id).length} entities
                      </strong>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </aside>
        )}

        <div
          className="graph-viewport v2-canvas-wrap"
          ref={viewport}
          role="region"
          aria-label="Knowledge graph. Search for an entity to explore its connections using the keyboard."
        >
          {!loading && !nodes.length && (
            <div className="graph-message" role="status">
              {graphData?.nodes.length ? 'No entities match the current filters.' : 'No entities in this view.'}
              {!!graphData?.nodes.length && (
                <button
                  className="btn btn-secondary"
                  onClick={() => {
                    setSearch('');
                    setActiveTypes(new Set(allTypes));
                    setVerifiedOnly(false);
                  }}
                >
                  Reset filters
                </button>
              )}
            </div>
          )}

          {!loading && !!size.width && !!nodes.length && (
            <ForceGraph2D
              width={size.width}
              height={size.height}
              ref={fgRef}
              linkDirectionalArrowLength={4}
              linkDirectionalArrowRelPos={0.8}
              linkLabel={(link) => link.type}
              onBackgroundClick={() => {
                setSelectedNode(null);
                setFiltersOpen(false);
              }}
              graphData={scene}
              linkCurvature={0.18}
              linkLineDash={(link: any) => (isInferredEdge(link) ? [4, 4] : null)}
              onRenderFramePre={(ctx, scale) => {
                if (scale <= 0) return;
                // Subtle dot grid
                const t = ctx.getTransform();
                const step = 26 * (window.devicePixelRatio || 1);
                ctx.save();
                ctx.resetTransform();
                ctx.fillStyle = '#24293466';
                for (let x = t.e % step; x < ctx.canvas.width; x += step) {
                  for (let y = t.f % step; y < ctx.canvas.height; y += step) {
                    ctx.fillRect(x, y, 1.3, 1.3);
                  }
                }
                ctx.restore();

                // Ambient radial cluster glows behind each hub
                ctx.save();
                for (const hub of hubs) {
                  const color = nodeColor(hub.type);
                  const grad = ctx.createRadialGradient(hub.x, hub.y, 4, hub.x, hub.y, hub.radius * 1.45);
                  grad.addColorStop(0, `${color}22`);
                  grad.addColorStop(0.55, `${color}0c`);
                  grad.addColorStop(1, 'transparent');
                  ctx.beginPath();
                  ctx.arc(hub.x, hub.y, hub.radius * 1.45, 0, 2 * Math.PI);
                  ctx.fillStyle = grad;
                  ctx.fill();
                }
                ctx.restore();
              }}
              onRenderFramePost={() => {
                syncOverlayPositions();
              }}
              onNodeDragEnd={(node: PositionedNode) => {
                node.fx = node.x;
                node.fy = node.y;
              }}
              nodeId="id"
              nodeCanvasObject={paintNode as any}
              nodePointerAreaPaint={(node: any, color, ctx, scale) => {
                ctx.beginPath();
                ctx.arc(node.x, node.y, Math.max(nodeSize(node.type) + 5, 7 / scale), 0, 2 * Math.PI, false);
                ctx.fillStyle = color;
                ctx.fill();
              }}
              onNodeClick={handleNodeClick as any}
              onNodeHover={(n: any) => {
                if (n) {
                  setHoverNode({ id: n.id, type: n.type, name: n.name, properties: n.properties });
                } else {
                  setHoverNode(null);
                  setHoverPos(null);
                }
              }}
              linkColor={(link: any) => {
                const sId = typeof link.source === 'object' ? link.source.id : link.source;
                const tId = typeof link.target === 'object' ? link.target.id : link.target;
                if (tracedPath?.edgeKeys.has(edgePairKey(sId, tId))) return GOLD;
                if (impactNodeId && impactIds.has(sId) && impactIds.has(tId)) return GOLD + 'cc';
                const isHighlighted = focalId && incident(link, focalId);
                if (isHighlighted) return palette.accent;
                if (hasActiveFocus) return '#24293426';
                return link.source?.type ? nodeColor(link.source.type) + '66' : '#64748b55';
              }}
              linkWidth={(link: any) => {
                const sId = typeof link.source === 'object' ? link.source.id : link.source;
                const tId = typeof link.target === 'object' ? link.target.id : link.target;
                if (tracedPath?.edgeKeys.has(edgePairKey(sId, tId))) return 3.2;
                if (impactNodeId && impactIds.has(sId) && impactIds.has(tId)) return 2.2;
                const isHighlighted = focalId && incident(link, focalId);
                return isHighlighted ? 2.4 : 1;
              }}
              linkDirectionalParticles={(link: any) => {
                if (!motion) return 0;
                const sId = typeof link.source === 'object' ? link.source.id : link.source;
                const tId = typeof link.target === 'object' ? link.target.id : link.target;
                if (tracedPath?.edgeKeys.has(edgePairKey(sId, tId))) return 3;
                if (impactNodeId && impactIds.has(sId) && impactIds.has(tId)) return 2;
                if (focalId && incident(link, focalId)) return 2;
                return 1;
              }}
              linkDirectionalParticleSpeed={(link: any) => {
                const sId = typeof link.source === 'object' ? link.source.id : link.source;
                const tId = typeof link.target === 'object' ? link.target.id : link.target;
                if (tracedPath?.edgeKeys.has(edgePairKey(sId, tId))) return 0.01;
                return 0.005;
              }}
              linkDirectionalParticleWidth={(link: any) => {
                const sId = typeof link.source === 'object' ? link.source.id : link.source;
                const tId = typeof link.target === 'object' ? link.target.id : link.target;
                if (tracedPath?.edgeKeys.has(edgePairKey(sId, tId))) return 3.8;
                const isHighlighted = focalId && incident(link, focalId);
                return isHighlighted ? 3.2 : 1.5;
              }}
              linkDirectionalParticleColor={(link: any) => {
                const sId = typeof link.source === 'object' ? link.source.id : link.source;
                const tId = typeof link.target === 'object' ? link.target.id : link.target;
                if (tracedPath?.edgeKeys.has(edgePairKey(sId, tId))) return GOLD;
                const isHighlighted = focalId && incident(link, focalId);
                return isHighlighted ? '#ffffff' : palette.accent;
              }}
              backgroundColor="#070a11"
              cooldownTicks={reduced ? 1 : 90}
            />
          )}

          {/* Floating HTML Cluster & Active Node Pills */}
          <div className="v2-labels-layer" ref={labelsLayerRef}>
            {showLabels &&
              hubs.map((hub) => {
                const color = nodeColor(hub.type);
                return (
                  <button
                    key={`hub-${hub.type}`}
                    type="button"
                    className={`v2-cluster-pill ${hub.collapsed ? 'collapsed' : ''}`}
                    data-gx={hub.x}
                    data-gy={hub.y + (hub.collapsed ? 22 : 0)}
                    style={{ '--c': color } as React.CSSProperties}
                    onClick={() => toggleCollapseType(hub.type)}
                    title={hub.collapsed ? `Expand ${hub.label} (${hub.count})` : `Collapse ${hub.label} (${hub.count})`}
                  >
                    <span className="v2-dot" style={{ background: color }} />
                    <span className="v2-pill-name">{hub.label}</span>
                    <em className="v2-pill-count">{hub.collapsed ? `+${hub.count}` : hub.count}</em>
                  </button>
                );
              })}

            {activeNodePills.map((n) => (
              <div
                key={`node-pill-${n.id}`}
                className="v2-node-pill"
                data-gx={n.x ?? 0}
                data-gy={(n.y ?? 0) - 18}
              >
                <code>&lt;/&gt;</code>
                <span>{n.name}</span>
              </div>
            ))}
          </div>

          {/* Floating Hover Tooltip */}
          {hoverNode && hoverPos && (
            <div
              className="v2-tooltip"
              style={{
                left: Math.min(size.width - 220, Math.max(12, hoverPos.x + 14)),
                top: Math.max(12, hoverPos.y - 36),
              }}
            >
              <strong>{hoverNode.name}</strong>
              <span>
                {formatTypeLabel(hoverNode.type)} · {nodeDegree.get(hoverNode.id) ?? 0} links · Click to inspect
              </span>
            </div>
          )}

          {/* Floating Top-Center Spatial Telemetry Pills */}
          <div className="spatial-telemetry-row" aria-label="Graph telemetry">
            <div className="spatial-telemetry-pill">
              <span>Visible nodes</span>
              <strong>{nodes.length}</strong>
            </div>
            <div className="spatial-telemetry-pill">
              <span>Active links</span>
              <strong>{links.length}</strong>
            </div>
            <div className="spatial-telemetry-pill">
              <span>{tracedPath ? 'Trace hops' : 'Clusters'}</span>
              <strong>{tracedPath ? Math.max(0, tracedPath.nodeIds.length - 1) : hubs.length}</strong>
            </div>
          </div>

          {/* Floating Bottom-Left Interactive Legend */}
          <div className="v2-legend" aria-label="Entity group legend">
            {allTypes.map((type) => {
              const active = activeTypes.has(type);
              return (
                <button
                  key={type}
                  type="button"
                  aria-pressed={active}
                  className={`v2-legend-item ${active ? '' : 'off'}`}
                  onClick={() => toggleType(type)}
                >
                  <span className="v2-dot" style={{ background: nodeColor(type) }} />
                  <span>{formatTypeLabel(type)}</span>
                </button>
              );
            })}
          </div>

          {/* Floating Bottom-Right Glassmorphic Zoom & Motion Pill */}
          <div className="v2-zoom-pill">
            <button type="button" onClick={handleZoomOut} title="Zoom out" aria-label="Zoom out">
              −
            </button>
            <button type="button" className="v2-zoom-pct" onClick={handleZoomReset} title="Reset zoom to 100%">
              {zoomPct}%
            </button>
            <button type="button" onClick={handleZoomIn} title="Zoom in" aria-label="Zoom in">
              +
            </button>
            <span className="v2-sep" />
            <button type="button" onClick={fitView} title="Fit graph to view">
              Fit graph
            </button>
            <button type="button" onClick={handleTogglePhysics} title="Toggle particle motion">
              {motion ? 'Pause motion' : 'Resume motion'}
            </button>
            <button
              type="button"
              aria-pressed={showLabels}
              onClick={() => setShowLabels((v) => !v)}
              title="Toggle floating labels"
            >
              {showLabels ? 'Hide labels' : 'Labels'}
            </button>
          </div>

          {/* Floating Bottom-Center Path Trace Dock */}
          {tracedPath && (
            <div className="v2-trace-dock" role="region" aria-label="Path trace playback">
              <button
                type="button"
                onClick={() => setPathStepIdx((i) => Math.max(0, i - 1))}
                disabled={pathStepIdx === 0}
              >
                Back
              </button>
              <button type="button" onClick={() => setIsPathPlaying((p) => !p)}>
                {isPathPlaying ? 'Pause' : 'Play'}
              </button>
              <span className="v2-dock-step">
                {pathStepIdx + 1} / {tracedPath.nodeIds.length} ·{' '}
                {nodes.find((n) => n.id === activePathNodeId)?.name ?? 'Node'}
              </span>
              <button
                type="button"
                onClick={() => {
                  if (activePathNodeId) handleNodeClickById(activePathNodeId);
                }}
              >
                Inspect
              </button>
              <button
                type="button"
                onClick={() => setPathStepIdx((i) => Math.min(tracedPath.nodeIds.length - 1, i + 1))}
                disabled={pathStepIdx >= tracedPath.nodeIds.length - 1}
              >
                Next
              </button>
              <button
                type="button"
                onClick={() => {
                  setPathStartId(null);
                  setPathEndId(null);
                  setIsPathPlaying(false);
                }}
              >
                Close
              </button>
            </div>
          )}
        </div>

        {/* Right Inspector Drawer */}
        {selectedNode && (
          <NodeCard
            onExplore={() => focus(selectedNode.id)}
            onImpact={() => setImpactNodeId((cur) => (cur === selectedNode.id ? null : selectedNode.id))}
            isImpactActive={impactNodeId === selectedNode.id}
            onFocusCamera={() => focusCameraOnNode(selectedNode.id, 2.05)}
            onStartPath={() => {
              setPathStartId(selectedNode.id);
              setPathEndId(null);
              setIsPathPlaying(false);
            }}
            node={selectedNode}
            allNodes={graphData?.nodes || []}
            allEdges={graphData?.relationships || []}
            onNodeClick={handleNodeClickById}
            onClose={() => setSelectedNode(null)}
          />
        )}
      </div>
    </div>
  );
}
