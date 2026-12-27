"""
M2 — Knowledge Graph Engine — Graph Writer Plugin
==================================================
Owner: Member 2 (Knowledge Graph)

This module is the M2 side of the M3 graph-writer plugin interface.
M3's Neo4jGraphStore calls this via the plugin system:
    GRAPHTRACE_GRAPH_WRITER=backend.knowledge_graph.graph_writer:write_graph

What it does:
  - Receives the shared ArtifactGraph (nodes + relationships) produced by M3.
  - Writes the entire graph to Neo4j in a single transaction.
  - Uses M2's established Neo4j connection pool (knowledge_graph/connection.py).
  - Enforces the entity_identity uniqueness constraint on first write.
  - Rejects duplicate projects (HTTP 409) and rolls back on any failure.

Neo4j schema applied by this module:
    CREATE CONSTRAINT entity_identity IF NOT EXISTS
    FOR (n:Entity) REQUIRE (n.project_id, n.id) IS UNIQUE;

All writes go through M2's Neo4j driver singleton — no separate connection
management is needed in M3's app layer.
"""

import json
import logging
from typing import Any

from neo4j.exceptions import ConstraintError

from backend.app.errors import AppError
from backend.app.models import ArtifactGraph

logger = logging.getLogger(__name__)

# Whitelist of allowed relationship types (prevents Cypher injection)
_ALLOWED_REL_TYPES = {
    # Phase 1 — code structure
    "CONTAINS", "IMPORTS", "CALLS", "EXTENDS", "IMPLEMENTS",
    "DEPENDS_ON", "IMPLEMENTED_BY", "DOCUMENTED_BY", "USES", "PART_OF",
    # Phase 4 — Architecture Intelligence
    "COMMUNICATES_WITH", "EXPOSES", "TESTED_BY",
    "REFERENCES", "DESCRIBES",
}

# Optional extra labels for richer Neo4j schema
_EXTRA_LABELS: dict[str, str] = {
    "API_ENDPOINT": "ApiEndpoint",
    "SECTION": "Section",
    "TEST_FILE": "TestFile",
    "TEST_CLASS": "TestClass",
    "TEST_CASE": "TestCase",
    # Phase 1 — code entities
    "FILE":        "File",
    "CLASS":       "Class",
    "FUNCTION":    "Function",
    "METHOD":      "Method",
    "PACKAGE":     "Package",
    "MODULE":      "Module",
    "REQUIREMENT": "Requirement",
    "DOCUMENT":    "Document",
    "TECHNOLOGY":  "Technology",
    "PROJECT":     "Project",
    # Phase 4 — Architecture Intelligence
    "SYSTEM":      "System",
    "COMPONENT":   "Component",
    "SERVICE":     "Service",
}


def write_graph(*, graph: ArtifactGraph, driver, database: str) -> None:
    """
    Write the entire ArtifactGraph to Neo4j in a single transaction.
    Called by M3's Neo4jGraphStore.save().

    Raises:
        AppError(409) — if the project already exists
        AppError(500) — on any other write failure (triggers transaction rollback)
    """
    _ensure_schema(driver, database)

    with driver.session(database=database) as session:
        try:
            session.execute_write(_write_transaction, graph)
        except ConstraintError as exc:
            # A concurrent import can commit after the transaction's existence check.
            if session.execute_read(_project_exists, graph.project_id):
                raise AppError(409, "project_exists", "Project already exists. Use a new project ID.") from exc
            raise

    logger.info(
        "Wrote project %s: %d nodes, %d relationships",
        graph.project_id, len(graph.nodes), len(graph.relationships),
    )


def _ensure_schema(driver, database: str) -> None:
    """
    Create the uniqueness constraint required by M3's read adapter.
    Idempotent — uses IF NOT EXISTS.
    """
    with driver.session(database=database) as session:
        session.run(
            """
            CREATE CONSTRAINT entity_identity IF NOT EXISTS
            FOR (n:Entity) REQUIRE (n.project_id, n.id) IS UNIQUE
            """
        )


def _project_exists(tx, project_id: str) -> bool:
    existing = tx.run(
        "MATCH (n:Entity {project_id: $project_id, id: $project_id}) RETURN count(n) AS cnt",
        project_id=project_id,
    ).single()
    return bool(existing and existing["cnt"] > 0)


def _write_transaction(tx, graph: ArtifactGraph) -> None:
    """
    All graph writes inside a single Neo4j transaction.
    On any failure, Neo4j rolls back — no partial graphs.
    """
    project_id = graph.project_id

    # ── 1. Check for existing project (reject duplicates) ─────────────────
    if _project_exists(tx, project_id):
        raise AppError(409, "project_exists", "Project already exists. Use a new project ID.")

    # ── 2. Find and create the PROJECT node first ──────────────────────────
    project_node = next(
        (node for node in graph.nodes if node.id == graph.project_id), None
    )
    if project_node is None:
        raise AppError(500, "missing_project_node", "ArtifactGraph is missing its PROJECT node.")

    _create_node(tx, project_node, project_id)

    # ── 3. Create all remaining nodes in batches ───────────────────────────
    other_nodes = [node for node in graph.nodes if node.id != project_id]
    batch_size = 200
    for i in range(0, len(other_nodes), batch_size):
        batch = other_nodes[i : i + batch_size]
        _create_nodes_batch(tx, batch, project_id)

    # ── 4. Create all relationships in batches ─────────────────────────────
    for i in range(0, len(graph.relationships), batch_size):
        batch = graph.relationships[i : i + batch_size]
        _create_relationships_batch(tx, batch, project_id)


def _create_node(tx, node, project_id: str) -> None:
    """Create a single node (used for the PROJECT node)."""
    extra_label = _EXTRA_LABELS.get(node.type, "")
    label_clause = f":Entity:{extra_label}" if extra_label else ":Entity"

    tx.run(
        f"""
        CREATE (n{label_clause} {{
            project_id: $project_id,
            id: $id,
            type: $type,
            name: $name,
            properties_json: $properties_json
        }})
        """,
        project_id=project_id,
        id=node.id,
        type=node.type,
        name=node.name,
        properties_json=json.dumps(dict(node.properties)),
    )


def _create_nodes_batch(tx, nodes: list, project_id: str) -> None:
    """Batch-create nodes using UNWIND for performance."""
    if not nodes:
        return

    # Group by type to apply correct extra labels
    groups: dict[str, list] = {}
    for node in nodes:
        groups.setdefault(node.type, []).append(node)

    for node_type, group in groups.items():
        extra_label = _EXTRA_LABELS.get(node_type, "")
        label_clause = f":Entity:{extra_label}" if extra_label else ":Entity"

        batch = [
            {
                "project_id": project_id,
                "id": n.id,
                "type": n.type,
                "name": n.name,
                "properties_json": json.dumps(dict(n.properties)),
            }
            for n in group
        ]

        tx.run(
            f"""
            UNWIND $batch AS row
            CREATE (n{label_clause} {{
                project_id: row.project_id,
                id: row.id,
                type: row.type,
                name: row.name,
                properties_json: row.properties_json
            }})
            """,
            batch=batch,
        )


def _create_relationships_batch(tx, relationships: list, project_id: str) -> None:
    """Batch-create relationships, grouped by type."""
    if not relationships:
        return

    # Group by relationship type for safe Cypher interpolation
    groups: dict[str, list] = {}
    for rel in relationships:
        if rel.type not in _ALLOWED_REL_TYPES:
            logger.warning("Skipping disallowed relationship type: %s", rel.type)
            continue
        groups.setdefault(rel.type, []).append(rel)

    for rel_type, group in groups.items():
        batch = [
            {
                "source_id": r.source,
                "target_id": r.target,
                "properties_json": json.dumps(dict(r.properties)),
            }
            for r in group
        ]

        # rel_type is safe — we checked against _ALLOWED_REL_TYPES whitelist
        tx.run(
            f"""
            UNWIND $batch AS row
            MATCH (a:Entity {{project_id: $project_id, id: row.source_id}})
            MATCH (b:Entity {{project_id: $project_id, id: row.target_id}})
            CREATE (a)-[r:{rel_type} {{properties_json: row.properties_json}}]->(b)
            """,
            batch=batch,
            project_id=project_id,
        )
