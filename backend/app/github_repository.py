"""Read-only GitHub transport for the local committed-snapshot pipeline."""

import base64
import configparser
import hashlib
import os
import re
import shutil
import stat
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock

from backend.app.errors import AppError
from backend.app.git_repository import GIT_SOURCE_LOCK, LocalGitRepository, analyze_git_repository


GITHUB_URL = re.compile(r"https://github\.com/([A-Za-z0-9-]+)/([A-Za-z0-9_.-]+)/?", re.ASCII | re.IGNORECASE)
CACHE_ID = re.compile(r"(?:[0-9a-f]{64}|download-[a-z0-9_]{1,64})\Z")
GITHUB_LOCK = Lock()


def canonical_github_url(value: str) -> str:
    match = GITHUB_URL.fullmatch(value.strip())
    if match:
        owner, name = (part.lower() for part in match.groups())
        if name.endswith(".git"):
            name = name[:-4]
        if name and name not in {".", ".."} and len(owner) <= 39 and len(name) <= 100:
            return f"https://github.com/{owner}/{name}"
    raise AppError(422, "github_url_invalid", "Enter an HTTPS GitHub repository URL, such as https://github.com/owner/repository.")


def _cache_root(settings):
    root = settings.data_dir.resolve() / "github-repositories"
    if root.is_symlink() or (root.exists() and (not root.is_dir() or root.resolve() != root)):
        raise AppError(409, "github_cache_path_invalid", "The GitHub cache directory is not a regular local directory.")
    return root


def _cache_location(url, settings):
    key = hashlib.sha256(url.encode("ascii")).hexdigest()
    return _cache_root(settings) / key, key


def _directory_bytes(directory: Path) -> int:
    """Count regular file bytes without following links or Windows junctions."""
    total = 0
    pending = [directory]
    try:
        while pending:
            path = pending.pop()
            info = path.lstat()
            if (stat.S_ISLNK(info.st_mode) or
                    getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT):
                raise AppError(409, "github_cache_path_invalid", "GitHub cache contains a filesystem link.")
            if stat.S_ISDIR(info.st_mode):
                pending.extend(path.iterdir())
            elif stat.S_ISREG(info.st_mode):
                total += info.st_size
            else:
                raise AppError(409, "github_cache_path_invalid", "GitHub cache contains an unsupported filesystem entry.")
    except OSError as exc:
        raise AppError(503, "github_cache_unavailable", "Could not read the local GitHub cache.") from exc
    return total


def _repository_url(directory):
    # Existing caches predate a manifest. Read only the origin of the clone
    # created by GraphTrace and verify that its identity matches the directory.
    config = configparser.ConfigParser(interpolation=None, strict=False)
    try:
        config.read(directory / ".git" / "config", encoding="utf-8")
        url = canonical_github_url(config.get('remote "origin"', "url", fallback=""))
        if hashlib.sha256(url.encode("ascii")).hexdigest() == directory.name:
            return url
    except (AppError, configparser.Error, OSError, UnicodeError):
        pass
    return None


def _cache_inventory(settings):
    root = _cache_root(settings)
    repositories = []
    if root.exists():
        for path in sorted(root.iterdir()):
            if not CACHE_ID.fullmatch(path.name):
                continue
            if not path.is_dir() or path.resolve() != path:
                raise AppError(409, "github_cache_path_invalid", "GitHub cache entry is not a regular local directory.")
            size = _directory_bytes(path)
            url = _repository_url(path)
            name = (url.removeprefix("https://github.com/") if url else
                    "Interrupted download" if path.name.startswith("download-") else "Unidentified repository")
            repositories.append({"id": path.name, "repository_url": url, "name": name, "size_bytes": size})
    return {"repositories": repositories, "total_bytes": sum(entry["size_bytes"] for entry in repositories),
            "limit_bytes": settings.github_cache_max_bytes}


def list_github_cache(settings):
    with GITHUB_LOCK:
        return _cache_inventory(settings)


def _remove_readonly(function, path, error):
    if not isinstance(error[1], PermissionError):
        raise error[1]
    os.chmod(path, stat.S_IRWXU)
    function(path)


def clear_github_cache(cache_id, settings):
    if not CACHE_ID.fullmatch(cache_id):
        raise AppError(422, "github_cache_id_invalid", "Select a valid repository cache entry.")
    with GITHUB_LOCK, GIT_SOURCE_LOCK:
        root = _cache_root(settings)
        target = root / cache_id
        if not target.exists() and not target.is_symlink():
            raise AppError(404, "github_cache_not_found", "The repository cache has already been cleared.")
        if not target.is_dir() or target.resolve() != target or target.parent != root:
            raise AppError(409, "github_cache_path_invalid", "The repository cache is not a regular local directory.")
        _directory_bytes(target)
        try:
            shutil.rmtree(target, onerror=_remove_readonly)
        except OSError as exc:
            raise AppError(503, "github_cache_clear_failed", "Could not clear the repository cache completely. Refresh and retry.") from exc
        return _cache_inventory(settings)


def clone_github(url: str, destination: Path, settings):
    """Clone committed objects without a checkout or inherited Git configuration."""
    env = {key: value for key, value in os.environ.items() if not key.upper().startswith("GIT_")}
    env.update(GIT_CONFIG_NOSYSTEM="1", GIT_CONFIG_GLOBAL=os.devnull, GIT_TERMINAL_PROMPT="0",
               GIT_ALLOW_PROTOCOL="https", GIT_NO_REPLACE_OBJECTS="1", GIT_CONFIG_COUNT="4",
               GIT_CONFIG_KEY_0="credential.helper", GIT_CONFIG_VALUE_0="",
               GIT_CONFIG_KEY_1="http.followRedirects", GIT_CONFIG_VALUE_1="false",
               GIT_CONFIG_KEY_2="http.sslVerify", GIT_CONFIG_VALUE_2="true",
               GIT_CONFIG_KEY_3="core.hooksPath", GIT_CONFIG_VALUE_3=os.devnull)
    token = settings.github_token.get_secret_value()
    if token:
        encoded = base64.b64encode(f"x-access-token:{token}".encode()).decode("ascii")
        env.update(GIT_CONFIG_COUNT="5", GIT_CONFIG_KEY_4="http.https://github.com/.extraHeader",
                   GIT_CONFIG_VALUE_4=f"Authorization: Basic {encoded}")
    try:
        subprocess.run(["git", "--no-pager", "clone", "--no-checkout", "--no-recurse-submodules",
                        "--depth=100", "--no-single-branch", "--no-tags", "--template=", "--",
                        url + ".git", str(destination)], env=env, cwd=destination.parent,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       timeout=settings.git_timeout_seconds, check=True)
    except FileNotFoundError as exc:
        raise AppError(503, "git_unavailable", "Git is not installed or available on PATH.") from exc
    except subprocess.TimeoutExpired as exc:
        raise AppError(504, "github_timeout", "GitHub download exceeded the configured Git timeout.") from exc
    except subprocess.CalledProcessError as exc:
        raise AppError(422, "github_download_failed", "Could not download the repository. Check its URL, access token and network connection.") from exc


def cached_github_repository(value, settings):
    url = canonical_github_url(value)
    location, key = _cache_location(url, settings)
    if not location.is_dir():
        raise AppError(409, "github_inspection_required", "Inspect the GitHub repository before importing its commits.")
    # Admit only the repository downloaded into GraphTrace's own cache.
    approved = settings.model_copy(update={"git_repository_roots": [location]})
    repo = LocalGitRepository(str(location), approved)
    repo.key = key
    repo.repository_url = url
    repo.repository_name = url.removeprefix("https://github.com/")
    return repo


def inspect_github(value, ref, settings, refresh=True):
    url = canonical_github_url(value)
    location, _ = _cache_location(url, settings)
    with GITHUB_LOCK:
        if refresh or not location.exists():
            inventory = _cache_inventory(settings)
            previous_size = next((entry["size_bytes"] for entry in inventory["repositories"]
                                  if entry["id"] == location.name), 0)
            remaining = settings.github_cache_max_bytes - inventory["total_bytes"] + previous_size
            limit_message = "GitHub cache storage limit reached. Clear downloaded repository history from Projects > Repository cache, or increase GRAPHTRACE_GITHUB_CACHE_MAX_BYTES."
            if remaining <= 0:
                raise AppError(413, "github_cache_limit", limit_message)
            location.parent.mkdir(parents=True, exist_ok=True)
            # A failed download leaves the last inspected cache intact.
            with TemporaryDirectory(prefix="download-", dir=location.parent) as temp:
                staging = Path(temp) / "repository"
                clone_github(url, staging, settings)
                size = _directory_bytes(staging)
                if size > settings.max_extracted_bytes:
                    raise AppError(413, "github_cache_too_large", "Downloaded Git history exceeds the configured repository size limit.")
                if size > remaining:
                    raise AppError(413, "github_cache_limit", limit_message)
                approved = settings.model_copy(update={"git_repository_roots": [staging]})
                LocalGitRepository(str(staging), approved).resolve(ref)
                previous = Path(temp) / "previous"
                with GIT_SOURCE_LOCK:
                    if location.exists():
                        os.replace(location, previous)
                    try:
                        os.replace(staging, location)
                    except OSError:
                        if previous.exists():
                            os.replace(previous, location)
                        raise
        return cached_github_repository(url, settings).inspect(ref)


def analyze_github(value, commit, baseline, requirements, mappings, settings, store):
    with GITHUB_LOCK:
        repo = cached_github_repository(value, settings)
        return analyze_git_repository(repo, commit, baseline, requirements, mappings, settings, store)


def start_github_job(value, commit, baseline, requirements, mappings, settings, jobs, key):
    with GITHUB_LOCK:
        repo = cached_github_repository(value, settings)
        return jobs.start_git(key, repo, commit, baseline, requirements, mappings)
