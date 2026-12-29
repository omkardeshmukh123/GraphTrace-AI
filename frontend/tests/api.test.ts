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
test('only a successful mapping review retires the affected conversation context', async context => {
  const key = 'graphtrace.ask.v1:demo1';
  const saved = JSON.stringify([{turns:[{id:1,question:'Why?',reply:{answer:{}}}]}]);
  const store = new Map([[key,saved],['graphtrace.ask.v1:demo2',saved]]);
  const original = Object.getOwnPropertyDescriptor(globalThis,'sessionStorage');
  Object.defineProperty(globalThis,'sessionStorage',{configurable:true,value:{
    getItem: (id:string) => store.get(id), setItem: (id:string,value:string) => store.set(id,value)
  }});
  context.after(() => {
    if (original) Object.defineProperty(globalThis,'sessionStorage',original);
    else Reflect.deleteProperty(globalThis,'sessionStorage');
  });
  let status = 409;
  context.mock.method(globalThis,'fetch',async () => Response.json({}, {status}));
  const review = {version:0, requirement_id:'r', implementation_id:'f', decision:'map' as const, note:''};
  await assert.rejects(api.saveMappingReview('demo1',review));
  assert.equal(store.get(key),saved);
  status = 200;
  await api.saveMappingReview('demo1',review);
  const turn = JSON.parse(store.get(key)!)[0].turns[0];
  assert.equal(turn.stale,true);
  assert.equal(turn.question,'Why?');
  assert.equal(store.get('graphtrace.ask.v1:demo2'),saved);
});
