"""Build test source entities and direct Python reference evidence."""

import ast
from collections import defaultdict
from pathlib import Path

from backend.app.models import Node, Relationship, make_node_id


def _calls(statement):
    pending = [statement]
    while pending:
        node = pending.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            continue
        if isinstance(node, ast.Call):
            yield node
        pending.extend(reversed(list(ast.iter_child_nodes(node))))


def test_artifacts(project_id, root: Path, report, code_nodes):
    nodes, edges = [], []
    symbols = defaultdict(list)
    for node in code_nodes:
        if node.properties.get("path", "").startswith("tests/"):
            continue
        reference = node.properties.get("reference")
        if reference:
            symbols[reference].append(node.id)
    for file in report["files"]:
        path = file["path"]
        file_id = make_node_id(project_id, "TEST_FILE", path)
        nodes.append(Node(id=file_id, type="TEST_FILE", name=path, properties={
            **{key: value for key, value in file.items() if key not in {"cases", "classes"}},
            "framework": "pytest",
        }))
        edges.append(Relationship(source=project_id, target=file_id, type="CONTAINS"))
        classes = {}
        for cls in file["classes"]:
            cls_id = make_node_id(project_id, "TEST_CLASS", path + "::" + cls["qualified_name"])
            classes[cls["qualified_name"]] = cls_id
            nodes.append(Node(id=cls_id, type="TEST_CLASS", name=cls["qualified_name"], properties={**cls, "path": path}))
            edges.append(Relationship(source=file_id, target=cls_id, type="CONTAINS"))
        if file["status"] != "parsed":
            continue
        module = ast.parse((root / path).read_bytes())
        imports = defaultdict(list)
        for statement in module.body:
            if isinstance(statement, ast.ImportFrom) and statement.module and statement.level == 0:
                for alias in statement.names:
                    imports[alias.asname or alias.name].append(statement.module.replace(".", "/") + ".py::" + alias.name)
        shadowed = {node.id for statement in module.body for node in ast.walk(statement)
                    if isinstance(statement, (ast.Assign, ast.AnnAssign))
                    and isinstance(node, ast.Name) and isinstance(node.ctx, ast.Store)}
        shadowed.update(node.name for node in module.body if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)))
        for name in shadowed:
            imports.pop(name, None)
        definitions = {node.lineno: node for node in ast.walk(module) if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))}
        for case in file["cases"]:
            case_id = make_node_id(project_id, "TEST_CASE", path + "::" + case["qualified_name"])
            definition = definitions[case["line_start"]]
            nodes.append(Node(id=case_id, type="TEST_CASE", name=case["qualified_name"], properties={
                **case, "path": path, "framework": "pytest", "content_sha256": file["content_sha256"],
                "assertion_lines": [node.lineno for node in ast.walk(definition) if isinstance(node, ast.Assert)],
            }))
            owner = classes.get(case["qualified_name"].rsplit(".", 1)[0], file_id)
            edges.append(Relationship(source=owner, target=case_id, type="CONTAINS"))
            bindings = {}
            mapped = set()
            local_imports = dict(imports)
            parameters = definition.args.posonlyargs + definition.args.args + definition.args.kwonlyargs
            local_names = {arg.arg for arg in parameters} | {
                node.id for node in ast.walk(definition)
                if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del))
            }
            for name in local_names:
                local_imports.pop(name, None)
            for statement in definition.body:
                for call in _calls(statement):
                    if not isinstance(call, ast.Call):
                        continue
                    reference = None
                    if isinstance(call.func, ast.Name) and len(local_imports.get(call.func.id, [])) == 1:
                        reference = local_imports[call.func.id][0]
                    elif isinstance(call.func, ast.Attribute) and isinstance(call.func.value, ast.Name):
                        receiver = bindings.get(call.func.value.id)
                        if receiver:
                            reference = receiver + "." + call.func.attr
                    targets = symbols.get(reference, [])
                    if len(targets) == 1 and targets[0] not in mapped:
                        mapped.add(targets[0])
                        edges.append(Relationship(source=targets[0], target=case_id, type="TESTED_BY", properties={
                            "path": path, "line_start": call.lineno, "line_end": call.end_lineno,
                            "provenance": "static_reference", "content_sha256": file["content_sha256"],
                        }))
                assigned = {node.id for node in ast.walk(statement)
                            if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del))}
                for name in assigned:
                    bindings.pop(name, None)
                if isinstance(statement, ast.Assign):
                    for target in statement.targets:
                        if isinstance(target, ast.Name):
                            bindings.pop(target.id, None)
                            value = statement.value
                            if isinstance(value, ast.Call) and isinstance(value.func, ast.Name) and len(local_imports.get(value.func.id, [])) == 1:
                                bindings[target.id] = local_imports[value.func.id][0]
    return nodes, edges
