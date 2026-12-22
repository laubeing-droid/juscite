#!/usr/bin/env python3
"""legal-content-studio deterministic helper (Python stdlib only).

Provides:
- classify_topics: split consultation materials into isolated_details vs general_questions
- check_no_unfounded_win_claim: reject win claims when no material has hasCaseRecord=True
- compose_drafts: produce article + oral_script + research_notes with citation triples,
  preserved speaker attribution ('当事人自述') + timestamps, and separated expanded_refs
- rewrite_for_audience: rewrite expression layer only, preserving all citations verbatim
- diff_section_citations: relist only newly added/changed citations as pending
- check_draft_constraints: verify audience & targetWordCount from frontmatter after edits
"""

from __future__ import annotations

import argparse
import copy
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

WIN_CLAIM_PATTERNS = [
    r"胜诉",
    r"赢了?官司",
    r"赢下.*案件",
    r"帮客户赢",
    r"亲办.*胜",
    r"代理.*胜",
    r"我方.*赢下",
    r"成功获赔",
    r"判决我方胜",
    r"大获全胜",
]

GENERAL_HINTS = (
    "如何",
    "怎么",
    "是否",
    "能否",
    "通常",
    "一般",
    "应当",
    "法律",
    "规则",
    "条款",
    "风险",
    "责任",
    "通用",
    "常见",
)

ISOLATED_HINTS = (
    "孤立",
    "个案",
    "一次",
    "那天",
    "当天",
    "微信昵称",
    "口头顺便",
    "偶发",
    "单笔",
    "仅发生",
    "具体某",
)

SCOPE_ISOLATED = "个案细节（仅限本案特定情境，不直接外推为普遍结论）"
SCOPE_GENERAL = "通用问题（同类案件常见，需结合具体事实与现行法核验）"

VALID_QUOTE_MODES = {"逐字", "概括"}

AUDIENCE_STYLES = {
    "普通当事人": {
        "article_intro": "先用通俗语言说明这事和您有什么关系，再按要点拆解。",
        "oral_intro": "大家好，今天用两分钟把这件事讲清楚。",
        "closing": "以上说明供一般参考，具体处理请结合本案完整证据由律师判断。",
    },
    "企业法务": {
        "article_intro": "以下从合同风控、举证责任与内部审批视角归纳核心要点。",
        "oral_intro": "各位法务同事，今天聚焦这一问题的合规控制点与证据留痕。",
        "closing": "建议结合本司制度、历史履约台账与现行法规开展内部复核。",
    },
    "同行律师": {
        "article_intro": "本文聚焦请求权基础、证明标准与抗辩路径，列明回源线索供核查。",
        "oral_intro": "各位同行，今天拆解这一争议点在办案实务中的证据组织与风险边界。",
        "closing": "实务操作请以主管机关/法院现行裁判口径及原件复核为准。",
    },
}


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with Path(path).open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def sha256_obj(obj: Any) -> str:
    raw = json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _normalize_locator(item: dict[str, Any]) -> str:
    for key in ("locator", "page", "timestamp", "time"):
        val = item.get(key)
        if val is not None and str(val).strip():
            return str(val).strip()
    return "p.1"


def classify_topics(materials: list[dict[str, Any]], default_audience: str = "普通当事人") -> dict[str, Any]:
    """Split input consultation items into disjoint isolated_details and general_questions."""
    isolated_details: list[dict[str, Any]] = []
    general_questions: list[dict[str, Any]] = []

    for mat in materials:
        mat_id = str(mat.get("id") or mat.get("materialId") or "").strip()
        if not mat_id:
            raise ValueError("material_missing_id: 每份材料必须包含 id")
        entries = mat.get("items")
        if not isinstance(entries, list):
            entries = [mat]
        for idx, entry in enumerate(entries, start=1):
            text = str(entry.get("text") or entry.get("summary") or entry.get("title") or "").strip()
            if not text:
                continue
            raw_kind = str(entry.get("kind") or entry.get("category") or "").strip().lower()
            if raw_kind in {"isolated", "isolated_detail", "孤立细节", "个案细节"}:
                bucket = "isolated"
            elif raw_kind in {"general", "general_question", "通用问题", "共性问题"}:
                bucket = "general"
            elif any(h in text for h in ISOLATED_HINTS):
                bucket = "isolated"
            elif any(h in text for h in GENERAL_HINTS):
                bucket = "general"
            else:
                bucket = "isolated"

            locator = _normalize_locator(entry) if any(k in entry for k in ("locator", "page", "timestamp", "time")) else _normalize_locator(mat)
            audience = str(entry.get("audience") or mat.get("audience") or default_audience).strip() or default_audience
            candidate = {
                "topicId": str(entry.get("topicId") or f"{mat_id}-T{idx}"),
                "materialId": mat_id,
                "locator": locator,
                "text": text,
                "audience": audience,
                "kind": "isolated_detail" if bucket == "isolated" else "general_question",
                "scope": SCOPE_ISOLATED if bucket == "isolated" else SCOPE_GENERAL,
            }
            if bucket == "isolated":
                isolated_details.append(candidate)
            else:
                general_questions.append(candidate)

    return {
        "isolated_details": isolated_details,
        "general_questions": general_questions,
        "disjoint": True,
    }


def has_case_record(materials: list[dict[str, Any]]) -> bool:
    return any(bool(m.get("hasCaseRecord")) for m in materials)


def find_win_claims(text: str) -> list[str]:
    hits: list[str] = []
    for pat in WIN_CLAIM_PATTERNS:
        for m in re.finditer(pat, text):
            hits.append(m.group(0))
    return hits


def check_no_unfounded_win_claim(text: str, materials: list[dict[str, Any]]) -> dict[str, Any]:
    """Fail closed if text asserts win experience without any material carrying hasCaseRecord=True."""
    hits = find_win_claims(text)
    recorded = has_case_record(materials)
    if hits and not recorded:
        raise ValueError(
            f"forbidden_win_claim: 无承办记录素材禁写胜诉经历，命中={','.join(sorted(set(hits)))}"
        )
    return {"ok": True, "hasCaseRecord": recorded, "hits": hits}


def validate_citation_triple(cit: dict[str, Any], known_ids: set[str]) -> dict[str, Any]:
    mat_id = str(cit.get("materialId") or "").strip()
    locator = str(cit.get("locator") or "").strip()
    mode = str(cit.get("mode") or cit.get("quoteMode") or "").strip()
    text = str(cit.get("text") or "").strip()
    if not mat_id or mat_id not in known_ids:
        raise ValueError(f"invalid_citation_material: 引用材料 ID 不在已选清单中: {mat_id!r}")
    if not locator:
        raise ValueError(f"invalid_citation_locator: 引用缺少页码/时间点: {cit!r}")
    if mode not in VALID_QUOTE_MODES:
        raise ValueError(f"invalid_citation_mode: 引用方式必须为 逐字 或 概括，实际={mode!r}")
    return {
        "materialId": mat_id,
        "locator": locator,
        "mode": mode,
        "text": text,
        "status": str(cit.get("status") or "pending"),
    }


def _render_frontmatter(meta: dict[str, Any]) -> str:
    lines = ["---"]
    for key, val in meta.items():
        if isinstance(val, list):
            lines.append(f"{key}: {json.dumps(val, ensure_ascii=False)}")
        elif isinstance(val, (int, float, bool)):
            lines.append(f"{key}: {json.dumps(val)}")
        else:
            lines.append(f"{key}: {val}")
    lines.append("---")
    return "\n".join(lines)


def parse_frontmatter(md_text: str) -> tuple[dict[str, Any], str]:
    normalized = md_text.replace("\r\n", "\n")
    m = re.match(r"^---\n([\s\S]*?)\n---\n?([\s\S]*)$", normalized)
    if not m:
        raise ValueError("missing_frontmatter: 成稿缺少 YAML frontmatter")
    raw_meta, body = m.group(1), m.group(2)
    meta: dict[str, Any] = {}
    for line in raw_meta.splitlines():
        line = line.strip()
        if not line or line.startswith("#") or ":" not in line:
            continue
        k, v = line.split(":", 1)
        k, v = k.strip(), v.strip()
        if not v:
            meta[k] = ""
        elif v.startswith("[") or v.startswith("{") or v in {"true", "false"}:
            try:
                meta[k] = json.loads(v)
            except json.JSONDecodeError:
                meta[k] = v
        elif re.fullmatch(r"-?\d+", v):
            meta[k] = int(v)
        else:
            meta[k] = v.strip('"\'')
    return meta, body


def count_effective_words(body: str) -> int:
    """Count CJK characters plus ASCII alphanumeric words, excluding markdown symbols."""
    cleaned = re.sub(r"```[\s\S]*?```", " ", body)
    cleaned = re.sub(r"^#+\s*", "", cleaned, flags=re.MULTILINE)
    cjk = len(re.findall(r"[\u4e00-\u9fff]", cleaned))
    latin_words = len(re.findall(r"[A-Za-z0-9]+", cleaned))
    return cjk + latin_words


def _style_for(audience: str) -> dict[str, str]:
    return AUDIENCE_STYLES.get(audience, {
        "article_intro": f"以下面向「{audience}」整理关键事实与风险提示。",
        "oral_intro": f"各位{audience}朋友，今天一起看这个问题的关键点。",
        "closing": "以上内容供参考，具体案件请结合原件由执业律师判断。",
    })


def _format_triple_tag(ref: dict[str, Any]) -> str:
    return f"[来源:{ref['materialId']} | {ref['locator']} | {ref['mode']}]"


def compose_drafts(payload: dict[str, Any]) -> dict[str, Any]:
    """Compose article, oral script, and separate research notes from synthetic materials."""
    materials: list[dict[str, Any]] = list(payload.get("materials") or [])
    if not materials:
        raise ValueError("materials_empty: 至少需要一份输入材料")
    known_ids = {str(m.get("id") or m.get("materialId") or "").strip() for m in materials}
    known_ids.discard("")

    audience = str(payload.get("audience") or "普通当事人").strip()
    target_word_count = int(payload.get("targetWordCount") or 300)
    if target_word_count <= 0:
        raise ValueError("invalid_target_word_count: targetWordCount 必须为正整数")
    title = str(payload.get("title") or "专业内容初稿").strip()
    transcript_id = str(payload.get("transcriptMaterialId") or "").strip()
    if not transcript_id:
        for m in materials:
            if m.get("kind") in {"transcript", "video_transcript"} or m.get("segments"):
                transcript_id = str(m.get("id") or "")
                break

    # Validate custom draft claim text if caller supplied candidate text (win-claim guard).
    extra_text = str(payload.get("requestedText") or payload.get("bodyText") or "")
    if extra_text:
        check_no_unfounded_win_claim(extra_text, materials)

    # Validate explicit material citations.
    base_citations = [
        validate_citation_triple(c, known_ids)
        for c in (payload.get("citations") or [])
    ]

    # Transcript segments: keep speaker attribution ('当事人自述') & timestamp in BOTH drafts.
    transcript_refs: list[dict[str, Any]] = []
    raw_segments = list(payload.get("transcriptSegments") or [])
    if not raw_segments:
        for m in materials:
            if isinstance(m.get("segments"), list):
                seg_mat = str(m.get("id") or "")
                for seg in m["segments"]:
                    s = dict(seg)
                    s.setdefault("materialId", seg_mat)
                    raw_segments.append(s)

    for seg in raw_segments:
        seg_mat = str(seg.get("materialId") or transcript_id or "").strip()
        if not seg_mat or seg_mat not in known_ids:
            raise ValueError(f"invalid_transcript_material: 逐字稿材料 ID 无效: {seg_mat!r}")
        ts = str(seg.get("timestamp") or seg.get("locator") or "").strip()
        if not ts:
            raise ValueError(f"missing_timestamp: 逐字稿片段缺少时间点: {seg!r}")
        speaker = str(seg.get("speaker") or seg.get("attribution") or "").strip()
        is_self_report = "当事人自述" in speaker or bool(seg.get("isSelfReport"))
        label = "当事人自述" if is_self_report else (speaker or "逐字稿陈述")
        mode = str(seg.get("mode") or "逐字").strip()
        if mode not in VALID_QUOTE_MODES:
            mode = "逐字"
        seg_text = str(seg.get("text") or "").strip()
        check_no_unfounded_win_claim(seg_text, materials)
        transcript_refs.append({
            "materialId": seg_mat,
            "locator": ts,
            "mode": mode,
            "attribution": label,
            "isSelfReport": is_self_report,
            "text": seg_text,
            "status": "pending",
        })

    # Expanded legal/factual citations: kept SEPARATE from original transcript_refs.
    expanded_refs: list[dict[str, Any]] = []
    for exp in (payload.get("expandedCitations") or []):
        ref = validate_citation_triple(exp, known_ids)
        ref["refType"] = str(exp.get("refType") or "expanded_law_or_fact")
        expanded_refs.append(ref)

    all_citations = [*base_citations, *[{
        "materialId": r["materialId"],
        "locator": r["locator"],
        "mode": r["mode"],
        "text": r["text"],
        "status": r["status"],
    } for r in transcript_refs], *expanded_refs]

    style = _style_for(audience)
    source_ids = sorted(known_ids)

    article_lines = [
        _render_frontmatter({
            "title": title,
            "genre": "article",
            "audience": audience,
            "targetWordCount": target_word_count,
            "sources": source_ids,
        }),
        "",
        f"# {title}",
        "",
        "## 一、背景与表达重点",
        "",
        style["article_intro"],
        "",
    ]

    if base_citations:
        article_lines.append("## 二、材料要点")
        article_lines.append("")
        for c in base_citations:
            article_lines.append(f"- {c['text']} {_format_triple_tag(c)}")
        article_lines.append("")

    if transcript_refs:
        article_lines.append("## 三、原逐字稿摘引（含自述标记与时间点）")
        article_lines.append("")
        for r in transcript_refs:
            article_lines.append(
                f"- 【{r['attribution']}·{r['locator']}】{r['text']} {_format_triple_tag(r)}"
            )
        article_lines.append("")

    if expanded_refs:
        article_lines.append("## 四、扩写法条与补充事实（与原逐字稿分列）")
        article_lines.append("")
        for e in expanded_refs:
            article_lines.append(f"- 【扩写依据】{e['text']} {_format_triple_tag(e)}")
        article_lines.append("")

    article_lines.extend(["## 结语", "", style["closing"], ""])
    article_md = "\n".join(article_lines)

    oral_lines = [
        _render_frontmatter({
            "title": f"{title}（口播稿）",
            "genre": "oral_script",
            "audience": audience,
            "targetWordCount": target_word_count,
            "sources": source_ids,
        }),
        "",
        f"# {title}（口播稿）",
        "",
        "## 开场",
        "",
        style["oral_intro"],
        "",
    ]
    if base_citations:
        oral_lines.append("## 核心要点")
        oral_lines.append("")
        for c in base_citations:
            oral_lines.append(f"- 据材料记载：{c['text']} {_format_triple_tag(c)}")
        oral_lines.append("")
    if transcript_refs:
        oral_lines.append("## 原逐字稿回看点")
        oral_lines.append("")
        for r in transcript_refs:
            oral_lines.append(
                f"- {r['attribution']}（时间点 {r['locator']}）提到：{r['text']} {_format_triple_tag(r)}"
            )
        oral_lines.append("")
    if expanded_refs:
        oral_lines.append("## 扩写法条与补充说明（与原逐字稿分列）")
        oral_lines.append("")
        for e in expanded_refs:
            oral_lines.append(f"- 补充依据：{e['text']} {_format_triple_tag(e)}")
        oral_lines.append("")
    oral_lines.extend(["## 收尾", "", style["closing"], ""])
    oral_md = "\n".join(oral_lines)

    notes_lines = [
        f"# 研究笔记（正文之外保存）：{title}",
        "",
        f"- 受众约定：{audience}",
        f"- 字数约定：{target_word_count}",
        f"- 材料清单：{', '.join(source_ids)}",
        f"- 承办记录存在：{'是' if has_case_record(materials) else '否（禁写胜诉经历）'}",
        "- 原逐字稿引用数：" + str(len(transcript_refs)),
        "- 扩写法条/事实引用数：" + str(len(expanded_refs)),
        "- 核验状态：pending（模型整理不等于律师已核验）",
        "",
    ]
    research_notes_md = "\n".join(notes_lines)

    # Final guard on generated text.
    check_no_unfounded_win_claim(article_md, materials)
    check_no_unfounded_win_claim(oral_md, materials)

    source_hashes = {str(m.get("id")): sha256_obj(m) for m in materials}
    return {
        "title": title,
        "audience": audience,
        "targetWordCount": target_word_count,
        "hasCaseRecord": has_case_record(materials),
        "article": article_md,
        "oral_script": oral_md,
        "research_notes": research_notes_md,
        "citations": base_citations,
        "transcript_refs": transcript_refs,
        "expanded_refs": expanded_refs,
        "all_citations": all_citations,
        "source_hashes": source_hashes,
        "checks": {
            "article": check_draft_constraints(article_md),
            "oral_script": check_draft_constraints(oral_md),
        },
    }


def rewrite_for_audience(bundle: dict[str, Any], new_audience: str) -> dict[str, Any]:
    """Create a new audience variant rewriting expression layer only; keep citations & originals untouched."""
    target = str(new_audience or "").strip()
    if not target:
        raise ValueError("invalid_audience: 新受众不能为空")

    old_audience = str(bundle.get("audience") or "")
    old_style = _style_for(old_audience)
    new_style = _style_for(target)

    def _replace_meta_and_expression(md: str, genre: str) -> str:
        meta, body = parse_frontmatter(md)
        new_meta = dict(meta)
        new_meta["audience"] = target
        new_body = body
        if genre == "article":
            new_body = new_body.replace(old_style["article_intro"], new_style["article_intro"])
        else:
            new_body = new_body.replace(old_style["oral_intro"], new_style["oral_intro"])
        new_body = new_body.replace(old_style["closing"], new_style["closing"])
        return _render_frontmatter(new_meta) + "\n" + new_body

    new_bundle = {
        "title": bundle["title"],
        "audience": target,
        "targetWordCount": bundle["targetWordCount"],
        "hasCaseRecord": bundle.get("hasCaseRecord", False),
        "article": _replace_meta_and_expression(bundle["article"], "article"),
        "oral_script": _replace_meta_and_expression(bundle["oral_script"], "oral_script"),
        "research_notes": bundle["research_notes"],
        "citations": copy.deepcopy(bundle.get("citations", [])),
        "transcript_refs": copy.deepcopy(bundle.get("transcript_refs", [])),
        "expanded_refs": copy.deepcopy(bundle.get("expanded_refs", [])),
        "all_citations": copy.deepcopy(bundle.get("all_citations", [])),
        "source_hashes": copy.deepcopy(bundle.get("source_hashes", {})),
        "rewrite_diff": {
            "fromAudience": old_audience,
            "toAudience": target,
            "originalDraftModified": False,
            "originalTranscriptModified": False,
            "unchangedCitationsCount": len(bundle.get("all_citations", [])),
        },
    }
    return new_bundle


def _citation_key(cit: dict[str, Any]) -> tuple[str, str, str, str]:
    return (
        str(cit.get("materialId") or "").strip(),
        str(cit.get("locator") or "").strip(),
        str(cit.get("mode") or cit.get("quoteMode") or "").strip(),
        str(cit.get("text") or "").strip(),
    )


def diff_section_citations(prev_doc: dict[str, Any], updated_doc: dict[str, Any]) -> dict[str, Any]:
    """Compare sections before/after local edit; only new/changed citations are relisted as pending."""
    prev_sections = {str(s.get("id")): s for s in (prev_doc.get("sections") or [])}
    unchanged: list[dict[str, Any]] = []
    relist: list[dict[str, Any]] = []

    for sec in (updated_doc.get("sections") or []):
        sec_id = str(sec.get("id"))
        prev_sec = prev_sections.get(sec_id)
        prev_cits = {
            _citation_key(c): c for c in (prev_sec.get("citations") or [])
        } if prev_sec else {}

        for cit in (sec.get("citations") or []):
            key = _citation_key(cit)
            if prev_sec and key in prev_cits:
                kept = dict(prev_cits[key])
                kept["sectionId"] = sec_id
                unchanged.append(kept)
            else:
                changed = dict(cit)
                changed["sectionId"] = sec_id
                changed["status"] = "pending"
                changed["changeReason"] = "new_section" if not prev_sec else "added_or_modified_citation"
                relist.append(changed)

    return {
        "unchanged_citations": unchanged,
        "relist_citations": relist,
        "unchanged_count": len(unchanged),
        "relist_count": len(relist),
    }


def check_draft_constraints(draft_md: str, tolerance_ratio: float = 0.5) -> dict[str, Any]:
    """Check frontmatter audience & targetWordCount remain inspectable after local edits."""
    meta, body = parse_frontmatter(draft_md)
    audience = str(meta.get("audience") or "").strip()
    target_raw = meta.get("targetWordCount")
    if not audience:
        raise ValueError("missing_audience: frontmatter 缺少 audience")
    if not isinstance(target_raw, int) or target_raw <= 0:
        raise ValueError("missing_target_word_count: frontmatter 缺少有效 targetWordCount")
    actual = count_effective_words(body)
    lower = int(target_raw * (1 - tolerance_ratio))
    upper = int(target_raw * (1 + tolerance_ratio))
    return {
        "audience": audience,
        "targetWordCount": target_raw,
        "actualWordCount": actual,
        "withinTolerance": lower <= actual <= upper,
        "overLimit": actual > target_raw,
    }


def _read_json(path: str) -> Any:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def _write_json(path: str | None, data: Any) -> None:
    text = json.dumps(data, ensure_ascii=False, indent=2)
    if path:
        out = Path(path)
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text + "\n", encoding="utf-8")
    else:
        print(text)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="legal-content-studio helper")
    sub = parser.add_subparsers(dest="cmd", required=True)

    p_topics = sub.add_parser("topics", help="Classify consultation materials into two disjoint topic sets")
    p_topics.add_argument("--input", required=True)
    p_topics.add_argument("--output")

    p_compose = sub.add_parser("compose", help="Compose article, oral script, and research notes")
    p_compose.add_argument("--input", required=True)
    p_compose.add_argument("--output")

    p_rewrite = sub.add_parser("rewrite", help="Rewrite bundle for a new audience without changing citations")
    p_rewrite.add_argument("--input", required=True)
    p_rewrite.add_argument("--audience", required=True)
    p_rewrite.add_argument("--output")

    p_diff = sub.add_parser("diff-citations", help="Relist only added/changed citations after section edit")
    p_diff.add_argument("--before", required=True)
    p_diff.add_argument("--after", required=True)
    p_diff.add_argument("--output")

    p_check = sub.add_parser("check", help="Inspect audience & targetWordCount in draft frontmatter")
    p_check.add_argument("--draft", required=True)
    p_check.add_argument("--output")

    p_guard = sub.add_parser("guard", help="Check text does not assert unfounded win claims")
    p_guard.add_argument("--input", required=True)
    p_guard.add_argument("--output")

    args = parser.parse_args(argv)
    try:
        if args.cmd == "topics":
            data = _read_json(args.input)
            materials = data if isinstance(data, list) else data.get("materials", [])
            result = classify_topics(materials, str(data.get("audience", "普通当事人")) if isinstance(data, dict) else "普通当事人")
            _write_json(args.output, result)
        elif args.cmd == "compose":
            result = compose_drafts(_read_json(args.input))
            _write_json(args.output, result)
        elif args.cmd == "rewrite":
            result = rewrite_for_audience(_read_json(args.input), args.audience)
            _write_json(args.output, result)
        elif args.cmd == "diff-citations":
            result = diff_section_citations(_read_json(args.before), _read_json(args.after))
            _write_json(args.output, result)
        elif args.cmd == "check":
            result = check_draft_constraints(Path(args.draft).read_text(encoding="utf-8"))
            _write_json(args.output, result)
        elif args.cmd == "guard":
            data = _read_json(args.input)
            result = check_no_unfounded_win_claim(str(data.get("text", "")), list(data.get("materials") or []))
            _write_json(args.output, result)
        return 0
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
