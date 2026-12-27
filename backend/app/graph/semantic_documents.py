"""Project-scoped semantic ranking over stored documentation sections."""

from math import hypot, isfinite
import re
from threading import Lock
from weakref import WeakValueDictionary

import httpx

from backend.app.config import Settings
from backend.app.graph.embedding_cache import EmbeddingCache
from backend.app.models import Node
from backend.app.provider import ProviderRuntime


PASSAGE_LENGTH = 1000
PASSAGE_OVERLAP = 160
COMMON_QUESTION_WORDS = frozenset("a an and are can could do does for how i in is it me of on or the to was what when where which who why with would you".split())


def _terms(text: str) -> set[str]:
    return set(re.findall(r"[^\W_]+", text.casefold()))


def _answer_text(text: str) -> str:
    """Embed statements separately from questions that could echo the query."""
    sentences = re.split(r"(?<=[.!?])[ \t]+|\n", text)
    return "\n".join(sentence for sentence in sentences if not sentence.rstrip().endswith("?"))


def _passages(text: str):
    start = 0
    while start < len(text):
        end = min(start + PASSAGE_LENGTH, len(text))
        if end < len(text):
            for separator in ("\n\n", "\n", " "):
                boundary = text.rfind(separator, start + PASSAGE_LENGTH // 2, end)
                if boundary != -1:
                    end = boundary
                    break
        yield start, end
        if end == len(text):
            return
        start = end - PASSAGE_OVERLAP
        boundary = re.search(r"\s+", text[start:end])
        if boundary and start + boundary.end() < end:
            start += boundary.end()


def _source_excerpt(section: Node, text: str, start: int, end: int) -> dict:
    excerpt = text[start:end]
    start += len(excerpt) - len(excerpt.lstrip())
    end -= len(excerpt) - len(excerpt.rstrip())
    match = {"section_id": section.id, "excerpt": text[start:end]}
    first = section.properties.get("line_start")
    last = section.properties.get("line_end")
    if (start < end and section.properties.get("format") in ("markdown", "rst")
            and isinstance(first, int) and isinstance(last, int) and last - first == text.count("\n")):
        match.update(line_start=first + text.count("\n", 0, start),
                     line_end=first + text.count("\n", 0, end))
    return match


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

    def rank(self, project_id: str, sections: list[Node], search: str, *, min_similarity=0.2, include_score=False) -> list[tuple[Node, dict]]:
        if not sections:
            return []
        inputs = {}
        section_passages = {}
        query_terms = _terms(search)
        query_terms = query_terms - COMMON_QUESTION_WORDS or query_terms
        for section in sections:
            text = str(section.properties.get("text") or "")
            path = section.properties.get("path", "")
            context = f"{section.name}\n{path}"
            embedding_context = str(path) if section.name.rstrip().endswith("?") else context
            passages = []
            for start, end in list(_passages(text)) or [(0, 0)]:
                body = text[start:end]
                passage = f"{embedding_context}\n{_answer_text(body)}"
                key = self.cache.key(passage)
                inputs[key] = passage
                coverage = len(query_terms & _terms(passage)) / len(query_terms) if query_terms else 0
                lexical_match = bool(query_terms) and query_terms <= _terms(f"{context}\n{body}")
                passages.append((start, end, key, coverage, lexical_match))
            section_passages[section.id] = (text, passages)
        query_key = self.cache.key(search)
        passage_keys = tuple(inputs)
        inputs[query_key] = search
        generation = self.cache.generation()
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
        if generation is not None:
            self.cache.write(project_id, generated, generation=generation)

        similarity = {key: sum(left * right for left, right in zip(query, vectors[key], strict=True))
                      for key in passage_keys}
        best_similarity = max(similarity.values(), default=0)
        cutoff = max(min_similarity, best_similarity - 0.25)
        ranked = []
        for section in sections:
            text, passages = section_passages[section.id]
            candidates = []
            for start, end, key, coverage, lexical_match in passages:
                cosine = similarity[key]
                if cosine >= cutoff or lexical_match:
                    score = 0.7 * max(cosine, 0) + 0.3 * coverage
                    candidates.append((score, cosine, start, end))
            if candidates:
                score, _, start, end = max(candidates, key=lambda match: (match[0], match[1], -match[2]))
                match = _source_excerpt(section, text, start, end)
                if include_score:
                    match["ranking_score"] = score
                ranked.append((score, section, match))
        return [(section, match) for _, section, match in sorted(ranked, key=lambda row: -row[0])]
