"""Markdown heading sections with exact, project-local code references."""

from collections import Counter, defaultdict
from hashlib import sha256
from pathlib import Path
import re

from backend.app.models import CODE_TYPES, Node, Relationship, make_node_id
from .zip_handler import ZipHandler


def document_artifacts(project_id: str, root: Path, existing: list[Node]):
    inventory = ZipHandler().extract_from_path(root)
    nodes, edges = [], []
    documents = {node.properties.get("path"): node for node in existing if node.type == "DOCUMENT"}
    symbols = defaultdict(list)
    for node in existing:
        reference = node.properties.get("reference")
        if node.type in CODE_TYPES | {"REQUIREMENT"} and reference:
            symbols[reference].append(node.id)

    for file in sorted(inventory.doc_files):
        if file.suffix.lower() not in {".md", ".markdown"} or file.is_symlink():
            continue
        path = file.relative_to(root).as_posix()
        document = documents.get(path)
        document_id = document.id if document else make_node_id(project_id, "DOCUMENT", path)
        properties = {"path": path, "format": "markdown"}
        try:
            content = file.read_text(encoding="utf-8-sig")
        except (OSError, UnicodeError):
            properties["status"] = "unreadable"
            if document:
                document.properties.update(properties)
            else:
                nodes.append(Node(id=document_id, type="DOCUMENT", name=file.name, properties=properties))
            continue
        properties.update(status="parsed", content_sha256=sha256(content.encode("utf-8")).hexdigest())
        if document:
            document.properties.update(properties)
        else:
            nodes.append(Node(id=document_id, type="DOCUMENT", name=file.name, properties=properties))
            edges.append(Relationship(source=project_id, target=document_id, type="CONTAINS"))
        lines = content.splitlines()
        if not lines:
            continue
        headings = []
        fence = None
        reference_lines = []
        for number, line in enumerate(lines, 1):
            marker = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line)
            if fence:
                if marker and marker[1][0] == fence[0] and len(marker[1]) >= len(fence) and not marker[2].strip():
                    fence = None
                continue
            if marker:
                fence = marker[1]
                continue
            match = re.match(r"^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$", line)
            if match:
                headings.append((number, match[2]))
            reference_lines.append((number, line))
        if not headings or headings[0][0] > 1:
            headings.insert(0, (1, file.name))
        anchors = Counter()
        used_anchors = set()
        for index, (start, title) in enumerate(headings):
            end = headings[index + 1][0] - 1 if index + 1 < len(headings) else len(lines)
            anchor = re.sub(r"[^\w\s-]", "", title.lower()).strip().replace(" ", "-") or "section"
            base = anchor
            while anchor in used_anchors:
                anchors[base] += 1
                anchor = f"{base}-{anchors[base]}"
            used_anchors.add(anchor)
            section_id = make_node_id(project_id, "SECTION", path + "#" + anchor)
            nodes.append(Node(id=section_id, type="SECTION", name=title, properties={
                **properties, "anchor": anchor, "line_start": start, "line_end": max(start, end),
                "text": "\n".join(lines[start - 1:end]),
            }))
            edges.append(Relationship(source=document_id, target=section_id, type="CONTAINS"))
            linked = set()
            unresolved = []
            for number, line in reference_lines:
                if not start <= number <= end:
                    continue
                for reference in re.findall(r"(?<!`)`([^`\n]+)`(?!`)", line):
                    matches = symbols.get(reference, [])
                    if len(matches) != 1:
                        if "::" in reference or reference.startswith("REQ-"):
                            unresolved.append({"reference": reference, "line_start": number,
                                               "status": "ambiguous" if matches else "unmapped"})
                        continue
                    if matches[0] in linked:
                        continue
                    target = matches[0]
                    linked.add(target)
                    evidence = {"path": path, "line_start": number, "line_end": number,
                                "reference": reference, "provenance": "explicit_reference",
                                "content_sha256": properties["content_sha256"]}
                    edges.extend([
                        Relationship(source=section_id, target=target, type="REFERENCES", properties=evidence),
                        Relationship(source=target, target=section_id, type="DOCUMENTED_BY", properties=evidence),
                    ])
            nodes[-1].properties["unresolved_references"] = unresolved
    return nodes, edges
