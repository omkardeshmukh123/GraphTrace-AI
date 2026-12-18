import { test } from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { computeGraphLayout } from '../src/graphLayout.ts';
import type { GraphEdge, GraphNode } from '../src/api.ts';

function buildSyntheticFixture(nodeCount: number, dense: boolean): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const dirs = ['auth', 'payments', 'orders', 'inventory', 'api', 'tests', 'docs'];
  const types = ['FILE', 'CLASS', 'METHOD', 'FUNCTION', 'REQUIREMENT', 'TEST_CASE'];
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];

  for (let i = 0; i < nodeCount; i++) {
    const dir = dirs[i % dirs.length];
    const type = types[i % types.length];
    nodes.push({
      id: `bench-${i}`,
      type,
      name: `entity_${i}`,
      properties: { path: `${dir}/module_${i % 12}.py` },
    });
    if (i > 0) {
      edges.push({
        source: `bench-${i - 1}`,
        target: `bench-${i}`,
        type: i % 5 === 0 ? 'IMPLEMENTS' : 'CALLS',
        properties: {},
      });
    }
    if (dense && i > 4) {
      // Dense fixture: 4x edge fanout
      for (let k = 1; k <= 3; k++) {
        edges.push({
          source: `bench-${i}`,
          target: `bench-${(i * 7 + k) % i}`,
          type: 'CALLS',
          properties: {},
        });
      }
    }
  }
  return { nodes, edges };
}

function percentile(sorted: number[], p: number): number {
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[idx];
}

// Warm up V8 JIT before measuring so cold-start doesn't skew 100-node results
const warmupData = buildSyntheticFixture(200, false);
for (let w = 0; w < 10; w++) {
  computeGraphLayout(warmupData.nodes, warmupData.edges, 'Clustered', new Set(), 'Module');
}

for (const [size, dense] of [
  [100, false],
  [500, false],
  [1000, false],
  [5000, false],
  [10000, false],
  [1000, true],
] as const) {
  const label = `${size} nodes (${dense ? 'dense' : 'sparse'})`;
  test(`SYNTHETIC BENCHMARK FIXTURE: ${label}`, () => {
    const { nodes, edges } = buildSyntheticFixture(size, dense);
    const runs: number[] = [];
    let lastCount = 0;
    let lastEdges = 0;

    const heapBefore = process.memoryUsage().heapUsed;
    for (let r = 0; r < 25; r++) {
      const t0 = performance.now();
      const res = computeGraphLayout(nodes, edges, 'Clustered', new Set(), 'Module');
      runs.push(performance.now() - t0);
      lastCount = res.nodes.length;
      lastEdges = res.edges.length;
    }
    const heapDeltaKb = Math.max(0, (process.memoryUsage().heapUsed - heapBefore) / 1024);

    // Measure single cluster expansion delta
    const collapsed = new Set(['auth', 'payments', 'orders', 'inventory', 'api', 'tests', 'docs']);
    const tExp = performance.now();
    collapsed.delete('auth');
    computeGraphLayout(nodes, edges, 'Clustered', collapsed, 'Module');
    const expandMs = performance.now() - tExp;

    runs.sort((a, b) => a - b);
    const median = percentile(runs, 50);
    const p95 = percentile(runs, 95);

    console.log(
      `  [Benchmark ${label}] median=${median.toFixed(2)}ms p95=${p95.toFixed(2)}ms expand=${expandMs.toFixed(2)}ms heapΔ=${heapDeltaKb.toFixed(0)}KB (${lastCount} nodes, ${lastEdges} edges)`
    );
    assert.ok(lastCount >= size);
    assert.ok(p95 < 1000, `P95 ${p95.toFixed(2)}ms exceeded 1000ms budget`);
  });
}
