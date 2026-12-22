"""Read-only GitHub transport for the local committed-snapshot pipeline."""

import base64
import hashlib
import os
import re
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Lock

from backend.app.errors import AppError
from backend.app.git_repository import GIT_SOURCE_LOCK, LocalGitRepository, analyze_git_repository


GITHUB_URL = re.compile(r"https://github\.com/([A-Za-z0-9-]+)/([A-Za-z0-9_.-]+)/?", re.ASCII | re.IGNORECASE)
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


def _cache_location(url, settings):
    key = hashlib.sha256(url.encode("ascii")).hexdigest()
    return settings.data_dir.resolve() / "github-repositories" / key, key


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
    size = sum(file.stat().st_size for file in (destination / ".git").rglob("*") if file.is_file())
    if size > settings.max_extracted_bytes:
        raise AppError(413, "github_cache_too_large", "Downloaded Git history exceeds the configured repository size limit.")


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
            location.parent.mkdir(parents=True, exist_ok=True)
            # A failed download leaves the last inspected cache intact.
            with TemporaryDirectory(prefix="download-", dir=location.parent) as temp:
                staging = Path(temp) / "repository"
                clone_github(url, staging, settings)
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
