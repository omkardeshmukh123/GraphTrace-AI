"""Project-scoped semantic ranking over stored documentation sections."""

from math import hypot, isfinite
from threading import Lock
from weakref import WeakValueDictionary

import httpx

from backend.app.config import Settings
from backend.app.graph.embedding_cache import EmbeddingCache
from backend.app.models import Node
from backend.app.provider import ProviderRuntime


def _embed(settings: Settings, runtime: ProviderRuntime, inputs: list[str]) -> list[tuple[float, ...]]:
    if settings.ai_provider == "ollama":
        response = runtime.post("http://127.0.0.1:11434/api/embed", stage="embedding", json={
            "model": settings.ollama_embedding_model, "input": inputs, "truncate": False,
        })
        response.raise_for_status()
        vectors = response.json()["embeddings"]
    else:
        key = settings.openai_api_key.get_secret_value().strip()
        if not key:
            raise ValueError("Missing OpenAI API key")
        response = runtime.post("https://api.openai.com/v1/embeddings", stage="embedding",
                              headers={"Authorization": f"Bearer {key}"}, json={
                                  "model": settings.openai_embedding_model, "input": inputs,
                              })
        response.raise_for_status()
        rows = sorted(response.json()["data"], key=lambda item: item["index"])
        if [row["index"] for row in rows] != list(range(len(inputs))):
            raise ValueError("Missing embeddings")
        vectors = [row["embedding"] for row in rows]
    if len(vectors) != len(inputs):
        raise ValueError("Unexpected embedding count")
    normalized = []
    for vector in vectors:
        norm = hypot(*vector)
        if not norm or not isfinite(norm):
            raise ValueError("Invalid embedding")
        normalized.append(tuple(value / norm for value in vector))
    return normalized


class SemanticDocuments:
    def __init__(self, settings: Settings, runtime: ProviderRuntime):
        self.settings = settings
        self.runtime = runtime
        self.cache = EmbeddingCache(settings)
        self._lock = Lock()
        self._projects = WeakValueDictionary()

    def project_lock(self, project_id):
        with self._lock:
            return self._projects.setdefault(project_id, Lock())

    def discard(self, project_id):
        self.cache.discard(project_id)

    def rank(self, project_id: str, sections: list[Node], search: str) -> list[Node]:
        if not sections:
            return sections
        inputs = {}
        section_keys = {}
        for section in sections:
            text = f"{section.name}\n{section.properties.get('path', '')}\n{section.properties.get('text', '')}"
            chunks = [text[start:start + 1000] for start in range(0, len(text), 1000)]
            keys = [self.cache.key(chunk) for chunk in chunks]
            inputs.update(zip(keys, chunks))
            section_keys[section.id] = keys
        query_key = self.cache.key(search)
        inputs[query_key] = search
        vectors = self.cache.read(project_id, inputs)
        missing = [key for key in inputs if key not in vectors]
        generated = {}
        for start in range(0, len(missing), 64):
            keys = missing[start:start + 64]
            output = _embed(self.settings, self.runtime, [inputs[key] for key in keys])
            generated.update(zip(keys, output, strict=True))
        vectors.update(generated)
        query = vectors[query_key]
        if any(len(vector) != len(query) for vector in vectors.values()):
            self.cache.discard(project_id)
            raise ValueError("Embedding dimensions changed")
        self.cache.write(project_id, generated)

        def score(section):
            return max(sum(left * right for left, right in zip(query, vectors[key], strict=True))
                       for key in section_keys[section.id])

        return sorted(sections, key=score, reverse=True)
