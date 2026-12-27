"""Static HTTP registrations. Never import or evaluate analyzed applications."""

import ast
from collections import defaultdict, deque

from backend.app.models import Node, Relationship, make_node_id
from .models import RelationshipType
from .python_evidence import PythonResolver, FUNCTIONS, Scope, Ref, call_nodes
from .revision_evidence import fingerprint

VERBS = {"GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE"}


def literal(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return node.value
    return None


def prefix(call):
    if any(keyword.arg is None for keyword in call.keywords):
        return None
    value = next((literal(kw.value) for kw in call.keywords if kw.arg == "prefix"), "")
    if value == "" or (value and value.startswith("/") and not value.endswith("/")):
        return value
    return None


def constructor(scope, call):
    if not isinstance(call.func, (ast.Name, ast.Attribute)):
        return None
    root = call.func if isinstance(call.func, ast.Name) else call.func.value
    if not isinstance(root, ast.Name):
        return None
    imported = scope.entries.get(root.id)
    if not imported or imported.type_only or imported.node.lineno >= call.lineno:
        return None
    if isinstance(call.func, ast.Name) and isinstance(imported.node, ast.ImportFrom) and (
            imported.node.module == "fastapi" and not imported.node.level):
        kind = imported.alias.name
    elif isinstance(call.func, ast.Attribute) and isinstance(imported.node, ast.Import) and imported.alias.name == "fastapi":
        kind = call.func.attr
    else:
        return None
    return kind


def attribute_of(expr, name, *attributes):
    for attr in reversed(attributes):
        if not isinstance(expr, ast.Attribute) or expr.attr != attr:
            return False
        expr = expr.value
    return isinstance(expr, ast.Name) and expr.id == name


def enters_as_self(resolver, owner):
    enter = resolver.functions.get(resolver.method(owner, "__enter__"))
    if not enter or not enter.args.args or enter.decorator_list:
        return False
    receiver = enter.args.args[0].arg
    scope = Scope(enter.body, enter.args)
    returns = [node.value for node in ast.walk(enter) if isinstance(node, ast.Return)]
    return (scope.names[receiver] == 1 and len(returns) == 1 and isinstance(returns[0], ast.Name)
            and returns[0].id == receiver)


def lifespan_services(resolver, path, factory, call):
    """Recognize a direct context-manager binding before the lifespan yields."""
    hook = next((kw.value for kw in call.keywords if kw.arg == "lifespan"), None)
    if not isinstance(hook, ast.Name):
        return {}
    local = Scope(factory.body, factory.args)
    entry = local.entries.get(hook.id)
    fn = entry.node if entry else None
    if not isinstance(fn, ast.AsyncFunctionDef) or len(fn.args.args) != 1 or len(fn.decorator_list) != 1:
        return {}
    decorator = fn.decorator_list[0]
    if not isinstance(decorator, ast.Name) or decorator.id in local.names:
        return {}
    imported = resolver.scopes[path].entries.get(decorator.id)
    if (not imported or not isinstance(imported.node, ast.ImportFrom) or imported.node.module != "contextlib"
            or imported.alias.name != "asynccontextmanager" or imported.type_only or imported.node.level):
        return {}
    app = fn.args.args[0].arg
    scope = Scope(fn.body, fn.args)
    if scope.names[app] != 1 or "*" in scope.names:
        return {}
    services = {}
    for block in fn.body:
        if isinstance(block, ast.Try) and block.body:
            block = block.body[0]
        if not isinstance(block, ast.With) or not isinstance(block.body[-1], ast.Expr) or not isinstance(block.body[-1].value, ast.Yield):
            continue
        for item in block.items:
            var = item.optional_vars
            if not isinstance(var, ast.Name) or scope.names[var.id] != 1 or not isinstance(item.context_expr, ast.Call):
                continue
            ctor = item.context_expr.func
            if not isinstance(ctor, ast.Name) or ctor.id in local.names or ctor.id in scope.names:
                continue
            owner = resolver.resolve_name(path, ctor.id)
            if not owner or owner.kind != "class":
                continue
            owner = owner.owner()
            if not enters_as_self(resolver, owner):
                continue
            for stmt in block.body:
                if not isinstance(stmt, ast.Assign) or len(stmt.targets) != 1 or not isinstance(stmt.value, ast.Name) or stmt.value.id != var.id:
                    continue
                target = stmt.targets[0]
                if isinstance(target, ast.Attribute) and attribute_of(target.value, app, "state"):
                    services[target.attr] = (owner, target)
    return services


def request_state_calls(resolver, records, services):
    """Restrict state lookups to handlers mounted on one known application."""
    apps = defaultdict(set)
    for row in records:
        apps[Ref("function", row["path"], row["handler"])].add((row["mount_path"], row["application"]))
    writes = defaultdict(list)
    for tree in resolver.modules.values():
        if tree is None:
            continue
        for node in ast.walk(tree):
            if (isinstance(node, ast.Attribute) and isinstance(node.ctx, (ast.Store, ast.Del))
                    and isinstance(node.value, ast.Attribute) and node.value.attr == "state"):
                writes[node.attr].append(node)
    for ref, roots in apps.items():
        if len(roots) != 1 or ref not in resolver.functions:
            continue
        root = next(iter(roots))
        if not services.get(root):
            continue
        fn = resolver.functions[ref]
        scope = Scope(fn.body, fn.args)
        for arg in fn.args.args + fn.args.kwonlyargs:
            annotation = arg.annotation
            if not isinstance(annotation, ast.Name) or scope.names[arg.arg] != 1:
                continue
            binding = resolver.scopes[ref.path].entries.get(annotation.id)
            if (not binding or not isinstance(binding.node, ast.ImportFrom) or binding.node.module != "fastapi"
                    or binding.alias.name != "Request" or binding.type_only or binding.node.level):
                continue
            for call in call_nodes(fn.body):
                method = call.func
                if not isinstance(method, ast.Attribute) or not isinstance(method.value, ast.Attribute):
                    continue
                field = method.value
                service = services[root].get(field.attr)
                if not service or not attribute_of(field.value, arg.arg, "app", "state"):
                    continue
                owner, assignment = service
                if writes[field.attr] != [assignment]:
                    continue
                target = resolver.method(owner, method.attr)
                resolver.add_edge(resolver.nodes.get(ref), resolver.nodes.get(target), RelationshipType.CALLS,
                                  call, ref.path, "fastapi_lifespan_state")


def python_routes(resolver: PythonResolver):
    modules = resolver.modules
    routers, mounts, routes = {}, defaultdict(list), defaultdict(list)
    unresolved = set()
    services = {}

    def router_key(path, expression):
        if isinstance(expression, ast.Attribute) and isinstance(expression.value, ast.Name):
            module = resolver.resolve_name(path, expression.value.id)
            if module and module.kind == "module":
                return module.path, expression.attr
        if not isinstance(expression, ast.Name):
            return None
        binding = resolver.scopes[path].entries.get(expression.id)
        if not binding or binding.type_only:
            return None
        if isinstance(binding.node, ast.ImportFrom):
            module = resolver.module_ref(resolver.import_base(path, binding.node))
            if module:
                return module.path, binding.alias.name
        return path, expression.id

    for path, scope in resolver.scopes.items():
        for name, binding in scope.entries.items():
            statement = binding.node
            if not isinstance(statement, (ast.Assign, ast.AnnAssign)) or not isinstance(statement.value, ast.Call):
                continue
            call = statement.value
            kind = constructor(scope, call)
            if kind in {"FastAPI", "APIRouter"}:
                routers[path, name] = (kind, "" if kind == "FastAPI" else prefix(call))

    def factory_mounts(path, scope, name, factory, invocation):
        # Only a direct module assignment to a locally defined sync factory.
        if factory.decorator_list or factory.lineno >= invocation.lineno or len(factory.body) < 2:
            return
        last = factory.body[-1]
        if not isinstance(last, ast.Return) or not isinstance(last.value, ast.Name):
            return
        local = Scope(factory.body, factory.args)
        app = last.value.id
        binding = local.entries.get(app)
        if not binding or "*" in local.names or "*" in scope.names:
            return
        # Local state assignments are common. Replacing the router or mount method
        # invalidates the registration, while app.state.* leaves it intact.
        pending_nodes = list(factory.body)
        while pending_nodes:
            node = pending_nodes.pop()
            if isinstance(node, (*FUNCTIONS, ast.ClassDef)):
                continue
            pending_nodes.extend(ast.iter_child_nodes(node))
            if isinstance(node, (ast.Yield, ast.YieldFrom)) or (isinstance(node, ast.Return) and node is not last):
                return
            if isinstance(node, ast.Attribute) and isinstance(node.ctx, (ast.Store, ast.Del)):
                if isinstance(node.value, ast.Name) and node.value.id == app and node.attr != "state":
                    return
        assignment = binding.node
        if not isinstance(assignment, (ast.Assign, ast.AnnAssign)) or not isinstance(assignment.value, ast.Call):
            return
        call = assignment.value
        symbol = call.func.value if isinstance(call.func, ast.Attribute) else call.func
        if not isinstance(symbol, ast.Name) or symbol.id in local.names or constructor(scope, call) != "FastAPI":
            return
        routers[path, name] = ("FastAPI", "")
        services[path, name] = lifespan_services(resolver, path, factory, call)
        for stmt in factory.body:
            if not isinstance(stmt, ast.Expr) or not isinstance(stmt.value, ast.Call):
                continue
            mount = stmt.value
            method = mount.func
            if not (isinstance(method, ast.Attribute) and method.attr == "include_router"
                    and isinstance(method.value, ast.Name) and method.value.id == app):
                continue
            arg = mount.args[0] if mount.args else next((kw.value for kw in mount.keywords if kw.arg == "router"), None)
            base = arg.value if isinstance(arg, ast.Attribute) else arg
            child = router_key(path, arg)
            if (not isinstance(base, ast.Name) or base.id in local.names or base.id in local.mutated
                    or child not in routers or prefix(mount) is None or stmt.lineno <= assignment.lineno
                    or scope.entries[base.id].node.lineno >= invocation.lineno):
                unresolved.add(path)
                continue
            # Factory execution occurs at the call site, after any earlier module registrations.
            mounts[path, name].append((child, prefix(mount), path, stmt.lineno, invocation.lineno))

    for path, scope in resolver.scopes.items():
        for name, binding in scope.entries.items():
            stmt = binding.node
            if isinstance(stmt, (ast.Assign, ast.AnnAssign)) and isinstance(stmt.value, ast.Call):
                func = stmt.value.func
                target = scope.entries.get(func.id) if isinstance(func, ast.Name) else None
                if target and isinstance(target.node, ast.FunctionDef):
                    factory_mounts(path, scope, name, target.node, stmt)

    for path, scope in resolver.scopes.items():
        for statement in modules[path].body:
            if isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call):
                call = statement.value
                if isinstance(call.func, ast.Attribute) and call.func.attr == "include_router":
                    parent = router_key(path, call.func.value)
                    arg = call.args[0] if call.args else next((kw.value for kw in call.keywords if kw.arg == "router"), None)
                    child = router_key(path, arg)
                    if parent in routers and child in routers and prefix(call) is not None:
                        mounts[parent].append((child, prefix(call), path, call.lineno, call.lineno))
                    else:
                        unresolved.add(path)
            if not isinstance(statement, FUNCTIONS):
                continue
            for call in statement.decorator_list:
                if not isinstance(call, ast.Call) or not isinstance(call.func, ast.Attribute):
                    continue
                owner = router_key(path, call.func.value)
                if owner not in routers:
                    continue
                method = call.func.attr.upper()
                methods = [method] if method in VERBS else []
                if call.func.attr == "api_route":
                    values = next((kw.value for kw in call.keywords if kw.arg == "methods"), None)
                    methods = ["GET"] if values is None else (
                        [literal(v) for v in values.elts] if isinstance(values, (ast.List, ast.Tuple, ast.Set)) else [])
                route = literal(call.args[0]) if call.args else next((literal(kw.value) for kw in call.keywords if kw.arg == "path"), None)
                if (not methods or not route or not route.startswith("/") or statement.name not in scope.entries
                        or any(kw.arg is None for kw in call.keywords)):
                    unresolved.add(path)
                    continue
                for verb in methods:
                    if verb and verb.upper() in VERBS:
                        routes[owner].append((verb.upper(), route, statement.name, call.lineno, call.end_lineno))
                    else:
                        unresolved.add(path)

    records = []
    pending = deque((router, "", (), (), router) for router, (kind, _) in routers.items() if kind == "FastAPI")
    reached = set()
    # Bound fan-out from repeated mounts independently of the parser timeout.
    visited = set()
    while pending:
        router, prefix_path, ancestors, evidence, root = pending.popleft()
        path, name = router
        if len(ancestors) >= 64 or router in ancestors or routers[router][1] is None:
            unresolved.add(path)
            continue
        key = (root, router, prefix_path, evidence)
        if key in visited:
            continue
        visited.add(key)
        reached.add(router)
        full_prefix = prefix_path + routers[router][1]
        if len(full_prefix) > 500:
            unresolved.add(path)
            continue

        # FastAPI copies the child routes present when include_router runs.
        def registered_late(source, registration):
            return any(source == file and registration >= executed for file, _, executed in evidence)

        for method, suffix, handler, start, end in routes[router]:
            if registered_late(path, start):
                continue
            if len(records) >= 5000:
                unresolved.update(key[0] for key in routers)
                return records, unresolved
            records.append(dict(framework="FastAPI", method=method, route_path=full_prefix + suffix,
                                path=path, handler=handler, line_start=start, line_end=end,
                                mount_path=root[0], application=root[1],
                                mount_lines=[f"{file}:{line}" for file, line, _ in evidence]))
        for child, mount, file, line, executed in mounts[router]:
            if registered_late(file, executed):
                continue
            if len(visited) + len(pending) >= 5000:
                unresolved.add(path)
                break
            pending.append((child, full_prefix + mount, (*ancestors, router), (*evidence, (file, line, executed)), root))
    unresolved.update(path for path, name in routes.keys() - reached)
    if any(services.values()):
        request_state_calls(resolver, records, services)
    return records, unresolved


def route_records(resolver, javascript):
    records, unresolved = python_routes(resolver)
    for path, record in javascript.items():
        for route in record.get("routes", []):
            records.append({**route, "path": path, "mount_path": path})
        if record.get("routes_partial"):
            unresolved.add(path)
    return {"records": records, "partial": sorted(unresolved)}


def endpoint_artifacts(project_id, inventory, nodes, edges):
    by_ref = {node.properties.get("reference"): node for node in nodes if node.type in {"FILE", "FUNCTION"}}
    owners = defaultdict(set)
    for edge in edges:
        if edge.type == "CONTAINS":
            owners[edge.target].add(edge.source)
    components = {node.id for node in nodes if node.type in {"COMPONENT", "SERVICE"}}
    endpoints, links = {}, {}
    partial = set(inventory["partial"])
    for record in inventory["records"]:
        path = record["path"]
        reference = f"{path}::{record['handler']}"
        handler = by_ref.get(reference)
        if not handler or handler.type != "FUNCTION":
            partial.add(path)
            continue
        name = f"{record['method']} {record['route_path']}"
        if len(name) > 500 or any(0xD800 <= ord(char) <= 0xDFFF for char in name):
            partial.add(path)
            continue
        identity = f"{record['mount_path']}::{record['application']}::{name}"
        key = make_node_id(project_id, "API_ENDPOINT", identity)
        if key in endpoints:
            if endpoints[key].properties["handler_reference"] != reference:
                endpoints[key].properties["resolution"] = "ambiguous"
                partial.add(path)
            continue
        evidence = {"path": path, "line_start": record["line_start"], "line_end": record["line_end"],
                    "provenance": "static_analysis", "mount_path": record["mount_path"],
                    "mount_lines": record.get("mount_lines", [])}
        props = {**record, "reference": identity, "handler_reference": reference,
                 "resolution": "static", "revision_fingerprint": fingerprint("api_route_v1", reference + "\n" + name)}
        endpoints[key] = Node(id=key, type="API_ENDPOINT", name=name, properties=props)
        links[key] = [Relationship(source=key, type="DEPENDS_ON", target=handler.id, properties=evidence)]
        for file_path in {path, record["mount_path"]}:
            file = by_ref.get(file_path)
            if file:
                for component in sorted(owners[file.id] & components):
                    if not any(edge.source == component for edge in links[key]):
                        links[key].append(Relationship(source=component, type="EXPOSES", target=key, properties=evidence))
    for path in partial:
        if path in by_ref:
            by_ref[path].properties["endpoint_extraction"] = "partial"
    resolved = [node for node in endpoints.values() if node.properties["resolution"] == "static"]
    return resolved, [edge for node in resolved for edge in links[node.id]]
