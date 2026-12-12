"""Shared synchronous provider connections and admission control."""

from contextlib import contextmanager
from threading import BoundedSemaphore

import httpx


class ProviderBusy(Exception):
    pass


class ProviderRuntime:
    def __init__(self, settings):
        self.settings = settings
        self._active = BoundedSemaphore(settings.provider_concurrency)
        self._admitted = BoundedSemaphore(settings.provider_concurrency + settings.provider_queue_size)
        self.client = httpx.Client(
            trust_env=False,
            limits=httpx.Limits(max_connections=settings.provider_concurrency,
                                max_keepalive_connections=settings.provider_concurrency),
        )

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.client.close()

    @contextmanager
    def slot(self):
        if not self._admitted.acquire(blocking=False):
            raise ProviderBusy
        try:
            if not self._active.acquire(timeout=self.settings.provider_queue_timeout_seconds):
                raise ProviderBusy
            try:
                yield
            finally:
                self._active.release()
        finally:
            self._admitted.release()

    def post(self, url, *, stage, **kwargs):
        settings = self.settings
        read_timeout = (settings.provider_embedding_timeout_seconds if stage == "embedding"
                        else settings.provider_generation_timeout_seconds)
        timeout = httpx.Timeout(read_timeout, connect=settings.provider_connect_timeout_seconds)
        with self.slot():
            return self.client.post(url, timeout=timeout, **kwargs)
