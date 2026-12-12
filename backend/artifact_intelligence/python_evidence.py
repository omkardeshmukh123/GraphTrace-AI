"""Source locations and statically typed receiver calls for Python code entities."""

import ast
from collections import Counter, defaultdict
from pathlib import Path

from .models import Entity, EntityType, Relationship, RelationshipType

Function = ast.FunctionDef | ast.AsyncFunctionDef


def _unique_definitions(body, kind):
    definitions = [node for node in body if isinstance(node, kind)]
    counts = Counter(node.name for node in definitions)
    return {node.name: node for node in definitions if counts[node.name] == 1}


def _qualified_imports(module):
    imports = defaultdict(list)
    for statement in module.body:
        statements = (
            statement.body
            if isinstance(statement, ast.If)
            and isinstance(statement.test, ast.Name)
            and statement.test.id == "TYPE_CHECKING"
            else [statement]
        )
        for item in statements:
            if isinstance(item, ast.ImportFrom) and item.level == 0 and item.module:
                path = item.module.replace(".", "/") + ".py"
                for alias in item.names:
                    imports[alias.asname or alias.name].append((path, alias.name))
    return imports


def _self_attribute(node):
    if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == "self":
        return node.attr
    return None


def _instance_methods(class_node):
    return {name: method for name, method in _unique_definitions(class_node.body, Function).items()
            if (positional := method.args.posonlyargs + method.args.args)
            and positional[0].arg == "self" and not method.decorator_list}


def _receiver_types(class_node, constructor):
    if constructor is None:
        return {}
    args = constructor.args
    annotations = {param.arg: param.annotation for param in args.posonlyargs + args.args + args.kwonlyargs}
    rebound = {
        node.id for node in ast.walk(constructor)
        if isinstance(node, ast.Name) and isinstance(node.ctx, (ast.Store, ast.Del))
    }
    if "self" in rebound:
        return {}
    writes = Counter(
        _self_attribute(node)
        for node in ast.walk(class_node)
        if isinstance(node, ast.Attribute) and isinstance(node.ctx, (ast.Store, ast.Del))
    )
    receivers = {}
    for statement in constructor.body:
        if not isinstance(statement, ast.Assign) or len(statement.targets) != 1:
            continue
        field = _self_attribute(statement.targets[0])
        if field is None or writes[field] != 1 or not isinstance(statement.value, ast.Name):
            continue
        parameter = statement.value.id
        if parameter in rebound:
            continue
        annotation = annotations.get(parameter)
        if isinstance(annotation, ast.Name):
            receivers[field] = annotation.id
        elif isinstance(annotation, ast.Constant) and isinstance(annotation.value, str):
            receivers[field] = annotation.value
    return receivers


def _method_calls(method):
    pending = list(reversed(method.body))
    calls = []
    while pending:
        node = pending.pop()
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef, ast.Lambda)):
            continue
        if isinstance(node, ast.Name) and node.id == "self" and isinstance(node.ctx, (ast.Store, ast.Del)):
            return []
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            field = _self_attribute(node.func.value)
            if field is not None:
                calls.append((node, field, node.func.attr))
        pending.extend(reversed(list(ast.iter_child_nodes(node))))
    return calls


def python_source_evidence(code_files: list[Path], root: Path, entities: list[Entity]) -> list[Relationship]:
    nodes = {
        (Path(entity.properties["file_path"]).as_posix(), entity.type,
         entity.properties.get("parent_class", ""), entity.name): entity
        for entity in entities
        if entity.type in (EntityType.CLASS, EntityType.FUNCTION)
        and entity.properties.get("language") == "Python"
    }
    modules = {}
    methods = {}

    def record_location(path, kind, parent, name, definition):
        entity = nodes.get((path, kind, parent, name))
        if entity is not None:
            entity.properties.update(line_start=definition.lineno, line_end=definition.end_lineno)
        return entity

    for file in code_files:
        if file.suffix.lower() != ".py":
            continue
        try:
            module = ast.parse(file.read_bytes())
        except (OSError, SyntaxError, ValueError, RecursionError):
            continue
        path = file.relative_to(root).as_posix()
        classes = _unique_definitions(module.body, ast.ClassDef)
        modules[path] = (module, classes)
        for name, definition in _unique_definitions(module.body, Function).items():
            record_location(path, EntityType.FUNCTION, "", name, definition)
        for name, definition in classes.items():
            record_location(path, EntityType.CLASS, "", name, definition)
            for method_name, method in _unique_definitions(definition.body, Function).items():
                entity = record_location(path, EntityType.FUNCTION, name, method_name, method)
                if entity is not None and not method.decorator_list:
                    methods[path, name, method_name] = entity

    relationships = {}
    for path, (module, classes) in modules.items():
        imports = _qualified_imports(module)
        for class_name, class_node in classes.items():
            instance_methods = _instance_methods(class_node)
            receiver_types = _receiver_types(class_node, instance_methods.get("__init__"))
            if not receiver_types:
                continue
            for method_name, method in instance_methods.items():
                source = methods.get((path, class_name, method_name))
                if source is None:
                    continue
                for call, field, target_name in _method_calls(method):
                    annotation = receiver_types.get(field)
                    owners = list(imports.get(annotation, ()))
                    if annotation in classes:
                        owners.append((path, annotation))
                    if len(owners) != 1:
                        continue
                    target = methods.get((*owners[0], target_name))
                    if target is None or source.id == target.id:
                        continue
                    key = (source.id, target.id)
                    if key in relationships:
                        continue
                    relationships[key] = Relationship(
                        source=source.id,
                        target=target.id,
                        type=RelationshipType.CALLS,
                        properties={
                            "path": path,
                            "line_start": call.lineno,
                            "line_end": call.end_lineno,
                            "provenance": "static_analysis",
                            "resolution": "annotated_receiver",
                        },
                    )
    return list(relationships.values())
