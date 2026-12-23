import hashlib
import json
import re
from typing import Any

class RuntimeContractError(Exception):
    """Base class for all runtime contract violations."""

class ContractValidationError(RuntimeContractError):
    """A request or port call violates the frozen field contract."""

def canonical_json(value: Any, *, allow_nan: bool = True) -> bytes:
    """``allow_nan=False`` raises ``ValueError`` for NaN or infinity instead of writing them."""
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"),
                      allow_nan=allow_nan).encode("utf-8")

def canonical(value: Any) -> str:
    try:
        return canonical_json(value, allow_nan=False).decode("utf-8")
    except (TypeError, ValueError) as exc:
        raise ContractValidationError("payload must be finite JSON") from exc


def digest(value: Any) -> str:
    return hashlib.sha256(canonical(value).encode()).hexdigest()

def valid_source(item):
    doc, revision = item.get("document_id"), item.get("revision")
    page, span = item.get("page_no"), item.get("span")
    quote, text = item.get("quote"), item.get("text", item.get("quote"))
    if not (isinstance(doc, str) and doc.strip() and
            (type(revision) is int and revision > 0 or isinstance(revision, str) and revision.strip()) and
            isinstance(quote, str) and quote.strip() and isinstance(text, str) and quote in text):
        return False
    if page is not None and (type(page) is not int or page <= 0):
        return False
    if span is not None:
        return (isinstance(span, list) and len(span) == 2 and all(type(n) is int for n in span)
                and 0 <= span[0] < span[1])
    return page is not None


def answer_contract(answer: str, citation_count: int) -> dict[str, bool]:
    """Syntactic contract only; this does not establish citation entailment."""
    answer = answer or ""
    tokens = re.findall(r"[\[【［]\s*资料[^\]】］\n]*(?:[\]】］]|$)", answer)
    parsed = [re.fullmatch(r"\[\s*资料\s*(\d+)\s*\]", token) for token in tokens]
    markers = [int(match.group(1)) for match in parsed if match]
    return {
        "non_empty": bool(answer.strip()),
        "citations_valid": bool(markers) and all(parsed)
        and all(1 <= value <= citation_count for value in markers),
        "lawyer_review_present": bool(re.search(
            r"律师.{0,24}(?:复核|核验|核对|回看|审阅)|(?<![无不毋])(?:请|需|须|待).{0,8}(?:复核|核验)", answer
        )) and not _REVIEW_WAIVED.search(answer),
    }


#: An answer that waives the lawyer's review. Either it names the lawyer ("无需律师复核",
#: "律师不必再核验"), or a bare waiver ends its clause ("以上结论无需复核。"). A waiver
#: followed by an object is about the case, not the answer: "无需核验特定身份" in a
#: description of the client checks rejected a whole answer (2026-11-08, Qwythos-9B).
_REVIEW_NEGATION = r"(?:无需|无须|不必|不用|不需要)"
_REVIEW_WAIVED = re.compile(
    _REVIEW_NEGATION + r"[^。；！？\n]{0,8}律师[^。；！？\n]{0,8}(?:复核|核验|核对|审阅)"
    r"|律师[^。；！？\n]{0,8}" + _REVIEW_NEGATION + r"[^。；！？\n]{0,8}(?:复核|核验|核对|审阅)"
    r"|" + _REVIEW_NEGATION + r"(?:再|进行|人工|额外|另行){0,2}(?:复核|核验|核对|审阅)(?=[。；！？，,、\n]|$)")


def validate_review_answer(answer: str, contexts: list[dict[str, Any]]) -> dict[str, Any]:
    checks = answer_contract(answer, len(contexts))
    markers = [int(value) for value in re.findall(r"\[\s*资料\s*(\d+)\s*\]", answer or "")]
    checks["sources_valid"] = bool(markers) and all(
        1 <= index <= len(contexts)
        and valid_source(contexts[index - 1])
        for index in markers
    )
    return {
        "valid": all(checks.values()), "checks": checks,
        "issues": [name for name, passed in checks.items() if not passed],
        "scope": "format_range_source_presence_and_review_reminder",
        "semantic_entailment_checked": False,
        "amount_calculations_checked": False,
        "lawyer_review_required": True,
    }
