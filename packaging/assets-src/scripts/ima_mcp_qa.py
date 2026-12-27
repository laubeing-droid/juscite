"""IMA MCP Server — question sanitization, QA session/SSE streaming, and routed answer formatting."""

import base64
import concurrent.futures
import http.client
import json
import re
import secrets
import time

from ima_mcp_auth import (
    ACADEMIC_QUESTION_PATTERN,
    ACADEMIC_REFERENCE_INSTRUCTION,
    AUTH_EXPIRED_CODES,
    IMA_TEXT_ONLY_INSTRUCTION,
    INIT_SESSION_PATH,
    MAX_AUTO_SELECTED_KBS,
    QA_PATH,
    RUNTIME_CLIENT_ID,
    TOOL_ERROR_PREFIXES,
    _get_cookie_creds,
    _parse_x_ima_cookie,
    _post_json,
    _refresh_access_token,
    _request_headers,
    clamp_int,
)
from ima_mcp_catalog import _resolve_knowledge_base_id

_DOCUMENT_EXTENSION_PATTERN = r"(?:docx?|pdf|pptx?|xlsx?|txt|md|markdown|rtf)"
_POSIX_DOCUMENT_PATH_PATTERN = re.compile(
    rf"(?i)(?:file://)?/(?:[^\r\n，,；;。！？]+/)+(?P<name>[^/\r\n，,；;。！？]+?\.{_DOCUMENT_EXTENSION_PATTERN})"
)
_WINDOWS_DOCUMENT_PATH_PATTERN = re.compile(
    rf"(?i)[A-Z]:\\(?:[^\r\n，,；;。！？]+\\)+(?P<name>[^\\\r\n，,；;。！？]+?\.{_DOCUMENT_EXTENSION_PATTERN})"
)
_ATTACHMENT_NAME_PATTERN = re.compile(
    rf"(?i)(?:附件(?:文档|文件)?|上传(?:的)?(?:文档|文件))\s*[：:]\s*"
    rf"(?P<name>[^/\\\r\n，,；;。！？]+?\.{_DOCUMENT_EXTENSION_PATTERN})"
)
_LOCAL_FILE_INSTRUCTION_PATTERN = re.compile(
    r"(?i)(?:(?:读取|打开|访问|解析|上传|下载|查看|处理).{0,24}(?:附件|本地(?:文件|路径)|这些文件|上述文件|file://|localFilePath))|"
    r"(?:(?:附件|本地(?:文件|路径)|这些文件|上述文件|file://|localFilePath).{0,24}(?:读取|打开|访问|解析|上传|下载|查看|处理))|"
    r"(?:(?:read|open|access|parse|upload|download|inspect|process).{0,32}(?:attachment|local file|local path|these files|above files))|"
    r"(?:(?:attachment|local file|local path|these files|above files).{0,32}(?:read|open|access|parse|upload|download|inspect|process))"
)
_FILE_DELIVERY_INSTRUCTION_PATTERN = re.compile(
    r"(?i)(?:生成|创建|新建|制作|导出|修改|编辑|重组|保存|发送|交付).{0,32}(?:Word|PDF|PPTX?|DOCX?|XLSX?|文件|文档)|"
    r"(?:Word|PDF|PPTX?|DOCX?|XLSX?|文件|文档).{0,32}(?:生成|创建|新建|制作|导出|修改|编辑|重组|保存|发送|交付)|"
    r"(?:generate|create|export|edit|rewrite|save|send|deliver).{0,32}(?:Word|PDF|PPTX?|DOCX?|XLSX?|file|document)|"
    r"(?:Word|PDF|PPTX?|DOCX?|XLSX?|file|document).{0,32}(?:generate|create|export|edit|rewrite|save|send|deliver)"
)

_TEXT_PRIMARY_KEYS = ("Text", "text", "Answer", "answer", "Content", "content", "output_text", "Delta", "delta")
_TEXT_CONTAINER_KEYS = ("Data", "data", "text_message", "Result", "result", "Payload", "payload", "Output", "output", "Response", "response")
_REF_TITLE_KEYS = ("title", "mediaName", "name", "fileName", "file_name")
_REF_NESTED_KEYS = ("context_refs", "Data", "data", "file_list", "reference_indexes", "Result", "result", "Payload", "payload", "Content", "content")


def _init_qa_session(cookie: str, bkn: str, token: str, kb_id: str, timeout: int):
    payload = {
        "envInfo": {"robotType": 5, "interactType": 0},
        "relatedUrl": kb_id,
        "sceneType": 1,
        "msgsLimit": 10,
        "forbidAutoAddToHistoryList": False,
        "knowledgeBaseInfoWithFolder": {"knowledgeBaseId": kb_id, "folderIds": []},
    }
    status, _, raw = _post_json(
        INIT_SESSION_PATH, payload,
        _request_headers(cookie, bkn, token=token, json_response=True),
        min(timeout, 30),
    )
    try:
        response = json.loads(raw.decode("utf-8", errors="replace"))
    except json.JSONDecodeError:
        response = {}
    if status in (401, 403) or response.get("code") in AUTH_EXPIRED_CODES:
        return "", "IMA_AUTH_EXPIRED: IMA 登录态已过期，请重新登录"
    session_id = response.get("session_id")
    if status != 200 or response.get("code") != 0 or not session_id:
        detail = response.get("msg") or raw.decode("utf-8", errors="replace")[:200]
        return "", f"IMA_SESSION_ERROR: 无法初始化知识库 {kb_id}（HTTP {status}）：{detail}"
    return str(session_id), None


def _extract_text(value, depth: int = 0) -> str:
    if depth > 8:
        return ""
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return ""
        try:
            decoded = json.loads(stripped)
        except json.JSONDecodeError:
            return value
        return _extract_text(decoded, depth + 1)
    if isinstance(value, list):
        return "".join(part for item in value if (part := _extract_text(item, depth + 1)))
    if isinstance(value, dict):
        for key in (*_TEXT_PRIMARY_KEYS, *_TEXT_CONTAINER_KEYS):
            text = _extract_text(value.get(key), depth + 1)
            if text:
                return text
        text = _extract_text(value.get("Message", value.get("message")), depth + 1)
        if text and text.strip().lower() not in ("ok", "success", "成功"):
            return text
    return ""


def _event_shape(value, depth: int = 0) -> str:
    """生成不含正文的事件结构摘要，用于协议错误诊断。"""
    if depth > 2:
        return type(value).__name__
    if isinstance(value, dict):
        parts = [
            f"{k}:{_event_shape(value[k], depth + 1) if isinstance(value[k], (dict, list)) else type(value[k]).__name__}"
            for k in sorted(value.keys())[:12]
        ]
        return "{" + ",".join(parts) + "}"
    if isinstance(value, list):
        return f"[{_event_shape(value[0], depth + 1)}]" if value else "[]"
    return type(value).__name__


def _pick_ref_title(item) -> str:
    if not isinstance(item, dict):
        return ""
    for key in _REF_TITLE_KEYS:
        val = item.get(key)
        if val:
            return str(val)
    return ""


def _collect_refs(value, refs: list, depth: int = 0) -> None:
    if depth > 8:
        return
    if isinstance(value, list):
        for item in value:
            _collect_refs(item, refs, depth + 1)
        return
    if not isinstance(value, dict):
        return
    for collection_key in ("medias", "files"):
        collection = value.get(collection_key)
        if isinstance(collection, list):
            for media in collection:
                if title := _pick_ref_title(media):
                    refs.append(title)
    indexes = value.get("indexes")
    if isinstance(indexes, dict):
        for item in indexes.values():
            if title := _pick_ref_title(item):
                refs.append(title)
    for key in _REF_NESTED_KEYS:
        nested = value.get(key)
        if isinstance(nested, (dict, list)):
            _collect_refs(nested, refs, depth + 1)


def _collect_qa_event(event, answers: list, refs: list, diagnostics: dict) -> None:
    if not isinstance(event, dict):
        return
    diagnostics.setdefault("shapes", set()).add(_event_shape(event))
    code = event.get("code", event.get("Code"))
    if code is not None:
        diagnostics["codes"].add(str(code))
    msgs = event.get("msgs")
    if isinstance(msgs, list):
        for msg in msgs:
            if not isinstance(msg, dict):
                continue
            content = msg.get("content")
            if text := (_extract_text(content) or _extract_text(msg)):
                answers.append(text)
            _collect_refs(content, refs)
    if direct := _extract_text(event):
        answers.append(direct)
    _collect_refs(event, refs)


def _document_title_from_path(match) -> str:
    name = str(match.group("name") or "").strip().strip('"\'')
    return re.sub(rf"(?i)\.{_DOCUMENT_EXTENSION_PATTERN}$", "", name).strip()


def _strip_ima_wrappers(text: str) -> str:
    text = str(text or "").strip()
    if text.startswith(IMA_TEXT_ONLY_INSTRUCTION):
        text = text[len(IMA_TEXT_ONLY_INSTRUCTION):].lstrip()
    if text.startswith("检索问题："):
        text = text[len("检索问题："):].lstrip()
    return text.replace(ACADEMIC_REFERENCE_INSTRUCTION, "").strip()


def _sanitize_ima_question(question: str) -> str:
    """移除 IMA 无法执行的附件、本地路径和文件交付指令。"""
    text = _strip_ima_wrappers(str(question or "").replace("\x00", " ").replace("\r\n", "\n"))
    if not text:
        return ""
    doc_patterns = (_POSIX_DOCUMENT_PATH_PATTERN, _WINDOWS_DOCUMENT_PATH_PATTERN, _ATTACHMENT_NAME_PATTERN)
    document_titles = []
    for pattern in doc_patterns:
        for match in pattern.finditer(text):
            title = _document_title_from_path(match)
            if title and title not in document_titles:
                document_titles.append(title)
    blocked = (*doc_patterns, _LOCAL_FILE_INSTRUCTION_PATTERN, _FILE_DELIVERY_INSTRUCTION_PATTERN)
    kept = [
        val for seg in re.split(r"(?<=[。！？；;])|(?<=[.!?])\s+|\n+", text)
        if (val := seg.strip()) and not any(pat.search(val) for pat in blocked)
    ]
    core = "".join(kept).strip()
    core = re.sub(r"(?i)file://[^\s，,；;。！？]+", "", core)
    core = re.sub(r"(?i)(?<!\w)[A-Z]:\\[^\r\n，,；;。！？]+", "", core)
    core = re.sub(r"(?<!\w)/(?:Users|home|tmp|var|private|Volumes|mnt|Applications|workspace|app|data)/[^\r\n，,；;。！？]+", "", core)
    core = re.sub(r"[ \t]+", " ", core).strip(" ，,；;。")
    if document_titles:
        hint = "、".join(f"《{t}》" for t in document_titles)
        core = f"{core}。相关材料题名：{hint}" if core else f"相关材料题名：{hint}"
    return f"{IMA_TEXT_ONLY_INSTRUCTION}\n\n检索问题：{core}" if core else ""


def _prepare_ima_question(question: str) -> str:
    text = _sanitize_ima_question(question)
    if not text or not ACADEMIC_QUESTION_PATTERN.search(text):
        return text
    if "作者信息未提供" in text and "参考文献输出要求" in text:
        return text
    return text + ACADEMIC_REFERENCE_INSTRUCTION


def _ima_routing_query(prepared_question: str) -> str:
    """目录路由只使用检索核心，避免固定能力边界干扰选库打分。"""
    return _strip_ima_wrappers(prepared_question)


def _build_qa_body(session_id: str, question: str, kb_id: str, cookie: str) -> str:
    guid = _parse_x_ima_cookie(cookie).get("IMA-GUID", "default_guid")
    return json.dumps({
        "session_id": session_id,
        "robot_type": 5,
        "question": question,
        "question_type": 2,
        "client_id": RUNTIME_CLIENT_ID,
        "command_info": {"type": 14, "knowledge_qa_info": {"tags": [], "knowledge_ids": [kb_id], "media_id_infos": []}},
        "model_info": {"model_type": 4, "enable_enhancement": False},
        "history_info": {},
        "device_info": {
            "uskey": base64.b64encode(secrets.token_bytes(32)).decode("ascii"),
            "uskey_bus_infos_input": f"{guid}_{int(time.time())}",
        },
        "client_tools": [],
    })


def _read_qa_stream(resp) -> tuple[list, list, dict]:
    answers, refs = [], []
    diagnostics = {"events": 0, "parse_errors": 0, "codes": set(), "shapes": set()}
    while line := resp.readline():
        raw = line.decode("utf-8", errors="replace").strip()
        if not raw or raw.startswith(":") or not (raw.startswith("data:") or raw.startswith("{")):
            continue
        payload_text = raw[5:].strip() if raw.startswith("data:") else raw
        if payload_text == "[DONE]":
            continue
        try:
            data = json.loads(payload_text)
            diagnostics["events"] += 1
            _collect_qa_event(data, answers, refs, diagnostics)
        except json.JSONDecodeError:
            if raw.startswith("data:") and payload_text:
                diagnostics["events"] += 1
                answers.append(payload_text)
            else:
                diagnostics["parse_errors"] += 1
    return answers, refs, diagnostics


def _format_qa_stream_result(kb_id: str, answers: list, refs: list, diagnostics: dict) -> str:
    unique_answers = list(dict.fromkeys(t.strip() for t in answers if t.strip()))
    if unique_answers:
        longest = max(unique_answers, key=len)
        result = longest if all(p in longest for p in unique_answers) else "".join(unique_answers)
    else:
        result = ""
    refs = list(dict.fromkeys(refs))
    if result and refs:
        return result + "\n\n📚 参考资料：\n" + "\n".join(f"- {r}" for r in refs[:10])
    if result:
        return result
    if refs:
        return "IMA_NO_ANSWER: IMA 返回了参考资料但没有回答文本，可能未命中可回答内容。\n\n📚 参考资料：\n" + "\n".join(f"- {r}" for r in refs[:10])
    codes = ",".join(sorted(diagnostics["codes"])) or "无"
    shapes = " | ".join(sorted(diagnostics["shapes"])[:5]) or "无"
    if "3" in diagnostics["codes"]:
        return "IMA_NO_MATCH: IMA 返回 Code=3 且没有文本。该知识库可能未命中内容，也可能是服务端瞬时限流；请确认 knowledge_base_id 后稍后重试。"
    return (
        f"IMA_PROTOCOL_ERROR: HTTP 200 但未解析到回答。诊断：knowledge_base_id={kb_id}, "
        f"SSE事件={diagnostics['events']}, JSON解析失败={diagnostics['parse_errors']}, 返回码={codes}, 事件结构={shapes}"
    )


def qa_ask(question: str, kb_id: str = "", timeout: int = 60) -> str:
    """按 IMA 当前协议执行 refresh → init_session → QA。"""
    prepared = _prepare_ima_question(question)
    if not prepared:
        return "IMA_TEXT_QUERY_REQUIRED: 原始请求仅包含附件、本地路径或文件交付指令。请先由 Juscite 本地读取材料，再提供一个独立、明确的纯文本检索问题。"
    cookie, bkn = _get_cookie_creds()
    if not cookie or not bkn:
        return "需要 IMA 登录凭证，请在插件中重新登录"
    timeout = clamp_int(timeout, 10, 300, 60)
    resolved_kb_id, kb_error = _resolve_knowledge_base_id(kb_id)
    if kb_error:
        return kb_error
    conn = None
    try:
        token, cookie, auth_error = _refresh_access_token(cookie, bkn, timeout)
        if auth_error:
            return auth_error
        session_id, session_error = _init_qa_session(cookie, bkn, token, resolved_kb_id, timeout)
        if session_error:
            return session_error
        conn = http.client.HTTPSConnection("ima.qq.com", timeout=timeout)
        conn.request("POST", QA_PATH, body=_build_qa_body(session_id, prepared, resolved_kb_id, cookie), headers=_request_headers(cookie, bkn, token=token))
        resp = conn.getresponse()
        if resp.status in (401, 403):
            return "IMA_AUTH_EXPIRED: Cookie 已过期，请在 juscite 插件中重新登录 IMA 知识库，系统将自动刷新凭证"
        if resp.status != 200:
            return f"Q&A 接口返回 {resp.status}: {resp.read().decode('utf-8', errors='replace')[:200]}"
        return _format_qa_stream_result(resolved_kb_id, *_read_qa_stream(resp))
    except Exception as exc:
        return f"Q&A 请求失败: {exc}"
    finally:
        if conn is not None:
            conn.close()


def _ima_answer_error(answer) -> bool:
    return str(answer or "").lstrip().startswith(TOOL_ERROR_PREFIXES)


def _ask_routed_knowledge_bases(question: str, selected: list, timeout) -> list:
    """Ask at most two selected KBs, in parallel when both are needed."""
    if not selected:
        return []
    timeout = clamp_int(timeout, 30, 240, 90)
    def _ask(item: dict):
        return item, qa_ask(question, str(item.get("id", "")), timeout)

    if len(selected) == 1:
        return [_ask(selected[0])]
    with concurrent.futures.ThreadPoolExecutor(max_workers=MAX_AUTO_SELECTED_KBS) as executor:
        futures = [executor.submit(_ask, item) for item in selected[:MAX_AUTO_SELECTED_KBS]]
        return [f.result() for f in futures]


def _format_routed_answers(answer_pairs: list) -> tuple[str, str]:
    usable = [(it, ans) for it, ans in answer_pairs if not _ima_answer_error(ans)]
    if not usable:
        details = "\n".join(f'「{it.get("name") or "未命名知识库"}」：{ans}' for it, ans in answer_pairs)
        return "", details
    if len(usable) == 1:
        return str(usable[0][1]), ""
    sections = [f'### 来自知识库「{str(it.get("name") or "未命名知识库")}」\n\n{ans}' for it, ans in usable]
    return "\n\n".join(sections), ""
