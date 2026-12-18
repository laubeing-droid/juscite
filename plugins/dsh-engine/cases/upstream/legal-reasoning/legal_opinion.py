"""Formal, deterministic legal-opinion rendering and quality checks."""

from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from typing import Iterable, Mapping, Sequence


CHINESE_NUMERALS = "一二三四五六七八九十"
REQUIRED_SECTION_TITLES = (
    "一、声明与依据",
    "二、案件基本情况",
    "三、已确认事实",
    "四、争议焦点",
    "五、法律依据",
    "六、法律分析",
    "七、风险提示",
    "八、结论与建议",
    "九、保留事项",
)


@dataclass(frozen=True)
class LegalOpinionQuality:
    score: int
    issues: tuple[str, ...]
    checks: Mapping[str, bool]


def _strip_markdown(value: str) -> str:
    text = value.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\s*(?:---+|___+|\*\*\*+)\s*$", "", text, flags=re.MULTILINE)
    text = re.sub(r"\[([^\]]+)]\(([^)]+)\)", r"\1", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    text = re.sub(r"__([^_]+)__", r"\1", text)
    text = text.replace("```", "").replace("`", "")
    text = re.sub(r"^\s*[-*•·]\s+", "", text, flags=re.MULTILINE)
    return text


def normalize_legal_text(value: object, *, ensure_period: bool = False) -> str:
    """Remove model formatting artifacts and normalize Chinese punctuation."""

    text = _strip_markdown(str(value or ""))
    text = "".join(
        char
        for char in text
        if unicodedata.category(char) != "So" and char not in {"→", "⇒", "◆", "◇", "■", "□"}
    )
    text = text.replace("……", "。").replace("......", "。").replace("…", "。")
    text = re.sub(r"。{2,}", "。", text)
    text = re.sub(r"；{2,}", "；", text)
    text = re.sub(r"，{2,}", "，", text)
    text = re.sub(r"、{2,}", "、", text)
    text = re.sub(r"[。；，、]+[。；]", "。", text)
    text = re.sub(r"[；，、]+(?=[。！？])", "", text)
    text = re.sub(r"\.{2,}", "。", text)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if ensure_period and text and text[-1] not in "。！？；：）】》":
        text += "。"
    return text


def _formal_items(items: Iterable[object], *, empty: str) -> str:
    cleaned = [normalize_legal_text(item, ensure_period=True) for item in items]
    cleaned = [item for item in cleaned if item]
    if not cleaned:
        return normalize_legal_text(empty, ensure_period=True)
    return "\n".join(f"（{CHINESE_NUMERALS[index]}）{item}" for index, item in enumerate(cleaned[:10]))


def _formal_analyses(items: Sequence[Mapping[str, object]]) -> str:
    rendered: list[str] = []
    for index, item in enumerate(items[:10]):
        title = normalize_legal_text(item.get("title") or f"争议焦点{index + 1}")
        body = normalize_legal_text(item.get("analysis"), ensure_period=True)
        rendered.append(f"（{CHINESE_NUMERALS[index]}）关于{title}\n{body or '尚待律师补充分析。'}")
    return "\n\n".join(rendered) or "尚无经律师确认的逐项法律分析。"


def build_formal_legal_opinion(
    *,
    case_title: str,
    claimant: str,
    respondent: str,
    case_summary: str,
    facts: Sequence[str],
    issues: Sequence[Mapping[str, object]],
    legal_basis: Sequence[str],
    analyses: Sequence[Mapping[str, object]],
    risk_summary: str,
    recommendations: Sequence[str],
) -> str:
    """Render plain-text work product with no Markdown or decorative symbols."""

    title = normalize_legal_text(case_title) or "相关法律事项"
    claimant_text = normalize_legal_text(claimant) or "待核实"
    respondent_text = normalize_legal_text(respondent) or "待核实"
    summary = normalize_legal_text(case_summary, ensure_period=True) or "案件基本情况以已确认材料为准。"
    issue_items = []
    for item in issues:
        issue_title = normalize_legal_text(item.get("title") or "待核实争点")
        description = normalize_legal_text(item.get("description"), ensure_period=True)
        issue_items.append(f"{issue_title}。{description}" if description else issue_title)

    sections = [
        f"关于{title}的法律意见书",
        "",
        "致：委托人",
        "",
        "本意见书根据现有案件材料、已确认事实及已核验法律依据形成，供承办律师审阅、修改并签发。",
        "",
        "一、声明与依据",
        "本意见书以系统中已确认的材料版本、事实版本、争议焦点和法律研究结果为基础。对尚未核验的事实、证据及法律来源，不作为确定结论的依据。",
        "",
        "二、案件基本情况",
        f"委托方或申请人：{claimant_text}。",
        f"相对方或被申请人：{respondent_text}。",
        summary,
        "",
        "三、已确认事实",
        _formal_items(facts, empty="尚无已确认事实，需由承办律师补充核验。"),
        "",
        "四、争议焦点",
        _formal_items(issue_items, empty="争议焦点尚待承办律师确认。"),
        "",
        "五、法律依据",
        _formal_items(legal_basis, empty="法律依据以已采用并经核验的法律研究来源为准。"),
        "",
        "六、法律分析",
        _formal_analyses(analyses),
        "",
        "七、风险提示",
        normalize_legal_text(risk_summary, ensure_period=True),
        "",
        "八、结论与建议",
        _formal_items(recommendations, empty="请结合证据核验结果和最新裁审口径确定后续方案。"),
        "",
        "九、保留事项",
        "本意见书仅针对当前材料所反映的法律事项出具。若案件事实、证据状态、法律规范或裁审口径发生变化，相关结论应当重新评估。",
        "",
        "以上意见，谨供审阅。",
        "",
        "承办律师：待填写",
        "律师事务所：待填写",
        "出具日期：待填写",
    ]
    return normalize_legal_text("\n".join(sections))


def inspect_legal_opinion(value: str) -> LegalOpinionQuality:
    issues: list[str] = []
    markdown_clean = not bool(
        re.search(r"(^|\n)\s*#{1,6}\s|\*\*|__|```|`|(^|\n)\s*[-*•]\s+", value)
    )
    punctuation_clean = not bool(re.search(r"[。！？；：，、]{2,}|\.{2,}", value))
    sections_complete = all(title in value for title in REQUIRED_SECTION_TITLES)
    placeholders_present = all(label in value for label in ("承办律师：", "律师事务所：", "出具日期："))
    if not markdown_clean:
        issues.append("仍含 Markdown 或项目符号")
    if not punctuation_clean:
        issues.append("存在重复或冲突标点")
    if not sections_complete:
        issues.append("正式意见书章节不完整")
    if not placeholders_present:
        issues.append("缺少签发信息栏")
    score = max(0, 100 - 25 * len(issues))
    return LegalOpinionQuality(
        score=score,
        issues=tuple(issues),
        checks={
            "markdown_clean": markdown_clean,
            "punctuation_clean": punctuation_clean,
            "sections_complete": sections_complete,
            "signature_fields_present": placeholders_present,
        },
    )


# ── P03-W14（A1220）：generate_legal_report 已核输入筛选（纯 JSON；来源登记见
# plugins/dsh-engine/PROVENANCE.md 本包节与同目录 SOURCE.md；按集中令，改过的
# 原文件不加文件头来源声明）──
# 原 legal-reasoning main.py:2046 generate_legal_report 的已核输入筛选语义（facts 已确认、
# issues 人工确认/分析中/已完成、analyses 已接受/已修改）改写为纯 JSON：非 Mapping
# 裸字符串视为调用方已标定输入；Mapping 须显式 confirmed=true 或 status 属
# CONFIRMED_STATUS_VALUES，否则不纳入正文并在 gaps 明示缺口（不冒充已核）。

CONFIRMED_STATUS_VALUES = frozenset({
    "confirmed", "已确认", "人工确认", "已接受", "已修改", "approved", "verified",
})

GAP_LABELS = {
    "unconfirmed_fact": "未确认事实",
    "unconfirmed_legal_basis": "未确认法源",
    "unconfirmed_issue": "未确认争点",
    "unconfirmed_analysis": "未确认分析",
    "unconfirmed_recommendation": "未确认建议",
    "unconfirmed_risk_summary": "未确认风险提示",
    "missing_legal_basis": "缺少已确认法源",
    "missing_issue_analysis": "缺少已确认的争点分析",
}


def _item_confirmed(item: object) -> bool:
    if isinstance(item, str):
        return True
    if isinstance(item, Mapping):
        flag = item.get("confirmed")
        if flag is True:
            return True
        if flag is False:
            return False
        status = str(item.get("status") or item.get("review_status") or "").strip()
        return status in CONFIRMED_STATUS_VALUES
    return False


def _item_text(item: object, *keys: str) -> str:
    if isinstance(item, str):
        return item.strip()
    if isinstance(item, Mapping):
        for key in keys:
            value = item.get(key)
            if isinstance(value, str) and value.strip():
                return value.strip()
    return ""


def _as_list(value: object) -> list[object]:
    return list(value) if isinstance(value, list) else []


def generate_legal_report(
    *,
    case_context: Mapping[str, object] | None = None,
    confirmed_inputs: Mapping[str, object] | None = None,
    template: Mapping[str, object] | None = None,
) -> dict[str, object]:
    """Render a structured legal report JSON from confirmed inputs only.

    Pure JSON input/output (no database, network or model gateway). Items that
    are not explicitly confirmed are excluded from confirmed sections and listed
    as named gaps in the draft; complete headings never imply legal verification.
    """
    context = case_context if isinstance(case_context, Mapping) else {}
    inputs = confirmed_inputs if isinstance(confirmed_inputs, Mapping) else {}
    tpl = template if isinstance(template, Mapping) else {}
    gaps: list[dict[str, object]] = []

    facts: list[str] = []
    for index, item in enumerate(_as_list(inputs.get("facts"))):
        text = _item_text(item, "text", "fact", "human_fact", "ai_fact")
        if not text:
            continue
        if _item_confirmed(item):
            facts.append(text)
        else:
            gaps.append({"kind": "unconfirmed_fact", "index": index, "text": text[:160],
                         "reason": "未确认事实未纳入已确认部分"})

    global_basis: list[str] = []
    for index, item in enumerate(_as_list(inputs.get("legal_basis"))):
        text = _item_text(item, "text", "citation", "title")
        if not text:
            continue
        if _item_confirmed(item):
            global_basis.append(text)
        else:
            gaps.append({"kind": "unconfirmed_legal_basis", "index": index, "text": text[:160],
                         "reason": "未确认法源未纳入已确认部分"})

    issues: list[dict[str, object]] = []
    for index, item in enumerate(_as_list(inputs.get("issues"))):
        title = _item_text(item, "title", "name")
        if not title:
            continue
        if not _item_confirmed(item):
            gaps.append({"kind": "unconfirmed_issue", "index": index, "issue": title,
                         "reason": "未确认争点未纳入已确认部分"})
            continue
        description = _item_text(item, "description", "summary")
        local_raw = _as_list(item.get("legal_basis")) if isinstance(item, Mapping) else []
        local_basis: list[str] = []
        for basis_index, basis_item in enumerate(local_raw):
            basis_text = _item_text(basis_item, "text", "citation", "title")
            if basis_text and _item_confirmed(basis_item):
                local_basis.append(basis_text)
            elif basis_text:
                gaps.append({"kind": "unconfirmed_legal_basis", "issue": title, "index": basis_index,
                             "text": basis_text[:160], "reason": "法源未确认，未纳入已确认部分"})
        resolved_basis = local_basis if local_raw else list(global_basis)
        issues.append({"title": title, "description": description, "legal_basis": resolved_basis})

    analyses: list[dict[str, str]] = []
    for index, item in enumerate(_as_list(inputs.get("analyses"))):
        title = _item_text(item, "title", "issue", "name") or f"争议焦点{index + 1}"
        body = _item_text(item, "analysis", "text")
        if not body:
            continue
        if _item_confirmed(item):
            analyses.append({"title": title, "analysis": body})
        else:
            gaps.append({"kind": "unconfirmed_analysis", "index": index, "issue": title,
                         "reason": "未确认分析未纳入已确认部分"})

    confirmed_titles = {analysis["title"] for analysis in analyses}
    for issue in issues:
        title = str(issue["title"])
        if not issue["legal_basis"]:
            gaps.append({"kind": "missing_legal_basis", "issue": title, "reason": "缺少已确认法源"})
        if title not in confirmed_titles:
            gaps.append({"kind": "missing_issue_analysis", "issue": title, "reason": "缺少已确认的争点分析"})

    recommendations: list[str] = []
    for index, item in enumerate(_as_list(inputs.get("recommendations"))):
        text = _item_text(item, "text", "recommendation")
        if not text:
            continue
        if _item_confirmed(item):
            recommendations.append(text)
        else:
            gaps.append({"kind": "unconfirmed_recommendation", "index": index, "text": text[:160],
                         "reason": "未确认建议未纳入已确认部分"})

    risk_raw = inputs.get("risk_summary")
    if isinstance(risk_raw, str):
        risk_summary = risk_raw
    elif isinstance(risk_raw, Mapping) and _item_confirmed(risk_raw):
        risk_summary = _item_text(risk_raw, "text", "summary")
    else:
        risk_summary = ""
        if risk_raw not in (None, ""):
            gaps.append({"kind": "unconfirmed_risk_summary", "reason": "未确认风险提示未纳入已确认部分"})

    case_title = _item_text(tpl, "case_title") or _item_text(context, "case_title", "title") \
        or _item_text(context, "caseId")
    claimant = _item_text(tpl, "claimant") or _item_text(context, "claimant")
    respondent = _item_text(tpl, "respondent") or _item_text(context, "respondent")
    case_summary = _item_text(tpl, "case_summary") or _item_text(context, "case_summary")

    basis_list: list[str] = []
    for title in global_basis:
        if title not in basis_list:
            basis_list.append(title)
    for issue in issues:
        for title in issue["legal_basis"]:
            if title not in basis_list:
                basis_list.append(title)

    content = build_formal_legal_opinion(
        case_title=case_title,
        claimant=claimant,
        respondent=respondent,
        case_summary=case_summary,
        facts=facts,
        issues=[{"title": issue["title"], "description": issue["description"]} for issue in issues],
        legal_basis=basis_list,
        analyses=analyses,
        risk_summary=risk_summary,
        recommendations=recommendations,
    )
    notes = [
        "组稿说明：本报告仅按已确认输入组稿；章节标题齐全不等于法律依据或结论已经核验，法律依据与结论仍须承办律师核验。",
    ]
    if gaps:
        notes.append("附：缺口清单（未纳入已确认部分，不冒充已核）")
        for number, gap in enumerate(gaps, 1):
            label = GAP_LABELS.get(str(gap.get("kind")), str(gap.get("kind")))
            subject = str(gap.get("issue") or gap.get("text") or gap.get("title") or "")
            notes.append(f"（{number}）{label}：{subject}。" if subject else f"（{number}）{label}。")
    appendix = "\n".join(normalize_legal_text(line) for line in notes if line)
    content = content + "\n\n" + appendix
    quality = inspect_legal_opinion(content)
    return {
        "case_title": normalize_legal_text(case_title) or "相关法律事项",
        "content": content,
        "confirmed": {
            "facts": facts,
            "issues": issues,
            "legal_basis": basis_list,
            "analyses": analyses,
            "recommendations": recommendations,
        },
        "gaps": gaps,
        "legal_verified": False,
        "verification_note": "章节标题齐全不等于法律已核；法律依据与结论须承办律师核验。",
        "quality": {"score": quality.score, "issues": list(quality.issues), "checks": dict(quality.checks)},
    }
