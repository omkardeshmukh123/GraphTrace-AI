"""Run live OpenAI generation and embeddings using an isolated synthetic project."""

import argparse
from io import BytesIO
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch
from zipfile import ZipFile

import httpx
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.app.provider import ProviderRuntime


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--live", action="store_true", help="Authorize metered OpenAI requests for synthetic data.")
    if not parser.parse_args().live:
        parser.error("--live is required")

    settings = Settings()
    if settings.ai_provider != "openai" or not settings.openai_api_key.get_secret_value().strip():
        parser.error("Configure the OpenAI provider and its API key in the local environment.")

    review_fields = ("owner", "timestamp", "reason", "outcome", "policy", "record", "trace", "channel")
    docs = [
        "# Session renewal\nThe session renewal window is exactly 15 minutes. "
        "See `app.py::renew_session` for the bound.",
        "# Botanical inventory\nCount potted orchids in the greenhouse and record the color of each flower.",
    ]
    for field in review_fields:
        docs.append(f"# Review field {field}\nThe training ledger attaches {field} to `app.py::renew_session`.\n"
                    + "\n".join(f"Scenario {number} records the {field} in the temporary training ledger. "
                                "Review that entry after a simulated renewal and before closing the exercise."
                                for number in range(1, 13)))
    archive = BytesIO()
    with ZipFile(archive, "w") as zipped:
        zipped.writestr("app.py", "def renew_session():\n    return 15\n")
        zipped.writestr("guide.md", "\n\n".join(docs))
    files = {
        "repository": ("synthetic.zip", archive.getvalue()),
        "requirements": ("requirements.md", b"## REQ-001: Session renewal window"),
        "mappings": ("mappings.json", b'[{"requirement":"REQ-001","implementation":"app.py::renew_session"}]'),
    }
    calls = []

    class ObservedProvider(ProviderRuntime):
        def post(self, url, *, stage, **kwargs):
            observation = {"stage": stage}
            calls.append(observation)
            try:
                response = super().post(url, stage=stage, **kwargs)
            except httpx.HTTPError as error:
                observation["failure_type"] = type(error).__name__
                raise
            observation["http_status"] = response.status_code
            if response.is_error:
                error = response.json().get("error", {})
                observation["error_code"] = error.get("code")
                observation["error_param"] = error.get("param")
            else:
                observation["usage"] = response.json().get("usage")
            return response

    output = {"generation_model": settings.openai_model, "embedding_model": settings.openai_embedding_model}
    with TemporaryDirectory(prefix="graphtrace-live-ai-") as directory, patch(
        "backend.app.main.ProviderRuntime", ObservedProvider
    ):
        settings = settings.model_copy(update={
            "store": "local", "data_dir": Path(directory), "ai_provider": "openai",
            "parser": "backend.artifact_intelligence.pipeline:parse_project",
        })
        with TestClient(create_app(settings)) as client:
            project = client.post("/projects/analyze", files=files)
            project.raise_for_status()
            root = f"/projects/{project.json()['id']}"
            first = client.post(f"{root}/ask", json={"question": "For REQ-001, how many minutes is the renewal window?"})
            first.raise_for_status()
            answers = [first.json()["answer"]]
            if answers[0]["status"] == "generated":
                second = client.post(f"{root}/ask", json={"question": "State the REQ-001 renewal window in minutes."})
                second.raise_for_status()
                answers.append(second.json()["answer"])
            output["generation"] = [
                {"status": answer["status"], "usage": answer.get("usage"),
                 "contains_expected_duration": any("15 minute" in claim["text"].casefold()
                                                  for claim in answer.get("claims", []))}
                for answer in answers
            ]
            search = client.post(f"{root}/documentation/search", json={"search": "duration for extending a sign-in"})
            search.raise_for_status()
            results = search.json()
            output["semantic_search"] = {
                "mode": results["search_mode"],
                "top_sections": [node["name"] for node in results["sections"][:3]],
            }
    output["provider_calls"] = calls
    print(json.dumps(output, indent=2))
    generation_ok = len(answers) == 2 and all(
        answer["status"] == "generated" and answer["contains_expected_duration"]
        for answer in output["generation"]
    )
    semantic_ok = results["search_mode"] == "semantic" and (
        output["semantic_search"]["top_sections"][:1] == ["Session renewal"]
    )
    if not generation_ok or not semantic_ok:
        raise SystemExit(1)


if __name__ == "__main__":
    main()
