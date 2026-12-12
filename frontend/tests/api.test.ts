import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api } from '../src/api.ts';

test('deduplicates graph reads, isolates mutations and invalidates after DELETE', async (context) => {
  api.invalidateProjectReads();
  let gets = 0;
  context.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init?.method === 'DELETE') return Response.json({ status: 'deleted' });
    gets++;
    return Response.json({ nodes: [{ id: 'code', name: 'Original' }], relationships: [] });
  });
  const [first, second] = await Promise.all([api.getGraph('sample'), api.getGraph('sample')]);
  first.nodes[0].name = 'mutated by renderer';
  assert.equal(second.nodes[0].name, 'Original');
  assert.equal((await api.getGraph('sample')).nodes[0].name, 'Original');
  assert.equal(gets, 1);
  await api.deleteProject('sample');
  await api.getGraph('sample');
  assert.equal(gets, 2);
});

test('an aborted read does not cancel another consumer', async (context) => {
  api.invalidateProjectReads();
  let release: (response: Response) => void = () => {};
  const fetch = context.mock.method(globalThis, 'fetch', () =>
    new Promise<Response>(resolve => { release = resolve; }));
  const controller = new AbortController();
  const cancelled = api.getDocumentation('sample', '', 0, '', controller.signal);
  const remaining = api.getDocumentation('sample');
  controller.abort();
  await assert.rejects(cancelled, { name: 'AbortError' });
  release(Response.json({ sections: [] }));
  assert.deepEqual((await remaining).sections, []);
  assert.equal(fetch.mock.callCount(), 1);
});
