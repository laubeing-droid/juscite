"""Domain validation checks for validate_pleading_brief.py."""

from __future__ import annotations

import difflib
import re
from typing import Any, List, Optional, Sequence, Set, Tuple

from _common.legal_patterns import (
    CITATION_RE,
    NUM_CHARS,
    classify_bare_articles,
    cn_num_to_int,
    heading_like,
    norm,
    statute_citations,
    strip_markup,
)
from _common.validator_common import is_separator_row, is_table_row, table_cells
from pleading_brief_doc import (
    BRIEF_FACT_SECTION_RE,
    BRIEF_LAW_SECTION_RE,
    BRIEF_SUBHEAD_RE,
    BRIEF_TITLE_RE,
    CLOSING_REQUEST_RE,
    DISCLAIMER_A_RE,
    DISCLAIMER_B_RE,
    EVIDENCE_NO_RE,
    EVIDENCE_REF_RE,
    FACT_CHAPTER_RE,
    FACT_EXEMPT_MARK_RE,
    FACT_EXEMPT_SECTION_RE,
    GAP_LEVEL_RE,
    GAP_TITLE_RE,
    INSTITUTION_ARBI_RE,
    INSTITUTION_COURT_RE,
    MATRIX_COL_GROUPS,
    MIN_BRIEF_LEN,
    MIN_BRIEF_NEW_LEN,
    MIN_BRIEF_SECTION_HIT,
    MIN_FACT_LEN,
    MIN_FOCUS_LEN,
    OUTLINE_TITLE_RE,
    PENDING_MARK_RE,
    REVIEW_NOTE_RE,
    ROLE_DECL_RE,
    SALUTATION_ANY_RE,
    SALUTATION_ARBI_RE,
    SALUTATION_COURT_RE,
    SIGN_AGENT_RE,
    SIGN_DATE_RE,
    SIGN_FIRM_RE,
    STAGE_RE,
    TOP_HEAD_RE,
    UNANCHORED_MIN,
    UNANCHORED_RATIO,
    Doc,
    chapter_spans,
    focus_items,
    is_placeholder,
    read_tables,
)

__all__ = [
    "Doc",
    "check_routing",
    "check_dual_output",
    "check_brief_substance",
    "check_focus_matrix",
    "check_evidence_anchor",
    "check_citation_format",
    "check_incomplete_delivery",
]


def _declared_institution(doc: Doc) -> Optional[str]:
    for line in doc.head:
        flat = re.sub(r"[*#>`\s]", "", line)
        if not re.search(r"(?:场景|机构|审理机构|institution)[：:]", flat):
            continue
        val = re.split(r"[：:]", flat, maxsplit=1)[-1]
        court, arbi = bool(re.search(r"法院|court", val)), bool(re.search(r"仲裁|arbitration", val))
        if court != arbi:
            return "court" if court else "arbitration"
    return None


def check_routing(docs: Sequence[Doc], strict: bool, checks: List[str], warns: List[str], errors: List[str]) -> None:
    for doc in docs:
        court, arbi = bool(INSTITUTION_COURT_RE.search(doc.text)), bool(INSTITUTION_ARBI_RE.search(doc.text))
        stage, role = STAGE_RE.search(doc.text), ROLE_DECL_RE.search(doc.text)
        missing = [
            lbl for ok, lbl in (
                (court or arbi, "审理机构（人民法院/仲裁委员会）"),
                (bool(stage), "审级（一审/二审/再审/仲裁）"),
                (bool(role), "我方地位（原告/被告/上诉人/被上诉人/申请人/被申请人）"),
            ) if not ok
        ]
        if missing:
            (errors if strict else warns).append(f"场景路由（{doc.label}）：首部未体现 {'、'.join(missing)}；SKILL.md:26/:36 要求三个维度写入提纲首部与正式稿首部")
        else:
            inst = "法院" if court and not arbi else ("仲裁" if arbi and not court else "法院+仲裁均出现")
            checks.append(f"场景路由（{doc.label}）：机构={inst}、审级=「{norm(stage.group(0))}」、我方地位可识别")  # type: ignore[union-attr]
        mc, ma = SALUTATION_COURT_RE.search(doc.text), SALUTATION_ARBI_RE.search(doc.text)
        declared = _declared_institution(doc)
        if mc and ma:
            errors.append(f"称谓混用（{doc.label}）：同时出现「{mc.group(0)}」与「{ma.group(0)}」，违反 SKILL.md:47 称谓强制规则")
        elif declared == "court" and ma:
            errors.append(f"称谓混用（{doc.label}）：首部场景标签声明为法院审理，正文却使用仲裁称谓「{ma.group(0)}」，违反 SKILL.md:47 称谓强制规则")
        elif declared == "arbitration" and mc:
            errors.append(f"称谓混用（{doc.label}）：首部场景标签声明为仲裁，正文却使用法庭称谓「{mc.group(0)}」，违反 SKILL.md:47 称谓强制规则")
        elif court and arbi and declared is None:
            warns.append(f"称谓提示（{doc.label}）：正文同时出现法院与仲裁机构表述，且首部无场景标签，请人工确认称谓一致（SKILL.md:47）")


def _check_brief_alignment(outline: Doc, brief: Doc, checks: List[str], warns: List[str], errors: List[str]) -> None:
    o_items, b_items = focus_items(outline), focus_items(brief)
    if o_items:
        if not b_items:
            errors.append(f"双输出-争点对应：正式稿未识别到争议焦点分节（提纲有 {len(o_items)} 个争点），违反 :197/:205「Word 正文在提纲基础上扩写，争点顺序一致」")
        elif len(b_items) < len(o_items):
            titles = "；".join(strip_markup(t)[:20] for t, _ in o_items)
            errors.append(f"双输出-争点对应：正式稿争点节 {len(b_items)} 个 < 提纲争点 {len(o_items)} 个，疑漏写争点（提纲争点：{titles}）")
        else:
            checks.append(f"双输出-争点对应：提纲 {len(o_items)} 个争点 / 正式稿 {len(b_items)} 个争点节，无漏项")
            if len(b_items) > len(o_items):
                warns.append("双输出-争点对应：正式稿争点节多于提纲，请确认是否为提纲未同步")
    for doc in (outline, brief):
        if CLOSING_REQUEST_RE.search(doc.text):
            checks.append(f"结尾请求（{doc.label}）：找到「综上所述/恳请…」类请求事项")
        else:
            errors.append(f"结尾请求（{doc.label}）：缺少结尾请求事项（:149/:131 结尾请求须与诉请/上诉请求/仲裁请求对齐）")
    for name, ok in (
        ("法庭/仲裁庭称谓语（尊敬的审判长…/尊敬的仲裁庭…）", bool(SALUTATION_ANY_RE.search(brief.text))),
        ("落款-代理人", bool(SIGN_AGENT_RE.search(brief.text))),
        ("落款-律师事务所", bool(SIGN_FIRM_RE.search(brief.text))),
        ("落款-日期", bool(SIGN_DATE_RE.search(brief.text))),
    ):
        (checks if ok else errors).append(f"正式稿提交格式项-{name}：{'齐备' if ok else '缺失（见 references/pleading-brief-template.md 通用首部与落款）'}")


def check_dual_output(outline: Doc, brief: Optional[Doc], outline_only: bool, checks: List[str], warns: List[str], errors: List[str]) -> None:
    head = norm("\n".join(outline.head))
    if OUTLINE_TITLE_RE.search(head) and BRIEF_TITLE_RE.search(head):
        checks.append("双输出-提纲身份：文首标题含「代理词」+「提纲」")
    elif OUTLINE_TITLE_RE.search(norm(outline.text)) and BRIEF_TITLE_RE.search(norm(outline.text)):
        warns.append("双输出-提纲身份：文首未见「代理词提纲」标题（仅在正文中出现），已按齐备计")
    else:
        errors.append(f"双输出-提纲身份：{outline.name} 文首缺少「《XX案》代理词提纲」类标题（:143 要求先产出 Markdown 提纲版）")
    if brief is not None:
        if BRIEF_TITLE_RE.search(norm("\n".join(brief.head))):
            checks.append("双输出-Word 正式稿：文首标题含「代理词/代理意见」")
        else:
            errors.append(f"双输出-Word 正式稿：{brief.name} 文首缺少「代理词/仲裁代理意见」标题")
    elif outline_only:
        warns.append("双输出-Word 正式稿：未传 --brief（--outline-only：SKILL.md:116 上游仅要结构化内容），跳过 Word 对应关系校验")
    for doc in [d for d in (outline, brief) if d is not None]:
        if DISCLAIMER_A_RE.search(doc.text) and DISCLAIMER_B_RE.search(doc.text):
            checks.append(f"文首免责声明（{doc.label}）：齐备")
        else:
            errors.append(f"文首免责声明（{doc.label}）：缺失或不完整，SKILL.md:239 要求 Word 与 Markdown 均含「辅助生成 + 须经承办律师审核」表述")
    if brief is None:
        if CLOSING_REQUEST_RE.search(outline.text):
            checks.append("结尾请求（提纲）：找到「综上所述/恳请…」类请求事项")
        else:
            errors.append("结尾请求（提纲）：缺少结尾请求事项（:149/:131 提纲亦须含与诉请/上诉请求/仲裁请求对齐的结尾请求）")
        return
    _check_brief_alignment(outline, brief, checks, warns, errors)


def check_brief_substance(outline: Doc, brief: Doc, checks: List[str], warns: List[str], errors: List[str]) -> None:
    o_norm, b_norm = norm(outline.text), norm(brief.text)
    if not b_norm:
        errors.append(f"双输出-正式稿为空：{brief.name} 未读到任何正文文字")
        return
    if brief.path == outline.path or b_norm == o_norm:
        errors.append(f"双输出-正式稿与提纲相同：--brief（{brief.name}）与 --outline（{outline.name}）为同一文件或内容逐字相同，禁止把提纲当正式稿二次提交")
        return
    matched = sum(b.size for b in difflib.SequenceMatcher(None, o_norm, b_norm, autojunk=False).get_matching_blocks()) if o_norm else 0
    new_len = len(b_norm) - matched
    hits = (
        int(bool(BRIEF_FACT_SECTION_RE.search(brief.text)))
        + int(bool(BRIEF_LAW_SECTION_RE.search(brief.text) or statute_citations(brief.text)))
        + int(bool(CLOSING_REQUEST_RE.search(brief.text)))
    )
    problems = []
    if len(b_norm) < MIN_BRIEF_LEN:
        problems.append(f"正文去空白后仅 {len(b_norm)} 字 < 阈值 {MIN_BRIEF_LEN} 字")
    if new_len < MIN_BRIEF_NEW_LEN:
        problems.append(f"提纲之外的新正文仅 {new_len} 字 < 阈值 {MIN_BRIEF_NEW_LEN} 字（与提纲重复 {len(b_norm) - new_len} 字），疑似复制提纲冒充正式稿")
    if not SALUTATION_ANY_RE.search(brief.text):
        problems.append("缺法庭/仲裁庭称谓语（尊敬的审判长/审判员/仲裁庭…）")
    if hits < MIN_BRIEF_SECTION_HIT:
        problems.append(f"实质小节不足（{hits}/3 命中：事实与理由/法律依据/综上请求）")
    if problems:
        errors.append(f"双输出-正式稿非实质正文（{brief.name}）：{'；'.join(problems)}；正式稿须为提纲之外扩写的完整代理词正文（SKILL.md:158/:197）")
    else:
        checks.append(f"双输出-正式稿实质正文（{brief.name}）：正文 {len(b_norm)} 字、提纲之外新正文 {new_len} 字、称谓与实质小节齐备")


def _scan_matrix_tables(docs: Sequence[Doc]) -> Optional[Tuple[str, List[str], int, int]]:
    best: Optional[Tuple[str, List[str], int, int]] = None
    for doc in docs:
        for table in read_tables(doc.lines):
            matched = next(
                ((hit, ridx) for ridx, row in enumerate(table[:2])
                 for hit in [[n for n, p in MATRIX_COL_GROUPS if p.search(" ".join(row))]]
                 if {"争点", "证据", "法律"}.issubset(set(hit)) and len(hit) >= 4),
                None,
            )
            if not matched:
                continue
            hit, hidx = matched
            header, rows = table[hidx], [r for r in table[hidx + 1 :] if any(c.strip() for c in r)]
            solid = 0
            for row in rows:
                cells = {}
                for pos, title in enumerate(header):
                    for name, pat in MATRIX_COL_GROUPS:
                        if pat.search(title) and name not in cells:
                            cells[name] = row[pos] if pos < len(row) else ""
                if all(not is_placeholder(cells.get(k, "")) for k in ("证据", "法律", "争点")):
                    solid += 1
            if best is None or solid > best[3]:
                best = (doc.label, hit, len(rows), solid)
    return best


def check_focus_matrix(docs: Sequence[Doc], strict: bool, checks: List[str], warns: List[str], errors: List[str]) -> None:
    mhit = _scan_matrix_tables(docs)
    if mhit and mhit[3] >= 1:
        checks.append(f"争点矩阵-三联表（{mhit[0]}）：列组命中 {'/'.join(mhit[1])}；有效数据行 {mhit[3]}/{mhit[2]}")
    elif mhit:
        warns.append(f"争点矩阵-三联表（{mhit[0]}）：表头齐备但数据行「证据锚点/法律依据」全为占位，改按提纲争点分节校验")
    section_ok = False
    for doc in docs:
        items = focus_items(doc)
        if not items:
            continue
        solid = [(t, b) for t, b in items if len(norm("\n".join([t] + b))) >= MIN_FOCUS_LEN]
        if not solid:
            errors.append(f"争点矩阵-空壳（{doc.label}）：识别到 {len(items)} 个争点小标题，但全部无实质内容（每节正文不足 {MIN_FOCUS_LEN} 字），属模板空壳")
            continue
        core = [(t, b) for t, b in solid if re.search(r"★{4,5}", t + "\n".join(b))] or [solid[0]]
        bad = []
        for title, body in core:
            blk = "\n".join([title] + body)
            lack = [lbl for ok, lbl in (
                (bool(EVIDENCE_REF_RE.search(blk)) or "证据" in blk, "证据要素"),
                (bool(CITATION_RE.search(blk)) or bool(re.search(r"法律适用|法律依据|法条|司法解释|第[" + NUM_CHARS + r"]+条", blk)), "法律要素"),
            ) if not ok]
            if lack:
                bad.append(f"「{strip_markup(title)[:24]}」缺 {'+'.join(lack)}")
        if bad:
            (errors if strict else warns).append(f"争点矩阵-核心争点要素不全（{doc.label}）：{'；'.join(bad)}；SKILL.md:135/:148 要求核心争点填齐「立场/事实证据/法律适用/反驳」")
        else:
            checks.append(f"争点矩阵-争点分节（{doc.label}）：{len(solid)} 个争点，其中核心争点 {len(core)} 个证据与法律要素齐备")
        section_ok = True
    if not section_ok and not (mhit and mhit[3] >= 1):
        (errors if strict else warns).append("争点矩阵缺失：既未找到「事实-证据-法律三联表」，也未找到「争议焦点逐项」分节；违反 SKILL.md:131 阶段二与 :104 争点驱动")


def _scan_fact_paragraphs(docs: Sequence[Doc]) -> Tuple[int, int, int, List[Tuple[str, str]]]:
    total_refs, total_facts, scoped_docs, unanchored = 0, 0, 0, []
    for doc in docs:
        total_refs += len(EVIDENCE_REF_RE.findall(doc.text))
        spans = chapter_spans(doc.lines, FACT_CHAPTER_RE)
        if not spans:
            continue
        scoped_docs += 1
        for start, end in spans:
            exempt = False
            for line in doc.lines[start + 1 : end]:
                s = line.strip()
                if not s or is_separator_row(s):
                    continue
                bare = strip_markup(s)
                if heading_like(s) and not is_table_row(s) and (BRIEF_SUBHEAD_RE.match(s) or re.match(r"^#{1,6}\s", s)):
                    exempt = bool(FACT_EXEMPT_SECTION_RE.search(bare))
                    continue
                if exempt or (is_table_row(s) and re.search(r"对方主张|我方回应|证据|序号", s) and not re.search(r"[。；;]", s) and len(norm(s)) < 40):
                    continue
                if len(norm(bare)) < MIN_FACT_LEN or FACT_EXEMPT_MARK_RE.search(bare):
                    continue
                total_facts += 1
                if not EVIDENCE_REF_RE.search(s):
                    unanchored.append((doc.label, bare[:60]))
    return scoped_docs, total_refs, total_facts, unanchored


def check_evidence_anchor(docs: Sequence[Doc], strict: bool, checks: List[str], warns: List[str], errors: List[str]) -> None:
    scoped, refs, facts, unanchored = _scan_fact_paragraphs(docs)
    if not scoped:
        (errors if strict else warns).append("证据锚定：未定位到事实型章节（案件事实/事实陈述/事实与理由），无法核验证据锚定")
        return
    if refs == 0:
        (errors if strict else warns).append("证据锚定：全文未出现任何证据编号引用（[证X-PX]/证3/原告证据3/附件2），违反 SKILL.md:92「所有事实陈述必须标注证据索引」")
    elif facts and len(unanchored) >= UNANCHORED_MIN and len(unanchored) / facts > UNANCHORED_RATIO:
        errors.append(f"证据锚定不足：事实段落 {facts} 条中 {len(unanchored)} 条无证据编号引用（超过 {int(UNANCHORED_RATIO * 100)}%），违反 SKILL.md:92；无证据支撑的事实须标注「待证事实」")
        errors.extend(f"  未锚定事实（{lbl}）：{sn}…" for lbl, sn in unanchored[:5])
        if len(unanchored) > 5:
            errors.append(f"  共 {len(unanchored)} 条未锚定事实，仅列出前 5 条")
    else:
        checks.append(f"证据锚定：事实段落 {facts} 条，未带证据编号 {len(unanchored)} 条（阈值：>={UNANCHORED_MIN} 条且 >{int(UNANCHORED_RATIO * 100)}%），全文证据编号引用 {refs} 处")
    listed: Set[Any] = {
        num for doc in docs for i, l in enumerate(doc.lines) if re.search(r"证据清单|证据目录|证据列表", strip_markup(l))
        for p in doc.lines[i : i + 80] if is_table_row(p) and not is_separator_row(p)
        for num in [cn_num_to_int(norm(table_cells(p)[0]))] if num is not None
    }
    if listed:
        cited = {num for doc in docs for m in EVIDENCE_NO_RE.finditer(doc.text) for num in [cn_num_to_int(m.group(1))] if num is not None}
        outside = sorted(n for n in cited if n not in listed)
        if outside:
            warns.append(f"证据清单交叉比对（仅提示）：被引证据编号 {outside[:10]} 未出现在证据清单序号集合 {sorted(listed)[:10]} 中，请人工确认")
        else:
            checks.append("证据清单交叉比对：被引证据编号均落在证据清单序号集合内")


def check_citation_format(docs: Sequence[Doc], strict: bool, checks: List[str], warns: List[str], errors: List[str]) -> None:
    all_bare, cites_n, statutes_n, attr_n, non_n = [], 0, 0, 0, 0
    for doc in docs:
        cites = list(CITATION_RE.finditer(doc.text))
        cites_n += len(cites)
        statutes_n += len(statute_citations(doc.text))
        non_s, attr, bare = classify_bare_articles(doc.text, cites)
        attr_n += len(attr)
        non_n += len(non_s)
        all_bare.extend((doc.label, doc.text[max(0, m.start() - 15) : m.end() + 5].replace("\n", " ")) for m in bare)
    for lbl, ctx in all_bare[:5]:
        errors.append(f"法条引用格式（{lbl}）：条号缺少《法律名》 → …{ctx}…")
    if len(all_bare) > 5:
        errors.append(f"法条引用格式：共 {len(all_bare)} 处裸条号，仅列出前 5 处")
    if statutes_n == 0:
        if any(REVIEW_NOTE_RE.search(d.text) for d in docs):
            checks.append("法条引用：全文无《法律名》第X条，但已按 :141 标注「检索结果不足/需律师人工复核」")
        else:
            (errors if strict else warns).append("法条引用缺失：全文无《法律名》+条号的法律依据，且未按 SKILL.md:141 标注「检索结果不足，以下法律适用需律师人工复核」")
    elif not all_bare:
        parts = [f"{cites_n} 处《法律名》+条号引用"]
        if attr_n:
            parts.append(f"{attr_n} 处同句/近邻已归属法律名的条号")
        if non_n:
            parts.append(f"{non_n} 处非法条条号（合同/章程等，不作要求）")
        checks.append("法条引用格式：" + "、".join(parts) + "，未见裸条号")


def check_incomplete_delivery(outline: Doc, brief: Optional[Doc], gap: Optional[Doc], checks: List[str], warns: List[str], errors: List[str]) -> None:
    if brief is not None:
        errors.append(f"材料不足却出正式稿：--material-status incomplete 时传入了 --brief（{brief.name}）；SKILL.md:84/:207 禁止材料不足时生成 Word 正式代理词")
    found_doc, heading_ok, structured = None, False, False
    for doc in [d for d in (outline, gap) if d is not None]:
        for idx, line in enumerate(doc.lines):
            if not GAP_TITLE_RE.search(strip_markup(line)):
                continue
            found_doc = doc
            heading_ok = bool(re.match(r"^#{1,3}\s", line.strip()) or TOP_HEAD_RE.match(line.strip()) or heading_like(line))
            tail = doc.lines[idx:]
            rows = sum(1 for l in tail if is_table_row(l) and not is_separator_row(l))
            levels = len({m.group(0) for l in tail for m in GAP_LEVEL_RE.finditer(l)})
            structured = rows >= 2 or levels >= 2
            break
        if found_doc:
            break
    if found_doc is None:
        errors.append("材料缺口清单缺失：材料不足时必须在空白提纲之后附完整《材料缺口清单》（SKILL.md:74/:151）")
    elif not heading_ok:
        errors.append("材料缺口清单未单独成章：仅在正文中提及「材料缺口清单」，违反 material-gap-checklist「禁止埋在提纲中间某一节」")
    elif not structured:
        errors.append("材料缺口清单非结构化：未见「必需/强烈建议/可选」分级或清单表格，SKILL.md:83 禁止用一句话代替结构化缺口清单")
    else:
        checks.append(f"材料缺口清单（{found_doc.label}）：单独成章且含分级/表格结构")
    (checks if PENDING_MARK_RE.search(outline.text) else errors).append(
        "空白提纲占位：已按 :78 用「待补充」等占位，未编造具体论证" if PENDING_MARK_RE.search(outline.text)
        else "空白提纲占位缺失：材料不足时争点/事实/证据处须写「待补充」占位（SKILL.md:78），未见任何占位标记"
    )
    ok_disc = bool(DISCLAIMER_A_RE.search(outline.text) and DISCLAIMER_B_RE.search(outline.text))
    (checks if ok_disc else errors).append("文首免责声明（提纲）：齐备" if ok_disc else "文首免责声明（提纲）：缺失或不完整（SKILL.md:239）")
