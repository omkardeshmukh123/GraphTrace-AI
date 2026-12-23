from contextlib import ExitStack

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.tests.test_api import phase4_neo4j_settings
from backend.tests.test_hardening import PARSER, archive


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_python_dependency_and_inheritance_evidence(tmp_path, request, store):
    settings = (Settings(_env_file=None, data_dir=tmp_path, store="local", parser=PARSER)
                if store == "local" else request.getfixturevalue("phase4_neo4j_settings").model_copy(update={"parser": PARSER}))
    files = {
        "README.md": "# Python dependency fixture\n",
        "pkg/__init__.py": "",
        "pkg/base.py": "def lookup(): return 1\nclass Base:\n    def find(self): return lookup()\n",
        "pkg/barrel.py": "from .base import lookup as search, Base\n",
        "pkg/client.py": "from .barrel import search as find, Base\n"
        "import pkg.base as base\n"
        "class Child(Base):\n"
        "    def via_self(self): return self.find()\n"
        "    def via_super(self): return super().find()\n"
        "async def entry(): return find()\n"
        "def namespace_call(): return base.lookup()\n"
        "def constructor_call():\n    repo = Child()\n    return repo.find()\n"
        "def annotated(repo: Base): return repo.find()\n"
        "def shadowed(find): return find()\n"
        "def rebound():\n    find = object()\n    return find()\n"
        "def conditional():\n    if False: find = base.lookup\n    return find()\n"
        "def local_import():\n    from .base import lookup as local\n    return local()\n"
        "def nested():\n    def inner(): return find()\n    return 0\n",
        "pkg/unrelated.py": "def lookup(): return 99\nclass Base:\n    def find(self): return 99\n",
        "pkg/malformed.py": "def broken(\n",
        "pkg/invalid_caller.py": "from .malformed import broken\ndef invalid(): return broken()\n",
    }
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        def upload(entries):
            response = client.post("/projects/analyze", files=archive(entries))
            assert response.status_code == 201, response.text
            project = response.json()["id"]
            cleanup.callback(client.delete, f"/projects/{project}")
            return project

        project = upload(files)
        graph = client.get(f"/projects/{project}/graph").json()
        nodes = {node["id"]: node for node in graph["nodes"]}
        edges = {(nodes[edge["source"]]["properties"].get("reference"), edge["type"],
                  nodes[edge["target"]]["properties"].get("reference")): edge
                 for edge in graph["relationships"] if edge["type"] in {"IMPORTS", "CALLS", "EXTENDS"}}
        assert set(edges) == {
            ("pkg/barrel.py", "IMPORTS", "pkg/base.py"),
            ("pkg/client.py", "IMPORTS", "pkg/barrel.py"),
            ("pkg/client.py", "IMPORTS", "pkg/base.py"),
            ("pkg/invalid_caller.py", "IMPORTS", "pkg/malformed.py"),
            ("pkg/client.py::Child", "EXTENDS", "pkg/base.py::Base"),
            ("pkg/client.py::Child.via_self", "CALLS", "pkg/base.py::Base.find"),
            ("pkg/client.py::Child.via_super", "CALLS", "pkg/base.py::Base.find"),
            ("pkg/client.py::constructor_call", "CALLS", "pkg/base.py::Base.find"),
            ("pkg/client.py::annotated", "CALLS", "pkg/base.py::Base.find"),
            ("pkg/client.py::entry", "CALLS", "pkg/base.py::lookup"),
            ("pkg/client.py::namespace_call", "CALLS", "pkg/base.py::lookup"),
            ("pkg/client.py::local_import", "CALLS", "pkg/base.py::lookup"),
            ("pkg/base.py::Base.find", "CALLS", "pkg/base.py::lookup"),
        }
        call = edges["pkg/client.py::entry", "CALLS", "pkg/base.py::lookup"]
        assert call["properties"]["path"] == "pkg/client.py"
        assert call["properties"]["line_start"] == 6
        assert call["properties"]["provenance"] == "static_analysis"
        assert nodes[call["source"]]["properties"]["line_start"] == 6
        file = next(node for node in nodes.values() if node["properties"].get("reference") == "pkg/client.py")
        assert file["properties"]["dependency_extraction"] == "partial"
        impact = client.get(f"/projects/{project}/impact/{call['target']}", params={"max_depth": 3}).json()
        refs = {item["node"]["properties"].get("reference") for item in impact["items"]}
        assert {"pkg/client.py::entry", "pkg/client.py::constructor_call", "pkg/client.py::Child.via_super"} <= refs
        assert not {"pkg/unrelated.py::lookup", "pkg/client.py::shadowed", "pkg/client.py::conditional"} & refs
        assert all(step["relationship"] in graph["relationships"] for item in impact["items"] for step in item["path"])
        upstream = client.get(f"/projects/{project}/dependencies/{call['target']}", params={
            "direction": "upstream", "relationship_type": "CALLS", "max_depth": 2}).json()
        assert {"pkg/client.py::entry", "pkg/client.py::Child.via_self"} <= {
            node["properties"].get("reference") for node in upstream["nodes"]}
        child = next(node for node in nodes.values() if node["properties"].get("reference") == "pkg/client.py::Child")
        downstream = client.get(f"/projects/{project}/dependencies/{child['id']}", params={
            "direction": "downstream", "relationship_type": "EXTENDS", "max_depth": 2}).json()
        assert {node["properties"].get("reference") for node in downstream["nodes"]} == {
            "pkg/client.py::Child", "pkg/base.py::Base"}

        revised = dict(files)
        revised["pkg/base.py"] += "\ndef replacement(): return 2\n"
        revised["pkg/client.py"] = files["pkg/client.py"].replace("async def entry(): return find()", "async def entry(): return base.replacement()")
        current = upload(revised)
        comparison = client.get(f"/projects/{current}/revisions/links", params={"baseline_id": project, "limit": 200}).json()
        by_link = {}
        for item in comparison["items"]:
            side = item["after"] or item["before"]
            if side["relationship"]["type"] == "CALLS":
                by_link[side["source"]["reference"], side["target"]["reference"]] = item["status"]
        assert by_link["pkg/client.py::entry", "pkg/base.py::lookup"] == "stale_candidate"
        assert by_link["pkg/client.py::entry", "pkg/base.py::replacement"] == "added"
        assert client.get(f"/projects/{project}/graph").json() == graph


def test_python_resolution_excludes_ambiguous_and_overwritten_bindings(tmp_path):
    from backend.artifact_intelligence.pipeline import parse_project

    sources = {
        "pkg/__init__.py": "from . import core\n",
        "pkg/core.py": "def run(): return 1\nclass Base:\n    def work(self): return 1\n",
        "pkg/reexport.py": "from . import core as tools\n",
        "entry.py": "from pkg.reexport import tools\nimport pkg.core\nfrom pkg.core import Base, run\n"
        "class Left(Base):\n    def work(self): return 2\n"
        "class Right(Base):\n    def work(self): return 3\n"
        "class Diamond(Left, Right):\n    def call(self): return super().work()\n"
        "class Replaced(Base):\n    def __init__(self): self.work = lambda: 0\n    def call(self): return self.work()\n"
        "class Receiver(Base):\n    def call(other): return other.work()\n"
        "    def shadowed(other, self): return self.work()\n"
        "class Static(Base):\n    @staticmethod\n    def call(self): return self.work()\n"
        "class Constructed:\n    def __init__(self): self.repo = Base()\n    def call(self): return self.repo.work()\n"
        "class ShadowedConstructor:\n    def __init__(self, Base): self.repo = Base()\n    def call(self): return self.repo.work()\n"
        "class DuplicateWriter(Base):\n    def mutate(self): pass\n    def mutate(self): self.work = lambda: 0\n    def call(self): return self.work()\n"
        "class DuplicateField:\n    def __init__(self, repo: Base): self.repo = repo\n    def mutate(self): pass\n    def mutate(self): self.repo = object()\n    def call(self): return self.repo.work()\n"
        "def one_line(): obj = Base(); return obj.work()\n"
        "def via_reexport(): return tools.run()\n"
        "def via_module(): return pkg.core.run()\n"
        "def mutated_module():\n    tools.run = lambda: 0\n    return tools.run()\n"
        "def mutated_receiver():\n    obj = Base()\n    obj.work = lambda: 0\n    return obj.work()\n"
        "def duplicate(): return run()\ndef duplicate(): return 2\n"
        "def duplicate_caller(): return duplicate()\n",
    }
    for name, source in sources.items():
        file = tmp_path / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(source, encoding="utf-8")
    graph = parse_project(project_id="python-resolution", repository_root=tmp_path, requirements_text=None)
    nodes = {node.id: node for node in graph.nodes}
    edges = {(nodes[edge.source].properties.get("reference"), edge.type,
              nodes[edge.target].properties.get("reference")) for edge in graph.relationships
             if edge.type in {"IMPORTS", "CALLS", "EXTENDS"}}
    assert ("entry.py", "IMPORTS", "pkg/reexport.py") in edges
    assert ("entry.py::Diamond.call", "CALLS", "entry.py::Left.work") in edges
    assert ("entry.py::Receiver.call", "CALLS", "pkg/core.py::Base.work") in edges
    assert ("entry.py::one_line", "CALLS", "pkg/core.py::Base.work") in edges
    assert ("entry.py::via_reexport", "CALLS", "pkg/core.py::run") in edges
    assert ("entry.py::via_module", "CALLS", "pkg/core.py::run") in edges
    assert ("entry.py::Constructed.call", "CALLS", "pkg/core.py::Base.work") in edges
    forbidden = {"entry.py::Replaced.call", "entry.py::Receiver.shadowed", "entry.py::Static.call",
                 "entry.py::mutated_module", "entry.py::mutated_receiver", "entry.py::duplicate_caller", "entry.py::ShadowedConstructor.call",
                 "entry.py::DuplicateWriter.call", "entry.py::DuplicateField.call"}
    assert not any(source in forbidden and kind == "CALLS" for source, kind, target in edges)
    assert not any(node.properties.get("reference") == "entry.py::duplicate" for node in graph.nodes)
