"""IMA MCP Server — credentials, constants, HTTP transport, and token refresh."""

import http.client
import json
import os
import re
import time
import urllib.parse
import urllib.request
import uuid

OPENAPI_BASE_URL = "https://ima.qq.com/openapi"
QA_PATH = "/cgi-bin/assistant/qa"
REFRESH_PATH = "/cgi-bin/auth_login/refresh"
INIT_SESSION_PATH = "/cgi-bin/session_logic/init_session"
KNOWLEDGE_BASE_LIST_PATH = "/cgi-bin/knowledge_tab_reader/get_home_page_data"
RUNTIME_CLIENT_ID = str(uuid.uuid4())
CATALOG_CACHE_TTL_SECONDS = 60
MAX_AUTO_SELECTED_KBS = 2

AUTH_EXPIRED_CODES = (600001, 600002, 600003, 41, 110031)

TOOL_ERROR_PREFIXES = (
    "IMA_PROTOCOL_ERROR:",
    "IMA_AUTH_EXPIRED:",
    "IMA_SESSION_ERROR:",
    "IMA_LIST_ERROR:",
    "IMA_NO_MATCH:",
    "IMA_NO_ANSWER:",
    "Q&A 接口返回",
    "Q&A 请求失败:",
    "需要 IMA 登录凭证",
)

ACADEMIC_QUESTION_PATTERN = re.compile(
    r"论文|文献|学术|研究综述|文献综述|参考文献|期刊|专著|硕士论文|博士论文|学位论文"
)
ACADEMIC_REFERENCE_INSTRUCTION = (
    "\n\n【参考文献输出要求】本问题涉及论文或学术文献。请在回答末尾单列“参考文献”，"
    "仅列出本次确实检索或引用到的文献；每条至少写明文献完整名称及作者。"
    "若知识库未提供作者信息，请明确标注“作者信息未提供”，不得猜测或补造作者。"
)
IMA_TEXT_ONLY_INSTRUCTION = (
    "【IMA 纯文本检索边界】请仅检索当前 IMA 知识库，并以纯文本返回相关资料、观点和来源线索。"
    "不要访问附件、本地文件或文件路径，也不要创建、修改、上传、下载、发送或交付任何文件。"
)


def clamp_int(value, lo: int, hi: int, default: int) -> int:
    try:
        return max(lo, min(int(value), hi))
    except (TypeError, ValueError):
        return default


def _read_creds_file() -> dict:
    """从 IMA_CREDS_FILE 读取凭证，每次重新读（不缓存）。"""
    path = os.environ.get("IMA_CREDS_FILE", "")
    if not path or not os.path.isfile(path):
        return {}
    try:
        with open(path, "r", encoding="utf-8") as handle:
            return json.load(handle)
    except (json.JSONDecodeError, OSError):
        return {}


def _get_cookie_creds() -> tuple[str, str]:
    """返回 (cookie, bkn)，文件优先。"""
    creds = _read_creds_file()
    cookie = creds.get("cookie", "") or os.environ.get("IMA_X_IMA_COOKIE", "")
    bkn = creds.get("bkn", "") or os.environ.get("IMA_X_IMA_BKN", "")
    return cookie, bkn


def _get_openapi_creds() -> tuple[str, str]:
    """返回 (cid, key)，文件优先。"""
    creds = _read_creds_file()
    cid = creds.get("client_id", "") or os.environ.get("IMA_OPENAPI_CLIENTID", "")
    key = creds.get("api_key", "") or os.environ.get("IMA_OPENAPI_APIKEY", "")
    return cid, key


def _ima_creds_dir() -> str:
    """返回 IMA 凭证所在目录（缓存文件写在这里，供 runtime 注入给 agent）。"""
    creds_path = os.environ.get("IMA_CREDS_FILE", "")
    if creds_path and os.path.isfile(creds_path):
        return os.path.dirname(creds_path)
    fallback = os.path.join(os.path.expanduser("~"), "Library", "Application Support", "juscite")
    if os.path.isdir(fallback):
        return fallback
    return os.path.dirname(creds_path) if creds_path else "."


def openapi_call(group: str, path: str, payload: dict) -> dict:
    cid, key = _get_openapi_creds()
    if not cid or not key:
        return {"error": "需要 IMA OpenAPI 凭证（ClientID+APIKey）才能使用此工具"}
    url = f"{OPENAPI_BASE_URL}/{group}/v1/{path}"
    headers = {
        "ima-openapi-clientid": cid,
        "ima-openapi-apikey": key,
        "Content-Type": "application/json; charset=utf-8",
    }
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            result = json.loads(resp.read().decode("utf-8"))
            code = result.get("code", result.get("retcode", 0))
            if code != 0:
                return {"error": result.get("msg") or result.get("errmsg") or "unknown error", "code": code}
            return result.get("data", {})
    except Exception as exc:
        return {"error": str(exc)}


def api_call(path: str, payload: dict) -> dict:
    return openapi_call("wiki", path, payload)


def _parse_x_ima_cookie(cookie: str) -> dict:
    parsed = {}
    for part in cookie.split(";"):
        if "=" in part:
            key, value = part.strip().split("=", 1)
            parsed[key.upper()] = value
    return parsed


def _replace_cookie_value(cookie: str, key: str, value: str) -> str:
    pattern = re.compile(rf"(^|;\s*){re.escape(key)}=[^;]*", re.IGNORECASE)
    if pattern.search(cookie):
        return pattern.sub(lambda m: f"{m.group(1)}{key}={value}", cookie)
    return cookie.rstrip("; ") + f"; {key}={value}"


def _request_headers(cookie: str, bkn: str, token: str = "", json_response: bool = False) -> dict:
    headers = {
        "Accept": "application/json" if json_response else "*/*",
        "Content-Type": "application/json" if json_response else "text/event-stream",
        "Referer": "https://ima.qq.com/wikis",
        "Cookie": cookie,
        "x-ima-cookie": cookie,
        "x-ima-bkn": bkn,
        "extension_version": "999.999.999",
        "from_browser_ima": "1",
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) juscite/0.3.7",
    }
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _post_json(path: str, payload: dict, headers: dict, timeout: int) -> tuple[int, str, bytes]:
    conn = http.client.HTTPSConnection("ima.qq.com", timeout=timeout)
    try:
        conn.request("POST", path, body=json.dumps(payload), headers=headers)
        response = conn.getresponse()
        return response.status, response.getheader("content-type", ""), response.read()
    finally:
        conn.close()


def _refresh_access_token(cookie: str, bkn: str, timeout: int):
    parts = _parse_x_ima_cookie(cookie)
    user_id = parts.get("IMA-UID", "")
    refresh_token = parts.get("IMA-REFRESH-TOKEN", "") or parts.get("IMA-TOKEN", "")
    if not user_id or not refresh_token:
        return None, cookie, "IMA_AUTH_EXPIRED: 登录凭据不完整，请重新登录 IMA"
    status, _, raw = _post_json(
        REFRESH_PATH,
        {"user_id": user_id, "refresh_token": urllib.parse.unquote(refresh_token), "token_type": 14},
        _request_headers(cookie, bkn, json_response=True),
        min(timeout, 20),
    )
    try:
        payload = json.loads(raw.decode("utf-8", errors="replace"))
    except json.JSONDecodeError:
        payload = {}
    if status in (401, 403) or payload.get("code") not in (0, None):
        return None, cookie, "IMA_AUTH_EXPIRED: " + str(payload.get("msg") or f"Token 刷新失败（HTTP {status}）")
    token = payload.get("token")
    if status != 200 or not isinstance(token, str) or not token:
        return None, cookie, f"IMA_PROTOCOL_ERROR: Token 刷新响应不完整（HTTP {status}）"
    return token, _replace_cookie_value(cookie, "IMA-TOKEN", token), None


def _write_refresh_trigger(action: str = "", missing_key: str = "result",
                           missing_msg: str = "", ok_msg: str = "", fail_prefix: str = "") -> dict:
    trigger_path = os.environ.get("IMA_REFRESH_TRIGGER_PATH", "")
    if not trigger_path:
        return {missing_key: missing_msg}
    try:
        payload = {"requested_at": time.time()}
        if action:
            payload["action"] = action
        with open(trigger_path, "w", encoding="utf-8") as handle:
            json.dump(payload, handle)
        return {"result": ok_msg}
    except Exception as exc:
        return {"error": f"{fail_prefix}: {exc}"}
