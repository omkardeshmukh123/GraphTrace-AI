"""P5.1 acceptance for static pytest discovery and extraction."""

from hashlib import sha256
from pathlib import Path

from backend.artifact_intelligence.analyzer import ArtifactAnalyzer


SAMPLE_PROJECT = Path(__file__).resolve().parents[2] / "sample_project"


def analyze(tmp_path, repository):
    analyzer = ArtifactAnalyzer(
        upload_dir=str(tmp_path / "uploads"),
        extracted_dir=str(tmp_path / "extracted"),
    )
    return analyzer.analyze_directory(repository).metadata["test_discovery"]


def test_sample_discovers_pytest_cases_without_importing_the_repository(tmp_path):
    report = analyze(tmp_path, SAMPLE_PROJECT)

    assert report["framework"] == "pytest"
    assert report["mode"] == "default_file_patterns"
    assert {file["path"]: [case["qualified_name"] for case in file["cases"]] for file in report["files"]} == {
        "tests/test_auth.py": ["test_auth_service_successful_login", "test_auth_service_invalid_credentials"],
        "tests/test_inventory.py": ["test_inventory_reservation_success", "test_inventory_reservation_insufficient_stock"],
        "tests/test_orders.py": ["test_order_service_creation_and_payment"],
        "tests/test_user_repository.py": [
            "TestUserRepository.test_unknown_user_returns_none", "test_email_validation",
            "test_fixture_provided_user_lookup", "test_fixture_provided_user_creation",
        ],
    }


def test_nested_and_parametrized_definitions_are_static_candidates(tmp_path):
    repo = tmp_path / "repo"
    nested = repo / "tests" / "nested"
    nested.mkdir(parents=True)
    (nested / "café_test.py").write_text(
        "import pytest\n"
        'raise RuntimeError("import must never run")\n'
        "@pytest.mark.parametrize('value', [1, 2])\n"
        "def test_parameter(value):\n"
        "    assert value\n"
        "\n"
        "class TestGroup:\n"
        "    async def test_method(self):\n"
        "        assert True\n"
        "\n"
        "class TestOptOut:\n"
        "    __test__ = False\n"
        "    def test_skipped(self): pass\n"
        "\n"
        "class TestRequiresConstructor:\n"
        "    def __init__(self): pass\n"
        "    def test_skipped(self): pass\n"
        "\n"
        "def helper():\n"
        "    def test_nested(): pass\n",
        encoding="utf-8",
    )
    (repo / "test_root.py").write_text("def test_root(): pass\n", encoding="utf-8")
    (repo / "tests" / "helper.py").write_text("def test_ignored(): pass\n", encoding="utf-8")
    (repo / "tests" / "conftest.py").write_text("def test_ignored(): pass\n", encoding="utf-8")
    (repo / "tests" / "test_web.js").write_text("test('js', () => {});\n", encoding="utf-8")
    (repo / ".venv").mkdir()
    (repo / ".venv" / "test_vendor.py").write_text("def test_vendor(): pass\n", encoding="utf-8")

    report = analyze(tmp_path, repo)

    assert [file["path"] for file in report["files"]] == ["test_root.py", "tests/nested/café_test.py"]
    file = report["files"][1]
    assert file["status"] == "parsed"
    assert file["classes"] == [{"qualified_name": "TestGroup", "line_start": 7, "line_end": 9}]
    assert file["cases"] == [
        {"qualified_name": "test_parameter", "line_start": 4, "line_end": 5},
        {"qualified_name": "TestGroup.test_method", "line_start": 8, "line_end": 9},
    ]


def test_empty_and_malformed_candidates_have_distinct_results(tmp_path):
    repo = tmp_path / "repo"
    (repo / "tests").mkdir(parents=True)
    assert analyze(tmp_path, repo)["files"] == []

    (repo / "tests" / "test_empty.py").write_text("", encoding="utf-8")
    (repo / "tests" / "test_broken.py").write_text("def test_broken(:\n", encoding="utf-8")
    (repo / "tests" / "test_module_optout.py").write_text(
        "__test__ = False\ndef test_hidden(): pass\n", encoding="utf-8",
    )

    report = analyze(tmp_path, repo)

    assert [(file["path"], file["status"], file["cases"]) for file in report["files"]] == [
        ("tests/test_broken.py", "parse_error", []),
        ("tests/test_empty.py", "parsed", []),
        ("tests/test_module_optout.py", "parsed", []),
    ]
    assert report["files"][0]["error_line"] == 1


def test_repeatable_source_metadata_and_duplicate_names(tmp_path):
    repo = tmp_path / "repo"
    repo.mkdir()
    source = b"def test_redefined(): pass\ndef test_redefined():\n    assert True\n"
    (repo / "test_repeat.py").write_bytes(source)
    (repo / "pytest.ini").write_text("[pytest]\npython_files = check_*.py\n", encoding="utf-8")
    (repo / "check_custom.py").write_text("def test_custom(): pass\n", encoding="utf-8")

    report = analyze(tmp_path, repo)

    assert report == analyze(tmp_path, repo)
    assert report["files"] == [{
        "path": "test_repeat.py",
        "status": "parsed",
        "content_sha256": sha256(source).hexdigest(),
        "classes": [],
        "cases": [{"qualified_name": "test_redefined", "line_start": 2, "line_end": 3}],
    }]
