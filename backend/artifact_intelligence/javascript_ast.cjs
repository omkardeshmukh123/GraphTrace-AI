// Trusted static parser. The input is source text only; no project configuration,
// external module resolution, compilation or execution is performed.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const ts = require(path.resolve(__dirname, '../../frontend/node_modules/typescript'));
const { createProgram, collectDependencies } = require('./javascript_dependencies.cjs');

const printer = ts.createPrinter({ removeComments: true, newLine: ts.NewLineKind.LineFeed });
const factory = ts.factory;
const placeholder = factory.createIdentifier('__graphtrace_definition__');
const kind = `typescript_ast_v1:${ts.version}`;
const digest = value => createHash('sha256').update(value).digest('hex');

function analyze(source) {
  if (source.parseDiagnostics.length) return { status: 'parse_error', symbols: [], declarations: new Map() };
  const symbols = new Map();
  const declarations = new Map();
  const duplicates = new Set();
  let status = 'parsed';
  const print = node => printer.printNode(ts.EmitHint.Unspecified, node, source);
  function record(type, name, parent, node, renamed, location = node) {
    const qualified = parent ? `${parent}.${name}` : name;
    const key = `${type}:${qualified}`;
    if (symbols.has(key)) {
      duplicates.add(key);
      status = 'partial';
      return;
    }
    const symbol = {
      type, name, parent,
      line_start: source.getLineAndCharacterOfPosition(location.getStart(source)).line + 1,
      line_end: source.getLineAndCharacterOfPosition(location.getEnd() - 1).line + 1,
      revision_fingerprint: { kind, digest: digest(print(node)), ...(renamed && { rename_digest: digest(print(renamed)) }) },
    };
    symbols.set(key, symbol);
    declarations.set(location, {key, symbol});
  }
  for (const node of source.statements) {
    if (ts.isFunctionDeclaration(node)) {
      if (!node.name || !node.body) {
        if (node.name) duplicates.add(`function:${node.name.text}`);
        status = 'partial';
        continue;
      }
      record('function', node.name.text, null, node, factory.updateFunctionDeclaration(
        node, node.modifiers, node.asteriskToken, placeholder, node.typeParameters, node.parameters, node.type, node.body));
    } else if (ts.isClassDeclaration(node)) {
      if (!node.name) { status = 'partial'; continue; }
      record('class', node.name.text, null, node, factory.updateClassDeclaration(
        node, node.modifiers, placeholder, node.typeParameters, node.heritageClauses, node.members));
      for (const member of node.members) {
        if (ts.isConstructorDeclaration(member)) {
          if (member.body) record('function', 'constructor', node.name.text, member, null);
          else { duplicates.add(`function:${node.name.text}.constructor`); status = 'partial'; }
          continue;
        }
        if (!ts.isMethodDeclaration(member)) continue;
        if (!ts.isIdentifier(member.name) || !member.body) {
          if (ts.isIdentifier(member.name)) duplicates.add(`function:${node.name.text}.${member.name.text}`);
          status = 'partial';
          continue;
        }
        record('function', member.name.text, node.name.text, member, factory.updateMethodDeclaration(
          member, member.modifiers, member.asteriskToken, placeholder, member.questionToken,
          member.typeParameters, member.parameters, member.type, member.body));
      }
    } else if (ts.isVariableStatement(node)) {
      for (const declaration of node.declarationList.declarations) {
        const value = declaration.initializer;
        if (!value || !(ts.isArrowFunction(value) || ts.isFunctionExpression(value))) continue;
        if (!ts.isIdentifier(declaration.name)) { status = 'partial'; continue; }
        const statement = item => factory.updateVariableStatement(node, node.modifiers,
          factory.updateVariableDeclarationList(node.declarationList, [item]));
        record('function', declaration.name.text, null, statement(declaration), statement(
          factory.updateVariableDeclaration(declaration, placeholder, declaration.exclamationToken,
            declaration.type, value)), declaration);
      }
    }
  }
  function available(key, symbol) {
    return !duplicates.has(key) && (!symbol.parent || !duplicates.has(`class:${symbol.parent}`));
  }
  return { status, symbols: [...symbols].filter(([key, symbol]) => available(key, symbol)).map(([, value]) => value),
    declarations: new Map([...declarations].filter(([, item]) => available(item.key, item.symbol))
      .map(([node, item]) => [node, item.symbol])) };
}

const files = JSON.parse(fs.readFileSync(0, 'utf8'));
const sources = new Map(files.map(file => {
  const name = '/repository/' + file.path;
  const scriptKind = { '.js': ts.ScriptKind.JS, '.jsx': ts.ScriptKind.JSX,
    '.ts': ts.ScriptKind.TS, '.tsx': ts.ScriptKind.TSX }[path.extname(name).toLowerCase()];
  return [name, ts.createSourceFile(name, file.source, ts.ScriptTarget.Latest, true, scriptKind)];
}));
const records = new Map([...sources].map(([name, source]) => [name, analyze(source)]));
const declarations = new Map();
for (const [name, record] of records) {
  for (const [node, symbol] of record.declarations) declarations.set(node, { path: name, symbol });
}
let binding;
try {
  binding = createProgram(ts, sources);
} catch {
  // Declaration evidence remains valid if compiler binding is unavailable.
}
function dependenciesFor(name, record) {
  try {
    if (binding) return collectDependencies(ts, sources.get(name), record, declarations, binding.checker, binding.resolve, binding.reachableFrom);
  } catch {
    // Do not discard the independently parsed declaration evidence.
  }
  return { dependencies: [], dependency_extraction: 'not_evaluated' };
}
const expressRoutes = require('./express_routes.cjs');
function routesFor(name, record) {
  if (binding && record.status !== 'parse_error') {
    try { return expressRoutes(ts, sources.get(name), binding.checker, declarations); }
    catch { return { routes_partial:true }; }
  }
  return { routes_partial:true };
}
process.stdout.write(JSON.stringify([...records].map(([name, record]) => ({
  status: record.status, symbols: record.symbols,
  ...routesFor(name, record),
  ...dependenciesFor(name, record),
}))));
