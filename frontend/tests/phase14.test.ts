import test from 'node:test';
import assert from 'node:assert/strict';
import { computeGraphLayout } from '../src/graphLayout.ts';
import type { GraphLayoutMode } from '../src/graphLayout.ts';
import { THEMES, THEME_LIST } from '../src/themeStore.ts';
import type { GraphEdge, GraphNode } from '../src/api.ts';

const SAMPLE_NODES: GraphNode[] = [
  { id: 'n1', type: 'FILE', name: 'auth.py', properties: { path: 'src/auth/auth.py' } },
  { id: 'n2', type: 'CLASS', name: 'AuthService', properties: { path: 'src/auth/auth.py' } },
  { id: 'n3', type: 'METHOD', name: 'login', properties: { path: 'src/auth/auth.py' } },
  { id: 'n4', type: 'FILE', name: 'pay.py', properties: { path: 'src/payments/pay.py' } },
  { id: 'n5', type: 'FUNCTION', name: 'charge', properties: { path: 'src/payments/pay.py' } },
  { id: 'n6', type: 'REQUIREMENT', name: 'REQ-001', properties: {} },
  { id: 'n7', type: 'TEST_CASE', name: 'test_login', properties: { path: 'tests/test_auth.py' } },
];

const SAMPLE_EDGES: GraphEdge[] = [
  { source: 'n2', target: 'n3', type: 'CONTAINS', properties: {} },
  { source: 'n3', target: 'n5', type: 'CALLS', properties: {} },
  { source: 'n6', target: 'n2', type: 'IMPLEMENTED_BY', properties: {} },
  { source: 'n7', target: 'n3', type: 'VERIFIES', properties: {} },
];

test('Phase 14 signature layouts (Radial, Orbit, Hex, Force) preserve node identity and finite coordinates', () => {
  const modes: GraphLayoutMode[] = ['Radial', 'Orbit', 'Hex', 'Force'];
  for (const mode of modes) {
    const res = computeGraphLayout(SAMPLE_NODES, SAMPLE_EDGES, mode, new Set(), 'Module');
    const entityIds = new Set(res.nodes.filter(n => !n.isClusterHub).map(n => n.id));
    for (const orig of SAMPLE_NODES) {
      assert.equal(entityIds.has(orig.id), true, `Missing ${orig.id} in ${mode}`);
    }
    for (const n of res.nodes) {
      assert.equal(Number.isFinite(n.fx), true, `Non-finite fx in ${mode}`);
      assert.equal(Number.isFinite(n.fy), true, `Non-finite fy in ${mode}`);
    }
  }
});

test('Themes include ChatGPT Monochrome (default), Alpine, Atlas (Emerald Midnight), Cyber Blue, Violet Night, and Amber Core', () => {
  assert.equal(THEME_LIST.length, 6);
  assert.equal(THEMES.chatgpt.accent, '#FFFFFF');
  assert.equal(THEMES.chatgpt.canvasBg, '#0D0D0D');
  assert.equal(THEMES.alpine.accent, '#ff9857');
  assert.equal(THEMES['emerald-midnight'].accent, '#2DDFC1');
  assert.equal(THEMES['cyber-blue'].accent, '#38BDF8');
  assert.equal(THEMES['violet-night'].accent, '#A78BFA');
  assert.equal(THEMES['amber-core'].accent, '#F5B84B');
});
