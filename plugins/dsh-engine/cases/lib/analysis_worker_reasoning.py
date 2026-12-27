"""Reasoning JSONL operations (validate / filter_claims) for analysis-worker.py."""
from __future__ import annotations

import os
from pathlib import Path
import sys

REASONING_ADDON_SITE = os.environ.get("REASONING_ADDON_SITE", "").strip()
if REASONING_ADDON_SITE and REASONING_ADDON_SITE not in sys.path:
    sys.path.insert(0, REASONING_ADDON_SITE)

PYDANTIC_IMPORT_ERROR = None
try:
    import pydantic  # noqa: F401
except Exception as _pydantic_error:
    PYDANTIC_IMPORT_ERROR = f"{type(_pydantic_error).__name__}: {_pydantic_error}"

_UPSTREAM_REASONING = Path(__file__).resolve().parent.parent / "upstream" / "opinion-reasoning"


class WorkerEnvMissing(Exception):
    """Raised when the isolated reasoning addon closure cannot be imported."""


class ClaimFilterError(ValueError):
    """Raised when domain gating cannot safely constrain Controlled Generation."""


def ensure_reasoning_runtime():
    """Load the original pydantic/schema/framework/validator closure (pure)."""
    if PYDANTIC_IMPORT_ERROR is not None:
        raise WorkerEnvMissing(f"pydantic import failed: {PYDANTIC_IMPORT_ERROR}")
    upstream = str(_UPSTREAM_REASONING)
    if upstream not in sys.path:
        sys.path.append(upstream)
    try:
        from legal_reasoning.schemas import ContractReasoningCandidate, ReasoningFactReference
        from legal_reasoning.validator import validate_contract_reasoning
        from legal_reasoning.frameworks.contract_breach_v1 import CONTRACT_BREACH_FRAMEWORK_V1
    except Exception as error:
        raise WorkerEnvMissing(f"legal_reasoning closure import failed: {type(error).__name__}: {error}") from error
    return ContractReasoningCandidate, ReasoningFactReference, validate_contract_reasoning, CONTRACT_BREACH_FRAMEWORK_V1


def filter_candidate_by_claims(candidate, kept_claim_keys):
    kept_keys = set(kept_claim_keys)
    filtered_claims = [c for c in candidate.claims if c.claim_key in kept_keys]
    if not filtered_claims:
        raise ClaimFilterError(
            "Claim Skill marked every possible request form as inapplicable; "
            "no legal request survives Controlled Generation. Review-required."
        )
    kept_set = {c.claim_key for c in filtered_claims}
    return type(candidate)(
        framework_code=candidate.framework_code,
        methodology_version=candidate.methodology_version,
        classification=candidate.classification,
        claims=filtered_claims,
        fact_links=[x for x in candidate.fact_links if x.claim_key in kept_set],
        issue_nodes=[x for x in candidate.issue_nodes if x.claim_key in kept_set],
    )


def _issue_dict(code: str, path: str, message: str) -> dict:
    return {"code": code, "path": path, "message": message}


def _pydantic_issues(error) -> list:
    return [
        _issue_dict("candidate_invalid", ".".join(str(p) for p in (item.get("loc") or ())) or "$", str(item.get("msg", "invalid candidate")))
        for item in error.errors(include_input=False)
    ]


def _allowed_facts(request: dict, ReasoningFactReference):
    ids_raw = request.get("allowedFactIds", request.get("allowed_fact_ids"))
    refs_raw = request.get("allowedFactReferences", request.get("allowed_fact_references"))
    facts_raw = request.get("facts")
    allowed_ids = {str(v) for v in ids_raw if str(v).strip()} if isinstance(ids_raw, (list, tuple, set)) else set()
    allowed_refs = {}

    def add_ref(fact_id, version, revision):
        fid = str(fact_id or "").strip()
        if not fid:
            return
        allowed_ids.add(fid)
        rev = "" if revision is None else str(revision).strip()
        if not rev:
            return
        try:
            allowed_refs[fid] = ReasoningFactReference(fact_id=fid, fact_version=int(version or 1), fact_revision=rev[:120])
        except Exception:
            return

    if isinstance(refs_raw, dict):
        for k, v in refs_raw.items():
            if isinstance(v, dict):
                add_ref(v.get("fact_id", v.get("id", k)), v.get("fact_version", v.get("version", 1)),
                        v.get("fact_revision", v.get("revision", v.get("content_hash"))))
            else:
                add_ref(k, 1, v)
    elif isinstance(refs_raw, list):
        for v in refs_raw:
            if isinstance(v, dict):
                add_ref(v.get("fact_id", v.get("id", "")), v.get("fact_version", v.get("version", 1)),
                        v.get("fact_revision", v.get("revision", v.get("content_hash"))))
    elif isinstance(facts_raw, list):
        for fact in facts_raw:
            if isinstance(fact, dict):
                add_ref(fact.get("id", fact.get("fid", "")), fact.get("fact_version", fact.get("version", 1)),
                        fact.get("fact_revision", fact.get("revision", fact.get("content_hash"))))
    return allowed_ids, allowed_refs


def op_validate(request: dict) -> dict:
    Candidate, FactRef, validate_fn, framework = ensure_reasoning_runtime()
    raw = request.get("candidate")
    if raw is None and isinstance(request.get("input"), dict):
        raw = request.get("input")
    if raw is None and isinstance(request.get("classification"), dict) and "claims" in request:
        raw = {k: request[k] for k in ("framework_code", "methodology_version", "classification", "claims", "fact_links", "issue_nodes") if k in request}
    if not isinstance(raw, dict):
        return {"ok": False, "valid": False, "structuralOnly": True, "issues": [_issue_dict("candidate_missing", "$", "validate 需要 candidate 对象")]}
    requested = request.get("framework") or request.get("framework_code")
    if requested not in (None, "", framework.code):
        return {"ok": False, "valid": False, "structuralOnly": True, "issues": [_issue_dict("framework_not_available", "framework", f"Unsupported reasoning framework: {requested}")]}
    try:
        candidate = Candidate.model_validate(raw)
    except Exception as error:
        if hasattr(error, "errors"):
            return {"ok": False, "valid": False, "structuralOnly": True, "issues": _pydantic_issues(error)}
        raise
    allowed_ids, allowed_refs = _allowed_facts(request, FactRef)
    if not allowed_ids and not allowed_refs:
        return {"ok": False, "valid": False, "structuralOnly": True, "issues": [_issue_dict("allowed_facts_missing", "facts", "validate 需要 allowedFactIds 或 facts 白名单")]}
    try:
        result = validate_fn(candidate, allowed_fact_ids=allowed_ids, allowed_fact_references=allowed_refs or None, framework=framework)
    except Exception as error:
        return {"ok": False, "valid": False, "structuralOnly": True, "issues": [_issue_dict("candidate_invalid", "$", f"{type(error).__name__}: {error}")]}
    return {"ok": bool(result.valid), "valid": bool(result.valid), "issues": [i.model_dump() for i in result.errors], "structuralOnly": True}


def op_filter_claims(request: dict) -> dict:
    Candidate, _, _, framework = ensure_reasoning_runtime()
    raw_candidate = request.get("candidate")
    if not isinstance(raw_candidate, dict):
        return {"ok": False, "code": "invalid_input", "formalConclusion": False, "error": "filter_claims 需要 candidate 对象"}
    kept_raw = request.get("keptClaimKeys", request.get("kept_claim_keys", []))
    kept_keys = [k.strip() for k in (kept_raw if isinstance(kept_raw, list) else []) if isinstance(k, str) and k.strip()]
    if not kept_keys:
        return {"ok": False, "code": "claims_none_selected", "formalConclusion": False,
                "error": "律师未勾选任何请求权（keptClaimKeys 为空），请求权过滤未执行，不生成结论。", "excludedClaims": []}
    try:
        candidate = Candidate.model_validate(raw_candidate)
    except Exception as error:
        if hasattr(error, "errors"):
            issues = _pydantic_issues(error)
            if any("claim_type" in i["path"] for i in issues):
                return {"ok": False, "code": "claims_unsupported_case_type", "formalConclusion": False,
                        "error": "当前案型或请求权类型不在合同违约请求权模板支持范围，不生成结论。", "issues": issues}
            return {"ok": False, "code": "candidate_invalid", "formalConclusion": False,
                    "error": "请求权候选结构无效，未执行过滤。", "issues": issues}
        raise
    if candidate.framework_code != framework.code or candidate.classification.classification_code != framework.classification_code:
        return {"ok": False, "code": "claims_unsupported_case_type", "formalConclusion": False,
                "error": f"不支持案型：框架 {candidate.framework_code} / 分类 {candidate.classification.classification_code} 不在合同违约请求权模板支持范围，不生成结论。",
                "frameworkCode": candidate.framework_code, "classificationCode": candidate.classification.classification_code}
    try:
        filtered = filter_candidate_by_claims(candidate, kept_keys)
    except ClaimFilterError as error:
        excluded = [{"claimKey": c.claim_key, "claimType": c.claim_type, "reason": "not_selected"} for c in candidate.claims]
        return {"ok": False, "code": "claims_none_applicable", "formalConclusion": False,
                "error": str(error), "excludedClaims": excluded, "keptClaimKeys": []}
    kept_set = {c.claim_key for c in filtered.claims}
    excluded_claims = [{"claimKey": c.claim_key, "claimType": c.claim_type, "reason": "not_selected", "kept": False}
                       for c in candidate.claims if c.claim_key not in kept_set]
    return {
        "ok": True, "candidate": filtered.model_dump(mode="json"),
        "keptClaimKeys": [c.claim_key for c in filtered.claims], "excludedClaims": excluded_claims,
        "excludedLinks": len(candidate.fact_links) - len(filtered.fact_links),
        "excludedNodes": len(candidate.issue_nodes) - len(filtered.issue_nodes),
        "structuralOnly": True, "formalConclusion": False,
    }


def dispatch_reasoning(op: str, request: dict) -> dict:
    if op == "validate":
        return op_validate(request)
    if op == "filter_claims":
        return op_filter_claims(request)
    return {"ok": False, "code": "unknown_op", "error": f"未知 op：{op!r}"}
