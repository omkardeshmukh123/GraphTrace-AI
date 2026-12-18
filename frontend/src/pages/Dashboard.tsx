import { useEffect, useMemo, useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { api } from '../api';
import type { GraphView, ProjectSummary } from '../api';
import { Icon } from '../components/Icon';
import { nodeColor } from '../nodeColors';
import { getModuleGroup, isInferredEdge } from '../graphLayout';
import './Dashboard.css';

interface CircularGaugeProps {
  label: string;
  numerator: number;
  denominator: number;
  color: string;
  onClick?: () => void;
}

function CircularGauge({ label, numerator, denominator, color, onClick }: CircularGaugeProps) {
  const pct = denominator > 0 ? Math.min(100, Math.round((numerator / denominator) * 100)) : 0;
  const r = 34;
  const circ = 2 * Math.PI * r;
  const offset = circ - (pct / 100) * circ;

  return (
    <button type="button" className="bastion-gauge-card" onClick={onClick}>
      <svg width="86" height="86" viewBox="0 0 86 86" aria-hidden="true">
        <circle cx="43" cy="43" r={r} fill="none" stroke="var(--bg-raised)" strokeWidth="7" />
        <circle
          cx="43"
          cy="43"
          r={r}
          fill="none"
          stroke={color}
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={offset}
          transform="rotate(-90 43 43)"
          className="bastion-gauge-arc"
        />
        <text x="43" y="47" textAnchor="middle" fill="var(--text-primary)" fontSize="15" fontWeight="700" fontFamily="var(--font-mono)">
          {denominator > 0 ? `${pct}%` : '—'}
        </text>
      </svg>
      <div className="bastion-gauge-meta">
        <span>{label}</span>
        <strong>
          {numerator} / {denominator}
        </strong>
      </div>
    </button>
  );
}

export default function Dashboard() {
  const { projectId } = useParams<{ projectId: string }>();
  const navigate = useNavigate();
  const [project, setProject] = useState<ProjectSummary | null>(null);
  const [graph, setGraph] = useState<GraphView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    Promise.all([api.getProject(projectId), api.getGraph(projectId).catch(() => null)])
      .then(([proj, g]) => {
        if (!active) return;
        setProject(proj);
        setGraph(g);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const analytics = useMemo(() => {
    const nodes = graph?.nodes ?? [];
    const rels = graph?.relationships ?? [];
    const nodeById = new Map(nodes.map((n) => [n.id, n]));

    const filesCount = nodes.filter((n) => n.type === 'FILE' || n.type === 'TEST_FILE').length;
    const fnClassCount = nodes.filter((n) => n.type === 'FUNCTION' || n.type === 'METHOD' || n.type === 'CLASS').length;
    const reqNodes = nodes.filter((n) => n.type === 'REQUIREMENT');
    const testNodes = nodes.filter((n) => n.type.startsWith('TEST_'));
    const docNodes = nodes.filter((n) => n.type === 'DOCUMENT' || n.type === 'SECTION');

    const mappedReqIds = new Set<string>();
    let verifiedEdges = 0;
    const testedCodeIds = new Set<string>();

    for (const r of rels) {
      if (!isInferredEdge(r)) verifiedEdges += 1;
      const src = nodeById.get(r.source);
      const tgt = nodeById.get(r.target);
      if (src?.type === 'REQUIREMENT' && (r.type === 'IMPLEMENTED_BY' || r.type === 'VERIFIED_BY')) {
        mappedReqIds.add(src.id);
      }
      if (tgt?.type === 'REQUIREMENT' && (r.type === 'IMPLEMENTED_BY' || r.type === 'VERIFIED_BY')) {
        mappedReqIds.add(tgt.id);
      }
      if (src?.type.startsWith('TEST_') && tgt && !tgt.type.startsWith('TEST_')) {
        testedCodeIds.add(tgt.id);
      }
      if (tgt?.type.startsWith('TEST_') && src && !src.type.startsWith('TEST_')) {
        testedCodeIds.add(src.id);
      }
    }

    // Module aggregation for Topology Preview & Most Connected Modules
    const modCount = new Map<string, number>();
    const modDegree = new Map<string, number>();
    for (const n of nodes) {
      const m = getModuleGroup(n);
      modCount.set(m, (modCount.get(m) ?? 0) + 1);
    }
    const modEdges = new Map<string, number>();
    for (const r of rels) {
      const s = nodeById.get(r.source);
      const t = nodeById.get(r.target);
      if (!s || !t) continue;
      const ms = getModuleGroup(s);
      const mt = getModuleGroup(t);
      modDegree.set(ms, (modDegree.get(ms) ?? 0) + 1);
      modDegree.set(mt, (modDegree.get(mt) ?? 0) + 1);
      if (ms !== mt) {
        const key = ms < mt ? `${ms}::${mt}` : `${mt}::${ms}`;
        modEdges.set(key, (modEdges.get(key) ?? 0) + 1);
      }
    }

    const topModules = [...modCount.entries()]
      .sort((a, b) => (modDegree.get(b[0]) ?? 0) - (modDegree.get(a[0]) ?? 0))
      .slice(0, 7)
      .map(([name, count]) => ({
        name,
        count,
        degree: modDegree.get(name) ?? 0,
      }));

    // Heatmap: top 5 code modules vs top 5 requirements (or tests if no reqs)
    const heatRows = topModules.filter((m) => m.name !== 'Requirements' && m.name !== 'Docs').slice(0, 5).map((m) => m.name);
    const heatCols = (reqNodes.length > 0 ? reqNodes : testNodes).slice(0, 5);
    const heatMatrix = heatRows.map((rowMod) =>
      heatCols.map((colNode) => {
        let hits = 0;
        for (const r of rels) {
          const s = nodeById.get(r.source);
          const t = nodeById.get(r.target);
          if (!s || !t) continue;
          if ((s.id === colNode.id && getModuleGroup(t) === rowMod) || (t.id === colNode.id && getModuleGroup(s) === rowMod)) {
            hits += 1;
          }
        }
        return hits;
      })
    );

    return {
      filesCount,
      fnClassCount,
      reqTotal: reqNodes.length,
      reqMapped: mappedReqIds.size,
      testCount: testNodes.length,
      docCount: docNodes.length,
      verifiedEdges,
      totalEdges: rels.length,
      testedCodeCount: testedCodeIds.size,
      topModules,
      modEdges,
      heatRows,
      heatCols,
      heatMatrix,
    };
  }, [graph]);

  if (loading) {
    return (
      <div className="page-container">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 80, gap: 12, color: 'var(--text-secondary)' }}>
          <div className="spinner" /> Loading repository intelligence…
        </div>
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="page-container">
        <div style={{ padding: 20, background: 'color-mix(in srgb, var(--danger) 10%, transparent)', border: '1px solid color-mix(in srgb, var(--danger) 30%, transparent)', borderRadius: 12, color: 'var(--danger-text)' }}>
          Could not load project — {error || 'Project not found'}
        </div>
      </div>
    );
  }

  const sortedTypes = Object.entries(project.counts || {}).sort(([, a], [, b]) => b - a);
  const maxTypeCount = Math.max(1, sortedTypes[0]?.[1] ?? 1);

  return (
    <div className="page-container bastion-dash">
      {/* TOP HEADER */}
      <header className="bastion-header">
        <div>
          <div className="bastion-kicker">
            <span>{(project.status ?? 'ready').toUpperCase()}</span>
            <span>·</span>
            <span>{project.source}</span>
            <span>·</span>
            <code>{project.id}</code>
          </div>
          <h1 className="page-title">{project.name}</h1>
        </div>
        <div className="bastion-actions">
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate(`/projects/${projectId}/editor`)}>
            <Icon name="editor" size={15} /> Code Editor
          </button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate(`/projects/${projectId}/change-impact`)}>
            <Icon name="changeImpact" size={15} /> Change Impact
          </button>
          <a className="btn btn-secondary btn-sm" href={`/api/projects/${project.id}/backup`} download={`${project.id}-graphtrace.json`}>
            <Icon name="download" size={15} /> Backup
          </a>
          <button type="button" className="btn btn-primary btn-sm" onClick={() => navigate(`/projects/${projectId}/graph`)}>
            <Icon name="graph" size={15} /> Explore Graph
          </button>
        </div>
      </header>

      {/* KPI STRIP */}
      <dl className="bastion-kpi-strip">
        <div className="bastion-kpi">
          <dt>Total Entities</dt>
          <dd>{project.node_count.toLocaleString()}</dd>
        </div>
        <div className="bastion-kpi">
          <dt>Relationships</dt>
          <dd>{project.relationship_count.toLocaleString()}</dd>
        </div>
        <div className="bastion-kpi">
          <dt>Files Analyzed</dt>
          <dd>{analytics.filesCount.toLocaleString()}</dd>
        </div>
        <div className="bastion-kpi">
          <dt>Functions &amp; Classes</dt>
          <dd>{analytics.fnClassCount.toLocaleString()}</dd>
        </div>
        <div className="bastion-kpi">
          <dt>Linked Requirements</dt>
          <dd>{analytics.reqMapped} / {analytics.reqTotal}</dd>
        </div>
        <div className="bastion-kpi">
          <dt>Tests &amp; Docs</dt>
          <dd>{analytics.testCount} · {analytics.docCount}</dd>
        </div>
      </dl>

      {/* MAIN ASYMMETRIC GRID */}
      <div className="bastion-main-grid">
        {/* TOPOLOGY PREVIEW */}
        <section className="bastion-panel bastion-topology" aria-label="Repository topology preview">
          <div className="bastion-panel-head">
            <div>
              <h2>Repository Topology</h2>
              <p>Click any module node to inspect it inside the Knowledge Graph</p>
            </div>
            <button type="button" className="v2-link-btn" onClick={() => navigate(`/projects/${projectId}/graph`)}>
              Full canvas →
            </button>
          </div>
          <svg className="bastion-topo-svg" viewBox="0 0 560 270" role="img" aria-label="Module topology map">
            <circle cx="280" cy="135" r="24" fill="var(--primary-dim)" stroke="var(--primary)" strokeWidth="1.5" />
            <text x="280" y="139" textAnchor="middle" fill="var(--primary)" fontSize="11" fontWeight="600" fontFamily="var(--font-mono)">
              CORE
            </text>
            {analytics.topModules.map((mod, idx) => {
              const angle = (idx * 2 * Math.PI) / Math.max(1, analytics.topModules.length) - Math.PI / 2;
              const rx = 280 + 185 * Math.cos(angle);
              const ry = 135 + 95 * Math.sin(angle);
              return (
                <g key={mod.name} className="bastion-topo-node" onClick={() => navigate(`/projects/${projectId}/graph`)}>
                  <line x1="280" y1="135" x2={rx} y2={ry} stroke="var(--border-card)" strokeWidth="1.2" strokeDasharray="3 4" />
                  <circle cx={rx} cy={ry} r={Math.max(14, Math.min(26, 11 + Math.sqrt(mod.count) * 2.5))} fill="var(--bg-raised)" stroke="var(--primary)" strokeWidth="1.4" />
                  <text x={rx} y={ry - 2} textAnchor="middle" fill="var(--text-primary)" fontSize="10.5" fontWeight="600">
                    {mod.name.slice(0, 12)}
                  </text>
                  <text x={rx} y={ry + 11} textAnchor="middle" fill="var(--text-muted)" fontSize="9.5" fontFamily="var(--font-mono)">
                    {mod.count}
                  </text>
                </g>
              );
            })}
          </svg>
        </section>

        {/* ANIMATED CIRCULAR RATIOS + HORIZONTAL DISTRIBUTION */}
        <section className="bastion-panel bastion-analytics">
          <div className="bastion-panel-head">
            <h2>Coverage &amp; Verification Ratios</h2>
            <span>Actual graph ratios</span>
          </div>
          <div className="bastion-gauges-row">
            <CircularGauge
              label="Mapped Reqs"
              numerator={analytics.reqMapped}
              denominator={analytics.reqTotal}
              color="var(--pink)"
              onClick={() => navigate(`/projects/${projectId}/traceability`)}
            />
            <CircularGauge
              label="Verified Edges"
              numerator={analytics.verifiedEdges}
              denominator={analytics.totalEdges}
              color="var(--primary)"
              onClick={() => navigate(`/projects/${projectId}/dependencies`)}
            />
            <CircularGauge
              label="Test-Linked Code"
              numerator={analytics.testedCodeCount}
              denominator={Math.max(1, analytics.fnClassCount)}
              color="var(--warning)"
              onClick={() => navigate(`/projects/${projectId}/tests`)}
            />
          </div>

          <div className="bastion-dist-list">
            {sortedTypes.slice(0, 7).map(([type, count]) => (
              <button
                key={type}
                type="button"
                className="bastion-dist-row"
                onClick={() => navigate(`/projects/${projectId}/graph?nodeType=${type}`)}
              >
                <span className="bastion-dist-label">
                  <i style={{ background: nodeColor(type) }} />
                  {type.toLowerCase().replaceAll('_', ' ')}
                </span>
                <span className="bastion-dist-track">
                  <span style={{ width: `${Math.max(4, (count / maxTypeCount) * 100)}%`, background: nodeColor(type) }} />
                </span>
                <b>{count}</b>
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* BOTTOM SECTION: HEATMAP MATRIX + MODULE CONNECTIONS & DIAGNOSTICS */}
      <div className="bastion-bottom-grid">
        <section className="bastion-panel">
          <div className="bastion-panel-head">
            <div>
              <h2>Module × {analytics.reqTotal > 0 ? 'Requirement' : 'Test'} Relationship Heatmap</h2>
              <p>Actual link counts between repository modules and tracked artifacts</p>
            </div>
            <button type="button" className="v2-link-btn" onClick={() => navigate(`/projects/${projectId}/traceability`)}>
              Traceability matrix →
            </button>
          </div>
          {analytics.heatRows.length > 0 && analytics.heatCols.length > 0 ? (
            <div className="bastion-heatmap-wrap">
              <table className="bastion-heatmap">
                <thead>
                  <tr>
                    <th>Module</th>
                    {analytics.heatCols.map((c) => (
                      <th key={c.id} title={c.name}>{c.name.slice(0, 12)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {analytics.heatRows.map((row, rIdx) => (
                    <tr key={row}>
                      <td>{row}</td>
                      {analytics.heatCols.map((c, cIdx) => {
                        const val = analytics.heatMatrix[rIdx][cIdx];
                        const alpha = val === 0 ? 0.04 : Math.min(0.65, 0.14 + val * 0.15);
                        return (
                          <td
                            key={`${row}-${c.id}`}
                            style={{ background: `rgba(45, 223, 193, ${alpha})` }}
                            onClick={() => navigate(`/projects/${projectId}/graph?nodeId=${encodeURIComponent(c.id)}`)}
                            title={`${row} ↔ ${c.name}: ${val} link(s)`}
                          >
                            {val}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="inspector-note">Not enough requirement or test links in this snapshot to render a heatmap.</p>
          )}
        </section>

        <section className="bastion-panel">
          <div className="bastion-panel-head">
            <h2>Most Connected Modules &amp; Diagnostics</h2>
          </div>
          <div className="bastion-mod-list">
            {analytics.topModules.slice(0, 5).map((m) => (
              <button
                key={m.name}
                type="button"
                className="bastion-mod-row"
                onClick={() => navigate(`/projects/${projectId}/graph`)}
              >
                <span>{m.name}</span>
                <small>{m.count} entities · {m.degree} links</small>
              </button>
            ))}
          </div>
          {project.analysis && (
            <div className="bastion-diag-box">
              {Object.entries(project.analysis.files).map(([st, cnt]) => (
                <div key={st}><span>{st.replaceAll('_', ' ')}</span><b>{cnt}</b></div>
              ))}
            </div>
          )}
          <div style={{ marginTop: 12, display: 'flex', justifyContent: 'flex-end' }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ color: 'var(--danger-text)' }}
              onClick={async () => {
                if (window.confirm(`Delete "${project.name}" from storage?`)) {
                  await api.deleteProject(project.id);
                  navigate('/projects');
                }
              }}
            >
              Delete project
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
