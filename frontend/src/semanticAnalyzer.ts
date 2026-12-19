/**
 * Language-aware semantic change detection and temporary draft knowledge graph overlay.
 *
 * Uses the TypeScript Compiler API (`typescript`) for JS/TS/JSX/TSX and an
 * indentation/token-aware structural parser for Python.
 * Clearly distinguishes verified AST-level structural changes from heuristically
 * inferred cross-file/call relationships.
 */

import type { GraphView, GraphNode, GraphEdge } from './api';
import type { FileDraft } from './draftStore';

export type SemanticAnalysisMode = 'ts_compiler_ast' | 'python_structural_ast' | 'textual_heuristic';

export interface ParsedSymbol {
  id: string;
  name: string;
  kind: 'function' | 'method' | 'class';
  signature: string;
  bodyNormalized: string;
  lineStart: number;
  lineEnd: number;
  parentClass?: string;
}

export interface ParsedImport {
  module: string;
  names: string[];
  raw: string;
  line: number;
}

export interface ParsedCall {
  caller: string;
  callee: string;
  line: number;
}

export interface ParsedFileStructure {
  path: string;
  mode: SemanticAnalysisMode;
  symbols: ParsedSymbol[];
  imports: ParsedImport[];
  calls: ParsedCall[];
  hasSyntaxErrors: boolean;
  diagnostics: string[];
}

export interface RenamedSymbolMatch {
  fromName: string;
  toName: string;
  kind: 'function' | 'method' | 'class';
  confidence: 'inferred';
  reason: string;
}

export interface ModifiedSymbolDelta {
  name: string;
  kind: 'function' | 'method' | 'class';
  oldSignature: string;
  newSignature: string;
  signatureChanged: boolean;
  bodyChanged: boolean;
  lineStart: number;
  lineEnd: number;
  parentClass?: string;
}

export interface SemanticFileDiff {
  path: string;
  mode: SemanticAnalysisMode;
  hasSyntaxErrors: boolean;
  diagnostics: string[];
  addedFunctions: ParsedSymbol[];
  deletedFunctions: ParsedSymbol[];
  modifiedFunctions: ModifiedSymbolDelta[];
  renamedSymbols: RenamedSymbolMatch[];
  addedClasses: ParsedSymbol[];
  deletedClasses: ParsedSymbol[];
  modifiedClasses: ModifiedSymbolDelta[];
  addedImports: ParsedImport[];
  removedImports: ParsedImport[];
  addedCalls: ParsedCall[];
  removedCalls: ParsedCall[];
}

export interface DraftGraphDiff {
  addedNodeIds: Set<string>;
  removedNodeIds: Set<string>;
  modifiedNodeIds: Set<string>;
  addedEdgeKeys: Set<string>;
  removedEdgeKeys: Set<string>;
  brokenReferenceWarnings: Array<{
    removedSymbol: string;
    filePath: string;
    potentiallyAffectedNodeId: string;
    potentiallyAffectedName: string;
    reason: string;
  }>;
  summary: {
    addedNodes: number;
    removedNodes: number;
    modifiedNodes: number;
    addedEdges: number;
    removedEdges: number;
    isPartialOverlay: true;
  };
}

export interface DraftGraphOverlayResult {
  originalGraph: GraphView;
  draftGraph: GraphView;
  diff: DraftGraphDiff;
}

function normalizeBody(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function isTsOrJsPath(path: string): boolean {
  return /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(path);
}

function isPythonPath(path: string): boolean {
  return /\.py$/i.test(path);
}

const PYTHON_KEYWORDS = new Set([
  'if', 'elif', 'else', 'for', 'while', 'return', 'yield', 'with', 'assert',
  'raise', 'except', 'print', 'len', 'range', 'str', 'int', 'float', 'bool',
  'list', 'dict', 'set', 'tuple', 'isinstance', 'super', 'type', 'Not', 'and', 'or',
]);

function stripPythonStringsAndComments(line: string): string {
  let out = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const prev = i > 0 ? line[i - 1] : '';
    if (!inSingle && !inDouble && ch === '#') break;
    if (ch === "'" && !inDouble && prev !== '\\') {
      inSingle = !inSingle;
      out += ' ';
      continue;
    }
    if (ch === '"' && !inSingle && prev !== '\\') {
      inDouble = !inDouble;
      out += ' ';
      continue;
    }
    out += inSingle || inDouble ? ' ' : ch;
  }
  return out;
}

export function parsePythonStructure(path: string, source: string): ParsedFileStructure {
  const lines = source.split('\n');
  const symbols: ParsedSymbol[] = [];
  const imports: ParsedImport[] = [];
  const calls: ParsedCall[] = [];
  const diagnostics: string[] = [];

  interface BlockScope {
    kind: 'class' | 'function' | 'method';
    name: string;
    indent: number;
    lineStart: number;
    signature: string;
    parentClass?: string;
    bodyLines: string[];
  }

  const stack: BlockScope[] = [];
  let parenBalance = 0;

  const flushScope = (scope: BlockScope, endLine: number) => {
    const bodyText = scope.bodyLines.join('\n');
    symbols.push({
      id: scope.parentClass ? `${scope.parentClass}.${scope.name}` : scope.name,
      name: scope.name,
      kind: scope.kind,
      signature: scope.signature,
      bodyNormalized: normalizeBody(bodyText),
      lineStart: scope.lineStart,
      lineEnd: Math.max(scope.lineStart, endLine),
      parentClass: scope.parentClass,
    });
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNo = idx + 1;
    const rawLine = lines[idx];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const indent = rawLine.length - rawLine.trimStart().length;
    const clean = stripPythonStringsAndComments(trimmed);

    for (const ch of clean) {
      if (ch === '(' || ch === '[' || ch === '{') parenBalance += 1;
      if (ch === ')' || ch === ']' || ch === '}') parenBalance -= 1;
    }

    while (stack.length > 0 && indent <= stack[stack.length - 1].indent) {
      const closed = stack.pop()!;
      flushScope(closed, lineNo - 1);
    }

    // Imports
    const fromMatch = trimmed.match(/^from\s+([A-Za-z0-9_.]+)\s+import\s+(.+)$/);
    if (fromMatch) {
      const names = fromMatch[2].split(',').map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
      imports.push({ module: fromMatch[1], names, raw: trimmed, line: lineNo });
    } else {
      const impMatch = trimmed.match(/^import\s+(.+)$/);
      if (impMatch) {
        const mods = impMatch[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean);
        for (const mod of mods) {
          imports.push({ module: mod, names: [mod], raw: trimmed, line: lineNo });
        }
      }
    }

    // Class definition
    const classMatch = trimmed.match(/^class\s+([A-Za-z_][A-Za-z0-9_]*)\s*(\([^)]*\))?\s*:/);
    if (classMatch) {
      stack.push({
        kind: 'class',
        name: classMatch[1],
        indent,
        lineStart: lineNo,
        signature: `class ${classMatch[1]}${classMatch[2] ?? ''}`,
        bodyLines: [trimmed],
      });
      continue;
    }

    // Function / method definition (supports single-line or multi-line signature)
    const defMatch = trimmed.match(/^(?:async\s+)?def\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(/);
    if (defMatch) {
      let sigText = trimmed;
      let j = idx;
      while (!sigText.includes(':') && j + 1 < lines.length && j - idx < 8) {
        j += 1;
        sigText += ` ${lines[j].trim()}`;
      }
      const colonIdx = sigText.lastIndexOf(':');
      const signature = colonIdx >= 0 ? sigText.slice(0, colonIdx).trim() : sigText.trim();
      const enclosingClass = [...stack].reverse().find(s => s.kind === 'class');
      stack.push({
        kind: enclosingClass ? 'method' : 'function',
        name: defMatch[1],
        indent,
        lineStart: lineNo,
        signature,
        parentClass: enclosingClass?.name,
        bodyLines: [trimmed],
      });
      continue;
    }

    for (const s of stack) {
      s.bodyLines.push(trimmed);
    }

    // Calls inside current scope or module
    const callerScope = [...stack].reverse().find(s => s.kind === 'function' || s.kind === 'method');
    const callerName = callerScope
      ? (callerScope.parentClass ? `${callerScope.parentClass}.${callerScope.name}` : callerScope.name)
      : '<module>';

    const callRegex = /\b([A-Za-z_][A-Za-z0-9_.]*)\s*\(/g;
    let m: RegExpExecArray | null;
    while ((m = callRegex.exec(clean)) !== null) {
      const callee = m[1];
      const leaf = callee.split('.').pop() ?? callee;
      if (!PYTHON_KEYWORDS.has(leaf)) {
        calls.push({ caller: callerName, callee, line: lineNo });
      }
    }
  }

  while (stack.length > 0) {
    const closed = stack.pop()!;
    flushScope(closed, lines.length);
  }

  if (parenBalance !== 0) {
    diagnostics.push('Unbalanced parentheses or brackets detected in Python source.');
  }

  return {
    path,
    mode: 'python_structural_ast',
    symbols,
    imports,
    calls,
    hasSyntaxErrors: diagnostics.length > 0,
    diagnostics,
  };
}

export async function parseTsJsStructure(path: string, source: string): Promise<ParsedFileStructure> {
  const ts = await import('typescript');
  const scriptKind = path.endsWith('.tsx')
    ? ts.ScriptKind.TSX
    : path.endsWith('.jsx')
      ? ts.ScriptKind.JSX
      : path.endsWith('.js') || path.endsWith('.mjs') || path.endsWith('.cjs')
        ? ts.ScriptKind.JS
        : ts.ScriptKind.TS;

  const sf = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, scriptKind);
  const symbols: ParsedSymbol[] = [];
  const imports: ParsedImport[] = [];
  const calls: ParsedCall[] = [];
  const diagnostics: string[] = [];

  const parseDiags = (sf as unknown as { parseDiagnostics?: Array<{ messageText: unknown }> }).parseDiagnostics;
  if (Array.isArray(parseDiags) && parseDiags.length > 0) {
    for (const d of parseDiags.slice(0, 5)) {
      diagnostics.push(typeof d.messageText === 'string' ? d.messageText : 'Syntax error');
    }
  }

  const getLine = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

  const visit = (node: import('typescript').Node, currentClass?: string, currentFn?: string) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const mod = node.moduleSpecifier.text;
      const names: string[] = [];
      const clause = node.importClause;
      if (clause?.name) names.push(clause.name.text);
      if (clause?.namedBindings) {
        if (ts.isNamedImports(clause.namedBindings)) {
          for (const el of clause.namedBindings.elements) names.push(el.name.text);
        } else if (ts.isNamespaceImport(clause.namedBindings)) {
          names.push(`* as ${clause.namedBindings.name.text}`);
        }
      }
      imports.push({
        module: mod,
        names,
        raw: node.getText(sf).trim(),
        line: getLine(node.getStart(sf)),
      });
    } else if (ts.isClassDeclaration(node) && node.name) {
      const name = node.name.text;
      const lineStart = getLine(node.getStart(sf));
      const lineEnd = getLine(node.getEnd());
      const heritage = node.heritageClauses?.map(h => h.getText(sf)).join(' ') ?? '';
      symbols.push({
        id: name,
        name,
        kind: 'class',
        signature: `class ${name}${heritage ? ` ${heritage}` : ''}`,
        bodyNormalized: normalizeBody(node.getText(sf)),
        lineStart,
        lineEnd,
      });
      ts.forEachChild(node, child => visit(child, name, currentFn));
      return;
    } else if (ts.isFunctionDeclaration(node) && node.name) {
      const name = node.name.text;
      const lineStart = getLine(node.getStart(sf));
      const lineEnd = getLine(node.getEnd());
      const params = node.parameters.map(p => p.getText(sf)).join(', ');
      const ret = node.type ? `: ${node.type.getText(sf)}` : '';
      const asyncPrefix = node.modifiers?.some(m => m.kind === ts.SyntaxKind.AsyncKeyword) ? 'async ' : '';
      symbols.push({
        id: name,
        name,
        kind: 'function',
        signature: `${asyncPrefix}function ${name}(${params})${ret}`,
        bodyNormalized: normalizeBody(node.body ? node.body.getText(sf) : node.getText(sf)),
        lineStart,
        lineEnd,
      });
      ts.forEachChild(node, child => visit(child, currentClass, name));
      return;
    } else if (ts.isMethodDeclaration(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      const lineStart = getLine(node.getStart(sf));
      const lineEnd = getLine(node.getEnd());
      const params = node.parameters.map(p => p.getText(sf)).join(', ');
      const ret = node.type ? `: ${node.type.getText(sf)}` : '';
      const fullName = currentClass ? `${currentClass}.${name}` : name;
      symbols.push({
        id: fullName,
        name,
        kind: 'method',
        signature: `${name}(${params})${ret}`,
        bodyNormalized: normalizeBody(node.body ? node.body.getText(sf) : node.getText(sf)),
        lineStart,
        lineEnd,
        parentClass: currentClass,
      });
      ts.forEachChild(node, child => visit(child, currentClass, fullName));
      return;
    } else if (
      ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
      && (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      const name = node.name.text;
      const fn = node.initializer;
      const lineStart = getLine(node.getStart(sf));
      const lineEnd = getLine(node.getEnd());
      const params = fn.parameters.map(p => p.getText(sf)).join(', ');
      const ret = fn.type ? `: ${fn.type.getText(sf)}` : '';
      symbols.push({
        id: name,
        name,
        kind: 'function',
        signature: `const ${name} = (${params})${ret} => ...`,
        bodyNormalized: normalizeBody(fn.body.getText(sf)),
        lineStart,
        lineEnd,
      });
      ts.forEachChild(fn, child => visit(child, currentClass, name));
      return;
    } else if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf).trim();
      if (callee && callee.length <= 80) {
        calls.push({
          caller: currentFn ?? '<module>',
          callee,
          line: getLine(node.getStart(sf)),
        });
      }
    }

    ts.forEachChild(node, child => visit(child, currentClass, currentFn));
  };

  visit(sf);

  return {
    path,
    mode: 'ts_compiler_ast',
    symbols,
    imports,
    calls,
    hasSyntaxErrors: diagnostics.length > 0,
    diagnostics,
  };
}

export async function parseFileStructure(path: string, source: string): Promise<ParsedFileStructure> {
  if (isTsOrJsPath(path)) {
    return parseTsJsStructure(path, source);
  }
  if (isPythonPath(path)) {
    return parsePythonStructure(path, source);
  }
  return {
    path,
    mode: 'textual_heuristic',
    symbols: [],
    imports: [],
    calls: [],
    hasSyntaxErrors: false,
    diagnostics: [],
  };
}

export async function analyzeSemanticFileDiff(
  path: string,
  originalSource: string,
  modifiedSource: string,
): Promise<SemanticFileDiff> {
  const [before, after] = await Promise.all([
    parseFileStructure(path, originalSource),
    parseFileStructure(path, modifiedSource),
  ]);

  const beforeFns = new Map(before.symbols.filter(s => s.kind !== 'class').map(s => [s.id, s]));
  const afterFns = new Map(after.symbols.filter(s => s.kind !== 'class').map(s => [s.id, s]));

  const rawAddedFns: ParsedSymbol[] = [];
  const rawDeletedFns: ParsedSymbol[] = [];
  const modifiedFunctions: ModifiedSymbolDelta[] = [];

  for (const [id, sym] of afterFns) {
    const prev = beforeFns.get(id);
    if (!prev) {
      rawAddedFns.push(sym);
    } else if (prev.signature !== sym.signature || prev.bodyNormalized !== sym.bodyNormalized) {
      modifiedFunctions.push({
        name: sym.name,
        kind: sym.kind,
        oldSignature: prev.signature,
        newSignature: sym.signature,
        signatureChanged: prev.signature !== sym.signature,
        bodyChanged: prev.bodyNormalized !== sym.bodyNormalized,
        lineStart: sym.lineStart,
        lineEnd: sym.lineEnd,
        parentClass: sym.parentClass,
      });
    }
  }
  for (const [id, prev] of beforeFns) {
    if (!afterFns.has(id)) {
      rawDeletedFns.push(prev);
    }
  }

  // Detect probable renames (identical body or high similarity within same class/scope)
  const renamedSymbols: RenamedSymbolMatch[] = [];
  const matchedAdded = new Set<string>();
  const matchedDeleted = new Set<string>();
  for (const del of rawDeletedFns) {
    const match = rawAddedFns.find(
      add => !matchedAdded.has(add.id)
        && add.parentClass === del.parentClass
        && add.bodyNormalized.length > 15
        && add.bodyNormalized === del.bodyNormalized,
    );
    if (match) {
      matchedAdded.add(match.id);
      matchedDeleted.add(del.id);
      renamedSymbols.push({
        fromName: del.id,
        toName: match.id,
        kind: match.kind,
        confidence: 'inferred',
        reason: 'Identical function body detected after symbol removal and addition.',
      });
    }
  }

  const addedFunctions = rawAddedFns.filter(s => !matchedAdded.has(s.id));
  const deletedFunctions = rawDeletedFns.filter(s => !matchedDeleted.has(s.id));

  // Classes
  const beforeCls = new Map(before.symbols.filter(s => s.kind === 'class').map(s => [s.id, s]));
  const afterCls = new Map(after.symbols.filter(s => s.kind === 'class').map(s => [s.id, s]));
  const addedClasses = [...afterCls.values()].filter(c => !beforeCls.has(c.id));
  const deletedClasses = [...beforeCls.values()].filter(c => !afterCls.has(c.id));
  const modifiedClasses: ModifiedSymbolDelta[] = [];
  for (const [id, cls] of afterCls) {
    const prev = beforeCls.get(id);
    if (prev && (prev.signature !== cls.signature || prev.bodyNormalized !== cls.bodyNormalized)) {
      modifiedClasses.push({
        name: cls.name,
        kind: 'class',
        oldSignature: prev.signature,
        newSignature: cls.signature,
        signatureChanged: prev.signature !== cls.signature,
        bodyChanged: prev.bodyNormalized !== cls.bodyNormalized,
        lineStart: cls.lineStart,
        lineEnd: cls.lineEnd,
      });
    }
  }

  // Imports
  const impKey = (i: ParsedImport) => `${i.module}::${i.names.slice().sort().join(',')}`;
  const beforeImp = new Map(before.imports.map(i => [impKey(i), i]));
  const afterImp = new Map(after.imports.map(i => [impKey(i), i]));
  const addedImports = [...afterImp.entries()].filter(([k]) => !beforeImp.has(k)).map(([, v]) => v);
  const removedImports = [...beforeImp.entries()].filter(([k]) => !afterImp.has(k)).map(([, v]) => v);

  // Calls
  const callKey = (c: ParsedCall) => `${c.caller}->${c.callee}`;
  const beforeCalls = new Map(before.calls.map(c => [callKey(c), c]));
  const afterCalls = new Map(after.calls.map(c => [callKey(c), c]));
  const addedCalls = [...afterCalls.entries()].filter(([k]) => !beforeCalls.has(k)).map(([, v]) => v);
  const removedCalls = [...beforeCalls.entries()].filter(([k]) => !afterCalls.has(k)).map(([, v]) => v);

  return {
    path,
    mode: after.mode,
    hasSyntaxErrors: before.hasSyntaxErrors || after.hasSyntaxErrors,
    diagnostics: [...new Set([...before.diagnostics, ...after.diagnostics])],
    addedFunctions,
    deletedFunctions,
    modifiedFunctions,
    renamedSymbols,
    addedClasses,
    deletedClasses,
    modifiedClasses,
    addedImports,
    removedImports,
    addedCalls,
    removedCalls,
  };
}

function normPath(p: unknown): string {
  return typeof p === 'string' ? p.replace(/^\/+/, '').replace(/\\/g, '/').toLowerCase() : '';
}

function findFileNode(nodes: GraphNode[], filePath: string): GraphNode | undefined {
  const target = normPath(filePath);
  return nodes.find(n => {
    const np = normPath(n.properties?.path);
    return (n.type === 'FILE' || n.type === 'TEST_FILE' || n.type === 'DOCUMENT')
      && (np === target || np.endsWith(`/${target}`) || target.endsWith(`/${np}`));
  });
}

function findSymbolNode(nodes: GraphNode[], filePath: string, symbolName: string): GraphNode | undefined {
  const targetPath = normPath(filePath);
  const leaf = symbolName.split('.').pop()?.toLowerCase() ?? symbolName.toLowerCase();
  return nodes.find(n => {
    const np = normPath(n.properties?.path);
    const sameFile = !targetPath || !np || np === targetPath || np.endsWith(`/${targetPath}`) || targetPath.endsWith(`/${np}`);
    return sameFile && n.name.toLowerCase() === leaf;
  });
}

function resolveImportTargetNode(nodes: GraphNode[], moduleSpec: string): GraphNode | undefined {
  const cleaned = moduleSpec.replace(/^\.+/, '').replace(/\./g, '/').replace(/^\/+/, '').toLowerCase();
  if (!cleaned) return undefined;
  return nodes.find(n => {
    const np = normPath(n.properties?.path);
    const nn = n.name.toLowerCase();
    return np.includes(cleaned) || nn === cleaned.split('/').pop();
  });
}

function resolveCallTargetNode(nodes: GraphNode[], callee: string): GraphNode | undefined {
  const leaf = (callee.split('.').pop() ?? callee).toLowerCase();
  return nodes.find(n => (n.type === 'FUNCTION' || n.type === 'METHOD' || n.type === 'CLASS') && n.name.toLowerCase() === leaf);
}

/**
 * Builds a non-destructive temporary draft knowledge graph overlay from local edits
 * and their semantic AST diffs. Never mutates `originalGraph`.
 */
export function buildDraftGraphOverlay(
  originalGraph: GraphView,
  drafts: FileDraft[],
  semanticDiffs: Record<string, SemanticFileDiff>,
): DraftGraphOverlayResult {
  const addedNodeIds = new Set<string>();
  const removedNodeIds = new Set<string>();
  const modifiedNodeIds = new Set<string>();
  const addedEdgeKeys = new Set<string>();
  const removedEdgeKeys = new Set<string>();
  const brokenReferenceWarnings: DraftGraphDiff['brokenReferenceWarnings'] = [];

  const nodes: GraphNode[] = originalGraph.nodes.map(n => ({ ...n, properties: { ...n.properties } }));
  const edges: GraphEdge[] = originalGraph.relationships.map(e => ({ ...e, properties: { ...e.properties } }));
  const nodeIds = new Set(nodes.map(n => n.id));
  const edgeKey = (e: { source: string; target: string; type: string }) => `${e.source}::${e.type}::${e.target}`;
  const existingEdgeKeys = new Set(edges.map(edgeKey));

  for (const draft of drafts) {
    if (draft.draft === draft.original) continue;
    const fileNode = findFileNode(nodes, draft.path);
    if (fileNode) modifiedNodeIds.add(fileNode.id);

    const sem = semanticDiffs[draft.path];
    if (!sem) continue;

    // 1. Modified symbols
    for (const mod of [...sem.modifiedFunctions, ...sem.modifiedClasses]) {
      const symNode = findSymbolNode(nodes, draft.path, mod.name);
      if (symNode) modifiedNodeIds.add(symNode.id);
    }

    // 2. Deleted symbols + broken reference detection
    for (const del of [...sem.deletedFunctions, ...sem.deletedClasses]) {
      const symNode = findSymbolNode(nodes, draft.path, del.name);
      if (symNode) {
        removedNodeIds.add(symNode.id);
        for (const rel of originalGraph.relationships) {
          if (rel.target === symNode.id) {
            const caller = originalGraph.nodes.find(n => n.id === rel.source);
            if (caller) {
              brokenReferenceWarnings.push({
                removedSymbol: del.id,
                filePath: draft.path,
                potentiallyAffectedNodeId: caller.id,
                potentiallyAffectedName: caller.name,
                reason: `${caller.name} references ${del.name} via ${rel.type}, which was removed in the draft.`,
              });
            }
          }
        }
      }
    }

    // 3. Added symbols -> temporary draft nodes
    for (const add of [...sem.addedFunctions, ...sem.addedClasses]) {
      const draftId = `draft::${draft.path}::${add.id}`;
      if (!nodeIds.has(draftId)) {
        nodeIds.add(draftId);
        addedNodeIds.add(draftId);
        nodes.push({
          id: draftId,
          type: add.kind === 'class' ? 'CLASS' : add.kind === 'method' ? 'METHOD' : 'FUNCTION',
          name: add.name,
          properties: {
            path: draft.path,
            line_start: add.lineStart,
            line_end: add.lineEnd,
            signature: add.signature,
            provenance: 'frontend_draft_ast',
            draft_status: 'added',
          },
        });
      }
      if (fileNode) {
        const rel: GraphEdge = {
          source: fileNode.id,
          target: draftId,
          type: 'DEFINES',
          properties: { provenance: 'frontend_draft_ast', draft_status: 'added' },
        };
        const k = edgeKey(rel);
        if (!existingEdgeKeys.has(k)) {
          existingEdgeKeys.add(k);
          addedEdgeKeys.add(k);
          edges.push(rel);
        }
      }
    }

    // 4. Added imports -> dashed cyan IMPORTS edges
    for (const imp of sem.addedImports) {
      const targetNode = resolveImportTargetNode(nodes, imp.module);
      if (fileNode && targetNode && fileNode.id !== targetNode.id) {
        const rel: GraphEdge = {
          source: fileNode.id,
          target: targetNode.id,
          type: 'IMPORTS',
          properties: { provenance: 'frontend_draft_inferred', draft_status: 'added', inferred: true, module: imp.module },
        };
        const k = edgeKey(rel);
        if (!existingEdgeKeys.has(k)) {
          existingEdgeKeys.add(k);
          addedEdgeKeys.add(k);
          edges.push(rel);
        }
      }
    }

    // 5. Removed imports -> mark existing IMPORTS edges removed
    for (const imp of sem.removedImports) {
      const targetNode = resolveImportTargetNode(nodes, imp.module);
      if (fileNode && targetNode) {
        for (const rel of edges) {
          if (rel.source === fileNode.id && rel.target === targetNode.id && rel.type === 'IMPORTS') {
            removedEdgeKeys.add(edgeKey(rel));
          }
        }
      }
    }

    // 6. Added calls -> dashed cyan CALLS edges
    for (const call of sem.addedCalls) {
      const callerNode = call.caller === '<module>'
        ? fileNode
        : (findSymbolNode(nodes, draft.path, call.caller) ?? nodes.find(n => n.id === `draft::${draft.path}::${call.caller}`));
      const calleeNode = resolveCallTargetNode(nodes, call.callee);
      if (callerNode && calleeNode && callerNode.id !== calleeNode.id) {
        const rel: GraphEdge = {
          source: callerNode.id,
          target: calleeNode.id,
          type: 'CALLS',
          properties: { provenance: 'frontend_draft_inferred', draft_status: 'added', inferred: true, line: call.line },
        };
        const k = edgeKey(rel);
        if (!existingEdgeKeys.has(k)) {
          existingEdgeKeys.add(k);
          addedEdgeKeys.add(k);
          edges.push(rel);
        }
      }
    }

    // 7. Removed calls -> mark existing CALLS edges removed
    for (const call of sem.removedCalls) {
      const callerNode = call.caller === '<module>' ? fileNode : findSymbolNode(nodes, draft.path, call.caller);
      const calleeNode = resolveCallTargetNode(nodes, call.callee);
      if (callerNode && calleeNode) {
        for (const rel of edges) {
          if (rel.source === callerNode.id && rel.target === calleeNode.id && rel.type === 'CALLS') {
            removedEdgeKeys.add(edgeKey(rel));
          }
        }
      }
    }
  }

  return {
    originalGraph,
    draftGraph: {
      project_id: originalGraph.project_id,
      nodes,
      relationships: edges,
    },
    diff: {
      addedNodeIds,
      removedNodeIds,
      modifiedNodeIds,
      addedEdgeKeys,
      removedEdgeKeys,
      brokenReferenceWarnings,
      summary: {
        addedNodes: addedNodeIds.size,
        removedNodes: removedNodeIds.size,
        modifiedNodes: modifiedNodeIds.size,
        addedEdges: addedEdgeKeys.size,
        removedEdges: removedEdgeKeys.size,
        isPartialOverlay: true,
      },
    },
  };
}
