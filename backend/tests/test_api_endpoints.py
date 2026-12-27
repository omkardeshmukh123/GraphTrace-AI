from contextlib import ExitStack

import json
import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.tests.test_api import phase4_neo4j_settings
from backend.tests.test_hardening import PARSER, archive


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_composed_endpoint_impact(tmp_path, request, store):
    settings = (Settings(_env_file=None, data_dir=tmp_path, store="local", parser=PARSER)
                if store == "local" else request.getfixturevalue("phase4_neo4j_settings").model_copy(update={"parser": PARSER}))
    files = {
        "README.md": "# Routes\n",
        "backend/main.py": 'from fastapi import FastAPI\nfrom .routes import users as router\n'
                           'app = FastAPI()\napp.include_router(router, prefix="/api/v1")\n',
        "backend/routes.py": 'from fastapi import APIRouter\nusers = APIRouter(prefix="/users")\n'
                             '@users.get("/{id}")\n@users.delete("/{id}")\nasync def shared(id): return 1\n'
                             '@users.get("/health")\ndef health(): return True\n'
                             '@users.get(dynamic_path)\ndef dynamic(): pass\n',
    }
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        def upload():
            result = client.post("/projects/analyze", files={**archive(files),
                "requirements": ("requirements.md", "## REQ-001: User access\n"),
                "mappings": ("mappings.json", json.dumps([{"requirement": "REQ-001",
                                                          "implementation": "backend/routes.py::shared"}]))})
            assert result.status_code == 201, result.text
            root = "/projects/" + result.json()["id"]
            cleanup.callback(client.delete, root)
            return root, client.get(root + "/graph").json()

        baseline, old = upload()
        files["backend/routes.py"] = files["backend/routes.py"].replace("return 1", "return 2")
        current, graph = upload()
        endpoints = {node["name"]: node for node in graph["nodes"] if node["type"] == "API_ENDPOINT"}
        expected = {"GET /api/v1/users/{id}", "DELETE /api/v1/users/{id}"}
        assert set(endpoints) == expected | {"GET /api/v1/users/health"}
        assert len({node["id"] for node in endpoints.values()}) == 3
        handler = next(node for node in graph["nodes"] if node["properties"].get("reference") == "backend/routes.py::shared")
        req = next(node for node in graph["nodes"] if node["type"] == "REQUIREMENT")
        trace = client.get(current + "/traceability/" + req["id"]).json()
        assert {n["name"] for n in trace["nodes"] if n["type"] == "API_ENDPOINT"} == expected
        assert trace["implementation_ids"] == [handler["id"]]
        report = client.get(current + "/impact/" + handler["id"], params={"max_depth": 3}).json()
        affected = [item for item in report["items"] if item["node"]["type"] == "API_ENDPOINT"]
        assert {item["node"]["name"] for item in affected} == expected
        for item in affected:
            edge = item["path"][0]["relationship"]
            assert edge in graph["relationships"] and edge["target"] == handler["id"]
            assert edge["source"] == item["node"]["id"] and edge["type"] == "DEPENDS_ON"
            assert edge["properties"]["line_start"] in (3, 4)
            assert item["node"]["properties"]["path"] == "backend/routes.py"
            assert item["node"]["properties"]["route_path"] == "/api/v1/users/{id}"
            assert item["node"]["properties"]["mount_path"] == "backend/main.py"
            excerpt = client.get(current + "/source/" + edge["source"]).json()
            assert excerpt["line_start"] == edge["properties"]["line_start"]
            assert excerpt["text"] == '@users.' + item["node"]["properties"]["method"].lower() + '("/{id}")'
            deps = client.get(current + "/dependencies/" + edge["source"]).json()
            assert edge in deps["relationships"]
        api_question = client.get(current + "/evidence", params={
            "question": "Which endpoints depend on shared?"}).json()
        assert {row["name"] for row in api_question["highlights"]} == expected
        for route in expected:
            evidence = client.get(current + "/evidence", params={
                "question": f"Which handler implements {route}?"}).json()
            assert [row["id"] for row in evidence["highlights"]] == [handler["id"]]
            assert evidence["highlights"][0]["edge_types"] == ["DEPENDS_ON"]
        architecture = client.get(current + "/architecture").json()
        assert {node["name"] for node in architecture["nodes"] if node["type"] == "API_ENDPOINT"} == set(endpoints)
        assert any(edge["type"] == "EXPOSES" and edge["target"] == endpoints["GET /api/v1/users/{id}"]["id"]
                   for edge in architecture["relationships"])
        params = {"baseline_id": baseline.split("/")[-1], "limit": 200}
        links = client.get(current + "/revisions/links", params=params).json()
        assert {row["before"]["source"]["name"] for row in links["items"] if row["before"] and
                row["before"]["source"]["type"] == "API_ENDPOINT" and row["status"] == "review_required"} == expected
        assert client.get(baseline + "/graph").json() == old
        files["backend/main.py"] = files["backend/main.py"].replace("/api/v1", "/api/v2")
        latest, _ = upload()
        changes = client.get(latest + "/revisions/compare", params={"baseline_id": current.split("/")[-1]}).json()
        assert sorted(row["status"] for row in changes["items"] if (row["after"] or row["before"])["type"] == "API_ENDPOINT") == (
            ["added"] * 3 + ["removed"] * 3)


@pytest.mark.parametrize("suffix", ["js", "ts"])
def test_express_static_routes_only(tmp_path, suffix):
    from backend.artifact_intelligence.pipeline import parse_project
    (tmp_path / f"routes.{suffix}").write_text(
        "import express from 'express';\nconst app = express();\nconst router = express.Router();\n"
        "function read() { return 1; }\napp.use('/v2', router);\n"
        "router.get('/users/:id', read);\nrouter.delete('/users/:id', read);\n"
        "router.post(variable, read);\nother.get('/unrelated', read);\n", encoding="utf8")
    graph = parse_project(project_id="express", repository_root=tmp_path, requirements_text=None)
    assert {node.name for node in graph.nodes if node.type == "API_ENDPOINT"} == {
        "GET /v2/users/:id", "DELETE /v2/users/:id"}
    assert next(node for node in graph.nodes if node.type == "FILE").properties["endpoint_extraction"] == "partial"


def test_factory_mounts_only_unambiguous_imported_routers(tmp_path):
    from backend.artifact_intelligence.pipeline import parse_project

    (tmp_path / "routes.py").write_text(
        "from fastapi import APIRouter\nrouter = APIRouter(prefix='/files')\n"
        "@router.post('/zip')\ndef upload(): pass\n"
    )
    (tmp_path / "main.py").write_text(
        "from fastapi import FastAPI as App\nfrom routes import router\n"
        "def create_app():\n    api = App()\n    api.state.limit = 1\n"
        "    api.include_router(router, prefix='/v1')\n"
        "    for code in [400, 404]: api.add_exception_handler(code, None)\n    return api\n"
        "def unused():\n    api = App()\n    api.include_router(router, prefix='/unused')\n    return api\n"
        "def shadow(router):\n    api = App()\n    api.include_router(router, prefix='/wrong')\n    return api\n"
        "app = create_app()\nother = shadow(None)\nraise AssertionError('static only')\n"
    )
    graph = parse_project(project_id="factory", repository_root=tmp_path, requirements_text=None)
    endpoints = [node for node in graph.nodes if node.type == "API_ENDPOINT"]
    assert [node.name for node in endpoints] == ["POST /v1/files/zip"]
    assert endpoints[0].properties["mount_lines"] == ["main.py:6"]
    nodes = {node.id: node for node in graph.nodes}
    assert [nodes[edge.target].name for edge in graph.relationships
            if edge.source == endpoints[0].id and edge.type == "DEPENDS_ON"] == ["upload"]


@pytest.mark.parametrize("extra, returned, expected", [
    ("", "self", ["Jobs.start"]),
    ("            app.state.jobs = Other()\n", "self", []),
    ("", "Other()", []),
    ("", "self = Other(); return self", []),
])
def test_factory_request_state_requires_one_proven_receiver(tmp_path, extra, returned, expected):
    from backend.artifact_intelligence.pipeline import parse_project

    (tmp_path / "handlers.py").write_text(
        "from fastapi import APIRouter, Request\nrouter = APIRouter()\n"
        "@router.post('/queue')\ndef submit(request: Request):\n    return request.app.state.jobs.start()\n"
        "def unrelated(request: Request): return request.app.state.jobs.start()\n"
    )
    (tmp_path / "main.py").write_text(
        "from contextlib import asynccontextmanager\nfrom fastapi import FastAPI\n"
        "from handlers import router\nclass Other:\n    def start(self): pass\n"
        f"class Jobs:\n    def __enter__(self): {'return ' if not returned.startswith('self =') else ''}{returned}\n"
        "    def __exit__(self, *args): pass\n"
        "    def start(self): pass\n"
        "def make_app():\n    @asynccontextmanager\n    async def lifespan(app):\n"
        "        with Jobs() as service:\n            app.state.jobs = service\n"
        + extra + "            yield\n    api = FastAPI(lifespan=lifespan)\n"
        "    api.include_router(router)\n    return api\napp = make_app()\n"
    )
    graph = parse_project(project_id="state", repository_root=tmp_path, requirements_text=None)
    nodes = {node.id: node for node in graph.nodes}
    calls = [edge for edge in graph.relationships if edge.type == "CALLS"
             and nodes[edge.source].name in {"submit", "unrelated"}]
    assert [nodes[edge.target].properties["reference"].split("::")[-1] for edge in calls] == expected
    for edge in calls:
        assert nodes[edge.source].name == "submit"
        assert edge.properties["line_start"] == 5
        assert edge.properties["resolution"] == "fastapi_lifespan_state"


def test_fastapi_registration_order_and_limits(tmp_path):
    from backend.artifact_intelligence.pipeline import parse_project
    (tmp_path / "main.py").write_text(
        "from fastapi import FastAPI as App, APIRouter as Router\n"
        "app = App()\nrouter = Router()\n"
        "@router.api_route('/ok', methods=['GET', 'POST'])\ndef shared(): pass\n"
        "app.include_router(router, prefix='/v1')\n"
        "@router.get('/late')\ndef late(): pass\n"
        "app.include_router(router, prefix='/v2')\n"
        "@app.get('/" + "a" * 501 + "')\ndef oversized(): pass\n"
        "raise RuntimeError('never run imported code')\n", encoding="utf8")
    graph = parse_project(project_id="order", repository_root=tmp_path, requirements_text=None)
    assert {node.name for node in graph.nodes if node.type == "API_ENDPOINT"} == {
        "GET /v1/ok", "POST /v1/ok", "GET /v2/ok", "POST /v2/ok", "GET /v2/late"}
