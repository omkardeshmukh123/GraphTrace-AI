import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeLineDiff, detectLanguageFromPath, detectTextualSymbolChanges } from '../src/draftStore.ts';
import { analyzeImpact, buildImpactReportJson, diffGraphs, fromStoredImpact } from '../src/impactEngine.ts';
import type { GraphEdge, GraphNode, GraphView } from '../src/api.ts';

test('impact paths without reviewed provenance are candidates and cross-project IDs cannot identify revisions', () => {
  const nodes: GraphNode[] = [
    { id: 'a', type: 'FUNCTION', name: 'a', properties: {} },
    { id: 'b', type: 'FUNCTION', name: 'b', properties: {} },
  ];
  const impact = analyzeImpact(['b'], nodes, [{ source: 'a', target: 'b', type: 'CALLS' }]);
  assert.equal(impact.directDependents[0].status, 'candidate');
  assert.throws(() => diffGraphs({ project_id: 'old', nodes, relationships: [] },
    { project_id: 'new', nodes, relationships: [] }), /revision/i);
});

test('stored impact export retains edge direction and provenance without double-counting linked tests', () => {
  const seed: GraphNode = { id: 'code', type: 'FUNCTION', name: 'login', properties: {} };
  const node: GraphNode = { id: 'test', type: 'TEST_CASE', name: 'test_login', properties: { path: 'tests/test_login.py' } };
  const relationship: GraphEdge = {
    source: seed.id, target: node.id, type: 'TESTED_BY', properties: { provenance: 'static_reference' },
  };
  const result = fromStoredImpact({
    project_id: 'p', seed, max_depth: 2, limit: 200, truncated: false,
    items: [{ node, category: 'test', depth: 1, status: 'candidate',
      path: [{ from_id: seed.id, to_id: node.id, relationship, status: 'candidate' }] }],
  });
  const report = buildImpactReportJson('p', 'Project', 'entity', [], result);
  assert.equal(report.analysis_source, 'stored_graph');
  assert.equal(report.summary.direct_dependents, 0);
  assert.equal(report.summary.affected_tests, 1);
  assert.deepEqual(report.recommended_tests[0].path?.[0].relationship, relationship);
});

test('computeLineDiff and detectTextualSymbolChanges detect added/removed lines and functions', () => {
  const orig = 'def charge(amount):\n    return amount\n';
  const mod = 'import logging\ndef charge(amount, currency="USD"):\n    return amount\n';
  const diff = computeLineDiff(orig, mod, 'src/pay.py');
  assert.equal(diff.added, 2);
  assert.equal(diff.removed, 1);
  assert.ok(diff.unifiedDiff.includes('--- a/src/pay.py'));
  assert.ok(diff.unifiedDiff.includes('+import logging'));

  const syms = detectTextualSymbolChanges(orig, mod);
  assert.equal(syms.mode, 'textual_heuristic');
  assert.deepEqual(syms.changedFunctions, ['charge']);
  assert.deepEqual(syms.changedImports, ['logging']);
});

test('detectLanguageFromPath maps supported languages accurately', () => {
  assert.equal(detectLanguageFromPath('src/app.py'), 'python');
  assert.equal(detectLanguageFromPath('src/ui.tsx'), 'typescript');
  assert.equal(detectLanguageFromPath('config/settings.yaml'), 'yaml');
  assert.equal(detectLanguageFromPath('unknown.bin'), 'plaintext');
});

test('analyzeImpact handles direct, transitive, circular, self-reference, and disconnected nodes', () => {
  const nodes: GraphNode[] = [
    { id: 'A', type: 'SERVICE', name: 'ServiceA', properties: {} },
    { id: 'B', type: 'CLASS', name: 'ClassB', properties: {} },
    { id: 'C', type: 'FILE', name: 'FileC', properties: {} },
    { id: 'T1', type: 'TEST_CASE', name: 'test_b', properties: { path: 'tests/test_b.py' } },
    { id: 'R1', type: 'REQUIREMENT', name: 'REQ-1', properties: {} },
    { id: 'ISO', type: 'FILE', name: 'Isolated', properties: {} },
  ];
  const edges: GraphEdge[] = [
    // A calls B, B calls C, C calls A (cycle!), B self-calls B, T1 tests B, R1 -> implemented by A
    { source: 'A', target: 'B', type: 'CALLS', properties: {} },
    { source: 'B', target: 'C', type: 'CALLS', properties: {} },
    { source: 'C', target: 'A', type: 'CALLS', properties: {} },
    { source: 'B', target: 'B', type: 'CALLS', properties: {} },
    { source: 'T1', target: 'B', type: 'TESTS', properties: {} },
    { source: 'A', target: 'R1', type: 'IMPLEMENTS', properties: {} },
  ];

  // Changing B impacts A (direct, depth 1) and T1 (direct, depth 1), and C (depth 2 via A)
  const res = analyzeImpact(['B'], nodes, edges, 3, 200);
  assert.ok(res.directDependents.some((d) => d.node.id === 'A' && d.depth === 1));
  assert.ok(res.directDependents.some((d) => d.node.id === 'T1' && d.depth === 1));
  assert.ok(res.transitiveDependents.some((d) => d.node.id === 'C' && d.depth === 2));
  assert.ok(!res.allImpactedIds.has('ISO'));
  assert.equal(res.affectedTests.length, 1);
  assert.equal(res.affectedTests[0].direct, true);

  // Empty seeds
  const emptyRes = analyzeImpact([], nodes, edges, 2);
  assert.equal(emptyRes.directDependents.length, 0);
  assert.equal(emptyRes.truncated, false);
});

test('diffGraphs and buildImpactReportJson produce accurate structured outputs', () => {
  const g1: GraphView = {
    project_id: 'p1',
    nodes: [{ id: '1', type: 'FILE', name: 'a.py', properties: {} }],
    relationships: [],
  };
  const g2: GraphView = {
    project_id: 'p1',
    nodes: [
      { id: '1', type: 'FILE', name: 'a.py', properties: {} },
      { id: '2', type: 'REQUIREMENT', name: 'REQ-2', properties: {} },
    ],
    relationships: [{ source: '1', target: '2', type: 'IMPLEMENTS', properties: {} }],
  };
  const d = diffGraphs(g1, g2);
  assert.equal(d.addedNodes.length, 1);
  assert.equal(d.addedEdges.length, 1);
  assert.equal(d.changedRequirements.length, 1);

  const impact = analyzeImpact(['2'], g2.nodes, g2.relationships, 2);
  const report = buildImpactReportJson('p1', 'Proj 1', 'entity', ['a.py'], impact);
  assert.equal(report.summary.direct_dependents, 1);
  assert.ok(report.limitations.length >= 2);
});

test('AuthService.login impact includes login tests at 2 hops and excludes unrelated order/inventory tests at 3 hops', () => {
  const graphPath = path.resolve(import.meta.dirname, '../public/demo-data/sample_ecommerce_graph.json');
  const sample = JSON.parse(fs.readFileSync(graphPath, 'utf8')) as GraphView;

  const twoHops = analyzeImpact(['m-auth-do-login'], sample.nodes, sample.relationships, 2);
  const twoHopTestNames = twoHops.affectedTests.map((t) => t.testNode.name);
  assert.ok(twoHopTestNames.includes('test_auth_service_successful_login'));
  assert.ok(twoHopTestNames.includes('test_auth_service_invalid_credentials'));
  assert.ok(twoHops.connectedRequirements.some((r) => r.node.name.includes('REQ-001')));

  const threeHops = analyzeImpact(['m-auth-do-login'], sample.nodes, sample.relationships, 3);
  const threeHopTestNames = threeHops.affectedTests.map((t) => t.testNode.name);
  assert.equal(
    threeHopTestNames.some((n) => /order|inventory/i.test(n)),
    false,
    `Unexpected unrelated tests at 3 hops: ${threeHopTestNames.join(', ')}`
  );
});
