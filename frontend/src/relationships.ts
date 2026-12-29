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
type Trail = {project: string; nodes: {id: string; name: string}[]; types: string[]};

export function evidenceTrail(state: unknown, project: string, focus: string, edges: GraphEdge[]) {
  const trail = state as Partial<Trail> | null;
  if (trail?.project !== project || !Array.isArray(trail.nodes) || !Array.isArray(trail.types)) return null;
  const {nodes, types} = trail;
  if (nodes.length < 2 || nodes.length > 32 || types.length !== nodes.length - 1 ||
      !nodes.every(node => typeof node?.id === 'string' && typeof node.name === 'string') ||
      !types.every(type => typeof type === 'string') || !nodes.some(node => node.id === focus)) return null;
  return nodes.map((node, i) => ({
    ...node, relation: types[i - 1],
    verified: i > 0 && edges.some(edge => edge.source === nodes[i - 1].id &&
      edge.target === node.id && edge.type === types[i - 1]),
  }));
}
