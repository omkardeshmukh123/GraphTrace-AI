"""Keep admitted snapshot source and parser inputs in local immutable archives."""

from hashlib import sha256
import json
import os
from pathlib import Path
import shutil
from tempfile import NamedTemporaryFile, TemporaryFile
from threading import Lock
from zipfile import ZIP_DEFLATED, ZipFile

from backend.app.errors import AppError


GIT_SOURCE_LOCK = Lock()


def git_source_archive_path(settings, project_id: str) -> Path:
    # Preserve the existing on-disk location for Git snapshots.
    return settings.data_dir.resolve() / "git-sources" / (sha256(project_id.encode("utf-8")).hexdigest() + ".zip")


def retain_git_archive(settings, project_id, archive):
    target = git_source_archive_path(settings, project_id)
    target.parent.mkdir(parents=True, exist_ok=True)
    temporary = None
    try:
        with NamedTemporaryFile(dir=target.parent, suffix=".tmp", delete=False) as file:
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


def publish_with_source(settings, store, graph, root, requirements, publish, check_cancel, report):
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
