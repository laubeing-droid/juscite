#!/usr/bin/env python3
"""Single-process CLI runner for law-firm OA operations (P11-W54).

Protocol (mirrors legal_document_formatting/scripts/pdf_worker.py emit style):
- Reads one JSON object from stdin:
    {"action": "...", "payload": {...}, "credentials": {...}, "timeoutMs": 30000}
- Emits line-delimited JSON progress records to stdout:
    {"stage": "...", "status": "running|ok|failed|cancelled", "detail": "..."}
- Emits a final terminal JSON object on stdout:
    {"status": "done|failed|cancelled", ...}
- Exit codes: 0=done, 1=business failure/cancelled/timeout, 2=invalid arguments.

Security: credentials are kept in memory only and never echoed to stdout/stderr.
Source reference: element-templatesHybridSystem JTN closure (MIT + Additional Restrictions;
see LICENSE.txt and SOURCE.md).
"""
from __future__ import annotations

import http.cookiejar
import json
import os
import re
import signal
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

ALLOWED_ACTIONS = {
    "lookup-case-guid",
    "sync-fields",
    "create-draft",
    "stamp-archive",
    "open-oa",
    "conflict-check",
}

SECRET_KEY_RE = re.compile(
    r"(password|passwd|secret|token|cookie|authorization|apikey|api_key|credentials)",
    re.IGNORECASE,
)

_CANCEL_EVENT = threading.Event()
_CANCEL_REASON = "cancelled"


def _scrub(value: Any, secret_values: list[str] | None = None) -> Any:
    if isinstance(value, dict):
        return {
            k: "[REDACTED]" if SECRET_KEY_RE.search(str(k)) else _scrub(v, secret_values)
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [_scrub(item, secret_values) for item in value]
    if isinstance(value, str) and secret_values:
        out = value
        for s in secret_values:
            if s and len(s) >= 4:
                out = out.replace(s, "[REDACTED]")
        return out
    return value


def _collect_secrets(obj: Any, out: list[str]) -> None:
    if isinstance(obj, dict):
        for v in obj.values():
            _collect_secrets(v, out)
    elif isinstance(obj, list):
        for item in obj:
            _collect_secrets(item, out)
    elif isinstance(obj, str) and obj.strip():
        out.append(obj.strip())


def emit(stage: str, status: str, detail: str = "", extra: dict[str, Any] | None = None, secrets: list[str] | None = None) -> None:
    rec: dict[str, Any] = {"stage": stage, "status": status, "detail": _scrub(str(detail), secrets)}
    if extra:
        for k, v in extra.items():
            if not SECRET_KEY_RE.search(str(k)):
                rec[k] = _scrub(v, secrets)
    sys.stdout.write(json.dumps(rec, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def finish(payload: dict[str, Any], code: int, secrets: list[str] | None = None) -> int:
    clean = _scrub(payload, secrets)
    sys.stdout.write(json.dumps(clean, ensure_ascii=False) + "\n")
    sys.stdout.flush()
    return code


def _on_signal(signum: int, _frame: Any) -> None:
    global _CANCEL_REASON
    _CANCEL_REASON = f"signal_{signum}"
    _CANCEL_EVENT.set()


def _on_timeout() -> None:
    global _CANCEL_REASON
    _CANCEL_REASON = "timeout"
    _CANCEL_EVENT.set()


def _check_cancelled(secrets: list[str]) -> int | None:
    if _CANCEL_EVENT.is_set():
        emit("lifecycle", "cancelled", _CANCEL_REASON, secrets=secrets)
        return finish({"status": "cancelled", "reason": _CANCEL_REASON}, 1, secrets)
    return None


def _build_opener(cookies_seed: list[dict[str, Any]] | None = None) -> tuple[urllib.request.OpenerDirector, http.cookiejar.CookieJar]:
    jar = http.cookiejar.CookieJar()
    for c in cookies_seed or []:
        name = str(c.get("name") or "").strip()
        value = str(c.get("value") or "")
        domain = str(c.get("domain") or "")
        path = str(c.get("path") or "/")
        if not name or not domain:
            continue
        cookie = http.cookiejar.Cookie(
            version=0, name=name, value=value, port=None, port_specified=False,
            domain=domain, domain_specified=bool(domain), domain_initial_dot=domain.startswith("."),
            path=path, path_specified=True, secure=bool(c.get("secure", False)),
            expires=None, discard=True, comment=None, comment_url=None, rest={}, rfc2109=False,
        )
        jar.set_cookie(cookie)
    opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(jar))
    return opener, jar


def _http_json(
    opener: urllib.request.OpenerDirector,
    method: str,
    url: str,
    body: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout: float = 15.0,
) -> tuple[int, dict[str, Any], dict[str, str]]:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req_headers = {"Accept": "application/json"}
    if data is not None:
        req_headers["Content-Type"] = "application/json; charset=utf-8"
    if headers:
        req_headers.update(headers)
    req = urllib.request.Request(url, data=data, headers=req_headers, method=method)
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            resp_headers = {k.lower(): v for k, v in resp.headers.items()}
            try:
                parsed = json.loads(raw) if raw.strip() else {}
            except json.JSONDecodeError:
                parsed = {"rawText": raw[:500]}
            return int(resp.status), parsed, resp_headers
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", errors="replace")
        resp_headers = {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {}
        try:
            parsed = json.loads(raw) if raw.strip() else {}
        except json.JSONDecodeError:
            parsed = {"rawText": raw[:500]}
        return int(exc.code), parsed, resp_headers


def _playwright_browser_available() -> bool:
    explicit = os.environ.get("JUSCITE_PLAYWRIGHT_CHROMIUM", "").strip()
    if explicit:
        return os.path.isfile(explicit)
    try:
        from playwright.sync_api import sync_playwright  # type: ignore

        with sync_playwright() as p:
            exe = p.chromium.executable_path
            return bool(exe and os.path.isfile(exe))
    except Exception:
        return False


def _run_action(action: str, payload: dict[str, Any], credentials: dict[str, Any], timeout_s: float, secrets: list[str]) -> tuple[dict[str, Any], int]:
    site_url = str(payload.get("siteUrl") or "").strip().rstrip("/")
    if not site_url:
        emit("config", "failed", "oa_site_unconfigured", secrets=secrets)
        return {"status": "failed", "error": "oa_site_unconfigured", "message": "未配置 OA 站点地址"}, 1

    mode = str(payload.get("mode") or "http").strip().lower()
    if mode == "playwright" or (action == "open-oa" and not payload.get("httpFallbackOnly")):
        if mode == "playwright" and not _playwright_browser_available():
            emit("browser_check", "failed", "browser_binary_missing", secrets=secrets)
            return {
                "status": "failed",
                "error": "browser_binary_missing",
                "message": "安装资产未齐：缺少随包浏览器二进制",
            }, 1

    opener, jar = _build_opener(payload.get("cookies") if isinstance(payload.get("cookies"), list) else None)
    auth_header = {}
    if credentials.get("username") or credentials.get("account"):
        auth_header["X-OA-Account"] = str(credentials.get("account") or credentials.get("username"))

    emit("prepare", "ok", f"action={action}", secrets=secrets)
    cancelled = _check_cancelled(secrets)
    if cancelled is not None:
        return {"status": "cancelled", "reason": _CANCEL_REASON}, cancelled

    try:
        if action == "lookup-case-guid" or action == "sync-fields":
            case_no = str(payload.get("caseNo") or payload.get("case_no") or "").strip()
            if not case_no:
                return {"status": "failed", "error": "case_no_required", "message": "缺少案号"}, 2
            emit("lookup", "running", f"caseNo={case_no}", secrets=secrets)
            q = urllib.parse.urlencode({"caseNo": case_no})
            status, body, _ = _http_json(opener, "GET", f"{site_url}/oa/guid/lookup?{q}", headers=auth_header, timeout=timeout_s)
            if status == 401 or status == 403:
                emit("lookup", "failed", f"http_{status}", secrets=secrets)
                return {"status": "failed", "error": "oa_auth_or_permission_denied", "httpStatus": status, "message": "OA 登录失效或无权访问"}, 1
            if status >= 400:
                emit("lookup", "failed", f"http_{status}", secrets=secrets)
                return {"status": "failed", "error": "oa_lookup_failed", "httpStatus": status}, 1
            candidates = body.get("candidates") if isinstance(body.get("candidates"), list) else []
            emit("lookup", "ok", f"hits={len(candidates)}", secrets=secrets)
            return {
                "status": "done",
                "action": action,
                "candidates": candidates,
                "hitCount": len(candidates),
                "lookupOnly": True,
                "receipt": {"caseNo": case_no, "siteUrl": site_url, "hitCount": len(candidates)},
            }, 0

        if action == "create-draft":
            emit("draft_submit", "running", "http", secrets=secrets)
            case_no = str(payload.get("caseNo") or (payload.get("snapshot") or {}).get("caseNo") or "").strip()
            status, body, _ = _http_json(
                opener,
                "POST",
                f"{site_url}/oa/filing/draft",
                body={"snapshot": payload.get("snapshot") or payload, "idempotencyKey": payload.get("idempotencyKey") or ""},
                headers=auth_header,
                timeout=timeout_s,
            )
            if status == 401:
                emit("draft_submit", "failed", "pre_submit_login_failed", secrets=secrets)
                return {
                    "status": "failed",
                    "error": "pre_submit_login_failed",
                    "fallback": "playwright",
                    "preSubmit": True,
                    "message": "提交前登录失败，可转 Playwright 继续（保原输入）",
                }, 1
            if status >= 400:
                emit("draft_submit", "failed", f"http_{status}", secrets=secrets)
                return {"status": "failed", "error": body.get("error") or "oa_draft_failed", "httpStatus": status}, 1
            emit("draft_submit", "ok", "receipt_received", secrets=secrets)
            return {
                "status": "done",
                "action": action,
                "receipt": body.get("receipt") or body,
                "caseNo": case_no,
            }, 0

        if action == "stamp-archive":
            emit("upload", "running", "stamp_archive", secrets=secrets)
            attachments = payload.get("attachments") if isinstance(payload.get("attachments"), list) else []
            status, body, _ = _http_json(
                opener,
                "POST",
                f"{site_url}/oa/stamp-archive",
                body={"caseId": payload.get("caseId"), "retainerId": payload.get("retainerId"), "attachments": attachments},
                headers=auth_header,
                timeout=timeout_s,
            )
            if status >= 400:
                emit("upload", "failed", f"http_{status}", secrets=secrets)
                return {
                    "status": "failed",
                    "error": body.get("error") or "stamp_archive_failed",
                    "httpStatus": status,
                    "items": body.get("items") or [],
                }, 1
            verified = bool(body.get("receipt") and body.get("verified", True))
            emit("verify", "ok" if verified else "failed", "verified" if verified else "pending_verify", secrets=secrets)
            return {
                "status": "done" if verified else "failed",
                "pendingVerify": not verified,
                "action": action,
                "receipt": body.get("receipt"),
                "items": body.get("items") or [],
            }, 0 if verified else 1

        if action == "open-oa":
            emit("session", "running", "gateway_and_login", secrets=secrets)
            # Check gateway/session with the same CookieJar (Set-Cookie preserved)
            status, body, _ = _http_json(opener, "GET", f"{site_url}/oa/session/check", headers=auth_header, timeout=timeout_s)
            if status == 401 or body.get("needGateway"):
                if body.get("feilianMissing"):
                    emit("gateway", "failed", "feilian_missing", secrets=secrets)
                    return {
                        "status": "failed",
                        "error": "feilian_missing",
                        "manualScanRequired": True,
                        "message": "飞连客户端缺失，请人工扫码登录网关",
                    }, 1
                gw_status, gw_body, _ = _http_json(
                    opener,
                    "POST",
                    f"{site_url}/oa/gateway/login",
                    body={"gatewayAccount": credentials.get("gatewayAccount") or credentials.get("username") or ""},
                    headers=auth_header,
                    timeout=timeout_s,
                )
                if gw_status >= 400:
                    emit("gateway", "failed", f"http_{gw_status}", secrets=secrets)
                    return {"status": "failed", "error": "gateway_login_failed", "httpStatus": gw_status, "manualScanRequired": True}, 1
                if gw_body.get("feilianMissing"):
                    return {"status": "failed", "error": "feilian_missing", "manualScanRequired": True, "message": "缺少飞连，请人工扫码"}, 1
                login_status, _login_body, _ = _http_json(
                    opener,
                    "POST",
                    f"{site_url}/oa/app/login",
                    body={"account": credentials.get("account") or credentials.get("username") or ""},
                    headers=auth_header,
                    timeout=timeout_s,
                )
                if login_status >= 400:
                    emit("app_login", "failed", f"http_{login_status}", secrets=secrets)
                    return {"status": "failed", "error": "app_login_failed", "httpStatus": login_status}, 1
            emit("session", "ok", "ready", secrets=secrets)
            saved_cookies = [
                {"name": c.name, "domain": c.domain, "path": c.path, "secure": bool(c.secure)}
                for c in jar
            ]
            return {
                "status": "done",
                "action": action,
                "manualSubmissionRequired": True,
                "notice": "对外法院提交须在 OA/官方界面人工完成",
                "cookiesMeta": saved_cookies,
            }, 0

        if action == "conflict-check":
            emit("conflict", "running", "query", secrets=secrets)
            query = str(payload.get("query") or "").strip()
            q = urllib.parse.urlencode({"q": query})
            status, body, _ = _http_json(opener, "GET", f"{site_url}/oa/conflict-check?{q}", headers=auth_header, timeout=timeout_s)
            if status >= 400:
                emit("conflict", "failed", f"http_{status}", secrets=secrets)
                return {"status": "failed", "error": "conflict_check_failed", "httpStatus": status}, 1
            candidates = body.get("candidates") if isinstance(body.get("candidates"), list) else []
            emit("conflict", "ok", f"candidates={len(candidates)}", secrets=secrets)
            return {
                "status": "done",
                "action": action,
                "candidates": candidates,
                "autoCleared": False,
                "notice": "利冲结果仅为候选记录，无命中不等同法律利冲通过",
            }, 0

    except (TimeoutError, urllib.error.URLError) as exc:
        if _CANCEL_EVENT.is_set() or isinstance(exc, TimeoutError) or "timed out" in str(exc).lower():
            emit("transport", "cancelled", "timeout" if not _CANCEL_EVENT.is_set() else _CANCEL_REASON, secrets=secrets)
            return {"status": "cancelled", "reason": "timeout", "pendingVerify": action in ("create-draft", "stamp-archive")}, 1
        emit("transport", "failed", str(exc), secrets=secrets)
        return {"status": "failed", "error": "oa_transport_error", "message": str(exc)}, 1

    return {"status": "failed", "error": "unsupported_action"}, 2


def main() -> int:
    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)

    raw = sys.stdin.read()
    if not raw.strip():
        return finish({"status": "failed", "error": "stdin_json_required"}, 2)
    try:
        req = json.loads(raw)
    except json.JSONDecodeError as exc:
        return finish({"status": "failed", "error": "invalid_json", "message": str(exc)}, 2)
    if not isinstance(req, dict):
        return finish({"status": "failed", "error": "invalid_request_object"}, 2)

    action = str(req.get("action") or "").strip()
    if action not in ALLOWED_ACTIONS:
        return finish({"status": "failed", "error": "invalid_action", "message": f"不支持的动作：{action}"}, 2)

    payload = req.get("payload") if isinstance(req.get("payload"), dict) else {}
    credentials = req.get("credentials") if isinstance(req.get("credentials"), dict) else {}
    timeout_ms = int(req.get("timeoutMs") or 30000)
    if timeout_ms < 50:
        timeout_ms = 50
    timeout_s = max(0.05, timeout_ms / 1000.0)

    secrets: list[str] = []
    _collect_secrets(credentials, secrets)

    timer = threading.Timer(timeout_s, _on_timeout)
    timer.daemon = True
    timer.start()
    try:
        result, code = _run_action(action, payload, credentials, timeout_s, secrets)
    finally:
        timer.cancel()

    if _CANCEL_EVENT.is_set() and result.get("status") != "cancelled":
        emit("lifecycle", "cancelled", _CANCEL_REASON, secrets=secrets)
        return finish({"status": "cancelled", "reason": _CANCEL_REASON}, 1, secrets)
    return finish(result, code, secrets)


if __name__ == "__main__":
    raise SystemExit(main())
