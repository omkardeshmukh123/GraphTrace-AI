"""Find pytest source candidates without loading repository code or configuration."""

import ast
from fnmatch import fnmatchcase
from hashlib import sha256
from pathlib import Path
from typing import Any

from .extraction_cache import local_fact
from .zip_handler import ArtifactInventory


FUNCTION_TYPES = (ast.FunctionDef, ast.AsyncFunctionDef)
FILE_PATTERNS = ("test_*.py", "*_test.py")


def discover_pytest(inventory: ArtifactInventory) -> dict[str, Any]:
    candidates = (
        (file.relative_to(inventory.root_path).as_posix(), file)
        for file in inventory.code_files
        if any(fnmatchcase(file.name, pattern) for pattern in FILE_PATTERNS)
        and not file.is_symlink()
    )
    return {
        "framework": "pytest",
        "mode": "default_file_patterns",
        "files": [_parse_file(file, path) for path, file in sorted(candidates)],
    }


def _parse_file(file: Path, path: str) -> dict[str, Any]:
    result: dict[str, Any] = {"path": path, "classes": [], "cases": []}
    try:
        source = file.read_bytes()
    except OSError:
        return {**result, "status": "unreadable"}

    return local_fact(path, source, "pytest", lambda: _discover(source, path, result))


def _discover(source, path, result):
    result["content_sha256"] = sha256(source).hexdigest()
    try:
        module = ast.parse(source, filename=path)
    except SyntaxError as error:
        return {**result, "status": "parse_error", "error_line": error.lineno}
    except (ValueError, RecursionError):
        return {**result, "status": "parse_error"}

    result["status"] = "parsed"
    if _opts_out(module.body):
        return result

    for definition in _definitions(module.body):
        if isinstance(definition, FUNCTION_TYPES) and definition.name.startswith("test"):
            result["cases"].append(_source_range(definition, definition.name))
        if not isinstance(definition, ast.ClassDef) or not definition.name.startswith("Test"):
            continue
        members = _definitions(definition.body)
        if _opts_out(definition.body) or any(member.name in {"__init__", "__new__"} for member in members):
            continue
        result["classes"].append(_source_range(definition, definition.name))
        for member in members:
            if isinstance(member, FUNCTION_TYPES) and member.name.startswith("test"):
                result["cases"].append(_source_range(member, f"{definition.name}.{member.name}"))
    return result


def _definitions(body):
    # A later direct definition with the same name replaces the earlier binding.
    definitions = {
        node.name: node for node in body
        if isinstance(node, FUNCTION_TYPES + (ast.ClassDef,))
    }
    return sorted(definitions.values(), key=lambda node: node.lineno)


def _opts_out(body: list[ast.stmt]) -> bool:
    for statement in reversed(body):
        if isinstance(statement, ast.Assign):
            targets = statement.targets
        elif isinstance(statement, ast.AnnAssign) and statement.value is not None:
            targets = [statement.target]
        else:
            continue
        if any(isinstance(target, ast.Name) and target.id == "__test__" for target in targets):
            return isinstance(statement.value, ast.Constant) and statement.value.value is False
    return False


def _source_range(definition, qualified_name: str) -> dict[str, str | int]:
    return {
        "qualified_name": qualified_name,
        "line_start": definition.lineno,
        "line_end": definition.end_lineno or definition.lineno,
    }
