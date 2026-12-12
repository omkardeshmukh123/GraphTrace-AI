"""Bounded, app-owned semantic vector storage. No source or keys are stored."""

from contextlib import closing
from hashlib import sha256
import json
from math import isfinite
import sqlite3
from time import time_ns


class EmbeddingCache:
    def __init__(self, settings):
        self.path = settings.data_dir.resolve() / "embeddings.sqlite3"
        self.budget = settings.embedding_cache_bytes
        model = (settings.ollama_embedding_model if settings.ai_provider == "ollama"
                 else settings.openai_embedding_model)
        self.namespace = f"chunk-v1:{settings.ai_provider}:{model}"

    def key(self, text):
        return sha256(f"{self.namespace}\0{text}".encode()).hexdigest()

    def connect(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(self.path)
        try:
            connection.execute(
                "CREATE TABLE IF NOT EXISTS vectors (project TEXT, key TEXT, value BLOB, access INTEGER, "
                "PRIMARY KEY(project, key))"
            )
        except Exception:
            connection.close()
            raise
        return connection

    def read(self, project, keys):
        if not self.budget:
            return {}
        values = {}
        try:
            with closing(self.connect()) as connection, connection:
                for key in keys:
                    row = connection.execute("SELECT value FROM vectors WHERE project=? AND key=?",
                                             (project, key)).fetchone()
                    if not row:
                        continue
                    try:
                        vector = tuple(json.loads(row[0]))
                        if vector and all(isfinite(n) for n in vector) and any(vector):
                            values[key] = vector
                    except (ValueError, TypeError, OverflowError):
                        continue
                connection.executemany("UPDATE vectors SET access=? WHERE project=? AND key=?",
                                       [(time_ns(), project, key) for key in values])
        except sqlite3.DatabaseError:
            return {}
        return values

    def write(self, project, values):
        if not self.budget or not values:
            return
        rows = []
        for key, vector in values.items():
            payload = json.dumps(vector, separators=(",", ":")).encode()
            if len(payload) <= self.budget:
                rows.append((project, key, payload, time_ns()))
        try:
            with closing(self.connect()) as connection, connection:
                connection.execute("PRAGMA secure_delete=ON")
                connection.executemany("INSERT OR REPLACE INTO vectors VALUES (?, ?, ?, ?)", rows)
                total = connection.execute("SELECT coalesce(sum(length(value)), 0) FROM vectors").fetchone()[0]
                if total > self.budget:
                    excess = connection.execute(
                        "SELECT project, key, length(value) FROM vectors ORDER BY access, project, key"
                    ).fetchall()
                    for old_project, key, length in excess:
                        connection.execute("DELETE FROM vectors WHERE project=? AND key=?", (old_project, key))
                        total -= length
                        if total <= self.budget:
                            break
        except sqlite3.DatabaseError:
            # Semantic retrieval still works if the cache cannot be written.
            return

    def discard(self, project):
        if not self.path.exists():
            return
        with closing(self.connect()) as connection, connection:
            connection.execute("PRAGMA secure_delete=ON")
            connection.execute("DELETE FROM vectors WHERE project=?", (project,))
