from __future__ import annotations

import sqlite3
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any, Literal
from urllib.parse import quote

from .models import Segment, SourceDocument
from .util import compact_text, sha256_bytes, stable_id

RelationType = Literal[
    "cites",
    "amends",
    "repeals",
    "replaces",
    "implements",
    "exception_to",
]

RELATION_TYPES: frozenset[str] = frozenset(
    {"cites", "amends", "repeals", "replaces", "implements", "exception_to"}
)
REVIEW_STATUSES: frozenset[str] = frozenset({"deterministic_exact"})
_NON_ASSERTIVE_PREFIXES = (
    "不",
    "未",
    "尚未",
    "并未",
    "不得",
    "不予",
    "不应",
    "不能",
    "无需",
    "无须",
    "禁止",
    "是否",
    "有待",
    "尚待",
    "拟",
    "计划",
    "可能",
    "建议",
    "非",
)


@dataclass(frozen=True)
class EvidenceRelation:
    relation_id: str
    subject_document_id: str
    predicate: RelationType
    object_document_id: str
    provenance_segment_id: str
    evidence_sha256: str
    derivation: str
    review_status: str
    valid_from: str | None = None
    valid_to: str | None = None
    # P09-W06：推断依据（标题规则/最近断言动词/默认引用）；仅导航证据，不写法效 status。
    predicate_basis: str = ""

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def _document_names(document: SourceDocument) -> tuple[str, ...]:
    names: dict[str, None] = {}
    for value in (document.title, document.document_number or "", *document.aliases):
        normalized = compact_text(value)
        if len(normalized) >= 4:
            names[normalized] = None
        if "（" in normalized:
            without_version = normalized.split("（", 1)[0]
            if len(without_version) >= 4:
                names[without_version] = None
    return tuple(sorted(names, key=len, reverse=True))


def _exact_names(document: SourceDocument) -> frozenset[str]:
    exact = {compact_text(document.title)}
    if document.document_number:
        exact.add(compact_text(document.document_number))
    return frozenset(name for name in exact if len(name) >= 4)


def _nearest_relation_verb_detail(
    text: str, target_start: int, target_end: int
) -> tuple[str | None, str]:
    """Return (predicate, basis). Non-assertive prefixes (不/未/非 …) suppress the verb.

    "非废止"/"尚未废止" near the citation never yields a repeals edge; the suppressed
    evidence is reported in the basis string instead of asserting a validity status.
    """
    window_start = max(0, target_start - 80)
    window_end = min(len(text), target_end + 80)
    window = text[window_start:window_end]
    target_middle = target_start - window_start + (target_end - target_start) // 2
    candidates: list[tuple[int, str, str]] = []
    suppressed: list[str] = []
    for predicate, verbs in (
        ("repeals", ("废止", "停止执行")),
        ("replaces", ("代替", "替代")),
        ("amends", ("修改", "修正")),
        ("exception_to", ("除外", "不适用")),
    ):
        for verb in verbs:
            start = 0
            while (index := window.find(verb, start)) >= 0:
                prefix = window[max(0, index - 8) : index]
                if not any(prefix.endswith(marker) for marker in _NON_ASSERTIVE_PREFIXES):
                    candidates.append(
                        (abs(index + len(verb) // 2 - target_middle), predicate, verb)
                    )
                else:
                    suppressed.append(verb)
                start = index + len(verb)
    if not candidates:
        basis = "default:cites"
        if suppressed:
            basis += ";non_assertive_prefix_suppressed:" + "/".join(sorted(set(suppressed)))
        return None, basis
    _, predicate, verb = min(candidates, key=lambda item: (item[0], item[1]))
    return predicate, f"nearest_assertive_verb:{verb}"


def _nearest_relation_verb(text: str, target_start: int, target_end: int) -> str | None:
    predicate, _ = _nearest_relation_verb_detail(text, target_start, target_end)
    return predicate


def _infer_predicate_detail(
    source: SourceDocument,
    target: SourceDocument,
    segment_text: str,
    *,
    target_start: int,
    target_end: int,
) -> tuple[RelationType, str]:
    source_title = compact_text(source.title)
    target_title = compact_text(target.title)
    if "实施细则" in source_title and target_title.replace("实施细则", "") in source_title:
        return "implements", "title_rule:implements"
    if "修正案" in source_title and "刑法" in target_title and "修正案" not in target_title:
        return "amends", "title_rule:amends"
    nearest, basis = _nearest_relation_verb_detail(segment_text, target_start, target_end)
    if nearest:
        return nearest, basis  # type: ignore[return-value]
    return "cites", basis


def _infer_predicate(
    source: SourceDocument,
    target: SourceDocument,
    segment_text: str,
    *,
    target_start: int,
    target_end: int,
) -> RelationType:
    predicate, _ = _infer_predicate_detail(
        source,
        target,
        segment_text,
        target_start=target_start,
        target_end=target_end,
    )
    return predicate


def _matched_name(
    text: str,
    target: SourceDocument,
    names: dict[str, tuple[str, ...]],
    name_owners: dict[str, set[str]],
    exact_names: dict[str, frozenset[str]],
) -> str | None:
    """Pick the longest unambiguous name of ``target`` present in ``text``.

    A short name shared by several documents is ambiguous and never linked; an exact
    title or document number (unique to this target) resolves it. This keeps
    "相同简称有歧义不乱连" while exact 题名/别名/文号 still locate the citation.
    """
    for name in names[target.document_id]:
        if name not in text:
            continue
        owners = name_owners.get(name, set())
        if len(owners) <= 1:
            return name
        if name in exact_names.get(target.document_id, frozenset()) and sum(
            1 for owner in owners if name in exact_names.get(owner, frozenset())
        ) == 1:
            return name
    return None


def derive_relations(
    documents: list[SourceDocument],
    segments: list[Segment],
) -> tuple[EvidenceRelation, ...]:
    """Build a bounded, provenance-carrying graph from exact document references.

    This function never uses an LLM or fuzzy entity matching. Derived edges are
    navigation aids and retain the exact source segment that caused the edge.
    """

    by_document = {document.document_id: document for document in documents}
    names = {
        document.document_id: _document_names(document)
        for document in documents
    }
    exact_names = {document.document_id: _exact_names(document) for document in documents}
    name_owners: dict[str, set[str]] = {}
    for document_id, owned in names.items():
        for name in owned:
            name_owners.setdefault(name, set()).add(document_id)
    relations: dict[tuple[str, str, str, str], EvidenceRelation] = {}
    for segment in segments:
        source = by_document[segment.document_id]
        text = compact_text(segment.text)
        if not text:
            continue
        for target in documents:
            if source.document_id == target.document_id:
                continue
            matched_name = _matched_name(text, target, names, name_owners, exact_names)
            if not matched_name:
                continue
            target_start = text.index(matched_name)
            predicate, predicate_basis = _infer_predicate_detail(
                source,
                target,
                text,
                target_start=target_start,
                target_end=target_start + len(matched_name),
            )
            evidence_sha256 = sha256_bytes(segment.text.encode("utf-8"))
            relation_id = stable_id(
                "lawedge",
                source.document_id,
                predicate,
                target.document_id,
                segment.segment_id,
                evidence_sha256,
            )
            relation = EvidenceRelation(
                relation_id=relation_id,
                subject_document_id=source.document_id,
                predicate=predicate,
                object_document_id=target.document_id,
                provenance_segment_id=segment.segment_id,
                evidence_sha256=evidence_sha256,
                derivation="exact_document_reference/v1",
                review_status="deterministic_exact",
                valid_from=source.effective_from,
                valid_to=source.effective_to,
                predicate_basis=predicate_basis,
            )
            key = (
                relation.subject_document_id,
                relation.predicate,
                relation.object_document_id,
                relation.provenance_segment_id,
            )
            relations[key] = relation
    return tuple(sorted(relations.values(), key=lambda value: value.relation_id))


def derive_relations_from_release_rows(
    rows: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Adapt 现法律 release relations 表（legal_edges）查询结果 to viz edges.

    P09-W06 A0256：数据输入改为 release legal_edges 行（无 DB 连接、无 LLM、无模糊
    实体匹配）。每条边保留 exact-reference 定位（documentId/locator/quote）与
    predicate_basis；不输出法效 status，validity 由调用方统一标 UNKNOWN。
    """
    out: list[dict[str, Any]] = []
    for row in sorted(rows, key=lambda item: str(item.get("relation_id", ""))):
        predicate = str(row.get("predicate", "cites"))
        if predicate not in RELATION_TYPES:
            continue
        source_id = str(row.get("subject_document_id", ""))
        target_id = str(row.get("object_document_id", ""))
        if not source_id or not target_id or source_id == target_id:
            continue
        segment_id = str(row.get("provenance_segment_id", ""))
        quote_text = str(row.get("segment_text") or row.get("quote") or "")
        locator = str(row.get("locator") or segment_id)
        evidence: dict[str, Any] = {"documentId": source_id, "locator": locator, "quote": quote_text[:4000]}
        if row.get("article_label"):
            evidence["article"] = str(row.get("article_label"))
        out.append(
            {
                "relationId": str(row.get("relation_id", "")),
                "source": source_id,
                "target": target_id,
                "label": predicate,
                "type": predicate,
                "evidence": [evidence],
                "evidence_sha256": str(row.get("evidence_sha256", "")),
                "derivation": str(row.get("derivation", "")),
                "predicate_basis": str(row.get("predicate_basis", "")),
                "review_status": str(row.get("review_status", "")),
                "valid_from": row.get("valid_from"),
                "valid_to": row.get("valid_to"),
            }
        )
    return out


def release_evidence_graph(db_path: str | Path) -> dict[str, Any]:
    """Read the active release SQLite read-only and expose its legal_edges graph.

    Reads the release relations table (legal_edges) joined to documents/segments;
    no model call, no fuzzy matching, no DB writes. If the release has no relations
    the graph is empty (not an error); unknown release id returns release_id None.
    """
    path = Path(db_path).expanduser().resolve(strict=True)
    uri = "file:" + quote(path.as_posix(), safe="/:") + "?mode=ro"
    connection = sqlite3.connect(uri, uri=True)
    connection.row_factory = sqlite3.Row
    try:
        connection.execute("PRAGMA query_only = ON")
        tables = {
            row["name"]
            for row in connection.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            )
        }
        if "legal_edges" not in tables:
            raise ValueError("release database has no legal_edges table")
        release_id = None
        if "metadata" in tables:
            for row in connection.execute("SELECT key, value FROM metadata"):
                if row["key"] in ("release_id", "releaseId"):
                    release_id = row["value"]
        documents: dict[str, dict[str, Any]] = {}
        if "documents" in tables:
            for row in connection.execute(
                "SELECT document_id, title, document_number FROM documents"
            ):
                documents[str(row["document_id"])] = {
                    "id": str(row["document_id"]),
                    "label": str(row["title"] or row["document_id"]),
                    "kind": "law",
                    "documentNumber": row["document_number"],
                }
        query = (
            "SELECT e.relation_id, e.subject_document_id, e.predicate, "
            "e.object_document_id, e.provenance_segment_id, e.evidence_sha256, "
            "e.derivation, e.review_status, e.valid_from, e.valid_to"
            + (", s.text AS segment_text, s.article_label AS article_label, s.page_start AS page_start" if "segments" in tables else "")
            + " FROM legal_edges e"
            + (" LEFT JOIN segments s ON s.segment_id = e.provenance_segment_id" if "segments" in tables else "")
            + " ORDER BY e.relation_id"
        )
        rows = [dict(row) for row in connection.execute(query)]
    finally:
        connection.close()
    relations = derive_relations_from_release_rows(rows)
    node_ids = set()
    for relation in relations:
        node_ids.add(relation["source"])
        node_ids.add(relation["target"])
    nodes = [documents.get(node_id) or {"id": node_id, "label": node_id, "kind": "law"} for node_id in sorted(node_ids)]
    return {
        "schema": "juscite.legal-sidecar-evidence-graph/v1",
        "release_id": release_id,
        "llm": False,
        "validity": "UNKNOWN",
        "note": "无 LLM 的精确引用证据图；谓词为确定性推断，不表示法源现行效力，status 未经判定。",
        "nodes": nodes,
        "edges": relations,
        "relations": relations,
        "count": len(relations),
    }
