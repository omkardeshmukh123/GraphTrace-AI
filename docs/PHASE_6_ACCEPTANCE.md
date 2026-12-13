# Phase 6 implementation progress

Human review status is **PASS** for the supported static documentation workflow.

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

The passing checks demonstrate the supported workflows.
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

## Documentation search and UI follow-up

Keyword ranking prefers phrases in the title, path, then section text. A query
can also match all its terms across those fields in any order. Empty queries
browse the scoped catalog. Semantic search ranks overlapping passages within
each eligible section. Each passage carries its heading and path as context,
and question sentences stay available for literal matching while statement text
drives embedding similarity. The hybrid score weights cosine similarity and
query-term coverage. Embedding-only candidates must reach cosine similarity
0.20 and fall within 0.25 of the best candidate. These cutoffs are retrieval
heuristics. The API returns the matching excerpt for each result on the page and
exact passage lines for Markdown and reStructuredText when the stored line
range maps to the section text. Other formats retain the stored section range.
Confirmed graph evidence comes from stored relationships and retains direction
and provenance. A provider failure returns keyword results and resets an
out-of-range page to the first page.

The checked-in CloudScale sample regression uploads the pinned ZIP and both
sidecars through the primary API. The `REQ-001` and
`src/auth_service.py::AuthService.login` scopes return `Login implementation`
from `authentication.md`, with explicit-reference provenance, and exclude
`Repository lookup`. This check runs on local storage and disposable Neo4j.
The full backend regression command is
`scripts/run_disposable_neo4j_tests.ps1 -Neo4jDirectory <disposable installation> -JavaDirectory <JRE>`.
Frontend checks are `npm.cmd --prefix frontend test`,
`npm.cmd --prefix frontend run lint`, and `npm.cmd --prefix frontend run build`.

The Vite proxy and running FastAPI passed an HTTP smoke check against the
checked-in sample, including the scoped results, loaded frontend modules, and
fallback with Ollama unavailable. The checked-in sample also tests hybrid search
through both storage adapters with controlled vectors and verifies that unrelated
sections stay out of the embedding inputs. A separate live OpenAI
`text-embedding-3-small` check used synthetic documentation. It ranked the answer
at the end of a multi-passage section first, ahead of a help-desk section that
repeated the question, excluded an unrelated section, and returned exact source
lines for the matching passage.
**BLOCKED** browser interaction verification because both the browser host and
desktop controls were unavailable. **BLOCKED** live semantic ranking on the
checked-in sample because no local embedding provider was available and the
hosted check was restricted to synthetic text. UI review is pending.
