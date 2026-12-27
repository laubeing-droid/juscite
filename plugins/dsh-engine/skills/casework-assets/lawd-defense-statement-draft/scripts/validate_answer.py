#!/usr/bin/env python3
"""答辩状交付门禁：五段结构 / 诉请逐项回应 / 法条引用格式 / 法院提交格式项。

退出码：0=通过；1=拦截；2=输入错误（含缺 --claims）。支持 md/txt/docx。
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import Any, List, Sequence, Set, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import (
    CITATION_RE,
    SUBHEAD_RE,
    _N,
    classify_bare_articles,
    cn_num_to_int,
    heading_like,
    norm,
    statute_citations,
    strip_markup,
)
from _common.validator_common import (
    InputError,
    is_separator_row,
    is_table_row,
    load_document_blocks,
)

CLAIM_REF_RE = re.compile(r"第(" + _N + r")项\s*(?:之)?\s*(?:诉讼请求|诉讼诉请|诉请|请求|主张)")
FACT_REASON_RE = re.compile(r"事实\s*[与和及]?\s*(?:答辩)?\s*理由")
RESPONSE_SECTION_RE = re.compile(
    r"事实\s*[与和及]?\s*(?:答辩)?\s*理由|答辩事项|逐项答辩|逐项回应|逐项意见|分项答辩|对诉讼请求的答辩|对诉请的答辩"
)
SECTION_END_RE = re.compile(
    r"综上所述|综上，|综上,|此\s*致|证据清单|答辩辅助提示|辅助提示|风险提示|程序提醒"
)
STANCE_RE = re.compile(r"无异议|有异议|异议|不认可|不予认可|予以认可|认可|确认|驳回|☑|☒|■|√")
COURT_PAT = r"[\u4e00-\u9fa5]{2,25}(?:人民法院|海事法院|知识产权法院|金融法院|法院)"
MIN_SUBSTANCE = 30


def ordinal_key(raw: str) -> Tuple[str, Any]:
    num = cn_num_to_int(raw)
    return ("num", num) if num is not None else ("str", raw.strip())


def response_sections(lines: Sequence[str]) -> List[Tuple[int, int]]:
    starts = [i for i, l in enumerate(lines) if RESPONSE_SECTION_RE.search(l) and not is_table_row(l) and heading_like(l)]
    if not starts:
        starts = [i for i, l in enumerate(lines) if RESPONSE_SECTION_RE.search(l) and not is_table_row(l)]
    spans: List[Tuple[int, int]] = []
    for pos, start in enumerate(starts):
        limit = starts[pos + 1] if pos + 1 < len(starts) else len(lines)
        end = next((i for i in range(start + 1, limit) if SECTION_END_RE.search(lines[i]) and heading_like(lines[i])), limit)
        if end > start:
            spans.append((start, end))
    return spans


def split_response_items(lines: Sequence[str]) -> List[Tuple[str, str]]:
    items: List[Tuple[str, str]] = []
    buf: List[str] = []
    kind = "prose"
    for line in lines:
        if is_separator_row(line):
            continue
        if is_table_row(line):
            if buf:
                items.append((kind, "\n".join(buf)))
                buf, kind = [], "prose"
            items.append(("table", line))
        elif SUBHEAD_RE.match(line.strip()) and heading_like(line):
            if buf:
                items.append((kind, "\n".join(buf)))
            buf, kind = [line], "head"
        elif line.strip():
            buf.append(line)
    if buf:
        items.append((kind, "\n".join(buf)))
    return items


def is_substantive(item: str) -> bool:
    return len(norm(item)) >= MIN_SUBSTANCE or bool(is_table_row(item) and STANCE_RE.search(item))


def pick_response_items(items: Sequence[Tuple[str, str]]) -> List[str]:
    solid = [(k, t) for k, t in items if is_substantive(t)]
    tables = [t for k, t in solid if k == "table"]
    heads = [t for k, t in solid if k == "head"]
    if len(tables) >= 2:
        return tables
    if len(heads) >= 2:
        return heads
    return [t for _, t in solid]


def count_defense_request_items(lines: Sequence[str]) -> int:
    start = next((i for i, l in enumerate(lines) if "答辩请求" in l), None)
    if start is None:
        return 0
    end = next(
        (i for i in range(start + 1, len(lines)) if (RESPONSE_SECTION_RE.search(lines[i]) or SECTION_END_RE.search(lines[i])) and heading_like(lines[i])),
        len(lines),
    )
    return sum(1 for l in lines[start + 1 : end] if SUBHEAD_RE.match(l.strip()))


def _check_structure_and_tail(
    blocks: Sequence[str], extras: Sequence[str], body: str, extras_offset: int,
    checks: List[str], warns: List[str], errors: List[str],
) -> Tuple[bool, bool, bool, List[re.Match]]:
    head_blocks = [b for b in blocks if b.strip()][:10]
    title_in_head = any("答辩状" in norm(b) for b in head_blocks)
    if title_in_head:
        checks.append("五段结构-首部/标题：文首找到“答辩状”标题")
    elif any("答辩状" in norm(b) for b in list(blocks) + list(extras)):
        errors.append("五段结构-首部/标题：“答辩状”未置于文首（仅出现在正文中）")
    else:
        errors.append("五段结构-首部/标题：全文未找到“答辩状”标题")

    if re.search(r"答辩请求|答辩之请求|请求事项", body):
        checks.append("五段结构-答辩请求：找到“答辩请求”")
    else:
        errors.append("五段结构-答辩请求：缺少“答辩请求”部分")

    m_fact = FACT_REASON_RE.search(body)
    if m_fact:
        checks.append("五段结构-事实与理由：找到“%s”" % norm(m_fact.group(0)))
    else:
        errors.append("五段结构-事实与理由：缺少“事实与理由/事实和理由”部分")

    citations = list(CITATION_RE.finditer(body))
    statutes = statute_citations(body)
    if re.search(r"法律依据|法律论证|法律适用|法律规定", body):
        checks.append("五段结构-法律依据（论证）：找到 法律依据/法律论证 表述")
    elif statutes:
        checks.append(f"五段结构-法律依据（论证）：无独立章节，但含 {len(statutes)} 处格式正确的《法律名》第X条论证引用")
    else:
        errors.append("五段结构-法律依据（论证）：缺少 法律依据/法律论证 章节，且无《法律名》第X条引用")

    has_court, has_sign = _check_tail(body, extras_offset, checks, warns, errors)
    return title_in_head, has_court, has_sign, citations


def _check_tail(
    body: str, extras_offset: int, checks: List[str], warns: List[str], errors: List[str]
) -> Tuple[bool, bool]:
    m_cizhi = re.search(r"此\s*致", body)
    court_anywhere = re.search(COURT_PAT, body)
    sign_anywhere = re.search(r"答辩人|具状人", body)
    cizhi_in_extras = bool(m_cizhi and m_cizhi.start() >= extras_offset)
    m_court, sign_after, court_name = None, None, ""
    if m_cizhi:
        m_court = re.search(r"此\s*致[\s\S]{0,100}?(" + COURT_PAT + r")", body)
        sign_after = re.search(r"答辩人|具状人", body[m_cizhi.end() :])
        if m_court:
            court_name = m_court.group(1)
        elif court_anywhere:
            m_court, court_name = court_anywhere, court_anywhere.group(0)
            warns.append(f"致送法院“{court_name}”与“此致”不相邻（可能分布在页眉/页脚/文本框或跨表格单元格），已按齐备计")
        if not sign_after and sign_anywhere and cizhi_in_extras:
            sign_after = sign_anywhere
            warns.append("“此致”来自页眉/页脚/文本框，落款先后无法判断，已按齐备计")
    if m_cizhi and m_court and sign_after:
        checks.append(f"五段结构-尾部：此致 + 致送法院“{court_name}” + 答辩人落款齐备")
    else:
        if not m_cizhi:
            errors.append("五段结构-尾部：缺少“此致”")
        elif not m_court:
            errors.append("五段结构-尾部：“此致”后未有致送法院（格式：此致 XX人民法院）")
        if not sign_after:
            errors.append("五段结构-尾部：致送法院后缺少答辩人落款（“答辩人：”/“具状人：”）")
    return bool(m_court), bool(sign_after)


def _check_responses(lines: Sequence[str], claims: int, checks: List[str], errors: List[str]) -> int:
    spans = response_sections(lines)
    best_items = 0
    best_ordinals: Set[Tuple[str, Any]] = set()
    details: List[str] = []
    for start, end in spans:
        items = split_response_items(lines[start + 1 : end])
        solid = pick_response_items(items)
        ordinals: Set[Tuple[str, Any]] = set()
        if solid:
            for it in solid + [lines[start]]:
                ordinals |= {ordinal_key(m.group(1)) for m in CLAIM_REF_RE.finditer(it)}
        details.append(f"“{strip_markup(lines[start])[:24]}”：实质回应条目 {len(solid)}/{len(items)}、诉请序数 {len(ordinals)}")
        best_items = max(best_items, len(solid))
        if len(ordinals) > len(best_ordinals):
            best_ordinals = ordinals
    responses = max(best_items, len(best_ordinals))
    detail = ("；".join(details) if details else "未定位到回应型章节") + (
        f"；参考：“答辩请求”章节编号条目 {count_defense_request_items(lines)} 条（不计入回应数）"
    )
    if not spans:
        errors.append("诉请逐项回应：未定位到“事实与理由/答辩事项/逐项答辩”等回应型章节，无法核验逐项回应，视为漏答风险")
    elif responses >= claims:
        checks.append(f"诉请逐项回应：{responses} 项 >= 原告诉请 {claims} 项（{detail}）")
    else:
        errors.append(
            f"诉请逐项回应不足：统计 {responses} 项 < 原告诉请 {claims} 项（{detail}）；"
            "注意仅统计回应型章节内“有实质内容”的条目，单纯“驳回第X项诉讼请求”之类无论证的模板条目不计数"
        )
    return responses


def _check_citations(body: str, citations: Sequence[re.Match], checks: List[str], errors: List[str]) -> None:
    non_statute, attributed, bare = classify_bare_articles(body, citations)
    if bare:
        for m in bare[:5]:
            ctx = body[max(0, m.start() - 15) : m.end() + 5].replace("\n", " ")
            errors.append(f"法条引用格式：条号缺少《法律名》 → …{ctx}…")
        if len(bare) > 5:
            errors.append(f"法条引用格式：共 {len(bare)} 处裸条号，仅列出前 5 处")
    elif citations or attributed or non_statute:
        parts = [f"{len(citations)} 处《法律名》+条号引用"]
        if attributed:
            parts.append(f"{len(attributed)} 处同句/近邻已归属法律名的条号")
        if non_statute:
            parts.append(f"{len(non_statute)} 处非法条条号（合同/章程等，不作要求）")
        checks.append("法条引用格式：" + "、".join(parts) + "，未见裸条号")
    else:
        checks.append("法条引用格式：全文无“第X条”引用（建议法律依据论证写明具体条号）")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="答辩状交付门禁：五段结构 / 诉请逐项回应（防漏项、防模板空壳） / 法条引用格式 / 法院提交格式项。支持 md/txt/docx。",
        epilog=(
            "--claims 取值口径：原告起诉状“诉讼请求”部分的实体诉请条数，即 Phase 2"
            "“逐项拆解原告诉讼请求”得到的诉请清单条数，不计“诉讼费用由被告负担”这类程序性请求。"
        ),
    )
    parser.add_argument("--file", "--doc", "--docx", "--md", dest="path", required=True, type=Path, help="答辩状文件路径（.md/.markdown/.txt/.docx）")
    parser.add_argument("--claims", type=int, default=None, help="【必填】原告诉讼请求条数，用于核对逐项回应数量 >= N")
    return parser


def main() -> int:
    args = build_parser().parse_args()
    if args.claims is None:
        print(
            "输入错误：缺少 --claims。\n  请按 SKILL.md 流程传入：--claims <原告起诉状“诉讼请求”部分的实体诉请条数>\n"
            "  例：python3 validate_answer.py --file 答辩状.md --claims 4",
            file=sys.stderr,
        )
        return 2
    if args.claims < 1:
        print("输入错误：--claims 必须 >= 1", file=sys.stderr)
        return 2
    try:
        blocks, extras = load_document_blocks(args.path, collapse_single=True)
    except InputError as exc:
        print(f"输入错误：{exc}", file=sys.stderr)
        return 2

    main_text = "\n".join(blocks)
    body = "\n".join(blocks + extras) if extras else main_text
    checks, warns, errors = [], [], []
    if extras:
        warns.append(f"已额外读取页眉/页脚/文本框中的 {len(extras)} 段文字参与校验")

    title_ok, court_ok, sign_ok, citations = _check_structure_and_tail(
        blocks, extras, body, len(main_text) if extras else len(body), checks, warns, errors
    )
    responses = _check_responses(body.splitlines(), args.claims, checks, errors)
    _check_citations(body, citations, checks, errors)
    for name, ok in (("标题（含“答辩状”）", title_ok), ("致送法院（此致 XX人民法院）", court_ok), ("答辩人落款", sign_ok)):
        (checks if ok else errors).append(f"法院提交格式项-{name}：{'齐备' if ok else '缺失'}")

    print(f"== 答辩状交付门禁：{args.path.name}（通过清单）==")
    for item in checks:
        print(f"- {item}")
    if warns:
        print("== 提示 ==")
        for item in warns:
            print(f"- {item}")
    if errors:
        print("== 拦截清单 ==", file=sys.stderr)
        for item in errors:
            print(f"- {item}", file=sys.stderr)
        print(f"校验不通过：共拦截 {len(errors)} 项", file=sys.stderr)
        return 1
    print(f"校验通过：{args.path.name} 五段结构齐备；诉请逐项回应 {responses} 项 >= {args.claims} 项；法条引用与法院提交格式项均合格")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
