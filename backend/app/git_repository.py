"""Read committed objects from explicitly configured local Git repositories."""

import hashlib
import os
import re
import shutil
import subprocess
from collections import Counter, deque
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryFile, NamedTemporaryFile
from threading import Lock
from uuid import NAMESPACE_URL, uuid5
from zipfile import ZIP_DEFLATED, ZipFile, BadZipFile

from fastapi import UploadFile
from pydantic import ValidationError

from backend.app.analysis import analyze
from backend.app.config import Settings
from backend.app.errors import AppError
from backend.app.models import GitFileChange, GitRevision
from backend.app.uploads import exclusion_reason, read_sidecar


OID = re.compile(r"(?:[0-9a-f]{40}|[0-9a-f]{64})\Z")
FOLDER_PICKER_LOCK = Lock()
GIT_SOURCE_LOCK = Lock()


def git_source_archive_path(settings: Settings, project_id: str) -> Path:
    digest = hashlib.sha256(project_id.encode("utf-8")).hexdigest()
    return settings.data_dir.resolve() / "git-sources" / (digest + ".zip")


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


def _expected_file_hash(graph, path):
    hashes = set()
    for node in graph.nodes:
        if node.properties.get("path") != path:
            continue
        fingerprint = node.properties.get("revision_fingerprint")
        if isinstance(fingerprint, dict) and fingerprint.get("kind") == "file_bytes_v1":
            digest = fingerprint.get("digest")
            if isinstance(digest, str):
                hashes.add(digest)
        excerpt = node.properties.get("source_excerpt")
        if isinstance(excerpt, dict) and isinstance(excerpt.get("content_sha256"), str):
            hashes.add(excerpt["content_sha256"])
    return next(iter(hashes)) if len(hashes) == 1 else None


def _read_snapshot_file(archive, path, expected, settings):
    try:
        with ZipFile(archive) as zipped:
            entry = zipped.getinfo("repository/" + path)
            if entry.file_size > settings.max_parse_file_bytes:
                return None
            content = zipped.read(entry)
            if hashlib.sha256(content).hexdigest() != expected or b"\0" in content:
                return None
            return content.decode("utf-8-sig")
    except (OSError, KeyError, BadZipFile, UnicodeError):
        return None


def read_git_file(store, settings, project_id, path):
    def unavailable(reason):
        return {"status": "unavailable", "reason": reason}

    parts = path.split("/")
    if not path or "\\" in path or any(part in {"", ".", ".."} for part in parts) or exclusion_reason(
            [part.casefold() for part in parts], 0, settings):
        return unavailable("This file is outside the admitted snapshot source.")
    with GIT_SOURCE_LOCK:
        graph = store.get(project_id)
        root = next(node for node in graph.nodes if node.id == graph.project_id)
        try:
            revision = GitRevision.model_validate(root.properties.get("git_revision"))
        except ValidationError:
            return unavailable("This project has no Git revision metadata.")
        expected = _expected_file_hash(graph, path)
        if expected is None:
            return unavailable("The snapshot has no complete file fingerprint for this path.")
        target = git_source_archive_path(settings, project_id)
        text = _read_snapshot_file(target, path, expected, settings)
        if text is None:
            # Recover pre-retention Git imports only from the same admitted
            # repository and immutable commit, never the current worktree.
            selected = None
            if revision.repository_url:
                from backend.app.github_repository import cached_github_repository
                try:
                    candidate = cached_github_repository(revision.repository_url, settings)
                    if candidate.key == revision.repository_key:
                        selected = candidate
                except AppError:
                    pass
            else:
                for item in discover_repositories(settings)["repositories"]:
                    key = hashlib.sha256(os.path.normcase(item["path"]).encode()).hexdigest()
                    if key == revision.repository_key:
                        selected = LocalGitRepository(item["path"], settings)
                        break
            if selected is None or not OID.fullmatch(revision.commit):
                return unavailable("Reconnect the original Git repository to recover this committed file.")
            try:
                archive, _ = selected.snapshot(revision.commit, None)
            except AppError:
                return unavailable("The original Git commit is unavailable in the selected repository.")
            try:
                text = _read_snapshot_file(archive.file, path, expected, settings)
                if text is not None:
                    retain_git_archive(settings, project_id, archive.file)
            finally:
                archive.file.close()
        if text is None:
            return unavailable("The committed file is binary, excluded, oversized or does not match the snapshot fingerprint.")
        return {"status": "available", "path": path, "text": text, "commit": revision.commit,
                "content_sha256": expected}


def _choose_local_folder(initial: Path) -> str | None:
    try:
        import tkinter as tk
        from tkinter import filedialog
    except ImportError as exc:
        raise AppError(503, "git_folder_picker_unavailable", "The native folder picker is unavailable. Select a configured repository instead.") from exc
    window = None
    try:
        window = tk.Tk()
        window.withdraw()
        window.attributes("-topmost", True)
        return filedialog.askdirectory(parent=window, initialdir=str(initial),
                                       title="Select a local Git repository", mustexist=True) or None
    except tk.TclError as exc:
        raise AppError(503, "git_folder_picker_unavailable", "Could not open the native folder picker. Select a configured repository instead.") from exc
    finally:
        if window is not None:
            window.destroy()


def select_repository_folder(settings: Settings):
    """A local desktop selection admits the selected repository for this run."""
    if not FOLDER_PICKER_LOCK.acquire(blocking=False):
        raise AppError(409, "git_folder_picker_busy", "A folder selection dialog is already open.")
    try:
        initial = next((root for root in settings.git_repository_roots if root.is_dir()), Path.home())
        chosen = _choose_local_folder(initial)
        if not chosen:
            return {"cancelled": True, "repository": None}
        # Admission follows an explicit desktop choice, never an HTTP path.
        try:
            selected = Path(chosen).resolve(strict=True)
        except (OSError, ValueError) as exc:
            raise AppError(422, "git_path_invalid", "The selected local folder is no longer available.") from exc
        approved = settings.model_copy(update={"git_repository_roots": [*settings.git_repository_roots, selected]})
        repo = LocalGitRepository(chosen, approved)
        if not (repo.git_dir / "HEAD").is_file() or not (repo.git_dir / "objects").is_dir():
            raise AppError(422, "git_repository_invalid", "The selected folder has no standard Git repository.")
        if repo.root not in settings.git_repository_roots:
            settings.git_repository_roots = [*settings.git_repository_roots, repo.root]
        return {"cancelled": False, "repository": {"name": repo.root.name, "path": str(repo.root)}}
    finally:
        FOLDER_PICKER_LOCK.release()


def discover_repositories(settings: Settings):
    """List standard Git repositories within the configured local roots."""
    pending = deque()
    unavailable = 0
    for configured in settings.git_repository_roots:
        try:
            if not configured.is_absolute() or str(configured).startswith(("\\\\", "//")):
                raise OSError
            root = configured.resolve(strict=True)
            if not root.is_dir():
                raise OSError
            pending.append((root, root, 0))
        except (OSError, ValueError):
            unavailable += 1

    repositories = []
    visited = set()
    inspected_entries = 0
    truncated = False
    while pending and inspected_entries < 2000 and len(repositories) < 200:
        path, root, depth = pending.popleft()
        if path in visited:
            continue
        visited.add(path)
        try:
            if (path / ".git/HEAD").is_file() and (path / ".git/objects").is_dir():
                try:
                    repo = LocalGitRepository(str(path), settings)
                except AppError:
                    continue
                repositories.append({"name": repo.root.name, "path": str(repo.root)})
                # A repository is a selectable endpoint, not a search directory.
                continue
            if depth >= 4:
                truncated = True
                continue
            with os.scandir(path) as children:
                for child in children:
                    inspected_entries += 1
                    if inspected_entries >= 2000:
                        truncated = True
                        break
                    if child.name.startswith(".") or not child.is_dir(follow_symlinks=False):
                        continue
                    candidate = Path(child.path)
                    if candidate.resolve() != candidate or not candidate.is_relative_to(root):
                        continue
                    if exclusion_reason([part.casefold() for part in candidate.relative_to(root).parts], 0, settings):
                        continue
                    pending.append((candidate, root, depth + 1))
        except (OSError, ValueError):
            truncated = True

    repositories.sort(key=lambda repo: (repo["name"].casefold(), repo["path"].casefold()))
    return {"repositories": repositories, "configured_roots": len(settings.git_repository_roots),
            "unavailable_roots": unavailable, "truncated": truncated or bool(pending)}


class LocalGitRepository:
    def __init__(self, path: str, settings: Settings):
        self.settings = settings
        supplied = Path(path)
        if not supplied.is_absolute() or str(supplied).startswith(("\\\\", "//")):
            raise AppError(422, "git_path_invalid", "Select an absolute local repository directory.")
        try:
            self.root = supplied.resolve(strict=True)
            allowed = any(self.root.is_relative_to(root.resolve()) for root in settings.git_repository_roots)
        except (OSError, ValueError):
            raise AppError(422, "git_path_invalid", "Select an existing local repository directory.")
        if not allowed:
            raise AppError(403, "git_path_denied", "Repository must be within GRAPHTRACE_GIT_REPOSITORY_ROOTS.")
        self.git_dir = self.root / ".git"
        if not self.git_dir.is_dir() or self.git_dir.resolve() != self.git_dir:
            raise AppError(422, "git_repository_invalid", "Select a standard Git working repository with its own .git directory.")
        if ((self.git_dir / "commondir").exists() or
                (self.git_dir / "objects/info/alternates").exists() or
                (self.git_dir / "objects/info/http-alternates").exists() or
                (self.git_dir / "objects").resolve() != self.git_dir / "objects"):
            raise AppError(422, "git_shared_objects_unsupported", "Repositories using shared or redirected Git object stores are unsupported.")
        self.key = hashlib.sha256(os.path.normcase(str(self.root)).encode()).hexdigest()
        self.repository_name = self.root.name
        self.repository_url = None
        self.env = {k: v for k, v in os.environ.items() if not k.upper().startswith("GIT_")}
        self.env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull,
                        GIT_TERMINAL_PROMPT="0", GIT_OPTIONAL_LOCKS="0", GIT_NO_REPLACE_OBJECTS="1",
                        GIT_NO_LAZY_FETCH="1", GIT_ALLOW_PROTOCOL="")

    def run(self, *args, input_bytes=None):
        try:
            with TemporaryFile() as output:
                subprocess.run(
                    ["git", "--no-pager", f"--git-dir={self.git_dir}", *args],
                    cwd=self.root, env=self.env, input=input_bytes, stdout=output,
                    stderr=subprocess.DEVNULL, timeout=self.settings.git_timeout_seconds, check=True,
                )
                if output.tell() > self.settings.max_extracted_bytes + self.settings.max_files * 256:
                    raise AppError(413, "git_output_too_large", "Git output exceeds the configured snapshot limits.")
                output.seek(0)
                return output.read()
        except FileNotFoundError:
            raise AppError(503, "git_unavailable", "Git is not installed or available on PATH.")
        except subprocess.TimeoutExpired:
            raise AppError(504, "git_timeout", "Git operation exceeded the configured time limit.")
        except subprocess.CalledProcessError:
            raise AppError(422, "git_operation_failed", "Git could not read the requested repository or commit.")

    def resolve(self, ref: str):
        if ref != "HEAD" and not OID.fullmatch(ref) and not ref.startswith(("refs/heads/", "refs/remotes/", "refs/tags/")):
            raise AppError(422, "git_ref_invalid", "Select HEAD, a full commit hash or a qualified branch or tag.")
        oid = self.run("rev-parse", "--verify", "--end-of-options", ref + "^{commit}").decode().strip()
        if not OID.fullmatch(oid):
            raise AppError(422, "git_ref_invalid", "The selected reference does not resolve to a commit.")
        return oid

    def inspect(self, ref: str):
        head = self.resolve(ref)
        refs = self.run("for-each-ref", "--count=200", "--format=%(refname)", "refs/heads", "refs/remotes", "refs/tags").decode("utf-8", "replace").splitlines()
        history = self.run("log", "--no-show-signature", "--no-notes", "--no-decorate",
                           "--max-count=100", "--format=%H%x00%s", "-z", head, "--").decode("utf-8", "replace").split("\0")
        return {"repository_name": self.repository_name, "repository_key": self.key, "head": head,
                "repository_url": self.repository_url,
                "refs": refs[:200], "commits": [{"commit": oid, "subject": subject}
                                             for oid, subject in zip(history[::2], history[1::2]) if OID.fullmatch(oid)]}

    def tree(self, commit: str):
        entries = []
        excluded = Counter()
        output = self.run("ls-tree", "-r", "-l", "-z", commit)
        raw_entries = output.split(b"\0")
        if len(raw_entries) - 1 > self.settings.max_files:
            raise AppError(413, "too_many_files", "Git tree contains too many tracked entries.")
        for entry in raw_entries:
            if not entry:
                continue
            header, _, name = entry.partition(b"\t")
            mode, kind, oid, size = header.decode("ascii").split()
            try:
                path = name.decode("utf-8")
            except UnicodeDecodeError:
                raise AppError(422, "git_path_encoding", "Git contains a path that is not valid UTF-8.")
            if mode not in {"100644", "100755"} or kind != "blob":
                excluded["unsupported_git_entry"] += 1
                continue
            reason = exclusion_reason(path.casefold().split("/"), int(size), self.settings)
            if reason:
                excluded[reason] += 1
                continue
            entries.append((path, oid, int(size)))
        if len(entries) + 1 > self.settings.max_files or sum(size for _, _, size in entries) > self.settings.max_extracted_bytes:
            raise AppError(413, "git_snapshot_too_large", "Git snapshot exceeds the configured archive limits.")
        return entries, excluded

    def changes(self, baseline, commit, old_paths, new_paths):
        raw = self.run("diff", "--no-ext-diff", "--no-textconv", "--name-status", "-z",
                       "--find-renames", baseline, commit, "--").split(b"\0")
        changes = []
        omitted = 0
        index = 0
        while index < len(raw) and raw[index]:
            code = raw[index].decode("ascii")
            path = raw[index + 1].decode("utf-8", "replace")
            index += 2
            kind = code[0]
            if kind in {"R", "C"}:
                target = raw[index].decode("utf-8", "replace")
                index += 1
                if path in old_paths and target in new_paths:
                    changes.append(GitFileChange(status=kind, old_path=path, new_path=target, similarity=int(code[1:])))
                else:
                    omitted += 1
            elif kind == "A" and path in new_paths:
                changes.append(GitFileChange(status="A", new_path=path))
            elif kind == "D" and path in old_paths:
                changes.append(GitFileChange(status="D", old_path=path))
            elif kind in {"M", "T"} and path in old_paths and path in new_paths:
                changes.append(GitFileChange(status=kind, old_path=path, new_path=path))
            else:
                omitted += 1
        return changes, omitted

    def snapshot(self, commit: str, baseline_commit: str | None):
        commit = self.resolve(commit)
        baseline = self.resolve(baseline_commit) if baseline_commit else None
        entries, excluded = self.tree(commit)
        changes = []
        omitted = 0
        if baseline:
            old_entries, _ = self.tree(baseline)
            changes, omitted = self.changes(baseline, commit, {path for path, _, _ in old_entries},
                                            {path for path, _, _ in entries})
        # Shallow clones hide parents from rev-list at their history boundary.
        # The immutable commit header retains the real parent object IDs.
        parents = [line.removeprefix(b"parent ").decode("ascii")
                   for line in self.run("cat-file", "commit", commit).split(b"\n\n", 1)[0].splitlines()
                   if line.startswith(b"parent ")]
        # Read raw immutable blobs; skip worktree files, attributes and filters.
        data = self.run("cat-file", "--batch", input_bytes="".join(oid + "\n" for _, oid, _ in entries).encode())
        stream = BytesIO(data)
        archive = BytesIO()
        with ZipFile(archive, "w", ZIP_DEFLATED) as zipped:
            for path, oid, size in entries:
                expected = f"{oid} blob {size}\n".encode()
                if stream.readline() != expected:
                    raise AppError(422, "git_blob_invalid", "Git blob metadata did not match the committed tree.")
                content = stream.read(size)
                if len(content) != size or stream.read(1) != b"\n":
                    raise AppError(422, "git_blob_invalid", "Git committed blob could not be read completely.")
                zipped.writestr("repository/" + path, content)
        if archive.tell() > self.settings.max_upload_bytes:
            raise AppError(413, "git_snapshot_too_large", "Git snapshot exceeds the configured upload limit.")
        archive.seek(0)
        revision = GitRevision(repository_key=self.key, repository_name=self.repository_name,
                               repository_url=self.repository_url, commit=commit,
                               parents=parents, baseline_commit=baseline, changes=changes,
                               omitted_changes=omitted, exclusions=dict(excluded))
        return UploadFile(archive, filename="git-snapshot.zip"), revision


def analyze_git(path, commit, baseline_commit, requirements, mappings, settings, store):
    repo = LocalGitRepository(path, settings)
    return analyze_git_repository(repo, commit, baseline_commit, requirements, mappings, settings, store)


def analyze_git_repository(repo, commit, baseline_commit, requirements, mappings, settings, store):
    if not OID.fullmatch(commit) or (baseline_commit and not OID.fullmatch(baseline_commit)):
        raise AppError(422, "git_commit_invalid", "Import requires the exact full commit hashes selected from Git.")
    repository, revision = repo.snapshot(commit, baseline_commit)
    try:
        sidecars = []
        for upload, suffixes in ((requirements, {".md", ".markdown"}), (mappings, {".json"})):
            sidecars.append(read_sidecar(upload, suffixes, settings.max_sidecar_bytes))
            if upload:
                upload.file.seek(0)
        identity = repr((revision.repository_key, revision.commit, revision.baseline_commit, sidecars,
                         settings.parser, settings.archive_excludes, settings.max_parse_file_bytes))
        project_id = uuid5(NAMESPACE_URL, identity).hex
        try:
            store.get(project_id)
        except AppError as error:
            if error.code != "project_not_found":
                raise
        else:
            raise AppError(409, "project_exists", "This Git snapshot and its inputs have already been imported.")
        def publish(graph):
            with GIT_SOURCE_LOCK:
                try:
                    store.get(project_id)
                except AppError as error:
                    if error.code != "project_not_found":
                        raise
                else:
                    raise AppError(409, "project_exists", "This Git snapshot and its inputs have already been imported.")
                retain_git_archive(settings, project_id, repository.file)
                try:
                    store.save(graph)
                except Exception:
                    git_source_archive_path(settings, project_id).unlink(missing_ok=True)
                    raise

        return analyze(repository, requirements, mappings, settings, store,
                       project_id=project_id, git_revision=revision, publish=publish)
    finally:
        repository.file.close()
