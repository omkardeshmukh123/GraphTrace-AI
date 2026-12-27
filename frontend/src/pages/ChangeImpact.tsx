import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api, isDemoMode } from '../api';
import type { GraphView, ProjectSummary } from '../api';
import FlowGraphCanvas from '../components/FlowGraphCanvas';
import type { FlowGraphHandle } from '../components/FlowGraphCanvas';
import { Icon } from '../components/Icon';
import { computeGraphLayout, edgePairKey, formatTypeLabel } from '../graphLayout';
import type { PositionedNode } from '../graphLayout';
import { discardAllDrafts, loadProjectDrafts, markDraftsAnalyzed } from '../draftStore';
import { analyzeImpact, buildImpactReportJson, diffGraphs, fromStoredImpact } from '../impactEngine';
import ImpactAssessment from '../components/ImpactAssessment';
import type { DraftImpactReport, ImpactedEntity, ImpactStep, StoredImpact } from '../impactEngine';
import { analyzeSemanticFileDiff, buildDraftGraphOverlay } from '../semanticAnalyzer';
import type { SemanticFileDiff } from '../semanticAnalyzer';
import { nodeColor } from '../nodeColors';
import RevisionComparison from './RevisionComparison';
import './ChangeImpact.css';

type ImpactMode = 'editor' | 'entity' | 'snapshot' | 'requirement';
type ImpactLayoutKind = 'wave' | 'radial' | 'flow';
type GraphCompareMode = 'impact' | 'original' | 'modified' | 'diff' | 'split';
type BottomTab = 'apis' | 'impacted' | 'tests' | 'requirements' | 'docs' | 'files' | 'diff' | 'diagnostics';

function EvidencePath({ path, graph }: { path: ImpactStep[]; graph: GraphView | null }) {
  const name = (id: string) => graph?.nodes.find(node => node.id === id)?.name ?? id;
  return <ol>
    {path.map((step, index) => {
      const edge = step.relationship;
      return <li key={index}>
        {edge ? `${name(edge.source)} → ${edge.type} → ${name(edge.target)}` : `${name(step.fromId)} · ${step.edgeType} · ${name(step.toId)}`}
        {edge && <small> · {String(edge.properties?.provenance ?? 'Stored edge')}</small>}
      </li>;
    })}
  </ol>;
}

export default function ChangeImpact() {
  const { projectId = 'ecommerce-platform' } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const initialMode = (searchParams.get('mode') as ImpactMode) || 'entity';
  const [mode, setMode] = useState<ImpactMode>(initialMode);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [graphData, setGraphData] = useState<GraphView | null>(null);
  const [compareProjectId, setCompareProjectId] = useState<string>('');
  const [compareGraph, setCompareGraph] = useState<GraphView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [drafts, setDrafts] = useState(() => loadProjectDrafts(projectId));
  const [selectedEntityId, setSelectedEntityId] = useState<string>(searchParams.get('entityId') ?? '');
  const [selectedReqId, setSelectedReqId] = useState<string>('');
  const [entitySearch, setEntitySearch] = useState('');
  const [maxDepth, setMaxDepth] = useState<number>(2);
  const [isolateAffected, setIsolateAffected] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);

  // Cinematic propagation state
  const [waveStep, setWaveStep] = useState<number>(3); // 0=seeds, 1=direct, 2=indirect, 3=all+tests+reqs
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<0.5 | 1 | 2>(1);
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [motion, setMotion] = useState(!reduced);

  const [selectedItem, setSelectedImpacted] = useState<ImpactedEntity | null>(null);
  const [storedImpact, setStoredImpact] = useState<{ key: string; result?: StoredImpact; error?: string } | null>(null);
  const [draftImpact, setDraftImpact] = useState<{ key: string; result?: DraftImpactReport; error?: string } | null>(null);
  const [publishingDraft, setPublishingDraft] = useState(false);
  const [publicationError, setPublicationError] = useState('');
  const [retryImpact, setRetryImpact] = useState(0);
  const [bottomTab, setBottomTab] = useState<BottomTab>('impacted');
  const [impactLayoutKind, setImpactLayoutKind] = useState<ImpactLayoutKind>('radial');
  const [editorCompareMode, setGraphCompareMode] = useState<GraphCompareMode>('impact');
  const graphCompareMode = mode === 'editor' ? editorCompareMode : 'impact';
  const [semanticDiffs, setSemanticDiffs] = useState<Record<string, SemanticFileDiff>>({});
  const [aiExplain, setAiExplain] = useState<{ label: string; text: string; source: 'ai' | 'deterministic'; scope: string; citations?: string[] } | null>(null);
  const [aiLoading, setAiLoading] = useState(false);

  const flowRef = useRef<FlowGraphHandle>(null);
  const beforeFlowRef = useRef<FlowGraphHandle>(null);

  useEffect(() => {
    let active = true;

    Promise.all([api.getGraph(projectId), api.listProjects()])
      .then(([g, projList]) => {
        if (!active) return;
        setGraphData(g);
        setProjects(projList);
        const other = projList.find((p) => p.id !== projectId);
        if (other) setCompareProjectId(other.id);

        if (g.nodes.length) {
          const preferred =
            g.nodes.find((n) => n.name.includes('Payment') || n.name.includes('Stripe')) ??
            g.nodes.find((n) => n.type === 'CLASS' || n.type === 'SERVICE' || n.type === 'FILE') ??
            g.nodes[0];
          setSelectedEntityId(previous => g.nodes.some(node => node.id === previous) ? previous : preferred.id);
        }
        const firstReq = g.nodes.find((n) => n.type === 'REQUIREMENT');
        setSelectedReqId(previous => g.nodes.some(node => node.id === previous && node.type === 'REQUIREMENT')
          ? previous : firstReq?.id ?? '');
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Failed to load impact data');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [projectId]);

  useEffect(() => {
    if (!isDemoMode || mode !== 'snapshot' || !compareProjectId) return;
    let active = true;
    api
      .getGraph(compareProjectId)
      .then((g) => {
        if (active) setCompareGraph(g);
      })
      .catch(() => {
        if (active) setCompareGraph(null);
      });
    return () => {
      active = false;
    };
  }, [mode, compareProjectId]);

  const modifiedFileList = useMemo(() => Object.values(drafts), [drafts]);

  // Run AST semantic diffing across modified draft files
  useEffect(() => {
    if (modifiedFileList.length === 0) return;
    let cancelled = false;
    void Promise.all(
      modifiedFileList.map(async (d) => [d.path, await analyzeSemanticFileDiff(d.path, d.original, d.draft)] as const)
    ).then((entries) => {
      if (!cancelled) setSemanticDiffs(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [modifiedFileList]);

  const activeSemanticDiffs = useMemo(
    () => (modifiedFileList.length === 0 ? {} : semanticDiffs),
    [modifiedFileList.length, semanticDiffs]
  );

  const draftOverlay = useMemo(() => {
    if (!graphData || mode !== 'editor') return null;
    return buildDraftGraphOverlay(graphData, modifiedFileList, activeSemanticDiffs);
  }, [graphData, mode, modifiedFileList, activeSemanticDiffs]);

  const storedMode = !isDemoMode && (mode === 'entity' || mode === 'requirement');
  const storedSeed = mode === 'requirement' ? selectedReqId : selectedEntityId;
  const impactKey = storedMode && graphData?.project_id === projectId && storedSeed
    ? JSON.stringify([projectId, storedSeed, maxDepth]) : '';
  useEffect(() => {
    if (!impactKey) return;
    const controller = new AbortController();
    api.getImpact(projectId, storedSeed, maxDepth, controller.signal).then(result => {
      if (!controller.signal.aborted) setStoredImpact({ key: impactKey, result });
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) setStoredImpact({ key: impactKey, error: err instanceof Error ? err.message : 'Impact request failed' });
    });
    return () => controller.abort();
  }, [impactKey, projectId, storedSeed, maxDepth, retryImpact]);
  const currentStoredImpact = storedImpact?.key === impactKey ? storedImpact : null;
  const backendDraftMode = !isDemoMode && mode === 'editor' && modifiedFileList.length > 0;
  const draftFiles = useMemo(() => modifiedFileList.map(({path, original, draft}) => ({path, original, draft})), [modifiedFileList]);
  const draftKey = backendDraftMode ? JSON.stringify([projectId, maxDepth, draftFiles, retryImpact]) : '';
  useEffect(() => {
    if (!draftKey) return;
    const controller = new AbortController();
    api.getDraftImpact(projectId, draftFiles, maxDepth, controller.signal).then(result => {
      if (!controller.signal.aborted) setDraftImpact({key: draftKey, result});
    }).catch((err: unknown) => {
      if (!controller.signal.aborted) setDraftImpact({key: draftKey, error: err instanceof Error ? err.message : 'Draft analysis failed'});
    });
    return () => controller.abort();
  }, [draftKey, projectId, draftFiles, maxDepth]);
  const currentDraftImpact = draftImpact?.key === draftKey ? draftImpact : null;
  const impactPending = (storedMode && Boolean(impactKey) && !currentStoredImpact) || (backendDraftMode && !currentDraftImpact);
  const impactUnavailable = (storedMode && !currentStoredImpact?.result) || (backendDraftMode && !currentDraftImpact?.result);

  const activeGraph = useMemo(() => {
    if (!graphData) return null;
    if (graphCompareMode === 'original' || !draftOverlay) return graphData;
    return draftOverlay.draftGraph;
  }, [graphData, graphCompareMode, draftOverlay]);

  // Resolve seed IDs based on active investigation mode (including temporary draft nodes)
  const seedIds = useMemo(() => {
    const g = activeGraph ?? graphData;
    if (!g) return [] as string[];
    if (mode === 'snapshot') return [];
    if (mode === 'editor') {
      if (backendDraftMode) return currentDraftImpact?.result?.seeds.map(node => node.id) ?? [];
      const pathSet = new Set(modifiedFileList.map((d) => d.path));
      const matched = g.nodes.filter(
        (n) => typeof n.properties?.path === 'string' && pathSet.has(n.properties.path.replaceAll('\\', '/'))
      );
      return matched.map((n) => n.id);
    }
    if (mode === 'requirement') {
      return selectedReqId ? [selectedReqId] : [];
    }
    return selectedEntityId ? [selectedEntityId] : [];
  }, [activeGraph, graphData, mode, modifiedFileList, selectedEntityId, selectedReqId, backendDraftMode, currentDraftImpact]);

  const impactResult = useMemo(() => {
    if (storedMode) return currentStoredImpact?.result
      ? fromStoredImpact(currentStoredImpact.result) : analyzeImpact([], [], [], maxDepth);
    if (backendDraftMode) return currentDraftImpact?.result
      ? fromStoredImpact(currentDraftImpact.result) : analyzeImpact([], [], [], maxDepth);
    const g = activeGraph ?? graphData;
    if (!g) {
      return analyzeImpact([], [], [], maxDepth);
    }
    return analyzeImpact(seedIds, g.nodes, g.relationships, maxDepth, 200);
  }, [activeGraph, graphData, seedIds, maxDepth, storedMode, currentStoredImpact, backendDraftMode, currentDraftImpact]);
  const dependents = [...impactResult.directDependents, ...impactResult.transitiveDependents];
  const affectedApis = dependents.filter(item => item.node.type === 'API_ENDPOINT');
  const displayedDependents = bottomTab === 'apis' ? affectedApis : dependents;
  const selectedImpacted = selectedItem && [
    ...impactResult.directDependents, ...impactResult.transitiveDependents,
    ...impactResult.connectedRequirements, ...impactResult.relatedDocs,
  ].find(item => item.node.id === selectedItem.node.id);

  const snapshotDiff = useMemo(() => {
    if (mode !== 'snapshot' || !graphData || !compareGraph || graphData.project_id !== compareGraph.project_id) return null;
    return diffGraphs(compareGraph, graphData);
  }, [mode, graphData, compareGraph]);

  // Wave-filtered impact IDs for cinematic propagation
  const visibleWaveImpactIds = useMemo(() => {
    const set = new Set<string>(impactResult.seedIds);
    if (waveStep >= 1) {
      for (const d of impactResult.directDependents) set.add(d.node.id);
    }
    if (waveStep >= 2) {
      for (const d of impactResult.transitiveDependents) set.add(d.node.id);
    }
    if (waveStep >= 3) {
      for (const t of impactResult.affectedTests) set.add(t.testNode.id);
      for (const r of impactResult.connectedRequirements) set.add(r.node.id);
      for (const d of impactResult.relatedDocs) set.add(d.node.id);
    }
    return set;
  }, [impactResult, waveStep]);

  const activeFlowLayout = impactLayoutKind === 'flow' ? 'Layers' : impactLayoutKind === 'radial' ? 'Radial' : 'Clustered';

  const laidOut = useMemo(() => {
    const g = activeGraph ?? graphData;
    if (!g) return { nodes: [] as PositionedNode[], edges: [] };
    const isDiffView = graphCompareMode === 'diff' || graphCompareMode === 'modified' || graphCompareMode === 'split';
    const nodesToShow = !isDiffView && isolateAffected && visibleWaveImpactIds.size > 0
      ? g.nodes.filter((n) => visibleWaveImpactIds.has(n.id))
      : g.nodes;
    const idSet = new Set(nodesToShow.map((n) => n.id));
    const rels = g.relationships.filter((e) => idSet.has(e.source) && idSet.has(e.target));
    return computeGraphLayout(nodesToShow, rels, activeFlowLayout, new Set(), 'Module');
  }, [activeGraph, graphData, graphCompareMode, isolateAffected, visibleWaveImpactIds, activeFlowLayout]);

  const originalLaidOut = useMemo(() => {
    if (!graphData || graphCompareMode !== 'split') return { nodes: [] as PositionedNode[], edges: [] };
    return computeGraphLayout(graphData.nodes, graphData.relationships, 'Clustered', new Set(), 'Module');
  }, [graphData, graphCompareMode]);

  const diffColorMap = useMemo(() => {
    const nodeOverrides: Record<string, string> = {};
    const edgeOverrides: Record<string, string> = {};
    const dashedKeys = new Set<string>();
    const isDiffHighlight = graphCompareMode === 'diff' || graphCompareMode === 'modified' || graphCompareMode === 'split';
    if (graphCompareMode === 'impact') {
      for (const sid of impactResult.seedIds) nodeOverrides[sid] = '#FF9857';
      for (const d of impactResult.directDependents) nodeOverrides[d.node.id] = '#E7B47D';
      for (const d of impactResult.transitiveDependents) nodeOverrides[d.node.id] = '#B9D0E3';
      for (const t of impactResult.affectedTests) nodeOverrides[t.testNode.id] = '#8BC5B0';
      for (const r of impactResult.connectedRequirements) nodeOverrides[r.node.id] = '#E6BDD0';
      if (draftOverlay) {
        for (const rem of draftOverlay.diff.removedNodeIds) nodeOverrides[rem] = '#E07A7A';
      }
    }
    if (isDiffHighlight && draftOverlay) {
      for (const n of draftOverlay.draftGraph.nodes) {
        if (draftOverlay.diff.addedNodeIds.has(n.id)) nodeOverrides[n.id] = '#10b981';
        else if (draftOverlay.diff.removedNodeIds.has(n.id)) nodeOverrides[n.id] = '#ef4444';
        else if (draftOverlay.diff.modifiedNodeIds.has(n.id)) nodeOverrides[n.id] = '#f59e0b';
        else if (graphCompareMode === 'diff') nodeOverrides[n.id] = '#475569';
      }
    }
    for (const rel of draftOverlay?.draftGraph.relationships ?? []) {
      const k = `${rel.source}::${rel.type}::${rel.target}`;
      const pair = edgePairKey(rel.source, rel.target);
      if (draftOverlay?.diff.addedEdgeKeys.has(k)) {
        edgeOverrides[pair] = '#B9D0E3';
        dashedKeys.add(pair);
      } else if (draftOverlay?.diff.removedEdgeKeys.has(k)) {
        edgeOverrides[pair] = '#E07A7A';
        dashedKeys.add(pair);
      }
    }
    return { nodeOverrides, edgeOverrides, dashedKeys };
  }, [draftOverlay, graphCompareMode, impactResult]);

  const tracedEdgeKeys = useMemo(() => {
    const keys = new Set<string>();
    const list = selectedImpacted ? [selectedImpacted] : [...impactResult.directDependents, ...impactResult.transitiveDependents];
    for (const item of list) {
      if (!visibleWaveImpactIds.has(item.node.id)) continue;
      for (const step of item.path) {
        keys.add(edgePairKey(step.fromId, step.toId));
      }
    }
    return keys;
  }, [selectedImpacted, impactResult, visibleWaveImpactIds]);

  // Playback timer
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setWaveStep((prev) => {
        if (prev >= 3) {
          setIsPlaying(false);
          return 3;
        }
        return prev + 1;
      });
    }, Math.round(1100 / playSpeed));
    return () => window.clearInterval(timer);
  }, [isPlaying, playSpeed]);

  const handleAnalyzeClick = useCallback(() => {
    if (mode === 'editor') {
      setDrafts(markDraftsAnalyzed(projectId));
    }
    setWaveStep(0);
    setIsPlaying(!reduced);
    if (reduced) setWaveStep(3);
    if (seedIds[0]) {
      window.setTimeout(() => flowRef.current?.focusNode(seedIds[0], 1.45), 100);
    }
  }, [mode, projectId, reduced, seedIds]);

  const handleAskExplanation = async (promptLabel: string) => {
    const scope = JSON.stringify([projectId, mode, seedIds, maxDepth]);
    setAiLoading(true);
    const seedNames = seedIds
      .map((id) => graphData?.nodes.find((n) => n.id === id)?.name ?? id)
      .join(', ');
    const deterministic = `${promptLabel}: Changing ${seedNames || 'the selected entity'} may affect ${impactResult.directDependents.length} direct dependent(s), ${impactResult.transitiveDependents.length} transitive dependent(s), ${impactResult.affectedTests.length} test(s), and ${impactResult.connectedRequirements.length} requirement(s) based on ${storedMode || backendDraftMode ? 'stored graph paths' : 'stored and draft graph links'}.`;

    if (storedMode || backendDraftMode) {
      const selected = promptLabel.includes('tests') ? impactResult.affectedTests.map(item => `${item.testNode.name} (${item.reason})`) :
        promptLabel.includes('requirements') ? impactResult.connectedRequirements.map(item => `${item.node.name} (${item.reason})`) :
        [...impactResult.directDependents, ...impactResult.transitiveDependents].map(item => `${item.node.name} (${item.reason})`);
      const details = selected.length ? ` Review ${selected.join('; ')}.` : ' No matching review candidates were found within the selected bounds.';
      const fallback = {label: promptLabel, text: `${deterministic}${details}`, source: 'deterministic' as const, scope};
      try {
        const response = backendDraftMode
          ? await api.explainDraftImpact(projectId, draftFiles, maxDepth, promptLabel)
          : await api.explainImpact(projectId, storedSeed, maxDepth, promptLabel);
        if (response.answer.status === 'generated' && response.answer.claims.length) {
          setAiExplain({label: promptLabel, text: response.answer.claims.map(claim => claim.text).join(' '),
            source: 'ai', scope, citations: [...new Set(response.answer.claims.flatMap(claim => claim.citations))]});
        } else setAiExplain(fallback);
      } catch { setAiExplain(fallback); }
      finally { setAiLoading(false); }
      return;
    }

    try {
      const res = await api.askProject(projectId, `${promptLabel} for ${seedNames}`);
      if (res.answer?.status === 'generated' && res.answer.claims.length > 0) {
        setAiExplain({
          label: promptLabel,
          text: res.answer.claims.map((c) => c.text).join(' '),
          source: 'ai',
          scope,
        });
      } else {
        setAiExplain({ label: promptLabel, text: deterministic, source: 'deterministic', scope });
      }
    } catch {
      setAiExplain({ label: promptLabel, text: deterministic, source: 'deterministic', scope });
    } finally {
      setAiLoading(false);
    }
  };

  const handleExportJson = () => {
    const projectName = projects.find((p) => p.id === projectId)?.name ?? projectId;
    const report = buildImpactReportJson(
      projectId,
      projectName,
      mode,
      mode === 'editor' ? modifiedFileList.map((d) => d.path) : [],
      impactResult
    );
    const blob = new Blob([JSON.stringify(currentDraftImpact?.result ? {...report, draft_analysis: currentDraftImpact.result} : report, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${projectId}-impact-report.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleExportGraphPng = () => {
    const canvas = document.querySelector<HTMLCanvasElement>('.impact-canvas-card canvas.flow-canvas-el');
    if (!canvas) return;
    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `${projectId}-impact-graph.png`;
    a.click();
  };

  const publishDraft = async () => {
    setPublishingDraft(true);
    setPublicationError('');
    try {
      const revision = await api.createDraftRevision(projectId, draftFiles);
      navigate(`/projects/${encodeURIComponent(revision.id)}/change-impact?mode=snapshot&baseline=${encodeURIComponent(projectId)}`);
    } catch (reason) {
      setPublicationError(reason instanceof Error ? reason.message : 'Could not create draft revision');
    } finally {
      setPublishingDraft(false);
    }
  };

  if (loading) {
    return (
      <div className="page-container">
        <p role="status">Loading Change Impact engine…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page-container">
        <p role="alert">{error}</p>
      </div>
    );
  }

  const filteredEntities = (graphData?.nodes ?? [])
    .filter((n) => !entitySearch.trim() || n.name.toLowerCase().includes(entitySearch.toLowerCase()))
    .slice(0, 60);

  const requirementNodes = (graphData?.nodes ?? []).filter((n) => n.type === 'REQUIREMENT');
  const liveComparison = mode === 'snapshot' && !isDemoMode;

  return (
    <div className={`impact-page ${fullscreen ? 'impact-fullscreen' : ''}`}>
      {/* TOP HEADER */}
      <header className="impact-header">
        <div>
          <h1>Change Impact</h1>
          <p>{liveComparison ? 'Compare two stored repository snapshots and inspect detected changes.' : storedMode || backendDraftMode ? 'Potential impact from stored graph evidence. Review candidates before changing code.' : 'Frontend impact preview. Local draft suggestions and demo results are review candidates.'}</p>
        </div>
        <div className="impact-header-actions">
          <div className="ide-segmented" role="tablist" aria-label="Investigation mode">
            {(
              [
                ['editor', `Editor Changes (${modifiedFileList.length})`],
                ['entity', 'Entity Impact'],
                ['snapshot', 'Snapshot Comparison'],
                ['requirement', 'Requirement Impact'],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={mode === k}
                className={mode === k ? 'active' : ''}
                onClick={() => {
                  setMode(k);
                  setSearchParams(previous => {
                    const next = new URLSearchParams(previous);
                    next.set('mode', k);
                    return next;
                  }, { replace: true });
                }}
              >
                {label}
              </button>
            ))}
          </div>
          {!liveComparison && <>
          <button type="button" className="btn btn-primary btn-sm" disabled={mode === 'snapshot' || impactUnavailable} onClick={handleAnalyzeClick}>
            <Icon name="zap" size={14} /> Analyze
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={mode === 'snapshot' || impactUnavailable} onClick={handleExportJson}>
            <Icon name="download" size={14} /> Export JSON
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleExportGraphPng}>
            Export PNG
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => window.print()}>
            Print Report
          </button>
          </>}
        </div>
      </header>

      {liveComparison ? <RevisionComparison projectId={projectId} projects={projects} /> : <>
      {mode === 'editor' && (
        <div className="ide-banner" role="status">
          <span>
            {modifiedFileList.length > 0
              ? backendDraftMode ? `Backend static analysis of ${modifiedFileList.length} verified draft file(s). Impact paths use the original snapshot. The modified graph visualization is a local preview.`
                : `Baseline impact preview for ${modifiedFileList.length} local draft file(s).`
              : 'No local drafts found. Modify a file in Code Editor or switch to Entity / Requirement Impact.'}
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => navigate(`/projects/${projectId}/editor`)}
          >
            Open Code Editor
          </button>
        </div>
      )}

      {impactPending && <p role="status">Calculating stored impact paths…</p>}
      {currentStoredImpact?.error && <div className="ide-banner">
        <span role="alert">{currentStoredImpact.error}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => {
          setStoredImpact(null);
          setRetryImpact(attempt => attempt + 1);
        }}>Retry impact</button>
      </div>}
      {currentDraftImpact?.error && <div className="ide-banner"><span role="alert">{currentDraftImpact.error}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setRetryImpact(attempt => attempt + 1)}>Retry draft analysis</button>
      </div>}
      {currentDraftImpact?.result && <section className="impact-bottom" aria-label="Backend draft changes">
        <div className="revision-results-heading"><h2>Backend draft changes</h2><span>{currentDraftImpact.result.changes.length} artifact changes</span>
          <button type="button" className="btn btn-primary btn-sm" disabled={publishingDraft || currentDraftImpact.result.files.some(file => file.status === 'not_evaluated')}
            onClick={() => void publishDraft()}>{publishingDraft ? 'Creating revision…' : 'Create revised snapshot'}</button>
        </div>
        {publicationError && <p role="alert" className="revision-empty">{publicationError}</p>}
        {currentDraftImpact.result.files.map(file => <p className="revision-empty" key={file.path}>{file.path} · {file.status.replaceAll('_', ' ')} · {file.reason}</p>)}
        <div className="impact-table-wrap"><table className="impact-table"><thead><tr><th>Change</th><th>Original</th><th>Draft</th><th>Evidence</th></tr></thead><tbody>
          {currentDraftImpact.result.changes.map((change, index) => <tr key={index}><td>{change.status.replaceAll('_', ' ')}</td>
            <td>{change.before?.reference ?? change.before?.name ?? '—'}</td><td>{change.after?.reference ?? change.after?.name ?? '—'}</td><td>{change.reason}</td></tr>)}
          {!currentDraftImpact.result.changes.length && <tr><td colSpan={4}>No comparable symbol changes found.</td></tr>}
        </tbody></table></div>
      </section>}
      {storedMode && !impactKey && <p role="status">Select an available entity to review potential impact.</p>}
      {storedMode && currentStoredImpact?.result && (
        <p role="status">Stored graph analysis · {impactResult.allImpactedIds.size - 1} review candidates for {currentStoredImpact.result.seed.name}
          {impactResult.truncated ? ' · Results bounded by depth or node limit' : ''}</p>
      )}
      {/* SUMMARY STRIP */}
      <section className="impact-summary-strip" aria-label="Impact summary metrics">
        <div className="impact-metric">
          <span>Changed files</span>
          <strong>{mode === 'editor' ? modifiedFileList.length : 0}</strong>
        </div>
        <div className="impact-metric">
          <span>Seed entities</span>
          <strong>{impactUnavailable ? '—' : impactResult.seedIds.length}</strong>
        </div>
        <div className="impact-metric">
          <span>Direct dependents</span>
          <strong>{impactUnavailable ? '—' : impactResult.directDependents.length}</strong>
        </div>
        <div className="impact-metric">
          <span>Transitive dependents</span>
          <strong>{impactUnavailable ? '—' : impactResult.transitiveDependents.length}</strong>
        </div>
        <div className="impact-metric">
          <span>Affected tests</span>
          <strong>{impactUnavailable ? '—' : impactResult.affectedTests.length}</strong>
        </div>
        <div className="impact-metric">
          <span>Related requirements</span>
          <strong>{impactUnavailable ? '—' : impactResult.connectedRequirements.length}</strong>
        </div>
      </section>

      {/* CENTER 3-PANEL WORKSPACE */}
      <div className="impact-workspace">
        {/* LEFT PANEL */}
        <aside className="impact-left" aria-label="Impact scope controls">
          <div className="impact-panel-section">
            <label className="inspector-box-title" htmlFor="depth-select">
              Dependency Depth
            </label>
            <select
              id="depth-select"
              value={maxDepth}
              onChange={(e) => setMaxDepth(Number(e.target.value))}
              style={{ width: '100%', fontSize: 12.5 }}
            >
              <option value={1}>1 hop (Direct only)</option>
              <option value={2}>2 hops (Direct + Indirect)</option>
              <option value={3}>3 hops (Deep propagation)</option>
              <option value={8}>8 hops (bounded 200)</option>
            </select>
          </div>

          {mode === 'editor' && (
            <div className="impact-panel-section">
              <div className="inspector-box-title">Modified Draft Files ({modifiedFileList.length})</div>
              {modifiedFileList.length ? (
                modifiedFileList.map((d) => {
                  const sem = semanticDiffs[d.path];
                  const fnList = sem
                    ? [
                        ...sem.addedFunctions.map((f) => `+${f.name}`),
                        ...sem.modifiedFunctions.map((f) => `~${f.name}`),
                        ...sem.deletedFunctions.map((f) => `-${f.name}`),
                      ]
                    : [];
                  return (
                    <div key={d.path} className="inspector-card-box">
                      <strong style={{ fontSize: 12 }}>{d.path}</strong>
                      <small style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                        {sem?.mode === 'ts_compiler_ast' ? 'TS/JS AST' : sem?.mode === 'python_structural_ast' ? 'Python AST' : 'Textual'} ·{' '}
                        {fnList.join(', ') || 'No symbol change'}
                      </small>
                    </div>
                  );
                })
              ) : (
                <p className="inspector-note">No local draft edits.</p>
              )}
            </div>
          )}

          {mode === 'entity' && (
            <div className="impact-panel-section" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              <div className="inspector-box-title">Select Entity</div>
              <input
                type="search"
                value={entitySearch}
                onChange={(e) => setEntitySearch(e.target.value)}
                placeholder="Search entities…"
                style={{ width: '100%', fontSize: 12, marginBottom: 8 }}
              />
              <div className="impact-list-scroll">
                {filteredEntities.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className={`spatial-feed-row ${selectedEntityId === n.id ? 'active' : ''}`}
                    onClick={() => {
                      setSelectedEntityId(n.id);
                      setSelectedImpacted(null);
                    }}
                  >
                    <span className="v2-dot" style={{ background: nodeColor(n.type) }} />
                    <span className="spatial-row-name">{n.name}</span>
                    <span className="spatial-row-meta">{formatTypeLabel(n.type)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode === 'requirement' && (
            <div className="impact-panel-section" style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
              <div className="inspector-box-title">Select Requirement</div>
              <div className="impact-list-scroll">
                {requirementNodes.map((n) => (
                  <button
                    key={n.id}
                    type="button"
                    className={`spatial-feed-row ${selectedReqId === n.id ? 'active' : ''}`}
                    onClick={() => setSelectedReqId(n.id)}
                  >
                    <span className="v2-dot" style={{ background: nodeColor(n.type) }} />
                    <span className="spatial-row-name">{n.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {mode === 'snapshot' && (
            <div className="impact-panel-section">
              <div className="inspector-box-title">Compare Against Project</div>
              <select
                value={compareProjectId}
                onChange={(e) => setCompareProjectId(e.target.value)}
                style={{ width: '100%', fontSize: 12.5 }}
              >
                {projects
                  .filter((p) => p.id !== projectId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
              </select>
              {!snapshotDiff && <p role="status">Cross-project revision comparison requires backend identity resolution.</p>}
              {snapshotDiff && (
                <div className="inspector-card-box" style={{ marginTop: 10, fontSize: 12 }}>
                  <span>Added nodes: <b style={{ color: '#4ade80' }}>{snapshotDiff.addedNodes.length}</b></span>
                  <span>Removed nodes: <b style={{ color: '#f87171' }}>{snapshotDiff.removedNodes.length}</b></span>
                  <span>Modified nodes: <b style={{ color: '#fbbf24' }}>{snapshotDiff.modifiedNodes.length}</b></span>
                </div>
              )}
            </div>
          )}
        </aside>

        {/* CENTER: INTERACTIVE IMPACT GRAPH */}
        <section className="impact-center impact-canvas-card" aria-label="Interactive impact graph">
          <div className="impact-graph-toolbar">
            <select
              aria-label="Impact layout"
              value={impactLayoutKind}
              onChange={(e) => setImpactLayoutKind(e.target.value as ImpactLayoutKind)}
              style={{ fontSize: 12, padding: '4px 8px' }}
            >
              <option value="radial">Radial Impact</option>
              <option value="flow">Dependency Flow</option>
              <option value="wave">Impact Wave</option>
            </select>
            <select
              aria-label="Graph comparison mode"
              value={mode === 'editor' ? graphCompareMode : 'impact'}
              disabled={mode !== 'editor'}
              onChange={(e) => setGraphCompareMode(e.target.value as GraphCompareMode)}
              style={{ fontSize: 12, padding: '4px 8px' }}
            >
              <option value="impact">Impact Wave</option>
              <option value="original">Original Graph</option>
              <option value="modified">Modified Draft Graph</option>
              <option value="diff">Difference Graph</option>
              <option value="split">Before / After Split</option>
            </select>
            {draftOverlay && (draftOverlay.diff.summary.addedNodes > 0 || draftOverlay.diff.summary.modifiedNodes > 0 || draftOverlay.diff.summary.removedNodes > 0 || draftOverlay.diff.summary.addedEdges > 0) && (
              <span className="impact-wave-label" title="Partial frontend draft overlay (original backend graph preserved)">
                Draft Overlay: +{draftOverlay.diff.summary.addedNodes} / -{draftOverlay.diff.summary.removedNodes} / ~{draftOverlay.diff.summary.modifiedNodes} nodes · +{draftOverlay.diff.summary.addedEdges} / -{draftOverlay.diff.summary.removedEdges} edges
              </span>
            )}
            {modifiedFileList.length > 0 && (
              <>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => navigate(`/projects/${projectId}/editor`)}
                >
                  Source Diff
                </button>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => {
                    setDrafts(discardAllDrafts(projectId));
                    setSemanticDiffs({});
                    setGraphCompareMode('original');
                  }}
                >
                  Reset to Original
                </button>
              </>
            )}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWaveStep((s) => Math.max(0, s - 1))}>
              <Icon name="skipBack" size={13} />
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                if (waveStep >= 3) setWaveStep(0);
                setIsPlaying((p) => !p);
              }}
            >
              <Icon name={isPlaying ? 'pause' : 'play'} size={13} /> {isPlaying ? 'Pause' : 'Play'}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setWaveStep(0);
                setIsPlaying(true);
              }}
            >
              <Icon name="reset" size={13} /> Replay
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setWaveStep((s) => Math.min(3, s + 1))}>
              <Icon name="skipForward" size={13} />
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setPlaySpeed((s) => (s === 0.5 ? 1 : s === 1 ? 2 : 0.5))}
            >
              {playSpeed}×
            </button>
            <span className="impact-wave-label">
              Wave {waveStep}/3: {waveStep === 0 ? 'Origin' : waveStep === 1 ? 'Direct (1-hop)' : waveStep === 2 ? 'Transitive' : 'Tests & Reqs'}
            </span>
            <button
              type="button"
              className={`btn btn-sm ${isolateAffected ? 'btn-primary' : 'btn-secondary'}`}
              style={{ marginLeft: 'auto' }}
              onClick={() => setIsolateAffected((v) => !v)}
            >
              {isolateAffected ? 'Isolated' : 'Show all'}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => flowRef.current?.fit()}>
              Fit
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setMotion((v) => !v)}>
              {motion ? 'Pause motion' : 'Motion'}
            </button>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFullscreen((v) => !v)}>
              <Icon name={fullscreen ? 'exitFullscreen' : 'fullscreen'} size={13} />
            </button>
          </div>

          <div className={`impact-canvas-host ${graphCompareMode === 'split' ? 'impact-split-host' : ''}`}>
            {graphCompareMode === 'split' ? (
              <div className="impact-split-grid">
                <div className="impact-split-pane">
                  <div className="impact-split-label">Before (Original Graph)</div>
                  <FlowGraphCanvas
                    ref={beforeFlowRef}
                    nodes={originalLaidOut.nodes}
                    edges={originalLaidOut.edges}
                    layout={activeFlowLayout}
                    motion={motion}
                    showLabels={true}
                    selectedId={selectedImpacted?.node.id ?? seedIds[0] ?? null}
                    hoverId={null}
                    impactIds={new Set()}
                    impactActive={false}
                    tracedNodeIds={[]}
                    tracedEdgeKeys={new Set()}
                    focusNeighborsMode={false}
                    collapsedGroups={new Set()}
                    onCameraChange={(cam) => flowRef.current?.setCamera(cam)}
                    onSelectNode={() => {}}
                    onHoverNode={() => {}}
                    onToggleCollapseGroup={() => {}}
                    onZoomChange={() => {}}
                  />
                </div>
                <div className="impact-split-pane">
                  <div className="impact-split-label">After (Modified Draft Diff Overlay)</div>
                  <FlowGraphCanvas
                    ref={flowRef}
                    nodes={laidOut.nodes}
                    edges={laidOut.edges}
                    layout={activeFlowLayout}
                    motion={motion}
                    showLabels={true}
                    selectedId={selectedImpacted?.node.id ?? seedIds[0] ?? null}
                    hoverId={null}
                    impactIds={visibleWaveImpactIds}
                    impactActive={false}
                    tracedNodeIds={[]}
                    tracedEdgeKeys={tracedEdgeKeys}
                    focusNeighborsMode={false}
                    collapsedGroups={new Set()}
                    nodeColorOverrides={diffColorMap.nodeOverrides}
                    edgeColorOverrides={diffColorMap.edgeOverrides}
                    dashedEdgeKeys={diffColorMap.dashedKeys}
                    onCameraChange={(cam) => beforeFlowRef.current?.setCamera(cam)}
                    onSelectNode={() => {}}
                    onHoverNode={() => {}}
                    onToggleCollapseGroup={() => {}}
                    onZoomChange={() => {}}
                  />
                </div>
              </div>
            ) : laidOut.nodes.length > 0 ? (
              <FlowGraphCanvas
                ref={flowRef}
                nodes={laidOut.nodes}
                edges={laidOut.edges}
                layout={activeFlowLayout}
                motion={motion}
                showLabels={true}
                selectedId={selectedImpacted?.node.id ?? seedIds[0] ?? null}
                hoverId={null}
                impactIds={visibleWaveImpactIds}
                impactActive={graphCompareMode === 'impact'}
                tracedNodeIds={selectedImpacted ? [selectedImpacted.seedId, selectedImpacted.node.id] : []}
                tracedEdgeKeys={tracedEdgeKeys}
                focusNeighborsMode={false}
                collapsedGroups={new Set()}
                nodeColorOverrides={diffColorMap.nodeOverrides}
                edgeColorOverrides={diffColorMap.edgeOverrides}
                dashedEdgeKeys={diffColorMap.dashedKeys}
                onSelectNode={(n) => {
                  if (!n || n.isClusterHub) return;
                  const match = [...impactResult.directDependents, ...impactResult.transitiveDependents].find(
                    (i) => i.node.id === n.id
                  );
                  if (match) setSelectedImpacted(match);
                }}
                onHoverNode={() => {}}
                onToggleCollapseGroup={() => {}}
                onZoomChange={() => {}}
              />
            ) : (
              <div className="ide-empty-state">Select a changed file, entity, or requirement to visualize impact.</div>
            )}
          </div>
        </section>

        {/* RIGHT PANEL: EXPLANATION & EVIDENCE */}
        <aside className="impact-right" aria-label="Impact explanation and evidence">
          <div className="inspector-box-title">Evidence &amp; Explanation</div>
          {impactResult.assessment && <ImpactAssessment assessment={impactResult.assessment} />}
          {draftOverlay && draftOverlay.diff.brokenReferenceWarnings.length > 0 && (
            <div className="inspector-card-box" style={{ borderColor: 'rgba(239, 68, 68, 0.45)', background: 'rgba(239, 68, 68, 0.08)' }}>
              <div className="inspector-box-title" style={{ color: '#f87171' }}>
                Potential Broken References ({draftOverlay.diff.brokenReferenceWarnings.length})
              </div>
              {draftOverlay.diff.brokenReferenceWarnings.map((w, i) => (
                <p key={`${w.removedSymbol}-${i}`} style={{ fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0' }}>
                  {w.reason}
                </p>
              ))}
            </div>
          )}
          {selectedImpacted ? (
            <div className="inspector-card-box">
              <div className="inspector-kv">
                <span>Modified / Seed Entity</span>
                <strong>{selectedImpacted.seedName}</strong>
              </div>
              <div className="inspector-kv">
                <span>Potentially Affected Entity</span>
                <strong>{selectedImpacted.node.name}</strong>
              </div>
              <div className="inspector-kv">
                <span>Reason</span>
                <p>{selectedImpacted.reason}</p>
                <EvidencePath path={selectedImpacted.path} graph={graphData} />
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span className={`evidence-pill ${selectedImpacted.status}`}>{selectedImpacted.status}</span>
                <span style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                  {selectedImpacted.depth} {selectedImpacted.depth === 1 ? 'hop' : 'hops'}
                </span>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  navigate(`/projects/${projectId}/editor?nodeId=${encodeURIComponent(selectedImpacted.node.id)}`)
                }
              >
                Open in Code Editor
              </button>
            </div>
          ) : (
            <p className="inspector-note">Click any impacted node on the graph or table below to inspect its evidence path.</p>
          )}

          <div className="inspector-box-title" style={{ marginTop: 12 }}>
            AI &amp; Evidence Explanations
          </div>
          <div className="ask-quick-list">
            {[
              'Explain this change',
              'Why might this module be affected?',
              'Which tests should I review?',
              'Which requirements are connected?',
            ].map((q) => (
              <button key={q} type="button" onClick={() => void handleAskExplanation(q)} disabled={aiLoading || impactUnavailable}>
                {q}
              </button>
            ))}
          </div>
          {aiExplain && aiExplain.scope === JSON.stringify([projectId, mode, seedIds, maxDepth]) && !impactUnavailable && (
            <div className="inspector-card-box" style={{ marginTop: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 12 }}>{aiExplain.label}</strong>
                <span className="evidence-pill candidate">
                  {aiExplain.source}
                </span>
              </div>
              <p style={{ fontSize: 12, color: 'var(--text-secondary)', lineHeight: 1.5 }}>{aiExplain.text}</p>
              {aiExplain.citations?.map(id => <button key={id} type="button" className="btn btn-secondary btn-sm"
                onClick={() => navigate(`/projects/${projectId}/graph?nodeId=${encodeURIComponent(id)}`)}>
                {graphData?.nodes.find(node => node.id === id)?.name ?? id}
              </button>)}
            </div>
          )}
        </aside>
      </div>

      {/* BOTTOM TABLES */}
      <section className="impact-bottom" aria-label="Detailed impact tables">
        <div className="impact-bottom-tabs" role="tablist">
          {(
            [
              ['impacted', `Impacted Entities (${impactResult.directDependents.length + impactResult.transitiveDependents.length})`],
              ['apis', `Affected APIs (${affectedApis.length})`],
              ['tests', `Recommended Tests to Review (${impactResult.affectedTests.length})`],
              ['requirements', `Requirements (${impactResult.connectedRequirements.length})`],
              ['docs', `Documentation (${impactResult.relatedDocs.length})`],
              ['files', `Changed Files (${modifiedFileList.length})`],
              ['diff', 'Graph Diff'],
              ['diagnostics', 'Diagnostics & Limits'],
            ] as const
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={bottomTab === k}
              className={bottomTab === k ? 'active' : ''}
              onClick={() => setBottomTab(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="impact-table-wrap">
          {(bottomTab === 'impacted' || bottomTab === 'apis') && (
            <table className="impact-table">
              <thead>
                <tr>
                  <th>Entity</th>
                  <th>Type</th>
                  <th>Depth</th>
                  <th>Status</th>
                  <th>Reason</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {displayedDependents.length === 0 &&
                  <tr><td colSpan={6}>{impactUnavailable ? 'Analysis unavailable' : 'No dependents found at the selected depth.'}</td></tr>}
                {displayedDependents.map((item) => (
                  <tr key={item.node.id} onClick={() => setSelectedImpacted(item)} style={{ cursor: 'pointer' }}>
                    <td><b>{item.node.name}</b>
                      {item.node.type === 'API_ENDPOINT' && <div>
                        {String(item.node.properties.handler_reference)} at {String(item.node.properties.path)}:{String(item.node.properties.line_start)}
                      </div>}
                    </td>
                    <td>{formatTypeLabel(item.node.type)}</td>
                    <td>{item.depth} hop{item.depth > 1 ? 's' : ''}</td>
                    <td><span className={`evidence-pill ${item.status}`}>{item.status}</span></td>
                    <td>{item.reason}<details><summary>Evidence path</summary><EvidencePath path={item.path} graph={graphData} /></details></td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigate(`/projects/${projectId}/editor?nodeId=${encodeURIComponent(item.node.id)}`);
                        }}
                      >
                        Open in Editor
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {bottomTab === 'tests' && (
            <table className="impact-table">
              <thead>
                <tr>
                  <th>Test Name</th>
                  <th>Test File</th>
                  <th>Distance</th>
                  <th>Link</th>
                  <th>Recommendation</th>
                </tr>
              </thead>
              <tbody>
                {impactResult.affectedTests.length ? (
                  impactResult.affectedTests.map((t) => (
                    <tr key={t.testNode.id}>
                      <td><b>{t.testNode.name}</b></td>
                      <td><code>{t.testFile}</code></td>
                      <td>{t.direct ? 'Direct (1 hop)' : `Indirect (${t.distance} hops)`}</td>
                      <td>{t.relationship}</td>
                      <td>{t.reason}{t.path && <details><summary>Evidence path</summary><EvidencePath path={t.path} graph={graphData} /></details>}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5}>{impactUnavailable ? 'Analysis unavailable' : 'No linked tests found at the selected depth.'}</td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {(bottomTab === 'requirements' || bottomTab === 'docs') && (
            <table className="impact-table">
              <thead><tr><th>Entity</th><th>Source</th><th>Status</th><th>Evidence</th><th>Action</th></tr></thead>
              <tbody>
                {(bottomTab === 'requirements' ? impactResult.connectedRequirements : impactResult.relatedDocs).map(item => (
                  <tr key={item.node.id}>
                    <td>{item.node.name}</td>
                    <td>{String(item.node.properties?.path ?? 'Source unavailable')}</td>
                    <td>{item.status}</td>
                    <td><details><summary>Evidence path</summary><EvidencePath path={item.path} graph={graphData} /></details></td>
                    <td><button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate(`/projects/${projectId}/graph?nodeId=${encodeURIComponent(item.node.id)}`)}>Inspect graph</button></td>
                  </tr>
                ))}
                {(bottomTab === 'requirements' ? impactResult.connectedRequirements : impactResult.relatedDocs).length === 0 &&
                  <tr><td colSpan={5}>{impactUnavailable ? 'Analysis unavailable' : 'No linked evidence found at the selected depth.'}</td></tr>}
              </tbody>
            </table>
          )}

          {bottomTab === 'files' && (
            <div style={{ padding: 12, fontSize: 13, color: 'var(--text-secondary)' }}>
              {modifiedFileList.length
                ? modifiedFileList.map((d) => <div key={d.path}>• {d.path}</div>)
                : 'No local draft edits in this project.'}
            </div>
          )}

          {bottomTab === 'diff' && (
            <div style={{ padding: 12, fontSize: 13, color: 'var(--text-secondary)' }}>
              {snapshotDiff
                ? `Added: ${snapshotDiff.addedNodes.length} nodes (${snapshotDiff.addedEdges.length} edges) · Removed: ${snapshotDiff.removedNodes.length} nodes (${snapshotDiff.removedEdges.length} edges) · Modified: ${snapshotDiff.modifiedNodes.length} nodes.`
                : 'Cross-project revision comparison requires backend identity resolution.'}
            </div>
          )}

          {bottomTab === 'diagnostics' && (
            <div style={{ padding: 12, fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.6 }}>
              • Depth limit: {impactResult.maxDepth} · Node cap: {impactResult.limit} · Truncated: {String(impactResult.truncated)}
              <br />
              • Potential impact represents review candidates from static graph edges. Verified evidence indicates reviewed graph links; runtime breakage has not been evaluated.
            </div>
          )}
        </div>
      </section>
      </>}
    </div>
  );
}
