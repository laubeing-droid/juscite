"""P05-W04 薄 CLI：stdin JSON {action, sessionEndpoint, params} → upstream/element-templates/weike 原类 → stdout 一行 JSON。

- 无 HTTP 服务、无 Django：只调复制叶子的原类方法，dataclass 经 dataclasses.asdict 序列化。
- sessionEndpoint 注入环境变量 WEIKE_SESSION_ENDPOINT（client._ManagedCdpSession 读它）。
- 由 legal-sidecar 同款受管 Office Python 运行（legal/index.js 用 child_process 调用）。
- 动作：
  search  : params={username,password,keyword,max_candidates,max_pages?,offset?,
            advanced_query?,court_filter?,cause_of_action_filter?,date_from?,date_to?,login_url?}
            → {ok, items:[WeikeSearchItem…]}（items=dataclass dict）
  detail  : params={username,password,item:{doc_id_raw,doc_id_unquoted,detail_url,title_hint,search_id,module}}
            → {ok, detail:WeikeCaseDetail dict}
  download_pdf / download_doc : params={username,password,item:{…}} → {ok, filename, bytes_base64}
- 失败：{ok:false, error, kind}（kind=endpoint_missing/login_failed/runtime_error）；exit code 0/2。
"""

from __future__ import annotations

import base64
import dataclasses
import json
import logging
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "upstream", "element-templates"))

logging.basicConfig(level=logging.ERROR, stream=sys.stderr, format="%(levelname)s %(name)s %(message)s")


def _fail(message: str, kind: str = "runtime_error") -> None:
    json.dump({"ok": False, "error": str(message), "kind": kind}, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")
    raise SystemExit(2)


def _open_session(client, params: dict):
    endpoint = (params.get("sessionEndpoint") or os.environ.get("WEIKE_SESSION_ENDPOINT") or "").strip()
    if not endpoint:
        _fail("未配置受管浏览器端点（sessionEndpoint/WEIKE_SESSION_ENDPOINT 缺失）", kind="endpoint_missing")
    os.environ["WEIKE_SESSION_ENDPOINT"] = endpoint
    username = str(params.get("username") or "")
    password = str(params.get("password") or "")
    if not username or not password:
        _fail("weike 账号信息缺失（username/password）", kind="login_failed")
    session = client.open_session(username=username, password=password, login_url=params.get("login_url"))
    return session


def main() -> None:
    raw = sys.stdin.read()
    try:
        request = json.loads(raw or "{}")
    except json.JSONDecodeError as exc:
        _fail(f"stdin JSON 解析失败：{exc}", kind="bad_input")
    action = str(request.get("action") or "")
    params = request.get("params") or {}
    if not isinstance(params, dict):
        _fail("params 必须是对象", kind="bad_input")

    from weike.client import WeikeCaseClient

    client = WeikeCaseClient()
    if action == "search":
        session = _open_session(client, params)
        try:
            items = client.search_cases(
                session=session,
                keyword=str(params.get("keyword") or ""),
                max_candidates=int(params.get("max_candidates") or 20),
                max_pages=int(params.get("max_pages") or 10),
                offset=int(params.get("offset") or 0),
                advanced_query=params.get("advanced_query"),
                court_filter=str(params.get("court_filter") or ""),
                cause_of_action_filter=str(params.get("cause_of_action_filter") or ""),
                date_from=str(params.get("date_from") or ""),
                date_to=str(params.get("date_to") or ""),
            )
            payload = {"ok": True, "items": [dataclasses.asdict(item) for item in items]}
        finally:
            session.close()
    elif action == "detail":
        from weike.search import parse_detail_url

        item = parse_detail_url(str(params.get("detailUrl") or ""))
        if item is None:
            _fail("detailUrl 不是 WKInfo 详情页 URL", kind="bad_input")
        session = _open_session(client, params)
        try:
            detail = client.fetch_case_detail(session=session, item=item)
            payload = {"ok": True, "detail": dataclasses.asdict(detail)}
        finally:
            session.close()
    elif action in ("download_pdf", "download_doc"):
        from weike.search import parse_detail_url

        item = parse_detail_url(str(params.get("detailUrl") or ""))
        if item is None:
            _fail("detailUrl 不是 WKInfo 详情页 URL", kind="bad_input")
        session = _open_session(client, params)
        try:
            detail = client.fetch_case_detail(session=session, item=item)
            if action == "download_pdf":
                result = client.download_pdf(session=session, detail=detail)
            else:
                result = client.download_doc(session=session, detail=detail)
            if result is None:
                payload = {"ok": True, "downloaded": False}
            else:
                content, filename = result
                payload = {
                    "ok": True,
                    "downloaded": True,
                    "filename": filename,
                    "bytes_base64": base64.b64encode(content).decode("ascii"),
                }
        finally:
            session.close()
    else:
        _fail(f"未知 action：{action}（支持 search/detail/download_pdf/download_doc）", kind="bad_input")

    json.dump(payload, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()
