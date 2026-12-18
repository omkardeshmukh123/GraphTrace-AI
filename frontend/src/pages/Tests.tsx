import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AlpinePageHeader } from '../components/ui/PagePrimitives';
import { api } from '../api';
import type { GraphEdge, GraphNode } from '../api';
import './Tests.css';

type Catalog = {
  files: GraphNode[];
  cases: GraphNode[];
  nodes: Map<string, GraphNode>;
  links: Map<string, GraphEdge[]>;
  evaluated: boolean;
};

type Filter = 'all' | 'mapped' | 'unmapped';

function sourceLocation(node: GraphNode) {
  const { path, line_start: line } = node.properties;
  return typeof line === 'number' ? `${path}:${line}` : String(path ?? node.name);
}

function entityLabel(node: GraphNode) {
  return String(node.properties.reference ?? node.name);
}

export default function Tests() {
  const { projectId } = useParams();
  return projectId ? <ProjectTests key={projectId} projectId={projectId} /> : null;
}

function ProjectTests({ projectId }: { projectId: string }) {
  const [params, setParams] = useSearchParams();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const search = params.get('q') ?? '';
  const requestedFilter = params.get('filter');
  const filter: Filter = requestedFilter === 'mapped' || requestedFilter === 'unmapped' ? requestedFilter : 'all';
  const selection = params.get('entity') ?? '';
  const selectedTestId = params.get('test') ?? '';
  const [mappingResult, setMappingResult] = useState<{
    entity: string; report: Awaited<ReturnType<typeof api.getTestsForEntity>>
  } | null>(null);
  const [mappingError, setMappingError] = useState<{ entity: string; message: string } | null>(null);
  const mapping = mappingResult?.entity === selection ? mappingResult.report : null;
  const queryError = mappingError?.entity === selection ? mappingError.message : '';
  const [queryAttempt, setQueryAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    Promise.all([api.getTests(projectId), api.getGraph(projectId)]).then(([report, graph]) => {
      if (!active) return;
      const knownTests = new Set(report.cases.map(test => test.id));
      const links = new Map<string, GraphEdge[]>();
      for (const edge of graph.relationships) {
        if (edge.type !== 'TESTED_BY' || !knownTests.has(edge.target)) continue;
        const existing = links.get(edge.target);
        if (existing) existing.push(edge);
        else links.set(edge.target, [edge]);
      }
      setCatalog({
        ...report,
        nodes: new Map(graph.nodes.map(node => [node.id, node])),
        links,
        evaluated: graph.nodes.some(node => node.type === 'PROJECT' && node.properties.test_analysis === 'pytest_static'),
      });
    }).catch(error => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [projectId, attempt]);

  useEffect(() => {
    if (!selection) return;
    let active = true;
    api.getTestsForEntity(projectId, selection).then(result => {
      if (active) setMappingResult({ entity: selection, report: result });
    }).catch(error => { if (active) setMappingError({ entity: selection, message: error.message }); });
    return () => { active = false; };
  }, [projectId, selection, queryAttempt]);

  function updateParam(key: string, value: string, replace = false) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (value) next.set(key, value);
      else next.delete(key);
      if (key === 'entity') { next.delete('filter'); next.delete('test'); }
      return next;
    }, { replace });
  }

  function selectEntity(id: string) {
    updateParam('entity', id);
    setMappingResult(null);
    setMappingError(null);
  }

  const graphLink = (id: string) => `/projects/${projectId}/graph?nodeId=${encodeURIComponent(id)}`;
  const entities = [...(catalog?.nodes.values() ?? [])]
    .filter(node => ['REQUIREMENT', 'CLASS', 'FUNCTION', 'METHOD', 'FILE'].includes(node.type))
    .sort((a, b) => entityLabel(a).localeCompare(entityLabel(b)));
  const scoped = selection ? mapping?.tests ?? [] : catalog?.cases ?? [];
  const matched = scoped.filter(test =>
    `${test.name} ${test.properties.path ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()));
  const mappedCount = matched.filter(test => catalog?.links.has(test.id)).length;
  const filters: { value: Filter; label: string; count: number }[] = [
    { value: 'all', label: 'All tests', count: matched.length },
    { value: 'mapped', label: 'Mapped', count: mappedCount },
    { value: 'unmapped', label: 'Unmapped', count: matched.length - mappedCount },
  ];
  const visible = matched.filter(test =>
    filter === 'all' || (filter === 'mapped') === Boolean(catalog?.links.has(test.id)));
  const selectedTest = visible.find(test => test.id === selectedTestId) ?? visible[0];
  const edges = (selection ? mapping?.relationships : catalog?.links.get(selectedTest?.id))
    ?.filter(edge => edge.type === 'TESTED_BY' && edge.target === selectedTest?.id) ?? [];
  const paths = mapping?.evidence_paths.filter(path => path.at(-1) === selectedTest?.id) ?? [];
  const pending = Boolean(selection && !mapping && !queryError);
  const unreadable = catalog?.files.filter(file => file.properties.status !== 'parsed') ?? [];

  return (
    <section className="page-container test-page">
      <AlpinePageHeader
        kicker="VERIFICATION SUITE"
        title="Tests"
        subtitle="Browse pytest definitions and trace their static references to code."
        actions={<Link className="btn btn-secondary btn-sm" to={`/projects/${projectId}/graph`}>Open graph</Link>}
      />

      {loadError && <div className="test-panel" role="alert">
        <p>Could not load tests. {loadError}</p>
        <button className="btn btn-secondary" onClick={() => { setLoadError(''); setAttempt(attempt + 1); }}>Retry</button>
      </div>}
      {!catalog && !loadError && <p role="status" className="test-panel">Loading tests…</p>}

      {catalog && <>
        <dl className="stat-grid">
          <div className="stat-card"><dt className="stat-label">Total tests</dt><dd className="stat-value">{catalog.cases.length}</dd><p className="stat-desc">Static pytest definitions</p></div>
          <div className="stat-card"><dt className="stat-label">Mapped tests</dt><dd className="stat-value test-stat-mapped">{catalog.links.size}</dd><p className="stat-desc">Resolved code references</p></div>
          <div className="stat-card"><dt className="stat-label">Unmapped tests</dt><dd className="stat-value test-stat-unmapped">{catalog.cases.length - catalog.links.size}</dd><p className="stat-desc">No resolved code reference</p></div>
          <div className="stat-card"><dt className="stat-label">Candidate files</dt><dd className="stat-value">{catalog.files.length}</dd><p className="stat-desc">Files found by pytest discovery</p></div>
        </dl>
        {unreadable.length > 0 && <aside className="test-panel">
          <strong>Some files could not be parsed</strong>
          <ul>{unreadable.map(file => <li key={file.id}>{file.name} · {file.properties.status === 'unreadable' ? 'Unreadable' : 'Parse error'}</li>)}</ul>
        </aside>}

        <div className="test-workspace">
        <section className="glass-card test-list-panel" aria-label="Test catalog">
          <div className="test-controls">
            <label htmlFor="test-search">Find a test
              <input id="test-search" type="search" maxLength={200} value={search}
                onChange={event => updateParam('q', event.target.value, true)} placeholder="Name or file path" />
            </label>
            <label htmlFor="test-entity">Requirement or code entity
              <select id="test-entity" value={selection} onChange={event => selectEntity(event.target.value)}>
                <option value="">Entire project</option>
                {entities.map(node => <option key={node.id} value={node.id}>{entityLabel(node)} · {node.type}</option>)}
              </select>
            </label>
          </div>
          <div className="test-filters" role="group" aria-label="Mapping status">
            {filters.filter(item => !selection || item.value !== 'unmapped').map(item =>
              <button key={item.value} aria-pressed={filter === item.value}
                onClick={() => updateParam('filter', item.value === 'all' ? '' : item.value)}>
                {item.label} <span>{item.count}</span>
              </button>)}
          </div>
          <div className="test-list">
            {visible.map(test => {
              const mapped = catalog.links.has(test.id);
              return <button className="test-list-item" key={test.id} type="button"
                aria-pressed={selectedTest?.id === test.id} onClick={() => updateParam('test', test.id)}>
                <span className={mapped ? 'badge-mapped' : 'badge-unmapped'}>{mapped ? '● Mapped' : '○ Unmapped'}</span>
                <strong>{test.name}</strong>
                <code>{sourceLocation(test)}</code>
              </button>;
            })}
            {!pending && !queryError && visible.length === 0 && <p className="test-list-empty">No matching tests.</p>}
          </div>
        </section>

        <section className="glass-card test-detail" aria-label="Test details" aria-busy={pending}>
          {pending && <p role="status" className="test-panel">Finding mapped tests…</p>}
          {queryError && <div role="alert" className="test-panel">
            <p>Could not find mapped tests. {queryError}</p>
            <button className="btn btn-secondary" onClick={() => { setMappingError(null); setQueryAttempt(queryAttempt + 1); }}>Retry</button>
          </div>}
          {!pending && !queryError && visible.length === 0 && <div className="test-panel test-empty">
            <h2>{mapping?.status === 'not_evaluated' || (!selection && !catalog.evaluated && !catalog.cases.length)
              ? 'Tests have not been evaluated for this snapshot'
              : mapping?.status === 'unmapped' ? 'No mapped tests for this entity'
              : !catalog.cases.length ? 'No pytest test definitions found'
              : 'No tests match these filters'}</h2>
            {mapping?.status === 'unmapped' && <p>Try another entity or browse the entire project.</p>}
          </div>}
          {selectedTest && <article className="test-case">
              <header>
                <div>
                  <span className={edges.length ? 'badge-mapped' : 'badge-unmapped'}>{edges.length ? 'Mapped' : 'Unmapped'}</span>
                  <h2>{selectedTest.name}</h2>
                  <code>{sourceLocation(selectedTest)}</code>
                </div>
                <Link className="btn btn-secondary btn-sm" to={graphLink(selectedTest.id)}>View in Graph</Link>
              </header>
              {edges.length > 0 ? <div className="test-evidence">
                <h3>Mapping evidence ({edges.length})</h3>
                <ul>{edges.map(edge => {
                  const source = catalog.nodes.get(edge.source);
                  return <li key={edge.source}>
                    <Link to={graphLink(edge.source)}>{source ? entityLabel(source) : edge.source}</Link>
                    <code>{String(edge.properties?.path ?? '')}:{String(edge.properties?.line_start ?? '')}</code>
                  </li>;
                })}</ul>
                {paths.map(path => <p className="test-path" key={path.join('/')}>
                  {path.map((id, index) => <span key={id}>
                    {index > 0 && <span aria-hidden="true"> → </span>}
                    <Link to={graphLink(id)}>{catalog.nodes.get(id)?.name ?? id}</Link>
                  </span>)}
                </p>)}
              </div> : <p>No production code reference was resolved by static analysis.</p>}
            </article>}
        </section>
        </div>
      </>}
    </section>
  );
}

