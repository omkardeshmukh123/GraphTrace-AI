# Phase 6 implementation progress

Status is READY_FOR_REVIEW for the supported static documentation workflow.

The implementation extracts UTF-8 Markdown and basic reStructuredText documents,
ATX and Setext heading sections, and Python source docstrings with
repository-relative paths, content hashes, source line ranges, and text previews.
Duplicate headings receive distinct anchors. Fenced code blocks do not create
headings or references. Empty documents are preserved without sections.
Unreadable documents carry an explicit status.

Exact backtick references and relative Markdown source-file links to a unique
project code or requirement reference create
SECTION → REFERENCES → entity and entity → DOCUMENTED_BY → SECTION edges.
Ambiguous and unresolved explicit references are recorded on the section.
New snapshots recompute references from current source.

The API is GET /projects/{project_id}/documentation with optional entity_id,
offset and limit. Responses include evidence paths and pagination state.
Class and file queries traverse their owned code, bounded to ten containment
levels. Requirement queries use explicit implementation mappings.
The Docs page uses the existing list-and-detail layout, with search, source
locations, a text preview, loading and error feedback, and graph navigation.
The bundled CloudScale demo can be refreshed using
`python -m scripts.make_demo --refresh-sample-docs`.

## Observed checks

- Ten Phase 6 tests passed using
  `python -m pytest backend/tests/test_documentation_intelligence.py -q -p no:cacheprovider`.
- Frontend build, TypeScript checking, lint, and diff checks passed.
  Existing React lint and bundle-size warnings remain.
- The complete backend regression passed **148 tests with zero skips** against
  Neo4j Community 5.26.0, including failed-write rollback, duplicate import
  rejection, evidence retrieval after restarting the application, and the
  existing parser, API, graph, architecture, and test-intelligence checks.
- Headless Chrome verified the running CloudScale Docs page, requirement filter,
  source preview, section selection, and graph navigation.
- The latest browser verification exercised Docs and Tests in the running
  CloudScale project, requirement filtering, unrelated-result exclusion,
  source preview, graph navigation, and the mobile list-and-detail layout.

Supported formats include Markdown, basic reStructuredText headings, and Python
docstrings. PDF and framework-specific API-document importers remain unsupported.
Semantic linking and LLM explanations belong to Phase 7. Historical revision
replacement and stale-link review belong to the future update/change workflow.
The current snapshot parser recomputes all links and excludes deleted references.
Existing graph imports retain the create-only duplicate rejection contract.

Human review is pending. The passing checks demonstrate the supported workflows.
They do not establish complete language coverage or arbitrary dynamic behavior.

## December 12 verification

The backend regression ran against disposable Neo4j Community 5.26.0 with
149 tests passing and zero skips. A new parser regression reproduces a
malformed Markdown URL alongside a valid source link. The import now succeeds
and records the valid reference. The bundled sample suite passed all ten cases.

Frontend lint and the production build passed with four React warnings and a
bundle-size warning. A headless Chrome smoke check opened the CloudScale Tests,
Documentation, Traceability, Architecture, Graph and Dependencies routes and
verified the corrected Phase 6 header on each. The Tests route displayed a
sample authentication test and its mapping evidence.
