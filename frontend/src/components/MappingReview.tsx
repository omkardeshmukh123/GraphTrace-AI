import '../pages/Tests.css';
import { useEffect, useState } from 'react';
import { api } from '../api';
import type { GraphNode } from '../api';

const CODE = new Set(['FILE', 'PACKAGE', 'MODULE', 'CLASS', 'INTERFACE', 'METHOD', 'FUNCTION']);

export default function MappingReview({ projectId, requirementId, onSaved }: {
  projectId: string; requirementId: string; onSaved: () => void;
}) {
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [decision, setDecision] = useState<'map' | 'remove'>('map');
  const [note, setNote] = useState('');
  const [results, setResults] = useState<GraphNode[]>([]);
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [review, setReview] = useState<Awaited<ReturnType<typeof api.mappingReviews>> | null>(null);

  useEffect(() => {
    let active = true;
    api.mappingReviews(projectId).then(result => { if (active) setReview(result); })
      .catch(() => { if (active) setMessage('Could not load mapping review details.'); });
    return () => { active = false; };
  }, [projectId]);

  async function save() {
    if (!review) return;
    setSaving(true);
    setMessage('');
    try {
      await api.saveMappingReview(projectId, { version: review.version, requirement_id: requirementId,
        implementation_id: selected, decision, note });
      setReview(await api.mappingReviews(projectId));
      setMessage('Mapping review saved.');
      onSaved();
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'Could not save the review.');
    } finally {
      setSaving(false);
    }
  }

  return <details className="glass-card test-panel">
    <summary>Review implementation mapping</summary>
    <form className="test-controls" onSubmit={event => { event.preventDefault(); void save(); }}>
      <label>Find code <input value={search} maxLength={200} onChange={event => setSearch(event.target.value)} /></label>
      <button type="button" className="btn btn-secondary" onClick={async () => {
        setSelected('');
        try {
          const response = await api.searchEntities(projectId, search);
          const matches = response.entities.filter(node => CODE.has(node.type));
          setResults(matches);
          setMessage(matches.length ? '' : 'No matching code in these search results.');
        } catch {
          setMessage('Could not search the project.');
        }
      }}>Search</button>
      <label>Code entity <select value={selected} onChange={event => setSelected(event.target.value)}>
        <option value="">Select a code entity</option>
        {results.map(node => <option key={node.id} value={node.id}>{String(node.properties.reference ?? node.name)}</option>)}
      </select></label>
      <label>Decision <select value={decision} onChange={event => setDecision(event.target.value === 'remove' ? 'remove' : 'map')}>
        <option value="map">Record manual mapping</option><option value="remove">Remove mapping</option>
      </select></label>
      <label>Review note <input value={note} maxLength={1000} onChange={event => setNote(event.target.value)} /></label>
      <button className="btn btn-primary" disabled={saving || !review || !selected || !note.trim()}>Save review</button>
    </form>
    {message && <p role="status">{message}</p>}
    <ul>{review?.reviews.filter(item => item.requirement_id === requirementId).map(item =>
      <li key={item.version}>{item.decision} · {item.note}</li>)}</ul>
  </details>;
}
