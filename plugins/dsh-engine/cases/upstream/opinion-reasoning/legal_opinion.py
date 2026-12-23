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
# 原 upstream-reasoning main.py:2046 generate_legal_report 的已核输入筛选语义（facts 已确认、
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
        "quality": {
            "score": quality.score,
            "issues": list(quality.issues),
            "checks": dict(quality.checks),
            # P02-W58：原 score 仅为排版/结构分，不冒称法律质量；法源缺口单列，不吞。
            "score_kind": "formatting_only",
            "legal_source_issues": [
                dict(gap) for gap in gaps
                if str(gap.get("kind")) in ("missing_legal_basis", "unconfirmed_legal_basis")
            ],
            "note": "质量分仅为排版/结构分，不代表法律结论已核；法源缺口单列 legal_source_issues，不吞。",
        },
    }


# ── P02-W58（R006）：阅卷报告组稿/排版检查（同一 upstream 原件族；供 analysis-worker
# compose_opinion 与 case-analysis.persistDraft 调用；来源登记见 PROVENANCE.md 本包节
# 与同目录 SOURCE.md）──
# 事实 / 主张 / 争议 / 待核分列；缺日期、冲突金额、无原文法条一律留待核，不代填、不编造；
# 质量分只标排版/结构分（score_kind='formatting_only'），法源/金额/日期缺口单列
# legal_source_issues，不吞成 100 分。

REVIEW_SECTION_TITLES = (
    "一、阅卷范围与材料来源",
    "二、已确认事实",
    "三、各方主张",
    "四、争议焦点",
    "五、待核事项",
    "六、初步意见",
)

LEGAL_CITATION_RE = re.compile(r"《[^》]{1,80}》[^。；\n]{0,24}第[一二三四五六七八九十百千零〇两\d]+条")
AMOUNT_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(万元|元)")
DATE_RE = re.compile(r"\d{4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*日)?|\d{4}[-/]\d{1,2}(?:[-/]\d{1,2})?")
MISSING_DATE_WORDS = re.compile(r"日期不明|日期缺失|缺日期|日期待核|未注明日期|无日期|不详")


def _review_text(item: object, *keys: str) -> str:
    if isinstance(item, str):
        return normalize_legal_text(item)
    if isinstance(item, Mapping):
        for key in keys:
            value = item.get(key)
            if isinstance(value, str) and value.strip():
                return normalize_legal_text(value)
    return ""


def _review_raw(item: object, *keys: str) -> str:
    if isinstance(item, str):
        return item
    if isinstance(item, Mapping):
        for key in keys:
            value = item.get(key)
            if isinstance(value, str) and value.strip():
                return value
    return ""


def _review_has_date(item: object, text: str) -> bool:
    if isinstance(item, Mapping) and str(item.get("date") or "").strip():
        return True
    return bool(DATE_RE.search(text or ""))


def _review_amounts(item: object) -> list[tuple[str, float]]:
    chunks = []
    if isinstance(item, str):
        chunks.append(item)
    elif isinstance(item, Mapping):
        for key in ("text", "fact", "content", "statement", "claim", "summary", "amount"):
            value = item.get(key)
            if value is not None:
                chunks.append(str(value))
    found: list[tuple[str, float]] = []
    for chunk in chunks:
        for match in AMOUNT_RE.finditer(chunk):
            value = float(match.group(1)) * (10000 if match.group(2) == "万元" else 1)
            found.append((match.group(0), value))
    return found


def detect_review_pending_checks(
    *,
    facts: Sequence[object] = (),
    claims: Sequence[object] = (),
    disputes: Sequence[object] = (),
    legal_basis: Sequence[object] = (),
    analyses: Sequence[object] = (),
    extra_pending: Sequence[object] = (),
) -> list[dict[str, object]]:
    """确定性检测缺日期 / 冲突金额 / 无原文法条；全部留待核，不补造。"""

    pending: list[dict[str, object]] = []
    for index, item in enumerate(facts):
        text = _review_text(item, "text", "fact", "content", "summary")
        explicit_missing = isinstance(item, Mapping) and (
            item.get("missing_date") is True
            or item.get("dateMissing") is True
            or ("date" in item and not str(item.get("date") or "").strip())
        )
        if explicit_missing or MISSING_DATE_WORDS.search(text or ""):
            pending.append({
                "kind": "missing_date",
                "index": index,
                "text": (text or str(item))[:160],
                "note": "日期缺失，留待核，不代填",
            })

    # 金额冲突：同一 subject/issue/title 下出现两个以上不同金额；未标 subject 的归 general 组。
    amount_groups: dict[str, list[tuple[str, float]]] = {}
    for collection in (facts, claims):
        for index, item in enumerate(collection):
            amounts = _review_amounts(item)
            if isinstance(item, Mapping):
                flag = item.get("amountConflict") is True or item.get("conflicting_amount") is True
                raw_conflicts = item.get("conflictingAmounts")
                if flag or isinstance(raw_conflicts, (list, tuple)) and len({str(v) for v in raw_conflicts}) > 1:
                    pending.append({
                        "kind": "conflicting_amount",
                        "subject": str(item.get("subject") or item.get("issue") or item.get("title") or "").strip(),
                        "amounts": [str(v) for v in raw_conflicts] if isinstance(raw_conflicts, (list, tuple)) else [display for display, _ in amounts],
                        "note": "金额冲突，留待核，不自行取舍",
                    })
                    continue
            if not amounts:
                continue
            subject = ""
            if isinstance(item, Mapping):
                subject = str(item.get("subject") or item.get("issue") or item.get("title") or item.get("key") or "").strip()
            key = subject or "general"
            amount_groups.setdefault(key, []).extend(amounts)
    for key, entries in amount_groups.items():
        distinct: list[tuple[str, float]] = []
        for display, value in entries:
            if all(abs(value - seen[1]) > 1e-6 for seen in distinct):
                distinct.append((display, value))
        if len(distinct) > 1:
            pending.append({
                "kind": "conflicting_amount",
                "subject": "" if key == "general" else key,
                "amounts": [display for display, _ in distinct],
                "note": "金额冲突，留待核，不自行取舍",
            })

    sourced_basis: list[str] = []
    cited_pending: set[str] = set()
    for item in legal_basis:
        text = _review_text(item, "text", "citation", "title", "provision")
        source = _review_text(item, "source", "source_text", "origin", "reference")
        verified = not (isinstance(item, Mapping) and (
            item.get("source_verified") is False or item.get("verified") is False
        ))
        if not text:
            continue
        if source and verified:
            sourced_basis.append(text)
        else:
            cited_pending.add(text)
            pending.append({
                "kind": "no_source_legal_basis",
                "citation": text[:160],
                "note": "无法条原文/来源，留待核",
            })

    # 正文中出现的《…》第…条若无已核原文/来源，一律留待核（原 inspect 只查排版会漏掉）。
    texts: list[str] = []
    for collection in (facts, claims, disputes):
        for item in collection:
            texts.append(_review_raw(item, "text", "fact", "content", "statement", "claim", "title", "description", "summary"))
    for item in analyses:
        texts.append(_review_raw(item, "analysis", "text", "description"))
    for text in texts:
        if not text:
            continue
        for match in LEGAL_CITATION_RE.finditer(text):
            citation = match.group(0).strip()
            if any(citation in basis or basis in citation for basis in sourced_basis):
                continue
            if citation in cited_pending:
                continue
            cited_pending.add(citation)
            pending.append({
                "kind": "no_source_legal_basis",
                "citation": citation[:160],
                "note": "正文引用法条但无已核原文/来源，留待核",
            })

    for item in extra_pending:
        if isinstance(item, Mapping):
            entry = dict(item)
            entry.setdefault("kind", "pending")
            entry.setdefault("note", "待核")
            pending.append(entry)
        elif str(item or "").strip():
            pending.append({"kind": "pending", "text": str(item).strip()[:160], "note": "待核"})
    return pending


def _review_items(items: Sequence[object], *, empty: str, mark_indices: set[int] | None = None) -> str:
    rendered: list[str] = []
    mark_indices = mark_indices or set()
    for index, item in enumerate(list(items)[:20]):
        text = _review_text(item, "text", "fact", "content", "statement", "claim", "description", "summary", "title")
        if not text:
            continue
        extras: list[str] = []
        if isinstance(item, Mapping):
            date = str(item.get("date") or "").strip()
            if date:
                extras.append(f"日期：{normalize_legal_text(date)}")
            elif index in mark_indices:
                extras.append("日期待核")
            amount = str(item.get("amount") or "").strip()
            if amount:
                extras.append(f"金额：{normalize_legal_text(amount)}")
            source = str(item.get("source") or "").strip()
            if source:
                extras.append(f"来源：{normalize_legal_text(source)}")
        marker = "【待核】" if index in mark_indices else ""
        suffix = f"（{'；'.join(extras)}）" if extras else ""
        rendered.append(f"（{CHINESE_NUMERALS[index]}）{marker}{text}{suffix}")
    if not rendered:
        return normalize_legal_text(empty, ensure_period=True)
    return "\n".join(rendered)


def build_case_review_draft(
    *,
    case_title: str,
    stage: str = "",
    scope: object = "",
    facts: Sequence[object] = (),
    claims: Sequence[object] = (),
    disputes: Sequence[object] = (),
    legal_basis: Sequence[object] = (),
    analyses: Sequence[object] = (),
    pending: Sequence[object] = (),
) -> dict[str, object]:
    """Render a plain-text 阅卷报告草稿: facts/claims/disputes/pending kept separate."""

    title = normalize_legal_text(case_title) or "相关案件"
    stage_text = normalize_legal_text(stage)
    if isinstance(scope, str):
        scope_text = normalize_legal_text(scope)
    elif isinstance(scope, (list, tuple)):
        scope_text = "；".join(normalize_legal_text(item, ensure_period=False) for item in scope if str(item or "").strip())
    else:
        scope_text = normalize_legal_text(str(scope or ""))

    facts_list = list(facts or [])
    claims_list = list(claims or [])
    disputes_list = list(disputes or [])
    basis_list = list(legal_basis or [])
    analyses_list = list(analyses or [])
    pending_items = detect_review_pending_checks(
        facts=facts_list, claims=claims_list, disputes=disputes_list,
        legal_basis=basis_list, analyses=analyses_list, extra_pending=pending,
    )

    missing_date_indices = {
        int(item["index"]) for item in pending_items
        if item.get("kind") == "missing_date" and isinstance(item.get("index"), int)
    }

    sources: list[str] = []
    for collection in (facts_list, claims_list, basis_list):
        for item in collection:
            if not isinstance(item, Mapping):
                continue
            source = str(item.get("source") or item.get("source_text") or "").strip()
            if source and source not in sources:
                sources.append(normalize_legal_text(source))
    if scope_text:
        scope_line = scope_text
    else:
        scope_line = "按本次所选已确认事实与材料范围组稿（未声称通读全卷）。"
    source_line = "；".join(sources) if sources else "材料来源以随附来源清单为准，未提供来源者留待核。"

    basis_lines: list[str] = []
    for index, item in enumerate(basis_list[:20]):
        text = _review_text(item, "text", "citation", "title", "provision")
        if not text:
            continue
        source = _review_text(item, "source", "source_text", "origin", "reference")
        verified = not (isinstance(item, Mapping) and (
            item.get("source_verified") is False or item.get("verified") is False
        ))
        if source and verified:
            basis_lines.append(f"（{CHINESE_NUMERALS[index]}）{text}（来源：{source}）")
        else:
            basis_lines.append(f"（{CHINESE_NUMERALS[index]}）【待核】{text}（无原文/来源，留待核）")
    if not basis_lines:
        basis_text = "尚未提供经核验的法条原文与来源，法源留待核。"
    else:
        basis_text = "\n".join(basis_lines)

    dispute_lines: list[str] = []
    for index, item in enumerate(disputes_list[:20]):
        dispute_title = _review_text(item, "title", "issue", "name") or f"争议焦点{index + 1}"
        description = _review_text(item, "description", "analysis", "text")
        dispute_lines.append(
            f"（{CHINESE_NUMERALS[index]}）{dispute_title}" + (f"：{description}" if description else "")
        )
    dispute_text = "\n".join(dispute_lines) if dispute_lines else "争议焦点尚待承办律师确认。"

    pending_lines: list[str] = []
    for number, item in enumerate(pending_items, 1):
        kind = str(item.get("kind") or "pending")
        if kind == "missing_date":
            pending_lines.append(f"（{number}）待核（日期缺失）：{item.get('text', '')}；不代填日期。")
        elif kind == "conflicting_amount":
            subject = str(item.get("subject") or "涉案金额")
            amounts = "、".join(str(value) for value in item.get("amounts", []))
            pending_lines.append(f"（{number}）待核（金额冲突）：{subject} 出现不同金额 {amounts}；不自行取舍。")
        elif kind == "no_source_legal_basis":
            pending_lines.append(f"（{number}）待核（无法条原文/来源）：{item.get('citation', '')}；不冒称已核法源。")
        else:
            pending_lines.append(f"（{number}）待核：{item.get('text') or item.get('issue') or item.get('message') or '事项待核'}。")
    pending_text = "\n".join(pending_lines) if pending_lines else "现无待核事项（仍须承办律师复核）。"

    analysis_lines: list[str] = []
    for index, item in enumerate(analyses_list[:20]):
        analysis_title = _review_text(item, "title", "issue", "name") or f"初步意见{index + 1}"
        body = _review_text(item, "analysis", "text", "description")
        source = _review_text(item, "source", "source_text", "origin", "reference") if isinstance(item, Mapping) else ""
        suffix = f"（来源：{source}）" if source else ""
        analysis_lines.append(f"（{CHINESE_NUMERALS[index]}）关于{analysis_title}：{body or '尚待律师补充，不编造结论。'}{suffix}")
    analysis_text = "\n".join(analysis_lines) if analysis_lines else "初步意见尚待承办律师补充，不编造结论。"

    sections = [
        f"关于{title}的阅卷报告",
        "",
        f"承办阶段：{stage_text or '待填写'}",
        "",
        "一、阅卷范围与材料来源",
        scope_line,
        f"来源：{source_line}",
        "",
        "二、已确认事实",
        _review_items(facts_list, empty="尚无已确认事实，需由承办律师补充核验。", mark_indices=missing_date_indices),
        "",
        "三、各方主张",
        _review_items(claims_list, empty="尚无已记录的主张，需由承办律师补充。"),
        "",
        "四、争议焦点",
        dispute_text,
        "",
        "五、待核事项",
        pending_text,
        "",
        "六、初步意见",
        analysis_text,
        "",
        "法律依据",
        basis_text,
        "",
        "本阅卷报告为可编辑组稿草稿：事实、主张、争议、待核分列；缺日期、冲突金额、无原文法条均留待核，不代填、不编造；排版质量分不代表法律结论已核，最终引用以原来源为准。",
    ]
    content = normalize_legal_text("\n".join(sections))
    quality = inspect_case_review_draft(content, pending=pending_items)
    return {
        "case_title": title,
        "stage": stage_text,
        "scope": scope_text,
        "content": content,
        "sections": {
            "facts": [_review_text(item, "text", "fact", "content", "summary") for item in facts_list],
            "claims": [_review_text(item, "text", "claim", "content", "statement", "summary") for item in claims_list],
            "disputes": [
                {"title": _review_text(item, "title", "issue", "name") or f"争议焦点{index + 1}",
                 "description": _review_text(item, "description", "analysis", "text")}
                for index, item in enumerate(disputes_list)
            ],
            "legal_basis": [
                {"text": _review_text(item, "text", "citation", "title", "provision"),
                 "source": _review_text(item, "source", "source_text", "origin", "reference")}
                for item in basis_list
            ],
            "analyses": [
                {"title": _review_text(item, "title", "issue", "name") or f"初步意见{index + 1}",
                 "analysis": _review_text(item, "analysis", "text", "description")}
                for index, item in enumerate(analyses_list)
            ],
            "pending": pending_items,
        },
        "pending": pending_items,
        "gaps": pending_items,
        "sources": sources,
        "legal_verified": False,
        "verification_note": "事实/主张/争议/待核分列；缺日期/冲突金额/无原文法条均留待核，不代填、不编造；质量分只标排版分，不冒法律结论。",
        "quality": quality,
    }


def inspect_case_review_draft(value: str, *, pending: Sequence[Mapping[str, object]] | None = None) -> dict[str, object]:
    """排版/结构检查 + 待核/法源缺口单列；明确标 score_kind='formatting_only'，不吞法源错误。"""

    issues: list[str] = []
    markdown_clean = not bool(
        re.search(r"(^|\n)\s*#{1,6}\s|\*\*|__|```|`|(^|\n)\s*[-*•]\s+", value)
    )
    punctuation_clean = not bool(re.search(r"[。！？；：，、]{2,}|\.{2,}", value))
    sections_complete = all(title in value for title in REVIEW_SECTION_TITLES)
    pending_marked = ("待核" in value) if pending else True
    if not markdown_clean:
        issues.append("仍含 Markdown 或项目符号")
    if not punctuation_clean:
        issues.append("存在重复或冲突标点")
    if not sections_complete:
        issues.append("阅卷报告章节不完整")
    if not pending_marked:
        issues.append("待核事项未在正文标明")
    legal_source_issues = [dict(item) for item in (pending or [])]
    score = max(0, 100 - 25 * len(issues))
    return {
        "score": score,
        "score_kind": "formatting_only",
        "issues": issues,
        "checks": {
            "markdown_clean": markdown_clean,
            "punctuation_clean": punctuation_clean,
            "sections_complete": sections_complete,
            "pending_marked": pending_marked,
        },
        "legal_source_issues": legal_source_issues,
        "legal_verified": False,
        "note": "质量分仅为排版/结构分，不含法律结论核验；法源/金额/日期缺口单列 legal_source_issues，不吞。",
    }
