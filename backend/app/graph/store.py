import json
import os
from collections import Counter
from hashlib import sha256
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import Protocol

from pydantic import TypeAdapter, ValidationError

from backend.app.config import Settings
from backend.app.errors import AppError
from backend.app.models import AnalysisDiagnostics, ArtifactGraph, Identifier, ProjectSummary, Relationship, GitRevision, GitRevisionInfo
from backend.app.graph.project_evidence import mapping_review
from backend.app.plugins import load_plugin


def git_revision_info(properties) -> GitRevisionInfo | None:
    if properties.get("git_revision"):
        try:
            metadata = GitRevision.model_validate(properties["git_revision"])
            return GitRevisionInfo.model_validate(metadata.model_dump(exclude={"changes", "exclusions", "omitted_changes"}))
        except ValidationError:
            pass
    return None


def summarize(graph: ArtifactGraph) -> ProjectSummary:
    project = next(node for node in graph.nodes if node.id == graph.project_id)
    analysis = project.properties.get("analysis")
    if analysis is not None:
        try:
            analysis = AnalysisDiagnostics.model_validate(analysis)
        except ValidationError:
            analysis = None
    return ProjectSummary(
        id=graph.project_id, name=project.name, node_count=len(graph.nodes),
        relationship_count=len(graph.relationships),
        counts=dict(Counter(node.type for node in graph.nodes)),
        source=str(project.properties.get("source", "import")),
        analysis=analysis,
        git_revision=git_revision_info(project.properties),
    )


class GraphStore(Protocol):
    def get(self, project_id: str) -> ArtifactGraph: ...
    def save(self, graph: ArtifactGraph) -> None: ...
    def update(self, graph: ArtifactGraph) -> None: ...
    def delete(self, project_id: str) -> None: ...
    def list_projects(self) -> list[ProjectSummary]: ...
    def check_writable(self) -> None: ...
    def ping(self) -> None: ...
    def close(self) -> None: ...
    def graph_slice(self, project_id: str, focus: str | None, kind: str | None,
                    offset: int, limit: int) -> dict: ...
    def review_mapping(self, project_id: str, review) -> dict: ...


def _decode(record):
    values = dict(record)
    values["properties"] = json.loads(values.pop("properties_json") or "{}")
    return values


class LocalGraphStore:
    """Persistent development adapter. A graph is published only after a complete write."""

    def __init__(self, data_dir: Path):
        self.directory = data_dir.resolve() / "graphs"
        self.directory.mkdir(parents=True, exist_ok=True)
        self._summary_lock = Lock()
        self._summaries = {}

    def _path(self, project_id: str) -> Path:
        TypeAdapter(Identifier).validate_python(project_id)
        # IDs may contain colons; never interpret them as Windows stream names.
        digest = sha256(project_id.encode("utf-8")).hexdigest()
        return self.directory / f"graph-{digest}.json"

    def get(self, project_id: str) -> ArtifactGraph:
        try:
            return ArtifactGraph.model_validate_json(self._path(project_id).read_text(encoding="utf-8"))
        except FileNotFoundError as exc:
            raise AppError(404, "project_not_found", "Project does not exist.") from exc

    def save(self, graph: ArtifactGraph, overwrite: bool = False) -> None:
        target = self._path(graph.project_id)
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=self.directory, suffix=".tmp", delete=False) as file:
            temporary = Path(file.name)
            try:
                file.write(graph.model_dump_json(indent=2))
                file.flush()
                os.fsync(file.fileno())
            except Exception:
                file.close()
                temporary.unlink(missing_ok=True)
                raise
        try:
            if overwrite:
                os.replace(temporary, target)
                return
            # An atomic link prevents both partial reads and accidental overwrites.
            # temporary and target are both created inside self.directory on the same filesystem.
            try:
                os.link(temporary, target)
            except FileExistsError:
                raise
            except (OSError, NotImplementedError) as err:
                if os.name != "nt":
                    raise AppError(503, "storage_unavailable", "Atomic project creation is unavailable.") from err
                # Windows rename fails atomically when the destination already exists.
                os.rename(temporary, target)
        except FileExistsError as exc:
            raise AppError(409, "project_exists", "This project ID already exists; use a new project ID.") from exc
        finally:
            temporary.unlink(missing_ok=True)

    def update(self, graph: ArtifactGraph) -> None:
        self.save(graph, overwrite=True)

    def delete(self, project_id: str) -> None:
        target = self._path(project_id)
        if not target.exists():
            raise AppError(404, "project_not_found", "Project does not exist.")
        target.unlink(missing_ok=True)

    def list_projects(self) -> list[ProjectSummary]:
        with self._summary_lock:
            current = {}
            for path in self.directory.glob("graph-*.json"):
                try:
                    stat = path.stat()
                    signature = stat.st_ino, stat.st_mtime_ns, stat.st_size
                    previous = self._summaries.get(path)
                    if previous and previous[0] == signature:
                        current[path] = previous
                    else:
                        current[path] = signature, summarize(ArtifactGraph.model_validate_json(path.read_bytes()))
                except FileNotFoundError:
                    continue
            self._summaries = current
            return sorted((entry[1] for entry in current.values()), key=lambda summary: summary.id)

    def graph_slice(self, project_id, focus, kind, offset, limit):
        graph = self.get(project_id)
        ids = {node.id for node in graph.nodes}
        if focus and focus not in ids:
            raise AppError(404, "node_not_found", "Node does not exist in this project.")
        if focus:
            ids = {edge.target for edge in graph.relationships if edge.source == focus} | {
                edge.source for edge in graph.relationships if edge.target == focus}
        candidates = sorted((node for node in graph.nodes
                             if node.id in ids and node.id != focus and (kind is None or node.type == kind)),
                            key=lambda node: node.id)
        capacity = limit - int(focus is not None)
        nodes = candidates[offset:offset + capacity]
        if focus:
            nodes = [next(node for node in graph.nodes if node.id == focus), *nodes]
        selected = {node.id for node in nodes}
        return {"project_id": project_id, "nodes": nodes, "truncated": offset + capacity < len(candidates),
                "relationships": [edge for edge in graph.relationships
                                  if edge.source in selected and edge.target in selected]}

    def review_mapping(self, project_id, review):
        graph = self.get(project_id)
        nodes = {node.id: node for node in graph.nodes}
        root = nodes[project_id]
        source = nodes.get(review.requirement_id)
        target = nodes.get(review.implementation_id)
        if source is None or target is None:
            raise AppError(404, "node_not_found", "A review target does not exist in this project.")
        def matches(edge):
            return (edge.source, edge.type, edge.target) == (source.id, "IMPLEMENTED_BY", target.id)
        prior = next((edge for edge in graph.relationships if matches(edge)), None)
        properties, action = mapping_review(root.properties, source.type, target.type, prior, review)
        edges = graph.relationships
        if review.decision == "remove":
            edges = [edge for edge in edges if not matches(edge)]
        elif prior is None:
            edges = [*edges, Relationship(source=source.id, target=target.id, type="IMPLEMENTED_BY",
                                           properties={"provenance": "manual", "review_version": action["version"]})]
        nodes[project_id] = root.model_copy(update={"properties": properties})
        self.update(ArtifactGraph(project_id=project_id, nodes=list(nodes.values()), relationships=edges))
        return action

    def check_writable(self) -> None:
        pass

    def ping(self) -> None:
        if not self.directory.is_dir():
            raise AppError(503, "storage_unavailable", "Local graph directory is unavailable.")

    def close(self) -> None:
        pass


class Neo4jGraphStore:
    """Reads the shared Entity schema; delegates graph writes to the teammate's builder."""

    def __init__(self, settings: Settings):
        from neo4j import GraphDatabase

        self.settings = settings
        self.driver = GraphDatabase.driver(
            settings.neo4j_uri,
            auth=(settings.neo4j_username, settings.neo4j_password.get_secret_value()),
            connection_timeout=5, connection_acquisition_timeout=5,
            max_transaction_retry_time=5,
        )

    def ping(self) -> None:
        self.driver.verify_connectivity()

    def close(self) -> None:
        self.driver.close()

    def check_writable(self) -> None:
        load_plugin(self.settings.graph_writer, "GRAPH_WRITER")
        self.ping()

    def save(self, graph: ArtifactGraph) -> None:
        writer = load_plugin(self.settings.graph_writer, "GRAPH_WRITER")
        writer(graph=graph, driver=self.driver, database=self.settings.neo4j_database)

    def update(self, graph: ArtifactGraph) -> None:
        self.save(graph)

    def get(self, project_id: str) -> ArtifactGraph:
        # Both reads use one transaction; all endpoints must belong to this project.
        def read(tx):
            nodes = list(tx.run(
                "MATCH (n:Entity {project_id: $project_id}) "
                "RETURN n.id AS id, n.type AS type, n.name AS name, "
                "n.properties_json AS properties_json ORDER BY n.id LIMIT 5001",
                project_id=project_id,
            ))
            if not nodes:
                raise AppError(404, "project_not_found", "Project does not exist.")
            edges = list(tx.run(
                "MATCH (a:Entity {project_id: $project_id})-[r]->(b:Entity {project_id: $project_id}) "
                "RETURN a.id AS source, b.id AS target, type(r) AS type, "
                "r.properties_json AS properties_json ORDER BY a.id, type(r), b.id LIMIT 20001",
                project_id=project_id,
            ))
            if len(nodes) > 5000 or len(edges) > 20000:
                raise AppError(413, "graph_too_large", "This prototype supports 5,000 nodes and 20,000 relationships per project.")
            return ArtifactGraph(project_id=project_id, nodes=[_decode(n) for n in nodes], relationships=[_decode(r) for r in edges])

        with self.driver.session(database=self.settings.neo4j_database) as session:
            return session.execute_read(read)

    def list_projects(self) -> list[ProjectSummary]:
        def read(tx):
            projects = list(tx.run(
                "MATCH (p:Entity {type: 'PROJECT'}) WHERE p.id=p.project_id "
                "MATCH (n:Entity) WHERE n.project_id=p.id "
                "WITH p, n.type AS kind, count(*) AS count "
                "RETURN p.id AS id, p.name AS name, p.properties_json AS properties_json, "
                "collect([kind, count]) AS counts ORDER BY id"
            ))
            edge_counts = {row["id"]: row["count"] for row in tx.run(
                "MATCH (a:Entity)-[r]->(b:Entity) WHERE a.project_id=b.project_id "
                "RETURN a.project_id AS id, count(r) AS count"
            )}
            result = []
            for row in projects:
                props = json.loads(row["properties_json"] or "{}")
                counts = dict(row["counts"])
                result.append(ProjectSummary(id=row["id"], name=row["name"], counts=counts,
                                             node_count=sum(counts.values()),
                                             relationship_count=edge_counts.get(row["id"], 0),
                                             source=str(props.get("source", "import")),
                                             analysis=props.get("analysis"),
                                             git_revision=git_revision_info(props)))
            return result
        with self.driver.session(database=self.settings.neo4j_database) as session:
            return session.execute_read(read)

    def graph_slice(self, project_id, focus, kind, offset, limit):
        def read(tx):
            result = tx.run(
                "MATCH (n:Entity {project_id:$project, id:$id}) "
                "RETURN n.id AS id, n.name AS name, n.type AS type, n.properties_json AS properties_json",
                project=project_id, id=focus or project_id,
            ).single()
            if result is None:
                code = "node_not_found" if focus else "project_not_found"
                raise AppError(404, code, "Project or node does not exist in this scope.")
            root = _decode(result)
            capacity = limit - int(focus is not None)
            path = ("MATCH (:Entity {project_id:$project, id:$focus})--(n:Entity {project_id:$project}) "
                    if focus else "MATCH (n:Entity {project_id:$project}) ")
            rows = list(tx.run(
                path + "WHERE ($kind IS NULL OR n.type=$kind) AND ($focus IS NULL OR n.id<>$focus) "
                "RETURN DISTINCT n.id AS id, n.name AS name, n.type AS type, n.properties_json AS properties_json "
                "ORDER BY id SKIP $offset LIMIT $limit",
                project=project_id, focus=focus, kind=kind, offset=offset, limit=capacity + 1,
            ))
            nodes = ([root] if focus else []) + [_decode(row) for row in rows[:capacity]]
            edges = [_decode(row) for row in tx.run(
                "MATCH (a:Entity {project_id:$project})-[r]->(b:Entity {project_id:$project}) "
                "WHERE a.id IN $ids AND b.id IN $ids "
                "RETURN a.id AS source, b.id AS target, type(r) AS type, r.properties_json AS properties_json",
                project=project_id, ids=[node["id"] for node in nodes],
            )]
            return {"project_id": project_id, "nodes": nodes, "relationships": edges,
                    "truncated": len(rows) > capacity}
        with self.driver.session(database=self.settings.neo4j_database) as session:
            return session.execute_read(read)

    def review_mapping(self, project_id, review):
        def write(tx):
            common = {"project": project_id, "source": review.requirement_id, "target": review.implementation_id}
            root = tx.run(
                "MATCH (p:Entity {project_id:$project, id:$project}) "
                "SET p.properties_json=p.properties_json RETURN p.properties_json AS properties", **common,
            ).single()
            endpoints = (
                "MATCH (a:Entity {project_id:$project,id:$source}), "
                "(b:Entity {project_id:$project,id:$target}) "
            )
            prior = tx.run(endpoints + "OPTIONAL MATCH (a)-[r:IMPLEMENTED_BY]->(b) "
                           "RETURN a.type AS source, b.type AS target, r IS NOT NULL AS mapped", **common).single()
            if root is None or prior is None:
                raise AppError(404, "node_not_found", "A review target does not exist in this project.")
            properties, action = mapping_review(json.loads(root["properties"] or "{}"),
                                                prior["source"], prior["target"], prior["mapped"], review)
            if review.decision == "remove":
                tx.run(endpoints + "MATCH (a)-[r:IMPLEMENTED_BY]->(b) DELETE r", **common).consume()
            elif not prior["mapped"]:
                count = tx.run(
                    "MATCH (:Entity {project_id:$project})-[r]->(:Entity {project_id:$project}) "
                    "RETURN count(r) AS size", **common,
                ).single()
                if count["size"] >= 20000:
                    raise AppError(413, "graph_too_large", "The graph reached the relationship limit.")
                tx.run(endpoints + "CREATE (a)-[:IMPLEMENTED_BY {properties_json:$properties}]->(b)",
                       **common, properties=json.dumps({"provenance": "manual", "review_version": action["version"]})).consume()
            tx.run("MATCH (p:Entity {project_id:$project,id:$project}) SET p.properties_json=$properties",
                   project=project_id, properties=json.dumps(properties)).consume()
            return action

        with self.driver.session(database=self.settings.neo4j_database) as session:
            return session.execute_write(write)

    def delete(self, project_id: str) -> None:
        def remove(tx):
            res = tx.run(
                "MATCH (n:Entity {project_id: $project_id}) DETACH DELETE n RETURN count(n) AS cnt",
                project_id=project_id,
            )
            record = res.single()
            if not record or record["cnt"] == 0:
                raise AppError(404, "project_not_found", "Project does not exist.")
        with self.driver.session(database=self.settings.neo4j_database) as session:
            session.execute_write(remove)

