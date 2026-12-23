from contextlib import ExitStack

import pytest
from fastapi.testclient import TestClient

from backend.app.config import Settings
from backend.app.main import create_app
from backend.tests.test_hardening import PARSER, archive
from backend.tests.test_api import phase4_neo4j_settings


@pytest.mark.parametrize("store", ["local", "neo4j"])
def test_static_javascript_import_and_call_paths(tmp_path, request, store):
    settings = (Settings(_env_file=None, data_dir=tmp_path, store="local", parser=PARSER)
                if store == "local" else request.getfixturevalue("phase4_neo4j_settings").model_copy(update={"parser": PARSER}))
    files = {
        "README.md": "# Dependency fixture\n",
        "src/store.ts": "export function lookup() { return 1; }\nexport class Store { find() { return lookup(); } }\n",
        "src/barrel.ts": "export { lookup as search, Store } from './store.js';\n",
        "src/entry.ts": "import { search as find, Store } from './barrel';\n"
        "import * as store from './store';\nimport type { Store as TypeOnly } from './store';\n"
        "import { missing } from './absent';\nimport { external } from 'external-package';\n"
        "export function entry() { return find(); }\n"
        "export function namespaceCall() { return store.lookup(); }\n"
        "export function methodCall(repo: Store) { return repo.find(); }\n"
        "export function shadowed(find: () => number) { return find(); }\n"
        "export function unavailable() { return missing(); }\n"
        "export function externalCall() { return external(); }\n"
        "export function invalidTypeOnly() { return new TypeOnly().find(); }\n"
        "import type { lookup as typeLookup } from './store';\n"
        "import type * as types from './store';\n"
        "export function invalidTypeCall() { return typeLookup(); }\n"
        "export function invalidNamespaceCall() { return types.lookup(); }\n"
        "export function missingGlobal() { return globalHelper(); }\n",
        "src/unrelated.ts": "export function lookup() { return 100; }\nexport class Store { find() { return 100; } }\n",
        "src/ambiguous.js": "export function target() { return 1; }\n",
        "src/ambiguous.ts": "export function target() { return 2; }\n",
        "src/ambiguousCaller.ts": "import { target } from './ambiguous';\nexport function caller() { return target(); }\n",
        "src/ambiguousExplicit.ts": "import { target } from './ambiguous.js';\nexport function caller() { return target(); }\n",
        "src/commonjs.js": "const moduleValue = require('./store');\nexport function caller() { return moduleValue.lookup(); }\n",
        "src/malformed.ts": "export function broken(\n",
        "src/bad_barrel.ts": "export { lookup } from './store';\nexport function broken(\n",
        "src/bad_caller.ts": "import { lookup } from './bad_barrel';\nexport function caller() { return lookup(); }\n",
        "src/global.js": "function globalHelper() { return 1; }\n",
        "src/widgets/index.jsx": "export default function Widget() { return <span>Widget</span>; }\n",
        "src/client.js": "import Widget from './widgets';\nexport function render() { return Widget(); }\n",
    }
    with TestClient(create_app(settings)) as client, ExitStack() as cleanup:
        response = client.post("/projects/analyze", files=archive(files))
        assert response.status_code == 201, response.text
        project = response.json()["id"]
        cleanup.callback(client.delete, f"/projects/{project}")
        graph = client.get(f"/projects/{project}/graph").json()
        nodes = {node["id"]: node for node in graph["nodes"]}
        edges = {(nodes[edge["source"]]["properties"].get("reference"), edge["type"],
                  nodes[edge["target"]]["properties"].get("reference")): edge
                 for edge in graph["relationships"] if edge["type"] in {"IMPORTS", "CALLS"}}
        expected = {
            ("src/entry.ts", "IMPORTS", "src/barrel.ts"),
            ("src/entry.ts", "IMPORTS", "src/store.ts"),
            ("src/barrel.ts", "IMPORTS", "src/store.ts"),
            ("src/entry.ts::entry", "CALLS", "src/store.ts::lookup"),
            ("src/entry.ts::namespaceCall", "CALLS", "src/store.ts::lookup"),
            ("src/entry.ts::methodCall", "CALLS", "src/store.ts::Store.find"),
            ("src/store.ts::Store.find", "CALLS", "src/store.ts::lookup"),
            ("src/client.js", "IMPORTS", "src/widgets/index.jsx"),
            ("src/client.js::render", "CALLS", "src/widgets/index.jsx::Widget"),
            ("src/bad_caller.ts", "IMPORTS", "src/bad_barrel.ts"),
        }
        assert set(edges) == expected
        call = edges[("src/entry.ts::entry", "CALLS", "src/store.ts::lookup")]
        assert call["properties"]["path"] == "src/entry.ts"
        assert call["properties"]["line_start"] == 6
        assert call["properties"]["provenance"] == "static_analysis"
        entry_file = next(node for node in nodes.values() if node["properties"].get("reference") == "src/entry.ts")
        assert entry_file["properties"]["dependency_extraction"] == "partial"
        client_file = next(node for node in nodes.values() if node["properties"].get("reference") == "src/client.js")
        assert client_file["properties"]["dependency_extraction"] == "parsed"
        commonjs_file = next(node for node in nodes.values() if node["properties"].get("reference") == "src/commonjs.js")
        assert commonjs_file["properties"]["dependency_extraction"] == "partial"
        target = call["target"]
        impact = client.get(f"/projects/{project}/impact/{target}", params={"max_depth": 3}).json()
        refs = {item["node"]["properties"].get("reference") for item in impact["items"]}
        assert {"src/entry.ts::entry", "src/entry.ts::namespaceCall", "src/entry.ts::methodCall"} <= refs
        assert "src/unrelated.ts::lookup" not in refs
        assert "src/entry.ts::shadowed" not in refs
        for item in impact["items"]:
            assert all(step["relationship"] in graph["relationships"] for step in item["path"])

        # A second real import changes a call target. Historical dependencies
        # must remain reviewable and must never be copied into the new graph.
        changed = dict(files)
        changed["src/store.ts"] += "export function replacement() { return 200; }\n"
        changed["src/entry.ts"] = changed["src/entry.ts"].replace("export function entry() { return find(); }",
            "import { replacement } from './store';\nexport function entry() { return replacement(); }")
        response = client.post("/projects/analyze", files=archive(changed))
        assert response.status_code == 201, response.text
        current = response.json()["id"]
        cleanup.callback(client.delete, f"/projects/{current}")
        revision = client.get(f"/projects/{current}/revisions/links", params={"baseline_id": project, "limit": 200}).json()
        by_link = {}
        for row in revision["items"]:
            side = row["after"] or row["before"]
            if side["relationship"]["type"] == "CALLS":
                by_link[side["source"]["reference"], side["target"]["reference"]] = row["status"]
        assert by_link["src/entry.ts::entry", "src/store.ts::lookup"] == "stale_candidate"
        assert by_link["src/entry.ts::entry", "src/store.ts::replacement"] == "added"
        assert client.get(f"/projects/{project}/graph").json() == graph
