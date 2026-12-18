import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGraphLayout, computeImpactSet, findShortestPath, isInferredEdge } from '../src/graphLayout.ts';
import type { GraphEdge, GraphNode } from '../src/api.ts';

const sampleNodes: GraphNode[] = [
  { id: 'r1', type: 'REQUIREMENT', name: 'REQ-1', properties: {} },
  { id: 'f1', type: 'FILE', name: 'auth.py', properties: { path: 'auth/auth.py' } },
  { id: 'f2', type: 'FILE', name: 'orders.py', properties: { path: 'orders/orders.py' } },
  { id: 't1', type: 'TEST_CASE', name: 'test_auth', properties: {} },
];

const sampleEdges: GraphEdge[] = [
  { source: 'r1', target: 'f1', type: 'IMPLEMENTS', properties: {} },
  { source: 'f1', target: 'f2', type: 'CALLS', properties: { inferred: true } },
  { source: 't1', target: 'f1', type: 'TESTS', properties: {} },
];

test('computeGraphLayout collapses groups into hub orbs and remaps edges', () => {
  const { nodes, edges, hubs } = computeGraphLayout(sampleNodes, sampleEdges, 'Clustered', new Set(['FILE']), 'Type');
  assert.equal(hubs.find((h) => h.key === 'FILE')?.collapsed, true);
  assert.equal(nodes.some((n) => n.id === '__cluster__:FILE'), true);
  assert.equal(nodes.some((n) => n.id === 'f1' || n.id === 'f2'), false);
  assert.equal(edges.some((e) => e.source === 'r1' && e.target === '__cluster__:FILE'), true);
});

test('computeGraphLayout normalizes Module directory names without duplicate slashes', () => {
  const mixed: GraphNode[] = [
    ...sampleNodes,
    { id: 'f3', type: 'FILE', name: 'src', properties: { path: 'src' } },
    { id: 'f4', type: 'FILE', name: 'app.py', properties: { path: 'src/app.py' } },
  ];
  const { hubs } = computeGraphLayout(mixed, sampleEdges, 'Clustered', new Set(), 'Module');
  const keys = hubs.map((h) => h.key);
  assert.ok(keys.includes('auth'));
  assert.ok(keys.includes('orders'));
  assert.ok(keys.includes('src'));
  assert.ok(!keys.includes('src/'));
  assert.ok(keys.includes('Requirements'));
});

test('computeGraphLayout arranges Layers in architectural order when grouped by Type', () => {
  const { hubs } = computeGraphLayout(sampleNodes, sampleEdges, 'Layers', new Set(), 'Type');
  assert.deepEqual(hubs.map((h) => h.key), ['REQUIREMENT', 'FILE', 'TEST_CASE']);
  assert.ok(hubs[0].y < hubs[1].y && hubs[1].y < hubs[2].y);
});

test('findShortestPath and computeImpactSet traverse graph edges accurately', () => {
  const path = findShortestPath('r1', 'f2', sampleEdges);
  assert.deepEqual(path?.nodeIds, ['r1', 'f1', 'f2']);
  const impact = computeImpactSet('r1', sampleEdges, 1);
  assert.deepEqual([...impact].sort(), ['f1', 'r1']);
});

test('isInferredEdge detects inferred flag and low confidence', () => {
  assert.equal(isInferredEdge(sampleEdges[0]), false);
  assert.equal(isInferredEdge(sampleEdges[1]), true);
  assert.equal(isInferredEdge({ source: 'a', target: 'b', type: 'LINKS', properties: { confidence: 0.6 } }), true);
});
