import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../api';
import type { GraphNode } from '../api';
import './Tests.css';

export default function Documentation() {
  const { projectId } = useParams();
  return projectId ? <DocumentCatalog key={projectId} projectId={projectId} /> : null;
}

function DocumentCatalog({ projectId }: { projectId: string }) {
  const [report, setReport] = useState<Awaited<ReturnType<typeof api.getDocumentation>> | null>(null);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [entityId, setEntityId] = useState('');
  const [offset, setOffset] = useState(0);
  const [entities, setEntities] = useState<GraphNode[]>([]);
  useEffect(() => {
    let active = true;
    api.getGraph(projectId).then(graph => {
      if (active) setEntities(graph.nodes.filter(node => ['REQUIREMENT', 'FUNCTION', 'METHOD', 'CLASS', 'FILE'].includes(node.type)));
    }).catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [projectId]);
  useEffect(() => {
    let active = true;
    api.getDocumentation(projectId, entityId, offset).then(result => { if (active) setReport(result); })
      .catch(reason => { if (active) setError(reason.message); });
    return () => { active = false; };
  }, [projectId, attempt, entityId, offset]);
  const matches = (node: GraphNode) => `${node.name} ${node.properties.path} ${node.properties.text}`.toLowerCase().includes(search.toLowerCase());
  const sections = report?.sections.filter(matches) ?? [];
  const selected = sections.find(section => section.id === selectedId) ?? sections[0];
  const link = (id: string) => `/projects/${projectId}/graph?nodeId=${encodeURIComponent(id)}`;
  return <main className="page-container test-page">
    <header className="page-header">
      <div><h1 className="page-title">Documentation Intelligence</h1>
        <p className="page-subtitle">Explore Markdown sections, source locations, and explicit code references.</p></div>
      <Link className="btn btn-secondary" to={`/projects/${projectId}/graph`}>Open Graph Explorer</Link>
    </header>
    {error && <div role="alert" className="test-panel"><p>{error}</p>
      <button className="btn btn-secondary" onClick={() => { setError(''); setAttempt(attempt + 1); }}>Retry</button></div>}
    {!report && !error && <p role="status">Loading documentation…</p>}
    {report && <>
      <div className="stat-grid">
        <div className="stat-card"><div className="stat-label">Documents</div><div className="stat-value">{report.documents.length}</div></div>
        <div className="stat-card"><div className="stat-label">Sections</div><div className="stat-value">{report.sections.length}</div></div>
      </div>
      {report.documents.filter(document => document.properties.status === 'unreadable').map(document =>
        <p key={document.id} role="status">Could not read {String(document.properties.path)}.</p>)}
      <div className="test-workspace">
        <section className="glass-card test-list-panel" aria-label="Document sections">
          <div className="test-controls"><label htmlFor="document-search">Find documentation
            <input id="document-search" type="search" placeholder="Title, path, or text" value={search} onChange={event => setSearch(event.target.value)} />
          </label></div>
          <div className="test-controls"><label htmlFor="document-entity">Requirement or code entity
            <select id="document-entity" value={entityId} onChange={event => {
              setEntityId(event.target.value); setOffset(0); setReport(null); setError('');
            }}>
              <option value="">Entire project</option>
              {entities.map(node => <option key={node.id} value={node.id}>{String(node.properties.reference ?? node.name)}</option>)}
            </select>
          </label></div>
          <div className="test-list">
            {sections.map(section => <button type="button" className="test-list-item" key={section.id}
              aria-pressed={section.id === selected?.id} onClick={() => setSelectedId(section.id)}>
              <strong>{section.name}</strong><code>{String(section.properties.path)}:{String(section.properties.line_start)}</code>
            </button>)}
            {!sections.length && <p>No matching sections found.</p>}
          </div>
          {(offset > 0 || report.has_more) && <div className="test-filters">
            <button disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 200))}>Previous</button>
            <button disabled={!report.has_more} onClick={() => setOffset(offset + 200)}>Next</button>
          </div>}
        </section>
        <section className="glass-card test-detail" aria-label="Document preview">
          {selected ? <article className="test-case"><header>
            <div><h2>{selected.name}</h2><code>{String(selected.properties.path)}:{String(selected.properties.line_start)}</code></div>
            <Link className="btn btn-secondary btn-sm" to={link(selected.id)}>View in Graph</Link>
          </header><pre style={{ whiteSpace: 'pre-wrap', font: 'inherit', lineHeight: 1.7 }}>{String(selected.properties.text ?? '')}</pre>
            {Array.isArray(selected.properties.unresolved_references) && selected.properties.unresolved_references.length > 0 &&
              <p>Some explicit references in this section could not be resolved uniquely.</p>}
            {report.relationships.filter(edge => edge.target === selected.id).map(edge =>
              <p key={edge.source}><Link to={link(edge.source)}>
                {String(entities.find(entity => entity.id === edge.source)?.properties.reference ?? 'View referenced entity')}
              </Link> · {String(edge.properties?.provenance)}</p>)}
          </article>
            : <p>{report.status === 'not_evaluated' ? 'Documentation has not been evaluated for this snapshot.'
              : entityId ? 'No documentation mapped to this entity.' : 'Select a section to inspect its source.'}</p>}
        </section>
      </div>
    </>}
  </main>;
}
