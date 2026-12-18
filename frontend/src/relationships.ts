import type { GraphEdge, GraphNode } from './api';

type Endpoint = string | number | { id?: string | number };
const id = (value?: Endpoint) => typeof value === 'object' ? value.id : value;

export function incident(edge: { source?: Endpoint; target?: Endpoint }, focus: string) {
  return id(edge.source) === focus || id(edge.target) === focus;
}

export type Connection = {
  edge: GraphEdge;
  node: GraphNode;
  side: 'incoming' | 'outgoing';
};

export function connections(nodes: GraphNode[], edges: GraphEdge[], focus: string) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const rows: Connection[] = [];
  if (!byId.has(focus)) return rows;
  for (const edge of edges) {
    if (!incident(edge, focus)) continue;
    const outgoing = edge.source === focus;
    const node = byId.get(outgoing ? edge.target : edge.source);
    if (node) rows.push({ node, edge, side: outgoing ? 'outgoing' : 'incoming' });
  }
  return rows;
}
