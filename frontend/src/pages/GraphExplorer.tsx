import { Icon } from '../components/Icon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import type { GraphNode, GraphEdge, GraphView } from '../api';
import { nodeColor } from '../nodeColors';
import RelationshipMap from '../components/RelationshipMap';
import './GraphExplorer.css';
import NodeCard from '../components/NodeCard';
import FlowGraphCanvas from '../components/FlowGraphCanvas';
import type { FlowGraphHandle } from '../components/FlowGraphCanvas';
import {
  computeGraphLayout,
  computeImpactSet,
  findShortestPath,
  formatTypeLabel,
  getModuleGroup,
  isInferredEdge,
} from '../graphLayout';
import type { ClusterHub, GraphGroupMode, GraphLayoutMode, PositionedNode } from '../graphLayout';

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

  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [hoverNode, setHoverNode] = useState<GraphNode | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [search, setSearch] = useState('');
  const [projectMatches, setProjectMatches] = useState<GraphNode[]>([]);
  const [searchError, setSearchError] = useState('');

  const [groupBy, setGroupBy] = useState<GraphGroupMode>('Module');
  const [hiddenGroups, setHiddenGroups] = useState<Set<string>>(new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);

  const [focusNeighborsMode, setFocusNeighborsMode] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [feedOpen, setFeedOpen] = useState(false);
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

  const flowRef = useRef<FlowGraphHandle>(null);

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
        setHiddenGroups(new Set());
        // Progressive disclosure: start with module clusters collapsed on large graphs (>35 nodes)
        if (data.nodes.length > 35 && !focusedId) {
          const allHubs = computeGraphLayout(data.nodes, [], 'Clustered', new Set(), 'Module').hubs;
          setCollapsedGroups(new Set(allHubs.map((h) => h.key)));
        } else {
          setCollapsedGroups(new Set());
        }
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

  const groupKeyForNode = useCallback(
    (n: GraphNode) => (groupBy === 'Module' ? getModuleGroup(n) : n.type),
    [groupBy]
  );

  const allGroupLegend = useMemo(() => {
    if (!graphData) return [] as { key: string; label: string; color: string; count: number }[];
    const layoutAll = computeGraphLayout(graphData.nodes, [], 'Clustered', new Set(), groupBy);
    return layoutAll.hubs.map((h) => ({ key: h.key, label: h.label, color: h.color, count: h.count }));
  }, [graphData, groupBy]);

  const { nodes, edges } = useMemo(() => {
    if (!graphData) {
      return {
        nodes: [] as PositionedNode[],
        edges: [] as GraphEdge[],
        hubs: [] as ClusterHub[],
      };
    }

    const searchLower = search.trim().toLowerCase();
    const filtered = graphData.nodes.filter(
      (n) =>
        !hiddenGroups.has(groupKeyForNode(n)) &&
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

    const laidOut = computeGraphLayout(filtered, filteredLinks, layout, collapsedGroups, groupBy);
    return {
      nodes: laidOut.nodes,
      edges: laidOut.edges,
      hubs: laidOut.hubs,
    };
  }, [graphData, hiddenGroups, groupKeyForNode, search, layout, collapsedGroups, groupBy, verifiedOnly]);

  const realNodeCount = useMemo(() => nodes.filter((n) => !n.isClusterHub).length, [nodes]);

  const nodeDegree = useMemo(() => {
    const deg = new Map<string, number>();
    for (const e of edges) {
      deg.set(e.source, (deg.get(e.source) ?? 0) + 1);
      deg.set(e.target, (deg.get(e.target) ?? 0) + 1);
    }
    return deg;
  }, [edges]);

  const impactIds = useMemo(() => {
    if (!impactNodeId) return new Set<string>();
    return computeImpactSet(impactNodeId, edges, 2);
  }, [impactNodeId, edges]);

  const tracedPath = useMemo(() => {
    if (!pathStartId || !pathEndId) return null;
    return findShortestPath(pathStartId, pathEndId, edges);
  }, [pathStartId, pathEndId, edges]);

  useEffect(() => {
    if (!isPathPlaying || !tracedPath?.nodeIds.length) return;
    const timer = window.setInterval(() => {
      setPathStepIdx((prev) => (prev + 1) % tracedPath.nodeIds.length);
    }, 1400);
    return () => window.clearInterval(timer);
  }, [isPathPlaying, tracedPath]);

  const activePathNodeId = tracedPath?.nodeIds[pathStepIdx] ?? null;
  useEffect(() => {
    if (activePathNodeId) {
      flowRef.current?.focusNode(activePathNodeId, 1.65);
    }
  }, [activePathNodeId]);

  const handleSelectNode = useCallback(
    (node: PositionedNode | null) => {
      if (!node) {
        setSelectedNode(null);
        setFiltersOpen(false);
        return;
      }
      if (node.isClusterHub && node.clusterKey) {
        setCollapsedGroups((prev) => {
          const next = new Set(prev);
          if (next.has(node.clusterKey!)) next.delete(node.clusterKey!);
          else next.add(node.clusterKey!);
          return next;
        });
        return;
      }

      if (pathStartId && !pathEndId && node.id !== pathStartId) {
        setPathEndId(node.id);
        setPathStepIdx(0);
        setIsPathPlaying(false);
        return;
      }

      const match = graphData?.nodes.find((n) => n.id === node.id);
      setSelectedNode(match ?? null);
      flowRef.current?.focusNode(node.id, 1.65);
    },
    [graphData, pathStartId, pathEndId]
  );

  const handleNodeClickById = useCallback(
    (id: string) => {
      const match = graphData?.nodes.find((n) => n.id === id);
      setSelectedNode(match ?? null);
      flowRef.current?.focusNode(id, 1.65);
    },
    [graphData]
  );

  function toggleGroup(key: string) {
    setHiddenGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function toggleCollapseGroup(key: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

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
        }}
      />
    );
  }

  return (
    <div className="graph-observatory v2-graph">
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
              {realNodeCount} nodes · {edges.length} edges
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
              const allKeys = allGroupLegend.map((g) => g.key);
              const allCollapsed = allKeys.length > 0 && allKeys.every((k) => collapsedGroups.has(k));
              setCollapsedGroups(allCollapsed ? new Set() : new Set(allKeys));
            }}
            title="Expand or collapse all module clusters"
          >
            {allGroupLegend.length > 0 && allGroupLegend.every((g) => collapsedGroups.has(g.key))
              ? 'Expand all'
              : 'Collapse all'}
          </button>

          <button
            className="btn btn-sm btn-secondary"
            onClick={() => {
              setGroupBy((g) => (g === 'Module' ? 'Type' : 'Module'));
              setHiddenGroups(new Set());
              setCollapsedGroups(new Set());
            }}
            title="Switch between Module/File clusters (#self style) and Entity Type clusters"
          >
            Group: {groupBy}
          </button>

          <button
            className="btn btn-sm btn-secondary"
            onClick={() => {
              setError('');
              setLoading(true);
              setFullGraph(!fullGraph);
              setHoverNode(null);
            }}
          >
            {fullGraph ? 'Show preview' : 'Load full graph'}
          </button>
        </div>

        <div className="toolbar-group" style={{ position: 'relative' }}>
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

          <button
            className={`btn btn-sm ${filtersOpen || verifiedOnly || hiddenGroups.size > 0 ? 'btn-primary' : 'btn-secondary'}`}
            aria-expanded={filtersOpen}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            Filters
          </button>

          <button
            className={`btn btn-sm ${focusMode ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={focusMode}
            onClick={() => setFocusMode((v) => !v)}
            title="Toggle full-bleed Focus mode (F)"
          >
            {focusMode ? 'Exit focus' : 'Focus (F)'}
          </button>

          {filtersOpen && (
            <div className="v2-filters-popover" role="dialog" aria-label="Graph filters">
              <div className="v2-pop-head">
                <strong>Visible {groupBy === 'Module' ? 'modules' : 'entity groups'}</strong>
                <button
                  type="button"
                  className="v2-link-btn"
                  onClick={() => {
                    setHiddenGroups(new Set());
                    setCollapsedGroups(new Set());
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
                {allGroupLegend.map((item) => (
                  <label key={item.key} className="v2-pop-check">
                    <input
                      type="checkbox"
                      checked={!hiddenGroups.has(item.key)}
                      onChange={() => toggleGroup(item.key)}
                    />
                    <span className="v2-dot" style={{ background: item.color }} />
                    <span>{item.label}</span>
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
                <span className="spatial-badge">{realNodeCount}</span>
              </div>
              <div className="spatial-feed-list">
                {nodes.filter((n) => !n.isClusterHub).slice(0, 60).map((n) => {
                  const isActive = selectedNode?.id === n.id;
                  return (
                    <button
                      key={n.id}
                      type="button"
                      className={`spatial-feed-row ${isActive ? 'active' : ''}`}
                      onClick={() => handleSelectNode(n)}
                    >
                      <span className="v2-dot" style={{ background: n.clusterColor ?? nodeColor(n.type) }} />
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
                <strong>{realNodeCount}</strong>
              </div>
              <div className="spatial-kpi-card">
                <span>Graph links</span>
                <strong>{edges.length}</strong>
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
                    setHiddenGroups(new Set());
                    setVerifiedOnly(false);
                  }}
                >
                  Reset filters
                </button>
              )}
            </div>
          )}

          {!loading && !!nodes.length && (
            <FlowGraphCanvas
              ref={flowRef}
              nodes={nodes}
              edges={edges}
              layout={layout}
              motion={motion}
              showLabels={showLabels}
              selectedId={selectedNode?.id ?? null}
              hoverId={hoverNode?.id ?? null}
              impactIds={impactIds}
              impactActive={Boolean(impactNodeId)}
              tracedNodeIds={tracedPath?.nodeIds ?? []}
              tracedEdgeKeys={tracedPath?.edgeKeys ?? new Set()}
              focusNeighborsMode={focusNeighborsMode}
              collapsedGroups={collapsedGroups}
              onSelectNode={handleSelectNode}
              onHoverNode={(n, pos) => {
                setHoverNode(n);
                setHoverPos(pos);
              }}
              onToggleCollapseGroup={toggleCollapseGroup}
              onZoomChange={setZoomPct}
            />
          )}

          {hoverNode && hoverPos && (
            <div
              className="v2-tooltip"
              style={{
                left: Math.max(12, hoverPos.x + 16),
                top: Math.max(12, hoverPos.y - 44),
              }}
            >
              <strong>{hoverNode.name}</strong>
              <span>
                {formatTypeLabel(hoverNode.type)} · {nodeDegree.get(hoverNode.id) ?? 0} links · Click to inspect
              </span>
            </div>
          )}

          <div className="v2-legend" aria-label={groupBy === 'Module' ? 'Module group legend' : 'Entity type legend'}>
            {allGroupLegend.map((item) => {
              const active = !hiddenGroups.has(item.key);
              return (
                <button
                  key={item.key}
                  type="button"
                  aria-pressed={active}
                  className={`v2-legend-item ${active ? '' : 'off'}`}
                  onClick={() => toggleGroup(item.key)}
                >
                  <span className="v2-dot" style={{ background: item.color }} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>

          <div className="v2-zoom-pill">
            <button type="button" onClick={() => flowRef.current?.zoomOut()} title="Zoom out" aria-label="Zoom out">
              −
            </button>
            <button type="button" className="v2-zoom-pct" onClick={() => flowRef.current?.zoomReset()} title="Reset zoom to 100%">
              {zoomPct}%
            </button>
            <button type="button" onClick={() => flowRef.current?.zoomIn()} title="Zoom in" aria-label="Zoom in">
              +
            </button>
            <span className="v2-sep" />
            <button type="button" onClick={() => flowRef.current?.fit()} title="Fit graph to view">
              Fit graph
            </button>
            <button type="button" onClick={() => setMotion((v) => !v)} title="Toggle particle & physics motion">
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

        {selectedNode && (
          <NodeCard
            onExplore={() => focus(selectedNode.id)}
            onImpact={() => setImpactNodeId((cur) => (cur === selectedNode.id ? null : selectedNode.id))}
            isImpactActive={impactNodeId === selectedNode.id}
            onFocusCamera={() => flowRef.current?.focusNode(selectedNode.id, 1.65)}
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
