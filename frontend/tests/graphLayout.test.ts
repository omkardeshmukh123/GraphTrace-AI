import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeGraphLayout, computeImpactSet, computeSubgraphFocusCamera, findShortestPath, isInferredEdge } from '../src/graphLayout.ts';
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

test('computeSubgraphFocusCamera fits isolated, connected, highly connected, and boundary subgraphs', () => {
  // Isolated entity centers at isolatedZoom
  const isolated = computeSubgraphFocusCamera([{ x: 100, y: 120, r: 12 }], 1000, 800, { isolatedZoom: 1.65 });
  assert.equal(isolated.z, 1.65);
  assert.ok(Number.isFinite(isolated.x) && Number.isFinite(isolated.y));

  // Connected subgraph fits all points inside usable viewport with padding
  const connected = computeSubgraphFocusCamera(
    [
      { x: 200, y: 200, r: 14 },
      { x: 420, y: 360, r: 10 },
      { x: 180, y: 390, r: 10 },
    ],
    1200,
    800,
    { rightInset: 340 }
  );
  assert.ok(connected.z >= 0.45 && connected.z <= 2.35);

  // Highly connected wide subgraph clamps to minZoom
  const wide = computeSubgraphFocusCamera(
    [
      { x: -1200, y: -900 },
      { x: 2200, y: 1800 },
    ],
    1000,
    700
  );
  assert.equal(wide.z, 0.45);
});
