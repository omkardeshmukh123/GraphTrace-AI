"""Content fingerprints collected inside the static parser worker."""

import ast
import sys
from collections import defaultdict
from hashlib import sha256
from pathlib import Path

from backend.app.models import Node
from .extraction_cache import local_fact

FILE_TYPES = {"FILE", "TEST_FILE", "DOCUMENT"}
SYMBOL_TYPES = {"CLASS", "FUNCTION", "METHOD", "TEST_CLASS", "TEST_CASE"}
DEFINITIONS = (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)
PYTHON_FINGERPRINT = f"python_ast_v1:{sys.version_info.major}.{sys.version_info.minor}"


def fingerprint(kind: str, value: bytes | str) -> dict[str, str]:
    content = value.encode("utf-8") if isinstance(value, str) else value
    return {"kind": kind, "digest": sha256(content).hexdigest()}


def definition_fingerprints(content: bytes, tree=None) -> dict[tuple[int, str], dict[str, str]]:
    try:
        tree = tree if tree is not None else ast.parse(content, type_comments=True)
        records = {}
        for definition in ast.walk(tree):
            if not isinstance(definition, DEFINITIONS):
                continue
            record = fingerprint(PYTHON_FINGERPRINT, ast.dump(definition))
            name = definition.name
            definition.name = "__graphtrace_definition__"
            try:
                record["rename_digest"] = fingerprint(PYTHON_FINGERPRINT, ast.dump(definition))["digest"]
            finally:
                definition.name = name
            records[(definition.lineno, name)] = record
        return records
    except (SyntaxError, ValueError, UnicodeError, RecursionError):
        return {}


def _python_records(content):
    try:
        tree = ast.parse(content, type_comments=True)
        records = definition_fingerprints(content, tree)
        return "parsed", [[line, name, record] for (line, name), record in records.items()]
    except (SyntaxError, ValueError, UnicodeError, RecursionError):
        return "parse_error", []


def retain_revision_fingerprints(nodes: list[Node], root: Path) -> None:
    root = root.resolve()
    by_path = defaultdict(list)
    for node in nodes:
        props = node.properties
        path = props.get("path")
        if node.type == "SECTION" and isinstance(props.get("text"), str):
            props["revision_fingerprint"] = fingerprint("section_text_v1", props["text"])
            continue
        if node.type not in FILE_TYPES | SYMBOL_TYPES or not isinstance(path, str):
            continue
        if node.type == "DOCUMENT" and props.get("format") == "python_docstring":
            continue
        by_path[path].append(node)
    for path, entities in by_path.items():
        try:
            file = (root / path).resolve()
            if not file.is_relative_to(root) or not file.is_file():
                continue
            content = file.read_bytes()
        except OSError:
            continue
        file_record = fingerprint("file_bytes_v1", content)
        definitions = {}
        extraction = "partial"
        if Path(path).suffix.lower() == ".py":
            extraction, records = local_fact(path, content, "definitions", lambda: _python_records(content))
            definitions = {(line, name): record for line, name, record in records}
        for node in entities:
            props = node.properties
            if node.type in FILE_TYPES:
                props["revision_fingerprint"] = file_record
                if node.type in {"FILE", "TEST_FILE"}:
                    props.setdefault("symbol_extraction", extraction)
            elif isinstance(props.get("line_start"), int):
                record = definitions.get((props["line_start"], node.name.rsplit(".", 1)[-1]))
                if record:
                    props["revision_fingerprint"] = record
