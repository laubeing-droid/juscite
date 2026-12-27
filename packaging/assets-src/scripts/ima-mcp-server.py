#!/usr/bin/env python3
"""
IMA 知识库 MCP Server — OpenAPI 搜索 + Cookie Q&A。

支持两种模式：
1. OpenAPI 模式（IMA_OPENAPI_CLIENTID + IMA_OPENAPI_APIKEY）：搜索/浏览知识库
2. Cookie 模式（IMA_X_IMA_COOKIE + IMA_X_IMA_BKN）：AI 问答，可读知识库全文
两种模式可同时使用。
"""

import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from ima_mcp_auth import (  # noqa: E402
    ACADEMIC_QUESTION_PATTERN,
    ACADEMIC_REFERENCE_INSTRUCTION,
    IMA_TEXT_ONLY_INSTRUCTION,
    OPENAPI_BASE_URL,
    RUNTIME_CLIENT_ID,
    TOOL_ERROR_PREFIXES,
    _get_cookie_creds,
    _get_openapi_creds,
    api_call,
    openapi_call,
)
from ima_mcp_catalog import (  # noqa: E402
    BROAD_RESEARCH_PATTERN,
    _extract_remote_knowledge_bases,
    _fetch_cookie_knowledge_bases,
    _merge_knowledge_bases,
    _plan_knowledge_base_route,
    _rank_knowledge_bases,
    _resolve_knowledge_base_id,
    _spawn_background_kb_cache,
)
from ima_mcp_handlers import (  # noqa: E402
    handle_add_note_to_knowledge_base,
    handle_append_note,
    handle_ask,
    handle_create_note,
    handle_get_knowledge_base,
    handle_get_knowledge_list,
    handle_import_urls_to_knowledge_base,
    handle_list_available_knowledge_bases,
    handle_open_login,
    handle_refresh_auth,
    handle_research_ima,
    handle_search_ima_catalog,
    handle_search_knowledge,
    handle_search_knowledge_base,
)
from ima_mcp_qa import (  # noqa: E402
    _ima_routing_query,
    _prepare_ima_question,
    _sanitize_ima_question,
    qa_ask,
)

__all__ = [
    "ACADEMIC_QUESTION_PATTERN", "ACADEMIC_REFERENCE_INSTRUCTION", "BROAD_RESEARCH_PATTERN",
    "IMA_TEXT_ONLY_INSTRUCTION", "OPENAPI_BASE_URL", "RUNTIME_CLIENT_ID", "TOOL_ERROR_PREFIXES",
    "TOOLS", "_extract_remote_knowledge_bases", "_fetch_cookie_knowledge_bases", "_get_cookie_creds",
    "_get_openapi_creds", "_ima_routing_query", "_merge_knowledge_bases", "_plan_knowledge_base_route",
    "_prepare_ima_question", "_rank_knowledge_bases", "_resolve_knowledge_base_id",
    "_sanitize_ima_question", "_spawn_background_kb_cache", "api_call", "main", "openapi_call",
    "qa_ask", "respond", "respond_error",
]


def _schema(props: dict, required: list | None = None) -> dict:
    s = {"type": "object", "properties": props}
    if required is not None:
        s["required"] = required
    return s


_COOKIE_ONLY_TOOLS = {
    "research_ima": {
        "description": "IMA 自动研究入口。工具内部会读取目录、计算路由置信度，自动选择 1—2 个相关知识库并进行全文问答；调用前不要再调用 list_available_knowledge_bases。IMA 无法访问 Juscite 本地附件或路径：必须先在本地读取材料，再把其中的主题改写为一个独立、范围明确的纯文本检索问题。不要把附件路径、附件读取、Word/PDF/PPT 生成、长文撰写或其他交付步骤放进 question；服务端会再次清洗。论文/文献类问题会要求 IMA 列出本次实际使用的完整文献名称及作者。",
        "input_schema": _schema({
            "question": {"type": "string", "description": "仅含自然语言的单个知识库检索问题；不得包含附件、本地路径、文件读取、写作、文件生成或交付指令"},
            "knowledge_base_id": {"type": "string", "description": "可选；用户明确指定知识库时传入，否则自动选库"},
            "timeout": {"type": "number", "description": "超时秒数"},
        }, ["question"]),
        "handler": handle_research_ima,
    },
    "search_ima_catalog": {
        "description": "对 IMA 知识库目录做 RAG 检索，依据库名、简介、推荐问题、文档标题/摘要/标签返回最相关的知识库。用于解释选库结果或在调用 research_ima 前查看候选库，不检索全文",
        "input_schema": _schema({
            "query": {"type": "string", "description": "要匹配知识库的自然语言任务或问题"},
            "top_k": {"type": "number", "description": "返回候选库数量，默认 5，最多 10"},
            "timeout": {"type": "number", "description": "超时秒数"},
        }, ["query"]),
        "handler": handle_search_ima_catalog,
    },
    "list_available_knowledge_bases": {
        "description": "使用 Cookie 接口动态列出当前 IMA 账号可用的个人库和共享库，无需 OpenAPI；仅用于用户要求查看库列表、手动选库或路由调试。不要在 research_ima 前调用，因为 research_ima 已内置目录读取与选库。",
        "input_schema": _schema({"timeout": {"type": "number", "description": "超时秒数"}}, []),
        "handler": handle_list_available_knowledge_bases,
    },
    "ask": {
        "description": "向指定 IMA 知识库提问。未传 knowledge_base_id 时使用默认库、唯一已发现库或动态读取 Cookie 知识库列表；若有多个库则明确返回可选 ID，绝不会发送空知识库查询。论文/文献类问题自动要求返回实际参考文献的完整名称及作者",
        "input_schema": _schema({
            "question": {"type": "string", "description": "你的问题"},
            "knowledge_base_id": {"type": "string", "description": "知识库 ID。建议先调用 list_available_knowledge_bases 获取"},
            "timeout": {"type": "number", "description": "超时秒数"},
        }, ["question"]),
        "handler": handle_ask,
    },
    "refresh_ima_auth": {
        "description": "当 ask 返回 IMA_AUTH_EXPIRED 时调用此工具。它通知桌面端使用 IMA token refresh 接口验证并刷新凭据；随后重试 ask，若仍过期再调用 open_ima_login",
        "input_schema": _schema({}, []),
        "handler": handle_refresh_auth,
    },
    "open_ima_login": {
        "description": "弹出 IMA 登录窗口让用户扫码登录。当 ask 返回 IMA_AUTH_EXPIRED 且 refresh_ima_auth 后仍然过期时使用。调用后登录窗口会自动弹出，用户扫码即可，无需手动复制 Cookie",
        "input_schema": _schema({}, []),
        "handler": handle_open_login,
    },
}

_OPENAPI_TOOLS = {
    "search_knowledge_base": {
        "description": "搜索/列出 IMA 知识库。query 为空则返回所有知识库",
        "input_schema": _schema({
            "query": {"type": "string", "description": "搜索关键词"},
            "cursor": {"type": "string", "description": "翻页游标"},
            "limit": {"type": "number", "description": "每页数量（1-50）"},
        }),
        "handler": handle_search_knowledge_base,
    },
    "get_knowledge_list": {
        "description": "浏览知识库的文件和文件夹列表",
        "input_schema": _schema({
            "knowledge_base_id": {"type": "string", "description": "知识库 ID"},
            "folder_id": {"type": "string", "description": "文件夹 ID"},
            "cursor": {"type": "string", "description": "翻页游标"},
            "limit": {"type": "number", "description": "每页数量"},
        }, ["knowledge_base_id"]),
        "handler": handle_get_knowledge_list,
    },
    "search_knowledge": {
        "description": "在指定知识库中搜索内容。不传 knowledge_base_id 时使用目录置信度自动搜索最相关的 1—2 个库；仅当用户明确要求全库搜索时传 search_all=true",
        "input_schema": _schema({
            "knowledge_base_id": {"type": "string", "description": "知识库 ID（可选，不传则自动路由到最相关的 1—2 个库）"},
            "query": {"type": "string", "description": "搜索关键词"},
            "cursor": {"type": "string", "description": "翻页游标"},
            "limit": {"type": "number", "description": "每库返回数量"},
            "search_all": {"type": "boolean", "description": "仅当用户明确要求全库搜索时设为 true"},
            "timeout": {"type": "number", "description": "目录路由超时秒数"},
        }, ["query"]),
        "handler": handle_search_knowledge,
    },
    "get_knowledge_base": {
        "description": "获取知识库详细信息",
        "input_schema": _schema({"ids": {"type": "array", "items": {"type": "string"}, "description": "知识库 ID 列表"}}, ["ids"]),
        "handler": handle_get_knowledge_base,
    },
    "create_note": {
        "description": "在 IMA 中新建一篇 Markdown 笔记。若最终要写入知识库，可随后调用 add_note_to_knowledge_base。",
        "input_schema": _schema({
            "content": {"type": "string", "description": "Markdown 笔记正文；建议首行使用 # 标题"},
            "folder_id": {"type": "string", "description": "可选，目标笔记本 ID"},
        }, ["content"]),
        "handler": handle_create_note,
    },
    "append_note": {
        "description": "向已有 IMA 笔记末尾追加 Markdown 内容。该操作会修改现有笔记，必须明确提供目标 doc_id。",
        "input_schema": _schema({
            "doc_id": {"type": "string", "description": "目标笔记 ID"},
            "content": {"type": "string", "description": "要追加的 Markdown 内容"},
        }, ["doc_id", "content"]),
        "handler": handle_append_note,
    },
    "add_note_to_knowledge_base": {
        "description": "把已有 IMA 笔记关联到指定知识库，从而将笔记内容写入该知识库。",
        "input_schema": _schema({
            "knowledge_base_id": {"type": "string", "description": "目标知识库 ID"},
            "doc_id": {"type": "string", "description": "已有笔记 ID"},
            "title": {"type": "string", "description": "知识库中显示的标题"},
            "folder_id": {"type": "string", "description": "可选，知识库内目标文件夹 ID；省略则放根目录"},
        }, ["knowledge_base_id", "doc_id", "title"]),
        "handler": handle_add_note_to_knowledge_base,
    },
    "import_urls_to_knowledge_base": {
        "description": "把 1-10 个网页 URL 导入指定 IMA 知识库。folder_id 省略时自动使用知识库根目录。",
        "input_schema": _schema({
            "knowledge_base_id": {"type": "string", "description": "目标知识库 ID"},
            "urls": {"type": "array", "items": {"type": "string"}, "description": "要导入的网页 URL，1-10 个"},
            "folder_id": {"type": "string", "description": "可选，目标文件夹 ID"},
        }, ["knowledge_base_id", "urls"]),
        "handler": handle_import_urls_to_knowledge_base,
    },
}

_cid, _key = _get_openapi_creds()
_has_openapi = bool(_cid and _key)
TOOLS = {**_COOKIE_ONLY_TOOLS, **(_OPENAPI_TOOLS if _has_openapi else {})}


def _is_tool_result_error(result) -> bool:
    if not isinstance(result, dict) or "error" in result:
        return True
    answer = result.get("answer")
    if not isinstance(answer, str):
        return False
    if answer.startswith("【IMA 自动选库：") and "\n\n" in answer:
        answer = answer.split("\n\n", 1)[1]
    return answer.lstrip().startswith(TOOL_ERROR_PREFIXES)


def respond(req_id: int, result: dict) -> None:
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "result": result}) + "\n")
    sys.stdout.flush()


def respond_error(req_id: int, code: int, message: str) -> None:
    sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}) + "\n")
    sys.stdout.flush()


def _handle_request(req: dict) -> None:
    req_id, method, params = req.get("id", 1), req.get("method", ""), req.get("params", {})
    if method == "initialize":
        respond(req_id, {"protocolVersion": "2024-11-05", "capabilities": {"tools": {}, "resources": {}},
                         "serverInfo": {"name": "ima-knowledge-base", "version": "1.0.0"}})
        _spawn_background_kb_cache()
    elif method == "notifications/initialized":
        return
    elif method == "tools/list":
        respond(req_id, {"tools": [{"name": n, "description": i["description"], "inputSchema": i["input_schema"]} for n, i in TOOLS.items()]})
    elif method == "tools/call":
        tool_name = params.get("name", "")
        tool = TOOLS.get(tool_name)
        if not tool:
            respond_error(req_id, -32601, f"未知工具: {tool_name}")
            return
        try:
            result = tool["handler"](params.get("arguments", {}))
            text = result["answer"] if isinstance(result.get("answer"), str) else json.dumps(result, ensure_ascii=False, indent=2)
            respond(req_id, {"content": [{"type": "text", "text": text}], "isError": _is_tool_result_error(result)})
        except Exception as exc:
            respond_error(req_id, -32603, str(exc))
    else:
        respond_error(req_id, -32601, f"未知方法: {method}")


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        _handle_request(req)


if __name__ == "__main__":
    main()
