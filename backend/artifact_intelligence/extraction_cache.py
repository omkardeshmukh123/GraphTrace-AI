"""Snapshot-local static facts. Never persist AST objects or resolved graph edges."""

from collections import Counter, defaultdict
from contextlib import contextmanager
from contextvars import ContextVar
from hashlib import sha256
import json
from pathlib import Path
import sys


MAX_BYTES = 8 * 1024 * 1024
MEMBER = "inputs/python-facts.json"
SEED = "previous-facts.json"
OUTPUT = "current-facts.json"
_active = ContextVar("file_extractions", default=None)


def compatibility(parser):
    # Local facts are independent of requirements and mappings. Admission and
    # graph resolution always run against the new tree.
    digest = sha256(f"facts-v1:{sys.version}:{parser}:type_comments".encode())
    for source in sorted(Path(__file__).parent.glob("*.py")):
        digest.update(source.name.encode())
        digest.update(sha256(source.read_bytes()).digest())
    return digest.hexdigest()


def local_fact(path, content, kind, extract):
    session = _active.get()
    if session is None:
        return extract()
    return session.fact(path, content, kind, extract)


class ExtractionCache:
    def __init__(self, version, previous=None):
        self.version = version
        self.previous = previous or {}
        self.entries = defaultdict(dict)
        self.hits = Counter()
        self.reused = set()
        self.extracted = set()
        self.remaining = MAX_BYTES

    @classmethod
    def load(cls, version, raw):
        if raw and len(raw) <= MAX_BYTES:
            try:
                data = json.loads(raw)
                if data["version"] == version and isinstance(data["entries"], dict):
                    return cls(version, data["entries"])
            except (ValueError, KeyError, TypeError, RecursionError):
                pass
        return cls(version)

    def fact(self, path, content, kind, extract):
        key = sha256(content).hexdigest()
        old = self.previous.get(path)
        if isinstance(old, dict) and old.get("digest") == key and kind in old:
            value = old[kind]
            self.hits[kind] += 1
            self.reused.add(path)
        else:
            value = extract()
            self.extracted.add(path)
        if self.remaining > 0:
            size = len(json.dumps(value, ensure_ascii=True)) + len(path) + 128
            if size <= self.remaining:
                self.entries[path].update(digest=key, **{kind: value})
            self.remaining -= size
        return value

    def dump(self):
        payload = json.dumps({"version": self.version, "entries": self.entries},
                             separators=(",", ":"), sort_keys=True).encode()
        return payload if len(payload) <= MAX_BYTES else b""

    @contextmanager
    def activate(self):
        token = _active.set(self)
        try:
            yield self
        finally:
            _active.reset(token)
