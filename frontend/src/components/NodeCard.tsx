import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { api } from '../api';
import type { GraphNode, GraphEdge, SourceExcerpt } from '../api';
import { nodeColor } from '../nodeColors';
import { formatTypeLabel, isInferredEdge } from '../graphLayout';
import { Icon } from './Icon';

interface Props {
  node: GraphNode | null;
  allNodes: GraphNode[];
  allEdges: GraphEdge[];
  onNodeClick: (id: string) => void;
  onExplore?: () => void;
  onImpact?: () => void;
  isImpactActive?: boolean;
  onFocusCamera?: () => void;
  onStartPath?: () => void;
  onClose: () => void;
}

type DrawerTab = 'overview' | 'source' | 'dependencies' | 'impact' | 'evidence';

function relationshipStatus(edge: GraphEdge): 'verified' | 'inferred' | 'candidate' {
  const props = edge.properties ?? {};
  if (props.manually_verified === true || props.verified === true) return 'verified';
  if (isInferredEdge(edge)) return 'inferred';
  if (typeof props.confidence === 'number' && props.confidence < 0.9) return 'candidate';
  return 'candidate';
}

export default function NodeCard({
  node,
  allNodes,
  allEdges,
  onNodeClick,
  onClose,
  onExplore,
  onImpact,
  isImpactActive,
  onFocusCamera,
  onStartPath,
}: Props) {
  const [tab, setTab] = useState<DrawerTab>('overview');
  const [source, setSource] = useState<{ id: string; excerpt: SourceExcerpt } | null>(null);
  const [sourceError, setSourceError] = useState('');
  const [width, setWidth] = useState(380);
  const navigate = useNavigate();
  const { projectId } = useParams();
  const nodeId = node?.id;

  useEffect(() => {
    if (tab !== 'source' || !projectId || !nodeId) return;
    const controller = new AbortController();
    api
      .sourceExcerpt(projectId, nodeId, controller.signal)
      .then((excerpt) => {
        if (!controller.signal.aborted) setSource({ id: nodeId, excerpt });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSourceError(nodeId);
      });
    return () => controller.abort();
  }, [projectId, nodeId, tab]);

  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!nodeId) return;
    const previous = document.activeElement;
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [nodeId]);

  const nodeMap = useMemo(() => new Map(allNodes.map((n) => [n.id, n])), [allNodes]);

  const { outgoing, incoming, directImpact, transitiveImpact, affectedTests, connectedReqs, relatedDocs } = useMemo(() => {
    if (!node) {
      return {
        outgoing: [] as GraphEdge[],
        incoming: [] as GraphEdge[],
        directImpact: [] as GraphNode[],
        transitiveImpact: [] as GraphNode[],
        affectedTests: [] as GraphNode[],
        connectedReqs: [] as GraphNode[],
        relatedDocs: [] as GraphNode[],
      };
    }
    const out = allEdges.filter((e) => e.source === node.id);
    const inc = allEdges.filter((e) => e.target === node.id);

    const directIds = new Set<string>();
    for (const e of [...out, ...inc]) {
      const other = e.source === node.id ? e.target : e.source;
      if (other !== node.id) directIds.add(other);
    }

    const transIds = new Set<string>();
    for (const dId of directIds) {
      for (const e of allEdges) {
        const other = e.source === dId ? e.target : e.target === dId ? e.source : null;
        if (other && other !== node.id && !directIds.has(other)) {
          transIds.add(other);
        }
      }
    }

    const allImpacted = [...directIds, ...transIds].map((id) => nodeMap.get(id)).filter(Boolean) as GraphNode[];
    return {
      outgoing: out,
      incoming: inc,
      directImpact: [...directIds].map((id) => nodeMap.get(id)).filter(Boolean) as GraphNode[],
      transitiveImpact: [...transIds].map((id) => nodeMap.get(id)).filter(Boolean) as GraphNode[],
      affectedTests: allImpacted.filter((n) => n.type.startsWith('TEST_')),
      connectedReqs: allImpacted.filter((n) => n.type === 'REQUIREMENT'),
      relatedDocs: allImpacted.filter((n) => n.type === 'DOCUMENT' || n.type === 'SECTION'),
    };
  }, [node, allEdges, nodeMap]);

  if (!node) return null;

  const color = nodeColor(node.type);
  const excerpt = source?.id === node.id ? source.excerpt : undefined;
  const sourcePath = typeof node.properties.path === 'string' ? node.properties.path : '';
  const openSource = () => {
    if (!projectId || !sourcePath) return;
    const params = new URLSearchParams({ nodeId: node.id, path: sourcePath });
    if (typeof node.properties.line_start === 'number') params.set('line', String(node.properties.line_start));
    navigate(`/projects/${projectId}/editor?${params}`);
  };

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = width;
    const onMove = (ev: PointerEvent) => {
      const next = Math.max(290, Math.min(620, startW + (startX - ev.clientX)));
      setWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const renderEdgeButton = (edge: GraphEdge, direction: 'in' | 'out') => {
    const otherId = direction === 'out' ? edge.target : edge.source;
    const other = nodeMap.get(otherId);
    const status = relationshipStatus(edge);
    return (
      <button
        key={`${edge.source}-${edge.target}-${edge.type}-${direction}`}
        type="button"
        className="inspector-edge-row"
        onClick={() => onNodeClick(otherId)}
      >
        <span className="v2-dot" style={{ background: nodeColor(other?.type ?? '') }} />
        <span className="inspector-edge-main">
          <strong>{other?.name ?? otherId}</strong>
          <small>
            {direction === 'out' ? '→' : '←'} {edge.type}
          </small>
        </span>
        <span className={`evidence-pill ${status}`}>{status}</span>
      </button>
    );
  };

  return (
    <div
      className="node-drawer"
      role="region"
      aria-label="Node details"
      style={{ width }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
    >
      <div className="drawer-resizer" onPointerDown={startResize} title="Drag to resize inspector" />

      <div className="drawer-header">
        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            className="drawer-type-badge"
            style={{
              background: `${color}20`,
              color,
              border: `1px solid ${color}44`,
            }}
          >
            <span>{formatTypeLabel(node.type)}</span>
          </div>
          <h2 className="drawer-node-name" title={node.name}>
            {node.name}
          </h2>
          <div style={{ fontSize: 11.5, color: 'var(--text-muted)', fontFamily: 'var(--font-mono)', marginTop: 3 }}>
            {node.id}
          </div>
        </div>
        <button ref={closeButton} aria-label="Close node details" onClick={onClose} className="btn-icon">
          <Icon name="close" size={18} />
        </button>
      </div>

      {(onExplore || onImpact || onFocusCamera || onStartPath) && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '10px 12px', borderBottom: '1px solid var(--border-subtle)' }}>
          {onImpact && (
            <button
              className={`btn btn-sm ${isImpactActive ? 'btn-primary' : 'btn-secondary'}`}
              onClick={onImpact}
              title="Highlight potential upstream and downstream impact"
            >
              <Icon name="zap" size={13} />
              {isImpactActive ? 'End impact' : 'Impact'}
            </button>
          )}
          {onFocusCamera && (
            <button className="btn btn-sm btn-secondary" onClick={onFocusCamera} title="Center and zoom on this node">
              Focus
            </button>
          )}
          {onStartPath && (
            <button className="btn btn-sm btn-secondary" onClick={onStartPath} title="Trace shortest path from this node">
              Path
            </button>
          )}
          <button
            className="btn btn-sm btn-secondary"
            onClick={sourcePath ? openSource : () => navigate(`/projects/${projectId}/editor?nodeId=${encodeURIComponent(node.id)}`)}
            title="Open matching file in Code Editor"
          >
            <Icon name="editor" size={13} /> Editor
          </button>
          {onExplore && (
            <button className="btn btn-sm btn-primary" style={{ marginLeft: 'auto' }} onClick={onExplore}>
              Map <Icon name="arrowRight" size={13} />
            </button>
          )}
        </div>
      )}

      <div className="drawer-tabs" role="tablist">
        {(
          [
            ['overview', 'Overview'],
            ['source', 'Source code'],
            ['dependencies', `Deps (${outgoing.length + incoming.length})`],
            ['impact', 'Impact'],
            ['evidence', 'Evidence'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            role="tab"
            aria-selected={tab === key}
            className={`drawer-tab-btn ${tab === key ? 'active' : ''}`}
            onClick={() => {
              if (key === 'source') setSourceError('');
              setTab(key);
            }}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="drawer-body">
        {tab === 'overview' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button
                className="btn btn-secondary btn-sm"
                onClick={() => navigate(`/projects/${projectId}/dependencies?nodeId=${encodeURIComponent(node.id)}`)}
              >
                Full dependencies
              </button>
              {node.type === 'REQUIREMENT' ? (
                <button
                  className="btn btn-primary btn-sm"
                  onClick={() => navigate(`/projects/${projectId}/traceability?reqId=${encodeURIComponent(node.id)}`)}
                >
                  Trace code
                </button>
              ) : (
                <button
                  className="btn btn-secondary btn-sm"
                  onClick={() =>
                    navigate(`/projects/${projectId}/ask?query=${encodeURIComponent(`Explain the function and connections of ${node.name}`)}`)
                  }
                >
                  Ask AI
                </button>
              )}
            </div>

            <div className="inspector-card-box">
              <div className="inspector-box-title">Metadata</div>
              {Boolean(node.properties?.path) && (
                <div className="inspector-kv">
                  <span>File path</span>
                  <code>
                    {String(node.properties.path)}
                    {typeof node.properties.line_start === 'number' && `:${node.properties.line_start}`}
                  </code>
                </div>
              )}
              {Boolean(node.properties?.reference) && (
                <div className="inspector-kv">
                  <span>Reference</span>
                  <code>{String(node.properties.reference)}</code>
                </div>
              )}
              {Boolean(node.properties?.description) && (
                <div className="inspector-kv">
                  <span>Description</span>
                  <p>{String(node.properties.description)}</p>
                </div>
              )}
              {!node.properties?.path && !node.properties?.reference && !node.properties?.description && (
                <p style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>No additional metadata recorded.</p>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div className="inspector-stat">
                <span>OUTGOING</span>
                <strong>{outgoing.length}</strong>
              </div>
              <div className="inspector-stat">
                <span>INCOMING</span>
                <strong>{incoming.length}</strong>
              </div>
            </div>
          </div>
        )}

        {tab === 'source' && (
          <div className="inspector-source-wrap">
            {sourcePath && <button type="button" className="btn btn-secondary btn-sm" onClick={openSource}>
              <Icon name="editor" size={14} /> Open in Code Editor
            </button>}
            {excerpt?.status === 'available' ? (
              <section aria-label="Retained source">
                <div className="inspector-source-path">
                  <Icon name="file" size={14} />
                  <code>
                    {excerpt.path}:{excerpt.line_start}–{excerpt.line_end}
                  </code>
                </div>
                <div className="inspector-code-block">
                  {excerpt.text.split('\n').map((line, idx) => (
                    <div key={idx} className="inspector-code-line">
                      <span className="line-no">{excerpt.line_start + idx}</span>
                      <code>{line || ' '}</code>
                    </div>
                  ))}
                </div>
                {excerpt.truncated && <p className="inspector-note">Source excerpt is truncated to configured bounds.</p>}
              </section>
            ) : sourceError === node.id ? (
              <div className="inspector-unavailable">
                <strong>Source unavailable</strong>
                <p>No live source endpoint responded (static preview or unavailable snapshot).</p>
              </div>
            ) : excerpt ? (
              <div className="inspector-unavailable">
                <strong>Source unavailable</strong>
                <p>Source code is not retained for this entity in the stored snapshot.</p>
              </div>
            ) : (
              <p role="status" style={{ color: 'var(--text-muted)' }}>
                Loading source…
              </p>
            )}
          </div>
        )}

        {tab === 'dependencies' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div className="inspector-box-title">Outgoing ({outgoing.length})</div>
              <div className="inspector-edge-list">
                {outgoing.length ? outgoing.map((e) => renderEdgeButton(e, 'out')) : <p className="inspector-note">No outgoing edges.</p>}
              </div>
            </div>
            <div>
              <div className="inspector-box-title">Incoming ({incoming.length})</div>
              <div className="inspector-edge-list">
                {incoming.length ? incoming.map((e) => renderEdgeButton(e, 'in')) : <p className="inspector-note">No incoming edges.</p>}
              </div>
            </div>
          </div>
        )}

        {tab === 'impact' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="inspector-note-banner">
              <strong>What could be affected if I change this?</strong>
              <p>Potential review candidates up to dependency depth 2 using real graph edges. Not a confirmed failure.</p>
              {onImpact && (
                <button
                  type="button"
                  className={`btn btn-sm ${isImpactActive ? 'btn-primary' : 'btn-secondary'}`}
                  style={{ marginTop: 8 }}
                  onClick={onImpact}
                >
                  <Icon name="zap" size={13} />
                  {isImpactActive ? 'Hide canvas highlight' : 'Highlight affected graph'}
                </button>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 }}>
              <div className="inspector-stat">
                <span>TESTS</span>
                <strong>{affectedTests.length}</strong>
              </div>
              <div className="inspector-stat">
                <span>REQS</span>
                <strong>{connectedReqs.length}</strong>
              </div>
              <div className="inspector-stat">
                <span>DOCS</span>
                <strong>{relatedDocs.length}</strong>
              </div>
            </div>

            <div>
              <div className="inspector-box-title">Direct dependencies — Depth 1 ({directImpact.length})</div>
              <div className="inspector-edge-list">
                {directImpact.length ? (
                  directImpact.map((n) => (
                    <button key={n.id} type="button" className="inspector-edge-row" onClick={() => onNodeClick(n.id)}>
                      <span className="v2-dot" style={{ background: nodeColor(n.type) }} />
                      <span className="inspector-edge-main">
                        <strong>{n.name}</strong>
                        <small>{formatTypeLabel(n.type)}</small>
                      </span>
                      <span className="evidence-pill candidate">depth 1</span>
                    </button>
                  ))
                ) : (
                  <p className="inspector-note">No direct dependencies in current view.</p>
                )}
              </div>
            </div>

            <div>
              <div className="inspector-box-title">Indirect dependents — Depth 2 ({transitiveImpact.length})</div>
              <div className="inspector-edge-list">
                {transitiveImpact.slice(0, 20).map((n) => (
                  <button key={n.id} type="button" className="inspector-edge-row" onClick={() => onNodeClick(n.id)}>
                    <span className="v2-dot" style={{ background: nodeColor(n.type) }} />
                    <span className="inspector-edge-main">
                      <strong>{n.name}</strong>
                      <small>{formatTypeLabel(n.type)}</small>
                    </span>
                    <span className="evidence-pill inferred">depth 2</span>
                  </button>
                ))}
                {!transitiveImpact.length && <p className="inspector-note">No indirect depth-2 candidates.</p>}
              </div>
            </div>

            {affectedTests.length > 0 && (
              <div>
                <div className="inspector-box-title">Potentially affected tests ({affectedTests.length})</div>
                <div className="inspector-edge-list">
                  {affectedTests.map((n) => (
                    <button key={n.id} type="button" className="inspector-edge-row" onClick={() => onNodeClick(n.id)}>
                      <span className="v2-dot" style={{ background: nodeColor(n.type) }} />
                      <span className="inspector-edge-main">
                        <strong>{n.name}</strong>
                        <small>{formatTypeLabel(n.type)}</small>
                      </span>
                      <span className="evidence-pill candidate">test reference</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'evidence' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="inspector-card-box">
              <div className="inspector-box-title">Relationship provenance</div>
              <p style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.5 }}>
                {outgoing.length + incoming.length === 0
                  ? 'Unmapped: no relationships connect this entity in the current graph view.'
                  : `${[...outgoing, ...incoming].filter((e) => relationshipStatus(e) === 'verified').length} verified · ${
                      [...outgoing, ...incoming].filter((e) => relationshipStatus(e) === 'inferred').length
                    } inferred · ${
                      [...outgoing, ...incoming].filter((e) => relationshipStatus(e) === 'candidate').length
                    } candidate`}
              </p>
            </div>
            <div className="inspector-edge-list">
              {outgoing.map((e) => renderEdgeButton(e, 'out'))}
              {incoming.map((e) => renderEdgeButton(e, 'in'))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
