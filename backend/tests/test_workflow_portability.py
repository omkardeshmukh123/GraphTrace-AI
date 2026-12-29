"""Offline Q4/Q5 replay using an independent, deliberately renamed source fixture."""

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.tests.test_hardening import PARSER, archive


@pytest.fixture(scope="module")
def depot(tmp_path_factory):
    files = {
        "entry.py": (
            "from fastapi import FastAPI\nfrom incoming import parcels\n"
            "app = FastAPI()\napp.include_router(parcels, prefix='/v2')\n"
        ),
        "incoming.py": (
            "from fastapi import APIRouter, UploadFile\nfrom vault import unpack\n"
            "parcels = APIRouter()\n"
            "@parcels.put('/load')\nasync def accept(bundle: UploadFile):\n"
            "    return unpack(bundle.file)\n"
            "@parcels.post('/batch')\ndef batch(archive: UploadFile):\n"
            "    return pool.submit(background, archive)\n"
            "def background(data): return unpack(data)\n"
            "@parcels.post('/photo')\ndef avatar(photo: UploadFile): return photo\n"
            "def run(): pass\ndef graph(): pass\n"
        ),
        "vault.py": (
            "from zipfile import ZipFile\n"
            "def unpack(stream):\n    with ZipFile(stream) as bundle:\n"
            "        return catalogue(bundle.namelist())\n"
            "def catalogue(entries):\n    label = 'queue.submit(other, data)'\n"
            "    return index.save(entries)  # other.save(fake)\n"
        ),
        "tests/test_depot.py": (
            "def test_accept(client): client.put('/v2/load', files={})\n"
            "def test_batch(client): client.post('/v2/batch')\n"
            "def test_wrong_method(client): client.post('/v2/load')\n"
            "def test_other(client): client.put('/v2/load/more')\n"
            "def test_comment(): pass  # client.put('/v2/load')\n"
            "def test_text(): return \"client.put('/v2/load')\"\n"
        ),
    }
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path_factory.mktemp("depot"),
                        parser=PARSER, ai_provider="openai", openai_api_key="")
    with TestClient(create_app(settings)) as client:
        response = client.post("/projects/analyze", files=archive(files))
        assert response.status_code == 201, response.text
        project = response.json()["id"]

        def ask(question):
            result = client.post(f"/projects/{project}/ask", json={"question": question})
            result.raise_for_status()
            return result.json()

        yield ask, files, client.app.state.store.get(project)


def test_offline_archive_replay_fails_closed(depot, tmp_path, monkeypatch, capsys):
    import hashlib
    import json
    import sys
    from zipfile import ZipFile

    from scripts.verify_upload_workflow import main
    _, files, _ = depot
    snapshot = tmp_path / "sample.zip"
    with ZipFile(snapshot, "w") as archive:
        for path, contents in files.items():
            archive.writestr(path, contents)
    argv = ["verify_upload_workflow", "--archive", str(snapshot), "--route", "PUT /v2/load",
            "--handler", "incoming.py::accept", "--sink", "vault.py::catalogue", "--test", "test_accept", "--sha256"]
    monkeypatch.setattr(sys, "argv", [*argv, "0" * 64])
    with pytest.raises(SystemExit) as error:
        main()
    assert error.value.code == 2
    monkeypatch.setattr(sys, "argv", [*argv, hashlib.sha256(snapshot.read_bytes()).hexdigest()])
    capsys.readouterr()
    main()
    report = json.loads(capsys.readouterr().out)
    assert report["provider_calls"] == 0
    assert report["passed"]


def test_clipped_evidence_cites_only_complete_snapshot_lines():
    from types import SimpleNamespace

    from backend.app.graph.retrieval import _source, bound_evidence
    from scripts.verify_upload_workflow import matches_source

    source = "def store():\n    data = read()\n    repo.save(data)"
    node = SimpleNamespace(id="example", name="store", properties={"source_excerpt": {
        "status": "available", "path": "x.py", "line_start": 2, "line_end": 4,
        "text": source[:-5], "truncated": True,
    }})
    row = _source(node)
    original = {"x.py": "# module\n" + source}
    assert matches_source(row, original)
    assert row["line_end"] == 3
    evidence = {"status": "resolved", "highlights": [row], "truncated": True}
    bound_evidence(evidence, 1, 17)
    assert matches_source(row, original)
    assert row["line_end"] == 2
    assert evidence["truncated"]
    assert not matches_source(row, {"x.py": "# module\ndef unsafe():\n"})


def test_depot_upload_records_storage_and_scope(depot):
    ask, files, _ = depot
    reply = ask("4) Trace a ZIP upload from the API route to graph storage. Show me the code.")
    evidence = reply["evidence"]
    assert evidence["status"] == "resolved"
    assert evidence["entity"]["name"] == "accept"
    rows = evidence["highlights"]
    storage = next(item for item in rows if item["name"] == "catalogue")
    assert [part["name"] for part in storage["graph_path"]] == ["PUT /v2/load", "accept", "unpack", "catalogue"]
    assert storage["edge_types"] == ["DEPENDS_ON", "CALLS", "CALLS"]
    assert "index.save" in str(reply["answer"]["claims"])
    assert "callback" not in str(reply["answer"]["claims"])
    for item in rows:
        if item["excerpt"]:
            lines = files[item["path"]].splitlines()
            assert item["excerpt"] == "\n".join(lines[item["line_start"] - 1:item["line_end"]])
    scoped = ask("If I change incoming.py::accept, what could break and which tests should I run?")
    assert scoped["evidence"]["entity"]["id"] == evidence["entity"]["id"]
    assert {item["name"] for item in scoped["evidence"]["highlights"]} == {"PUT /v2/load", "test_accept"}
    assert not scoped["evidence"]["tests"]
    chosen = ask("Which tests should I run if I change @incoming.py::accept?")
    assert chosen["evidence"]["entity"]["id"] == scoped["evidence"]["entity"]["id"]
    assert [item["name"] for item in chosen["evidence"]["highlights"]] == ["PUT /v2/load", "test_accept"]
    assert "Review PUT /v2/load" in str(chosen["answer"]["claims"])


def test_depot_explicit_route_overrides_inferred_choice(depot):
    ask, _, _ = depot
    explicit = ask("Trace the ZIP upload through POST /v2/batch to storage.")
    assert explicit["evidence"]["entity"]["name"] == "batch"
    assert "pool.submit" in str(explicit["evidence"]["highlights"])
    assert ask("Trace the ZIP upload through POST /v2/load to storage.")["evidence"]["status"] == "no_entity"
    assert ask("If I change the upload handler, what could break?")["evidence"]["status"] == "ambiguous"
    assert ask("Trace a ZIP upload from PUT /v2/load and POST /v2/batch to storage.")["evidence"]["status"] == "ambiguous"
    focus = ask("Trace a ZIP upload from POST /v2/photo to storage.")["evidence"]
    assert focus["status"] == "no_entity"
    scoped = ask("Which tests should I run if I change the upload handler on PUT /v2/load?")["evidence"]
    assert scoped["entity"]["name"] == "accept"
    assert [item["name"] for item in scoped["highlights"]] == ["PUT /v2/load", "test_accept"]


def test_action_words_are_commands_except_when_the_symbol_is_explicit(depot):
    ask, _, _ = depot
    assert ask("What does @run do?")["evidence"]["entity"]["name"] == "run"
    assert ask("Who calls @graph?")["evidence"]["entity"]["name"] == "graph"
    assert ask("Trace the ZIP upload through @batch to storage.")["evidence"]["entity"]["name"] == "batch"
    assert ask("Trace the ZIP upload through @missing to storage.")["evidence"]["status"] == "no_entity"


def test_unavailable_explicit_targets_never_invoke_query_rewrite(depot, monkeypatch):
    from backend.app.graph import answers
    ask, _, _ = depot

    def unexpected(*args):
        raise AssertionError("A missing exact target must not be substituted by a generated search plan")

    monkeypatch.setattr(answers, "plan_search", unexpected)
    for question in ("Trace a ZIP upload through POST /v2/load.", "Who calls @does_not_exist?"):
        assert ask(question)["evidence"]["status"] == "no_entity"


def test_external_replay_rejects_wrong_lines_and_wrong_handler(depot):
    from scripts.verify_upload_workflow import check_workflow

    ask, files, graph = depot
    trace = ask("Trace a ZIP upload from the API route to graph storage.")
    review = ask("If I change incoming.py::accept, what could break and which tests should I run?")
    labels = dict(route="PUT /v2/load", handler="incoming.py::accept",
                  sink="vault.py::catalogue", tests=["test_accept"])
    assert check_workflow(graph, trace, review, files, **labels)["passed"]
    from copy import deepcopy
    substituted = deepcopy(trace)
    sink = next(row for row in substituted["evidence"]["highlights"] if row["name"] == "catalogue")
    other = next(row for row in substituted["evidence"]["highlights"] if row["name"] == "accept")
    for key in ("path", "line_start", "line_end", "excerpt"):
        sink[key] = other[key]
    assert not check_workflow(graph, substituted, review, files, **labels)["passed"]
    reversed_impact = deepcopy(review)
    affected = next(row for row in reversed_impact["evidence"]["highlights"] if row["type"] == "API_ENDPOINT")
    affected["graph_path"].reverse()
    assert not check_workflow(graph, trace, reversed_impact, files, **labels)["passed"]
    bad = dict(files, **{"vault.py": "# shifted\n" + files["vault.py"]})
    assert not check_workflow(graph, trace, review, bad, **labels)["passed"]
    labels["handler"] = "incoming.py::batch"
    assert not check_workflow(graph, trace, review, files, **labels)["passed"]


def test_conflicting_archive_handlers_require_a_choice_without_symbol_guessing(depot):
    ask, _files, _graph = depot
    for question in ("What could break if I change the upload handler?",
                     "What is the impact of changing the upload handler?"):
        result = ask(question)["evidence"]
        assert result["status"] == "ambiguous"
        assert {node["name"] for node in result["candidates"]} == {"accept", "batch"}
    resolved = ask("If I change the upload handler on PUT /v2/load, what could break and which tests should I run?")
    assert resolved["evidence"]["entity"]["name"] == "accept"
    assert [row["name"] for row in resolved["evidence"]["highlights"]] == ["PUT /v2/load", "test_accept"]
    assert ask("Trace the ZIP upload through PUT /v2/LOAD to graph storage.")["evidence"]["status"] == "no_entity"
    assert ask("Which functions call run?")["evidence"]["entity"]["name"] == "run"


def test_archive_trace_excludes_examples_and_never_uses_string_literals_as_calls(depot):
    ask, _, _ = depot
    result = ask("Can you walk me through the ZIP upload from the API to storage?")
    assert result["evidence"]["entity"]["name"] == "accept"
    assert result["answer"]["status"] == "generated"
    assert "photo" not in str(result["evidence"]["highlights"])
    assert all(row["name"] != "batch" for row in result["evidence"]["highlights"])


def test_neutral_upload_uses_reachable_zip_reader_and_preserves_method(tmp_path):
    from backend.app.graph.retrieval import retrieve_evidence
    from backend.app.graph.project_evidence import retain_excerpts
    from backend.artifact_intelligence.pipeline import parse_project

    (tmp_path / "transfer.py").write_text(
        "from fastapi import FastAPI, UploadFile\nfrom zipfile import ZipFile\napp = FastAPI()\n"
        "def decode(data):\n    with ZipFile(data) as z:\n        return storage.commit(z.namelist())\n"
        "@app.post('/restore')\n@app.put('/restore')\ndef receive(data: UploadFile): return decode(data.file)\n"
        "@app.post('/image')\ndef picture(data: UploadFile):\n"
        "    # ZipFile(data) is an example only\n    return storage.save(data)\n"
    )
    graph = retain_excerpts(parse_project(project_id="restore", repository_root=tmp_path,
                                          requirements_text=None), tmp_path)
    tie = retrieve_evidence(graph, "Trace a ZIP upload from the API to storage")
    assert tie["status"] == "ambiguous"
    assert {item.name for item in tie["candidates"]} == {"POST /restore", "PUT /restore"}
    trace = retrieve_evidence(graph, "Trace the ZIP upload from PUT /restore to storage")
    assert trace["entity"].name == "receive"
    assert [row["name"] for row in trace["highlights"]] == ["PUT /restore", "receive", "decode"]
    assert retrieve_evidence(graph, "Trace a ZIP upload via POST /image to storage")["status"] == "no_entity"


def test_replay_resolves_only_single_archive_root():
    from scripts.verify_upload_workflow import archive_paths

    assert archive_paths(["repo/", "repo/api.py"])["api.py"] == "repo/api.py"
    assert "api.py" not in archive_paths(["repo/api.py", "other/api.py"])
    assert "api.py" not in archive_paths(["repo/api.py", "repo/api.py"])


def test_threadpool_handoff_has_separate_root_and_real_static_edges(tmp_path):
    files = {
        "app.py": ("from fastapi import FastAPI, UploadFile\nfrom fastapi.concurrency import run_in_threadpool\n"
                   "from storage import import_bundle\napp = FastAPI()\n@app.post('/load')\n"
                   "async def upload(file: UploadFile):\n    if not file.filename.endswith('.zip'): return None\n"
                   "    return await run_in_threadpool(\n        import_bundle, await file.read())\n"),
        "storage.py": ("def import_bundle(data): return decode(data)\n"
                       "def decode(data): return record(data)\n"
                       "def record(data): return store.save(data)\n"),
    }
    settings = Settings(_env_file=None, store="local", data_dir=tmp_path, parser=PARSER,
                        ai_provider="openai", openai_api_key="")
    with TestClient(create_app(settings)) as client:
        response = client.post("/projects/analyze",files=archive(files))
        response.raise_for_status()
        project_id = response.json()["id"]
        result = client.post(f"/projects/{project_id}/ask",json={"question":"Trace a ZIP upload from route to storage."}).json()
        assert result["evidence"]["entity"]["name"] == "upload"
        rows = result["evidence"]["highlights"]
        sink = next(row for row in rows if row["name"]=="record")
        assert [node["name"] for node in sink["graph_path"]] == ["import_bundle","decode","record"]
        assert sink["edge_types"] == ["CALLS","CALLS"]
        assert any(sink["id"] in claim["citations"] for claim in result["answer"]["claims"])
        assert any("callback" in claim["text"] and "unverified" in claim["text"] for claim in result["answer"]["claims"])
        from scripts.verify_upload_workflow import check_workflow
        review = client.post(f"/projects/{project_id}/ask", json={
            "question":"If I change app.py::upload, what could break and which tests should I run?"}).json()
        graph = client.app.state.store.get(project_id)
        labels = dict(route="POST /load", handler="app.py::upload", sink="storage.py::record", tests=[])
        assert not check_workflow(graph, result, review, files, **labels)["passed"]
        assert check_workflow(graph, result, review, files, callback="storage.py::import_bundle", **labels)["passed"]
        assert not check_workflow(graph, result, review, files, callback="storage.py::decode", **labels)["passed"]


def test_threadpool_resolution_rejects_shadowing_and_unrelated_modules():
    from backend.app.graph.retrieval import _imported_callback
    from types import SimpleNamespace
    helper = SimpleNamespace(type="FUNCTION", name="save", properties={"path":"src/vault.py"})
    source = ["from starlette.concurrency import run_in_threadpool","from .vault import save",
              "async def handler(file):", "    return await run_in_threadpool(save, file)"]
    assert _imported_callback({"a":helper},"src/router.py",source,3,4)
    for line in ("async def handler(file, save):","async def handler(file, run_in_threadpool):",
                 "async def handler(file): save = fake"):
        assert _imported_callback({"a":helper},"src/router.py",source[:2]+[line,source[3]],3,4) is None
    assert _imported_callback({"a":helper},"src/router.py",source[:2]+["def save(): pass",*source[2:]],4,5) is None
    assert _imported_callback({"a":helper},"src/router.py",[source[0],"from .unrelated import save",*source[2:]],3,4) is None
