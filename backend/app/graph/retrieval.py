"""Retrieve bounded graph evidence for project overviews and named entities."""

from collections import Counter
import re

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


def bound_evidence(evidence, max_items, max_excerpt):
    truncated = False
    if evidence["status"] == "resolved":
        for group in ("implementations", "tests", "documents", "highlights"):
            if group not in evidence:
                continue
            items = evidence[group]
            evidence[group] = items[:max_items]
            truncated |= len(items) > len(evidence[group])
            for item in evidence[group]:
                excerpt = item["excerpt"]
                item["excerpt"] = excerpt[:max_excerpt]
                truncated |= len(excerpt) > len(item["excerpt"])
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
    return {
        "id": node.id, "name": node.name, "path": properties.get("path"),
        "line_start": properties.get("line_start"), "line_end": properties.get("line_end"),
        "excerpt": str(properties.get("text") or ""),
    }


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
    return [_cite(nodes, route, [route.id]), source]


def _project_overview(graph, inventory=None, *, technology=None):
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
    documents = sorted((node for node in graph.nodes if node.type == "SECTION"),
                       key=lambda node: (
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
    impact = bool(re.search(r"\b(?:breaks?|affected|impacted|impact|affect)\b|"
                            r"\bwhat (?:would |will )?happen[s]? if (?:i|we|you) "
                            r"(?:change[ds]?|edit(?:ed)?|remove[ds]?|modify|modified)\b", question))
    calls = passive or uses or bool(re.search(r"\b(?:callers?|calls?|calling|invokes?|invoking|called by)\b", question))
    if handler or exposed:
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

    direct = calls or bool(re.search(r"\b(?:direct|directly)\b", question))
    types = {"CALLS"} if calls else DEPENDENCY_TYPES
    title = ("Direct callers" if upstream else "Direct callees") if calls else (
        "Dependents" if upstream else "Dependencies")
    if exposed or handler:
        direct = True
        types = {"EXPOSES"} if exposed else {"DEPENDS_ON"}
        title = "Exposed endpoints" if exposed else "Route handler"
    elif routes and upstream:
        title = "Affected endpoints"
    edges = sorted(graph.relationships, key=lambda edge: (edge.source, edge.target, edge.type))
    distances, parents, limited = traverse(entity.id, adjacency(edges, types, reverse=upstream), 1 if direct else 3)
    rows = []
    for target in sorted(parents, key=lambda key: (distances[key], key)):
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
            ranked = rank(candidates, question)
        except (ProviderBusy, httpx.HTTPError, ValueError, TypeError, KeyError):
            mode = "keyword_fallback"
        else:
            mode = "hybrid"
            for node, passage in ranked:
                # Equal scores must stay tied regardless of insertion order.
                scores.setdefault(node.id, int(node.type in preferred))
                scores[node.id] += 2 * passage["ranking_score"]
    return [(scores[node.id], node) for node in graph.nodes if node.id in scores], mode


def _conversation_text(text):
    """Normalize conversational framing without autocorrecting code symbols."""
    text = " ".join(text.casefold().replace("\u2019", "'").split())
    text = re.sub(r"^(?:\d{1,3}[.)]|[-*•])\s+", "", text)
    text = re.sub(r"^(?:hey|hello|hi|ok|okay)[,! ]+", "", text)
    text = re.sub(r"^(?:(?:can|could|would|will) (?:you|u)(?: guys)? |please |i just joined the team[, ]+)+", "", text)
    text = re.sub(r"^(tell me|explain|show me) (?:in plain english|in simple terms) ", r"\1 ", text)
    return re.sub(r"(?: for me| please| btw| in simple terms| in plain english| in detail| real quick)*[.?!]*$", "", text)


def _project_intent(text):
    """Recognize project-level questions without swallowing a named feature."""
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
        matches = [i for i in range(first - 1, last) if BOUNDARY.search(lines[i])
                   and not lines[i].lstrip().startswith(("#", "def ", "async def "))]
        # Prefer the final store operation over incidental writes to a temporary archive.
        for index in reversed(matches):
            line = lines[index]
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


def _route_test_suggestions(graph, nodes, evidence):
    """A literal request is a review hint, never a new TESTED_BY mapping."""
    linked = {item["id"] for item in evidence["tests"]}
    routes = [item["name"].partition(" ") for item in evidence["highlights"]
              if item.get("type") == "API_ENDPOINT" and item.get("edge_types") == ["DEPENDS_ON"]]
    patterns = [re.compile(rf"""\.{verb.lower()}\(\s*(['"]){re.escape(path)}\1\s*[,)]""")
                for verb, _, path in routes[:8] if verb in {"POST", "PUT"} and path]
    if not patterns:
        return
    candidates = []
    for item in graph.nodes:
        if item.type != "TEST_CASE" or item.id in linked:
            continue
        snippet = _source(item)
        if any(pattern.search(snippet["excerpt"]) for pattern in patterns):
            candidates.append(item)
    for item in sorted(candidates, key=lambda n: (n.name, n.id))[:5]:
        evidence["highlights"].append({**_cite(nodes, item, [item.id]), "type": item.type, "edge_types": []})
    if len(candidates) > 5:
        evidence["truncated"] = True


def _upload_evidence(graph, question):
    """Resolve archive handlers from registered endpoints before matching common verbs."""
    nodes = {node.id: node for node in graph.nodes}
    handlers = {}
    for edge in graph.relationships:
        if edge.type != "DEPENDS_ON":
            continue
        route, handler = nodes[edge.source], nodes[edge.target]
        if (route.type != "API_ENDPOINT" or handler.type not in {"FUNCTION", "METHOD"}
                or route.properties.get("resolution") != "static"
                or not route.name.startswith(("POST ", "PUT "))):
            continue
        code = _source(handler)["excerpt"].lower()
        if not re.search(r"\buploadfile\b", code):
            continue
        terms = _tokens(route.name + " " + handler.name + " " + code.split("):", 1)[0])
        if not terms & {"zip", "archive", "repository"}:
            continue
        handlers[handler.id] = (route, handler)
    if not handlers:
        return _resolve_candidates(graph, [], question, "exact")
    calls = adjacency(graph.relationships, {"CALLS"})
    impact = re.search(r"\b(?:change|break|impact|affected)\b", question)
    queued = re.search(r"\b(?:queued|async|background|jobs?)\b", question)
    matches = []
    for route, handler in handlers.values():
        # Storage-like names rank candidates only. A name cannot prove a write.
        # Scheduling a worker is a separate boundary, never a direct call to it.
        score = 0
        if len(handlers) <= 16 and (queued or not impact):
            reachable, _, _ = traverse(handler.id, calls, 5)
            for key in reachable:
                item = nodes[key]
                if queued and (_tokens(route.name) & {"job", "queue"} or HANDOFF.search(_source(item)["excerpt"])):
                    score = 1
                elif not queued and _tokens(item.name) & {"save", "persist", "commit", "publish", "write"}:
                    score = 1
        matches.append((score, handler))
    strongest = max(score for score, _ in matches)
    best = [handler for score, handler in matches if score == strongest]
    if len(best) != 1:
        return _resolve_candidates(graph, matches, question, "exact")
    handler = best[0]
    route = handlers[handler.id][0]
    result = _entity_evidence(graph, handler, question, "exact")
    if impact:
        return result
    distances, parents, limited = traverse(handler.id, calls, 5)
    rows = [{**_cite(nodes, route, [route.id]), "type": route.type, "edge_types": []}]

    def priority(key):
        terms = _tokens(nodes[key].name)
        return (min(distances[key], 2), not bool(terms & {"publish", "save", "persist", "parse", "parser",
                                                      "extract", "summarize", "write", "store"}),
                distances[key], nodes[key].name, key)

    for other, candidate in handlers.values():
        if candidate.id != handler.id:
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


def retrieve_evidence(graph: ArtifactGraph, question: str, *, rank=None):
    question = _conversation_text(question)
    references = set(REQUIREMENT_REFERENCE.findall(question))
    if (not references and "::" not in question and re.search(r"\bupload(?:s|ing)?\b", question)
            and re.search(r"\b(?:zip|archive|upload handler)\b", question)
            and re.search(r"\b(?:trace|workflow|break|impact|affected)\b", question)):
        return _upload_evidence(graph, question)
    project_kind = _project_intent(question) if not references else None
    if project_kind:
        return _project_overview(graph, None if project_kind == "overview" else project_kind)
    inventory = INVENTORY_QUESTION.fullmatch(question)
    if not references and ARCHITECTURE_REQUEST.fullmatch(question):
        return _project_overview(graph, "components")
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
    if paths.get("highlight_title") == "Dependents" and re.search(r"\btests?\b", question):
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
