# GraphTrace AI — Frontend Development Protocol

**Scope:** Member 4 (M4), frontend and visualization only.  
**Purpose:** Develop, improve, and test the GraphTrace AI frontend independently without changing backend implementation, while keeping future backend integration straightforward.

## 1. Mandatory scope boundary

**Do not modify any backend code.** This is a strict restriction, even if changing the backend would make a frontend task easier.

- Read backend code and documentation when necessary to understand existing behavior, endpoint contracts, response schemas, and limitations.
- Work only within the frontend directories assigned to M4 in the current ownership and restructuring documentation, plus explicitly designated frontend implementation/handoff documentation.
- Do not modify backend routes, services, parsers, graph queries, models, database schemas, migrations, backend tests, requirements, environment files, or backend configuration.
- Do not change shared or root-level configuration, infrastructure, Docker/CI settings, or another member's files without approval from the project lead.
- Do not add a new server, proxy, database, server-side business logic, or a replacement backend to bypass this restriction. A frontend framework's existing server features may be read and used as already designed; changes that cross the frontend/backend boundary require approval.
- Do not modify the authoritative project master specification, ownership rules, restructuring plan, or general development protocol. Propose changes separately if necessary.
- If a backend defect or missing capability blocks integration, document it and continue with a clearly identified frontend demo implementation where practical. Never silently repair it in the backend.

## 2. Read all relevant project documentation first

Before implementation, inspect the actual repository and read:

- Root `DEVELOPMENT_PROTOCOL.md` and any applicable `AGENTS.md` or repository instructions.
- Project Master Specification in `docs/`.
- `GT_Modules.md`, if available in the repository.
- `backend/owner.md` (ownership and module boundaries; read-only).
- Project Restructuring Markdown document in `docs/`.
- Every other relevant project-specific document, including module descriptions, API contracts, architecture, UI, testing, phase/status and implementation notes, and relevant README files.

Build an understanding of the current architecture and intended frontend responsibilities. The synopsis is not an implementation authority. Use the current restructuring and ownership decisions rather than recreating obsolete layouts. Compare documents against the actual code; distinguish planned features from working features. Report material conflicts.

The frontend protocol narrows the general development protocol: where the broader protocol authorizes work across M1–M4, that authorization does **not** apply to this frontend assignment.

## 3. Frontend baseline audit

Before new work:

1. Inspect Git status, current branch, existing changes, routing, pages, component hierarchy, styling, shared design tokens, graph visualization, API clients, state management, project selection, and existing tests.
2. Inventory existing screens, their actual backend dependencies, and any incomplete or mock-backed features.
3. Inspect existing backend routes/schemas in read-only mode and verify available contracts with safe requests to an approved development environment when possible.
4. Identify actual frontend commands for development, tests, linting, type checking, and production builds from the repository configuration.
5. Run available baseline frontend checks and record observed results. Do not repair unrelated failures during the audit.
6. Prepare a scoped frontend implementation plan. Preserve working functionality; do not rebuild the entire UI unnecessarily.

After the baseline is recorded, proceed with approved frontend tasks. Ask for a decision before major redesigns, contract-breaking changes, or changes beyond frontend scope.

## 4. Product and UI scope

GraphTrace AI is a knowledge-graph-first software engineering intelligence platform. The frontend presents facts and relationships obtained from the system; it must not invent actual graph results or become the intelligence engine.

Use the current feature inventory and project documentation to determine what already exists. The M4 scope includes, as applicable:

| Area | Frontend responsibilities |
|---|---|
| Application foundation | Consistent navigation, layouts, reusable components, routing, state handling |
| Project management | Project selection, import/upload, analysis progress and status |
| Dashboard | Actual project metrics, navigation to detail views, useful empty states |
| Knowledge graph | Zoom/pan, filtering, search, selection, relationship inspection, path highlighting |
| Code and dependencies | File/symbol details, upstream/downstream relationships, source navigation |
| Requirements | Requirement details and traceability paths |
| Architecture | Component/service views and drill-down into modules and code |
| Test Intelligence | Mapped tests, requirement-to-test trace paths, test evidence |
| Documentation Intelligence | Search, related sections, previews and source navigation |
| GraphRAG/chat | Project-grounded responses and inspectable supporting evidence |
| Change Review / impact | Potentially affected artifacts, reasons, source paths, review actions and uncertainty |

This is a scope map, not evidence that all screens or endpoints exist. Do not automatically redesign every screen or implement every future feature without prioritization.

## 5. Existing API integration — real data first

- Reuse existing API clients, types, hooks, query/cache patterns, environment configuration and authentication flow.
- For an available endpoint, use its real documented/verified contract. Do not invent new request fields or response properties and assume the backend already supports them.
- Keep API requests outside presentation components where practical. Use a typed service/data-access layer and adapt responses at the boundary.
- Preserve repository/project IDs and selected revision where applicable. Scope state and caches by project to prevent cross-project data leakage.
- Handle request cancellation, stale responses, duplicate submissions, loading, errors and retries appropriately.
- Never hide a failed real API call by silently showing demo data.
- Avoid browser requests directly to Neo4j or other databases. Do not expose API keys or credentials in client bundles, logs, source control or demo files.
- Do not pretend a mutation succeeded. Confirm import, analysis, edits or actions only after actual success, or explicitly mark the action simulated in demo mode.
- Core views must not rely on an external LLM/API key to display deterministic graph results.

## 6. Missing backend functionality — demo implementation allowed

When a new or enhanced frontend feature does not have backend support yet, implement the interface with **demo data or demo inputs**, without modifying backend code.

### Mandatory demo rules

1. First establish what backend functionality is missing. Record the missing endpoint, fields, operation or capability.
2. Use a dedicated frontend mock/fixture module or demo adapter, following existing repository conventions. Prefer deterministic typed fixtures over ad hoc values embedded throughout components.
3. Clearly label demo-backed views or sections in the UI (e.g. “Demo data — backend integration pending”). Label simulated actions and results too.
4. Separate demo and live data sources explicitly; do not silently fall back from a failed live call to mock data. If a feature mixes real and demo data, label the relevant portions individually and avoid misleading aggregate metrics.
5. Keep demo mode opt-in or confined to explicitly pending features; never let it masquerade as production data.
6. Use plausible, internally consistent fictional/sample artifact IDs, graph relationships, file paths and source snippets. Do not embed private source code, secrets or fabricated real-project measurements.
7. Include demo fixtures for populated, empty, partial, error, ambiguous, and large-data cases when applicable. Simulated errors and loading may be deterministic rather than dependent on real timing.
8. Build against a typed proposed interface so that future integration requires changing the data adapter rather than rewriting UI components.
9. Document every proposed request/response schema, field, operation, interaction and missing capability in frontend handoff documentation.
10. A demo feature is **frontend-ready / backend pending**, not fully implemented end-to-end.

Example: if the Change Review API is unavailable, build a screen with a mock report containing affected code, tests, documentation, graph paths and clearly labeled fictional evidence. Do not create a backend endpoint or show its demo output as a real analysis result.

## 7. UI/UX and design consistency

- Inspect the current design system before adding components. Match the existing visual language, theme, typography, spacing, colors, borders, interaction patterns, and application layout.
- Reuse shared components and design tokens. Avoid duplicate UI components for identical patterns and unnecessary CSS overrides.
- Make the interface clear, consistent and practical for a developer working on a complex repository. Avoid decorative clutter, redundant headings, fake metrics, excessive animation, and distracting effects.
- For substantial changes, review the layout before implementation and preserve the purpose of existing workflows.
- Every visible control must perform a meaningful action; disable or clearly identify unavailable actions rather than presenting inert buttons.
- Implement useful loading, empty, error, partial-data and unsupported states. Provide actionable feedback (e.g. retry, select project, or inspect analysis status) rather than generic failure screens.
- Keep navigation predictable; preserve project and relevant filters when moving between related views where appropriate.
- Test desktop layouts, smaller windows, long filenames, long content, overflow and zoom. Ensure responsive behavior appropriate to a developer-oriented interface.
- Provide readable contrast, keyboard navigation, visible focus, accessible labels, and appropriate textual alternatives for graph-only information. Do not use color alone to convey impact or relationship status.

## 8. Graph visualization and explainability

- Maintain existing graph library, data contracts and semantics unless an architectural change is approved.
- Respect real relationship directions and entity types. Do not invent links from visual proximity or naming similarity.
- Use a consistent legend, entity labels, selection state, graph filters, path highlighting and node details.
- Support relevant subgraphs and drill-down instead of automatically rendering an unbounded graph.
- Avoid unnecessary graph remounting or expensive layout recalculations; preserve stable node IDs and selection where possible.
- Provide source locations and evidence paths when the API supplies them. Do not invent file locations or revision references. Demo locations must be labeled as fictional.
- Distinguish confirmed, inferred, ambiguous, stale, unsupported, and unmapped relationships where supported by data. Do not display confidence as a probability unless the backend defines it that way.
- Use “No mapped tests found” when mapping is unavailable, not “No tests affected.” Likewise, distinguish an empty result from unavailable or incomplete analysis.
- For Change Review, show the actionable list first: what to review, why, and supporting evidence. Offer the relevant graph on demand. Do not invent numerical risk scores.
- GraphRAG/chat should display actual evidence and supporting paths when available, clearly identify insufficient evidence, and avoid treating model output as authoritative project knowledge.

## 9. Feature-by-feature development and testing

For every feature follow this cycle:

1. Read the relevant documents and inspect current code.
2. Define expected behavior, non-goals, backend availability, and acceptance criteria.
3. Identify affected frontend components, routes, types and adapters.
4. Add/update meaningful tests before or alongside implementation. For bug fixes, reproduce the issue with a failing test when practical.
5. Implement the smallest coherent change using existing architecture.
6. Run focused tests, fix root causes, and rerun.
7. Test integration with the real API where supported; otherwise test against labeled contract-shaped fixtures.
8. Run relevant frontend regression tests and existing lint/typecheck/build commands.
9. Open the UI in a browser when available; verify interactions and visual behavior, not just screenshots or successful builds.
10. Update implementation/handoff documentation and inspect the final Git diff for scope violations.

### Minimum test matrix

| Test area | Verify |
|---|---|
| Component/unit | Rendering, interactions, state changes, filtering, sorting, formatting, input validation |
| Data adapter/contract | Required and optional fields, nested structures, malformed responses, missing fields, project IDs, error mapping |
| Integration | Real API against approved development data where available; otherwise explicitly mocked interface; no silent fallback |
| UI/browser | Navigation, search, forms, graph selection, filters, modals, keyboard, focus, responsive layout |
| State handling | Loading, empty, error, retry, partial, unsupported, stale responses, disabled actions, demo mode |
| Regression | Existing routes, dashboards, graph interactions, traceability, project switching, shared components |
| Performance | Large graph/list rendering, slow API, duplicate requests, expensive rerenders; report observed measurements where appropriate |
| Security | Untrusted Markdown/snippets safely rendered; no unsafe HTML/URLs, exposed secrets, unauthorized data or cross-project leakage |

Use existing test frameworks and scripts. Do not add large dependencies or replace the test stack without approval. Use automated tests whenever practical, and record manual tests when browser tooling is unavailable. Never claim unrun tests passed. A passing build, mocked test or screenshot alone does not prove live integration.

## 10. Keep frontend documentation up to date

Maintain a dedicated frontend implementation and backend handoff record, preferably `docs/FRONTEND_IMPLEMENTATION.md` and `docs/FRONTEND_BACKEND_HANDOFF.md`, subject to the actual repository conventions. Reuse existing equivalent documents if present. Changes to these frontend-specific documents are permitted; editing backend-owned documentation or general specifications is not.

Update records **during development**, not only at the end.

### Frontend implementation record

For each feature record:

- Feature ID, name, route/screen, purpose, and user flow.
- Actual frontend files/components/hooks/types/adapters changed.
- Live, demo-backed, mixed, or blocked data source.
- Current functionality and limitations; error/empty/partial behavior.
- Test cases, exact commands and observed outcomes.
- Screenshots or reproduction steps when useful.
- Date/revision and next steps.

### Backend handoff record — required for every backend gap

| Field | Required detail |
|---|---|
| Feature ID and screen | Where it is used, linked frontend implementation record |
| Status / priority | Backend pending, partial, blocked, or ready for integration; P0/P1/P2 with reason |
| Current support | Actual existing endpoint/fields/limitations, based on inspection |
| Missing capability | What must be added or changed and why |
| Proposed API contract | Proposed method and endpoint or extension to existing contract; clearly not confirmed |
| Request input | Field names/types, requiredness, validation, IDs, pagination/filter/sort if needed |
| Response | Field names/types, nullability, example payload and semantics |
| Errors / unknowns | Expected error/unavailable/incomplete behavior and relevant status codes |
| Security / scope | Authentication needs, project/revision scoping, permissions, safe input |
| Demo implementation | Exact fixture, type and adapter file locations; mode used |
| Integration steps | Which adapter and types need updating when a real API is available |
| Acceptance tests | Real API scenarios and expected outcomes, including negatives |

All new contracts are **proposals** until reviewed with the backend developer. Do not force the backend to match poorly designed demo data if its architecture suggests a better contract; agree on changes and update frontend adapters/types accordingly.

Example proposed handoff:

    Feature: Change Review — affected tests
    Status: BACKEND_PENDING (example only)
    Missing: structured impact results with graph paths and mapping availability.
    Proposed response fields: entityId, artifactType, title, impactKind,
      evidencePath, sourceLocation, mappingStatus.
    Demo: dedicated typed report fixture and adapter in frontend.
    Acceptance: real API returns correct mapped tests, excludes unrelated tests,
      distinguishes unmapped from empty, and exposes genuine source evidence.

Replace illustrative paths and fields with actual inspected/proposed values in the real record.

## 11. Git and collaboration

- Work on a separate frontend feature branch from the team's agreed base; coordinate before merging.
- Inspect `git status` at the start and end of every task. Preserve other members' uncommitted changes.
- Group changes logically: frontend code, frontend tests and related handoff docs.
- Never overwrite, revert, stage or commit another developer's backend changes.
- Review `git diff`, staged changes if any, and `git diff --check`. Confirm every task-owned modified/untracked file is within authorized scope.
- Do not force-push, rewrite shared history, merge, deploy, or make destructive changes without approval.
- Use a development/test project for browser tests and API interactions; do not mutate production data or run scripts from untrusted uploaded repositories.

## 12. Completion criteria and reporting

A feature is frontend-ready only when:

- Intended UI behavior and relevant states are implemented and verified.
- Existing supported APIs are integrated, or missing functionality is clearly demo-backed.
- UI components are maintainable and fit the existing design.
- Relevant tests and regression checks pass, or any blockers are transparently recorded.
- Implementation and API handoff documentation are current.
- No backend or unauthorized shared files were modified by this task.

Use honest status labels:

- `READY_FOR_REVIEW`: frontend work prepared, verification/review pending.
- `FRONTEND_READY_DEMO`: verified frontend with demo data; backend integration pending.
- `INTEGRATED_VERIFIED`: real API connected and relevant end-to-end behavior verified.
- `PARTIAL` / `BLOCKED`: incomplete or unable to verify.

After every feature report: what changed, files touched, live/demo portions, actual checks and outcomes, backend gaps, documentation updated, and remaining issues. Explicitly confirm whether the task changed any backend files. If backend files were already dirty before the task, report them separately without touching them.

## 13. Starting instruction

Begin by reading this protocol, the general development protocol, ownership/restructuring documents, and all other relevant project documentation. Audit the current M4 frontend and read its backend contracts without editing backend files. Establish a baseline and propose a prioritized frontend plan. Implement assigned features incrementally, test continuously, and record every backend integration requirement.

**Frontend only. Real APIs where available. Clearly labeled demos where unavailable. Up-to-date handoff documentation for every new capability. No fabricated test or integration claims.**
