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

interface FGNode extends GraphNode {
  fx?: number | null;
  fy?: number | null;
  x?: number;
  y?: number;
}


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
  const [search, setSearch] = useState('');
  const [projectMatches, setProjectMatches] = useState<GraphNode[]>([]);
  const [searchError, setSearchError] = useState('');
  const [activeTypes, setActiveTypes] = useState<Set<string>>(new Set());
  const [isPhysicsPaused, setIsPhysicsPaused] = useState(false);
  const [focusNeighborsMode, setFocusNeighborsMode] = useState(false);
  const [showLabels, setShowLabels] = useState(true);

  function focus(id: string) {
    if (id === focusedId) {
      setSelectedNode(graphData?.nodes.find(n => n.id === id) ?? null);
      if (fullGraph) {
        setLoading(true);
        setFullGraph(false);
      }
      setMapMode(true);
    } else {
      setSearchParams({ nodeId: id });
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const fgRef = useRef<any>(null);

  useEffect(() => {
    if (!projectId || !search.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      api.searchEntities(projectId, search, controller.signal)
        .then(result => { if (!controller.signal.aborted) setProjectMatches(result.entities); })
        .catch(() => { if (!controller.signal.aborted) setSearchError('Project search could not load.'); });
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [projectId, search]);

  // Load Graph Data
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    const controller = new AbortController();
    const nodeType = searchParams.get('nodeType');

    const request = fullGraph ? api.getGraph(projectId, nodeType ? { nodeTypes: [nodeType] } : undefined) :
      api.graphPreview(projectId, focusedId ? undefined : nodeType ?? undefined, focusedId ?? undefined, controller.signal);
    request
      .then((data) => {
        if (!active) return;
        setGraphData(data);
        setActiveTypes(new Set(data.nodes.map((n) => n.type)));
        setSelectedNode(data.nodes.find((node) => node.id === focusedId) ?? null);
      })
      .catch((e) => { if (active) setError(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; controller.abort(); };
  }, [projectId, searchParams, fullGraph, focusedId, attempt]);

  // Derived: Active filtered nodes and links
  const [layout, setLayout] = useState<'Clusters' | 'Orbit' | 'Force'>('Clusters');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [motion, setMotion] = useState(!reduced);
  const { nodes, links, edges } = useMemo(() => {
    if (!graphData) return { nodes: [], links: [], edges: [] };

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
      (e) => filteredIds.has(e.source) && filteredIds.has(e.target)
    );

    // Pin only the display copies. Never mutate API records used by NodeCard.
    const groups = [...new Set(filtered.map(n => n.type))].sort();
    const offsets = new Map<string, number>();
    const counts = new Map<string, number>();
    for (const n of filtered) counts.set(n.type, (counts.get(n.type) ?? 0) + 1);
    const size = Math.sqrt(Math.max(1, ...counts.values())) * 34;
    const radius = groups.length === 1 ? 0 : size * 1.25 / Math.sin(Math.PI / groups.length);
    const positioned = filtered.map((node, i): FGNode => {
      if (layout === 'Force') return { ...node };
      const index = offsets.get(node.type) ?? 0;
      offsets.set(node.type, index + 1);
      const angle = groups.indexOf(node.type) * 2 * Math.PI / groups.length;
      const ring = Math.floor(i / 32);
      const theta = layout === 'Orbit'
        ? (i % 32) * 2 * Math.PI / Math.min(32, filtered.length - ring * 32)
        : index * 2.399963;
      const r = layout === 'Orbit' ? 165 + ring * 55 : 34 * Math.sqrt(index);
      const fx = (layout === 'Clusters' ? radius * Math.cos(angle) : 0) + r * Math.cos(theta);
      const fy = (layout === 'Clusters' ? radius * Math.sin(angle) : 0) + r * Math.sin(theta);
      return { ...node, x: fx, y: fy, fx, fy };
    });
    return { nodes: positioned, edges: filteredLinks,
      links: filteredLinks.map(edge => ({ ...edge })) as GraphEdge[] };
  }, [graphData, activeTypes, search, layout]);

  const clusterLabels = useMemo(() => {
    if (layout !== 'Clusters') return [];
    const groups = new Map<string, { x: number; y: number; count: number }>();
    for (const n of nodes) {
      const group = groups.get(n.type) ?? { x: n.x ?? 0, y: n.y ?? 0, count: 0 };
      group.y = Math.min(group.y, n.y ?? 0);
      group.count++;
      groups.set(n.type, group);
    }
    return Array.from(groups);
  }, [nodes, layout]);

  const scene = useMemo(() => ({ nodes, links }), [nodes, links]);
  const fitView = useCallback(() => {
    const graph = fgRef.current;
    const bounds = graph?.getGraphBbox();
    if (!bounds) return;
    const { x, y } = bounds;
    const duration = reduced ? 0 : 220;
    // A single search result should remain readable without filling the canvas.
    const scale = Math.min(3, (size.width - 120) / (x[1] - x[0]), (size.height - 120) / (y[1] - y[0]));
    graph.centerAt((x[0] + x[1]) / 2, (y[0] + y[1]) / 2, duration);
    graph.zoom(Math.max(0.01, scale), duration);
  }, [size, reduced]);
  useEffect(() => {
    if (loading || mapMode || !size.width || !nodes.length || layout === 'Force') return;
    const frame = requestAnimationFrame(fitView);
    return () => cancelAnimationFrame(frame);
  }, [nodes, layout, size.width, mapMode, loading, fitView]);

  // Highlight neighborhood on selection
  const highlightedIds = useMemo(() => {
    if (!selectedNode && !hoverNode) return new Set<string>();
    const focal = selectedNode || hoverNode;
    if (!focal) return new Set<string>();

    const ids = new Set<string>([focal.id]);
    for (const e of edges) {
      if (e.source === focal.id) ids.add(e.target as string);
      if (e.target === focal.id) ids.add(e.source as string);
    }
    return ids;
  }, [selectedNode, hoverNode, edges]);

  const focalId = (selectedNode ?? hoverNode)?.id;
  const handleNodeClick = useCallback(
    (node: FGNode) => {
      const match = graphData?.nodes.find((n) => n.id === node.id);
      setSelectedNode(match ?? null);
      if (node.x !== undefined && node.y !== undefined) {
        const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220;
        fgRef.current?.centerAt(node.x, node.y, duration);
        fgRef.current?.zoom(Math.max(1.5, fgRef.current.zoom()), duration);
      }
    },
    [graphData]
  );

  const handleNodeClickById = useCallback(
    (id: string) => {
      const match = graphData?.nodes.find((n) => n.id === id);
      setSelectedNode(match ?? null);
      const fgNode = nodes.find((n) => n.id === id);
      if (fgNode?.x !== undefined && fgRef.current?.centerAt) {
        fgRef.current.centerAt(fgNode.x, fgNode.y, reduced ? 0 : 220);
        fgRef.current.zoom(2.2, reduced ? 0 : 220);
      }
    },
    [graphData, nodes, reduced]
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

  // Camera Actions
  const handleZoomIn = () => {
    if (fgRef.current?.zoom) {
      fgRef.current.zoom(fgRef.current.zoom() * 1.3, reduced ? 0 : 180);
    }
  };
  const handleZoomOut = () => {
    if (fgRef.current?.zoom) {
      fgRef.current.zoom(fgRef.current.zoom() / 1.3, reduced ? 0 : 180);
    }
  };
  const handleTogglePhysics = () => {
    if (fgRef.current?.pauseAnimation && fgRef.current?.resumeAnimation) {
      if (isPhysicsPaused) fgRef.current.resumeAnimation();
      else fgRef.current.pauseAnimation();
      setIsPhysicsPaused(!isPhysicsPaused);
    }
  };

  // Custom Node Canvas Renderer
  const paintNode = useCallback(
    (node: FGNode, ctx: CanvasRenderingContext2D, globalScale: number) => {
      const { x = 0, y = 0, type, name } = node;
      const baseRadius = Math.max(nodeSize(type), 3.5 / globalScale);
      const isSelected = selectedNode?.id === node.id;
      const isHovered = hoverNode?.id === node.id;
      const isHighlighted = highlightedIds.has(node.id);
      const dim = focusNeighborsMode && selectedNode && !isHighlighted;

      ctx.save();
      ctx.globalAlpha = dim ? 0.15 : 1;

      const color = nodeColor(type);

      // Outer halo for selected or hovered
      if (isSelected || isHovered) {
        ctx.beginPath();
        ctx.arc(x, y, baseRadius + 4, 0, 2 * Math.PI, false);
        ctx.fillStyle = `${color}44`;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = color;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(x, y, baseRadius, 0, 2 * Math.PI);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 1 / globalScale;
      ctx.strokeStyle = isSelected ? palette.ink : palette.base;
      ctx.stroke();

      // Node Label (Visible when zoomed in or selected/hovered)
      if (showLabels && (globalScale > 0.8 || isSelected || isHovered)) {
        const fontSize = Math.max(12 / globalScale, 3);
        ctx.font = `${isSelected ? 'bold ' : ''}${fontSize}px system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Text background badge for clarity
        const textWidth = ctx.measureText(name).width;
        ctx.fillStyle = palette.base + 'ed';
        ctx.fillRect(x - textWidth / 2 - 3, y + baseRadius + 3, textWidth + 6, fontSize + 4);

        ctx.fillStyle = isSelected ? palette.ink : palette.secondary;
        ctx.fillText(name, x, y + baseRadius + 3 + fontSize / 2 + 1);
      }

      ctx.restore();
    },
    [selectedNode, hoverNode, highlightedIds, focusNeighborsMode, showLabels]
  );

  if (error) return <div className="graph-message" role="alert">{error}
    <button className="btn btn-secondary" onClick={() => {
      setError(''); setLoading(true); setAttempt(v => v + 1);
    }}>Retry</button>
    {searchParams.size > 0 && <button className="btn btn-secondary" onClick={() => setSearchParams({})}>Back to overview</button>}
  </div>;
  if (!loading && mapMode && graphData && selectedNode && projectId) {
    return <RelationshipMap key={selectedNode.id} project={projectId} data={graphData} node={selectedNode}
      onSelect={focus} overview={() => setSearchParams({})}
      canvas={() => { setMapMode(false); setSelectedNode(null); setSearch(''); setHoverNode(null); setIsPhysicsPaused(false); }} />;
  }
  return (
    <div className="graph-observatory">
      {/* Floating Top Control Toolbar */}
      <div className="floating-toolbar">
        {/* Left: Project title & Node count */}
        <div className="toolbar-group">
          <div className="glass-pill-bar">
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => navigate(`/projects/${projectId}`)}
              style={{ color: 'var(--text-primary)', fontWeight: 600 }}
            >
              ← Overview
            </button>
            <span style={{ color: 'var(--border-card)' }}>|</span>
            <span style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
              <strong style={{ color: 'var(--text-primary)' }}>{nodes.length}</strong> nodes · <strong style={{ color: 'var(--text-primary)' }}>{links.length}</strong> links
              {graphData?.truncated && ' · Limited preview'}
            </span>
          </div>

          {/* Neighborhood Dim Mode Toggle */}
          <button
            className={`btn btn-sm ${focusNeighborsMode ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={focusNeighborsMode} onClick={() => setFocusNeighborsMode(!focusNeighborsMode)}
            title="Dim nodes not directly connected to the selected entity"
          >
            Neighbor Focus
          </button>
          <button className="btn btn-sm btn-secondary" title="Cycle type clusters, orbital rings and force simulation"
            onClick={() => setLayout(layout === 'Clusters' ? 'Orbit' : layout === 'Orbit' ? 'Force' : 'Clusters')}>
            Layout: {layout}
          </button>
          <button className="btn btn-sm btn-secondary" aria-pressed={motion}
            onClick={() => setMotion(value => !value)}>
            Flow: {motion ? 'On' : 'Off'}
          </button>
          {focusedId && <button className="btn btn-sm btn-secondary"
            onClick={() => setSearchParams({})}>Back to overview</button>}
          {searchParams.has('nodeType') && <button className="btn btn-sm btn-secondary"
            onClick={() => setSearchParams({})}>All types</button>}
          <button className="btn btn-sm btn-secondary" onClick={() => {
            setError(''); setLoading(true); setFullGraph(!fullGraph); setIsPhysicsPaused(false); setHoverNode(null);
          }}>{fullGraph ? 'Show preview' : 'Load full graph'}</button>
        </div>

        {/* Right: Search Bar */}
        <div className="toolbar-group">
          <div className="search-input-wrapper">
            <span className="search-icon-inside"><Icon name="search" size={16}/></span>
            <input
              type="text"
              className="search-input"
              onKeyDown={event => { if (event.key === 'Escape') setSearch(''); }}
              aria-label="Search graph entities" placeholder="Search graph entities…"
              value={search}
              maxLength={200}
              onChange={(e) => { setSelectedNode(null); setSearch(e.target.value); setProjectMatches([]); setSearchError(''); }}
            />
            {search && (
              <button aria-label="Clear search"
                onClick={() => setSearch('')}
                style={{ position: 'absolute', right: 12, background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer' }}
              >
                ✕
              </button>
            )}
          </div>
          {!!search.trim() && (!!projectMatches.length || !!searchError) && <details open className="graph-results">
            <summary>Project matches ({projectMatches.length})</summary>
            {searchError && <p role="alert">{searchError}</p>}
            <ul>{projectMatches.map(node => <li key={node.id}><button type="button" onClick={() => {
              setSearch(''); focus(node.id);
            }}>{node.type} · {String(node.properties.reference ?? node.name)}</button></li>)}</ul>
          </details>}
        </div>
      </div>

      {/* Loading overlay */}
      {loading && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--shade)', zIndex: 15, gap: 12 }}>
          <div className="spinner" /> Loading graph dataset…
        </div>
      )}

      <div className="graph-workspace">
      <div className="graph-viewport" ref={viewport} role="region" aria-label="Knowledge graph. Search for an entity to explore its connections using the keyboard.">
      {!loading && !nodes.length && <div className="graph-message" role="status">
        {graphData?.nodes.length ? 'No entities match the current filters.' : 'No entities in this view.'}
        {!!graphData?.nodes.length && <button className="btn btn-secondary" onClick={() => {
          setSearch(''); setActiveTypes(new Set(allTypes));
        }}>Reset filters</button>}
      </div>}
      {!loading && !!size.width && !!nodes.length && (
        <ForceGraph2D
          width={size.width}
          height={size.height}
          ref={fgRef}
          linkDirectionalArrowLength={4}
          linkDirectionalArrowRelPos={0.78}
          linkLabel={link => link.type}
          onBackgroundClick={() => setSelectedNode(null)}
          graphData={scene}
          linkCurvature={0.13}
          onRenderFramePost={(ctx, scale) => {
            if (!showLabels || scale > 0.8 || size.width < 650) return;
            ctx.save();
            ctx.scale(1 / scale, 1 / scale);
            ctx.font = '600 12px system-ui';
            ctx.textAlign = 'center';
            const boxes: { x: number; y: number; w: number }[] = [];
            for (const [type, group] of clusterLabels) {
              const label = type[0] + type.slice(1).toLowerCase().replaceAll('_', ' ') + '  ·  ' + group.count;
              const x = group.x * scale, y = group.y * scale - 21;
              const w = ctx.measureText(label).width + 16;
              if (boxes.some(b => Math.abs(y - b.y) < 24 && Math.abs(x - b.x) < (w + b.w) / 2 + 4)) continue;
              boxes.push({ x, y, w });
              ctx.beginPath();
              ctx.roundRect(x - w / 2, y - 11, w, 22, 6);
              ctx.fillStyle = palette.panel;
              ctx.fill();
              ctx.fillStyle = palette.ink;
              ctx.fillText(label, x, y + 4);
              ctx.fillStyle = nodeColor(type);
              ctx.fillRect(x - w / 2 + 6, y + 10, w - 12, 2);
            }
            ctx.restore();
          }}
          onRenderFramePre={(ctx, scale) => {
            if (scale <= 0) return;
            const t = ctx.getTransform();
            const step = 26 * (window.devicePixelRatio || 1);
            ctx.save();
            ctx.resetTransform();
            ctx.fillStyle = palette.muted + '40';
            for (let x = t.e % step; x < ctx.canvas.width; x += step) {
              for (let y = t.f % step; y < ctx.canvas.height; y += step) {
                ctx.fillRect(x, y, step / 22, step / 22);
              }
            }
            ctx.restore();
          }}
          onNodeDragEnd={node => {
            if (layout !== 'Force') {
              node.fx = node.x;
              node.fy = node.y;
            }
          }}
          nodeId="id"
          nodeLabel={n => {
            const label = document.createElement('span');
            label.textContent = n.type + ': ' + n.name;
            return label.innerHTML;
          }}
          nodeCanvasObject={paintNode as any}
          nodePointerAreaPaint={(node: any, color, ctx, scale) => {
            ctx.beginPath();
            ctx.arc(node.x, node.y, Math.max(nodeSize(node.type) + 3, 5 / scale), 0, 2 * Math.PI, false);
            ctx.fillStyle = color;
            ctx.fill();
          }}
          onNodeClick={handleNodeClick as any}
          onNodeHover={(n: any) => setHoverNode(n ? { id: n.id, type: n.type, name: n.name, properties: n.properties } : null)}
          linkColor={(link: any) => {
            const isHighlighted = focalId && incident(link, focalId);
            if (isHighlighted) return palette.accent;
            if (focusNeighborsMode && selectedNode) return palette.muted + '18';
            return link.source?.type ? nodeColor(link.source.type) + '99' : palette.muted + '88';
          }}
          linkWidth={(link: any) => {
            const isHighlighted = focalId && incident(link, focalId);
            return isHighlighted ? 2.2 : 1;
          }}
          linkDirectionalParticles={motion ? 1 : 0}
          linkDirectionalParticleSpeed={0.005}
          linkDirectionalParticleWidth={(link: any) => {
            const isHighlighted = focalId && incident(link, focalId);
            return isHighlighted ? 3 : 1.5;
          }}
          linkDirectionalParticleColor={(link: any) => {
            const isHighlighted = focalId && incident(link, focalId);
            return isHighlighted ? palette.ink : palette.accent;
          }}
          backgroundColor={palette.base}
          cooldownTicks={window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 120}
        />
      )}

      </div>
      {/* Floating Camera Actions */}
      <div className="camera-controls">
        <button className="camera-btn" onClick={handleZoomIn} title="Zoom In">
          <Icon name="plus"/>
        </button>
        <button className="camera-btn" onClick={handleZoomOut} title="Zoom Out">
          <Icon name="minus"/>
        </button>
        <button className="camera-btn" onClick={fitView} title="Center & Fit Graph">
          <Icon name="fit"/>
        </button>
        <button
          className="camera-btn"
          onClick={handleTogglePhysics}
          title={isPhysicsPaused ? 'Resume Physics' : 'Freeze Graph Simulation'}
        >
          <Icon name={isPhysicsPaused ? 'play' : 'pause'}/>
        </button>
        <button
          className="camera-btn"
          aria-pressed={showLabels} onClick={() => setShowLabels(!showLabels)}
          title={showLabels ? 'Hide Labels' : 'Show Labels'}
        >
          <Icon name="label"/>
        </button>
      </div>

      {/* Sliding Node Detail Drawer */}
      {selectedNode && (
        <NodeCard
          onExplore={() => focus(selectedNode.id)}
          node={selectedNode}
          allNodes={graphData?.nodes || []}
          allEdges={graphData?.relationships || []}
          onNodeClick={handleNodeClickById}
          onClose={() => setSelectedNode(null)}
        />
      )}
      </div>
      {/* Floating Bottom Type Filter Pills */}
      <div className="type-pills-panel">
        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginRight: 4 }}>
          Filters:
        </span>
        {allTypes.map((type) => {
          const active = activeTypes.has(type);
          const count = graphData?.nodes.filter((n) => n.type === type).length || 0;
          return (
            <button
              aria-pressed={active}
              key={type}
              className={`type-pill ${active ? 'active' : 'inactive'}`}
              onClick={() => toggleType(type)}
            >
              <span className="type-pill-dot" style={{ background: nodeColor(type) }} />
              <span>{type.toLowerCase().replaceAll('_',' ')}</span>
              <span style={{ opacity: 0.6, fontSize: 12 }}>({count})</span>
            </button>
          );
        })}
      </div>

    </div>
  );
}
