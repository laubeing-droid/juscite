"""IMA MCP Server — knowledge base catalog discovery, ranking, routing, and cache."""

import hashlib
import json
import os
import re
import threading
import time

from ima_mcp_auth import (
    AUTH_EXPIRED_CODES,
    CATALOG_CACHE_TTL_SECONDS,
    KNOWLEDGE_BASE_LIST_PATH,
    MAX_AUTO_SELECTED_KBS,
    _get_cookie_creds,
    _ima_creds_dir,
    _parse_x_ima_cookie,
    _post_json,
    _read_creds_file,
    _refresh_access_token,
    _request_headers,
    clamp_int,
)

# Only catalog metadata is cached. Credentials, tokens, raw responses and QA
# content are deliberately excluded.
_catalog_cache = {"expires_at": 0.0, "credential_fingerprint": "", "knowledge_bases": []}

_INTENT_EXPANSIONS = (
    (r"公司|企业|劳动|用工|员工|合同|合规|风控|治理", "企业 法务 合规 公司 劳动 合同"),
    (r"行政|政府|许可|处罚|复议|征收|执法", "行政法 行政 复议 处罚 执法"),
    (r"人工智能|算法|数据|平台|网络|科技|数字", "数字法学 人工智能 数据 算法 科技"),
    (r"立法|司法|判例|案例|裁判|法院|检察", "立法 司法 案例 裁判"),
    (r"法律|法规|法条|司法解释|规范性文件|效力|依据", "国家法律 法律 法规 法条 司法解释"),
)

BROAD_RESEARCH_PATTERN = re.compile(
    r"全面|系统|综合|多源|文献综述|研究报告|分别|以及|同时|包括|与.{0,16}关系|"
    r"不少于\s*\d+|越多越好"
)


def _compact_text(value, limit: int = 240) -> str:
    return re.sub(r"\s+", " ", str(value or "")).strip()[:limit]


def _get_captured_knowledge_bases() -> list:
    """返回登录窗口从 /wikis 页面被动发现的知识库快照。"""
    raw = _read_creds_file().get("knowledge_bases", [])
    result, seen = [], set()
    if isinstance(raw, list):
        for item in raw:
            if not isinstance(item, dict):
                continue
            kb_id = str(item.get("id", "")).strip()
            if kb_id and kb_id not in seen:
                seen.add(kb_id)
                result.append({"id": kb_id, "name": str(item.get("name", "")).strip()})
    return result


def _merge_knowledge_bases(*groups) -> list:
    merged, order = {}, []
    for group in groups:
        for item in group or []:
            if not isinstance(item, dict):
                continue
            kb_id = str(item.get("id", "")).strip()
            if not kb_id:
                continue
            if kb_id not in merged:
                merged[kb_id] = {"id": kb_id, "name": ""}
                order.append(kb_id)
            target = merged[kb_id]
            for key in ("name", "description", "document_count"):
                value = item.get(key)
                if value not in (None, "") and target.get(key) in (None, ""):
                    target[key] = value
            for key in ("recommended_questions", "documents"):
                values = item.get(key)
                if isinstance(values, list):
                    existing = target.setdefault(key, [])
                    for value in values:
                        if value not in existing:
                            existing.append(value)
    return [merged[kb_id] for kb_id in order]


def _extract_kb_documents(documents) -> list:
    safe_docs = []
    for doc in documents or []:
        if not isinstance(doc, dict):
            continue
        title = _compact_text(doc.get("title"), 160)
        if not title:
            continue
        summary = _compact_text(doc.get("abstract") or doc.get("introduction"), 240)
        tags = doc.get("tags")
        entry = {"title": title}
        if summary:
            entry["summary"] = summary
        if isinstance(tags, list) and tags:
            entry["tags"] = [_compact_text(t, 40) for t in tags[:8] if _compact_text(t, 40)]
        safe_docs.append(entry)
        if len(safe_docs) >= 20:
            break
    return safe_docs


def _build_kb_entry(item, documents=None):
    if not isinstance(item, dict):
        return None
    basic = item.get("basic_info") if isinstance(item.get("basic_info"), dict) else {}
    kb_id = (
        item.get("id") or item.get("knowledge_base_id") or item.get("knowledge_matrix_id")
        or basic.get("knowledge_base_id") or basic.get("knowledge_matrix_id")
    )
    if not kb_id:
        return None
    name = (
        basic.get("name") or basic.get("nickname") or item.get("name")
        or item.get("nickname") or item.get("title") or ""
    )
    recommended = basic.get("recommended_questions", [])
    if not isinstance(recommended, list):
        recommended = []
    try:
        doc_count = int(basic.get("size") or len(documents or []))
    except (TypeError, ValueError):
        doc_count = len(documents or [])
    return {
        "id": str(kb_id),
        "name": _compact_text(name, 120),
        "description": _compact_text(basic.get("description"), 320),
        "recommended_questions": [_compact_text(q, 160) for q in recommended[:12] if _compact_text(q, 160)],
        "documents": _extract_kb_documents(documents),
        "document_count": doc_count,
    }


def _extract_remote_knowledge_bases(payload) -> list:
    """解析 get_home_page_data 已知的个人库、加入库和兼容旧版列表结构。"""
    if not isinstance(payload, dict):
        return []
    root = payload.get("result")
    if not isinstance(root, dict):
        root = payload.get("data")
    if not isinstance(root, dict):
        root = payload

    entries = []
    def collect(item, docs=None):
        entry = _build_kb_entry(item, docs)
        if entry:
            entries.append(entry)

    list_rsp = root.get("knowledge_list_rsp")
    if isinstance(list_rsp, dict):
        klist = list_rsp.get("knowledge_list")
        collect(list_rsp.get("knowledge_base_info"), klist if isinstance(klist, list) else [])
    collect(root.get("knowledge_base_info"))
    for result in root.get("results", []):
        if isinstance(result, dict):
            for item in result.get("knowledge_base_list", []):
                collect(item)
    for key in ("knowledge_list", "knowledge_base_list"):
        for item in root.get(key, []):
            collect(item)
    return _merge_knowledge_bases(entries)


def _catalog_tokens(value) -> set:
    text = str(value or "").lower()
    tokens = set(re.findall(r"[a-z0-9][a-z0-9_-]+", text))
    for segment in re.findall(r"[\u3400-\u9fff]+", text):
        chars = segment[:120]
        for size in (2, 3, 4):
            for idx in range(max(0, len(chars) - size + 1)):
                tokens.add(chars[idx:idx + size])
    return tokens


def _expanded_catalog_query(query: str) -> str:
    text = str(query or "")
    expansions = [exp for pat, exp in _INTENT_EXPANSIONS if re.search(pat, text)]
    return f"{text} {' '.join(expansions)}"


def _rank_knowledge_bases(query: str, knowledge_bases: list) -> list:
    query_tokens = _catalog_tokens(_expanded_catalog_query(query))
    denom = max(1, len(query_tokens) ** 0.5)
    ranked = []
    for index, item in enumerate(knowledge_bases):
        name_toks = _catalog_tokens(item.get("name"))
        desc_toks = _catalog_tokens(item.get("description"))
        q_toks = _catalog_tokens(" ".join(item.get("recommended_questions", [])))
        doc_text = " ".join(
            " ".join((
                str(d.get("title", "")), str(d.get("summary", "")),
                " ".join(d.get("tags", [])) if isinstance(d.get("tags"), list) else "",
            ))
            for d in item.get("documents", []) if isinstance(d, dict)
        )
        doc_toks = _catalog_tokens(doc_text)
        score = (
            len(query_tokens & name_toks) * 5.0
            + len(query_tokens & desc_toks) * 2.5
            + len(query_tokens & q_toks) * 2.0
            + len(query_tokens & doc_toks) * 1.25
        ) / denom
        matched = sorted(
            query_tokens & (name_toks | desc_toks | q_toks | doc_toks),
            key=lambda term: (-len(term), term),
        )
        ranked.append({**item, "routing_score": round(score, 4), "matched_terms": matched[:12], "_order": index})
    ranked.sort(key=lambda it: (-it["routing_score"], it["_order"]))
    for it in ranked:
        it.pop("_order", None)
    return ranked


def _plan_knowledge_base_route(query: str, ranked: list) -> dict:
    """Choose one or two KBs using score confidence instead of unconditional Top-1."""
    if not ranked:
        return {"confidence": "none", "reason": "catalog_empty", "selected": [], "score_ratio": 0.0}
    first = ranked[0]
    first_score = float(first.get("routing_score") or 0)
    first_terms = first.get("matched_terms")
    if first_score <= 0 or not isinstance(first_terms, list) or not first_terms:
        return {"confidence": "none", "reason": "no_catalog_match", "selected": [], "score_ratio": 0.0}
    second = ranked[1] if len(ranked) > 1 else None
    second_score = float(second.get("routing_score") or 0) if second else 0.0
    score_ratio = second_score / first_score if first_score > 0 else 0.0
    broad = bool(BROAD_RESEARCH_PATTERN.search(str(query or ""))) or len(str(query or "")) >= 120
    if second and second_score > 0 and (score_ratio >= 0.72 or (broad and score_ratio >= 0.45)):
        return {
            "confidence": "medium",
            "reason": "close_candidates" if score_ratio >= 0.72 else "broad_question",
            "selected": ranked[:MAX_AUTO_SELECTED_KBS],
            "score_ratio": round(score_ratio, 4),
        }
    confidence = "high" if len(first_terms) >= 2 and (1.0 - score_ratio) >= 0.35 else "medium"
    return {
        "confidence": confidence,
        "reason": "clear_top_candidate" if confidence == "high" else "best_available_candidate",
        "selected": [first],
        "score_ratio": round(score_ratio, 4),
    }


def _fetch_cookie_knowledge_bases(timeout=30, use_cache: bool = True):
    """Cookie-only：刷新 token 后直接读取 IMA 知识库首页数据。"""
    cookie, bkn = _get_cookie_creds()
    if not cookie or not bkn:
        return [], "需要 IMA 登录凭证，请在插件中重新登录"
    fp = hashlib.sha256(f"{cookie}\0{bkn}".encode("utf-8", errors="ignore")).hexdigest()
    cached = _catalog_cache.get("knowledge_bases", [])
    if (use_cache and cached and fp == _catalog_cache.get("credential_fingerprint")
            and time.monotonic() < float(_catalog_cache.get("expires_at", 0))):
        return cached, None
    timeout = clamp_int(timeout, 10, 60, 30)
    try:
        token, refreshed_cookie, auth_error = _refresh_access_token(cookie, bkn, timeout)
        if auth_error:
            return [], auth_error
        user_id = _parse_x_ima_cookie(refreshed_cookie).get("IMA-UID", "")
        if not user_id:
            return [], "IMA_AUTH_EXPIRED: 登录凭据缺少 IMA-UID，请重新登录"
        status, _, raw = _post_json(
            KNOWLEDGE_BASE_LIST_PATH,
            {"knowledge_base_id": user_id, "need_folder_number": True, "need_default_cover": False},
            _request_headers(refreshed_cookie, bkn, token=token, json_response=True),
            timeout,
        )
        try:
            payload = json.loads(raw.decode("utf-8", errors="replace"))
        except json.JSONDecodeError:
            return [], f"IMA_PROTOCOL_ERROR: 知识库列表响应不是 JSON（HTTP {status}）"
        code = payload.get("code", payload.get("Code"))
        if status in (401, 403) or code in AUTH_EXPIRED_CODES:
            return [], "IMA_AUTH_EXPIRED: IMA 登录态已过期，请重新登录"
        if status != 200 or code not in (0, None):
            detail = payload.get("msg") or payload.get("message") or "未知错误"
            return [], f"IMA_LIST_ERROR: 无法读取知识库列表（HTTP {status}）：{detail}"
        kbs = _extract_remote_knowledge_bases(payload)
        if kbs:
            _catalog_cache.update(
                knowledge_bases=kbs,
                expires_at=time.monotonic() + CATALOG_CACHE_TTL_SECONDS,
                credential_fingerprint=fp,
            )
        return kbs, None
    except Exception as exc:
        return [], f"IMA_LIST_ERROR: 读取知识库列表失败：{exc}"


def _resolve_knowledge_base_id(explicit_id: str = ""):
    explicit_id = str(explicit_id or "").strip()
    if explicit_id:
        return explicit_id, None
    default_id = str(_read_creds_file().get("default_knowledge_base_id", "")).strip()
    if default_id:
        return default_id, None
    kbs = _get_captured_knowledge_bases()
    if not kbs:
        kbs, _ = _fetch_cookie_knowledge_bases()
    if len(kbs) == 1:
        return kbs[0]["id"], None
    if kbs:
        choices = ", ".join(f'{it["name"] or "未命名知识库"} ({it["id"]})' for it in kbs)
        return "", f"IMA_KB_REQUIRED: 请传入 knowledge_base_id。可用知识库：{choices}"
    return "", "IMA_KB_REQUIRED: IMA 当前账号未返回可用知识库。请确认账号已有个人或共享知识库，或重新登录后再试。"


def _write_knowledge_base_cache():
    """把当前 IMA 知识库列表写入缓存文件，供 runtime 注入给 agent。"""
    try:
        remote_bases, _ = _fetch_cookie_knowledge_bases(20)
        merged = _merge_knowledge_bases(remote_bases, _get_captured_knowledge_bases())
        if not merged:
            return
        creds = _read_creds_file()
        cache = {
            "captured_at": creds.get("last_verified_at", ""),
            "count": len(merged),
            "knowledge_bases": [
                {"id": it.get("id", ""), "name": str(it.get("name") or "").strip()}
                for it in merged
            ],
        }
        target_dir = _ima_creds_dir()
        os.makedirs(target_dir, exist_ok=True)
        target = os.path.join(target_dir, "ima-knowledge-bases.json")
        tmp = target + ".tmp"
        with open(tmp, "w", encoding="utf-8") as handle:
            json.dump(cache, handle, ensure_ascii=False, indent=2)
        os.replace(tmp, target)
    except Exception:
        return


def _spawn_background_kb_cache():
    """后台线程执行一次知识库列表预取，不阻塞 MCP 主循环。"""
    try:
        threading.Thread(target=_write_knowledge_base_cache, daemon=True).start()
    except Exception:
        return
