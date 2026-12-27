"""P03-W14 managed worker: render structured legal reports from confirmed inputs.

Standard IO JSON worker (stdlib only; no network, no database, no model gateway).
"""
from __future__ import annotations

import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from lib.analysis_worker_reasoning import (  # noqa: E402, F401
    ClaimFilterError,
    PYDANTIC_IMPORT_ERROR,
    REASONING_ADDON_SITE,
    WorkerEnvMissing,
    dispatch_reasoning,
    ensure_reasoning_runtime,
    filter_candidate_by_claims,
    op_filter_claims,
    op_validate,
)

COMMANDS = ("render-opinion", "review-draft")
REASONING_OPS = ("validate", "filter_claims")
_UPSTREAM_REASONING = HERE / "upstream" / "opinion-reasoning"


class WorkerError(Exception):
    def __init__(self, message: str, *, code: str = "opinion_render_failed", status: int = 400):
        super().__init__(message)
        self.code = code
        self.status = status


def imports_ok() -> bool:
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


def _check_revision(request: dict) -> str:
    rev = request.get("source_revision")
    if rev is None:
        return ""
    if not isinstance(rev, (str, int)):
        raise WorkerError("source_revision 须为文本或整数")
    return str(rev)


def _maybe_write_output(request: dict, output: dict) -> dict:
    output_path = request.get("output_path")
    if output_path not in (None, ""):
        if not isinstance(output_path, str):
            raise WorkerError("output_path 须为文本")
        output["output_path"] = _atomic_write_json(output_path, output)
    return output


def render_opinion(request: dict) -> dict:
    module = ensure_runtime()
    case_context = _require_mapping(request.get("case_context"), "case_context", optional=True)
    confirmed_inputs = _require_mapping(request.get("confirmed_inputs"), "confirmed_inputs")
    template = _require_mapping(request.get("template"), "template", optional=True)
    report = module.generate_legal_report(case_context=case_context, confirmed_inputs=confirmed_inputs, template=template)
    confirmed = report.get("confirmed", {})
    snapshot = request.get("snapshot")
    if not isinstance(snapshot, dict):
        snapshot = {
            "caseId": str(case_context.get("caseId") or case_context.get("case_id") or ""),
            "confirmedCounts": {
                "facts": len(confirmed.get("facts", [])), "issues": len(confirmed.get("issues", [])),
                "legalBasis": len(confirmed.get("legal_basis", [])), "analyses": len(confirmed.get("analyses", [])),
                "recommendations": len(confirmed.get("recommendations", [])),
            },
            "gaps": len(report.get("gaps", [])),
        }
    return _maybe_write_output(request, {
        "ok": True, "command": "render-opinion", "report": report, "content": report["content"],
        "gaps": report["gaps"], "quality": report["quality"], "legal_verified": report["legal_verified"],
        "source_revision": _check_revision(request), "snapshot": snapshot,
    })


def compose_opinion(request: dict) -> dict:
    """P02-W58（R006）原组稿叶子：阅卷草稿纯文本组稿/排版检查；不加第二模型/队列。"""
    module = ensure_runtime()
    case_context = _require_mapping(request.get("case_context"), "case_context", optional=True)
    inputs = _require_mapping(request.get("draft_inputs") if request.get("draft_inputs") is not None else request.get("confirmed_inputs"), "draft_inputs")
    template = _require_mapping(request.get("template"), "template", optional=True)

    def _seq(name):
        value = inputs.get(name, request.get(name, []))
        if value is None:
            return []
        if not isinstance(value, list):
            raise WorkerError(f"{name} 须为数组")
        return value

    case_title = str(template.get("case_title") or case_context.get("case_title") or case_context.get("title") or case_context.get("caseId") or "相关案件")
    stage = str(inputs.get("stage") or template.get("stage") or case_context.get("stage") or "")
    scope = inputs.get("scope", template.get("scope", case_context.get("scope", "")))
    report = module.build_case_review_draft(
        case_title=case_title, stage=stage, scope=scope, facts=_seq("facts"), claims=_seq("claims"),
        disputes=_seq("disputes"), legal_basis=_seq("legal_basis"), analyses=_seq("analyses"), pending=_seq("pending"),
    )
    snapshot = request.get("snapshot")
    if not isinstance(snapshot, dict):
        snapshot = {
            "caseId": str(case_context.get("caseId") or case_context.get("case_id") or ""),
            "pendingCount": len(report.get("pending", [])), "scope": str(scope or ""),
        }
    return _maybe_write_output(request, {
        "ok": True, "command": "review-draft", "draft": report, "content": report["content"],
        "pending": report["pending"], "gaps": report["gaps"], "sections": report["sections"],
        "quality": report["quality"], "legal_verified": False,
        "source_revision": _check_revision(request), "snapshot": snapshot,
    })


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
            case_title="合成自检", claimant="合成委托人", respondent="合成相对方", case_summary="合成事实。",
            facts=["合成已确认事实。"], issues=[{"title": "合成争点", "description": "合成描述。"}],
            legal_basis=["合成法源"], analyses=[{"title": "合成争点", "analysis": "合成分析。"}],
            risk_summary="合成风险提示。", recommendations=["合成建议。"],
        )
        quality = module.inspect_legal_opinion(sample)
        if quality.score != 100 or quality.issues:
            raise WorkerError("组稿自检未通过：" + "；".join(quality.issues), code="opinion_selfcheck_failed", status=503)
        review = module.build_case_review_draft(
            case_title="合成自检", scope="合成范围",
            facts=[{"text": "合成事实", "date": ""}], legal_basis=[{"text": "《合成法》第一条", "source": ""}],
        )
        if not review.get("content") or review.get("legal_verified") is not False or review["quality"].get("score_kind") != "formatting_only":
            raise WorkerError("阅卷组稿自检未通过", code="opinion_selfcheck_failed", status=503)
        emit({"ok": True, "commands": list(COMMANDS), "upstream": "upstream/opinion-reasoning/legal_opinion.py", "python": sys.version.split()[0]})
        return 0
    except WorkerError as error:
        emit({"ok": False, "error": str(error), "code": error.code, "status": error.status})
        return 1
    except Exception as error:
        emit(fail(f"{type(error).__name__}: {error}"[:800], code="opinion_selfcheck_failed", status=503))
        return 1


def _jsonl_main() -> int:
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
        except Exception as error:
            emit({"ok": False, "error": f"{type(error).__name__}: {error}"[:800]})
    return 0


def main(argv: list[str]) -> int:
    return selfcheck() if "--selfcheck" in argv else _jsonl_main()


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
