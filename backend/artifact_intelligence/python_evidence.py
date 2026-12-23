"""Conservative, repository-local Python AST declaration and dependency evidence."""

import ast
from collections import Counter, defaultdict
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from .models import Entity, EntityType, Relationship, RelationshipType

FUNCTIONS = (ast.FunctionDef, ast.AsyncFunctionDef)
DEFINITIONS = (*FUNCTIONS, ast.ClassDef)


def read_python_modules(files: list[Path], root: Path):
    modules = {}
    for file in files:
        if file.suffix.lower() != ".py":
            continue
        path = file.relative_to(root).as_posix()
        try:
            modules[path] = ast.parse(file.read_bytes(), type_comments=True)
        except (OSError, SyntaxError, ValueError, RecursionError):
            modules[path] = None
    return modules


def unique_definitions(body):
    definitions = [node for node in body if isinstance(node, DEFINITIONS)]
    counts = Counter(node.name for node in definitions)
    return {node.name: node for node in definitions if counts[node.name] == 1}


def python_structure(module):
    if module is None:
        return "parse_error", []
    symbols = []
    status = "parsed"

    def collect(body, parent=None):
        nonlocal status
        definitions = unique_definitions(body)
        if len(definitions) != sum(isinstance(node, DEFINITIONS) for node in body):
            status = "partial"
        for name, node in definitions.items():
            if isinstance(node, ast.ClassDef) and parent is not None:
                status = "partial"
                continue
            symbols.append({"type": "class" if isinstance(node, ast.ClassDef) else "function",
                            "name": name, "parent": parent, "line_start": node.lineno,
                            "line_end": node.end_lineno})
            if isinstance(node, ast.ClassDef):
                collect(node.body, name)

    collect(module.body)
    return status, symbols


def bindings(node):
    if isinstance(node, DEFINITIONS):
        yield node.name, None
    elif isinstance(node, (ast.Import, ast.ImportFrom)):
        for alias in node.names:
            yield alias.asname or (alias.name.split(".")[0] if isinstance(node, ast.Import) else alias.name), alias
    elif isinstance(node, (ast.Assign, ast.AnnAssign)):
        targets = node.targets if isinstance(node, ast.Assign) else [node.target]
        if len(targets) == 1 and isinstance(targets[0], ast.Name):
            yield targets[0].id, None


class BindingScanner(ast.NodeVisitor):
    """Collect lexical writes without entering nested function/class scopes."""

    def __init__(self):
        self.counts = Counter()
        self.mutated = set()

    def visit_FunctionDef(self, node):
        self.counts[node.name] += 1
        # Defaults, decorators and annotations are evaluated in the enclosing
        # scope, so a binding created there can invalidate an outer name.
        for expression in [*node.decorator_list, *node.args.defaults, *node.args.kw_defaults,
                           *(arg.annotation for arg in parameters(node.args)), node.returns]:
            if expression is not None:
                self.visit(expression)

    visit_AsyncFunctionDef = visit_FunctionDef

    def visit_ClassDef(self, node):
        self.counts[node.name] += 1
        for expression in [*node.decorator_list, *node.bases, *(keyword.value for keyword in node.keywords)]:
            self.visit(expression)

    def visit_Lambda(self, node):
        pass

    def visit_Import(self, node):
        self.counts.update(name for name, _ in bindings(node))

    visit_ImportFrom = visit_Import

    def visit_Name(self, node):
        if isinstance(node.ctx, (ast.Store, ast.Del)):
            self.counts[node.id] += 1

    def visit_Attribute(self, node):
        if isinstance(node.ctx, (ast.Store, ast.Del)):
            root = node.value
            while isinstance(root, (ast.Attribute, ast.Subscript)):
                root = root.value
            if isinstance(root, ast.Name):
                self.mutated.add(root.id)
        self.generic_visit(node)

    def visit_ExceptHandler(self, node):
        if node.name:
            self.counts[node.name] += 1
        self.generic_visit(node)

    def visit_MatchAs(self, node):
        if node.name:
            self.counts[node.name] += 1
        self.generic_visit(node)

    visit_MatchStar = visit_MatchAs

    def visit_MatchMapping(self, node):
        if node.rest:
            self.counts[node.rest] += 1
        self.generic_visit(node)

    def visit_Global(self, node):
        self.counts.update(node.names)

    visit_Nonlocal = visit_Global


@dataclass(frozen=True)
class Binding:
    node: ast.AST
    alias: ast.alias | None = None
    type_only: bool = False


def parameters(args):
    return [*args.posonlyargs, *args.args, *args.kwonlyargs,
            *([args.vararg] if args.vararg else []), *([args.kwarg] if args.kwarg else [])]


class Scope:
    def __init__(self, body, args=None, *, module=False):
        self.module = module
        scanner = BindingScanner()
        for statement in body:
            scanner.visit(statement)
        if args:
            scanner.counts.update(arg.arg for arg in parameters(args))
        self.names = scanner.counts
        self.mutated = scanner.mutated
        self.receiver_name = None
        self.receiver_kind = None
        self.entries = {}
        for statement in body:
            type_only = (module and isinstance(statement, ast.If) and
                         isinstance(statement.test, ast.Name) and statement.test.id == "TYPE_CHECKING")
            candidates = statement.body if type_only else [statement]
            for candidate in candidates:
                if type_only and not isinstance(candidate, (ast.Import, ast.ImportFrom)):
                    continue
                for name, alias in bindings(candidate):
                    if self.names[name] == 1:
                        self.entries[name] = Binding(candidate, alias, type_only)
        if args:
            for arg in parameters(args):
                if self.names[arg.arg] == 1:
                    self.entries[arg.arg] = Binding(arg)


@dataclass(frozen=True)
class Ref:
    kind: str
    path: str
    name: str = ""
    parent: str = ""
    resolution: str = "python_symbol"

    def owner(self):
        return Ref("class", self.path, self.name)


def position(node):
    return node.lineno, node.col_offset


def _self_attribute(node, receiver):
    if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name) and node.value.id == receiver:
        return node.attr
    return None


def _receiver_types(class_node, constructor):
    """Only retain singly assigned fields from unrebound typed constructor arguments."""
    if constructor is None:
        return {}
    positional = constructor.args.posonlyargs + constructor.args.args
    if not positional:
        return {}
    receiver = positional[0].arg
    annotations = {param.arg: param.annotation for param in parameters(constructor.args)}
    scanner = BindingScanner()
    for statement in constructor.body:
        scanner.visit(statement)
    if scanner.counts[receiver]:
        return {}
    writes = Counter()
    for method in class_node.body:
        if not isinstance(method, FUNCTIONS) or method.decorator_list:
            continue
        args = method.args.posonlyargs + method.args.args
        if args:
            writes.update(_self_attribute(node, args[0].arg) for node in ast.walk(method)
                          if isinstance(node, ast.Attribute) and isinstance(node.ctx, (ast.Store, ast.Del)))
    receivers = {}
    for statement in constructor.body:
        if not isinstance(statement, ast.Assign) or len(statement.targets) != 1:
            continue
        field = _self_attribute(statement.targets[0], receiver)
        if field is None or writes[field] != 1:
            continue
        if isinstance(statement.value, ast.Name) and not scanner.counts[statement.value.id]:
            annotation = annotations.get(statement.value.id)
            if annotation is not None:
                receivers[field] = (annotation, True, statement)
        elif isinstance(statement.value, ast.Call):
            receivers[field] = (statement.value, False, statement)
    return receivers


def call_nodes(body):
    pending = list(reversed(body))
    while pending:
        node = pending.pop()
        if isinstance(node, (*DEFINITIONS, ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp)):
            continue
        if isinstance(node, ast.Call):
            yield node
        pending.extend(reversed(list(ast.iter_child_nodes(node))))


class PythonResolver:
    def __init__(self, modules, entities):
        self.modules = modules
        self.module_names = defaultdict(set)
        self.scopes = {}
        self.classes = {}
        self.functions = {}
        self.class_scopes = {}
        self.files = {}
        self.nodes = {}
        self.edges = {}
        self.incomplete = set()
        self.resolving = set()
        self.hierarchies = {}
        self.hierarchy_in_progress = set()
        self.fields = {}
        self.instance_writes = defaultdict(set)
        for path, tree in modules.items():
            parts = list(PurePosixPath(path).with_suffix("").parts)
            if parts[-1] == "__init__":
                parts.pop()
            if parts:
                self.module_names[".".join(parts)].add(path)
                if parts[0] == "src" and len(parts) > 1 and "src/__init__.py" not in modules:
                    self.module_names[".".join(parts[1:])].add(path)
            if tree is None:
                self.incomplete.add(path)
                continue
            scope = self.scopes[path] = Scope(tree.body, module=True)
            # A global declaration can permit mutation from another scope.
            for node in ast.walk(tree):
                if isinstance(node, ast.Global):
                    for name in node.names:
                        scope.entries.pop(name, None)
                        scope.names[name] += 1
            for name, node in unique_definitions(tree.body).items():
                if isinstance(node, ast.ClassDef):
                    owner = Ref("class", path, name)
                    self.classes[owner] = node
                    self.class_scopes[owner] = Scope(node.body)
                    for method in node.body:
                        if isinstance(method, FUNCTIONS) and not method.decorator_list:
                            positional = method.args.posonlyargs + method.args.args
                            if positional:
                                self.instance_writes[owner].update(child.attr for child in ast.walk(method)
                                    if isinstance(child, ast.Attribute) and isinstance(child.ctx, (ast.Store, ast.Del))
                                    and isinstance(child.value, ast.Name) and child.value.id == positional[0].arg)
                    for method_name, method in unique_definitions(node.body).items():
                        if isinstance(method, FUNCTIONS):
                            self.functions[Ref("function", path, method_name, name)] = method
                else:
                    self.functions[Ref("function", path, name)] = node
        for entity in entities:
            if entity.properties.get("language") != "Python":
                continue
            props = entity.properties
            if entity.type == EntityType.FILE:
                self.files[Path(props["relative_path"]).as_posix()] = entity
            elif entity.type in {EntityType.FUNCTION, EntityType.CLASS}:
                ref = Ref("class" if entity.type == EntityType.CLASS else "function",
                          Path(props["file_path"]).as_posix(), entity.name, props.get("parent_class", ""))
                self.nodes[ref] = entity

    def module_ref(self, name):
        paths = self.module_names.get(name, ())
        return Ref("module", next(iter(paths))) if len(paths) == 1 else None

    def import_base(self, path, node):
        if not node.level:
            return node.module or ""
        package = list(PurePosixPath(path).parent.parts)
        if node.level > len(package):
            return None
        prefix = package[:len(package) - node.level + 1]
        return ".".join([*prefix, *([node.module] if node.module else [])])

    def imported(self, path, node, alias, *, annotation=False):
        if isinstance(node, ast.Import):
            module = self.module_ref(alias.name)
            if not module:
                return None
            if not alias.asname and "." in alias.name:
                return Ref("namespace", alias.name, alias.name.split(".")[0])
            return module
        base = self.import_base(path, node)
        if base is None or alias.name == "*":
            return None
        module = self.module_ref(base)
        if module:
            scope = self.scopes.get(module.path)
            if scope is None:
                return None
            if alias.name in scope.names or "*" in scope.names:
                binding = scope.entries.get(alias.name)
                # `from . import child` inside the package's own __init__
                # establishes the child binding rather than importing itself.
                if not (module.path == path and binding and binding.node is node and binding.alias is alias):
                    return self.resolve_name(module.path, alias.name, annotation=annotation)
            if PurePosixPath(module.path).name != "__init__.py":
                return None
        elif len(self.module_names.get(base, ())) > 1:
            return None
        return self.module_ref(f"{base}.{alias.name}".strip("."))

    def resolve_name(self, path, name, scope=None, line=None, owner=None, *, annotation=False):
        local = scope if scope is not None and (name in scope.names or "*" in scope.names) else None
        selected = local or self.scopes.get(path)
        if selected is None or "*" in selected.names or name in selected.mutated or (scope and name in scope.mutated):
            return None
        binding = selected.entries.get(name)
        if not binding or (binding.type_only and not annotation):
            return None
        node = binding.node
        if line is not None and (local or scope is None) and position(node) >= line and not isinstance(node, ast.arg):
            return None
        key = (id(selected), name)
        if key in self.resolving:
            return None
        self.resolving.add(key)
        try:
            if isinstance(node, ast.arg):
                if owner and local and name == local.receiver_name and local.receiver_kind == "instance":
                    return Ref("instance", owner.path, owner.name, resolution="self_receiver")
                if owner and local and name == local.receiver_name and local.receiver_kind == "class":
                    return owner
                target = self.annotation(path, node.annotation)
                return Ref("instance", target.path, target.name, resolution="annotated_receiver") if target else None
            if isinstance(node, ast.ClassDef):
                return Ref("class", path, name) if selected.module and not node.decorator_list else None
            if isinstance(node, FUNCTIONS):
                return Ref("function", path, name) if selected.module and not node.decorator_list else None
            if isinstance(node, (ast.Import, ast.ImportFrom)):
                return self.imported(path, node, binding.alias, annotation=annotation)
            if isinstance(node, (ast.Assign, ast.AnnAssign)) and node.value is not None:
                return self.resolve_expr(path, node.value, local, position(node), owner, annotation=annotation)
        finally:
            self.resolving.remove(key)
        return None

    def annotation(self, path, node):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            try:
                node = ast.parse(node.value, mode="eval").body
            except (SyntaxError, ValueError, RecursionError):
                return None
        target = self.resolve_expr(path, node, annotation=True)
        return target if target and target.kind == "class" else None

    def resolve_expr(self, path, expression, scope=None, line=None, owner=None, *, annotation=False):
        if isinstance(expression, ast.Name):
            return self.resolve_name(path, expression.id, scope, line, owner, annotation=annotation)
        if isinstance(expression, ast.Call):
            if (owner and scope and scope.receiver_name and isinstance(expression.func, ast.Name) and expression.func.id == "super" and
                    not expression.args and not expression.keywords and
                    "super" not in self.scopes[path].names and (scope is None or "super" not in scope.names)):
                hierarchy = self.hierarchy(owner)
                if hierarchy and len(hierarchy) > 1:
                    return Ref("super", owner.path, owner.name, resolution="super_receiver")
            target = self.resolve_expr(path, expression.func, scope, line, owner, annotation=annotation)
            if target and target.kind == "class":
                return Ref("instance", target.path, target.name, resolution="constructed_receiver")
            return None
        if not isinstance(expression, ast.Attribute):
            return None
        base = self.resolve_expr(path, expression.value, scope, line, owner, annotation=annotation)
        if base is None:
            return None
        if base.kind == "namespace":
            prefix = f"{base.name}.{expression.attr}"
            if prefix == base.path:
                return self.module_ref(prefix)
            if base.path.startswith(prefix + "."):
                return Ref("namespace", base.path, prefix)
        if base.kind == "module":
            return self.resolve_name(base.path, expression.attr, annotation=annotation)
        if base.kind in {"class", "instance", "super"}:
            if base.kind == "instance" and base.resolution == "self_receiver":
                field = self.fields.get(base.owner(), {}).get(expression.attr)
                if field:
                    return field
            if base.kind == "instance" and any(expression.attr in self.instance_writes[current]
                    for current in self.hierarchy(base.owner()) or [base.owner()]):
                return None
            target = self.method(base.owner(), expression.attr, inherited_only=base.kind == "super")
            if target:
                return Ref(target.kind, target.path, target.name, target.parent, base.resolution)
        return None

    def hierarchy(self, owner):
        if owner in self.hierarchies:
            return self.hierarchies[owner]
        if owner in self.hierarchy_in_progress or owner not in self.classes:
            return None
        self.hierarchy_in_progress.add(owner)
        try:
            return self._hierarchy(owner)
        finally:
            self.hierarchy_in_progress.remove(owner)

    def _hierarchy(self, owner):
        node = self.classes[owner]
        bases = []
        for expression in node.bases:
            if isinstance(expression, ast.Name) and expression.id == "object" and "object" not in self.scopes[owner.path].names:
                continue
            base = self.resolve_expr(owner.path, expression, line=position(node))
            if not base or base.kind != "class" or base not in self.classes:
                return None
            bases.append(base)
        if len(set(bases)) != len(bases) or node.keywords or node.decorator_list:
            return None
        chains = [self.hierarchy(base) for base in bases]
        if any(chain is None for chain in chains):
            return None
        # Python's C3 linearization, restricted to statically known bases.
        sequences = [list(chain) for chain in chains] + [bases[:]]
        result = [owner]
        while any(sequences):
            candidate = next((seq[0] for seq in sequences if seq and
                              all(seq[0] not in other[1:] for other in sequences)), None)
            if candidate is None:
                return None
            result.append(candidate)
            for seq in sequences:
                if seq and seq[0] == candidate:
                    seq.pop(0)
        self.hierarchies[owner] = result
        return result

    def method(self, owner, name, inherited_only=False):
        hierarchy = self.hierarchy(owner)
        owners = hierarchy[1:] if inherited_only and hierarchy else ([] if inherited_only else hierarchy or [owner])
        for current in owners:
            scope = self.class_scopes.get(current)
            if not scope or name not in scope.names:
                continue
            ref = Ref("function", current.path, name, current.name)
            method = self.functions.get(ref)
            if scope.names[name] != 1 or not method:
                return None
            if any(not isinstance(decorator, ast.Name) or decorator.id not in {"staticmethod", "classmethod"}
                   or decorator.id in self.scopes[current.path].names for decorator in method.decorator_list):
                return None
            return ref
        return None

    def add_edge(self, source, target, kind, node, path, resolution):
        if source and target and source.id != target.id:
            key = (source.id, kind, target.id)
            self.edges.setdefault(key, Relationship(source=source.id, type=kind, target=target.id, properties={
                "path": path, "line_start": node.lineno, "line_end": node.end_lineno,
                "provenance": "static_analysis", "resolution": resolution}))

    def bounded_resolution(self, path, resolver, *args, **kwargs):
        try:
            return resolver(*args, **kwargs)
        except RecursionError:
            self.incomplete.add(path)
            return None

    def collect(self):
        for path, tree in self.modules.items():
            if tree is None:
                continue
            for node in ast.walk(tree):
                if not isinstance(node, (ast.Import, ast.ImportFrom)):
                    continue
                for alias in node.names:
                    base = self.module_ref(alias.name if isinstance(node, ast.Import) else self.import_base(path, node))
                    ref = self.bounded_resolution(path, self.imported, path, node, alias, annotation=True)
                    target = base or (ref if ref and ref.kind == "module" else None)
                    if target and target.path in self.files:
                        self.add_edge(self.files.get(path), self.files[target.path], RelationshipType.IMPORTS, node, path, "python_import")
                    if (isinstance(node, ast.ImportFrom) and base and ref and ref.kind == "module"
                            and PurePosixPath(base.path).name == "__init__.py"
                            and ref == self.module_ref(f"{self.import_base(path, node)}.{alias.name}")):
                        self.add_edge(self.files.get(path), self.files.get(ref.path), RelationshipType.IMPORTS, node, path, "python_import")
                    if not ref or (target and self.modules.get(target.path) is None):
                        self.incomplete.add(path)

        for owner, node in self.classes.items():
            for expression in node.bases:
                if isinstance(expression, ast.Name) and expression.id == "object" and "object" not in self.scopes[owner.path].names:
                    continue
                base = self.bounded_resolution(owner.path, self.resolve_expr, owner.path, expression, line=position(node))
                if base and base.kind == "class" and base in self.nodes:
                    self.add_edge(self.nodes.get(owner), self.nodes[base], RelationshipType.EXTENDS, expression, owner.path, "python_base_class")
                else:
                    self.incomplete.add(owner.path)
            constructor = self.functions.get(Ref("function", owner.path, "__init__", owner.name))
            if constructor and not constructor.decorator_list:
                constructor_scope = Scope(constructor.body, constructor.args)
                for name, (expression, annotated, statement) in _receiver_types(node, constructor).items():
                    if annotated:
                        target = self.bounded_resolution(owner.path, self.annotation, owner.path, expression)
                        if target:
                            target = Ref("instance", target.path, target.name, resolution="annotated_receiver")
                    else:
                        target = self.bounded_resolution(owner.path, self.resolve_expr, owner.path, expression,
                                                         constructor_scope, position(statement))
                    if target and target.kind == "instance":
                        self.fields.setdefault(owner, {})[name] = target

        for ref, node in self.functions.items():
            scope = Scope(node.body, node.args)
            if any(isinstance(child, (*DEFINITIONS, ast.Lambda, ast.ListComp, ast.SetComp, ast.DictComp, ast.GeneratorExp))
                   for statement in node.body for child in ast.walk(statement)):
                self.incomplete.add(ref.path)
            owner = Ref("class", ref.path, ref.parent) if ref.parent else None
            positional = node.args.posonlyargs + node.args.args
            if owner and positional:
                if not node.decorator_list:
                    scope.receiver_kind = "instance"
                elif (len(node.decorator_list) == 1 and isinstance(node.decorator_list[0], ast.Name)
                      and node.decorator_list[0].id == "classmethod" and "classmethod" not in self.scopes[ref.path].names):
                    scope.receiver_kind = "class"
                if scope.receiver_kind:
                    scope.receiver_name = positional[0].arg
            for call in call_nodes(node.body):
                target = self.bounded_resolution(ref.path, self.resolve_expr, ref.path, call.func, scope, position(call), owner)
                if target and target.kind == "class":
                    target = self.bounded_resolution(ref.path, self.method, target, "__init__")
                    if target is None:
                        continue  # No modeled explicit constructor.
                if target and target.kind == "function":
                    canonical = Ref("function", target.path, target.name, target.parent)
                    if canonical in self.nodes:
                        self.add_edge(self.nodes.get(ref), self.nodes[canonical], RelationshipType.CALLS, call, ref.path, target.resolution)
                        continue
                if isinstance(call.func, ast.Name) and call.func.id == "super" and owner and scope.receiver_name:
                    continue
                self.incomplete.add(ref.path)
        for path, file in self.files.items():
            file.properties["dependency_extraction"] = ("not_evaluated" if self.modules.get(path) is None else
                "partial" if path in self.incomplete or file.properties.get("symbol_extraction") == "partial" else "parsed")
        return list(self.edges.values())


def python_source_evidence(modules, entities: list[Entity]) -> list[Relationship]:
    return PythonResolver(modules, entities).collect()
