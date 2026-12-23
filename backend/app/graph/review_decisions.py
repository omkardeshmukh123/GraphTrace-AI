"""Snapshot-scoped, versioned human review records stored separately from graphs."""

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import sqlite3
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from backend.app.errors import AppError
from backend.app.models import Contract, Identifier


Decision = Literal["acknowledge_removed", "verify_current", "needs_followup"]


class ReviewRequest(Contract):
    baseline_id: Identifier
    review_id: str = Field(pattern=r"^[a-f0-9]{64}$")
    decision: Decision
    note: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
    version: int = Field(ge=0)


class ReviewRecord(Contract):
    review_id: str
    decision: Decision
    note: str
    version: int
    reviewed_at: str


def _path(settings):
    return settings.data_dir.resolve() / "revision_reviews.sqlite3"


@contextmanager
def _database(settings):
    path = _path(settings)
    path.parent.mkdir(parents=True, exist_ok=True)
    with closing(sqlite3.connect(path)) as db, db:
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA secure_delete=ON")
        db.execute("""CREATE TABLE IF NOT EXISTS decisions (
            project TEXT, baseline TEXT, review_id TEXT, version INTEGER,
            decision TEXT, note TEXT, reviewed_at TEXT,
            PRIMARY KEY(project, baseline, review_id, version))""")
        yield db


def read_decisions(settings, project_id, baseline_id):
    if not _path(settings).is_file():
        return {}
    with _database(settings) as db:
        rows = db.execute("""SELECT review_id, version, decision, note, reviewed_at FROM decisions
                             WHERE project=? AND baseline=? ORDER BY version""", (project_id, baseline_id))
        return {row["review_id"]: ReviewRecord.model_validate(dict(row)) for row in rows}


def write_decision(settings, project_id, review: ReviewRequest) -> ReviewRecord:
    with _database(settings) as db:
        db.execute("BEGIN IMMEDIATE")
        version = db.execute("SELECT MAX(version) FROM decisions WHERE project=? AND baseline=? AND review_id=?",
                             (project_id, review.baseline_id, review.review_id)).fetchone()[0] or 0
        if version != review.version:
            raise AppError(409, "revision_review_conflict", "This relationship was reviewed again. Refresh before saving.")
        record = ReviewRecord(review_id=review.review_id, decision=review.decision, note=review.note,
                              version=version + 1, reviewed_at=datetime.now(timezone.utc).isoformat())
        db.execute("INSERT INTO decisions VALUES (?, ?, ?, ?, ?, ?, ?)",
                   (project_id, review.baseline_id, record.review_id, record.version, record.decision, record.note, record.reviewed_at))
        return record


def delete_project_decisions(settings, project_id):
    if _path(settings).is_file():
        with _database(settings) as db:
            db.execute("DELETE FROM decisions WHERE project=? OR baseline=?", (project_id, project_id))
