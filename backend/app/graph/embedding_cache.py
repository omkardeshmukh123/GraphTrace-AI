"""Bounded, app-owned semantic vector storage. No source or keys are stored."""

from contextlib import closing, contextmanager
from hashlib import sha256
import json
from math import isfinite
import sqlite3
from time import time_ns


class _DamagedIndex(sqlite3.DatabaseError):
    """Cache access is disabled until the second damaged index is inspected."""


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
            connection.execute("PRAGMA secure_delete=ON")
            page = connection.execute("PRAGMA page_size").fetchone()[0]
            # Four pages cover the header, vacuum pointer map, table and primary index.
            pages = max(4, self.budget // page)
            if not connection.execute("PRAGMA auto_vacuum").fetchone()[0]:
                connection.execute("PRAGMA auto_vacuum=FULL")
                connection.execute("VACUUM")
            if connection.execute("PRAGMA page_count").fetchone()[0] > pages:
                connection.execute("DELETE FROM vectors")
                connection.commit()
            connection.execute(f"PRAGMA max_page_count={pages}")
            connection.execute(
                "CREATE TABLE IF NOT EXISTS vectors (project TEXT, key TEXT, value BLOB, access INTEGER, "
                "PRIMARY KEY(project, key))"
            )
        except Exception:
            connection.close()
            raise
        return connection

    @contextmanager
    def _transaction(self):
        # A separate SQLite lock also works while the disposable index is corrupt.
        self.path.parent.mkdir(parents=True, exist_ok=True)
        guard = self.path.with_suffix(".guard.sqlite3")
        with closing(sqlite3.connect(guard, timeout=2)) as lock, lock:
            lock.execute("BEGIN IMMEDIATE")
            try:
                db = self.connect()
            except sqlite3.DatabaseError as exc:
                if getattr(exc, "sqlite_errorcode", None) not in {sqlite3.SQLITE_NOTADB, sqlite3.SQLITE_CORRUPT}:
                    raise
                # Preserve the damaged index for inspection; never touch graph/source storage.
                if self.path.is_symlink():
                    raise
                damaged = self.path.with_suffix(".corrupt")
                if damaged.exists():
                    # Don't overwrite an earlier quarantined copy or grow a series of backups.
                    raise _DamagedIndex from exc
                self.path.rename(damaged)
                db = self.connect()
            with closing(db) as connection, connection:
                yield connection

    def generation(self):
        if not self.budget:
            return None
        try:
            with self._transaction() as db:
                return db.execute("PRAGMA user_version").fetchone()[0]
        except (OSError, sqlite3.DatabaseError):
            return None

    def read(self, project, keys):
        if not self.budget:
            return {}
        values = {}
        try:
            with self._transaction() as connection:
                for key in keys:
                    row = connection.execute("SELECT value FROM vectors WHERE project=? AND key=?",
                                             (project, key)).fetchone()
                    if not row:
                        continue
                    try:
                        vector = json.loads(row[0])
                        if (isinstance(vector, list) and any(vector)
                                and all(type(n) in (float, int) and isfinite(n) for n in vector)):
                            values[key] = tuple(vector)
                    except (ValueError, TypeError, OverflowError, RecursionError):
                        continue
                connection.executemany("UPDATE vectors SET access=? WHERE project=? AND key=?",
                                       [(time_ns(), project, key) for key in values])
        except (OSError, sqlite3.DatabaseError):
            return {}
        return values

    def write(self, project, values, *, generation=None):
        if not self.budget or not values:
            return
        rows = []
        for key, vector in values.items():
            payload = json.dumps(vector, separators=(",", ":")).encode()
            if len(payload) <= self.budget:
                rows.append((project, key, payload, time_ns()))
        try:
            with self._transaction() as connection:
                if generation is not None and generation != connection.execute("PRAGMA user_version").fetchone()[0]:
                    return
                while rows:
                    try:
                        connection.executemany("INSERT OR REPLACE INTO vectors VALUES (?, ?, ?, ?)", rows)
                        break
                    except sqlite3.OperationalError as exc:
                        if exc.sqlite_errorcode != sqlite3.SQLITE_FULL:
                            raise
                        # SQLITE_FULL rolls back the batch. Reclaim older pages before retrying.
                        connection.rollback()
                        count = connection.execute("SELECT count(*) FROM vectors").fetchone()[0]
                        if count:
                            connection.execute("DELETE FROM vectors WHERE rowid IN "
                                               "(SELECT rowid FROM vectors ORDER BY access, rowid LIMIT ?)",
                                               ((count + 1) // 2,))
                            connection.commit()
                        elif len(rows) > 1:
                            rows = rows[len(rows) // 2:]
                        else:
                            return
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
        except (OSError, sqlite3.DatabaseError):
            # Semantic retrieval still works if the cache cannot be written.
            return

    def discard(self, project):
        try:
            with self._transaction() as connection:
                connection.execute("DELETE FROM vectors WHERE project=?", (project,))
                epoch = connection.execute("PRAGMA user_version").fetchone()[0]
                connection.execute(f"PRAGMA user_version={(epoch + 1) % (2 ** 31)}")
        except _DamagedIndex:
            # Project deletion has already succeeded and the index is unusable.
            return
