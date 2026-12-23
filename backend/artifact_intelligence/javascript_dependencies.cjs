// Resolve only files admitted to the current repository. The compiler host has
// no filesystem, package-manager, project-config or external module access.
const path = require('node:path').posix;

function createProgram(ts, sources) {
  const extensions = new Map([
    ['.js', ts.Extension.Js], ['.jsx', ts.Extension.Jsx],
    ['.ts', ts.Extension.Ts], ['.tsx', ts.Extension.Tsx],
  ]);
  function resolve(specifier, containingFile) {
    if (!specifier.startsWith('./') && !specifier.startsWith('../')) return undefined;
    const base = path.resolve(path.dirname(containingFile), specifier);
    if (!base.startsWith('/repository/')) return undefined;
    const ext = path.extname(base);
    let candidates;
    if (ext === '.js' || ext === '.jsx') {
      const stem = base.slice(0, -ext.length);
      candidates = [base, stem + '.ts', stem + '.tsx'];
    } else if (sources.has(base)) {
      candidates = [base];
    } else if (!ext) {
      candidates = [...extensions.keys()].flatMap(suffix => [base + suffix, path.join(base, 'index' + suffix)]);
    } else return undefined;
    const matches = candidates.filter(candidate => sources.has(candidate));
    if (matches.length !== 1) return undefined;
    const resolvedFileName = matches[0];
    return { resolvedFileName, extension: extensions.get(path.extname(resolvedFileName).toLowerCase()), isExternalLibraryImport: false };
  }
  const host = {
    getSourceFile: name => sources.get(name),
    getDefaultLibFileName: () => '/repository/__no_standard_library__.d.ts',
    writeFile: () => { throw new Error('Static analysis does not emit files'); },
    getCurrentDirectory: () => '/repository',
    getCanonicalFileName: name => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: name => sources.has(name),
    readFile: name => sources.get(name)?.text,
    resolveModuleNames: (names, containingFile) => names.map(name => resolve(name, containingFile)),
  };
  const program = ts.createProgram([...sources.keys()], {
    allowJs: true, noLib: true, noEmit: true, types: [],
    target: ts.ScriptTarget.Latest, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
  }, host);
  const modules = new Map([...sources].filter(([, source]) => !source.parseDiagnostics.length).map(([name, source]) => [name, source.statements
    .filter(statement => (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier))
    .map(statement => resolve(statement.moduleSpecifier.text, name)?.resolvedFileName).filter(Boolean)]));
  function reachableFrom(name) {
    const reached = new Set([name]);
    const pending = [name];
    while (pending.length) {
      for (const target of modules.get(pending.pop()) || []) {
        if (!reached.has(target)) { reached.add(target); pending.push(target); }
      }
    }
    return reached;
  }
  return { checker: program.getTypeChecker(), resolve, reachableFrom };
}

function collectDependencies(ts, source, record, declarations, checker, resolve, reachableFrom) {
  const dependencies = [];
  if (record.status === 'parse_error') return { dependencies, dependency_extraction: 'not_evaluated' };
  let dependency_extraction = record.status;
  function detectUnsupportedModuleSyntax(node) {
    if (ts.isImportEqualsDeclaration(node) || (ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
         (ts.isIdentifier(node.expression) && node.expression.text === 'require')))) dependency_extraction = 'partial';
    ts.forEachChild(node, detectUnsupportedModuleSyntax);
  }
  detectUnsupportedModuleSyntax(source);
  const reachable = reachableFrom(source.fileName);
  const location = node => ({
    line_start: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
    line_end: source.getLineAndCharacterOfPosition(node.getEnd() - 1).line + 1,
  });
  const relative = name => name.slice('/repository/'.length);
  for (const statement of source.statements) {
    if (!(ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) ||
        !statement.moduleSpecifier || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
    const resolved = resolve(statement.moduleSpecifier.text, source.fileName);
    if (!resolved) { dependency_extraction = 'partial'; continue; }
    if (resolved.resolvedFileName === source.fileName) continue;
    dependencies.push({ type: 'IMPORTS', target_path: relative(resolved.resolvedFileName),
      resolution: 'relative_module', ...location(statement.moduleSpecifier) });
  }

  // Follow aliases one at a time, rejecting type-only imports and ambiguous
  // declarations. Parameter/local shadowing naturally resolves to its own symbol.
  function valueSymbol(symbol) {
    const seen = new Set();
    while (symbol && (symbol.flags & ts.SymbolFlags.Alias)) {
      if (seen.has(symbol) || symbol.declarations?.some(declaration =>
        ts.isTypeOnlyImportOrExportDeclaration(declaration) || declaration.getSourceFile().parseDiagnostics.length)) return undefined;
      seen.add(symbol);
      symbol = checker.getImmediateAliasedSymbol(symbol);
    }
    return symbol;
  }
  function expressionSymbol(expression) {
    if (ts.isIdentifier(expression)) return valueSymbol(checker.getSymbolAtLocation(expression));
    if (ts.isPropertyAccessExpression(expression)) {
      if (expression.expression.kind !== ts.SyntaxKind.ThisKeyword && !expressionSymbol(expression.expression)) return undefined;
      return valueSymbol(checker.getSymbolAtLocation(expression.name));
    }
    return undefined;
  }
  for (const [declaration, symbol] of record.declarations) {
    if (symbol.type !== 'function') continue;
    const body = ts.isVariableDeclaration(declaration) ? declaration.initializer?.body : declaration.body;
    if (!body) continue;
    function visit(node) {
      if (node !== body && (ts.isFunctionLike(node) || ts.isClassLike(node))) return;
      if (ts.isCallExpression(node)) {
        const targetSymbol = expressionSymbol(node.expression);
        const targets = targetSymbol?.declarations;
        if (targets?.length === 1) {
          const target = declarations.get(targets[0]);
          if (target?.symbol.type === 'function' && targets[0] !== declaration && reachable.has(target.path) &&
              (target.path === source.fileName || ts.isExternalModule(targets[0].getSourceFile()))) {
            dependencies.push({ type: 'CALLS', source: { name: symbol.name, parent: symbol.parent },
              target: { name: target.symbol.name, parent: target.symbol.parent },
              target_path: relative(target.path), resolution: 'typescript_symbol', ...location(node) });
          } else if (targets[0] !== declaration) dependency_extraction = 'partial';
        } else dependency_extraction = 'partial';
      }
      ts.forEachChild(node, visit);
    }
    visit(body);
  }
  return { dependencies, dependency_extraction };
}

module.exports = { createProgram, collectDependencies };
