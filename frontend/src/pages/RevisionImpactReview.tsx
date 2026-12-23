import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import type { RevisionImpactView } from '../api';
import type { StoredImpact } from '../impactEngine';
import ImpactAssessment from '../components/ImpactAssessment';

const categories = ['dependent', 'test', 'documentation', 'requirement'] as const;

function SnapshotImpact({ title, result }: { title: string; result: StoredImpact | null }) {
  const nameById = new Map(result ? [result.seed, ...result.items.map(item => item.node)].map(node => [node.id, node.name]) : []);
  const nodeName = (id: string) => nameById.get(id) ?? id;
  return (
    <section className="impact-bottom revision-impact-side" aria-label={title}>
      <div className="revision-results-heading"><h3>{title}</h3>
        {result && <span>{result.items.length} potential review candidates</span>}
      </div>
      {!result ? <p className="revision-empty">The selected artifact has no matched entity in this snapshot.</p> : <>
        <div className="revision-impact-seed">
          <Link to={`/projects/${result.project_id}/graph?nodeId=${encodeURIComponent(result.seed.id)}`}>{result.seed.name}</Link>
          <small>{String(result.seed.properties.reference ?? result.seed.properties.path ?? result.seed.type)}</small>
          <div className="revision-category-counts">
            {categories.map(category => <span key={category}>{category}: <strong>{result.items.filter(item => item.category === category).length}</strong></span>)}
          </div>
        </div>
        {result.truncated && <p className="revision-empty" role="status">Results bounded by the selected depth or entity limit.</p>}
        {result.assessment && <ImpactAssessment assessment={result.assessment} />}
        <div className="impact-table-wrap revision-link-table">
          <table className="impact-table">
            <thead><tr><th>Candidate</th><th>Evidence path</th></tr></thead>
            <tbody>
              {result.items.map(item => <tr key={item.node.id}>
                <td>
                  <div className="revision-location">
                    <Link to={`/projects/${result.project_id}/graph?nodeId=${encodeURIComponent(item.node.id)}`}>{item.node.name}</Link>
                    <small>{item.category} · {item.depth} hops · {item.status} evidence</small>
                    <small>{String(item.node.properties.path ?? item.node.properties.reference ?? '')}</small>
                  </div>
                </td>
                <td><details><summary>{item.path.map(step => step.relationship.type).join(' → ')}</summary>
                  <ol className="revision-path">
                    {item.path.map((step, index) => <li key={index}>
                      <span>{nodeName(step.relationship.source)} → {step.relationship.type} → {nodeName(step.relationship.target)}</span>
                      <small>{String(step.relationship.properties?.provenance ?? 'Stored edge')}</small>
                      {typeof step.relationship.properties?.path === 'string' && <small>{step.relationship.properties.path}{typeof step.relationship.properties.line_start === 'number' ? `:${step.relationship.properties.line_start}` : ''}</small>}
                    </li>)}
                  </ol>
                </details></td>
              </tr>)}
              {!result.items.length && <tr><td colSpan={2}>No review candidates at this depth.</td></tr>}
            </tbody>
          </table>
        </div>
      </>}
    </section>
  );
}

export default function RevisionImpactReview({ projectId, baselineId, entityId, side, onClose }: {
  projectId: string;
  baselineId: string;
  entityId: string;
  side: 'baseline' | 'current';
  onClose: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const requestedDepth = Number(params.get('impactDepth') ?? 2);
  const depth = [1, 2, 3, 8].includes(requestedDepth) ? requestedDepth : 2;
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ key: string; result?: RevisionImpactView; error?: string } | null>(null);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    panel.current?.focus({ preventScroll: true });
    panel.current?.scrollIntoView({ block: 'nearest' });
  }, [entityId, side]);
  const key = JSON.stringify([projectId, baselineId, entityId, side, depth, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    api.getRevisionImpact(projectId, baselineId, side, entityId, depth, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setResponse({ key, result });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResponse({ key, error: error instanceof Error ? error.message : 'Revision impact unavailable' });
      });
    return () => controller.abort();
  }, [key, projectId, baselineId, entityId, side, depth]);
  const active = response?.key === key ? response : null;
  const result = active?.result;
  const exportImpact = () => {
    if (!result) return;
    const report = {
      report_type: 'graphtrace_revision_impact',
      report_version: 1,
      generated_at: new Date().toISOString(),
      ...result,
      limitations: [
        'Each report uses the stored graph of its own snapshot and the recorded depth and entity limits.',
        'Impact entries are potential review candidates. Runtime behavior has not been evaluated.',
      ],
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2) + '\n'], { type: 'application/json' }));
    const link = document.createElement('a');
    const filename = `graphtrace-revision-impact-${result.baseline_id.slice(0, 8)}-${result.project_id.slice(0, 8)}`;
    link.href = url;
    link.download = filename.replace(/[^a-zA-Z0-9_-]/g, '_') + '.json';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <section ref={panel} tabIndex={-1} className="revision-comparison revision-impact-review" aria-label="Revision impact review">
      <div className="revision-results-heading">
        <h2>Revision impact review</h2>
        <div className="revision-filter">
          <label htmlFor="revision-impact-depth">Depth</label>
          <select id="revision-impact-depth" value={depth} onChange={event => {
            setParams(previous => {
              const next = new URLSearchParams(previous);
              next.set('impactDepth', event.target.value);
              return next;
            }, { replace: true });
          }}>
            {[1, 2, 3, 8].map(value => <option key={value} value={value}>{value} hops</option>)}
          </select>
          <button type="button" className="btn btn-secondary btn-sm" disabled={!result} onClick={exportImpact}>Export impact JSON</button>
          <button type="button" className="btn btn-secondary btn-sm" onClick={onClose}>Close impact review</button>
        </div>
      </div>
      {!active && <p role="status" className="ide-banner">Calculating independent snapshot impact paths…</p>}
      {active?.error && <div className="ide-banner"><span role="alert">{active.error}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt(value => value + 1)}>Retry impact review</button>
      </div>}
      {result && <>
        <div className="ide-banner">
          <strong>{result.change.after?.name ?? result.change.before?.name} · {result.change.status.replaceAll('_', ' ')}</strong>
          <span>{result.change.reason} The reports use separate snapshot graphs and identify potential review candidates. Runtime behavior has not been evaluated.</span>
        </div>
        <div className="revision-impact-grid">
          <SnapshotImpact title="Baseline impact" result={result.baseline} />
          <SnapshotImpact title="Current impact" result={result.current} />
        </div>
      </>}
    </section>
  );
}
