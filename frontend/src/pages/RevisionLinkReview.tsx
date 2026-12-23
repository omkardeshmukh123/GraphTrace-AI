import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../api';
import type { LinkDecision, LinkReviewStatus, LinkReviewView, SnapshotRelationship } from '../api';

const statuses: [LinkReviewStatus, string][] = [
  ['stale_candidate', 'Stale candidate'], ['review_required', 'Review required'],
  ['added', 'Added'], ['retained', 'Retained'], ['ambiguous', 'Ambiguous'], ['not_evaluated', 'Not evaluated'],
];

function RelationshipEvidence({ edge, projectId }: { edge: SnapshotRelationship | null; projectId: string }) {
  if (!edge) return <span className="revision-muted">No matched relationship</span>;
  const props = edge.relationship.properties ?? {};
  const endpoint = (node: SnapshotRelationship['source']) =>
    <Link to={`/projects/${projectId}/graph?nodeId=${encodeURIComponent(node.id)}`}>{node.reference || node.name}</Link>;
  return (
    <div className="revision-location">
      {endpoint(edge.source)}
      <small>↓ {edge.relationship.type}</small>
      {endpoint(edge.target)}
      <small>{typeof props.path === 'string' ? props.path : 'Source location unavailable'}
        {typeof props.line_start === 'number' ? `:${props.line_start}` : ''}</small>
      <small>{String(props.provenance ?? 'Stored link')}</small>
      {Object.keys(props).length > 0 && <details>
        <summary>Stored evidence</summary>
        <pre className="revision-evidence">{JSON.stringify(props, null, 2)}</pre>
      </details>}
    </div>
  );
}

const decisionLabels: Record<LinkDecision, string> = {
  acknowledge_removed: 'Acknowledge removed link', verify_current: 'Verify current evidence', needs_followup: 'Needs follow-up',
};

function LinkDecisionForm({ item, projectId, baselineId, onSaved }: {item: LinkReviewView['items'][number]; projectId: string; baselineId: string; onSaved: () => void}) {
  const options: LinkDecision[] = ['needs_followup'];
  if (item.status === 'stale_candidate') options.unshift('acknowledge_removed');
  if (item.after && !['ambiguous', 'not_evaluated'].includes(item.status)) options.unshift('verify_current');
  const [decision, setDecision] = useState<LinkDecision>(item.decision?.decision ?? options[0]);
  const [note, setNote] = useState(item.decision?.note ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function save() {
    setSaving(true);
    setError('');
    try {
      await api.saveRevisionLinkReview(projectId, {baseline_id: baselineId, review_id: item.review_id,
        version: item.decision?.version ?? 0, decision, note: note.trim()});
      onSaved();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not save review');
    } finally {
      setSaving(false);
    }
  }
  return <div className="revision-location">
    {item.decision && <><strong>{decisionLabels[item.decision.decision]}</strong><small>{item.decision.note}</small></>}
    <details><summary>{item.decision ? 'Update review' : 'Review link'}</summary>
      <div style={{display: 'grid', gap: 8, marginTop: 8}}>
        <select aria-label="Review decision" value={decision} onChange={event => setDecision(event.target.value as LinkDecision)} disabled={saving}>
          {options.map(option => <option key={option} value={option}>{decisionLabels[option]}</option>)}
        </select>
        <textarea aria-label="Review note" value={note} onChange={event => setNote(event.target.value)} maxLength={2000} rows={2} disabled={saving} placeholder="Record the evidence reviewed" />
        <button type="button" className="btn btn-secondary btn-sm" disabled={saving || !note.trim()} onClick={() => void save()}>{saving ? 'Saving…' : 'Save review'}</button>
        {error && <small role="alert">{error}</small>}
      </div>
    </details>
  </div>;
}

export default function RevisionLinkReview({ projectId, baselineId }: { projectId: string; baselineId: string }) {
  const [params, setParams] = useSearchParams();
  const status = statuses.find(([value]) => value === params.get('linkStatus'))?.[0] ?? '';
  const requestedOffset = Number(params.get('linkOffset') ?? 0);
  const offset = Number.isSafeInteger(requestedOffset) && requestedOffset >= 0 ? requestedOffset : 0;
  const updateSelection = (filter: LinkReviewStatus | '', pageOffset: number) => {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (filter) next.set('linkStatus', filter); else next.delete('linkStatus');
      if (pageOffset) next.set('linkOffset', String(pageOffset)); else next.delete('linkOffset');
      return next;
    }, { replace: true });
  };
  const [attempt, setAttempt] = useState(0);
  const [response, setResponse] = useState<{ key: string; result?: LinkReviewView; error?: string } | null>(null);
  const key = JSON.stringify([projectId, baselineId, status, offset, attempt]);
  useEffect(() => {
    const controller = new AbortController();
    api.reviewRevisionLinks(projectId, baselineId, status, offset, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setResponse({ key, result });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setResponse({ key, error: error instanceof Error ? error.message : 'Relationship review failed' });
      });
    return () => controller.abort();
  }, [key, projectId, baselineId, status, offset]);
  const active = response?.key === key ? response : null;
  const result = active?.result;
  return (
    <section className="revision-comparison" aria-label="Revision relationship review">
      <div className="ide-banner">Review historical dependency and traceability links. A stale candidate is a stored link missing from the current extraction. Review decisions attach to the exact snapshot evidence.</div>
      <div className="revision-filter">
        <label htmlFor="revision-link-status">Relationship status</label>
        <select id="revision-link-status" value={status} onChange={event => updateSelection(event.target.value as LinkReviewStatus | '', 0)}>
          <option value="">All review items</option>
          {statuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </div>
      {!active && <div className="ide-banner" role="status">Reviewing stored relationships…</div>}
      {active?.error && <div className="ide-banner"><span role="alert">{active.error}</span>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setAttempt(value => value + 1)}>Retry relationship review</button>
      </div>}
      {result && <>
        <div className="revision-metrics" aria-label="Relationship summary">
          {statuses.map(([value, label]) => <button type="button" className="impact-metric" key={value}
            aria-pressed={status === value} onClick={() => updateSelection(status === value ? '' : value, 0)}>
            <span>{label}</span><strong>{result.counts[value]}</strong>
          </button>)}
        </div>
        <div className="impact-bottom">
          <div className="revision-results-heading"><h2>Relationship review</h2><span role="status">{result.total} matching relationships</span></div>
          <div className="impact-table-wrap revision-link-table">
            <table className="impact-table">
              <thead><tr><th>Status</th><th>Baseline relationship</th><th>Current relationship</th><th>Reason</th><th>Review decision</th></tr></thead>
              <tbody>
                {result.items.map(item => {
                  const before = item.before?.relationship;
                  const after = item.after?.relationship;
                  return <tr key={JSON.stringify([before?.source, before?.type, before?.target, after?.source, after?.type, after?.target])}>
                    <td><strong>{statuses.find(([value]) => value === item.status)?.[1]}</strong></td>
                    <td><RelationshipEvidence edge={item.before} projectId={result.baseline_id} /></td>
                    <td><RelationshipEvidence edge={item.after} projectId={result.project_id} /></td>
                    <td>{item.reason}</td>
                    <td><LinkDecisionForm key={item.review_id + ':' + (item.decision?.version ?? 0)} item={item} projectId={projectId} baselineId={baselineId} onSaved={() => setAttempt(value => value + 1)} /></td>
                  </tr>;
                })}
                {!result.items.length && <tr><td colSpan={5}>No matching relationships.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="revision-pagination">
            <button type="button" className="btn btn-secondary btn-sm" disabled={offset === 0} onClick={() => updateSelection(status, Math.max(0, offset - result.limit))}>Previous</button>
            <span>{result.total ? `${offset + 1}–${offset + result.items.length} of ${result.total}` : '0 results'}</span>
            <button type="button" className="btn btn-secondary btn-sm" disabled={!result.has_more} onClick={() => updateSelection(status, offset + result.limit)}>Next</button>
          </div>
        </div>
      </>}
    </section>
  );
}
