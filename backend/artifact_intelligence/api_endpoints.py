"""Static HTTP registrations. Never import or evaluate analyzed applications."""

import ast
from collections import defaultdict, deque

from backend.app.models import Node, Relationship, make_node_id
from .python_evidence import PythonResolver, FUNCTIONS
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


def python_routes(resolver: PythonResolver):
    modules = resolver.modules
    routers, mounts, routes = {}, defaultdict(list), defaultdict(list)
    unresolved = set()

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
            if not isinstance(call.func, (ast.Name, ast.Attribute)):
                continue
            root = call.func if isinstance(call.func, ast.Name) else call.func.value
            if not isinstance(root, ast.Name):
                continue
            imported = scope.entries.get(root.id)
            if not imported or imported.type_only or imported.node.lineno >= statement.lineno:
                continue
            if isinstance(call.func, ast.Name) and isinstance(imported.node, ast.ImportFrom) and (
                    imported.node.module == "fastapi" and not imported.node.level):
                kind = imported.alias.name
            elif isinstance(call.func, ast.Attribute) and isinstance(imported.node, ast.Import) and imported.alias.name == "fastapi":
                kind = call.func.attr
            else:
                continue
            if kind in {"FastAPI", "APIRouter"}:
                routers[path, name] = (kind, "" if kind == "FastAPI" else prefix(call))

    for path, scope in resolver.scopes.items():
        for statement in modules[path].body:
            if isinstance(statement, ast.Expr) and isinstance(statement.value, ast.Call):
                call = statement.value
                if isinstance(call.func, ast.Attribute) and call.func.attr == "include_router":
                    parent = router_key(path, call.func.value)
                    arg = call.args[0] if call.args else next((kw.value for kw in call.keywords if kw.arg == "router"), None)
                    child = router_key(path, arg)
                    if parent in routers and child in routers and prefix(call) is not None:
                        mounts[parent].append((child, prefix(call), path, call.lineno))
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
            return any(source == file and registration >= line for file, line in evidence)

        for method, suffix, handler, start, end in routes[router]:
            if registered_late(path, start):
                continue
            if len(records) >= 5000:
                unresolved.update(key[0] for key in routers)
                return records, unresolved
            records.append(dict(framework="FastAPI", method=method, route_path=full_prefix + suffix,
                                path=path, handler=handler, line_start=start, line_end=end,
                                mount_path=root[0], application=root[1],
                                mount_lines=[f"{file}:{line}" for file, line in evidence]))
        for child, mount, file, line in mounts[router]:
            if registered_late(file, line):
                continue
            if len(visited) + len(pending) >= 5000:
                unresolved.add(path)
                break
            pending.append((child, full_prefix + mount, (*ancestors, router), (*evidence, (file, line)), root))
    unresolved.update(path for path, name in routes.keys() - reached)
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
