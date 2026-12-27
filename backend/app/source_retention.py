"""Keep admitted snapshot source and parser inputs in local immutable archives."""

from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
from tempfile import NamedTemporaryFile, TemporaryFile
from threading import Lock
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile
from zlib import error as CompressionError

from backend.artifact_intelligence.extraction_cache import MAX_BYTES, MEMBER, SEED

from backend.app.errors import AppError


GIT_SOURCE_LOCK = Lock()


def git_source_archive_path(settings, project_id: str) -> Path:
    # Preserve the existing on-disk location for Git snapshots.
    return settings.data_dir.resolve() / "git-sources" / (sha256(project_id.encode("utf-8")).hexdigest() + ".zip")


def retain_git_archive(settings, project_id, archive):
    target = git_source_archive_path(settings, project_id)
    target.parent.mkdir(parents=True, exist_ok=True)
    # Both callers hold GIT_SOURCE_LOCK. Charge replacements only once.
    used = sum(item.stat().st_size for item in target.parent.glob("*.zip")
               if item != target and item.is_file())
    if used + archive.seek(0, os.SEEK_END) > settings.retained_source_max_bytes:
        raise AppError(507, "retained_source_limit", "Retained source storage is full. "
                       "Increase GRAPHTRACE_RETAINED_SOURCE_MAX_BYTES or remove an unneeded snapshot.")
    temporary = None
    try:
        with NamedTemporaryFile(dir=target.parent, prefix=target.name + ".part-", suffix=".tmp", delete=False) as file:
            temporary = Path(file.name)
            archive.seek(0)
            shutil.copyfileobj(archive, file)
            file.flush()
            os.fsync(file.fileno())
        os.replace(temporary, target)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def ensure_new_snapshot(store, project_id):
    try:
        store.get(project_id)
    except AppError as error:
        if error.code != "project_not_found":
            raise
    else:
        raise AppError(409, "project_exists", "This snapshot and its inputs have already been imported.")


def extraction_config(settings):
    scope = [settings.parser, sorted(settings.archive_excludes), settings.max_parse_file_bytes]
    return sha256(json.dumps(scope, separators=(",", ":")).encode()).hexdigest()


def prepare_reuse(settings, store, workspace, draft, revision):
    """Copy one verified seed outside the admitted source tree. A miss is safe."""
    try:
        if draft is None and revision and revision.baseline_commit:
            ids = sorted(item.id for item in store.list_projects() if item.git_revision
                         and item.git_revision.repository_key == revision.repository_key
                         and item.git_revision.commit == revision.baseline_commit)
            if ids:
                draft = store.get(ids[0])
        if draft is None:
            return
        project = next(item for item in draft.nodes if item.id == draft.project_id)
        info = project.properties.get("extraction")
        if (not isinstance(info, dict) or not info.get("sha256")
                or info.get("config") != extraction_config(settings)):
            return
        with GIT_SOURCE_LOCK, ZipFile(git_source_archive_path(settings, draft.project_id)) as archive:
            entry = archive.getinfo(MEMBER)
            if entry.file_size > MAX_BYTES:
                return
            with archive.open(entry) as stream:
                data = stream.read(MAX_BYTES + 1)
            if len(data) > MAX_BYTES:
                return
        if sha256(data).hexdigest() == info["sha256"]:
            (workspace / SEED).write_bytes(data)
    except (OSError, BadZipFile, KeyError, CompressionError, ValueError, AppError, StopIteration):
        # Legacy snapshots, interrupted retention, and concurrently removed baselines.
        return


def publish_with_source(settings, store, graph, root, requirements, publish, check_cancel, report, *, facts=None):
    with TemporaryFile() as archive:
        with ZipFile(archive, "w", ZIP_DEFLATED) as zipped:
            for path in sorted(root.rglob("*")):
                if check_cancel:
                    check_cancel()
                if path.is_file():
                    zipped.write(path, "repository/" + path.relative_to(root).as_posix())
            zipped.writestr("inputs/manifest.json", json.dumps({"version": 1, "requirements": requirements is not None,
                                                               "root_name": root.name}))
            if requirements is not None:
                zipped.writestr("inputs/requirements.md", requirements)
            if facts:
                zipped.writestr(MEMBER, facts)
        with GIT_SOURCE_LOCK:
            ensure_new_snapshot(store, graph.project_id)
            report("publishing")
            retain_git_archive(settings, graph.project_id, archive)
            try:
                if publish:
                    publish(graph)
                else:
                    store.save(graph)
            except Exception:
                git_source_archive_path(settings, graph.project_id).unlink(missing_ok=True)
                raise
