// Only direct, named registrations on locally declared Express applications/routers.
module.exports = function expressRoutes(ts, source, checker, declarations) {
  const routes = [];
  let partial = false;
  const factories = new Set();
  const owners = new Map();
  const actions = [];
  const identifier = node => node && ts.isIdentifier(node) ? checker.getSymbolAtLocation(node) : undefined;
  const literal = node => node && ts.isStringLiteralLike(node) ? node.text : undefined;
  const line = offset => source.getLineAndCharacterOfPosition(offset).line + 1;
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && literal(statement.moduleSpecifier) === 'express' &&
        statement.importClause?.name && !statement.importClause.isTypeOnly) {
      const factory = identifier(statement.importClause.name);
      if (factory) factories.add(factory);
    }
    if (ts.isVariableStatement(statement) && statement.declarationList.flags & ts.NodeFlags.Const) {
      for (const variable of statement.declarationList.declarations) {
        const call = variable.initializer;
        const key = identifier(variable.name);
        if (!key || !call || !ts.isCallExpression(call)) continue;
        const factory = call.expression;
        if (ts.isIdentifier(factory) && factory.text === 'require' && literal(call.arguments[0]) === 'express' &&
            !identifier(factory)?.declarations?.length) factories.add(key);
        else if (factories.has(identifier(factory))) owners.set(key, {app:true, name:variable.name.text, actions:[]});
        else if (ts.isPropertyAccessExpression(factory) && factory.name.text === 'Router' &&
                 factories.has(identifier(factory.expression))) owners.set(key, {app:false, actions:[]});
      }
    }
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue;
    const call = statement.expression;
    if (!ts.isPropertyAccessExpression(call.expression)) continue;
    const owner = owners.get(identifier(call.expression.expression));
    if (!owner) continue;
    const verb = call.expression.name.text;
    const route = literal(call.arguments[0]);
    const start = line(call.getStart(source));
    if (verb === 'use') {
      const child = owners.get(identifier(call.arguments.at(-1)));
      if (child && !child.app && (call.arguments.length === 1 || (call.arguments.length === 2 && route?.startsWith('/')))) {
        owner.actions.push({child, prefix:route || '', start});
      } else partial = true;
      continue;
    }
    if (!['get','post','put','patch','delete','options','head','trace'].includes(verb)) continue;
    const handler = identifier(call.arguments.at(-1));
    const declaration = handler?.declarations?.length === 1 && declarations.get(handler.declarations[0]);
    if (!route?.startsWith('/') || call.arguments.length < 2 || declaration?.symbol.type !== 'function' ||
        declaration.path !== source.fileName || declaration.symbol.parent) {
      partial = true;
      continue;
    }
    owner.actions.push({framework:'Express', method:verb.toUpperCase(), route_path:route,
      handler:declaration.symbol.name, line_start:start, line_end:line(call.end - 1)});
  }
  for (const owner of owners.values()) {
    if (owner.app) actions.push({owner, prefix:'', chain:[], lines:[], application:owner.name});
  }
  for (let index = 0; index < actions.length; index++) {
    const {owner, prefix, chain, lines, application} = actions[index];
    owner.reached = true;
    for (const action of owner.actions) {
      if (action.child) {
        if (chain.length >= 64 || chain.includes(action.child) || action.child === owner || actions.length >= 5000) {
          partial = true;
          continue;
        }
        actions.push({owner:action.child, application, prefix:prefix + action.prefix.replace(/\/$/, ''),
          chain:[...chain, owner], lines:[...lines, source.fileName.slice('/repository/'.length) + ':' + action.start]});
      } else {
        if (routes.length >= 5000) return { routes, routes_partial:true };
        routes.push({...action, application, route_path:prefix + action.route_path, mount_lines:lines});
      }
    }
  }
  return { routes, routes_partial:partial || [...owners.values()].some(owner => !owner.reached && owner.actions.length) };
};
