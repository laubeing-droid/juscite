"""P05-W59 法院文书下载同步叶子（新文件，非上游原件）。

由现 Office runner（Node material-jobs.js / index.js）以随包 Python 启动：
stdin = JSON 任务 DTO，stdout = JSON 结果。只做：任务 DTO → 现爬虫闭包 → 结果/FID 登记。

请求：
  {
    "action": "download" | "confirm_receipt",
    "task": {"id", "url", "config": {...}, "case_id"},
    "outputDir": "<本次任务 media 根>",
    "skipRemoteIds": ["<已成功且 FID 落盘的远端文书 ID>"],
    "captchaAnswer": "<人工验证码>", "captchaState": {...},
    "userConfirmations": ["gdems_confirm" | "jysd_download_and_verify"],
    "network": {"proxy": "..."}
  }
响应：
  {"ok": true, "result": {...}, "browser": {"opened": N, "closed": N}}
  | {"ok": false, "error": {"code","message","detail","retriable","degradable","context",...},
     "browser": {"opened": N, "closed": N}}
  验证码待人工时 error.code == "CAPTCHA_REQUIRED"，并带 error.captcha（图像 base64 + 续跑 state）。
"""
from __future__ import annotations

import json
import sys
from typing import Any

from . import runtime
from .errors import CourtDocumentDownloadError


def _error_payload(exc: CourtDocumentDownloadError) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "code": exc.code,
        "message": str(exc),
        "detail": exc.detail,
        "retriable": bool(exc.retriable),
        "degradable": bool(exc.degradable),
        "context": dict(exc.context or {}),
    }
    captcha = payload["context"].pop("captcha", None)
    if isinstance(captcha, dict):
        payload["captcha"] = captcha
        payload["status"] = "waiting_captcha"
    elif exc.code == "USER_CONFIRM_REQUIRED":
        payload["status"] = "waiting_user"
    return payload


def run(request: dict[str, Any], *, browser_service: Any = None, captcha_recognizer: Any = None,
        http_transport: Any = None, document_service: Any = None, sleep: Any = None,
        browser_reason: str = "") -> dict[str, Any]:
    """执行一次法院文书任务；可注入浏览器服务/验证码识别器/合成 HTTP 传输/文档登记服务。"""
    request = dict(request or {})
    action = str(request.get("action") or "download")
    task_def = dict(request.get("task") or {})
    config = dict(task_def.get("config") or {})
    if request.get("userConfirmations") is not None:
        config["court_user_confirmations"] = [str(x) for x in request["userConfirmations"]]
    answer = request.get("captchaAnswer")
    if isinstance(answer, str) and answer.strip():
        config["court_captcha_answer"] = answer.strip()
    state = request.get("captchaState")
    if isinstance(state, dict) and state:
        config["court_captcha_state"] = state
    skip = request.get("skipRemoteIds")
    if isinstance(skip, list):
        config["court_skip_remote_ids"] = [str(x) for x in skip]
    network = request.get("network")
    proxy = str((network or {}).get("proxy") or "").strip() or None
    if proxy:
        config["court_proxy"] = proxy
    task = runtime.Task(task_def.get("id"), str(task_def.get("url") or ""), config, task_def.get("case_id"))
    output_dir = request.get("outputDir") or request.get("mediaRoot") or task_def.get("outputDir")
    with runtime.context(task=task, media_root=output_dir, browser_service=browser_service,
                         browser_reason=browser_reason, captcha_recognizer=captcha_recognizer,
                         http_transport=http_transport, document_service=document_service,
                         proxy=proxy, sleep=sleep) as ctx:
        try:
            from .main import CourtDocumentScraper

            scraper = CourtDocumentScraper(task, ctx.document_service)
            if action == "confirm_receipt":
                result = scraper.confirm_receipt()
            else:
                result = scraper.execute()
                if not isinstance(result, dict):
                    raise ValueError("法院文书爬虫返回结果格式错误")
                result = dict(result)
                if "documents" not in result:
                    result["documents"] = ctx.document_service.export_records()
            return {"ok": True, "result": result, "browser": {"opened": ctx.browser_opened, "closed": ctx.browser_closed}}
        except CourtDocumentDownloadError as exc:
            return {"ok": False, "error": _error_payload(exc), "browser": {"opened": ctx.browser_opened, "closed": ctx.browser_closed}}
        except BaseException as exc:  # 含取消（CourtCancelled）与未知异常：如实回报，不假完成
            if isinstance(exc, (KeyboardInterrupt, SystemExit)):
                raise
            code = getattr(exc, "code", None) or ("COURT_CANCELLED" if isinstance(exc, runtime.CourtCancelled) else "COURT_DOCUMENT_SCRAPER_FAILED")
            return {"ok": False, "error": {"code": str(code), "message": str(exc) or type(exc).__name__,
                                           "detail": str(exc) or type(exc).__name__, "retriable": False,
                                           "degradable": False, "context": {}},
                    "browser": {"opened": ctx.browser_opened, "closed": ctx.browser_closed}}


def main() -> None:
    raw = sys.stdin.read()
    try:
        request = json.loads(raw or "{}")
    except Exception as exc:
        sys.stdout.write(json.dumps({"ok": False, "error": {"code": "COURT_REQUEST_INVALID", "message": str(exc), "retriable": False, "degradable": False, "context": {}}, "browser": {"opened": 0, "closed": 0}}, ensure_ascii=False))
        return
    payload = run(request)
    sys.stdout.write(json.dumps(payload, ensure_ascii=False, default=str))
