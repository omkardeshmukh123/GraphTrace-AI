import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeSemanticFileDiff, buildDraftGraphOverlay } from '../src/semanticAnalyzer.ts';
import { analyzeImpact } from '../src/impactEngine.ts';
import { stripCommonTopFolder, extractZipToRetainedSource } from '../src/sourceStore.ts';
import JSZip from 'jszip';

test('editor retention excludes private paths from a selected ZIP', async () => {
  const archive = new JSZip();
  archive.file('repo/.env', 'synthetic fixture');
  archive.file('repo/.ssh/id_rsa', 'synthetic fixture');
  archive.file('repo/src/key.pem', 'synthetic fixture');
  archive.file('repo/src/app.py', 'pass');
  const bytes = await archive.generateAsync({ type: 'arraybuffer' });
  const retained = await extractZipToRetainedSource('test-project', new Blob([bytes]));
  assert.deepEqual(Object.keys(retained.files), ['src/app.py']);
});
import type { GraphView } from '../src/api.ts';
import type { FileDraft } from '../src/draftStore.ts';

test('TypeScript Compiler AST detects added, deleted, modified, renamed functions, imports, and calls', async () => {
  const before = `
import { oldHelper } from './old';

export class Service {
  compute(a: number): number {
    return oldHelper(a);
  }
}

export function legacyFn(x: number): number {
  const doubled = x * 2;
  return doubled + 1;
}
`;

  const after = `
import { newHelper } from './new';

export class Service {
  compute(a: number, b: number): number {
    return newHelper(a) + b;
  }
}

export function renamedFn(x: number): number {
  const doubled = x * 2;
  return doubled + 1;
}

export function brandNewFn(): string {
  return 'ok';
}
`;

  const diff = await analyzeSemanticFileDiff('src/service.ts', before, after);
  assert.equal(diff.mode, 'ts_compiler_ast');
  assert.equal(diff.hasSyntaxErrors, false);
  assert.equal(diff.addedFunctions.some(f => f.name === 'brandNewFn'), true);
  assert.equal(diff.modifiedFunctions.some(f => f.name === 'compute' && f.signatureChanged), true);
  assert.equal(diff.renamedSymbols.some(r => r.fromName === 'legacyFn' && r.toName === 'renamedFn'), true);
  assert.equal(diff.addedImports.some(i => i.module === './new'), true);
  assert.equal(diff.removedImports.some(i => i.module === './old'), true);
  assert.equal(diff.addedCalls.some(c => c.callee === 'newHelper'), true);
  assert.equal(diff.removedCalls.some(c => c.callee === 'oldHelper'), true);
});

test('Python structural AST handles functions, imports, calls, and syntax errors gracefully', async () => {
  const before = `
from src.gateway import charge_card

class PaymentService:
    def process(self, amount):
        return charge_card(amount)

def obsolete_fn(x):
    return x + 1
`;

  const after = `
from src.audit import log_tx

class PaymentService:
    def process(self, amount, currency="USD"):
        log_tx(amount)
        return amount

def new_helper(y):
    return y * 2
`;

  const diff = await analyzeSemanticFileDiff('src/payment.py', before, after);
  assert.equal(diff.mode, 'python_structural_ast');
  assert.equal(diff.hasSyntaxErrors, false);
  assert.equal(diff.addedFunctions.some(f => f.name === 'new_helper'), true);
  assert.equal(diff.deletedFunctions.some(f => f.name === 'obsolete_fn'), true);
  assert.equal(diff.modifiedFunctions.some(f => f.name === 'process' && f.signatureChanged), true);
  assert.equal(diff.addedImports.some(i => i.module === 'src.audit'), true);
  assert.equal(diff.removedImports.some(i => i.module === 'src.gateway'), true);
  assert.equal(diff.addedCalls.some(c => c.callee === 'log_tx'), true);
  assert.equal(diff.removedCalls.some(c => c.callee === 'charge_card'), true);

  const broken = await analyzeSemanticFileDiff('src/broken.py', before, 'def broken(\n  return 1');
  assert.equal(broken.hasSyntaxErrors, true);
});

test('buildDraftGraphOverlay creates temporary draft nodes, cyan edges, and broken-reference warnings without mutating original graph', async () => {
  const originalGraph: GraphView = {
    project_id: 'test-proj',
    nodes: [
      { id: 'file-pay', type: 'FILE', name: 'payment.py', properties: { path: 'src/payment.py' } },
      { id: 'file-audit', type: 'FILE', name: 'audit.py', properties: { path: 'src/audit.py' } },
      { id: 'fn-process', type: 'METHOD', name: 'process', properties: { path: 'src/payment.py' } },
      { id: 'fn-obsolete', type: 'FUNCTION', name: 'obsolete_fn', properties: { path: 'src/payment.py' } },
      { id: 'fn-caller', type: 'FUNCTION', name: 'checkout', properties: { path: 'src/orders.py' } },
    ],
    relationships: [
      { source: 'file-pay', target: 'fn-process', type: 'DEFINES', properties: {} },
      { source: 'file-pay', target: 'fn-obsolete', type: 'DEFINES', properties: {} },
      { source: 'fn-caller', target: 'fn-obsolete', type: 'CALLS', properties: {} },
    ],
  };

  const before = `def process(a):\n    return a\n\ndef obsolete_fn(x):\n    return x\n`;
  const after = `from src.audit import log_tx\n\ndef process(a, b):\n    return a + b\n\ndef new_helper():\n    return 1\n`;

  const sem = await analyzeSemanticFileDiff('src/payment.py', before, after);
  const drafts: FileDraft[] = [
    {
      path: 'src/payment.py',
      original: before,
      draft: after,
      lastAnalyzed: null,
      snapshotVersion: '5:3',
      updatedAt: Date.now(),
      isFixture: false,
    },
  ];

  const overlay = buildDraftGraphOverlay(originalGraph, drafts, { 'src/payment.py': sem });
  assert.equal(originalGraph.nodes.length, 5); // never mutated
  assert.equal(overlay.diff.addedNodeIds.has('draft::src/payment.py::new_helper'), true);
  assert.equal(overlay.diff.modifiedNodeIds.has('fn-process'), true);
  assert.equal(overlay.diff.removedNodeIds.has('fn-obsolete'), true);
  assert.equal(overlay.diff.addedEdgeKeys.has('file-pay::IMPORTS::file-audit'), true);
  assert.equal(overlay.diff.brokenReferenceWarnings.some(w => w.potentiallyAffectedName === 'checkout'), true);

  const addedEdge = overlay.draftGraph.relationships.find(
    (r) => r.source === 'file-pay' && r.target === 'file-audit' && r.type === 'IMPORTS'
  );
  assert.equal(addedEdge?.properties?.inferred, true);

  const draftImpact = analyzeImpact(['file-audit'], overlay.draftGraph.nodes, overlay.draftGraph.relationships, 2);
  const payImpact = draftImpact.directDependents.find((d) => d.node.id === 'file-pay');
  assert.equal(payImpact?.status, 'inferred');
});

test('stripCommonTopFolder strips archive root folder cleanly', () => {
  const strip = stripCommonTopFolder(['my-repo-main/src/app.py', 'my-repo-main/README.md']);
  assert.equal(strip('my-repo-main/src/app.py'), 'src/app.py');
  assert.equal(strip('my-repo-main/README.md'), 'README.md');
});
