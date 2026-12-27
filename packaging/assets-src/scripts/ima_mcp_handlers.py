"""IMA MCP Server — OpenAPI and Cookie MCP tool handlers."""

from ima_mcp_auth import (
    MAX_AUTO_SELECTED_KBS,
    _read_creds_file,
    _write_refresh_trigger,
    api_call,
    clamp_int,
    openapi_call,
)
from ima_mcp_catalog import (
    _catalog_tokens,
    _fetch_cookie_knowledge_bases,
    _get_captured_knowledge_bases,
    _merge_knowledge_bases,
    _plan_knowledge_base_route,
    _rank_knowledge_bases,
    _write_knowledge_base_cache,
)
from ima_mcp_qa import (
    _ask_routed_knowledge_bases,
    _format_routed_answers,
    _ima_routing_query,
    _prepare_ima_question,
    qa_ask,
)


def handle_search_knowledge_base(args: dict) -> dict:
    result = api_call("search_knowledge_base", {
        "query": args.get("query", ""), "cursor": args.get("cursor", ""), "limit": args.get("limit", 20),
    })
    if "error" in result:
        return result
    return {
        "knowledge_bases": [{
            "id": kb.get("kb_id", ""), "name": kb.get("kb_name", ""),
            "content_count": kb.get("content_count", 0),
            "description": kb.get("description", ""), "creator": kb.get("creator", ""),
        } for kb in result.get("info_list", [])],
        "is_end": result.get("is_end", True), "next_cursor": result.get("next_cursor", ""),
    }


def _list_all_kb_ids(limit: int = 50) -> list:
    result = api_call("search_knowledge_base", {"query": "", "cursor": "", "limit": limit})
    if "error" in result:
        return []
    return [kb.get("kb_id", "") for kb in result.get("info_list", []) if kb.get("kb_id")]


def _search_single_kb(query: str, kb_id: str, cursor: str) -> dict:
    result = api_call("search_knowledge", {"query": query, "cursor": cursor, "knowledge_base_id": kb_id})
    if "error" in result:
        return result
    return {
        "results": [{
            "media_id": i.get("media_id", ""), "title": i.get("title", ""),
            "highlight_content": i.get("highlight_content", ""), "kb_id": kb_id,
        } for i in result.get("info_list", [])],
        "is_end": result.get("is_end", True), "next_cursor": result.get("next_cursor", ""),
    }


def _select_search_bases(query: str, args: dict):
    if args.get("search_all") is True:
        bases = [{"id": kid, "name": ""} for kid in _list_all_kb_ids(50)]
        return bases, {"confidence": "explicit_all", "reason": "explicit_all_knowledge_bases", "score_ratio": 0.0}, None
    catalog = handle_search_ima_catalog({"query": query, "top_k": 3, "timeout": args.get("timeout", 20)})
    if "error" in catalog:
        return [], None, catalog
    plan = _plan_knowledge_base_route(query, catalog.get("knowledge_bases", []))
    return plan["selected"], plan, None


def handle_search_knowledge(args: dict) -> dict:
    query = args.get("query", "")
    if not query:
        return {"error": "需要 query"}
    if kb_id := args.get("knowledge_base_id", ""):
        return _search_single_kb(query, kb_id, args.get("cursor", ""))
    selected_bases, route_plan, err = _select_search_bases(query, args)
    if err:
        return err
    if not selected_bases:
        return {"error": "IMA_ROUTE_UNCERTAIN: 没有可靠匹配的知识库，请指定 knowledge_base_id", "results": [], "routing": route_plan}
    all_results, per_kb_limit = [], args.get("limit", 10)
    for kb in selected_bases:
        kid = str(kb.get("id", ""))
        if not kid:
            continue
        r = api_call("search_knowledge", {"query": query, "cursor": "", "knowledge_base_id": kid, "limit": per_kb_limit})
        if "error" in r:
            continue
        for item in r.get("info_list", []):
            all_results.append({
                "media_id": item.get("media_id", ""), "title": item.get("title", ""),
                "highlight_content": item.get("highlight_content", ""),
                "kb_id": kid, "knowledge_base_name": kb.get("name", ""),
            })
    q_toks = _catalog_tokens(query)
    all_results.sort(
        key=lambda it: len(q_toks & _catalog_tokens(it.get("title"))) * 2 + len(q_toks & _catalog_tokens(it.get("highlight_content"))),
        reverse=True,
    )
    return {
        "results": all_results[:20],
        "searched_kbs": len(selected_bases),
        "matched_kbs": len({it["kb_id"] for it in all_results}),
        "routing": {k: route_plan.get(k) for k in ("confidence", "reason", "score_ratio")},
    }


def handle_get_knowledge_base(args: dict) -> dict:
    ids = args.get("ids", [])
    if not ids:
        return {"error": "需要 ids"}
    result = api_call("get_knowledge_base", {"ids": ids})
    if "error" in result:
        return result
    return {"knowledge_bases": [{
        "id": kid, "name": info.get("kb_name", ""), "description": info.get("description", ""),
        "content_count": info.get("content_count", 0), "creator": info.get("creator", ""),
    } for kid, info in result.get("infos", {}).items()]}


def handle_get_knowledge_list(args: dict) -> dict:
    kb_id = args.get("knowledge_base_id", "")
    if not kb_id:
        return {"error": "需要 knowledge_base_id"}
    result = api_call("get_knowledge_list", {
        "cursor": args.get("cursor", ""), "limit": args.get("limit", 50),
        "knowledge_base_id": kb_id, "folder_id": args.get("folder_id", ""),
    })
    if "error" in result:
        return result
    folders, files = [], []
    for item in result.get("knowledge_list", []):
        if item.get("folder_id"):
            folders.append({
                "folder_id": item["folder_id"], "name": item.get("title", ""),
                "file_number": item.get("file_number", 0), "folder_number": item.get("folder_number", 0),
            })
        else:
            files.append({
                "media_id": item.get("media_id", ""), "title": item.get("title", ""),
                "parent_folder_id": item.get("parent_folder_id", ""),
            })
    return {"folders": folders, "files": files, "is_end": result.get("is_end", True), "next_cursor": result.get("next_cursor", "")}


def handle_create_note(args: dict) -> dict:
    content = args.get("content", "")
    if not isinstance(content, str) or not content.strip():
        return {"error": "需要非空 content（Markdown）"}
    payload = {"content_format": 1, "content": content}
    if folder_id := str(args.get("folder_id", "") or "").strip():
        payload["folder_id"] = folder_id
    result = openapi_call("note", "import_doc", payload)
    return result if "error" in result else {"doc_id": result.get("doc_id", ""), "created": True}


def handle_append_note(args: dict) -> dict:
    doc_id = str(args.get("doc_id", "") or "").strip()
    content = args.get("content", "")
    if not doc_id:
        return {"error": "需要 doc_id"}
    if not isinstance(content, str) or not content.strip():
        return {"error": "需要非空 content（Markdown）"}
    result = openapi_call("note", "append_doc", {"doc_id": doc_id, "content_format": 1, "content": content})
    return result if "error" in result else {"doc_id": result.get("doc_id", doc_id), "appended": True}


def handle_add_note_to_knowledge_base(args: dict) -> dict:
    kb_id = str(args.get("knowledge_base_id", "") or "").strip()
    doc_id = str(args.get("doc_id", "") or "").strip()
    title = str(args.get("title", "") or "").strip()
    for field, val in (("knowledge_base_id", kb_id), ("doc_id", doc_id), ("title", title)):
        if not val:
            return {"error": f"需要 {field}"}
    payload = {"media_type": 11, "title": title, "knowledge_base_id": kb_id, "note_info": {"content_id": doc_id}}
    if folder_id := str(args.get("folder_id", "") or "").strip():
        payload["folder_id"] = folder_id
    result = api_call("add_knowledge", payload)
    return result if "error" in result else {"media_id": result.get("media_id", ""), "doc_id": doc_id, "knowledge_base_id": kb_id}


def handle_import_urls_to_knowledge_base(args: dict) -> dict:
    kb_id = str(args.get("knowledge_base_id", "") or "").strip()
    urls = args.get("urls", [])
    if not kb_id:
        return {"error": "需要 knowledge_base_id"}
    if not isinstance(urls, list) or not urls or len(urls) > 10:
        return {"error": "urls 必须是 1-10 个 URL 的数组"}
    cleaned = [str(u).strip() for u in urls if str(u).strip()]
    if len(cleaned) != len(urls):
        return {"error": "urls 中不能包含空值"}
    folder_id = str(args.get("folder_id", "") or "").strip() or kb_id
    result = api_call("import_urls", {"knowledge_base_id": kb_id, "folder_id": folder_id, "urls": cleaned})
    return result if "error" in result else {"results": result.get("results", {}), "knowledge_base_id": kb_id, "folder_id": folder_id}


def handle_list_available_knowledge_bases(args: dict) -> dict:
    """Cookie-only：动态读取 IMA 知识库，失败时使用登录窗口快照。"""
    remote_bases, remote_error = _fetch_cookie_knowledge_bases(args.get("timeout", 30))
    kbs = _merge_knowledge_bases(remote_bases, _get_captured_knowledge_bases())
    _write_knowledge_base_cache()
    creds = _read_creds_file()
    return {
        "knowledge_bases": kbs,
        "default_knowledge_base_id": creds.get("default_knowledge_base_id", ""),
        "count": len(kbs),
        "source": "IMA Cookie API" if remote_bases else "IMA /wikis 登录页网络响应快照",
        "captured_at": creds.get("last_verified_at", ""),
        "warning": remote_error or "",
        "message": "" if kbs else "未发现知识库；请确认当前账号已有个人或共享知识库，或重新登录。",
    }


def handle_search_ima_catalog(args: dict) -> dict:
    """目录级 RAG：按名称、简介、推荐问题和文档结构检索最相关知识库。"""
    query = str(args.get("query", "")).strip()
    if not query:
        return {"error": "需要 query"}
    top_k = clamp_int(args.get("top_k", 5), 1, 10, 5)
    remote_bases, remote_error = _fetch_cookie_knowledge_bases(args.get("timeout", 30))
    kbs = _merge_knowledge_bases(remote_bases, _get_captured_knowledge_bases())
    return {
        "query": query,
        "knowledge_bases": _rank_knowledge_bases(query, kbs)[:top_k],
        "count": len(kbs),
        "warning": remote_error or "",
        "routing": "目录级 RAG 仅选择知识库；最终答案仍由选中的 IMA 知识库全文检索生成。",
    }


def _resolve_research_route(routing_query: str, explicit_id: str, args: dict):
    if explicit_id:
        remote_bases, _ = _fetch_cookie_knowledge_bases(args.get("timeout", 30))
        catalog = _merge_knowledge_bases(remote_bases, _get_captured_knowledge_bases())
        selected = next((it for it in catalog if it.get("id") == explicit_id),
                        {"id": explicit_id, "name": "指定知识库", "routing_score": 1.0})
        return {"confidence": "explicit", "reason": "explicit_knowledge_base", "selected": [selected], "score_ratio": 0.0}, [], None
    catalog = handle_search_ima_catalog({"query": routing_query, "top_k": 3, "timeout": clamp_int(args.get("timeout", 20), 10, 20, 20)})
    if "error" in catalog:
        return None, [], catalog
    candidates = catalog.get("knowledge_bases", [])
    if not candidates:
        return None, [], {"error": "IMA 当前账号没有可用于问答的知识库"}
    plan = _plan_knowledge_base_route(routing_query, candidates)
    if not plan["selected"]:
        names = "、".join(str(it.get("name") or "未命名知识库") for it in candidates[:3])
        return None, candidates, {"error": f"IMA_ROUTE_UNCERTAIN: 问题与知识库目录没有可靠匹配，请指定知识库。候选：{names}", "routing": plan}
    return plan, candidates, None


def _maybe_fallback_research(question: str, selected: list, candidates: list, answer_pairs: list,
                             route_plan: dict, explicit_id: str, timeout) -> None:
    if (len(selected) != 1 or not answer_pairs or explicit_id
            or not str(answer_pairs[0][1]).lstrip().startswith(("IMA_NO_MATCH:", "IMA_NO_ANSWER:"))):
        return
    fallback = next((it for it in candidates[1:] if float(it.get("routing_score") or 0) > 0), None)
    if not fallback:
        return
    selected.append(fallback)
    fb_timeout = clamp_int(int(timeout) // 2 if str(timeout).isdigit() else 45, 30, 90, 45)
    answer_pairs.extend(_ask_routed_knowledge_bases(question, [fallback], fb_timeout))
    route_plan["reason"] = "top_candidate_no_match_fallback"
    route_plan["confidence"] = "fallback"


def handle_research_ima(args: dict) -> dict:
    """统一入口：置信度目录路由，然后执行有界 IMA 全文问答。"""
    question = _prepare_ima_question(args.get("question", ""))
    if not question:
        return {"error": "IMA_TEXT_QUERY_REQUIRED: 请先由 Juscite 本地读取附件，再把材料主题改写为独立、明确的纯文本检索问题"}
    explicit_id = str(args.get("knowledge_base_id", "")).strip()
    route_plan, candidates, err = _resolve_research_route(_ima_routing_query(question), explicit_id, args)
    if err:
        return err
    selected = list(route_plan["selected"][:MAX_AUTO_SELECTED_KBS])
    _write_knowledge_base_cache()
    answer_pairs = _ask_routed_knowledge_bases(question, selected, args.get("timeout", 90))
    _maybe_fallback_research(question, selected, candidates, answer_pairs, route_plan, explicit_id, args.get("timeout", 90))
    answer, error_details = _format_routed_answers(answer_pairs)
    if not answer:
        return {"error": "IMA 选库后未获得有效回答\n" + error_details, "routing": route_plan}
    names = [str(it.get("name") or "未命名知识库") for it in selected]

    def _fmt(it: dict) -> dict:
        return {
            "id": it.get("id", ""), "name": str(it.get("name") or "未命名知识库"),
            "routing_score": it.get("routing_score"), "matched_terms": it.get("matched_terms", []),
        }

    return {
        "answer": f"【IMA 自动选库：{'、'.join(names)}】\n\n{answer}",
        "selected_knowledge_base": _fmt(selected[0]),
        "selected_knowledge_bases": [_fmt(it) for it in selected],
        "routing": {k: route_plan.get(k) for k in ("confidence", "reason", "score_ratio")},
    }


def handle_ask(args: dict) -> dict:
    question = args.get("question", "")
    if not question:
        return {"error": "需要 question"}
    return {"answer": qa_ask(question, args.get("knowledge_base_id", ""), args.get("timeout", 60))}


def handle_refresh_auth(_args: dict) -> dict:
    return _write_refresh_trigger(
        missing_key="result",
        missing_msg="IMA_REFRESH_TRIGGER_PATH 未设置，刷新信号无法发送",
        ok_msg="已发送刷新信号，请重试 ask。若仍然返回 IMA_AUTH_EXPIRED 则说明 Cookie 已永久失效，可调用 open_ima_login 弹出登录窗口",
        fail_prefix="发送刷新信号失败",
    )


def handle_open_login(_args: dict) -> dict:
    return _write_refresh_trigger(
        action="login",
        missing_key="error",
        missing_msg="IMA_REFRESH_TRIGGER_PATH 未设置",
        ok_msg="IMA 登录窗口已弹出，请在弹出的窗口中扫码登录，登录后窗口将自动关闭，届时可重试 ask",
        fail_prefix="弹窗失败",
    )
