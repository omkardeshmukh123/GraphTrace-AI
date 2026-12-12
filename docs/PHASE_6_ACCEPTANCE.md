# Phase 6 implementation progress

Status is IN_PROGRESS.

The implementation extracts UTF-8 Markdown documents and ATX heading sections with
repository-relative paths, content hashes, source line ranges, and text previews.
Duplicate headings receive distinct anchors. Fenced code blocks do not create
headings or references. Empty documents are preserved without sections.
Unreadable documents carry an explicit status.

Exact backtick references to a unique project code or requirement reference create
SECTION → REFERENCES → entity and entity → DOCUMENTED_BY → SECTION edges.
Ambiguous and unresolved explicit references are recorded on the section.
New snapshots recompute references from current source.

The API is GET /projects/{project_id}/documentation with optional entity_id,
offset and limit. Responses include evidence paths and pagination state.
The Docs page uses the existing list-and-detail layout, with search, source
locations, a text preview, loading and error feedback, and graph navigation.
The bundled CloudScale demo can be refreshed using
`python -m scripts.make_demo --refresh-sample-docs`.

## Observed checks

- Seven Phase 6 tests passed using
  `python -m pytest backend/tests/test_documentation_intelligence.py -q -p no:cacheprovider`.
- Frontend build, TypeScript checking, lint, and diff checks passed.
  Existing React lint and bundle-size warnings remain.
- The combined Phase 5 and Phase 6 suite passed all 20 tests against
  Neo4j Community 5.26.0, including failed-write rollback, duplicate import
  rejection, and evidence retrieval after restarting the application.
- Headless Chrome verified the running CloudScale Docs page, requirement filter,
  source preview, section selection, and graph navigation.
- Earlier-phase regression is NOT_RUN under the user's testing constraint.

The supported Markdown syntax uses ATX headings and fenced blocks. Setext
headings, relative Markdown links, PDF, reStructuredText, and generated API
documentation are outside this slice. Same-project revision replacement and
historical stale-link invalidation remain outside the snapshot import contract.
Human review and the wider Phase 6 scope remain pending.
