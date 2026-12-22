import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import type { ProjectSummary, RevisionComparisonView, RevisionEntity, RevisionStatus } from '../api';
import RevisionLinkReview from './RevisionLinkReview';
import RevisionImpactReview from './RevisionImpactReview';

const statuses: [RevisionStatus, string][] = [
  ['modified', 'Modified'], ['added', 'Added'], ['removed', 'Removed'],
  ['moved', 'Moved'], ['renamed', 'Renamed'], ['moved_and_renamed', 'Moved & renamed'],
  ['ambiguous', 'Ambiguous'], ['not_evaluated', 'Not evaluated'], ['unchanged', 'Unchanged'],
];

function EntityLocation({ entity, projectId }: { entity: RevisionEntity | null; projectId: string }) {
  if (!entity) return <span className="revision-muted">—</span>;
  return (
    <div className="revision-location">
      <Link to={`/projects/${projectId}/graph?nodeId=${encodeURIComponent(entity.id)}`}>{entity.name}</Link>
      <small>{entity.reference || entity.path || entity.type}</small>
      {entity.line_start != null && <small>Lines {entity.line_start}–{entity.line_end ?? entity.line_start}</small>}
    </div>
  );
}

function GitEvidence({ evidence }: { evidence: NonNullable<RevisionComparisonView['git_evidence']> }) {
  const [offset, setOffset] = useState(0);
  const page = evidence.changes.slice(offset, offset + 25);
  return <section className="impact-bottom" aria-label="Git file changes">
    <div className="revision-results-heading">
      <div><h2>Git file changes</h2><small>{evidence.baseline_commit.slice(0, 12)} → {evidence.current_commit.slice(0, 12)}</small></div>
      <span>{evidence.changes.length} included file changes · {evidence.omitted_changes} omitted</span>
    </div>
    <div className="impact-table-wrap">
      <table className="impact-table">
        <thead><tr><th>Change</th><th>Baseline path</th><th>Current path</th><th>Rename similarity</th></tr></thead>
        <tbody>
          {page.map((change, index) => <tr key={offset + index}>
            <td>{({ A: 'Added', D: 'Deleted', M: 'Modified', R: 'Renamed', C: 'Copied', T: 'Type changed' })[change.status]}</td>
            <td>{change.old_path ?? '—'}</td><td>{change.new_path ?? '—'}</td>
            <td>{change.similarity == null ? '—' : `${change.similarity}%`}</td>
          </tr>)}
          {!page.length && <tr><td colSpan={4}>No included tracked file changes.</td></tr>}
        </tbody>
      </table>
    </div>
    <div className="revision-pagination">
      <button type="button" className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => setOffset(offset - 25)}>Previous Git files</button>
      <span>{page.length ? `${offset + 1}–${offset + page.length} of ${evidence.changes.length}` : '0 files'}</span>
      <button type="button" className="btn btn-secondary btn-sm" disabled={offset + 25 >= evidence.changes.length} onClick={() => setOffset(offset + 25)}>Next Git files</button>
    </div>
  </section>;
}

export default function RevisionComparison({ projectId, projects }: {
  projectId: string;
  projects: ProjectSummary[];
}) {
  const baselines = projects.filter(project => project.id !== projectId);
  const [params, setParams] = useSearchParams();
  const baselineId = baselines.find(project => project.id === params.get('baseline'))?.id ?? '';
  const baselineGit = baselines.find(project => project.id === baselineId)?.git_revision;
  const currentGit = projects.find(project => project.id === projectId)?.git_revision;
  const linkMode = params.get('revisionView') === 'links';
  const impactEntityId = params.get('impactEntity') ?? '';
  const impactSide = params.get('impactSide') === 'baseline' ? 'baseline' : 'current';
  const status = statuses.find(([value]) => value === params.get('revisionStatus'))?.[0] ?? '';
  const requestedOffset = Number(params.get('revisionOffset') ?? 0);
  const offset = Number.isSafeInteger(requestedOffset) && requestedOffset >= 0 ? requestedOffset : 0;
  const updateSelection = (baseline: string, filter: RevisionStatus | '', pageOffset: number) => {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (baseline) next.set('baseline', baseline); else next.delete('baseline');
      if (filter) next.set('revisionStatus', filter); else next.delete('revisionStatus');
      if (pageOffset) next.set('revisionOffset', String(pageOffset)); else next.delete('revisionOffset');
      next.delete('impactEntity');
      next.delete('impactSide');
      if (baseline !== baselineId) {
        next.delete('linkStatus');
        next.delete('linkOffset');
      }
      return next;
    }, { replace: true });
  };
  const selectImpact = (entityId: string, side: 'baseline' | 'current') => {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set('impactEntity', entityId);
      next.set('impactSide', side);
      next.delete('impactDepth');
      return next;
    }, { replace: true });
  };
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ key: string; result?: RevisionComparisonView; error?: string } | null>(null);
  const key = baselineId && !linkMode ? JSON.stringify([projectId, baselineId, status, offset, attempt]) : '';
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    api.compareRevisions(projectId, baselineId, status, offset, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setResponse({ key, result });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResponse({ key, error: error instanceof Error ? error.message : 'Comparison failed' });
      });
    return () => controller.abort();
  }, [key, projectId, baselineId, status, offset]);

  const active = response?.key === key ? response : null;
  const result = active?.result;

  return (
    <section className="revision-comparison" aria-label="Stored snapshot comparison">
      <div className="revision-controls impact-bottom">
        <div>
          <label htmlFor="revision-baseline">Baseline (older snapshot)</label>
          <select id="revision-baseline" value={baselineId} onChange={event => updateSelection(event.target.value, status, 0)}>
            <option value="">Select a baseline snapshot</option>
            {baselines.map(project => <option key={project.id} value={project.id}>{project.name} · {project.id.slice(0, 8)}</option>)}
          </select>
        </div>
        <div>
          <span className="revision-muted">Current snapshot</span>
          <strong>{projects.find(project => project.id === projectId)?.name ?? projectId}</strong>
          <small className="revision-muted">{projectId.slice(0, 8)}</small>
        </div>
        {!linkMode && <div>
          <label htmlFor="revision-status">Show</label>
          <select id="revision-status" value={status} onChange={event => updateSelection(baselineId, event.target.value as RevisionStatus | '', 0)} disabled={!baselineId}>
            <option value="">All review items</option>
            {statuses.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </div>}
      </div>
      {baselineId && <div className="ide-segmented revision-review-tabs" role="tablist" aria-label="Revision review mode">
        {([['artifacts', 'Artifact changes'], ['links', 'Relationship review']] as const).map(([value, label]) =>
          <button type="button" role="tab" aria-selected={linkMode === (value === 'links')}
            className={linkMode === (value === 'links') ? 'active' : ''} key={value}
            onClick={() => setParams(previous => {
              const next = new URLSearchParams(previous);
              if (value === 'links') next.set('revisionView', 'links'); else next.delete('revisionView');
              return next;
            }, { replace: true })}>{label}</button>)}
      </div>}
      {!baselineId && <div className="ide-banner" role="status">{baselines.length
        ? 'Select the older upload of the same repository to compare against this snapshot.'
        : 'Upload another revision of this repository before comparing snapshots.'}</div>}
      {key && !active && <div role="status" className="ide-banner">Comparing stored snapshots…</div>}
      {active?.error && <div className="ide-banner">
        <span role="alert">{active.error}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt(value => value + 1)}>Retry comparison</button>
      </div>}
      {baselineId && linkMode && <RevisionLinkReview projectId={projectId} baselineId={baselineId} />}
      {result && <>
        {result.git_evidence && <GitEvidence key={result.git_evidence.baseline_commit + result.git_evidence.current_commit}
          evidence={result.git_evidence} />}
        {!result.git_evidence && baselineGit && currentGit && baselineGit.repository_key === currentGit.repository_key &&
          <div className="ide-banner">Git file evidence was not captured for this commit pair. Import the current commit with the selected older commit as its Git baseline to include it.</div>}
        <div className="revision-metrics" aria-label="Revision summary">
          {statuses.map(([value, label]) => <button type="button" className="impact-metric" key={value}
            aria-pressed={status === value} onClick={() => updateSelection(baselineId, status === value ? '' : value, 0)}>
            <span>{label}</span><strong>{result.counts[value]}</strong>
          </button>)}
        </div>
        <div className="ide-banner">Move and rename matches are content-based candidates. Unavailable fingerprints need review. Snapshot graphs are preserved.</div>
        <div className="impact-bottom">
          <div className="revision-results-heading"><h2>Artifact changes</h2><span role="status">{result.total} {status === 'unchanged' ? 'unchanged entities' : 'review items'}</span></div>
          <div className="impact-table-wrap">
            <table className="impact-table">
              <thead><tr><th>Status</th><th>Baseline</th><th>Current</th><th>Evidence</th><th>Impact</th></tr></thead>
              <tbody>
                {result.items.map(item => <tr key={`${item.before?.id ?? ''}:${item.after?.id ?? ''}`}>
                  <td><strong>{statuses.find(([value]) => value === item.status)?.[1]}</strong><br/><small>{(item.after ?? item.before)?.type}</small></td>
                  <td><EntityLocation entity={item.before} projectId={result.baseline_id} /></td>
                  <td><EntityLocation entity={item.after} projectId={result.project_id} /></td>
                  <td>{item.reason}<br/><small>{(item.after ?? item.before)?.fingerprint_kind ?? 'Fingerprint unavailable'}</small></td>
                  <td>{!['unchanged', 'ambiguous', 'not_evaluated'].includes(item.status) &&
                    <button type="button" className="btn btn-secondary btn-sm"
                      onClick={() => selectImpact((item.after ?? item.before)!.id, item.after ? 'current' : 'baseline')}>Review impact</button>}</td>
                </tr>)}
                {!result.items.length && <tr><td colSpan={5}>No matching review items.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="revision-pagination">
            <button type="button" className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => updateSelection(baselineId, status, Math.max(0, offset - result.limit))}>Previous</button>
            <span>{result.total ? `${offset + 1}–${offset + result.items.length} of ${result.total}` : '0 results'}</span>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!result.has_more} onClick={() => updateSelection(baselineId, status, offset + result.limit)}>Next</button>
          </div>
        </div>
        {result.excluded_types.length > 0 && <p className="revision-muted">Outside this comparison: {result.excluded_types.join(', ')}. Source fingerprint changes describe static artifacts; runtime behavior requires review.</p>}
      </>}
      {baselineId && !linkMode && impactEntityId && <RevisionImpactReview projectId={projectId} baselineId={baselineId}
        entityId={impactEntityId} side={impactSide} onClose={() => setParams(previous => {
          const next = new URLSearchParams(previous);
          next.delete('impactEntity');
          next.delete('impactSide');
          next.delete('impactDepth');
          return next;
        }, { replace: true })} />}
    </section>
  );
}
