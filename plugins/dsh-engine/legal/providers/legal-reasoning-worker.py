# Juscite legal — legal-reasoning 纯算法原件标准 IO JSON worker（P05-W07 / A0889）。
#
# 来源登记（主审集中令 2026-12-10：登记集中 plugins/dsh-engine/PROVENANCE.md 本包节，
# 本文件为按施工单新写的进程边界，不属复制原件）：
# - 调用的原件：同包 legal/upstream/legal-reasoning/ 下 legal_research 三件与 case_comparison
#   四件（逐字节照搬的 legal-reasoning 纯算法原件；无许可文件，未授予复制权）。
# - 边界：标准 IO JSON——stdin 一行 {mode, payload}，stdout 一行 JSON；不联网、
#   不存数据库、不加载原服务 __init__（upstream 目录只放纯函数原件）。
# - mode=parse-source：pkulaw MCP 结果 → 原 338 行字段映射（load_builtin_pkulaw_contract
#   四函数 + to_provider_source）→ 规范 DTO（原记录 ID/版本/原文/摘要分列，未知不猜）；
#   不支持文种列原文种/未映射原因和数量（不默丢，计数在 worker 边界补披露，原件不改）。
# - mode=validate-comparison：类案比较响应 → 原 validate_comparison（供 P05-W60 消费）；
#   ID 边界由 int→稳定 str 在 worker 输出边界折算，原件不可变原文/状态规则保留。
# - 解释器：由 pkulaw.js 按现 JUSCITE_OFFICE_PYTHON 受管链解析（office-runtime 同款
#   优先级）；依赖 pydantic v2 沿 packaging/pip-wheels 同份 wheel（P04-W06 接线）。
#
# 运行：python legal-reasoning-worker.py  （stdin: {"mode": ..., "payload": {...}}）

from __future__ import annotations

import json
import sys
from pathlib import Path

WORKER_ROOT = Path(__file__).resolve().parent
UPSTREAM_ROOT = WORKER_ROOT.parent / "upstream" / "legal-reasoning"

try:
    sys.path.insert(0, str(UPSTREAM_ROOT))
    from case_comparison.errors import CaseComparisonError
    from case_comparison.prompts import DISCLAIMER
    from case_comparison.validator import validate_comparison
    from legal_research.errors import LegalResearchError
    from legal_research.providers import pkulaw_schemas
    from legal_research.providers.pkulaw_schemas import (
        load_builtin_pkulaw_contract,
        to_provider_source,
    )
    from legal_research.schemas import LegalSearchRequest, ProviderSource
    from pydantic import ValidationError
except ImportError as import_error:
    json.dump({
        "ok": False,
        "error": {
            "code": "legal-reasoning_worker_dependency_missing",
            "message": f"legal-reasoning 原件依赖不可用：{import_error.name}（分发沿 packaging/pip-wheels 同份 wheel 装入受管解释器）",
            "retryable": False,
            "entity_type": None,
            "entity_ids": [],
            "details": {"module": import_error.name or ""},
        },
    }, sys.stdout)
    sys.stdout.write("\n")
    sys.exit(0)

CONTRACT = load_builtin_pkulaw_contract()
SUPPORTED_EFFECTIVENESS = tuple(pkulaw_schemas._DOCUMENT_TYPE_BY_EFFECTIVENESS)


def _as_detail(error: LegalResearchError) -> dict:
    return {
        "code": error.code,
        "message": str(error),
        "retryable": error.retryable,
        "status_code": error.status_code,
        "entity_type": error.entity_type,
        "entity_ids": error.entity_ids,
        "details": error.details,
    }


def _error_of(code: str, message: str, *, status_code: int = 400, details: dict | None = None) -> dict:
    return {
        "code": code,
        "message": message,
        "retryable": False,
        "status_code": status_code,
        "entity_type": None,
        "entity_ids": [],
        "details": details or {},
    }


def _ids_to_str(value):
    """ID 边界折算：citation_id/source_record_id/issue_id 由 int→稳定 str（只动这三个键）。"""
    if isinstance(value, dict):
        return {
            key: (str(item) if key in {"citation_id", "source_record_id", "issue_id"} and isinstance(item, int) and not isinstance(item, bool) else _ids_to_str(item))
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [_ids_to_str(item) for item in value]
    return value


def _current_source(payload: dict):
    raw = payload.get("current_source")
    if raw is None:
        return None
    return ProviderSource.model_validate(raw)


def _unsupported_disclosure(result: dict) -> list[dict]:
    """原 _parse_search_result 对不支持文种静默跳过；本 worker 在边界补披露：
    列原文种/未映射原因/数量，不默丢（原件不改）。"""
    payload = pkulaw_schemas._extract_tool_payload(result)
    if not isinstance(payload, list):
        return []
    return [
        {"document_type_raw": str(item.get("effectiveness") or ""), "reason": "document_type_not_supported"}
        for item in payload
        if isinstance(item, dict) and str(item.get("effectiveness") or "") not in SUPPORTED_EFFECTIVENESS
    ]


def _normalize_tool_result(result: dict) -> dict:
    """运输层选块（A0889「优先真实 structuredContent；多 text 块按协议解析」）：
    MCP 响应里首段说明文字不是 JSON，原 _extract_tool_payload 会在首个非 JSON
    文本块处具名报错——本 worker 在边界选块：优先 structuredContent；否则取首个
    可 JSON 解析的 text 块。字段映射仍全在原件（这里不碰任何字段名）。"""
    structured = result.get("structuredContent")
    if isinstance(structured, (dict, list)):
        return {"structuredContent": structured}
    content = result.get("content")
    if isinstance(content, list):
        for block in content:
            if not isinstance(block, dict) or block.get("type") != "text":
                continue
            text = block.get("text")
            if not isinstance(text, str) or not text.strip():
                continue
            try:
                return {"structuredContent": json.loads(text)}
            except json.JSONDecodeError:
                continue
    return result


def run_parse_source(payload: dict) -> dict:
    op = payload.get("op")
    if op == "contract":
        # 工具名/端点契约从原件读出（JS 不重写）：search_tool / article_tool。
        return {"ok": True, "search_tool": CONTRACT.search_tool, "article_tool": CONTRACT.article_tool}
    if op == "build-search":
        request = LegalSearchRequest.model_validate(payload.get("payload") or {})
        serialized = request.model_dump(mode="json")
        # 出站字段面 = 白名单 11 字段（timeout_seconds 是本地参数不出站）。
        sent = {field: serialized[field] for field in sorted(set(serialized) - {"timeout_seconds"})}
        return {
            "ok": True,
            "arguments": CONTRACT.build_search_arguments(serialized),
            "sent_field_names": sorted(sent),
            "sent_fields": sent,
        }
    if op == "build-article":
        arguments = CONTRACT.build_article_arguments(
            str(payload.get("provider_record_id") or ""),
            _current_source(payload),
        )
        return {"ok": True, "arguments": arguments}
    if op == "parse-search":
        result = payload.get("result")
        if not isinstance(result, dict):
            raise LegalResearchError(
                pkulaw_schemas.MCP_INVALID_RESPONSE,
                "北大法宝 search_article 响应不是对象。",
                status_code=502,
            )
        mapped = CONTRACT.parse_search_result(_normalize_tool_result(result))
        sources = [to_provider_source(item).model_dump(mode="json") for item in mapped]
        return {
            "ok": True,
            "sources": sources,
            "unsupported": _unsupported_disclosure(_normalize_tool_result(result)),
            "tool_names": {"search": CONTRACT.search_tool, "article": CONTRACT.article_tool},
        }
    if op == "parse-article":
        result = payload.get("result")
        if not isinstance(result, dict):
            raise LegalResearchError(
                pkulaw_schemas.MCP_INVALID_RESPONSE,
                "北大法宝 get_article 响应不是对象。",
                status_code=502,
            )
        mapped = CONTRACT.parse_article_result(_normalize_tool_result(result), _current_source(payload))
        return {"ok": True, "sources": [to_provider_source(mapped).model_dump(mode="json")], "unsupported": []}
    raise LegalResearchError(
        pkulaw_schemas.MCP_INVALID_RESPONSE,
        f"parse-source 只支持 build-search/build-article/parse-search/parse-article，收到：{op}",
        status_code=400,
    )


def run_validate_comparison(payload: dict) -> dict:
    parsed = validate_comparison(payload.get("response"), payload.get("context") or [])
    return {"ok": True, "comparison": _ids_to_str(parsed.model_dump(by_alias=True, mode="json")), "disclaimer": DISCLAIMER}


MODES = {"parse-source": run_parse_source, "validate-comparison": run_validate_comparison}


def main() -> int:
    try:
        request = json.loads(sys.stdin.read())
    except (json.JSONDecodeError, ValueError):
        json.dump({"ok": False, "error": _error_of("legal-reasoning_worker_input_invalid", "worker 入参不是合法 JSON。")}, sys.stdout)
        sys.stdout.write("\n")
        return 0
    if not isinstance(request, dict) or request.get("mode") not in MODES:
        json.dump({
            "ok": False,
            "error": _error_of("legal-reasoning_worker_mode_invalid", "mode 只接受 parse-source / validate-comparison。"),
        }, sys.stdout)
        sys.stdout.write("\n")
        return 0
    payload = request.get("payload")
    if not isinstance(payload, dict):
        json.dump({"ok": False, "error": _error_of("legal-reasoning_worker_payload_invalid", "payload 必须是对象。")}, sys.stdout)
        sys.stdout.write("\n")
        return 0
    try:
        result = MODES[request["mode"]](payload)
    except LegalResearchError as error:
        result = {"ok": False, "error": _as_detail(error)}
    except CaseComparisonError as error:
        result = {"ok": False, "error": _error_of(error.code, str(error), status_code=error.status_code, details=error.details)}
    except ValidationError as error:
        result = {"ok": False, "error": _error_of("legal-reasoning_request_invalid", "请求或响应未通过原 schema 校验。", details={"errors": error.errors()[:10]})}
    json.dump(result, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
