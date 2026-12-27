import asyncio
import sqlite3
import subprocess
import sys
from contextlib import closing
from threading import Event

import httpx
import pytest

from backend.app.config import Settings
from backend.app.graph.embedding_cache import EmbeddingCache
from backend.app.provider import ProviderRuntime


@pytest.mark.parametrize("stage", ["generation", "embedding"])
def test_total_deadline_cancels_slow_stream_and_releases_slot(stage):
    settings = Settings(_env_file=None, provider_concurrency=1,
                        provider_generation_timeout_seconds=0.12, provider_embedding_timeout_seconds=0.12)
    closed = Event()

    class Trickle(httpx.AsyncByteStream):
        async def __aiter__(self):
            for _ in range(50):
                yield b"x"
                await asyncio.sleep(0.02)

        async def aclose(self):
            closed.set()

    async def respond(request):
        if request.url.path == "/slow":
            return httpx.Response(200, stream=Trickle())
        return httpx.Response(200, json={"ok": True})

    with ProviderRuntime(settings, transport=httpx.MockTransport(respond)) as runtime:
        with pytest.raises(httpx.TimeoutException):
            runtime.post("http://localhost/slow", stage=stage)
        assert closed.is_set()
        assert runtime.post("http://localhost/fast", stage=stage).json()["ok"]


def test_cache_disk_budget_and_reclamation(tmp_path):
    cache = EmbeddingCache(Settings(_env_file=None, data_dir=tmp_path, embedding_cache_bytes=65536))
    for i in range(5):
        cache.write("p", {cache.key(str(i * 150 + n)): (1, 2, 3) for n in range(150)})
    assert cache.path.stat().st_size <= 65536
    assert cache.key("749") in cache.read("p", [cache.key("749")])
    cache.discard("p")
    assert cache.path.stat().st_size < 65536


def test_bad_cache_rows_do_not_become_evidence(tmp_path):
    cache = EmbeddingCache(Settings(_env_file=None, data_dir=tmp_path))
    cache.write("p", {"key": [1, 0]})
    with closing(cache.connect()) as db, db:
        db.execute("UPDATE vectors SET value='[true, false]'")
    assert cache.read("p", ["key"]) == {}
    cache.path.write_bytes(b"broken index")
    cache.write("p", {"new": [1, 0]})
    assert cache.read("p", ["new"]) == {"new": (1, 0)}
    cache.path.write_bytes(b"second damaged database")
    cache.write("p", {"second": [1, 0]})
    cache.discard("p")
    assert cache.generation() is None
    assert len(list(tmp_path.glob("*.corrupt"))) == 1


def test_delete_invalidates_inflight_embeddings_across_instances(tmp_path):
    settings = Settings(_env_file=None, data_dir=tmp_path)
    first, second = EmbeddingCache(settings), EmbeddingCache(settings)
    first.write("other", {"keep": [1, 0]})
    epoch = first.generation()
    second.discard("p")
    first.write("p", {"old": [1, 0]}, generation=epoch)
    assert second.read("p", ["old"]) == {}
    second.write("p", {"new": [0, 1]}, generation=second.generation())
    assert first.read("p", ["new"]) == {"new": (0, 1)}
    assert first.read("other", ["keep"]) == {"keep": (1, 0)}


def test_separate_process_cannot_repopulate_deleted_vectors(tmp_path):
    cache = EmbeddingCache(Settings(_env_file=None, data_dir=tmp_path))
    cache.write("p", {"before": [1, 0]})
    epoch = cache.generation()
    assert epoch is not None
    script = """
import sys
from pathlib import Path
from backend.app.config import Settings
from backend.app.graph.embedding_cache import EmbeddingCache
cache = EmbeddingCache(Settings(_env_file=None, data_dir=Path(sys.argv[1])))
assert cache.read("p", ["before"]) == {"before": (1, 0)}
cache.discard("p")
cache.write("p", {"new": [0, 1]})
"""
    subprocess.run([sys.executable, "-c", script, str(tmp_path)], check=True, timeout=15)
    cache.write("p", {"late": [1, 0]}, generation=epoch)
    assert cache.read("p", ["late", "before", "new"]) == {"new": (0, 1)}


def test_disconnect_stops_active_provider_request():
    from backend.app.provider import cancel_on_disconnect

    started, stopped = Event(), Event()

    class Browser:
        async def is_disconnected(self):
            return started.is_set()

    async def respond(request):
        if request.url.path == "/fast":
            return httpx.Response(200)
        started.set()
        try:
            await asyncio.sleep(5)
        finally:
            stopped.set()
        return httpx.Response(200)

    with ProviderRuntime(Settings(_env_file=None, provider_concurrency=1),
                         transport=httpx.MockTransport(respond)) as runtime:
        @cancel_on_disconnect
        def ask(request):
            return runtime.post("http://localhost/slow", stage="generation")

        with pytest.raises(httpx.RequestError):
            asyncio.run(ask(request=Browser()))
        assert stopped.wait(1)
        assert runtime.post("http://localhost/fast", stage="generation").status_code == 200


def test_source_limit_rejects_new_archive_and_preserves_old(tmp_path):
    from io import BytesIO
    from backend.app.errors import AppError
    from backend.app.source_retention import retain_git_archive, git_source_archive_path

    settings = Settings(_env_file=None, data_dir=tmp_path, retained_source_max_bytes=10)
    retain_git_archive(settings, "original", BytesIO(b"123456"))
    with pytest.raises(AppError) as error:
        retain_git_archive(settings, "later", BytesIO(b"abcde"))
    assert error.value.status == 507
    assert git_source_archive_path(settings, "original").read_bytes() == b"123456"
    assert not git_source_archive_path(settings, "later").exists()
    retain_git_archive(settings, "original", BytesIO(b"123456"))
    retain_git_archive(settings, "later", BytesIO(b"1234"))
    assert git_source_archive_path(settings, "later").read_bytes() == b"1234"
