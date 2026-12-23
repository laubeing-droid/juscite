"""P03-W14 managed worker: render structured legal reports from confirmed inputs.

Standard IO JSON worker (stdlib only; no network, no database, no model gateway).
Command `render-opinion` calls upstream/opinion-reasoning/legal_opinion.py assembly
functions and returns structured report JSON; when `output_path` is supplied the
report is written to a sibling temp file and atomically replaced.
"""
from __future__ import annotations

import importlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile

# P04-W06 pure legal-reasoning worker protocol (JSONL ops: validate / filter_claims).
# Only this worker process gets the isolated addon site on sys.path; the shared
# Office/OCR Python environment and global site-packages are never modified.
REASONING_ADDON_SITE = os.environ.get("REASONING_ADDON_SITE", "").strip()
if REASONING_ADDON_SITE and REASONING_ADDON_SITE not in sys.path:
    sys.path.insert(0, REASONING_ADDON_SITE)
PYDANTIC_IMPORT_ERROR = None
try:
    import pydantic  # noqa: F401
except Exception as _pydantic_error:  # missing addon site / broken closure
    PYDANTIC_IMPORT_ERROR = f"{type(_pydantic_error).__name__}: {_pydantic_error}"

HERE = Path(__file__).resolve().parent
COMMANDS = ("render-opinion", "review-draft")
REASONING_OPS = ("validate", "filter_claims")
_UPSTREAM_REASONING = HERE / "upstream" / "opinion-reasoning"


class WorkerError(Exception):
    def __init__(self, message: str, *, code: str = "opinion_render_failed", status: int = 400):
        super().__init__(message)
        self.code = code
        self.status = status


def imports_ok() -> bool:
    """True when the vendored upstream assembly module is importable."""
    try:
        ensure_runtime()
        return True
    except Exception:
        return False


def ensure_runtime():
    """Import upstream legal_opinion module directly from opinion-reasoning dir."""
    target = _UPSTREAM_REASONING / "legal_opinion.py"
    if not target.is_file():
        raise WorkerError(f"upstream legal_opinion 不存在: {target}", code="opinion_upstream_missing", status=503)
    if str(_UPSTREAM_REASONING) not in sys.path:
        sys.path.insert(0, str(_UPSTREAM_REASONING))
    spec = importlib.util.spec_from_file_location("opinion_reasoning_legal_opinion", target)
    if spec is None or spec.loader is None:
        raise WorkerError(f"无法装载 upstream legal_opinion: {target}", code="opinion_upstream_missing", status=503)
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    if not hasattr(module, "generate_legal_report") or not hasattr(module, "build_formal_legal_opinion"):
        raise WorkerError("upstream legal_opinion 缺少组稿函数", code="opinion_upstream_missing", status=503)
    if not hasattr(module, "build_case_review_draft") or not hasattr(module, "inspect_case_review_draft"):
        raise WorkerError("upstream legal_opinion 缺少阅卷组稿函数（P02-W58 R006）", code="opinion_upstream_missing", status=503)
    return module


def fail(message: str, *, code: str = "opinion_render_failed", status: int = 400) -> dict:
    return {"ok": False, "code": code, "error": message, "status": status}


def emit(payload: dict, stream=None) -> None:
    target = stream if stream is not None else sys.stdout
    target.write(json.dumps(payload, ensure_ascii=False, allow_nan=False) + "\n")
    target.flush()


def _require_mapping(value, name: str, *, optional: bool = False) -> dict:
    if value is None and optional:
        return {}
    if not isinstance(value, dict):
        raise WorkerError(f"{name} 须为 JSON 对象")
    return value


def _atomic_write_json(path: str, payload: dict) -> str:
    target = Path(path)
    if not target.is_absolute():
        raise WorkerError("output_path 须为绝对路径")
    if target.suffix.lower() != ".json":
        raise WorkerError("output_path 须为 .json 文件")
    target.parent.mkdir(parents=True, exist_ok=True)
    fd, temp_name = tempfile.mkstemp(prefix=".opinion-", suffix=".tmp", dir=str(target.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as handle:
            json.dump(payload, handle, ensure_ascii=False, indent=2, allow_nan=False)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temp_name, target)
    except BaseException:
        try:
            os.unlink(temp_name)
        except OSError:
            pass
        raise
    return str(target)


def render_opinion(request: dict) -> dict:
    module = ensure_runtime()
    case_context = _require_mapping(request.get("case_context"), "case_context", optional=True)
    confirmed_inputs = _require_mapping(request.get("confirmed_inputs"), "confirmed_inputs")
    template = _require_mapping(request.get("template"), "template", optional=True)
    report = module.generate_legal_report(
        case_context=case_context,
        confirmed_inputs=confirmed_inputs,
        template=template,
    )
    confirmed = report.get("confirmed", {})
    snapshot = request.get("snapshot")
    if not isinstance(snapshot, dict):
        snapshot = {
            "caseId": str(case_context.get("caseId") or case_context.get("case_id") or ""),
            "confirmedCounts": {
                "facts": len(confirmed.get("facts", [])),
                "issues": len(confirmed.get("issues", [])),
                "legalBasis": len(confirmed.get("legal_basis", [])),
                "analyses": len(confirmed.get("analyses", [])),
                "recommendations": len(confirmed.get("recommendations", [])),
            },
            "gaps": len(report.get("gaps", [])),
        }
    source_revision = request.get("source_revision")
    if source_revision is None:
        source_revision = ""
    if not isinstance(source_revision, (str, int)):
        raise WorkerError("source_revision 须为文本或整数")
    output = {
        "ok": True,
        "command": "render-opinion",
        "report": report,
        "content": report["content"],
        "gaps": report["gaps"],
        "quality": report["quality"],
        "legal_verified": report["legal_verified"],
        "source_revision": str(source_revision),
        "snapshot": snapshot,
    }
    output_path = request.get("output_path")
    if output_path not in (None, ""):
        if not isinstance(output_path, str):
            raise WorkerError("output_path 须为文本")
        output["output_path"] = _atomic_write_json(output_path, output)
    return output


def compose_opinion(request: dict) -> dict:
    """P02-W58（R006）原组稿叶子：阅卷草稿纯文本组稿/排版检查；不加第二模型/队列。"""

    module = ensure_runtime()
    case_context = _require_mapping(request.get("case_context"), "case_context", optional=True)
    inputs = request.get("draft_inputs")
    if inputs is None:
        inputs = request.get("confirmed_inputs")
    inputs = _require_mapping(inputs, "draft_inputs")
    template = _require_mapping(request.get("template"), "template", optional=True)

    def _seq(name):
        value = inputs.get(name, request.get(name, []))
        if value is None:
            return []
        if not isinstance(value, list):
            raise WorkerError(f"{name} 须为数组")
        return value

    case_title = str(
        template.get("case_title") or case_context.get("case_title")
        or case_context.get("title") or case_context.get("caseId") or "相关案件"
    )
    stage = str(inputs.get("stage") or template.get("stage") or case_context.get("stage") or "")
    scope = inputs.get("scope", template.get("scope", case_context.get("scope", "")))
    report = module.build_case_review_draft(
        case_title=case_title,
        stage=stage,
        scope=scope,
        facts=_seq("facts"),
        claims=_seq("claims"),
        disputes=_seq("disputes"),
        legal_basis=_seq("legal_basis"),
        analyses=_seq("analyses"),
        pending=_seq("pending"),
    )
    source_revision = request.get("source_revision")
    if source_revision is None:
        source_revision = ""
    if not isinstance(source_revision, (str, int)):
        raise WorkerError("source_revision 须为文本或整数")
    snapshot = request.get("snapshot")
    if not isinstance(snapshot, dict):
        snapshot = {
            "caseId": str(case_context.get("caseId") or case_context.get("case_id") or ""),
            "pendingCount": len(report.get("pending", [])),
            "scope": str(scope or ""),
        }
    output = {
        "ok": True,
        "command": "review-draft",
        "draft": report,
        "content": report["content"],
        "pending": report["pending"],
        "gaps": report["gaps"],
        "sections": report["sections"],
        "quality": report["quality"],
        "legal_verified": False,
        "source_revision": str(source_revision),
        "snapshot": snapshot,
    }
    output_path = request.get("output_path")
    if output_path not in (None, ""):
        if not isinstance(output_path, str):
            raise WorkerError("output_path 须为文本")
        output["output_path"] = _atomic_write_json(output_path, output)
    return output


class WorkerEnvMissing(Exception):
    """Raised when the isolated reasoning addon closure cannot be imported."""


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
    except Exception as error:  # broken module closure -> named env failure
        raise WorkerEnvMissing(f"legal_reasoning closure import failed: {type(error).__name__}: {error}") from error
    return ContractReasoningCandidate, ReasoningFactReference, validate_contract_reasoning, CONTRACT_BREACH_FRAMEWORK_V1


class ClaimFilterError(ValueError):
    """Raised when domain gating cannot safely constrain Controlled Generation."""


def filter_candidate_by_claims(candidate, kept_claim_keys):
    """Transcribed from upstream-reasoning claim_integration.py filter_candidate_by_claims.

    Return a new candidate containing only the kept claims and related nodes/links.
    Fail-closed: when no claim is deemed applicable, this raises ClaimFilterError
    so the caller cannot accidentally proceed with an un-constrained candidate.
    """
    kept_keys = set(kept_claim_keys)
    filtered_claims = [claim for claim in candidate.claims if claim.claim_key in kept_keys]

    if not filtered_claims:
        raise ClaimFilterError(
            "Claim Skill marked every possible request form as inapplicable; "
            "no legal request survives Controlled Generation. Review-required."
        )

    kept_claim_key_set = {claim.claim_key for claim in filtered_claims}

    filtered_links = [
        link for link in candidate.fact_links if link.claim_key in kept_claim_key_set
    ]
    filtered_nodes = [
        node for node in candidate.issue_nodes if node.claim_key in kept_claim_key_set
    ]

    return type(candidate)(
        framework_code=candidate.framework_code,
        methodology_version=candidate.methodology_version,
        classification=candidate.classification,
        claims=filtered_claims,
        fact_links=filtered_links,
        issue_nodes=filtered_nodes,
    )


def _issue_dict(code: str, path: str, message: str) -> dict:
    return {"code": code, "path": path, "message": message}


def _pydantic_issues(error) -> list:
    issues = []
    for item in error.errors(include_input=False):
        loc = item.get("loc") or ()
        path = ".".join(str(part) for part in loc) or "$"
        issues.append(_issue_dict("candidate_invalid", path, str(item.get("msg", "invalid candidate"))))
    return issues


def _allowed_facts(request: dict, ReasoningFactReference):
    allowed_ids_raw = request.get("allowedFactIds", request.get("allowed_fact_ids"))
    refs_raw = request.get("allowedFactReferences", request.get("allowed_fact_references"))
    facts_raw = request.get("facts")
    allowed_ids = set()
    allowed_refs = {}
    if isinstance(allowed_ids_raw, (list, tuple, set)):
        allowed_ids = {str(value) for value in allowed_ids_raw if str(value).strip()}

    def add_ref(fact_id, version, revision):
        fid = str(fact_id or "").strip()
        if not fid:
            return
        allowed_ids.add(fid)
        text_revision = "" if revision is None else str(revision).strip()
        if not text_revision:
            return
        try:
            allowed_refs[fid] = ReasoningFactReference(
                fact_id=fid,
                fact_version=int(version or 1),
                fact_revision=text_revision[:120],
            )
        except Exception:
            # Invalid reference rows are left out so the validator reports fact_not_allowed.
            return

    if isinstance(refs_raw, dict):
        for key, value in refs_raw.items():
            if isinstance(value, dict):
                add_ref(value.get("fact_id", value.get("id", key)), value.get("fact_version", value.get("version", 1)),
                        value.get("fact_revision", value.get("revision", value.get("content_hash"))))
            else:
                add_ref(key, 1, value)
    elif isinstance(refs_raw, list):
        for value in refs_raw:
            if isinstance(value, dict):
                add_ref(value.get("fact_id", value.get("id", "")), value.get("fact_version", value.get("version", 1)),
                        value.get("fact_revision", value.get("revision", value.get("content_hash"))))
    elif isinstance(facts_raw, list):
        for fact in facts_raw:
            if isinstance(fact, dict):
                add_ref(fact.get("id", fact.get("fid", "")), fact.get("fact_version", fact.get("version", 1)),
                        fact.get("fact_revision", fact.get("revision", fact.get("content_hash"))))
    return allowed_ids, allowed_refs


def op_validate(request: dict) -> dict:
    ContractReasoningCandidate, ReasoningFactReference, validate_contract_reasoning, framework = ensure_reasoning_runtime()
    raw = request.get("candidate")
    if raw is None and isinstance(request.get("input"), dict):
        raw = request.get("input")
    if raw is None and isinstance(request.get("classification"), dict) and "claims" in request:
        raw = {key: request[key] for key in ("framework_code", "methodology_version", "classification", "claims", "fact_links", "issue_nodes") if key in request}
    if not isinstance(raw, dict):
        return {"ok": False, "valid": False, "structuralOnly": True,
                "issues": [_issue_dict("candidate_missing", "$", "validate 需要 candidate 对象")]}
    requested = request.get("framework") or request.get("framework_code")
    if requested not in (None, "", framework.code):
        return {"ok": False, "valid": False, "structuralOnly": True,
                "issues": [_issue_dict("framework_not_available", "framework", f"Unsupported reasoning framework: {requested}")]}
    try:
        candidate = ContractReasoningCandidate.model_validate(raw)
    except Exception as error:
        if hasattr(error, "errors"):
            return {"ok": False, "valid": False, "structuralOnly": True, "issues": _pydantic_issues(error)}
        raise
    allowed_ids, allowed_refs = _allowed_facts(request, ReasoningFactReference)
    if not allowed_ids and not allowed_refs:
        return {"ok": False, "valid": False, "structuralOnly": True,
                "issues": [_issue_dict("allowed_facts_missing", "facts", "validate 需要 allowedFactIds 或 facts 白名单")]}
    try:
        result = validate_contract_reasoning(
            candidate,
            allowed_fact_ids=allowed_ids,
            allowed_fact_references=allowed_refs or None,
            framework=framework,
        )
    except Exception as error:
        return {"ok": False, "valid": False, "structuralOnly": True,
                "issues": [_issue_dict("candidate_invalid", "$", f"{type(error).__name__}: {error}")]}
    issues = [issue.model_dump() for issue in result.errors]
    return {"ok": bool(result.valid), "valid": bool(result.valid), "issues": issues, "structuralOnly": True}


def op_filter_claims(request: dict) -> dict:
    ContractReasoningCandidate, _, _, framework = ensure_reasoning_runtime()
    raw_candidate = request.get("candidate")
    if not isinstance(raw_candidate, dict):
        return {"ok": False, "code": "invalid_input", "formalConclusion": False,
                "error": "filter_claims 需要 candidate 对象"}
    kept_raw = request.get("keptClaimKeys", request.get("kept_claim_keys", []))
    kept_keys = [key.strip() for key in (kept_raw if isinstance(kept_raw, list) else []) if isinstance(key, str) and key.strip()]
    if not kept_keys:
        return {"ok": False, "code": "claims_none_selected", "formalConclusion": False,
                "error": "律师未勾选任何请求权（keptClaimKeys 为空），请求权过滤未执行，不生成结论。",
                "excludedClaims": []}
    try:
        candidate = ContractReasoningCandidate.model_validate(raw_candidate)
    except Exception as error:
        if hasattr(error, "errors"):
            issues = _pydantic_issues(error)
            if any("claim_type" in issue["path"] for issue in issues):
                return {"ok": False, "code": "claims_unsupported_case_type", "formalConclusion": False,
                        "error": "当前案型或请求权类型不在合同违约请求权模板支持范围，不生成结论。",
                        "issues": issues}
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
        excluded = [{"claimKey": claim.claim_key, "claimType": claim.claim_type, "reason": "not_selected"} for claim in candidate.claims]
        return {"ok": False, "code": "claims_none_applicable", "formalConclusion": False,
                "error": str(error), "excludedClaims": excluded, "keptClaimKeys": []}
    kept_set = {claim.claim_key for claim in filtered.claims}
    excluded_claims = [
        {"claimKey": claim.claim_key, "claimType": claim.claim_type, "reason": "not_selected", "kept": False}
        for claim in candidate.claims if claim.claim_key not in kept_set
    ]
    return {
        "ok": True,
        "candidate": filtered.model_dump(mode="json"),
        "keptClaimKeys": [claim.claim_key for claim in filtered.claims],
        "excludedClaims": excluded_claims,
        "excludedLinks": len(candidate.fact_links) - len(filtered.fact_links),
        "excludedNodes": len(candidate.issue_nodes) - len(filtered.issue_nodes),
        "structuralOnly": True,
        "formalConclusion": False,
    }


def dispatch_reasoning(op: str, request: dict) -> dict:
    if op == "validate":
        return op_validate(request)
    if op == "filter_claims":
        return op_filter_claims(request)
    return {"ok": False, "code": "unknown_op", "error": f"未知 op：{op!r}"}


def dispatch(request: dict) -> dict:
    if not isinstance(request, dict):
        raise WorkerError("请求须为 JSON 对象")
    op = request.get("op")
    if op in REASONING_OPS:
        return dispatch_reasoning(op, request)
    if isinstance(op, str) and op and not request.get("command"):
        return {"ok": False, "code": "unknown_op", "error": f"未知 op：{op!r}"}
    command = request.get("command") or request.get("op")
    if command == "render-opinion":
        return render_opinion(request)
    if command in ("review-draft", "compose-review", "compose-opinion"):
        return compose_opinion(request)
    raise WorkerError(f"未知命令：{command!r}（仅支持 render-opinion / review-draft）", code="opinion_command_unknown")


def selfcheck() -> int:
    try:
        module = ensure_runtime()
        sample = module.build_formal_legal_opinion(
            case_title="合成自检",
            claimant="合成委托人",
            respondent="合成相对方",
            case_summary="合成事实。",
            facts=["合成已确认事实。"],
            issues=[{"title": "合成争点", "description": "合成描述。"}],
            legal_basis=["合成法源"],
            analyses=[{"title": "合成争点", "analysis": "合成分析。"}],
            risk_summary="合成风险提示。",
            recommendations=["合成建议。"],
        )
        quality = module.inspect_legal_opinion(sample)
        if quality.score != 100 or quality.issues:
            raise WorkerError("组稿自检未通过：" + "；".join(quality.issues), code="opinion_selfcheck_failed", status=503)
        review = module.build_case_review_draft(
            case_title="合成自检",
            scope="合成范围",
            facts=[{"text": "合成事实", "date": ""}],
            legal_basis=[{"text": "《合成法》第一条", "source": ""}],
        )
        if not review.get("content") or review.get("legal_verified") is not False or review["quality"].get("score_kind") != "formatting_only":
            raise WorkerError("阅卷组稿自检未通过", code="opinion_selfcheck_failed", status=503)
        emit({"ok": True, "commands": list(COMMANDS), "upstream": "upstream/opinion-reasoning/legal_opinion.py",
              "python": sys.version.split()[0]})
        return 0
    except WorkerError as error:
        emit({"ok": False, "error": str(error), "code": error.code, "status": error.status})
        return 1
    except Exception as error:  # noqa: BLE001 - named failure to caller, keep message tail
        emit(fail(f"{type(error).__name__}: {error}"[:800], code="opinion_selfcheck_failed", status=503))
        return 1


def _jsonl_main() -> int:
    """Line-delimited JSON requests; one JSON result per line; EOF exits 0."""
    for raw_line in sys.stdin:
        line = raw_line.strip()
        if not line:
            continue
        try:
            request = json.loads(line)
        except Exception as error:
            emit({"ok": False, "code": "opinion_request_invalid", "error": f"请求不是合法 JSON：{error}"})
            continue
        if not isinstance(request, dict):
            emit({"ok": False, "error": "请求须为 JSON 对象"})
            continue
        try:
            emit(dispatch(request))
        except WorkerEnvMissing as error:
            emit({"ok": False, "code": "worker_env_missing", "error": str(error)[:800]})
            return 2
        except WorkerError as error:
            emit(fail(str(error), code=error.code, status=error.status))
            continue
        except Exception as error:  # noqa: BLE001 - keep reading next JSONL line
            emit({"ok": False, "error": f"{type(error).__name__}: {error}"[:800]})
            continue
    return 0


def main(argv: list[str]) -> int:
    if "--selfcheck" in argv:
        return selfcheck()
    return _jsonl_main()


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
