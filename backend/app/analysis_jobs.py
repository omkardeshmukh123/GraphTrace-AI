"""Durable local job records and bounded analysis workers."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from hashlib import sha256
from io import BytesIO
import sqlite3
import struct
from threading import Lock
from uuid import uuid4

from fastapi import UploadFile

from backend.app.analysis import analyze
from backend.app.errors import AppError
from backend.app.git_repository import ensure_git_new, prepare_git_import, git_source_archive_path
from backend.app.models import GitRevision


class AnalysisJobs:
    def __init__(self, settings, store):
        self.settings = settings
        self.store = store
        self.path = settings.data_dir.resolve() / "analysis_jobs.sqlite3"
        self._lock = Lock()
        self._workers = None

    @contextmanager
    def _db(self):
        with closing(sqlite3.connect(self.path)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA secure_delete=ON")
            yield db

    def __enter__(self):
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with self._db() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS jobs (
              id TEXT PRIMARY KEY, request_key TEXT UNIQUE, fingerprint TEXT, project TEXT,
              state TEXT, stage TEXT, error TEXT, repository BLOB, requirements BLOB, mappings BLOB,
              requirements_name TEXT, mappings_name TEXT)""")
            for row in db.execute("SELECT id, project, fingerprint FROM jobs WHERE stage='publishing' AND state='running'").fetchall():
                archive = git_source_archive_path(self.settings, row["project"])
                for partial in archive.parent.glob(archive.name + ".part-*.tmp"):
                    partial.unlink(missing_ok=True)
                try:
                    self.store.get(row["project"])
                except AppError as error:
                    if error.code == "project_not_found":
                        archive.unlink(missing_ok=True)
                        continue
                    raise
                db.execute("UPDATE jobs SET state='completed', stage='completed' WHERE id=?", (row["id"],))
            db.execute("UPDATE jobs SET state='failed', stage='failed', error='interrupted' "
                       "WHERE state IN ('queued', 'running')")
            db.execute("UPDATE jobs SET repository=NULL, requirements=NULL, mappings=NULL")
        self._workers = ThreadPoolExecutor(max_workers=self.settings.analysis_workers)
        return self

    def __exit__(self, *_):
        self._workers.shutdown()

    def start_git(self, key, repo, commit, baseline, requirements, mappings):
        repository, revision, project_id = prepare_git_import(repo, commit, baseline, requirements, mappings, self.settings)
        try:
            return self.start(key, repository, requirements, mappings, git_revision=revision, project_id=project_id)
        finally:
            repository.file.close()

    def start(self, key, repository, requirements, mappings, *, git_revision=None, project_id=None):
        if not (repository.filename or "").lower().endswith(".zip"):
            raise AppError(422, "invalid_file_type", "Repository must be a .zip file.")
        names = [upload.filename if upload else None for upload in (requirements, mappings)]
        payloads = []
        for upload, limit in zip((repository, requirements, mappings),
                                 (self.settings.max_upload_bytes, self.settings.max_sidecar_bytes,
                                  self.settings.max_sidecar_bytes), strict=True):
            payload = upload.file.read(limit + 1) if upload else None
            if payload is not None and len(payload) > limit:
                raise AppError(413, "file_too_large", "Analysis input exceeds the configured limit.")
            payloads.append(payload)
        config = self.settings
        fingerprint = sha256(repr(("parser-v1", config.parser, config.archive_excludes, config.max_parse_file_bytes,
                                   config.max_files, config.max_extracted_bytes, names,
                                   [sha256(value).hexdigest() if value is not None else None
                                    for value in payloads])).encode()).hexdigest()
        if git_revision is not None:
            # Store immutable Git inputs in the existing job payload. The job
            # type is explicit in its fingerprint, so ZIP jobs remain compatible.
            metadata = git_revision.model_dump_json().encode("utf-8")
            payloads[0] = struct.pack(">I", len(metadata)) + metadata + payloads[0]
            fingerprint = "git:" + project_id
        with self._lock, self._db() as db:
            db.execute("BEGIN IMMEDIATE")
            previous = db.execute("SELECT * FROM jobs WHERE request_key=?", (key,)).fetchone()
            if previous:
                if previous["fingerprint"] != fingerprint:
                    raise AppError(409, "idempotency_conflict", "This key belongs to different analysis input.")
                return self._view(previous)
            duplicate = db.execute(
                "SELECT state FROM jobs WHERE fingerprint=? AND state IN ('queued', 'running', 'completed') "
                "ORDER BY (state='completed') DESC LIMIT 1", (fingerprint,),
            ).fetchone()
            if duplicate:
                if duplicate["state"] == "completed":
                    message = "This Git snapshot has already been imported." if git_revision else "This ZIP and its sidecars have already been imported."
                else:
                    message = "Analysis of this Git snapshot is already in progress." if git_revision else "Analysis of this ZIP and its sidecars is already in progress."
                raise AppError(409, "duplicate_repository", message)
            if git_revision is not None:
                ensure_git_new(self.store, project_id)
            active = db.execute("SELECT count(*) FROM jobs WHERE repository IS NOT NULL").fetchone()[0]
            if active >= config.analysis_workers + config.analysis_queue_size:
                raise AppError(503, "analysis_queue_full", "The analysis queue is full. Retry shortly.")
            job_id, project = uuid4().hex, project_id or uuid4().hex
            db.execute("INSERT INTO jobs VALUES (?, ?, ?, ?, 'queued', 'queued', NULL, ?, ?, ?, ?, ?)",
                       (job_id, key, fingerprint, project, *payloads, *names))
        self._workers.submit(self._run, job_id)
        return self.get(job_id)

    def _get(self, db, job_id):
        row = db.execute("SELECT * FROM jobs WHERE id=?", (job_id,)).fetchone()
        if row is None:
            raise AppError(404, "job_not_found", "Analysis job does not exist.")
        return row

    def _view(self, row):
        return {"id": row["id"], "state": row["state"], "stage": row["stage"], "error": row["error"],
                "project_id": row["project"] if row["state"] == "completed" else None}

    def get(self, job_id):
        with self._db() as db:
            row = db.execute("SELECT id, state, stage, error, project FROM jobs WHERE id=?", (job_id,)).fetchone()
            if row is None:
                raise AppError(404, "job_not_found", "Analysis job does not exist.")
            return self._view(row)

    def cancel(self, job_id):
        with self._lock, self._db() as db:
            row = self._get(db, job_id)
            if row["stage"] == "publishing" or row["state"] == "completed":
                raise AppError(409, "job_publishing", "Analysis already reached publication.")
            if row["state"] in {"queued", "running"}:
                db.execute("UPDATE jobs SET state='cancelled', stage='cancelled', repository=NULL, "
                           "requirements=NULL, mappings=NULL WHERE id=?", (job_id,))
        return self.get(job_id)

    def delete_project(self, project_id):
        with self._lock, self._db() as db:
            self.store.delete(project_id)
            db.execute("DELETE FROM jobs WHERE project=? AND state='completed'", (project_id,))

    def _run(self, job_id):
        def check_cancel():
            if self.get(job_id)["state"] == "cancelled":
                raise AppError(409, "job_cancelled", "Analysis was cancelled.")

        def stage(value):
            with self._lock, self._db() as db:
                state = db.execute("SELECT state FROM jobs WHERE id=?", (job_id,)).fetchone()[0]
                if state == "cancelled":
                    raise AppError(409, "job_cancelled", "Analysis was cancelled.")
                db.execute("UPDATE jobs SET state='running', stage=? WHERE id=?", (value, job_id))

        def publish(graph):
            with self._lock:
                self.store.save(graph)
                with self._db() as db:
                    db.execute("UPDATE jobs SET state='completed', stage='completed' WHERE id=?", (job_id,))

        try:
            stage("validating")
            with self._db() as db:
                row = self._get(db, job_id)
            check_cancel()
            git_revision = None
            repository = row["repository"]
            if row["fingerprint"].startswith("git:"):
                length = struct.unpack(">I", repository[:4])[0]
                git_revision = GitRevision.model_validate_json(repository[4:4 + length])
                repository = repository[4 + length:]
            inputs = [UploadFile(BytesIO(repository), filename="repository.zip"), *[
                UploadFile(BytesIO(row[key]), filename=row[name]) if row[key] is not None else None
                for key, name in (("requirements", "requirements_name"), ("mappings", "mappings_name"))
            ]]
            analyze(*inputs, self.settings, self.store, project_id=row["project"], stage=stage,
                    check_cancel=check_cancel, publish=publish, git_revision=git_revision)
            state, error = "completed", None
        except AppError as exc:
            state, error = "failed", exc.code
        except Exception:
            state, error = "failed", "analysis_failed"
        with self._lock, self._db() as db:
            db.execute("UPDATE jobs SET state=?, stage=?, error=? WHERE id=? AND state<>'cancelled'",
                       (state, state, error, job_id))
            db.execute("UPDATE jobs SET repository=NULL, requirements=NULL, mappings=NULL WHERE id=?", (job_id,))
