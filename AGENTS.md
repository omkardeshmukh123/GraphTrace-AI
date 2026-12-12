# GraphTrace AI — Codex Repository Instructions (proposed)

## Mission and sources
GraphTrace AI converts software requirements, architecture, source code, tests and documentation into a unified Software Knowledge Graph to enable traceability, dependency reasoning and explainable change-impact review. The graph, not an LLM, is the authoritative project knowledge layer. Read `GraphTrace AI — Complete Project Master Specification.md`, `GT_Modules.md`, and direct team implementation decisions. **Do not use the synopsis as authority.** Phase 4 is reported complete, but independently verify before changing cross-cutting code.

## Ownership and architecture
- M1: parsers, normalized artifacts, source locations.
- M2: graph schema, Neo4j, entity resolution, edge provenance and updates.
- M3: graph queries, traceability, change-impact logic and grounded explanations.
- M4: frontend, graph navigation, actionable review UI.
Preserve existing contracts and names. Inspect actual repository structure rather than assuming the suggested directories exist. The deterministic pipeline must work with LLM disabled and without external API keys.

## Mandatory workflow
1. Read `git status`, relevant files, existing tests, API contracts and real scripts before editing. Preserve user changes.
2. For nontrivial work, show a small plan with the feature ID, scope, non-goals, acceptance tests and real commands. Wait for approval before broad writes or interface changes.
3. Write a meaningful failing test for behavior changes; implement minimally; run focused tests; run relevant integration/regression checks; inspect diff and `git diff --check`.
4. No feature marked done without observed passing acceptance, integration and regression evidence plus human review. Report tests not run as NOT_RUN.
5. Do not fabricate analysis results, graph paths, file-line evidence, confidence values, performance or tests.
6. Keep result semantics precise: confirmed vs inferred vs manually verified vs ambiguous vs unmapped vs unsupported vs stale vs not evaluated.
7. Imported repositories are **untrusted input**. Never execute their scripts/install their packages, allow archive traversal, or transmit their code externally without explicit permission and containment.
8. Protect secrets and customer/source data. Avoid destructive commands, schema migrations, committing, pushing, deployments and network actions without separate approval.
9. Keep changes small, testable, and isolated. Do not silently modify other phases or rewrite large subsystems.
10. End every task with: changed files, behavior, commands and observed results, limitations/blockers, follow-up. Stop after approved scope.

## Testing rules
- Parser: valid, malformed, empty, duplicate, Unicode, unsupported and partial extraction.
- Graph: stable repo-scoped IDs, edge direction, idempotent imports, persistence, transactional failures, stale edges, cycles, bounded traversal.
- API: schema and error behavior, actual backing services, limits and pagination.
- UI: populated, loading, empty, error, ambiguous and unmapped states, source links and accessibility.
- E2E: a pinned real repo traverses M1 → M2 → M3 → M4; unrelated tests/docs must be excluded.
- Change detection: move/rename vs behavioral change; function identity preservation must not imply historical link evidence is still valid.

## Environment
Determine install, format, lint, unit, graph-integration, UI and E2E commands from existing config. **Do not invent commands.** Record the commands once confirmed in project documentation and keep them current.

## Completion
A task is complete only with reproducible observed tests, relevant regression pass, source/path evidence, updated docs/status and review approval. If a dependency/tool/environment is absent, report BLOCKED and describe the missing prerequisite; do not silently replace with mocks or fake fixtures.
