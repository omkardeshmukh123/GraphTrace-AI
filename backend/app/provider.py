"""Shared async connections behind the synchronous project query API."""

import asyncio
from concurrent.futures import wait
from contextlib import ExitStack, contextmanager
from contextvars import ContextVar
from functools import wraps
from threading import BoundedSemaphore, Event

import httpx
from anyio import fail_after
from anyio.from_thread import start_blocking_portal
from starlette.concurrency import run_in_threadpool


_disconnect = ContextVar("provider_disconnect", default=None)


def cancel_on_disconnect(handler):
    """Keep the request receive channel on its ASGI loop, after body validation."""
    @wraps(handler)
    async def run(*args, **kwargs):
        request = kwargs["request"]
        disconnected = Event()
        token = _disconnect.set(disconnected)
        try:
            task = asyncio.create_task(run_in_threadpool(handler, *args, **kwargs))
            while not task.done():
                done, _ = await asyncio.wait([task], timeout=0.1)
                if not done and await request.is_disconnected():
                    disconnected.set()
                    break
            return await task
        finally:
            disconnected.set()
            _disconnect.reset(token)
    return run


class ProviderBusy(Exception):
    pass


class ProviderRuntime:
    def __init__(self, settings, *, transport=None):
        self.settings = settings
        self._active = BoundedSemaphore(settings.provider_concurrency)
        self._admitted = BoundedSemaphore(settings.provider_concurrency + settings.provider_queue_size)
        self.client = httpx.AsyncClient(
            transport=transport,
            trust_env=False,
            limits=httpx.Limits(max_connections=settings.provider_concurrency,
                                max_keepalive_connections=settings.provider_concurrency),
        )

    def __enter__(self):
        with ExitStack() as stack:
            self._portal = stack.enter_context(start_blocking_portal())
            self._portal.call(self.client.__aenter__)
            stack.callback(self._portal.call, self.client.aclose)
            self._lifetime = stack.pop_all()
        return self

    def __exit__(self, *_):
        self._lifetime.close()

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
        timeout = httpx.Timeout(read_timeout, connect=min(read_timeout, settings.provider_connect_timeout_seconds))

        async def send():
            try:
                # httpx read timeouts alone restart for each received chunk.
                with fail_after(read_timeout):
                    return await self.client.post(url, timeout=timeout, **kwargs)
            except TimeoutError as exc:
                raise httpx.ReadTimeout("Provider request exceeded its total time budget") from exc

        stopped = _disconnect.get()
        if stopped is not None and stopped.is_set():
            raise httpx.RequestError("Client disconnected")
        with self.slot():
            if stopped is None:
                return self._portal.call(send)
            if stopped.is_set():
                raise httpx.RequestError("Client disconnected")
            future = self._portal.start_task_soon(send)
            while not wait([future], timeout=0.05).done:
                if stopped.is_set():
                    future.cancel()
                    raise httpx.RequestError("Client disconnected")
            return future.result()
