import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AlpinePageHeader } from '../components/ui/PagePrimitives';
import { api } from '../api';
import type { GraphNode } from '../api';
import './Tests.css';
import './Documentation.css';

type Report = Awaited<ReturnType<typeof api.getDocumentation>>;
type SearchMode = 'keyword' | 'semantic';
type Result = { key: string; report: Report } | { key: string; error: string };

const PAGE_SIZE = 25;
const ENTITY_TYPES = ['REQUIREMENT', 'PACKAGE', 'MODULE', 'FILE', 'CLASS', 'INTERFACE', 'METHOD', 'FUNCTION'];
const PROVENANCE: Record<string, string> = {
  explicit_reference: 'Explicit source reference',
  source_docstring: 'Source docstring',
  manual: 'Manual mapping',
  manual_mapping: 'Manual mapping',
};

function sourceLocation(properties: Record<string, unknown>) {
  const path = typeof properties.path === 'string' ? properties.path : '';
  const start = properties.line_start;
  const end = properties.line_end;
  const range = typeof start === 'number'
    ? String(start) + (typeof end === 'number' && end > start ? '–' + end : '')
    : '';
  return [path, range].filter(Boolean).join(':') || 'Source location unavailable';
}

function emptyCopy(report: Report, entityId: string, query: string) {
  if (report.status === 'not_evaluated' && !report.scope_total) return 'Documentation was not evaluated for this snapshot.';
  if (entityId && report.status === 'ambiguous') return 'A reference matched multiple entities. No documentation link was confirmed.';
  if (entityId && report.status === 'unmapped') return 'No documentation links point to this entity.';
  if (query) return 'No sections match your search in this scope.';
  return 'This snapshot has no document sections.';
}

export default function Documentation() {
  const { projectId } = useParams();
  return projectId ? <DocumentCatalog key={projectId} projectId={projectId} /> : null;
}

function DocumentCatalog({ projectId }: { projectId: string }) {
  const [result, setResult] = useState<Result | null>(null);
  const [search, setSearch] = useState('');
  const [mode, setMode] = useState<SearchMode>('keyword');
  const [submitted, setSubmitted] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [entityId, setEntityId] = useState('');
  const [offset, setOffset] = useState(0);
  const [entities, setEntities] = useState<GraphNode[] | null>(null);
  const [scopeError, setScopeError] = useState(false);
  const [scopeAttempt, setScopeAttempt] = useState(0);
  const query = (mode === 'semantic' ? submitted : search).trim();
  const key = JSON.stringify([projectId, mode, query, entityId, offset, attempt]);

  useEffect(() => {
    let active = true;
    api.getGraph(projectId, { nodeTypes: ENTITY_TYPES }).then(graph => {
      if (active) setEntities([...graph.nodes].sort((a, b) =>
        String(a.properties.reference ?? a.name).localeCompare(String(b.properties.reference ?? b.name))));
    }).catch(() => { if (active) setScopeError(true); });
    return () => { active = false; };
  }, [projectId, scopeAttempt]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const request = mode === 'semantic' && query
        ? api.searchDocumentationSemantically(projectId, entityId, offset, query, controller.signal, PAGE_SIZE)
        : api.getDocumentation(projectId, entityId, offset, query, controller.signal, PAGE_SIZE);
      request.then(report => { if (!controller.signal.aborted) setResult({ key, report }); })
        .catch(error => { if (!controller.signal.aborted) setResult({ key, error: error.message }); });
    }, mode === 'keyword' && query ? 180 : 0);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [projectId, entityId, offset, query, mode, key]);

  const current = result?.key === key ? result : null;
  const pending = current === null;
  const report = current && 'report' in current ? current.report : null;
  const error = current && 'error' in current ? current.error : '';
  const sections = report?.sections ?? [];
  const selected = sections.find(section => section.id === selectedId) ?? sections[0];
  const link = (id: string) => '/projects/' + projectId + '/graph?nodeId=' + encodeURIComponent(id);
  const changePage = (next: number) => { setOffset(next); setSelectedId(''); };
  const resetSearch = () => { setSearch(''); setSubmitted(''); changePage(0); };
  const fallback = report?.search_mode === 'keyword_fallback';
  const pageOffset = report?.offset ?? offset;

  return <section className="page-container test-page docs-page">
    <AlpinePageHeader
      kicker="KNOWLEDGE BASE"
      title="Documentation"
      subtitle="Find documentation and trace confirmed references to requirements and code."
      actions={<Link className="btn btn-secondary btn-sm" to={'/projects/' + projectId + '/graph'}>Open graph</Link>}
    />
    <div className="test-workspace docs-workspace">
      <section className="glass-card test-list-panel docs-catalog" aria-label="Document sections">
        <div className="test-filters docs-modes" role="group" aria-label="Search mode">
          {(['keyword', 'semantic'] as const).map(option =>
            <button key={option} type="button" aria-pressed={mode === option} onClick={() => {
              if (mode === option) return;
              if (option === 'keyword') setSearch(search.slice(0, 200));
              setMode(option); setSubmitted(''); changePage(0);
            }}>{option === 'keyword' ? 'Keyword' : 'Semantic'}</button>)}
        </div>
        <form className="test-controls docs-search" onSubmit={event => {
          event.preventDefault();
          if (mode === 'semantic' && search.trim()) {
            setSubmitted(search.trim()); changePage(0); setAttempt(attempt + 1);
          }
        }}>
          <label htmlFor="document-search">Search documentation
            <input id="document-search" type="search" value={search} maxLength={mode === 'keyword' ? 200 : 2000}
              placeholder={mode === 'keyword' ? 'Title, path, or keywords' : 'Describe what you’re looking for'}
              onChange={event => { setSearch(event.target.value); setSubmitted(''); changePage(0); }} />
          </label>
          <div className="docs-search-actions">
            {mode === 'semantic' && <button type="submit" className="btn btn-primary btn-sm" disabled={!search.trim()}>
              Search by meaning
            </button>}
            {search && <button type="button" className="btn btn-secondary btn-sm" onClick={resetSearch}>Clear</button>}
          </div>
        </form>
        {mode === 'semantic' && <p className="docs-muted">With OpenAI selected, semantic search sends the query and scoped section text to OpenAI.</p>}
        <div className="test-controls docs-scope">
          <label htmlFor="document-entity">Requirement or code entity
            <select id="document-entity" value={entityId} disabled={!entities}
              onChange={event => { setEntityId(event.target.value); changePage(0); }}>
              <option value="">Entire project</option>
              {entities?.map(node => <option key={node.id} value={node.id}>
                {String(node.properties.reference ?? node.name)} · {node.type}
              </option>)}
            </select>
          </label>
          {scopeError && <div role="alert" className="docs-muted">Could not load entity filters. <button type="button"
            className="btn btn-secondary btn-sm" onClick={() => { setScopeError(false); setScopeAttempt(scopeAttempt + 1); }}>
            Retry filters
          </button></div>}
        </div>
        <div className="docs-results-bar" role="status">
          {pending ? 'Loading documentation…' : report
            ? report.total > 0
              ? (pageOffset + 1) + '–' + (pageOffset + sections.length) + ' of ' + report.total + ' sections'
              : '0 matching sections'
            : ''}
        </div>
        {fallback && <p role="status" className="docs-notice">
          {report.fallback_reason === 'provider_busy' ? 'Semantic search is busy.'
            : report.fallback_reason === 'provider_timeout' ? 'Semantic search timed out.'
              : 'Semantic search is unavailable.'} Showing keyword results.
        </p>}
        {error && <div role="alert" className="docs-notice">{error} <button type="button"
          className="btn btn-secondary btn-sm" onClick={() => setAttempt(attempt + 1)}>Retry search</button></div>}
        {report?.documents.filter(document => document.properties.status === 'unreadable').map(document =>
          <p key={document.id} className="docs-notice">Could not read {sourceLocation(document.properties)}.</p>)}
        <div className="test-list docs-results" role="group" aria-label="Search results" aria-busy={pending}>
          {sections.map((section, index) => <button className="test-list-item" type="button" key={section.id}
            tabIndex={section.id === selected?.id ? 0 : -1} aria-pressed={section.id === selected?.id}
            onClick={() => setSelectedId(section.id)} onKeyDown={event => {
              const next = event.key === 'ArrowDown' ? index + 1 : event.key === 'ArrowUp' ? index - 1
                : event.key === 'Home' ? 0 : event.key === 'End' ? sections.length - 1 : null;
              if (next === null) return;
              event.preventDefault();
              const position = Math.max(0, Math.min(next, sections.length - 1));
              setSelectedId(sections[position].id);
              event.currentTarget.parentElement?.querySelectorAll('button')[position]?.focus();
            }}>
            <strong>{section.name}</strong>
            <code>{sourceLocation(section.properties)}</code>
          </button>)}
          {report && sections.length === 0 && <p className="test-list-empty">{emptyCopy(report, entityId, query)}</p>}
        </div>
        {report && (pageOffset > 0 || report.has_more) && <nav className="test-filters docs-pagination" aria-label="Documentation pages">
          <button type="button" disabled={pageOffset === 0}
            onClick={() => changePage(Math.max(0, pageOffset - report.limit))}>Previous</button>
          <button type="button" disabled={!report.has_more}
            onClick={() => {
              if (pageOffset + report.limit === offset) setAttempt(value => value + 1);
              changePage(pageOffset + report.limit);
            }}>Next</button>
        </nav>}
      </section>
      <section className="glass-card test-detail docs-detail" aria-label="Document preview" aria-busy={pending}>
        {selected && report ? <DocumentPreview key={selected.id} section={selected} report={report} link={link} />
          : <p className="test-empty">{pending ? 'Loading section preview…'
            : error ? 'The preview will appear after the search loads.' : 'Select a section to read its source and evidence.'}</p>}
      </section>
    </div>
  </section>;
}

function DocumentPreview({ section, report, link }: { section: GraphNode; report: Report; link: (id: string) => string }) {
  const paths = report.evidence?.filter(path => path.section_id === section.id) ?? [];
  const match = report.semantic_matches?.find(item => item.section_id === section.id);
  const text = String(section.properties.text ?? '');
  const legacyLinks = report.evidence ? [] : report.relationships.filter(edge => edge.type === 'DOCUMENTED_BY' && edge.target === section.id);
  const references = Array.isArray(section.properties.unresolved_references)
    ? section.properties.unresolved_references.filter(item => typeof item === 'object' && item !== null)
    : [];
  return <article className="test-case docs-preview">
    <header>
      <div><h2>{section.name}</h2><code>{sourceLocation(section.properties)}</code></div>
      <Link className="btn btn-secondary btn-sm" to={link(section.id)}>View in Graph</Link>
    </header>
    {match?.excerpt && <section className="docs-match" aria-label="Matching passage">
      <h3>Matching passage</h3>
      {match.line_start !== undefined && <code>{sourceLocation({
        path: section.properties.path, line_start: match.line_start, line_end: match.line_end,
      })}</code>}
      <pre>{match.excerpt}</pre>
    </section>}
    {match?.excerpt && match.excerpt !== text.trim() && <details className="docs-full-section">
      <summary>Read full section</summary><pre>{text}</pre>
    </details>}
    {!match?.excerpt && <pre>{text || 'No preview text is stored for this section.'}</pre>}
    <section className="test-evidence docs-evidence" aria-label="Graph evidence">
      <h3>Graph evidence</h3>
      {!paths.length && !legacyLinks.length && <p>{report.status === 'not_evaluated'
        ? 'Documentation links were not evaluated for this snapshot.'
        : 'This section has no confirmed graph link.'}</p>}
      {paths.map(path => <div className="test-path" key={path.nodes.map(node => node.id).join('/')}>
        <ol aria-label="Stored graph path">
          {path.nodes.map((node, index) => {
            const edge = path.relationships[index - 1];
            return <li key={node.id}>
              {edge && <small aria-label={edge.type}>{edge.type.replaceAll('_', ' ').toLowerCase()}</small>}
              <Link to={link(node.id)}>{node.name}</Link>
            </li>;
          })}
        </ol>
        {path.relationships.map(edge => {
          const provenance = typeof edge.properties?.provenance === 'string' ? edge.properties.provenance : '';
          const location = typeof edge.properties?.path === 'string' ? sourceLocation(edge.properties) : '';
          return (provenance || location) && <p key={edge.source + edge.type + edge.target}>
            {PROVENANCE[provenance] ?? provenance}{location && <code>{location}</code>}
          </p>;
        })}
      </div>)}
      {legacyLinks.map(edge => <p key={edge.source}><Link to={link(edge.source)}>View referenced entity</Link></p>)}
      {references.length > 0 && <>
        <h4>Unresolved references</h4>
        <ul>{references.map((value, index) => {
          const item = value as Record<string, unknown>;
          return <li key={index}><code>{String(item.reference ?? '')}</code>
            {item.status === 'ambiguous' ? 'Ambiguous' : 'Unmapped'}
            {typeof item.line_start === 'number' && ' · line ' + item.line_start}
          </li>;
        })}</ul>
      </>}
    </section>
  </article>;
}
