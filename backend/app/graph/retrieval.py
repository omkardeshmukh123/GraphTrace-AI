"""Retrieve bounded graph evidence for project overviews and named entities."""

from collections import Counter
from io import StringIO
import re
import tokenize

import httpx

from backend.app.provider import ProviderBusy
from backend.app.graph.semantic_documents import COMMON_QUESTION_WORDS

from backend.app.graph.document_queries import documentation
from backend.app.graph.queries import adjacency, traverse
from backend.app.graph.test_queries import related_tests
from backend.app.models import CODE_TYPES, DEPENDENCY_TYPES, ArtifactGraph

REQUIREMENT_REFERENCE = re.compile(r"(?<![\w-])req-[\w-]+", re.IGNORECASE)
PROJECT_SUBJECT = r"(?:the |this |my )?(?:project|repository|repo|codebase|system)"
OVERVIEW_QUESTION = re.compile(
    rf"(?:"
    rf"(?:please )?(?:(?:briefly )?(?:explain|describe|summarize|summarise)(?: me)?|"
    rf"tell me about|give me (?:a brief |a short |an? )?(?:overview|summary) (?:of|for)) {PROJECT_SUBJECT}"
    rf"|(?:overview|summary) (?:of|for) {PROJECT_SUBJECT}"
    rf"|{PROJECT_SUBJECT} (?:overview|summary)"
    rf"|what (?:does {PROJECT_SUBJECT} do|is {PROJECT_SUBJECT}(?: about)?)"
    rf")(?: (?:in short|briefly|in a few words|at a high level))?[.?!]*"
)
QUESTION_WORDS = {"about", "could", "describe", "documentation", "explain", "implemented",
                  "implementation", "project", "requirement", "support", "tests", "their",
                  "these", "where", "which", "would"}
INVENTORY_TYPES = {
    "modules": {"MODULE", "PACKAGE", "COMPONENT", "SERVICE"},
    "packages": {"PACKAGE", "MODULE"},
    "components": {"COMPONENT", "SERVICE"},
    "services": {"SERVICE"},
    "technologies": {"TECHNOLOGY"},
    "requirements": {"REQUIREMENT"},
}
INVENTORY_QUESTION = re.compile(
    rf"(?:please )?(?:list(?: down| out)?|show(?: me)?|tell me(?: about)?|describe|explain|give me (?:a |the )?list of|"
    rf"what(?: are)?|which|how many) (?:all (?:of )?)?(?:the )?(?:main |core |major )?"
    rf"(?:(?:project|repository|repo|codebase|system)'s )?"
    rf"(?P<kind>{'|'.join(INVENTORY_TYPES)})"
    rf"(?: (?:are |have been )?(?:implemented|defined|used|present|there)| are| exist)?"
    rf"(?: (?:in|of|for|by) {PROJECT_SUBJECT})?"
    rf"(?: based on architecture and source code)?[.?!]*"
)


def _join_ranges(first, second):
    """Combine only overlapping ranges whose retained lines agree."""
    if not first.get("path") or first["path"] != second.get("path"):
        return None
    for item in (first, second):
        start, end = item.get("line_start"), item.get("line_end")
        if not isinstance(start, int) or not isinstance(end, int) or end - start != item["excerpt"].count("\n"):
            return None
    if first["line_start"] > second["line_start"]:
        first, second = second, first
    offset = second["line_start"] - first["line_start"]
    left, right = first["excerpt"].split("\n"), second["excerpt"].split("\n")
    overlap = min(len(left) - offset, len(right))
    if overlap <= 0 or left[offset:offset + overlap] != right[:overlap]:
        return None
    return {**first, "line_end": max(first["line_end"], second["line_end"]),
            "excerpt": "\n".join(left + right[overlap:])}


def bound_evidence(evidence, max_items, max_excerpt):
    truncated = bool(evidence.get("truncated"))
    if evidence["status"] == "resolved":
        for group in ("implementations", "tests", "documents", "highlights"):
            if group not in evidence:
                continue
            items = []
            seen = {}
            for row in evidence[group]:
                key = (row["id"], tuple(step["id"] for step in row.get("graph_path", [])),
                       tuple(row.get("edge_types") or ()), row.get("path"))
                if key in seen:
                    position = seen[key]
                    if items[position] == row:
                        continue
                    merged = _join_ranges(items[position], row)
                    if merged:
                        items[position] = merged
                        continue
                seen[key] = len(items)
                items.append(row)
            evidence[group] = items[:max_items]
            truncated |= len(items) > len(evidence[group])
            for item in evidence[group]:
                excerpt = item["excerpt"]
                if len(excerpt) > max_excerpt:
                    truncated = True
                    text = excerpt[:max_excerpt]
                    if isinstance(item.get("line_start"), int):
                        if excerpt[max_excerpt] != "\n" and "\n" in text:
                            text = text.rsplit("\n", 1)[0]
                        item["line_end"] = item["line_start"] + text.count("\n")
                    item["excerpt"] = text
    else:
        candidates = evidence["candidates"]
        evidence["candidates"] = candidates[:max_items]
        truncated = len(candidates) > len(evidence["candidates"])
    if truncated:
        evidence["truncated"] = True
    return evidence


def _search_terms(text: str) -> set[str]:
    text = re.sub(r"\b(?:sign[ -]?in|log[ -]?in|authentication)\b", "authentication", text.casefold())
    return {word for word in re.findall(r"[^\W_]+", text)
            if len(word) >= 5 and word not in QUESTION_WORDS}


def _source(node):
    properties = node.properties
    retained = properties.get("source_excerpt")
    if isinstance(retained, dict) and retained.get("status") == "available":
        properties = {**properties, **retained}
        snippet = retained.get("text")
        if (retained.get("truncated") and isinstance(snippet, str) and "\n" in snippet
                and isinstance(properties.get("line_start"), int)):
            complete = snippet.rsplit("\n", 1)[0]
            properties.update(text=complete, line_end=properties["line_start"] + complete.count("\n"))
    return {
        "id": node.id, "name": node.name, "path": properties.get("path"),
        "line_start": properties.get("line_start"), "line_end": properties.get("line_end"),
        "excerpt": str(properties.get("text") or ""),
    }


def validate_snapshot(graph, evidence):
    """Verify selected rows before clipping or enriching retained text."""
    if evidence["status"] != "resolved" and not evidence.get("candidates"):
        return True
    nodes = {node.id: node for node in graph.nodes}
    if any(nodes.get(candidate.id) != candidate for candidate in evidence.get("candidates", [])):
        return False
    if evidence["status"] != "resolved":
        return True
    if nodes.get(evidence["entity"].id) != evidence["entity"]:
        return False
    edges = {(edge.source, edge.type, edge.target) for edge in graph.relationships}
    directions = {(source, target) for source, _, target in edges}
    for group in ("implementations", "tests", "documents", "highlights"):
        for row in evidence.get(group, []):
            node = nodes.get(row["id"])
            if not node or row["name"] != node.name:
                return False
            source = _source(node)
            if any(row.get(key) != source[key] for key in ("path", "line_start", "line_end")):
                return False
            expected = source["excerpt"]
            if not expected and group == "highlights" and evidence.get("scope") == "project":
                expected = str(node.properties.get("description") or "")
            if row["excerpt"] != expected:
                return False
            path = row["graph_path"]
            if not path or node.id not in (path[0]["id"], path[-1]["id"]):
                return False
            if any(step["id"] not in nodes or nodes[step["id"]].name != step["name"] for step in path):
                return False
            if "edge_types" not in row:
                if any((left["id"], right["id"]) not in directions for left, right in zip(path, path[1:])):
                    return False
            else:
                kinds = row["edge_types"] or []
                if len(kinds) != len(path) - 1 or any(
                        (left["id"], kind, right["id"]) not in edges
                        for left, kind, right in zip(path, kinds, path[1:])):
                    return False
    return True


def _cite(nodes, node, path):
    return {
        **_source(node),
        "graph_path": [{"id": part, "name": nodes[part].name} for part in path],
    }


ARCHITECTURE_REQUEST = re.compile(
    r"(?:please )?(?:explain|describe|show|review|tell me about|what is|walk me through|go (?:through|throught|thru)) "
    r"(?:(?:this|the|project) )?architecture(?: of (?:this|the) (?:project|system))?"
    r"(?: and (?:find|check|try) again)?[.!?]*"
)


def _project_sources(graph, inventory, technology):
    """Cite retained symbols independently. A textual mention never asserts a graph edge."""
    if inventory and inventory not in {"technologies", "modules", "components", "services"}:
        return []
    terms = [technology] if technology else [
        node.name.casefold() for node in graph.nodes if node.type == "TECHNOLOGY" and node.name
    ]
    # Match identifier boundaries including snake_case and CamelCase.
    aliases = [re.escape(term) for term in terms if term]
    expression = re.compile(r"(?<![^\W_])(?:" + "|".join(aliases) + r")(?![^\W_])", re.I) if aliases else None
    candidates = []
    for node in graph.nodes:
        if node.type not in {"CLASS", "METHOD", "FUNCTION", "API_ENDPOINT", "INTERFACE"}:
            continue
        row = _cite({node.id: node}, node, [node.id])
        path = str(row["path"] or "")
        body = row["excerpt"].casefold()
        if not body or re.search(r"(?:^|/)(?:tests?|fixtures?|examples?)/|(?:^|/)test_", path):
            continue
        identifier = re.sub(r"([a-z])([A-Z])", r"\1 \2", node.name)
        mentions = expression and expression.search(body + " " + identifier)
        if (technology or inventory == "technologies") and not mentions:
            continue
        priority = (
            not bool(mentions),
            not bool(re.search(r"driver\(|session\(|execute_query\(|create_app\(|include_router\(", body)),
            node.type != "CLASS",
            path, row["line_start"] or 0, node.id,
        )
        candidates.append((priority, row))
    selected = []
    seen = set()
    for _, item in sorted(candidates, key=lambda pair: pair[0]):
        if item["path"] not in seen:
            selected.append(item)
            seen.add(item["path"])
    return selected


def _framework_example(graph, nodes, technology):
    """Use one statically resolved route and its actual handler, even across files."""
    candidates = []
    for edge in graph.relationships:
        if edge.type != "DEPENDS_ON":
            continue
        route, handler = nodes[edge.source], nodes[edge.target]
        if (route.type != "API_ENDPOINT" or route.properties.get("resolution") != "static"
                or str(route.properties.get("framework")).casefold() != technology):
            continue
        source = _cite(nodes, handler, [route.id, handler.id])
        if not source["excerpt"] or re.search(r"(?:^|/)(?:tests?|fixtures?|examples?)/|(?:^|/)test_", source["path"] or ""):
            continue
        priority = (bool(re.search(r"/(?:health|ping|ready|metrics)\b", route.name)),
                    not route.name.startswith("GET "), route.name, route.id)
        candidates.append((priority, route, source))
    if not candidates:
        return []
    _, route, source = min(candidates, key=lambda item: item[0])
    return [{**_cite(nodes, route, [route.id]), "type": route.type}, source]


def _project_overview(graph, inventory=None, *, technology=None, intent=None):
    nodes = {node.id: node for node in graph.nodes}
    root = nodes[graph.project_id]
    _, parents, _ = traverse(root.id, adjacency(graph.relationships, {"CONTAINS"}), 6)

    def cite(node):
        path = [node.id]
        while path[-1] in parents:
            path.append(parents[path[-1]][0])
        item = _cite(nodes, node, reversed(path))
        return {**item, "type": node.type,
                "excerpt": item["excerpt"] or str(node.properties.get("description") or "")}

    categories = {"SYSTEM": 0, "COMPONENT": 1, "REQUIREMENT": 2}
    if inventory:
        categories = {kind: index for index, kind in enumerate(sorted(INVENTORY_TYPES[inventory]))}
    highlights = sorted((node for node in graph.nodes if node.type in categories),
                        key=lambda node: (categories[node.type], node.name.casefold(), node.id))
    if technology:
        highlights = [node for node in highlights if node.name.casefold() == technology]
    inventory_terms = {inventory, inventory.rstrip("s")} if inventory else set()
    if inventory in {"modules", "packages", "components", "services"}:
        inventory_terms.update({"module", "modules", "member", "architecture", "component", "components", "service"})
    if inventory == "technologies":
        inventory_terms.update({"architecture", "stack", "dependencies", "technology"})
    def relevant_section(node):
        if not intent:
            return True
        path = str(node.properties.get("path") or "").casefold()
        if re.search(r"\b(?:mandatory workflow|development workflow|contributor workflow|git workflow|"
                     r"replaying|replay|workflow (?:review|checks?|acceptance)|project pitch|pitch deck)\b", node.name, re.I):
            return False
        if path.endswith((".py", ".tsx", ".js", ".jsx", ".ts", ".java")):
            return False
        return not re.search(r"(?:^|/)(?:agents\.md|claude\.md|contributing\.md|dev_diary\.md|"
                             r"(?:presentations?|slides?|\.github|sample_project|fixtures?|tests?)/|"
                             r"[^/]*(?:protocol|acceptance|hardening_plan|codex|master_guide)[^/]*\.md$)", path)

    def runtime_rank(node):
        title = node.name.casefold()
        path = str(node.properties.get("path") or "").casefold()
        if re.search(r"\b(?:development|contributor|mandatory|agent|git|ci|pitch|presentation|evaluation)\b", title):
            return 5
        architecture = re.search(r"\b(?:architecture|components?|subsystems?)\b", title)
        workflow = re.search(r"\b(?:workflow|data flow|request flow|pipeline|how .* works?|processing steps)\b", title)
        if architecture or workflow:
            # Prefer first-party system descriptions over a matching subfeature heading.
            root = path in {"readme.md", "architecture.md", "docs/architecture.md", "docs/workflow.md"}
            preferred = architecture if intent == "architecture" else workflow
            return (0 if root else 2) + int(not preferred)
        return 3 if re.search(r"\b(?:overview|purpose|introduction)\b", title) else 4

    documents = sorted((node for node in graph.nodes if node.type == "SECTION" and relevant_section(node)),
                       key=lambda node: (
                           runtime_rank(node) if intent else 0,
                           bool(technology and technology not in (node.name + " " + str(node.properties.get("text", ""))).casefold()),
                           str(node.properties.get("path", "")).casefold() != "architecture.md" if inventory_terms else False,
                           "/" in str(node.properties.get("path", "")),
                           not bool(inventory_terms & set(re.findall(r"[a-z]+", node.name.casefold()))) if inventory else False,
                           not str(node.properties.get("path", "")).casefold().startswith("readme."),
                           str(node.properties.get("path", "")), node.properties.get("line_start") or 0, node.id,
                       ))
    implementations = _project_sources(graph, inventory, technology)
    if technology:
        example = _framework_example(graph, nodes, technology)
        selected = {item["id"] for item in example}
        implementations = example + [item for item in implementations if item["id"] not in selected]
        documents = [node for node in documents if re.search(
            rf"(?<!\w){re.escape(technology)}(?!\w)", node.name + " " + str(node.properties.get("text", "")), re.I)]
    evidence = {
        "status": "resolved", "scope": "project", "entity": root,
        "overview": {"node_count": len(nodes), "relationship_count": len(graph.relationships),
                     "counts": dict(Counter(node.type for node in graph.nodes))},
        "highlights": [cite(node) for node in highlights],
        "documents": [cite(node) for node in documents],
        "implementations": implementations, "tests": [],
        "test_status": None, "documentation_status": None,
    }
    if inventory:
        evidence["inventory"] = inventory
        evidence["inventory_total"] = len(highlights)
    return evidence


def asks_for_test_impact(question):
    return bool(re.search(r"\btests?\b", question, re.I) and re.search(
        r"\b(?:if (?:i|we|you) (?:change|edit|remove|modify)|changing|impact|affected|impacted|breaks?)\b",
        question, re.I))


def _dependency_highlights(graph, nodes, entity, question):
    """Walk from the focus, then present each path in stored edge order."""
    subject = re.escape(entity.name.casefold().rsplit(".", 1)[-1])
    reference = str(entity.properties.get("reference") or "").casefold()
    intent = question.replace(reference, "") if reference else question
    routes = bool(re.search(r"\b(?:endpoints?|routes?|apis?)\b", intent))
    handler = entity.type == "API_ENDPOINT" and re.search(r"\b(?:handler|implements|handles)\b", question)
    exposed = routes and entity.type in {"COMPONENT", "SERVICE"}
    passive = bool(re.search(r"\b(?:called|invoked) (?:from|in)\b|\bgets? called\b", question))
    uses = bool(re.search(rf"\b(?:where|who|what)\b.*(?<!\w){subject}\s+used\b", question))
    test_review = asks_for_test_impact(intent) or bool(REVIEW_CHANGE.fullmatch(question))
    impact = test_review or bool(re.search(r"\b(?:breaks?|affected|impacted|impact|affect)\b|"
                            r"\bwhat (?:would |will )?happen[s]? if (?:i|we|you) "
                            r"(?:change[ds]?|edit(?:ed)?|remove[ds]?|modify|modified)\b", question))
    calls = passive or uses or bool(re.search(r"\b(?:callers?|calls?|calling|invokes?|invoking|called by)\b", question))
    tutor = tutor_request(question)
    if call_lookup(question):
        upstream, calls, routes = question.startswith(("who calls ", "what calls ")), True, False
    elif tutor or debugging_subject(question):
        upstream, calls, routes = False, True, False
    elif test_review and entity.type in CODE_TYPES:
        upstream = True
        calls = False
    elif handler or exposed:
        upstream = False
    elif passive or uses or impact:
        upstream = True
    elif re.search(rf"(?<!\w){subject}\s+(?:depends?|relies|rely|dependent)\s+on\b", question):
        upstream = False
    elif re.search(r"\b(?:depends?|relies) on\b|\bimpact of\b|\baffected by\b", question):
        upstream = True
    elif re.search(r"\bdependencies of\b", question):
        upstream = False
    elif re.search(rf"(?<!\w){subject}\s+(?:(?:is|be|actually|directly) )?(?:calls?|calling|invokes?|invoking)\b|\bcalled by\b", question):
        upstream = False
    elif calls:
        upstream = True
    else:
        return None

    direct = not tutor and (calls or bool(re.search(r"\b(?:direct|directly)\b", question)))
    types = {"CALLS"} if calls else DEPENDENCY_TYPES
    title = ("Direct callers" if upstream else "Direct callees") if calls else (
        "Dependents" if upstream else "Dependencies")
    if exposed or handler:
        direct = True
        types = {"EXPOSES"} if exposed else {"DEPENDS_ON"}
        title = "Exposed endpoints" if exposed else "Route handler"
    elif routes and upstream:
        title = "Affected endpoints"
    def source_order(key):
        node = nodes[key]
        path = str(node.properties.get("path") or "")
        return (path, node.properties.get("line_start") or 0, node.name, key)

    edges = sorted(graph.relationships, key=lambda edge: (source_order(edge.source), source_order(edge.target), edge.type))
    depth = 1 if direct else 3
    distances, parents, limited = traverse(entity.id, adjacency(edges, types, reverse=upstream), depth)
    rows = []
    for target in sorted(parents, key=lambda key: (distances[key], source_order(key))):
        if routes and (upstream or exposed) and nodes[target].type != "API_ENDPOINT":
            continue
        path = [target]
        while path[-1] != entity.id:
            path.append(parents[path[-1]][0])
        if not upstream:
            path.reverse()
        edge_types = [parents[key][1].type for key in (path[:-1] if upstream else path[1:])]
        rows.append({**_cite(nodes, nodes[target], path), "type": nodes[target].type, "edge_types": edge_types})
    return {"highlight_title": title, "highlights": rows, "truncated": limited and not direct}


SEARCH_TYPES = CODE_TYPES | {"REQUIREMENT", "COMPONENT", "SERVICE", "SYSTEM", "SECTION",
                             "TEST_CASE", "TEST_CLASS", "API_ENDPOINT", "TECHNOLOGY"}
INTENTS = (
    (r"\b(?:class|classes)\b", {"CLASS"}),
    (r"\b(?:methods?|functions?)\b", {"METHOD", "FUNCTION"}),
    (r"\b(?:tests?|test cases?)\b", {"TEST_CASE", "TEST_CLASS"}),
    (r"\b(?:docs?|documentation|documented|policy|guide)\b", {"SECTION"}),
    (r"\b(?:services?|components?|architecture)\b", {"SERVICE", "COMPONENT", "SYSTEM"}),
    (r"\b(?:endpoints?|routes?)\b", {"API_ENDPOINT"}),
)
FILLER = COMMON_QUESTION_WORDS | QUESTION_WORDS | set(
    "check checks function code file service services component components manages handle handles "
    "documented tell show list find does work works used use please explain tests test".split())


def _preferred_types(question):
    return {kind for pattern, kinds in INTENTS if re.search(pattern, question) for kind in kinds}


def _tokens(value):
    value = re.sub(r"([a-z])([A-Z])", r"\1 \2", value)
    return {word.removesuffix("s") for word in re.findall(r"[^\W_]+", value.casefold())
            if len(word) > 2 and word not in FILLER}


def _rank_candidates(graph, question, rank, preferred):
    """Search the current snapshot only. Ranking never adds a relationship."""
    terms = _tokens(question)
    if not terms:
        return [], "keyword"
    candidates = []
    scores = {}
    for node in graph.nodes:
        if node.type not in SEARCH_TYPES:
            continue
        source = _source(node)
        title = re.sub(r"([a-z])([A-Z])", r"\1 \2", node.name).replace("_", " ")
        body = str(source["excerpt"] or node.properties.get("description") or "")[:700]
        title_hits = terms & _tokens(title)
        hits = title_hits | (terms & _tokens(body))
        if hits:
            scores[node.id] = len(hits) + len(title_hits) + int(node.type in preferred)
        # Index compact descriptions. Raw code remains in the cited source panel.
        description = body if node.type in {"SECTION", "REQUIREMENT", "COMPONENT", "SERVICE"} else ""
        candidates.append(node.model_copy(update={"name": title, "properties": {
            "path": node.properties.get("path", ""), "text": description}}))
    mode = "keyword"
    if rank and candidates:
        try:
            best = {}
            current = {node.id for node in candidates}
            for node, passage in rank(candidates, question):
                if node.id not in current:
                    continue
                score = passage["ranking_score"]
                if not 0 <= score <= 1:
                    raise ValueError("Invalid similarity score")
                best[node.id] = max(best.get(node.id, 0), score)
        except (ProviderBusy, httpx.HTTPError, ValueError, TypeError, KeyError):
            mode = "keyword_fallback"
        else:
            mode = "hybrid"
            # Count each symbol once, even when multiple passages match.
            for node in candidates:
                if node.id in best:
                    scores.setdefault(node.id, int(node.type in preferred))
                    scores[node.id] += 2 * best[node.id]
    # Break equal search scores only. Explicit references bypass search.
    if not terms.intersection({"test", "tests", "fixture", "sample", "example", "demo"}):
        for node in graph.nodes:
            path = str(node.properties.get("path") or "")
            if node.id in scores and re.search(r"(?:^|/)(?:fixtures?|examples?|sample_project|demo|tests?)/", path, re.I):
                scores[node.id] -= 0.01
    return [(scores[node.id], node) for node in graph.nodes if node.id in scores], mode


def technology_comparison(text):
    """Keep explicit technology lists intact, including unknown and duplicate names."""
    normalized = _conversation_text(text)
    prefix = re.match(r"compare (?:project evidence for )?", normalized)
    if not prefix:
        return ()
    subjects = normalized[prefix.end():]
    if re.fullmatch(r"both|(?:the|those) (?:two|three)|all (?:three|3)", subjects):
        return (subjects,)  # The client could not resolve the conversation references.
    names = re.split(r"\s*,\s*(?:and )?|\s+(?:vs\.?|versus|and|with)\s+", subjects)
    if len(names) < 2 or not all(re.fullmatch(r"[\w.+#-]+", name) for name in names):
        return ()
    return tuple(names)


def tutor_request(question):
    """Only use an exact topic or a qualified name as the starting point."""
    match = re.fullmatch(r"(?:trace|walk me through|follow) (?:the )?([@\w./:-]+)(?:\(\))?"
                         r"(?: workflow| flow)?(?: through (?:the|this) (?:project|repository|repo))?", question)
    if match:
        return "Workflow trace", match[1]
    match = re.fullmatch(r"how does (?:the )?(?:module )?([@\w./:-]+)(?:\(\))? (?:process|handle) (?:the )?(?:input|data|requests?)", question)
    if match:
        return "Input walkthrough", match[1]
    return None


TRACE_FRAME = re.compile(r'^[ \t]*File "([^"\r\n]+)", line (\d{1,9}), in (\w+)[ \t\r]*$', re.M)
REVIEW_CHANGE = re.compile(r"what should (?:i|we) review if (?:i|we) (?:change|modify|remove|edit) ([@\w./:-]+)(?:\(\))?")


def debugging_subject(question):
    match = re.fullmatch(
        r"(?:why (?:might|does|did|would|could|can) ([@\w./:-]+)(?:\(\))? (?:fail|crash|throw|raise an error)"
        r"|(?:help me )?(?:debug|troubleshoot) ([@\w./:-]+)(?:\(\))?)(?: with [\w.]+)?", question)
    return (match[1] or match[2]) if match else None


def call_lookup(text):
    """Return the literal symbol for a direct caller or callee request."""
    question = _conversation_text(text, preserve_case=True)
    symbol = r"`?([\w./:@-]+)(?:\(\))?`?"
    match = re.fullmatch(
        rf"(?:who|what) calls {symbol}|(?:which functions|what(?: functions)?) does {symbol} call",
        question, re.I,
    )
    return (match[1] or match[2]) if match else None


def exact_function_subject(text):
    """Call lookups and debugging must not silently substitute a similar symbol."""
    question = _conversation_text(text)
    lookup = call_lookup(text)
    tutor = tutor_request(question)
    if lookup:
        return lookup.casefold()
    review = REVIEW_CHANGE.fullmatch(question)
    if review:
        return review[1]
    return tutor[1] if tutor else debugging_subject(question)


def _conversation_text(text, *, preserve_case=False):
    """Normalize conversational framing without autocorrecting code symbols."""
    text = " ".join(text.replace("\u2019", "'").split())
    if not preserve_case:
        text = text.casefold()
    text = re.sub(r"^(?:\d{1,3}[.)]|[-*•])\s+", "", text, flags=re.I)
    text = re.sub(r"^(?:hey|hello|hi|ok|okay)[,! ]+", "", text, flags=re.I)
    text = re.sub(r"^(?:(?:can|could|would|will) (?:you|u)(?: guys)? |please |i just joined the team[, ]+)+", "", text, flags=re.I)
    text = re.sub(r"^(tell me|explain|show me) (?:in plain english|in simple terms) ", r"\1 ", text, flags=re.I)
    return re.sub(r"(?: for me| please| btw| in simple terms| in plain english| in detail| real quick)*[.?!]*$", "", text, flags=re.I)


def _project_intent(text):
    """Recognize project-level questions without swallowing a named feature."""
    subject = r"(?:(?:the|this|our|my) )?(?:project|repository|repo|codebase|system|application|app)"
    request = (r"(?:(?:give|show|tell|draw|make|create|generate) (?:me )?|explain |describe |"
               r"walk me through |what(?:'s| is) )?(?:(?:a|an|the) )?")
    flow = r"(?:end[- ]to[- ]end )?(?:workflow|work flow|flow ?chart|flow|pipeline)"
    if re.fullmatch(rf"{request}how (?:does )?{subject} (?:actually )?works?", text) or re.fullmatch(
            rf"{request}(?:{subject}(?:'s)? )?(?:{flow}(?: diagram)?|diagram)"
            rf"(?: (?:of|for|in) {subject})?", text):
        return "workflow"
    if re.fullmatch(rf"{request}(?:{subject}(?:'s)? )?(?:system |software )?architecture(?: diagram)?"
                    rf"(?: (?:of|for|in) {subject})?", text):
        return "architecture"
    if re.fullmatch(r"(?:give me |what's )?(?:the )?(?:big picture|high level overview)", text):
        return "overview"
    if re.fullmatch(r"(?:what(?:'s| is)|which|tell me|show me|list) (?:the |our |this project's )?"
                    r"(?:tech stack|technology stack|stack)(?: here| (?:of|for|in) (?:this|the) project)?", text):
        return "technologies"
    if re.fullmatch(r"(?:what|which)(?: all| tools| technologies| languages| frameworks)? "
                    r"(?:have|did|do|are) (?:we|you|you guys|u|they) (?:use|used|using)"
                    r"(?: to (?:build|make))?(?: here| (?:in |for )?(?:this|the|our) (?:project|app|repo|system))?", text):
        return "technologies"
    if re.fullmatch(r"(?:walk me through |explain |tell me |break down |show me )?"
                    r"(?:what (?:this|the|our) (?:app|project|system|repo|thing) (?:actually )?does|"
                    r"what's (?:this|the project) (?:all )?about|how (?:this|the) (?:project|app|system) works)", text):
        return "overview"
    if re.fullmatch(r"(?:break down |explain |show me |walk me through )?how (?:is )?"
                    r"(?:this|the|our) (?:app|project|system|repo) (?:is )?"
                    r"(?:put together|structured|organized|organised|designed)", text):
        return "components"
    return None


UPLOAD_TITLE = "Upload route and static calls"
HANDOFF = re.compile(r"\b(?:submit|enqueue|delay)\(\s*(?:self\.)?([A-Za-z_]\w*)\s*[,)]")
BOUNDARY = re.compile(r"\b(?:submit|enqueue|delay|save|persist|commit|publish|write)\s*\(")


def workflow_code(source):
    """Hide strings and comments from call heuristics, preserving source line offsets."""
    lines = source.splitlines()
    try:
        for token in tokenize.generate_tokens(StringIO(source).readline):
            if token.type not in {tokenize.STRING, tokenize.COMMENT, tokenize.ERRORTOKEN}:
                continue
            first, left = token.start
            last, right = token.end
            for index in range(first - 1, min(len(lines), last)):
                line = lines[index]
                begin = left if index == first - 1 else 0
                end = right if index == last - 1 else len(line)
                lines[index] = line[:begin] + " " * (end - begin) + line[end:]
    except (tokenize.TokenError, IndentationError, SyntaxError):
        # An incomplete string must never supply positive implementation evidence.
        return ""
    return "\n".join(lines)


THREAD_DISPATCH = re.compile(r"\bawait\s+run_in_threadpool\s*\(\s*([A-Za-z_]\w*)\s*,")


def _imported_callback(nodes, path, lines, first, last):
    """Find an explicitly imported callback. A matching name alone is insufficient."""
    snippet = workflow_code("\n".join(lines[first - 1:last]))
    matches = list(THREAD_DISPATCH.finditer(snippet))
    if len(matches) != 1:
        return None
    match = matches[0]
    name = match[1]
    header = workflow_code("\n".join(lines[:first - 1]))
    if not re.search(r"^from (?:fastapi|starlette)\.concurrency import run_in_threadpool\s*$", header, re.M):
        return None
    imports = re.findall(rf"^from ([.\w]+) import {re.escape(name)}[ \t]*$", header, re.M)
    if len(imports) != 1:
        return None
    for symbol in (name, "run_in_threadpool"):
        if (len(re.findall(rf"\b{re.escape(symbol)}\b", snippet)) != 1 or
                re.search(rf"\b(?:def|class|as)\s+{re.escape(symbol)}\b|"
                          rf"\b{re.escape(symbol)}\s*(?::|=(?!=))", header, re.M)):
            return None
        if len(re.findall(rf"^from [\w.]+ import {re.escape(symbol)}[ \t]*$", header, re.M)) != 1:
            return None
    module = imports[0]
    level = len(module) - len(module.lstrip("."))
    segments = path.split("/")
    if level >= len(segments):
        return None
    prefix = "/".join(segments[:-level]) + "/" if level else ""
    suffix = prefix + module.lstrip(".").replace(".", "/") + ".py"
    candidates = [node for node in nodes.values() if node.type == "FUNCTION" and node.name == name
                  and (node.properties.get("path") == suffix or
                       (not level and str(node.properties.get("path")).endswith("/" + suffix)))]
    if len(candidates) != 1:
        return None
    return candidates[0], first - 1 + snippet[:match.end()].count("\n")


def enrich_workflow(graph, evidence, settings):
    """Show bounded snapshot lines for indirect transfers without fabricating CALLS."""
    if evidence.get("highlight_title") != UPLOAD_TITLE:
        return
    from backend.app.git_repository import _expected_file_hash, _read_snapshot_file
    from backend.app.source_retention import git_source_archive_path

    nodes = {node.id: node for node in graph.nodes}
    archive = git_source_archive_path(settings, graph.project_id)
    files = {}
    rows = evidence["highlights"]
    seen = {row["id"] for row in rows}
    calls = adjacency(graph.relationships, {"CALLS"})
    limit = min(120, settings.evidence_items_per_type)
    if len(rows) > limit:
        del rows[limit:]
        evidence["truncated"] = True
    for row in rows:
        node = nodes[row["id"]]
        path = row["path"]
        first = node.properties.get("line_start")
        last = node.properties.get("line_end")
        if (not isinstance(path, str) or not path.endswith(".py") or not isinstance(first, int)
                or not isinstance(last, int) or not 0 < first <= last):
            continue
        if path not in files:
            if len(files) >= 8:
                continue
            digest = _expected_file_hash(graph, path)
            text = _read_snapshot_file(archive, path, digest, settings) if digest else None
            files[path] = text.splitlines() if text else []
        lines = files[path]
        if last > len(lines):
            continue
        code = workflow_code("\n".join(lines[first - 1:last])).splitlines()
        if node.id == evidence["entity"].id and (transfer := _imported_callback(nodes, path, lines, first, last)):
            worker, index = transfer
            start = max(first - 1, index - 5)
            end = next((k + 1 for k in range(index, min(last, index + 16)) if lines[k].strip() == ")"), index + 1)
            row.update(line_start=start + 1, line_end=end, excerpt="\n".join(lines[start:end]))
            distances, parents, limited = traverse(worker.id, calls, 3)
            for target in sorted(distances, key=lambda key: (distances[key], nodes[key].name, key)):
                if len(rows) >= limit + 8:
                    evidence["truncated"] = True
                    break
                if target in seen:
                    continue
                chain = [target]
                while chain[-1] != worker.id:
                    chain.append(parents[chain[-1]][0])
                seen.add(target)
                rows.append({**_cite(nodes, nodes[target], reversed(chain)), "type": nodes[target].type,
                             "edge_types": ["CALLS"] * distances[target]})
            if limited:
                evidence["truncated"] = True
            continue
        matches = [offset for offset, line in enumerate(code) if BOUNDARY.search(line)
                   and not line.lstrip().startswith(("def ", "async def "))]
        # Prefer the final store operation over incidental writes to a temporary archive.
        for offset in reversed(matches):
            index = first - 1 + offset
            line = code[offset]
            # Keep the excerpt contiguous and the displayed line numbers accurate.
            start = max(first - 1, index - 5)
            row.update(line_start=start + 1, line_end=index + 1, excerpt="\n".join(lines[start:index + 1]))
            match = HANDOFF.search(line)
            if not match or not re.match(r"^\s*[\w.]+\.(?:submit|enqueue|delay)\(", line):
                break
            reference = node.properties.get("reference", "").rsplit(".", 1)[0]
            expected = reference + "." + match[1] if "self." + match[1] in line else path + "::" + match[1]
            workers = [part for part in graph.nodes if part.type in {"METHOD", "FUNCTION"}
                       and part.properties.get("reference") == expected and part.properties.get("path") == path]
            if len(workers) != 1 or workers[0].id in seen:
                break
            worker = workers[0]
            # A callback reference is source evidence only. Restart traversal at the worker.
            for target in [worker.id, *(key for key, _ in calls.get(worker.id, []))]:
                if target in seen or len(rows) >= limit + 8:
                    continue
                seen.add(target)
                chain = [worker.id] if target == worker.id else [worker.id, target]
                rows.append({**_cite(nodes, nodes[target], chain), "type": nodes[target].type,
                             "edge_types": ["CALLS"] * (len(chain) - 1)})
            break
    # Preserve the worker and its independently rooted callees under the answer cap.
    rows.sort(key=lambda row: len(row["graph_path"]) > 3)


def _literal_requests(snippet):
    """Read a literal first argument without evaluating a test or its expressions."""
    tokens = []
    try:
        for part in tokenize.generate_tokens(StringIO(snippet).readline):
            if part.type in {tokenize.COMMENT, tokenize.NL, tokenize.INDENT, tokenize.DEDENT}:
                continue
            tokens.append(part)
            if len(tokens) < 5:
                continue
            dot, method, opening, value, following = tokens[-5:]
            if (dot.string == "." and method.string in {"put", "post"} and opening.string == "("
                    and value.type == tokenize.STRING and following.string in {",", ")"}
                    and value.string.startswith(("'/", '"/'))):
                yield method.string.upper(), value.string[1:-1]
    except (tokenize.TokenError, IndentationError, SyntaxError):
        # Retained snippets may end in the middle of a statement.
        return


def _route_test_suggestions(graph, nodes, evidence):
    """A literal request is a review hint, never a new TESTED_BY mapping."""
    linked = {item["id"] for item in evidence["tests"]}
    routes = [item["name"].partition(" ") for item in evidence["highlights"]
              if item.get("type") == "API_ENDPOINT" and item.get("edge_types") == ["DEPENDS_ON"]]
    registered = {(verb, path) for verb, _, path in routes if verb in {"POST", "PUT"} and path}
    if not registered:
        return
    candidates = []
    for item in graph.nodes:
        if item.type != "TEST_CASE" or item.id in linked:
            continue
        snippet = _source(item)
        if any(request in registered for request in _literal_requests(snippet["excerpt"])):
            candidates.append(item)
    for item in sorted(candidates, key=lambda n: (n.name, n.id))[:5]:
        evidence["highlights"].append({**_cite(nodes, item, [item.id]), "type": item.type, "edge_types": []})
    if len(candidates) > 5:
        evidence["truncated"] = True


ROUTE_FOCUS = re.compile(r"\b(GET|PUT|POST|PATCH|DELETE|HEAD|OPTIONS)\s+(/[^?\s\x60,]*)", re.I)
FILE_TOUR = re.compile(
    r"(?:walk me through|show me around|(?:summarize|summarise|explain|give me an overview of)"
    r"(?: (?:the )?(?:file|module))?) `?([\w./-]+\.(?:py|tsx?|jsx?))`?[?!.]*", re.I)
FILE_FOCUS = re.compile(r"\b(?:in|from|inside)\s+`?([\w.-]+(?:/[\w.-]+)+\.(?:py|tsx?|jsx?|java|md))\b", re.I)
SYMBOL_FOCUS = re.compile(r"(?<![\w@])@([\w./-]+(?:::[\w.]+)?)")


def _upload_evidence(graph, question, endpoints, symbols):
    """Resolve archive handlers from registered endpoints before matching common verbs."""
    nodes = {node.id: node for node in graph.nodes}
    calls = adjacency(graph.relationships, {"CALLS"})
    handlers = {}
    archive_checks = 0
    for edge in graph.relationships:
        if edge.type != "DEPENDS_ON":
            continue
        route, handler = nodes[edge.source], nodes[edge.target]
        if (route.type != "API_ENDPOINT" or handler.type not in {"FUNCTION", "METHOD"}
                or (endpoints and route.name not in endpoints)
                or route.properties.get("resolution") != "static"
                or not route.name.startswith(("POST ", "PUT "))):
            continue
        if symbols and not symbols.intersection({handler.name, handler.properties.get("reference")}):
            continue
        code = workflow_code(_source(handler)["excerpt"]).lower()
        if not re.search(r"\buploadfile\b", code):
            continue
        terms = _tokens(route.name + " " + handler.name + " " + code)
        # Neutral argument names are common. Require a reachable archive reader
        # before treating an otherwise unrelated file endpoint as a ZIP upload.
        zip_check = re.search(r"""\.endswith\(\s*['"]\.zip['"]\s*\)""", _source(handler)["excerpt"], re.I)
        if not terms & {"zip", "archive", "repository"} and not (
                zip_check and code[zip_check.start():].startswith(".endswith(")):
            if archive_checks >= 16:
                continue
            archive_checks += 1
            nearby, _, _ = traverse(handler.id, calls, 2)
            if not any(re.search(r"\b(?:ZipFile|is_zipfile|unpack_archive)\s*\(",
                                 workflow_code(_source(nodes[key])["excerpt"]))
                       for key in list(nearby)[:32]):
                continue
        handlers[route.id] = (route, handler)
    if not handlers:
        return _resolve_candidates(graph, [], question, "exact")
    impact = re.search(r"\b(?:changes?|changing|breaks?|impact|affected|tests?)\b", question)
    queued = re.search(r"\b(?:queued|async|background|jobs?)\b", question)
    matches = []
    for route, handler in handlers.values():
        # Storage-like names rank candidates only. A name cannot prove a write.
        # Scheduling a worker is a separate boundary, never a direct call to it.
        score = 0
        if len(handlers) <= 16 and len(endpoints) <= 1 and len(symbols) <= 1 and (queued or not impact):
            reachable, _, _ = traverse(handler.id, calls, 5)
            for key in reachable:
                item = nodes[key]
                code = workflow_code(_source(item)["excerpt"])
                if queued and (_tokens(route.name) & {"job", "queue"} or HANDOFF.search(code)):
                    score = 1
                elif not queued and (_tokens(item.name) & {"save", "persist", "commit", "publish", "write"}
                                     or re.search(r"\.(?:save|persist|commit)\(", code)):
                    score = 1
        matches.append((score, route))
    strongest = max(score for score, _ in matches)
    best = [route for score, route in matches if score == strongest]
    if len(best) != 1:
        candidates = {handlers[route.id][1].id for route in best}
        if not endpoints and len(candidates) == len(best):
            return _resolve_candidates(graph, [(1, nodes[key]) for key in candidates], question, "exact")
        return _resolve_candidates(graph, matches, question, "exact")
    route, handler = handlers[best[0].id]
    if impact:
        # "Which tests should I run?" can precede or follow the change clause.
        # Keep the handler as the sole focus of both evidence operations.
        intent = "impact and tests" if re.search(r"\btests?\b", question) else "impact"
        result = _entity_evidence(graph, handler, intent, "exact")
        if endpoint := next(iter(endpoints), None):
            result["highlights"] = [row for row in result["highlights"]
                                    if row.get("type") != "API_ENDPOINT" or row["name"] == endpoint]
        return result
    result = _entity_evidence(graph, handler, question, "exact")
    distances, parents, limited = traverse(handler.id, calls, 5)
    rows = [{**_cite(nodes, route, [route.id]), "type": route.type, "edge_types": []}]

    def priority(key):
        terms = _tokens(nodes[key].name)
        return (min(distances[key], 2), not bool(terms & {"publish", "save", "persist", "parse", "parser",
                                                      "extract", "summarize", "write", "store"}),
                distances[key], nodes[key].name, key)

    for other, candidate in handlers.values():
        if other.id != route.id:
            rows.append({**_cite(nodes, other, [other.id]), "type": other.type, "edge_types": []})
    for target in sorted(distances, key=priority):
        path = [target]
        while path[-1] != handler.id:
            path.append(parents[path[-1]][0])
        path = [route.id, *reversed(path)]
        rows.append({**_cite(nodes, nodes[target], path), "type": nodes[target].type,
                     "edge_types": ["DEPENDS_ON"] + ["CALLS"] * distances[target]})
    return {**result, "highlight_title": UPLOAD_TITLE, "highlights": rows,
            "truncated": limited}


def _runtime_evidence(graph, intent):
    """Prefer an indexed entry point, and never invent a connection between modules."""
    evidence = _project_overview(graph, "components" if intent == "architecture" else None, intent=intent)
    evidence["highlight_title"] = "Project " + intent
    nodes = {node.id: node for node in graph.nodes}
    def example_node(node):
        path = node.properties.get("source_file") or node.properties.get("path") or ""
        return re.search(r"(?:^|/)(?:tests?/|test_|fixtures?/|examples?/|sample[-_][^/]+/)", str(path), re.I)

    if intent == "architecture":
        # Prefer component relationships. Fall back to the indexed module tree.
        structure = {"SYSTEM", "COMPONENT", "SERVICE", "MODULE", "PACKAGE"}
        links = [edge for edge in graph.relationships if edge.type in {"COMMUNICATES_WITH", "USES", "CONTAINS", "EXPOSES"}
                 and nodes[edge.source].type in structure | {"PROJECT"}
                 and nodes[edge.target].type in structure | {"TECHNOLOGY", "API_ENDPOINT"}]
        if not links:
            links = [edge for edge in graph.relationships if edge.type in {"CONTAINS", "IMPORTS"}
                     and nodes[edge.target].type == "FILE"]
        # A bundled demo may define its own system. Never mix that graph into the host.
        links = [edge for edge in links if not example_node(nodes[edge.source]) and not example_node(nodes[edge.target])]
        order = ["COMMUNICATES_WITH", "USES", "EXPOSES", "CONTAINS", "IMPORTS"]
        links.sort(key=lambda edge: (order.index(edge.type), nodes[edge.source].name,
                                     nodes[edge.target].name, edge.target))
        rows = []
        seen = set()
        for edge in links:
            if edge.target in seen or edge.source == edge.target:
                continue
            seen.add(edge.target)
            target = nodes[edge.target]
            row = _cite(nodes, target, [edge.source, edge.target])
            rows.append({**row, "type": target.type, "edge_types": [edge.type],
                         "excerpt": row["excerpt"] or str(target.properties.get("description") or "")})
        if rows:
            evidence["highlights"] = rows
        return evidence

    calls = adjacency(graph.relationships, {"CALLS"})
    routes = {edge.source: edge.target for edge in graph.relationships
              if edge.type == "DEPENDS_ON" and nodes[edge.source].type == "API_ENDPOINT"
              and nodes[edge.target].type in {"FUNCTION", "METHOD"}}
    starts = [*routes, *(node.id for node in graph.nodes if node.id in calls and not example_node(node))]

    def priority(key):
        node = nodes[key]
        name = node.name.casefold()
        return (key not in routes, not name.startswith(("post ", "put ", "main", "run", "start")),
                not bool(re.search(r"upload|analy[sz]e|process|submit|checkout", name)),
                name, str(node.properties.get("path") or ""), key)

    for key in sorted(starts, key=priority)[:32]:
        first = routes.get(key, key)
        path = [key, first] if key in routes else [key]
        types = ["DEPENDS_ON"] if key in routes else []
        for _ in range(4):
            choices = [target for target, _ in calls.get(path[-1], []) if target not in path
                       and not nodes[target].name.startswith("__") and not example_node(nodes[target])]
            if not choices:
                break
            path.append(min(choices, key=priority))
            types.append("CALLS")
        if not types or example_node(nodes[first]):
            continue
        evidence["implementations"] = [
            {**_cite(nodes, nodes[item], path[:index + 1]), "edge_types": types[:index]}
            for index, item in enumerate(path)]
        break
    return evidence


def _project_lesson_evidence(graph):
    evidence = _project_overview(graph)
    evidence["highlight_title"] = "Project lesson"
    # Use the same verified example at every depth. Prefer a cross-file call.
    nodes = {node.id: node for node in graph.nodes}

    def production(node):
        path = node.properties.get("path") or ""
        return (node.type in {"METHOD", "FUNCTION"} and path and _source(node)["excerpt"]
                and not re.search(r"(?:^|/)(?:tests?/|test_|fixtures?/|examples?/)", path, re.I))

    candidates = ((nodes[edge.source], nodes[edge.target]) for edge in graph.relationships
                  if edge.type == "CALLS" and edge.source in nodes and edge.target in nodes)
    def example_order(pair):
        caller, callee = pair
        return (caller.properties["path"] == callee.properties["path"],
                caller.properties["path"], caller.properties.get("line_start") or 0, caller.name,
                callee.properties["path"], callee.properties.get("line_start") or 0, callee.name)

    pair = min(((a, b) for a, b in candidates if a.id != b.id and production(a) and production(b)),
               key=example_order, default=None)
    if pair:
        caller, callee = pair
        evidence["implementations"] = [_cite(nodes, caller, [caller.id]),
            {**_cite(nodes, callee, [caller.id, callee.id]), "edge_types": ["CALLS"]}]
    return evidence


def retrieve_evidence(graph: ArtifactGraph, question: str, *, rank=None):
    # Preserve case-sensitive route paths before normalizing conversational words.
    endpoints = {method.upper() + " " + path.rstrip(".!") for method, path in ROUTE_FOCUS.findall(question)}
    symbols = {name.rstrip(".") for name in SYMBOL_FOCUS.findall(question)}
    original = question
    question = _conversation_text(question)
    frames = list(TRACE_FRAME.finditer(original))
    if frames:
        # Keep diagnostic text local. Never read the path from the host filesystem.
        path, number, name = frames[-1].groups()
        matches = [(1, node) for node in graph.nodes if node.type in {"METHOD", "FUNCTION"}
                   and node.properties.get("path") == path.replace("\\", "/")
                   and node.name == name
                   and (node.properties.get("line_start") or 0) <= int(number) <= (node.properties.get("line_end") or 0)]
        return _resolve_candidates(graph, matches, "debug " + name.casefold(), "exact")
    if question.startswith("traceback (most recent call last):"):
        return {"status": "no_entity", "candidates": []}
    if not endpoints and not symbols and not REQUIREMENT_REFERENCE.search(original):
        kind = _project_intent(question)
        if kind in {"workflow", "architecture"}:
            return _runtime_evidence(graph, kind)
    if re.fullmatch(r"(?:teach me|explain|show me) how (?:this|the|our) (?:project|repo|repository|codebase) works"
                    r"(?: for (?:a )?(?:beginner|intermediate|advanced)(?: developer)?)?", question):
        return _project_lesson_evidence(graph)
    if re.fullmatch(r"(?:give me (?:an? )?|show )?(?:offline|local) project summary[?.!]*", question):
        evidence = _project_overview(graph)
        evidence["highlight_title"] = "Local project summary"
        return evidence
    if not endpoints and not symbols and not REQUIREMENT_REFERENCE.search(original):
        location = FILE_FOCUS.search(original)
        if location:
            path = location[1]
            scoped = [node for node in graph.nodes if node.type in SEARCH_TYPES
                      and node.properties.get("path") == path]
            subject = original[:location.start()] + original[location.end():]
            named = [(len(node.name), node) for node in scoped
                     if re.search(rf"(?<!\w){re.escape(node.name)}(?!\w)", subject, re.I)]
            return _resolve_candidates(graph, named, question, "exact")
    if re.fullmatch(r"(?:(?:(?:i'm|i am) new here|i just joined the team)[,! ]+)?"
                    r"(?:where should i start(?: reading)?|which files should i read first|"
                    r"walk me through the files i should read first|give me a reading order)"
                    r"(?:(?: in)? this (?:project|repository|repo))?[?.!]*", question):
        evidence = _project_overview(graph)
        evidence["highlight_title"] = "Suggested reading order"
        return evidence
    references = set(REQUIREMENT_REFERENCE.findall(question))
    if (not references and ("::" not in question or symbols) and re.search(r"\bupload(?:s|ing)?\b", question)
            and re.search(r"\b(?:zip|archive|upload handler)\b", question)
            and re.search(r"\b(?:trace|workflow|break|impact|affected|change|walk (?:me )?through|step by step|"
                          r"how (?:does|do|is)|what happens (?:when|after))\b", question)):
        return _upload_evidence(graph, question, endpoints, symbols)
    if symbols and not references:
        matches = [(1, item) for item in graph.nodes if item.type in SEARCH_TYPES and
                   (item.name in symbols or item.properties.get("reference") in symbols)]
        return _resolve_candidates(graph, matches, question, "exact")
    walkthrough = FILE_TOUR.fullmatch(_conversation_text(original, preserve_case=True))
    module = re.fullmatch(r"how does (?:the )?(?:module )?([\w./-]+\.(?:py|tsx?|jsx?)) (?:process|handle) (?:input|data|requests?)[?.!]*",
                          original.strip(), re.I)
    if (walkthrough or module) and not references:
        path = (walkthrough or module)[1]
        kinds = {"FUNCTION", "METHOD"} if module else {"CLASS", "FUNCTION", "METHOD"}
        symbols = sorted((node for node in graph.nodes if node.type in kinds
                          and node.properties.get("path") == path),
                         key=lambda node: (node.properties.get("line_start") or 0, node.id))
        if not symbols:
            return {"status":"no_entity", "candidates":[]}
        nodes = {node.id: node for node in graph.nodes}
        calls = []
        summary = walkthrough and walkthrough[0].lower().startswith(("summarize ", "summarise ", "give me an overview of "))
        if summary:
            local = {symbol.id for symbol in symbols}
            for edge in graph.relationships:
                if edge.type == "CALLS" and edge.source in local:
                    calls.append({**_cite(nodes, nodes[edge.target], [edge.source, edge.target]),
                                  "edge_types": ["CALLS"]})
        return {"status":"resolved", "scope":"project", "entity":nodes[graph.project_id],
                "overview":{"node_count":len(nodes), "relationship_count":len(graph.relationships),
                            "counts":dict(Counter(node.type for node in graph.nodes))},
                "highlights":calls, "documents":[], "tests":[],
                "highlight_title":"Module inputs" if module else "Module summary" if summary else "File walkthrough",
                "implementations":[_cite(nodes, node, [node.id]) for node in symbols],
                "test_status":None, "documentation_status":None}
    project_kind = _project_intent(question) if not references else None
    if project_kind:
        return _project_overview(graph, None if project_kind == "overview" else project_kind)
    inventory = INVENTORY_QUESTION.fullmatch(question)
    comparison = technology_comparison(original)
    if comparison and not references:
        subjects = list(dict.fromkeys(comparison))
        indexed = {node.name.casefold() for node in graph.nodes if node.type == "TECHNOLOGY"}
        if len(subjects) not in (2, 3) or len(subjects) != len(comparison) or not indexed.issuperset(subjects):
            return {"status": "no_entity", "candidates": []}
        parts = [_project_overview(graph, "technologies", technology=subject) for subject in subjects]
        evidence = parts[0].copy()
        evidence["highlight_title"] = "Technology comparison"
        evidence["inventory_total"] = len(subjects)
        for group in ("highlights", "implementations", "documents"):
            evidence[group] = [row for part in parts for row in part[group][:1]]
        return evidence
    if not references and ARCHITECTURE_REQUEST.fullmatch(question):
        return _runtime_evidence(graph, "architecture")
    if not references and inventory:
        return _project_overview(graph, inventory.group("kind"))
    if not references and OVERVIEW_QUESTION.fullmatch(question):
        return _project_overview(graph)
    question = re.sub(r"\bfast api\b", "fastapi", question)
    explanation = re.match(r"(?:how (?:does|do)|why(?: did we (?:choose|pick))?|explain|describe) ", question)
    usage = re.search(r"\b(?:implemented|implementation|integrated|configured|wired|using|uses|used|use|set up)\b", question)
    if not references and (explanation or usage):
        technologies = {node.name.casefold() for node in graph.nodes if node.type == "TECHNOLOGY"
                        and re.search(rf"(?<!\w){re.escape(node.name.casefold())}(?!\w)", question)}
        if len(technologies) == 1:
            technology = technologies.pop()
            if usage or re.match(rf"(?:the |our |this )?{re.escape(technology)}\b", question[explanation.end():]):
                return _project_overview(graph, "technologies", technology=technology)
    subject = exact_function_subject(original)
    if subject and not references:
        eligible = CODE_TYPES if REVIEW_CHANGE.fullmatch(question) else {"METHOD", "FUNCTION"}
        literal = call_lookup(original)
        exact = []
        for node in graph.nodes:
            if node.type in eligible:
                reference = str(node.properties.get("reference") or "")
                names = {reference} if "::" in subject else {node.name, reference.split("::")[-1]}
                if any(name.casefold() == subject for name in names):
                    exact.append((2 if literal in names else 1, node))
        if not exact and tutor_request(question):
            # Topic aliases select candidates only. The graph must still prove every hop.
            aliases = {"authentication": {"login", "authenticate", "sign_in", "signin"},
                       "registration": {"register", "sign_up", "signup"}}
            entries = aliases.get(subject, set())
            if entries:
                # A topic asks for a traceable example. Ties stay ambiguous.
                starts = {edge.source for edge in graph.relationships if edge.type == "CALLS"}
                definitions = [(1 + int(node.id in starts), node) for node in graph.nodes if node.type in {"METHOD", "FUNCTION"}
                               and node.name.casefold() in entries]
                return _resolve_candidates(graph, definitions, question, "keyword")
        return _resolve_candidates(graph, exact, question, "exact")
    matches = []
    mode = "exact"
    requirement_matches = []
    preferred = _preferred_types(question)
    terms = _search_terms(question)
    for node in graph.nodes:
        if node.type not in SEARCH_TYPES:
            continue
        reference = str(node.properties.get("reference") or "").casefold()
        if references:
            if node.type == "REQUIREMENT" and reference in references:
                matches.append((0, node))
            continue
        names = {reference, node.name.casefold()}
        if node.type in {"METHOD", "FUNCTION"} and "::" in reference:
            names.add(reference.rsplit("::", 1)[-1])
        for name in names - {""}:
            if name in FILLER or name == "project":
                continue
            if re.search(rf"(?<![\w-]){re.escape(name)}(?![\w-])", question):
                matches.append((2 * len(name) + int(node.type in preferred), node))
        if node.type == "REQUIREMENT":
            overlap = terms & _search_terms(node.name)
            if overlap:
                requirement_matches.append((len(overlap), node))
    if not matches and not references:
        if requirement_matches and (not preferred or "requirement" in question):
            matches = requirement_matches
            mode = "keyword"
        else:
            matches, mode = _rank_candidates(graph, question, rank, preferred)
    return _resolve_candidates(graph, matches, question, mode)


def _resolve_candidates(graph, matches, question, mode):
    strongest = max((score for score, _ in matches), default=0)
    candidates = {node.id: node for score, node in matches if score == strongest}
    if len(candidates) != 1:
        return {
            "status": "ambiguous" if candidates else "no_entity", "retrieval_mode": mode,
            "candidates": sorted(candidates.values(), key=lambda node: node.id),
        }

    return _entity_evidence(graph, next(iter(candidates.values())), question, mode)


def _entity_evidence(graph, entity, question, mode):
    nodes = {node.id: node for node in graph.nodes}
    paths = None
    if entity.type in CODE_TYPES | {"API_ENDPOINT", "SERVICE", "COMPONENT"}:
        paths = _dependency_highlights(graph, nodes, entity, question)
        tutor = tutor_request(question)
        if paths and entity.type in {"FUNCTION", "METHOD"} and (debugging_subject(question) or tutor):
            paths["highlight_title"] = tutor[0] if tutor else "Debugging checklist"
            paths["highlights"].insert(0, {**_cite(nodes, entity, [entity.id]), "type": entity.type})
    if paths is None:
        paths = {"highlights": [{**_cite(nodes, entity, [entity.id]), "type": entity.type}]}
    test_report = related_tests(graph, entity.id)
    docs_report = documentation(graph, entity.id, limit=None)
    implementation_ids = sorted({edge.target for edge in graph.relationships
                                 if edge.source == entity.id and edge.type == "IMPLEMENTED_BY"})

    def related(items, report):
        paths = {}
        for path in report["evidence_paths"]:
            previous = paths.get(path[-1])
            if previous is None or (len(path), path) < (len(previous), previous):
                paths[path[-1]] = path
        return [_cite(nodes, node, paths[node.id]) for node in items]

    evidence = {
        "status": "resolved", "entity": entity, **paths, "retrieval_mode": mode,
        "implementations": [_cite(nodes, nodes[target], [entity.id, target]) for target in implementation_ids],
        "tests": related(test_report["tests"], test_report),
        "documents": related(docs_report["sections"], docs_report),
        "test_status": test_report["status"], "documentation_status": docs_report["status"],
    }
    if paths.get("highlight_title") == "Dependents":
        review = REVIEW_CHANGE.fullmatch(question)
        if review:
            evidence["highlight_title"] = "Change review"
        if review or re.search(r"\btests?\b", question):
            _route_test_suggestions(graph, nodes, evidence)
    return evidence


def planned_evidence(graph, plan, question, rank=None):
    """Allow a fixed inventory or a fresh search. Never accept model-provided node IDs or paths."""
    if plan.intent == "overview":
        return _project_overview(graph)
    if plan.intent == "architecture":
        return _project_overview(graph, "components")
    terms = " ".join(plan.terms.casefold().split())
    if plan.intent == "inventory" and terms in INVENTORY_TYPES:
        return _project_overview(graph, terms)
    if plan.intent != "search" or not re.fullmatch(r"[a-z][a-z0-9 ]{2,100}", terms):
        return None
    matches, mode = _rank_candidates(graph, terms, rank, _preferred_types(terms))
    if not matches:
        return None
    return _resolve_candidates(graph, matches, question, mode)
