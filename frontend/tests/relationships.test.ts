import assert from 'node:assert/strict';
import { test } from 'node:test';
import { connections, incident } from '../src/relationships.ts';

const nodes = ['auth', 'ui', 'req', 'doc'].map(id => ({
  id, name: ['auth', 'ui'].includes(id) ? 'login' : id, type: 'FUNCTION', properties: {},
}));
const edges = [
  { source: 'req', target: 'auth', type: 'IMPLEMENTED_BY' },
  { source: 'doc', target: 'auth', type: 'REFERENCES' },
  { source: 'auth', target: 'doc', type: 'DOCUMENTED_BY' },
  { source: 'req', target: 'doc', type: 'DESCRIBES' },
  { source: 'ui', target: 'doc', type: 'CALLS' },
];
test('direct edges preserve direction and exclude other login and neighbor cross-links', () => {
  const rows = connections(nodes, edges, 'auth');
  assert.deepEqual(rows.map(r => [r.side, r.node.id, r.edge.type]), [
    ['incoming', 'req', 'IMPLEMENTED_BY'], ['incoming', 'doc', 'REFERENCES'],
    ['outgoing', 'doc', 'DOCUMENTED_BY'],
  ]);
  assert.equal(connections(nodes, edges, 'absent').length, 0);
});
test('highlighting works before and after the canvas resolves endpoints', () => {
  assert.equal(incident(edges[0], 'auth'), true);
  assert.equal(incident({ source: nodes[0], target: nodes[3] }, 'auth'), true);
  assert.equal(incident({ source: nodes[2], target: nodes[3] }, 'auth'), false);
});
test('self edges appear once, parallel facts survive, and missing entities are not guessed', () => {
  const loop = { source: 'auth', target: 'auth', type: 'CALLS' };
  const rows = connections(nodes, [loop, edges[2], { ...edges[2], type: 'USES' },
    { ...loop, target: 'missing' }], 'auth');
  assert.deepEqual(rows.map(r => r.edge.type), ['CALLS', 'DOCUMENTED_BY', 'USES']);
});
