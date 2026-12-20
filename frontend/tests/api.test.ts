import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, getDemoResponse } from '../src/api.ts';
import { saveRetainedSource, loadRetainedSource } from '../src/sourceStore.ts';

test('deleting a project clears its retained source without clearing other projects', async context => {
  for (const projectId of ['deleted', 'kept']) {
    await saveRetainedSource({projectId, sourceLabel: 'fixture', storedAt: '', files: {'app.py': 'pass'},
      binaryPaths: [], truncatedCount: 0});
  }
  context.mock.method(globalThis, 'fetch', async () => Response.json({status: 'deleted', id: 'deleted'}));
  await api.deleteProject('deleted');
  assert.equal(await loadRetainedSource('deleted'), null);
  assert.ok(await loadRetainedSource('kept'));
});

test('live 404s never turn into ready demo projects', async context => {
  api.invalidateProjectReads();
  const previous = globalThis.window;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
  try {
    const fetch = context.mock.method(globalThis, 'fetch', async () => Response.json(
      { error: { message: 'Project does not exist' } }, { status: 404 },
    ));
    await assert.rejects(api.getProject('demo'), { status: 404 });
    assert.equal(fetch.mock.callCount(), 1);
  } finally {
    if (previous === undefined) Reflect.deleteProperty(globalThis, 'window');
    else Object.defineProperty(globalThis, 'window', { configurable: true, value: previous });
  }
});

test('demo requirements have the live response structure and only count implementation edges', async context => {
  context.mock.method(globalThis, 'fetch', async () => Response.json({
    project_id: 'demo', nodes: [
      { id: 'r', type: 'REQUIREMENT', name: 'Requirement', properties: {} },
      { id: 'code', type: 'FUNCTION', name: 'code', properties: {} },
    ], relationships: [{ source: 'r', target: 'code', type: 'CONTAINS' }],
  }));
  const response = await getDemoResponse('/projects/demo/requirements');
  assert.deepEqual(response, [{ requirement: { id: 'r', type: 'REQUIREMENT', name: 'Requirement', properties: {} },
    mapping_status: 'unmapped', implementation_count: 0 }]);
});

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
