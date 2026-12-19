import { Icon } from '../components/Icon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import type { GraphNode, GraphEdge, GraphView } from '../api';
import RelationshipMap from '../components/RelationshipMap';
import './GraphExplorer.css';
import NodeCard from '../components/NodeCard';
import FlowGraphCanvas from '../components/FlowGraphCanvas';
import type { FlowGraphHandle } from '../components/FlowGraphCanvas';
import { THEME_LIST, useTheme } from '../themeStore';
import type { ThemeId } from '../themeStore';
import {
  computeGraphLayout,
  computeImpactSet,
  findShortestPath,
  formatTypeLabel,
  getModuleGroup,
  isInferredEdge,
} from '../graphLayout';
import type { GraphGroupMode, GraphLayoutMode, PositionedNode } from '../graphLayout';

const DEMO_STEPS = [
  {
    title: '1. Project Overview',
    desc: 'Every module cluster starts collapsed so you see the high-level architecture without visual clutter.',
  },
  {
    title: '2. Repository Exploration',
    desc: 'The synchronized repository tree lets you browse modules, files, classes, and tests alongside the graph.',
  },
  {
    title: '3. Cluster Expansion',
    desc: 'Expanding the Requirements module reveals individual requirement nodes while keeping other clusters stable.',
  },
  {
    title: '4. Source Inspection',
    desc: 'Selecting an entity focuses the camera and opens the 5-tab inspector (Overview, Source, Deps, Impact, Evidence).',
  },
  {
    title: '5. Requirement Traversal',
    desc: 'Cinematic traversal steps along real graph edges from requirement through implementation to tests.',
  },
  {
    title: '6. Impact Analysis',
    desc: 'Highlights 1-hop direct dependencies and 2-hop transitive review candidates—never fabricating confirmed failures.',
  },
  {
    title: '7. Evidence Verification',
    desc: 'Every link distinguishes verified, inferred, and candidate provenance so engineers can trust the trace.',
  },
];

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
  const [multiSelectedIds, setMultiSelectedIds] = useState<Set<string>>(new Set());
  const [historyStack, setHistoryStack] = useState<string[]>([]);
  const [hoverNode, setHoverNode] = useState<GraphNode | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [contextMenu, setContextMenu] = useState<{ node: PositionedNode | null; x: number; y: number } | null>(null);

  const [search, setSearch] = useState('');
  const [projectMatches, setProjectMatches] = useState<GraphNode[]>([]);
  const [searchError, setSearchError] = useState('');

  const [groupBy, setGroupBy] = useState<GraphGroupMode>('Module');
  const [hiddenGroups, setHiddenGroups] = useState<Set<string>>(new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);

  const [focusNeighborsMode, setFocusNeighborsMode] = useState(false);
  const [showLabels, setShowLabels] = useState(true);
  const [feedOpen, setFeedOpen] = useState(false);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set(['Requirements']));
  const [zoomPct, setZoomPct] = useState(100);
  const [semanticTier, setSemanticTier] = useState('Modules');

  // Impact & Cinematic Traceability state
  const [impactNodeId, setImpactNodeId] = useState<string | null>(null);
  const [pathStartId, setPathStartId] = useState<string | null>(null);
  const [pathEndId, setPathEndId] = useState<string | null>(null);
  const [pathStepIdx, setPathStepIdx] = useState(0);
  const [isPathPlaying, setIsPathPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<0.5 | 1 | 2>(1);

  // Guided Presentation Mode state
  const [demoStep, setDemoStep] = useState<number | null>(null);
  const [demoPaused, setDemoPaused] = useState(false);

  // AI-assisted Graph Exploration state
  const [askQuery, setAskQuery] = useState('');
  const [askLoading, setAskLoading] = useState(false);
  const [askResult, setAskResult] = useState<{ text: string; error?: string } | null>(null);

  const [layout, setLayout] = useState<GraphLayoutMode>('Radial');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [motion, setMotion] = useState(!reduced);
  const [themeId, setThemeId] = useTheme();

  // Nexus OS Right-Side Control Panel & Floating Search/AI Bar state
  const [controlPanelOpen, setControlPanelOpen] = useState(false);
  const [nodeSizeScale, setNodeSizeScale] = useState(1);
  const [edgeVisibility, setEdgeVisibility] = useState(1);
  const [labelDensity, setLabelDensity] = useState(0.85);
  const [repulsionStrength, setRepulsionStrength] = useState(1);
  const [animSpeed, setAnimSpeed] = useState(1);
  const [showRelationships, setShowRelationships] = useState(true);
  const [showDirectionalFlow, setShowDirectionalFlow] = useState(true);
  const [showClusterBoundaries, setShowClusterBoundaries] = useState(true);
  const [colorBy, setColorBy] = useState<'type' | 'module' | 'impact' | 'verification'>('module');

  const [barQuery, setBarQuery] = useState('');
  const [barResult, setBarResult] = useState<{ label: string; summary: string; nodeIds: string[]; source: 'deterministic' | 'ai' } | null>(null);
  const [barLoading, setBarLoading] = useState(false);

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
        setMoreOpen(false);
        setAskOpen(false);
        setContextMenu(null);
        if (pathStartId && !pathEndId) setPathStartId(null);
        else {
          setSelectedNode(null);
          setMultiSelectedIds(new Set());
        }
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
      api
        .searchEntities(projectId, search, controller.signal)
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

  const { nodes, edges, hubs } = useMemo(() => {
    if (!graphData) {
      return {
        nodes: [] as PositionedNode[],
        edges: [] as GraphEdge[],
        hubs: [] as { key: string; label: string; color: string; count: number; collapsed: boolean }[],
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

  // Repository explorer tree grouped by module
  const repoTree = useMemo(() => {
    if (!graphData) return [] as { key: string; label: string; color: string; items: GraphNode[] }[];
    const map = new Map<string, GraphNode[]>();
    for (const n of graphData.nodes) {
      if (hiddenGroups.has(groupKeyForNode(n))) continue;
      const key = groupKeyForNode(n);
      const list = map.get(key) ?? [];
      list.push(n);
      map.set(key, list);
    }
    const colorMap = new Map(allGroupLegend.map((g) => [g.key, g.color]));
    return [...map.entries()]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([key, items]) => ({
        key,
        label: groupBy === 'Module' ? key : formatTypeLabel(key),
        color: colorMap.get(key) ?? '#60A5FA',
        items: items.slice().sort((a, b) => a.name.localeCompare(b.name)),
      }));
  }, [graphData, hiddenGroups, groupKeyForNode, allGroupLegend, groupBy]);

  const totalNodeCount = useMemo(() => {
    if (!graphData) return 0;
    const searchLower = search.trim().toLowerCase();
    return graphData.nodes.filter(
      (n) =>
        !hiddenGroups.has(groupKeyForNode(n)) &&
        (!searchLower ||
          n.name.toLowerCase().includes(searchLower) ||
          String(n.properties?.path ?? '').toLowerCase().includes(searchLower) ||
          String(n.properties?.reference ?? '').toLowerCase().includes(searchLower))
    ).length;
  }, [graphData, hiddenGroups, groupKeyForNode, search]);

  const realNodeCount = useMemo(() => nodes.filter((n) => !n.isClusterHub).length, [nodes]);
  const clusterCount = hubs.length;
  const collapsedCount = hubs.filter((h) => h.collapsed).length;

  // Step 2: Meaningful dynamic statistics string
  const statsSummary = useMemo(() => {
    const entityLabel = `${totalNodeCount} ${totalNodeCount === 1 ? 'entity' : 'entities'}`;
    const connLabel = `${edges.length} ${edges.length === 1 ? 'connection' : 'connections'}`;
    if (collapsedCount === clusterCount && clusterCount > 0) {
      return `${entityLabel} · ${collapsedCount} collapsed ${collapsedCount === 1 ? 'group' : 'groups'} · ${connLabel}`;
    }
    if (collapsedCount > 0) {
      return `${entityLabel} · ${realNodeCount} expanded · ${collapsedCount} collapsed · ${connLabel}`;
    }
    return `${entityLabel} · ${clusterCount} ${clusterCount === 1 ? 'group' : 'groups'} · ${connLabel}`;
  }, [totalNodeCount, realNodeCount, clusterCount, collapsedCount, edges.length]);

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
    const ms = Math.round(1400 / playSpeed);
    const timer = window.setInterval(() => {
      setPathStepIdx((prev) => (prev + 1) % tracedPath.nodeIds.length);
    }, ms);
    return () => window.clearInterval(timer);
  }, [isPathPlaying, tracedPath, playSpeed]);

  const activePathNodeId = tracedPath?.nodeIds[pathStepIdx] ?? null;
  useEffect(() => {
    if (activePathNodeId) {
      flowRef.current?.focusNode(activePathNodeId, 1.65);
    }
  }, [activePathNodeId]);

  const activeTraceStepExplanation = useMemo(() => {
    if (!tracedPath || pathStepIdx === 0) return 'Origin entity for traversal';
    const prevId = tracedPath.nodeIds[pathStepIdx - 1];
    const currId = tracedPath.nodeIds[pathStepIdx];
    const edge = edges.find(
      (e) => (e.source === prevId && e.target === currId) || (e.source === currId && e.target === prevId)
    );
    const prevName = nodes.find((n) => n.id === prevId)?.name ?? prevId;
    return edge ? `Connected from ${prevName} via ${edge.type}` : `Step ${pathStepIdx + 1}`;
  }, [tracedPath, pathStepIdx, edges, nodes]);

  const selectAndRecord = useCallback((match: GraphNode) => {
    setSelectedNode((prev) => {
      if (prev && prev.id !== match.id) {
        setHistoryStack((h) => [...h.slice(-19), prev.id]);
      }
      return match;
    });
  }, []);

  // Select entity from repo tree (auto-expands its cluster if collapsed)
  const selectEntityFromTree = useCallback(
    (node: GraphNode) => {
      const gKey = groupKeyForNode(node);
      setCollapsedGroups((prev) => {
        if (!prev.has(gKey)) return prev;
        const next = new Set(prev);
        next.delete(gKey);
        return next;
      });
      setMultiSelectedIds(new Set([node.id]));
      selectAndRecord(node);
      window.setTimeout(() => flowRef.current?.focusNode(node.id, 1.65), 80);
    },
    [groupKeyForNode, selectAndRecord]
  );

  // Sync Guided Presentation Mode steps with live graph actions
  const applyDemoStep = useCallback(
    (stepIdx: number) => {
      if (!graphData) return;
      setDemoStep(stepIdx);
      const reqNode = graphData.nodes.find((n) => n.type === 'REQUIREMENT') ?? graphData.nodes[0];
      const testNode = graphData.nodes.find((n) => n.type === 'TEST_CASE' || n.type === 'TEST_FILE');

      if (stepIdx === 0) {
        const allHubs = computeGraphLayout(graphData.nodes, [], 'Clustered', new Set(), groupBy).hubs;
        setCollapsedGroups(new Set(allHubs.map((h) => h.key)));
        setSelectedNode(null);
        setImpactNodeId(null);
        setPathStartId(null);
        setPathEndId(null);
        setFeedOpen(false);
        flowRef.current?.fit();
      } else if (stepIdx === 1) {
        setFeedOpen(true);
      } else if (stepIdx === 2) {
        const reqKey = reqNode ? groupKeyForNode(reqNode) : 'Requirements';
        setCollapsedGroups((prev) => {
          const next = new Set(prev);
          next.delete(reqKey);
          return next;
        });
      } else if (stepIdx === 3 && reqNode) {
        selectEntityFromTree(reqNode);
      } else if (stepIdx === 4 && reqNode && testNode) {
        setCollapsedGroups(new Set());
        setPathStartId(reqNode.id);
        setPathEndId(testNode.id);
        setPathStepIdx(0);
        setIsPathPlaying(true);
      } else if (stepIdx === 5 && reqNode) {
        setIsPathPlaying(false);
        setPathStartId(null);
        setPathEndId(null);
        setImpactNodeId(reqNode.id);
      } else if (stepIdx === 6 && reqNode) {
        setImpactNodeId(null);
        selectEntityFromTree(reqNode);
      }
    },
    [graphData, groupBy, groupKeyForNode, selectEntityFromTree]
  );

  // Auto-advance Guided Demo when unpaused
  useEffect(() => {
    if (demoStep === null || demoPaused) return;
    if (demoStep >= DEMO_STEPS.length - 1) return;
    const timer = window.setTimeout(() => {
      applyDemoStep(demoStep + 1);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [demoStep, demoPaused, applyDemoStep]);

  const handleAskGraph = async (q: string) => {
    if (!projectId || !q.trim()) return;
    setAskQuery(q);
    setAskLoading(true);
    setAskResult(null);
    try {
      const res = await api.askProject(projectId, q.trim());
      const answerText =
        res.answer?.status === 'generated'
          ? res.answer.claims.map((c) => c.text).join(' ') || 'No answer returned by backend.'
          : 'AI provider unavailable or disabled in current environment.';
      // Highlight any entities from graphData mentioned in the response or evidence
      const mentioned = new Set<string>();
      const lower = answerText.toLowerCase();
      for (const n of graphData?.nodes ?? []) {
        if (n.name.length > 3 && lower.includes(n.name.toLowerCase())) {
          mentioned.add(n.id);
        }
      }
      if (mentioned.size > 0) {
        setCollapsedGroups(new Set());
        setMultiSelectedIds(mentioned);
      }
      setAskResult({ text: answerText });
    } catch {
      setAskResult({
        text: '',
        error: 'Ask AI requires a live FastAPI backend with an AI provider configured (unavailable in static preview).',
      });
    } finally {
      setAskLoading(false);
    }
  };

  const handleSelectNode = useCallback(
    (node: PositionedNode | null, additive = false) => {
      setContextMenu(null);
      if (!node) {
        if (!additive) {
          setSelectedNode(null);
          setMultiSelectedIds(new Set());
        }
        setFiltersOpen(false);
        setMoreOpen(false);
        setAskOpen(false);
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
        setIsPathPlaying(true);
        return;
      }

      if (additive) {
        setMultiSelectedIds((prev) => {
          const next = new Set(prev);
          if (next.has(node.id)) next.delete(node.id);
          else next.add(node.id);
          return next;
        });
      } else {
        setMultiSelectedIds(new Set([node.id]));
      }

      const match = graphData?.nodes.find((n) => n.id === node.id);
      if (match) {
        selectAndRecord(match);
        flowRef.current?.focusNode(node.id, 1.65);
      }
    },
    [graphData, pathStartId, pathEndId, selectAndRecord]
  );

  const handleDoubleClickNode = useCallback((node: PositionedNode) => {
    if (node.isClusterHub && node.clusterKey) {
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        if (next.has(node.clusterKey!)) next.delete(node.clusterKey!);
        else next.add(node.clusterKey!);
        return next;
      });
    } else {
      setFocusNeighborsMode((v) => !v);
      flowRef.current?.focusNode(node.id, 1.85);
    }
  }, []);

  const handleNodeClickById = useCallback(
    (id: string) => {
      const match = graphData?.nodes.find((n) => n.id === id);
      if (match) {
        selectAndRecord(match);
        flowRef.current?.focusNode(id, 1.65);
      }
    },
    [graphData, selectAndRecord]
  );

  const handleHistoryBack = () => {
    setHistoryStack((prev) => {
      if (!prev.length) return prev;
      const lastId = prev[prev.length - 1];
      const match = graphData?.nodes.find((n) => n.id === lastId);
      if (match) {
        setSelectedNode(match);
        flowRef.current?.focusNode(lastId, 1.65);
      }
      return prev.slice(0, -1);
    });
  };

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

  const allCollapsed = allGroupLegend.length > 0 && allGroupLegend.every((g) => collapsedGroups.has(g.key));

  return (
    <div className="graph-observatory v2-graph">
      <div className="floating-toolbar v2-topbar">
        <div className="toolbar-group">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => navigate(`/projects/${projectId}`)}
            style={{ color: 'var(--text-primary)', fontWeight: 600 }}
          >
            <Icon name="arrowLeft" size={14} /> Overview
          </button>
          <div className="v2-title-block">
            <span className="v2-title">Knowledge graph</span>
            <span className="v2-count">{statsSummary}</span>
          </div>

          {historyStack.length > 0 && (
            <button className="btn btn-sm btn-secondary" onClick={handleHistoryBack} title="Back to previous selected entity">
              <Icon name="arrowLeft" size={13} /> Back
            </button>
          )}

          <button
            className={`btn btn-sm ${feedOpen ? 'btn-primary' : 'btn-secondary'}`}
            aria-pressed={feedOpen}
            onClick={() => setFeedOpen((v) => !v)}
            title="Toggle synchronized repository explorer tree"
          >
            <Icon name="projects" size={14} /> Explorer
          </button>

        </div>

        <div className="toolbar-group">
          <div className="search-input-wrapper">
            <span className="search-icon-inside">
              <Icon name="search" size={15} />
            </span>
            <input
              type="text"
              className="search-input"
              onKeyDown={(event) => {
                if (event.key === 'Escape') setSearch('');
              }}
              aria-label="Search graph entities"
              placeholder="Search entities…"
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
                  right: 10,
                  background: 'transparent',
                  border: 'none',
                  color: 'var(--text-muted)',
                  cursor: 'pointer',
                }}
              >
                <Icon name="close" size={14} />
              </button>
            )}
          </div>

          <select
            aria-label="Graph layout"
            className="v2-layout-select"
            value={layout}
            onChange={(e) => setLayout(e.target.value as GraphLayoutMode)}
          >
            <option value="Radial">Layout: Radial</option>
            <option value="Orbit">Layout: Orbit</option>
            <option value="Hex">Layout: Hex</option>
            <option value="Force">Layout: Force</option>
            <option value="Clustered">Layout: Clustered</option>
            <option value="Layers">Layout: Layers</option>
          </select>

          <button
            type="button"
            className={`btn btn-sm ${controlPanelOpen ? 'btn-primary' : 'btn-secondary'}`}
            aria-expanded={controlPanelOpen}
            onClick={() => setControlPanelOpen((v) => !v)}
            title="Toggle graph control panel"
          >
            <Icon name="filters" size={14} /> Controls
          </button>

          <div className="v2-popover-anchor">
            <button
              className={`btn btn-sm ${filtersOpen || verifiedOnly || hiddenGroups.size > 0 ? 'btn-primary' : 'btn-secondary'}`}
              aria-expanded={filtersOpen}
              onClick={() => {
                setFiltersOpen((v) => !v);
                setMoreOpen(false);
                setAskOpen(false);
              }}
            >
              <Icon name="filters" size={14} /> Filters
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
          </div>

          <div className="v2-popover-anchor">
            <button
              className={`btn btn-sm ${askOpen ? 'btn-primary' : 'btn-secondary'}`}
              aria-expanded={askOpen}
              onClick={() => {
                setAskOpen((v) => !v);
                setFiltersOpen(false);
                setMoreOpen(false);
              }}
              title="AI-assisted graph exploration"
            >
              <Icon name="ask" size={14} /> Ask
            </button>

            {askOpen && (
              <div className="ask-graph-popover" role="dialog" aria-label="AI-assisted graph exploration">
                <div className="v2-pop-head">
                  <strong>AI Graph Exploration</strong>
                  <button type="button" className="v2-link-btn" onClick={() => setAskOpen(false)}>
                    Close
                  </button>
                </div>
                <div className="ask-quick-list">
                  {[
                    'Show authentication dependencies.',
                    'Trace this requirement.',
                    'Which tests cover this function?',
                    'Highlight modules affected by this change.',
                  ].map((prompt) => (
                    <button key={prompt} type="button" onClick={() => void handleAskGraph(prompt)}>
                      {prompt}
                    </button>
                  ))}
                </div>
                <form
                  style={{ display: 'flex', gap: 6 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleAskGraph(askQuery);
                  }}
                >
                  <input
                    type="text"
                    value={askQuery}
                    onChange={(e) => setAskQuery(e.target.value)}
                    placeholder="Ask about this graph…"
                    style={{ flex: 1, fontSize: 12.5, padding: '6px 8px' }}
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={askLoading}>
                    {askLoading ? '…' : 'Ask'}
                  </button>
                </form>
                {askResult && (
                  <div style={{ fontSize: 12, color: askResult.error ? 'var(--warning)' : 'var(--text-secondary)', lineHeight: 1.45 }}>
                    {askResult.error || askResult.text}
                  </div>
                )}
              </div>
            )}
          </div>

          <button
            className={`btn btn-sm ${demoStep !== null ? 'btn-primary' : 'btn-secondary'}`}
            onClick={() => {
              if (demoStep !== null) {
                setDemoStep(null);
                setDemoPaused(false);
              } else {
                setDemoPaused(false);
                applyDemoStep(0);
              }
            }}
            title="Start interactive guided demonstration"
          >
            <Icon name="play" size={13} /> Demo
          </button>

          <div className="v2-popover-anchor">
            <button
              className={`btn btn-sm ${moreOpen ? 'btn-primary' : 'btn-secondary'}`}
              aria-expanded={moreOpen}
              aria-label="More graph actions"
              onClick={() => {
                setMoreOpen((v) => !v);
                setFiltersOpen(false);
                setAskOpen(false);
              }}
            >
              <Icon name="more" size={15} />
            </button>

            {moreOpen && (
              <div className="v2-overflow-menu" role="menu" aria-label="More graph actions">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFocusNeighborsMode((v) => !v);
                    setMoreOpen(false);
                  }}
                >
                  {focusNeighborsMode ? 'Show all neighbors' : 'Isolate neighbors'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFocusMode((v) => !v);
                    setMoreOpen(false);
                  }}
                >
                  {focusMode ? 'Exit fullscreen' : 'Fullscreen presentation (F)'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const allKeys = allGroupLegend.map((g) => g.key);
                    setCollapsedGroups(allCollapsed ? new Set() : new Set(allKeys));
                    setMoreOpen(false);
                  }}
                >
                  {allCollapsed ? 'Expand all clusters' : 'Collapse all clusters'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setGroupBy((g) => (g === 'Module' ? 'Type' : 'Module'));
                    setHiddenGroups(new Set());
                    setCollapsedGroups(new Set());
                    setMoreOpen(false);
                  }}
                >
                  Group by: {groupBy === 'Module' ? 'Entity Type' : 'Module / Folder'}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setError('');
                    setLoading(true);
                    setFullGraph(!fullGraph);
                    setHoverNode(null);
                    setMoreOpen(false);
                  }}
                >
                  {fullGraph ? 'Show preview graph' : 'Load full graph'}
                </button>
              </div>
            )}
          </div>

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

      {(impactNodeId || (pathStartId && !pathEndId) || multiSelectedIds.size > 1) && (
        <div className="v2-mode-banner" role="status">
          {impactNodeId ? (
            <>
              <span>
                <strong>Potential impact</strong> · {impactIds.size} review candidates within 2 hops (not confirmed failures)
              </span>
              <button className="btn btn-sm btn-secondary" onClick={() => setImpactNodeId(null)}>
                End analysis
              </button>
            </>
          ) : pathStartId && !pathEndId ? (
            <>
              <span>
                <strong>Path trace</strong> · Click any target entity on the graph to trace shortest path
              </span>
              <button className="btn btn-sm btn-secondary" onClick={() => setPathStartId(null)}>
                Cancel
              </button>
            </>
          ) : (
            <>
              <span>
                <strong>{multiSelectedIds.size} entities selected</strong> (Shift+Click to toggle)
              </span>
              <button className="btn btn-sm btn-secondary" onClick={() => setMultiSelectedIds(new Set())}>
                Clear selection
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
          <aside className="spatial-feed" aria-label="Synchronized repository explorer">
            <div className="spatial-card">
              <div className="spatial-card-head">
                <strong>Repository Explorer</strong>
                <span className="spatial-badge">{totalNodeCount}</span>
              </div>
              <div className="spatial-feed-list" style={{ maxHeight: '58vh' }}>
                {repoTree.map((group) => {
                  const isExpanded = expandedFolders.has(group.key);
                  return (
                    <div key={group.key} className="repo-tree-group">
                      <button
                        type="button"
                        className="repo-tree-folder"
                        onClick={() => {
                          setExpandedFolders((prev) => {
                            const next = new Set(prev);
                            if (next.has(group.key)) next.delete(group.key);
                            else next.add(group.key);
                            return next;
                          });
                        }}
                      >
                        <span className="v2-dot" style={{ background: group.color }} />
                        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {group.label}
                        </span>
                        <span className="spatial-row-meta">{group.items.length}</span>
                      </button>
                      {isExpanded && (
                        <div className="repo-tree-children">
                          {group.items.slice(0, 40).map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              className={`spatial-feed-row ${selectedNode?.id === item.id ? 'active' : ''}`}
                              onClick={() => selectEntityFromTree(item)}
                            >
                              <span className="spatial-row-name">{item.name}</span>
                              <span className="spatial-row-meta">{formatTypeLabel(item.type)}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </aside>
        )}

        <div
          className="graph-viewport v2-canvas-wrap"
          role="region"
          aria-label="Knowledge graph. Click an entity to inspect, double-click a cluster to expand or collapse."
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
              multiSelectedIds={barResult ? new Set([...multiSelectedIds, ...barResult.nodeIds]) : multiSelectedIds}
              hoverId={hoverNode?.id ?? null}
              impactIds={barResult && barResult.nodeIds.length > 0 ? new Set([...impactIds, ...barResult.nodeIds]) : impactIds}
              impactActive={Boolean(impactNodeId) || Boolean(barResult && barResult.nodeIds.length > 0)}
              tracedNodeIds={tracedPath?.nodeIds ?? []}
              tracedEdgeKeys={tracedPath?.edgeKeys ?? new Set()}
              focusNeighborsMode={focusNeighborsMode}
              collapsedGroups={collapsedGroups}
              nodeSizeScale={nodeSizeScale}
              edgeVisibility={edgeVisibility}
              labelDensity={labelDensity}
              repulsionStrength={repulsionStrength}
              animSpeed={animSpeed}
              showRelationships={showRelationships}
              showDirectionalFlow={showDirectionalFlow}
              showClusterBoundaries={showClusterBoundaries}
              colorBy={colorBy}
              onSelectNode={handleSelectNode}
              onDoubleClickNode={handleDoubleClickNode}
              onContextMenuNode={(node, pos) => setContextMenu({ node, x: pos.x, y: pos.y })}
              onHoverNode={(n, pos) => {
                setHoverNode(n);
                setHoverPos(pos);
              }}
              onToggleCollapseGroup={toggleCollapseGroup}
              onZoomChange={setZoomPct}
              onSemanticTierChange={setSemanticTier}
            />
          )}

          {demoStep !== null && (
            <div className="guided-demo-dock" role="region" aria-label="Guided presentation mode">
              <div className="guided-demo-head">
                <strong>{DEMO_STEPS[demoStep].title}</strong>
                <span>
                  Step {demoStep + 1} / {DEMO_STEPS.length}
                </span>
              </div>
              <p>{DEMO_STEPS[demoStep].desc}</p>
              <div className="guided-demo-actions">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={demoStep === 0}
                  onClick={() => applyDemoStep(Math.max(0, demoStep - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setDemoPaused((p) => !p)}
                >
                  {demoPaused ? 'Resume' : 'Pause'}
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => {
                    if (demoStep >= DEMO_STEPS.length - 1) applyDemoStep(0);
                    else applyDemoStep(demoStep + 1);
                  }}
                >
                  {demoStep >= DEMO_STEPS.length - 1 ? 'Replay' : 'Next'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => {
                    setDemoStep(null);
                    setDemoPaused(false);
                  }}
                >
                  Exit
                </button>
              </div>
            </div>
          )}

          {hoverNode && hoverPos && !contextMenu && (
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

          {contextMenu && (
            <div
              className="v2-context-menu"
              role="menu"
              style={{ left: Math.max(8, contextMenu.x), top: Math.max(8, contextMenu.y) }}
            >
              {contextMenu.node ? (
                contextMenu.node.isClusterHub && contextMenu.node.clusterKey ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      toggleCollapseGroup(contextMenu.node!.clusterKey!);
                      setContextMenu(null);
                    }}
                  >
                    {collapsedGroups.has(contextMenu.node.clusterKey) ? 'Expand cluster' : 'Collapse cluster'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleSelectNode(contextMenu.node!, false);
                        setContextMenu(null);
                      }}
                    >
                      Inspect entity
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleSelectNode(contextMenu.node!, false);
                        setFocusNeighborsMode(true);
                        setContextMenu(null);
                      }}
                    >
                      Isolate neighbors
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setImpactNodeId(contextMenu.node!.id);
                        setContextMenu(null);
                      }}
                    >
                      What could be affected?
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        navigate(`/projects/${projectId}/editor?nodeId=${encodeURIComponent(contextMenu.node!.id)}`);
                        setContextMenu(null);
                      }}
                    >
                      Open in Code Editor
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setPathStartId(contextMenu.node!.id);
                        setPathEndId(null);
                        setContextMenu(null);
                      }}
                    >
                      Trace path from here
                    </button>
                  </>
                )
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      flowRef.current?.fit();
                      setContextMenu(null);
                    }}
                  >
                    Fit graph to view
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const allKeys = allGroupLegend.map((g) => g.key);
                      setCollapsedGroups(allCollapsed ? new Set() : new Set(allKeys));
                      setContextMenu(null);
                    }}
                  >
                    {allCollapsed ? 'Expand all clusters' : 'Collapse all clusters'}
                  </button>
                </>
              )}
            </div>
          )}

          <div className="graph-bottom-dock">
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

            {!demoStep && !tracedPath ? (
              <div className="nexus-search-dock" role="search" aria-label="Graph search and AI investigation">
                {barResult && (
                  <div className="nexus-search-result">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span className="nexus-result-badge">
                        {barResult.source === 'ai' ? 'AI Verified' : 'Deterministic Graph Query'} · {barResult.nodeIds.length} match(es)
                      </span>
                      <button
                        type="button"
                        className="v2-link-btn"
                        onClick={() => {
                          setBarResult(null);
                          setBarQuery('');
                        }}
                      >
                        Clear results
                      </button>
                    </div>
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--text-secondary)' }}>{barResult.summary}</p>
                  </div>
                )}
                <form
                  className="nexus-search-form"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const q = barQuery.trim();
                    if (!q || !graphData) return;
                    setBarLoading(true);
                    const ql = q.toLowerCase();
                    let matched: GraphNode[] = [];
                    let summary = '';

                    if (ql.includes('unmapped') && ql.includes('requirement')) {
                      const mappedReqs = new Set(
                        graphData.relationships
                          .filter((r) => r.type === 'IMPLEMENTED_BY' || r.type === 'VERIFIED_BY')
                          .map((r) => r.source)
                      );
                      matched = graphData.nodes.filter((n) => n.type === 'REQUIREMENT' && !mappedReqs.has(n.id));
                      summary = `Found ${matched.length} unmapped requirement(s) lacking IMPLEMENTED_BY or VERIFIED_BY links.`;
                    } else if (ql.includes('test')) {
                      const targetTokens = ql.replace(/show|tests|connected|to|this|module|which/g, '').trim().split(/\s+/).filter(Boolean);
                      matched = graphData.nodes.filter(
                        (n) => n.type.startsWith('TEST_') && (targetTokens.length === 0 || targetTokens.some((t) => n.name.toLowerCase().includes(t) || String(n.properties?.path ?? '').toLowerCase().includes(t)))
                      );
                      summary = `Highlighted ${matched.length} test entity(ies) matching query.`;
                    } else {
                      const tokens = ql.split(/\s+/).filter((t) => t.length > 2 && !['show', 'which', 'what', 'call', 'calls', 'dependencies', 'affected', 'find'].includes(t));
                      matched = graphData.nodes.filter((n) => {
                        const hay = `${n.name} ${n.type} ${String(n.properties?.path ?? '')}`.toLowerCase();
                        return tokens.length > 0 ? tokens.some((t) => hay.includes(t)) : hay.includes(ql);
                      });
                      summary = matched.length > 0
                        ? `Matched ${matched.length} entity(ies): ${matched.slice(0, 4).map((m) => m.name).join(', ')}${matched.length > 4 ? '…' : ''}.`
                        : `No entities matched "${q}" in the current graph.`;
                    }

                    if (matched.length > 0) {
                      setCollapsedGroups((prev) => {
                        const next = new Set(prev);
                        for (const m of matched) {
                          const gk = groupBy === 'Module' ? getModuleGroup(m) : m.type;
                          next.delete(gk);
                        }
                        return next;
                      });
                      window.setTimeout(() => flowRef.current?.focusNode(matched[0].id, 1.45), 140);
                    }

                    if (ql.includes('?') || ql.startsWith('show ') || ql.startsWith('which ')) {
                      try {
                        const aiRes = await api.askProject(projectId!, q);
                        if (aiRes.answer?.status === 'generated' && aiRes.answer.claims.length > 0) {
                          setBarResult({
                            label: q,
                            summary: aiRes.answer.claims[0].text,
                            nodeIds: matched.map((m) => m.id),
                            source: 'ai',
                          });
                          setBarLoading(false);
                          return;
                        }
                      } catch {
                        // Deterministic fallback below
                      }
                    }

                    setBarResult({
                      label: q,
                      summary,
                      nodeIds: matched.map((m) => m.id),
                      source: 'deterministic',
                    });
                    setBarLoading(false);
                  }}
                >
                  <Icon name="search" size={14} />
                  <input
                    type="text"
                    value={barQuery}
                    onChange={(e) => setBarQuery(e.target.value)}
                    placeholder="Find a function or ask about your repository…"
                    aria-label="Find a function or ask about your repository"
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={barLoading || !barQuery.trim()}>
                    {barLoading ? 'Querying…' : 'Investigate'}
                  </button>
                </form>
              </div>
            ) : (
              <div />
            )}

            <div className="v2-zoom-pill">
            <span className="semantic-tier-badge" title="Semantic zoom level">
              {semanticTier}
            </span>
            <button type="button" onClick={() => flowRef.current?.zoomOut()} title="Zoom out" aria-label="Zoom out">
              <Icon name="minus" size={14} />
            </button>
            <button type="button" className="v2-zoom-pct" onClick={() => flowRef.current?.zoomReset()} title="Reset zoom to 100%">
              {zoomPct}%
            </button>
            <button type="button" onClick={() => flowRef.current?.zoomIn()} title="Zoom in" aria-label="Zoom in">
              <Icon name="plus" size={14} />
            </button>
            <span className="v2-sep" />
            <button
              type="button"
              onClick={() => {
                setFocusNeighborsMode(false);
                flowRef.current?.fit();
              }}
              title="Reset view and fit graph to overview"
            >
              Fit
            </button>
            <button type="button" onClick={() => setMotion((v) => !v)} title="Toggle particle & physics motion">
              <Icon name={motion ? 'pause' : 'play'} size={13} />
            </button>
            <button
              type="button"
              aria-pressed={showLabels}
              onClick={() => setShowLabels((v) => !v)}
              title="Toggle floating labels"
            >
              <Icon name={showLabels ? 'eye' : 'eyeOff'} size={13} />
            </button>
          </div>
          </div>

          {tracedPath && (
            <div className="v2-trace-dock cinematic-dock" role="region" aria-label="Cinematic traceability playback">
              <div className="cinematic-breadcrumbs">
                {tracedPath.nodeIds.map((id, i) => {
                  const name = nodes.find((n) => n.id === id)?.name ?? id;
                  return (
                    <span key={id} className="crumb-item">
                      <button
                        type="button"
                        className={i === pathStepIdx ? 'active' : ''}
                        onClick={() => setPathStepIdx(i)}
                      >
                        {name}
                      </button>
                      {i < tracedPath.nodeIds.length - 1 && <Icon name="next" size={12} />}
                    </span>
                  );
                })}
              </div>
              <div className="cinematic-controls">
                <button
                  type="button"
                  onClick={() => setPathStepIdx((i) => Math.max(0, i - 1))}
                  disabled={pathStepIdx === 0}
                  title="Previous step"
                >
                  <Icon name="skipBack" size={13} />
                </button>
                <button type="button" onClick={() => setIsPathPlaying((p) => !p)}>
                  <Icon name={isPathPlaying ? 'pause' : 'play'} size={13} /> {isPathPlaying ? 'Pause' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setPathStepIdx(0);
                    setIsPathPlaying(true);
                  }}
                  title="Replay traversal"
                >
                  <Icon name="reset" size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setPathStepIdx((i) => Math.min(tracedPath.nodeIds.length - 1, i + 1))}
                  disabled={pathStepIdx >= tracedPath.nodeIds.length - 1}
                  title="Next step"
                >
                  <Icon name="skipForward" size={13} />
                </button>
                <button
                  type="button"
                  onClick={() => setPlaySpeed((s) => (s === 0.5 ? 1 : s === 1 ? 2 : 0.5))}
                  title="Playback speed"
                >
                  {playSpeed}×
                </button>
                <span className="v2-dock-step">
                  {pathStepIdx + 1}/{tracedPath.nodeIds.length} · {activeTraceStepExplanation}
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
                  onClick={() => {
                    setPathStartId(null);
                    setPathEndId(null);
                    setIsPathPlaying(false);
                  }}
                >
                  <Icon name="close" size={13} />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Nexus OS Right-Side Graph Control Panel */}
        {controlPanelOpen && !selectedNode && (
          <aside className="nexus-control-panel" aria-label="Graph control panel">
            <div className="nexus-panel-head">
              <strong>GRAPH CONTROLS</strong>
              <button type="button" className="btn-icon" onClick={() => setControlPanelOpen(false)} aria-label="Close control panel">
                <Icon name="close" size={14} />
              </button>
            </div>

            <div className="nexus-panel-section">
              <div className="nexus-sec-label">LAYOUT</div>
              <div className="nexus-layout-grid">
                {(['Radial', 'Orbit', 'Hex', 'Force'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    className={`nexus-choice-btn ${layout === m ? 'active' : ''}`}
                    onClick={() => setLayout(m)}
                  >
                    {m}
                  </button>
                ))}
              </div>
              <div className="nexus-more-layouts">
                <button
                  type="button"
                  className={`nexus-choice-btn ${layout === 'Clustered' ? 'active' : ''}`}
                  onClick={() => setLayout('Clustered')}
                >
                  Clustered
                </button>
                <button
                  type="button"
                  className={`nexus-choice-btn ${layout === 'Layers' ? 'active' : ''}`}
                  onClick={() => setLayout('Layers')}
                >
                  Layers
                </button>
              </div>
            </div>

            <div className="nexus-panel-section">
              <div className="nexus-sec-label">THEME</div>
              <div className="nexus-layout-grid">
                {THEME_LIST.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={`nexus-choice-btn ${themeId === t.id ? 'active' : ''}`}
                    onClick={() => setThemeId(t.id as ThemeId)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="nexus-panel-section">
              <div className="nexus-sec-label">COLOUR BY</div>
              <div className="nexus-layout-grid">
                {(
                  [
                    ['type', 'Entity type'],
                    ['module', 'Module'],
                    ['impact', 'Impact'],
                    ['verification', 'Verification'],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`nexus-choice-btn ${colorBy === id ? 'active' : ''}`}
                    onClick={() => setColorBy(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="nexus-panel-section nexus-sliders">
              <label>
                <span>NODE SIZE <b>{nodeSizeScale.toFixed(1)}×</b></span>
                <input type="range" min={0.6} max={1.8} step={0.1} value={nodeSizeScale} onChange={(e) => setNodeSizeScale(Number(e.target.value))} />
              </label>
              <label>
                <span>EDGE VISIBILITY <b>{Math.round(edgeVisibility * 100)}%</b></span>
                <input type="range" min={0.1} max={1} step={0.05} value={edgeVisibility} onChange={(e) => setEdgeVisibility(Number(e.target.value))} />
              </label>
              <label>
                <span>LABEL DENSITY <b>{Math.round(labelDensity * 100)}%</b></span>
                <input type="range" min={0.2} max={1} step={0.05} value={labelDensity} onChange={(e) => setLabelDensity(Number(e.target.value))} />
              </label>
              {layout === 'Force' && (
                <label>
                  <span>REPULSION <b>{repulsionStrength.toFixed(1)}×</b></span>
                  <input type="range" min={0.4} max={2.2} step={0.1} value={repulsionStrength} onChange={(e) => setRepulsionStrength(Number(e.target.value))} />
                </label>
              )}
              <label>
                <span>ANIMATION SPEED <b>{animSpeed.toFixed(1)}×</b></span>
                <input type="range" min={0.4} max={2.0} step={0.1} value={animSpeed} onChange={(e) => setAnimSpeed(Number(e.target.value))} />
              </label>
            </div>

            <div className="nexus-panel-section nexus-toggles">
              <div className="nexus-sec-label">CONTROLS</div>
              <label><input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> Show labels</label>
              <label><input type="checkbox" checked={showRelationships} onChange={(e) => setShowRelationships(e.target.checked)} /> Show relationships</label>
              <label><input type="checkbox" checked={showDirectionalFlow} onChange={(e) => setShowDirectionalFlow(e.target.checked)} /> Show directional flow</label>
              <label><input type="checkbox" checked={focusNeighborsMode} onChange={(e) => setFocusNeighborsMode(e.target.checked)} /> Highlight neighbours</label>
              <label><input type="checkbox" checked={showClusterBoundaries} onChange={(e) => setShowClusterBoundaries(e.target.checked)} /> Show cluster boundaries</label>
              <label><input type="checkbox" checked={!motion} onChange={(e) => setMotion(!e.target.checked)} /> Pause motion</label>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ marginTop: 6 }}
                onClick={() => {
                  setNodeSizeScale(1);
                  setEdgeVisibility(1);
                  setLabelDensity(0.85);
                  setRepulsionStrength(1);
                  setAnimSpeed(1);
                  setShowLabels(true);
                  setShowRelationships(true);
                  setShowDirectionalFlow(true);
                  setShowClusterBoundaries(true);
                  flowRef.current?.fit();
                }}
              >
                Reset layout
              </button>
            </div>
          </aside>
        )}

        {selectedNode && (
          <NodeCard
            onExplore={() => focus(selectedNode.id)}
            onImpact={() => setImpactNodeId((cur) => (cur === selectedNode.id ? null : selectedNode.id))}
            isImpactActive={impactNodeId === selectedNode.id}
            onFocusCamera={() => {
              setFocusNeighborsMode(true);
              const rightInset = typeof window !== 'undefined' && window.innerWidth > 900 ? 340 : 0;
              flowRef.current?.focusNode(selectedNode.id, 1.65, undefined, rightInset);
            }}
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
