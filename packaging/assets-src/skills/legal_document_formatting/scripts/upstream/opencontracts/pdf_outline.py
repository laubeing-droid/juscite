"""P10-W08 / A1255: PDF /Outlines bookmark walk + heading/token matching.

Adapted from OpenContracts ``opencontractserver/pipeline/enrichers/pdf_outline_enricher.py``
(MIT, 20261206 clone; source/licence record in this directory SOURCE.md and in
plugins/dsh-engine/PROVENANCE.md P10-W08). Django / BaseEnricher / ORM calls are
removed; ``_walk_outline`` and the heading/tree/token matching result structure and
defaults are preserved. Unmatched headings are kept as ``unresolved`` and never get
fabricated coordinates.
"""

from __future__ import annotations

import logging
from dataclasses import dataclass, field
from typing import Any, Optional
from uuid import uuid4

from .pdf_token_matching import (
    match_title_to_tokens,
    page_text_tokens,
    union_bounds,
)

logger = logging.getLogger(__name__)

OC_SECTION_LABEL = "OC_SECTION"
TOKEN_LABEL = "TOKEN_LABEL"
PDF_OUTLINE_FUZZY_MATCH_THRESHOLD = 0.82
PDF_OUTLINE_MAX_ENTRIES = 500
PDF_OUTLINE_MAX_DEPTH = 6
PDF_OUTLINE_FIRST_WORD_PREFILTER_RATIO = 0.6
PDF_OUTLINE_WALK_ITEM_MULTIPLIER = 4


@dataclass
class _OutlineNode:
    """One node walked from a PDF's /Outlines tree (pre-anchoring)."""

    temp_id: str
    title: str
    page_index: int  # 0-based destination page
    parent_temp_id: Optional[str]
    depth: int


def _walk_outline(
    reader,
    outline,
    id_prefix: str,
    max_entries: int,
    max_depth: int,
) -> list[_OutlineNode]:
    """Flatten a ``pypdf`` ``reader.outline`` tree into a list of nodes.

    ``reader.outline`` is a nested list: each ``Destination`` may be followed
    by a list holding its children. Nodes with an empty title or an
    unresolvable destination page are skipped, and their children are
    re-parented to the skipped node's parent.

    Defends against malformed/cyclic outline data with a visited-object set, a
    depth cap (``max_depth``) and a processed-item cap
    (``max_entries * PDF_OUTLINE_WALK_ITEM_MULTIPLIER``).
    """
    nodes: list[_OutlineNode] = []
    visited: set[int] = set()
    seq = 0
    processed = 0
    item_cap = max_entries * PDF_OUTLINE_WALK_ITEM_MULTIPLIER

    def walk(items, parent_temp_id: Optional[str], depth: int) -> None:
        nonlocal seq, processed
        if depth >= max_depth:
            logger.warning(
                "PdfOutlineEnricher: pruning /Outlines branch deeper than max_depth=%d",
                max_depth,
            )
            return
        i = 0
        while i < len(items):
            if len(nodes) >= max_entries:
                logger.warning(
                    "PdfOutlineEnricher: /Outlines truncated at max_entries=%d",
                    max_entries,
                )
                return
            processed += 1
            if processed > item_cap:
                logger.warning(
                    "PdfOutlineEnricher: /Outlines walk hit the item cap (%d); aborting walk (malformed outline?)",
                    item_cap,
                )
                return

            item = items[i]
            # A bare nested list with no preceding Destination — skip it.
            if isinstance(item, list):
                i += 1
                continue
            if id(item) in visited:
                logger.warning("PdfOutlineEnricher: skipping cyclic/duplicate /Outlines entry")
                i += 1
                continue
            visited.add(id(item))

            children = None
            if i + 1 < len(items) and isinstance(items[i + 1], list):
                children = items[i + 1]

            title = ""
            try:
                title = str(getattr(item, "title", "") or "").strip()
            except Exception:  # malformed Destination object
                title = ""

            page_index: Optional[int] = None
            try:
                page_index = reader.get_destination_page_number(item)
            except Exception as exc:  # unresolvable destination
                logger.debug("PdfOutlineEnricher: could not resolve destination page for %r: %s", title, exc)

            if title and page_index is not None and page_index >= 0:
                seq += 1
                node = _OutlineNode(
                    temp_id=f"{id_prefix}{seq}",
                    title=title,
                    page_index=int(page_index),
                    parent_temp_id=parent_temp_id,
                    depth=depth,
                )
                nodes.append(node)
                child_parent: Optional[str] = node.temp_id
            else:
                # Unusable node: drop it but re-parent its children upward.
                child_parent = parent_temp_id

            if children is not None:
                walk(children, child_parent, depth + 1)
                i += 2
            else:
                i += 1

    try:
        walk(outline, None, 0)
    except RecursionError:
        logger.warning(
            "PdfOutlineEnricher: /Outlines walk hit Python recursion limit; returning the %d nodes collected so far",
            len(nodes),
        )
    return nodes


def _word_to_token(word: dict[str, Any]) -> Optional[dict[str, Any]]:
    text = str(word.get("text") or "").strip()
    if not text:
        return None
    x0 = float(word.get("x0", word.get("x", 0.0)))
    top = float(word.get("top", word.get("y", 0.0)))
    x1 = float(word.get("x1", x0 + float(word.get("width", 0.0))))
    bottom = float(word.get("bottom", top + float(word.get("height", 0.0))))
    return {
        "x": x0,
        "y": top,
        "width": max(0.0, x1 - x0),
        "height": max(0.0, bottom - top),
        "text": text,
    }


def _normalize_pages(structure: Any) -> list[dict[str, Any]]:
    """Normalize a --structure JSON into an ordered list of PAWLs-like pages.

    Accepted shapes:
      * {"pages":[{"page":1,"tokens":[{x,y,width,height,text,is_image?}]}]}
      * {"pages":[{"words":[{text,x0,top,x1,bottom}]}]}
      * a bare list of the same page objects.
    """
    if isinstance(structure, dict) and isinstance(structure.get("pages"), list):
        raw_pages = structure["pages"]
    elif isinstance(structure, list):
        raw_pages = structure
    else:
        return []
    pages: list[dict[str, Any]] = []
    for position, raw in enumerate(raw_pages):
        if not isinstance(raw, dict):
            pages.append({"page": position + 1, "tokens": []})
            continue
        tokens: list[dict[str, Any]] = []
        if isinstance(raw.get("tokens"), list):
            for raw_token in raw["tokens"]:
                if not isinstance(raw_token, dict):
                    continue
                token = _word_to_token(raw_token)
                if token is None:
                    continue
                if raw_token.get("is_image"):
                    token["is_image"] = True
                tokens.append(token)
        elif isinstance(raw.get("words"), list):
            for raw_word in raw["words"]:
                if not isinstance(raw_word, dict):
                    continue
                token = _word_to_token(raw_word)
                if token is not None:
                    tokens.append(token)
        pages.append({"page": raw.get("page", position + 1), "tokens": tokens})
    return pages


def _extract_pdf_pages(pdf_path) -> list[dict[str, Any]]:
    """Extract text-layer word tokens with pdfplumber (scan-only pages → [])."""
    try:
        import pdfplumber
    except Exception:
        return []
    pages: list[dict[str, Any]] = []
    try:
        with pdfplumber.open(str(pdf_path)) as pdf:
            for page in pdf.pages:
                try:
                    words = page.extract_words() or []
                except Exception:
                    words = []
                tokens = [token for token in (_word_to_token(word) for word in words) if token is not None]
                pages.append({"page": len(pages) + 1, "tokens": tokens})
    except Exception:
        return pages
    return pages


def _confidence(raw_text: str, title: str) -> float:
    from difflib import SequenceMatcher

    left = " ".join(str(raw_text).casefold().split())
    right = " ".join(str(title).casefold().split())
    if not left or not right:
        return 0.0
    return round(float(SequenceMatcher(None, left, right).ratio()), 4)


class PdfOutlineEnricher:
    """Emit heading/token matches from a PDF's embedded bookmark outline.

    Defaults preserved from the original enricher: fuzzy_match_threshold=0.82,
    max_entries=500, max_depth=6. The output names/structures the original
    OC_SECTION annotation fields (annotationLabel/annotationType/parent_id and
    page/token bounds) while also listing every row as ``outline`` and
    unresolved rows separately (bbox never fabricated).
    """

    title: str = "PDF Outline Enricher"
    description: str = (
        "Reads a PDF's embedded /Outlines bookmarks and matches hierarchical heading "
        "candidates to page text tokens; unmatched entries are marked unresolved."
    )
    author: str = "OpenContracts"
    dependencies: list[str] = ["pypdf>=6.11.0,<7"]
    supported_file_types: list[str] = ["PDF"]

    def __init__(
        self,
        *,
        fuzzy_match_threshold: float = PDF_OUTLINE_FUZZY_MATCH_THRESHOLD,
        max_entries: int = PDF_OUTLINE_MAX_ENTRIES,
        max_depth: int = PDF_OUTLINE_MAX_DEPTH,
    ) -> None:
        self.fuzzy_match_threshold = float(fuzzy_match_threshold)
        self.max_entries = int(max_entries)
        self.max_depth = int(max_depth)

    def enrich(
        self,
        pdf_path,
        structure: Any = None,
        *,
        id_prefix: str = "enr_outline_",
        existing_ids: Optional[set[str]] = None,
        **all_kwargs,
    ) -> dict[str, Any]:
        """Walk the PDF outline and anchor heading candidates to page tokens.

        Returns a JSON-serialisable dict; the PDF is only read, never modified.
        """
        import pypdf

        fuzzy_threshold = float(all_kwargs.get("fuzzy_match_threshold", self.fuzzy_match_threshold))
        max_entries = int(all_kwargs.get("max_entries", self.max_entries))
        max_depth = int(all_kwargs.get("max_depth", self.max_depth))

        prefix = id_prefix
        if existing_ids and any(str(value).startswith(prefix) for value in existing_ids):
            prefix = f"enr_outline_{uuid4().hex[:8]}_"

        pages = _normalize_pages(structure) if structure is not None else []
        structure_source = "structure"
        if not any(page.get("tokens") for page in pages):
            pages = _extract_pdf_pages(pdf_path)
            structure_source = "pdfplumber" if any(page.get("tokens") for page in pages) else "none"

        with open(str(pdf_path), "rb") as handle:
            reader = pypdf.PdfReader(handle)
            page_count = len(reader.pages)
            outline = reader.outline
            if not outline:
                return {
                    "ok": True,
                    "operation": "outline",
                    "status": "ok",
                    "pageCount": page_count,
                    "hasOutline": False,
                    "structureSource": structure_source,
                    "outline": [],
                    "unresolved": [],
                    "summary": {"total": 0, "matched": 0, "unresolved": 0, "maxDepth": 0},
                }
            nodes = _walk_outline(reader, outline, prefix, max_entries, max_depth)

        node_by_id = {node.temp_id: node for node in nodes}
        page_token_cache: dict[int, tuple[list[str], list[int]]] = {}
        matched_spans: dict[str, tuple[int, int]] = {}
        reasons: dict[str, str] = {}

        for node in nodes:
            p = node.page_index
            if p >= len(pages) or p >= page_count:
                reasons[node.temp_id] = "destination_page_unavailable"
                continue
            if p not in page_token_cache:
                page_token_cache[p] = page_text_tokens(pages[p])
            token_texts, _original = page_token_cache[p]
            if not token_texts:
                reasons[node.temp_id] = "no_page_text_tokens"
                continue
            span = match_title_to_tokens(node.title, token_texts, fuzzy_threshold)
            if span is not None:
                matched_spans[node.temp_id] = span
            else:
                reasons[node.temp_id] = "title_not_matched"

        def nearest_matched_ancestor(node: _OutlineNode) -> Optional[str]:
            pid = node.parent_temp_id
            seen: set[str] = set()
            while pid is not None and pid not in seen:
                seen.add(pid)
                if pid in matched_spans:
                    return pid
                parent = node_by_id.get(pid)
                pid = parent.parent_temp_id if parent is not None else None
            return None

        entries: list[dict[str, Any]] = []
        unresolved: list[dict[str, Any]] = []
        matched_count = 0
        max_depth_seen = 0
        for node in nodes:
            max_depth_seen = max(max_depth_seen, int(node.depth))
            span = matched_spans.get(node.temp_id)
            parent_id = nearest_matched_ancestor(node)
            base: dict[str, Any] = {
                "id": node.temp_id,
                "title": node.title,
                "annotationLabel": OC_SECTION_LABEL,
                "annotationType": TOKEN_LABEL,
                "annotation_type": TOKEN_LABEL,
                "structural": False,
                "level": int(node.depth),
                "page": int(node.page_index) + 1,
                "pageIndex": int(node.page_index),
                "parentId": parent_id,
                "parent_id": parent_id,
                "outlineParentId": node.parent_temp_id if node.parent_temp_id in node_by_id else None,
            }
            if span is None:
                reason = reasons.get(node.temp_id, "title_not_matched")
                base.update(
                    {
                        "status": "unresolved",
                        "reason": reason,
                        "rawText": node.title,
                        "tokens": [],
                        "bounds": None,
                        "confidence": 0.0,
                    }
                )
                unresolved.append(
                    {
                        "id": node.temp_id,
                        "title": node.title,
                        "page": int(node.page_index) + 1,
                        "reason": reason,
                    }
                )
            else:
                matched_count += 1
                token_texts, original_indices = page_token_cache[node.page_index]
                start, end = span
                matched_token_indices = original_indices[start : end + 1]
                page_tokens = pages[node.page_index].get("tokens", []) or []
                bounds = union_bounds(page_tokens, matched_token_indices)
                raw_text = " ".join(token_texts[start : end + 1])
                base.update(
                    {
                        "status": "matched",
                        "rawText": raw_text,
                        "tokens": matched_token_indices,
                        "tokensJsons": [
                            {"pageIndex": int(node.page_index), "tokenIndex": int(idx)}
                            for idx in matched_token_indices
                        ],
                        "bounds": bounds,
                        "annotation_json": {
                            str(node.page_index): {
                                "bounds": bounds,
                                "tokensJsons": [
                                    {"pageIndex": int(node.page_index), "tokenIndex": int(idx)}
                                    for idx in matched_token_indices
                                ],
                                "rawText": raw_text,
                            }
                        },
                        "confidence": _confidence(raw_text, node.title),
                    }
                )
            entries.append(base)

        return {
            "ok": True,
            "operation": "outline",
            "status": "ok",
            "pageCount": page_count,
            "hasOutline": bool(nodes),
            "structureSource": structure_source,
            "outline": entries,
            "unresolved": unresolved,
            "summary": {
                "total": len(entries),
                "matched": matched_count,
                "unresolved": len(unresolved),
                "maxDepth": max_depth_seen,
            },
        }
