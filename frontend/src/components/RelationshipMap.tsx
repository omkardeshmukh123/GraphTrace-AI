import { useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { api } from '../api';
import type { GraphNode, GraphView, SourceExcerpt } from '../api';
import { connections, evidenceTrail } from '../relationships';
import { Link, useLocation } from 'react-router-dom';
import type { Connection } from '../relationships';
import { nodeColor } from '../nodeColors';
import NodeCard from './NodeCard';

function locationOf(node: GraphNode) {
  const { path, reference, line_start } = node.properties;
  return path ? String(path) + (line_start ? ':' + line_start : '') : String(reference ?? node.id);
}

function SourcePanel({ project, node }: { project: string; node: GraphNode }) {
  const [excerpt, setExcerpt] = useState<SourceExcerpt | 'error'>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    api.sourceExcerpt(project, node.id, controller.signal)
      .then(data => { if (!controller.signal.aborted) setExcerpt(data); })
      .catch(() => { if (!controller.signal.aborted) setExcerpt('error'); });
    return () => controller.abort();
  }, [project, node.id, attempt]);

  if (!excerpt) return <p role="status">Loading source…</p>;
  if (excerpt === 'error') return <p role="alert">Could not load source. <button className="btn btn-secondary btn-sm"
    onClick={() => { setExcerpt(undefined); setAttempt(v => v + 1); }}>Retry</button></p>;
  if (excerpt.status === 'unavailable') return <p>Source unavailable in this snapshot.</p>;
  return <details className="map-source" open>
    <summary>Source <code>{excerpt.path} · Lines {excerpt.line_start}–{excerpt.line_end}</code>
      {excerpt.truncated && ' · Partial excerpt'}</summary>
    <pre tabIndex={0}>{excerpt.text.replace(/\n$/, '').split('\n').map((line, i) =>
      <span key={i}><i aria-hidden="true">{excerpt.line_start + i}</i>{line}{'\n'}</span>)}</pre>
  </details>;
}

function Branch({ rows, side, onSelect }: {
  rows: Connection[]; side: Connection['side']; onSelect: (id: string) => void;
}) {
  const [page, setPage] = useState(0);
  const perPage = 5;
  const startIndex = page * perPage;
  const displayed = rows.slice(startIndex, startIndex + perPage);
  const incoming = side === 'incoming';
  const title = incoming ? 'Incoming' : 'Outgoing';
  return <section className={'map-branch ' + side} aria-label={title}>
    <h3>{title} <span>{rows.length}</span></h3>
    {rows.length === 0 && <p>No {side} links in this view</p>}
    {rows.length > perPage && <div className="map-pages">
      <button aria-label={'Previous ' + side} disabled={!page} onClick={() => setPage(page - 1)}>←</button>
      {startIndex + 1}–{startIndex + displayed.length}
      <button aria-label={'Next ' + side} disabled={startIndex + perPage >= rows.length} onClick={() => setPage(page + 1)}>→</button>
    </div>}
    {displayed.map(({ node, edge }, index) => {
      const color = nodeColor(node.type);
      const provenance = edge.properties?.provenance;
      const name = node.name;
      const detail = locationOf(node);
      // Each connector spans the gap between a row and the central card.
      const offset = (index - (displayed.length - 1) / 2) * 112;
      const start = incoming ? Math.max(0, offset) : Math.max(0, -offset);
      const end = incoming ? Math.max(0, -offset) : Math.max(0, offset);
      const height = Math.abs(offset) + 4;
      return <button key={index} className="map-neighbor" onClick={() => onSelect(node.id)}
        style={{ '--accent': color } as CSSProperties}
        title={name + ' · ' + detail + (provenance ? ' · ' + provenance : '')}>
        <svg aria-hidden="true" style={{ height, top: 'calc(50% - ' + (Math.max(0, offset) + 2) + 'px)' }}
          viewBox={'0 0 100 ' + height} preserveAspectRatio="none">
          <path d={`M0 ${start+2} C48 ${start+2} 52 ${end+2} 100 ${end+2}`} />
        </svg>
        <span className="map-kind"><b />{node.type.replaceAll('_', ' ')}
          <small>{edge.type.replaceAll('_', ' ')} →</small>
        </span>
        <strong>{name}</strong>
        <code>{detail}{provenance === 'manual' && ' · Manual mapping'}</code>
      </button>;
    })}
  </section>;
}

interface Props {
  project: string;
  data: GraphView;
  node: GraphNode;
  onSelect: (id: string) => void;
  overview: () => void;
  canvas: () => void;
}

export default function RelationshipMap({ project, data, node, onSelect, overview, canvas }: Props) {
  const [filter, setFilter] = useState('');
  const [inspect, setInspect] = useState(false);
  const rows = connections(data.nodes, data.relationships, node.id);
  const { state, pathname } = useLocation();
  const trail = evidenceTrail(state, project, node.id, data.relationships);
  const types = [...new Set(rows.map(r => r.edge.type))].sort();
  const visible = rows.filter(r => !filter || r.edge.type === filter);
  const parent = node.properties.parent_class;
  return <div className="map-page" onKeyDown={e => { if (e.key === 'Escape') setInspect(false); }}>
    <header className="map-head">
      <button className="btn btn-secondary btn-sm" onClick={overview}>← Overview</button>
      <h2>Direct connections</h2>
      <span role="status">{visible.length} of {rows.length} links{data.truncated && ' · Limited preview'}</span>
      <select aria-label="Relationship type" value={filter} onChange={e => setFilter(e.target.value)}>
        <option value="">All relationships</option>
        {types.map(type => <option key={type} value={type}>{type.replaceAll('_', ' ')}</option>)}
      </select>
      <button className="btn btn-secondary btn-sm" onClick={canvas}>Open canvas</button>
    </header>
    <div className="map-scroll">
      {trail && <nav className="map-evidence-trail" aria-label="Cited graph path">
        <strong>Assistant path</strong>
        {trail.map((step, index) => <span key={index}>
          {index > 0 && <small title={step.verified ? 'Confirmed in this graph view' : 'Only in the saved answer'}>
            → {step.relation} ({step.verified ? 'verified here' : 'saved citation'}) →
          </small>}
          <Link state={state} replace to={{ pathname, search:'?' + new URLSearchParams({nodeId:step.id}) }}
            aria-current={step.id === node.id ? 'step' : undefined}>{step.name}</Link>
        </span>)}
      </nav>}
      <div className="map-board" key={filter}>
        <Branch rows={visible.filter(r => r.side === 'incoming')} side="incoming" onSelect={onSelect} />
        <section className="map-center" style={{ '--accent': nodeColor(node.type) } as CSSProperties}>
          <div className="map-kind"><b />{node.type.replaceAll('_', ' ')}</div>
          <h1>{parent ? String(parent) + '.' : ''}{node.name}</h1>
          <code>{locationOf(node)}</code>
          <button className="btn btn-secondary btn-sm" onClick={() => setInspect(true)}>Inspect node →</button>
        </section>
        <Branch rows={visible.filter(r => r.side === 'outgoing')} side="outgoing" onSelect={onSelect} />
      </div>
      <SourcePanel project={project} node={node} />
    </div>
    {inspect && <NodeCard node={node} allNodes={data.nodes} allEdges={data.relationships}
      onNodeClick={onSelect} onClose={() => setInspect(false)} />}
  </div>;
}
