"""Project-scoped semantic ranking over stored documentation sections."""

from hashlib import sha256
from math import hypot, isfinite
from threading import Lock

import httpx

from backend.app.config import Settings
from backend.app.models import Node


def _embed(settings: Settings, inputs: list[str]) -> list[tuple[float, ...]]:
    if settings.ai_provider == "ollama":
        response = httpx.post("http://127.0.0.1:11434/api/embed", timeout=120, json={
            "model": settings.ollama_embedding_model, "input": inputs, "truncate": False,
        })
        response.raise_for_status()
        vectors = response.json()["embeddings"]
    else:
        key = settings.openai_api_key.get_secret_value().strip()
        if not key:
            raise ValueError("Missing OpenAI API key")
        response = httpx.post("https://api.openai.com/v1/embeddings", timeout=120,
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
    def __init__(self, settings: Settings):
        self.settings = settings
        self._lock = Lock()
        self._sections = {}
        self._queries = {}

    def discard(self, project_id: str):
        with self._lock:
            self._sections.pop(project_id, None)
            self._queries.pop(project_id, None)

    def rank(self, project_id: str, sections: list[Node], search: str) -> list[Node]:
        if not sections:
            return sections
        with self._lock:
            cached = self._sections.setdefault(project_id, {})
            candidates = {}
            pending = []
            inputs = []
            for section in sections:
                text = f"{section.name}\n{section.properties.get('path', '')}\n{section.properties.get('text', '')}"
                fingerprint = sha256(text.encode()).digest()
                entry = cached.get(section.id)
                if entry and entry[0] == fingerprint:
                    candidates[section.id] = entry[1]
                    continue
                start = len(inputs)
                # Chunk all text for provider context windows and batch requests.
                inputs.extend(text[i:i + 1000] for i in range(0, len(text), 1000))
                pending.append((section.id, fingerprint, start, len(inputs)))
            vectors = [vector for i in range(0, len(inputs), 64)
                       for vector in _embed(self.settings, inputs[i:i + 64])]
            for section_id, fingerprint, start, end in pending:
                candidates[section_id] = vectors[start:end]
                cached[section_id] = fingerprint, candidates[section_id]

            # Keep the current query across page requests without indexing query history.
            search = search.strip()
            query_entry = self._queries.get(project_id)
            if not query_entry or query_entry[0] != search:
                query_entry = search, _embed(self.settings, [search])[0]
                self._queries[project_id] = query_entry
            query = query_entry[1]

        def score(section):
            return max(sum(left * right for left, right in zip(query, vector, strict=True))
                       for vector in candidates[section.id])

        return sorted(sections, key=score, reverse=True)
