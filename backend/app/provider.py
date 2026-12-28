"""Shared async connections behind the synchronous project query API."""

import asyncio
import json
from dataclasses import dataclass, field
from math import ceil
from collections import OrderedDict
from concurrent.futures import wait
from contextlib import ExitStack, contextmanager
from threading import Lock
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


_allowance = ContextVar("ask_allowance", default=None)


@contextmanager
def request_budget(limit, max_cost=None):
    """One allowance shared by request tasks, including copied thread contexts."""
    token = _allowance.set(_Budget(limit, max_cost))
    try:
        yield
    finally:
        _allowance.reset(token)


@dataclass
class _Budget:
    calls: int | None
    remaining: int | None
    lock: Lock = field(default_factory=Lock)


def charge_call(cost=0):
    allowance = _allowance.get()
    if allowance is not None:
        with allowance.lock:
            if allowance.calls == 0:
                raise ProviderBusy("Provider call limit reached")
            if allowance.remaining is not None:
                if cost is None or cost > allowance.remaining:
                    raise ProviderBusy("Provider cost allowance exceeded or unpriced")
                allowance.remaining -= cost
            if allowance.calls is not None:
                allowance.calls -= 1


def estimate_reservation(settings, stage, payload):
    """Conservative local reserve in microdollars, independent of provider billing."""
    if settings.ai_provider != "openai":
        return 0
    embedding = stage == "embedding"
    rate = settings.embedding_usd_per_million if embedding else settings.input_usd_per_million
    if not rate:
        return None
    # Use encoded bytes plus framing headroom as an upper estimate for text.
    total = (len(json.dumps(payload).encode()) + 256) * rate
    if not embedding:
        if not payload.get("max_output_tokens") or not settings.output_usd_per_million:
            return None
        total += payload["max_output_tokens"] * settings.output_usd_per_million
    return ceil(total)


class AnswerCache:
    """Runtime-local exact matches. Invalidation fences concurrent publishers."""
    def __init__(self, capacity):
        self.capacity = capacity
        self._entries = OrderedDict()
        self._epoch = 0
        self._lock = Lock()

    def epoch(self):
        with self._lock:
            return self._epoch

    def lookup(self, project, digest):
        with self._lock:
            key = (project, digest)
            if key in self._entries:
                self._entries.move_to_end(key)
            return self._epoch, self._entries.get(key)

    def publish(self, project, digest, epoch, content):
        if not self.capacity or len(content) > 65536:
            return
        with self._lock:
            if epoch != self._epoch:
                return
            self._entries[project, digest] = content
            self._entries.move_to_end((project, digest))
            while len(self._entries) > self.capacity:
                self._entries.popitem(last=False)

    def invalidate(self, project):
        with self._lock:
            self._epoch += 1
            for key in list(self._entries):
                if key[0] == project:
                    del self._entries[key]


class ProviderRuntime:
    def __init__(self, settings, *, transport=None):
        self.settings = settings
        self.answers = AnswerCache(settings.answer_cache_entries)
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
            budget = _allowance.get()
            charge_call(estimate_reservation(settings, stage, kwargs["json"])
                        if budget and budget.remaining is not None else 0)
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
