"""lawd-evidence-list-generator 证据清单门禁常量、表格解析与单项校验函数。"""

from __future__ import annotations

import re
import sys
from pathlib import Path
from typing import Dict, List, Optional, Sequence, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import norm
from _common.validator_common import (
    is_separator_row as _is_sep,
    is_table_row,
    split_table_row,
)

MIN_PROOF_LEN = 6
PLACEHOLDER_TOKENS = {
    "", "-", "--", "—", "——", "–", "/", "\\", "、", "。", "无", "空", "略",
    "暂无", "未填", "未填写", "未提供", "未知", "不详", "待补充", "待填写", "待完善",
    "待定", "待核实", "待确认", "待补", "省略", "同上", "略述",
    "xx", "xxx", "xxxx", "××", "×××", "x", "n/a", "na", "tbd", "todo",
    "???", "?", "占位", "示例", "样例", "待补充内容",
}
PLACEHOLDER_PATTERN = re.compile(
    r"^(?:待[补填核确][充写实认][内容]?|[xX×]{1,6}|[?？]{1,6}|[-–—_]{1,8}|"
    r"（?待[^）]{0,6}）?|请填写[^。]{0,10}|此处填写[^。]{0,10})$"
)
PAGE_PENDING_RE = re.compile(r"待\s*(?:确认|核实|补充|定|填)")
PAGE_RANGE_RE = re.compile(r"(\d{1,5})\s*(?:[-–—~～]|至|to|TO)\s*(\d{1,5})")
PAGE_SINGLE_RE = re.compile(r"(?<![\d-])(\d{1,5})(?![\d\s]*[-–—~～至])")
DATE_REAL_RE = re.compile(r"(\d{4})\s*[年./-]\s*(\d{1,2})\s*[月./-]\s*(\d{1,2})\s*日?")
FULLWIDTH_DIGITS = str.maketrans("０１２３４５６７８９", "0123456789")

COLUMN_ALIASES: Dict[str, Tuple[str, ...]] = {
    "序号": ("序号", "编号", "证据序号", "序列", "No", "NO", "no"),
    "证据名称": ("证据名称", "证据名", "名称", "证据内容", "材料名称", "证据材料"),
    "页码": ("页码", "页次", "页码范围", "证据页码", "所在页码", "页号"),
    "原/复印件": (
        "原/复印件", "原复印件", "原件/复印件", "原件复印件", "原件或复印件",
        "原件、复印件", "复印件/原件", "原件与复印件", "件别", "原件情况",
    ),
    "证明对象": ("证明对象", "证明目的", "证明内容", "证明事项", "待证事实", "证明的事实", "证明事实"),
}
REQUIRED_COLUMNS = ("序号", "证据名称", "页码", "原/复印件", "证明对象")
COPY_TYPE_RE = re.compile(r"原件|复印件|复制件|影印件|扫描件|电子件|原物|原始载体")
PROVIDER_RE = re.compile(r"(原告|被告|第三人|上诉人|被上诉人|申请人|被申请人|反诉[原被]告)\s*(?:方)?\s*提供")
SUBMITTER_RE = re.compile(r"提交人|举证人|提供人|具状人|提交单位")
SUBMIT_DATE_RE = re.compile(r"提交日期|提交时间|举证日期|出具日期|日\s*期")


def normalize_header(text: str) -> str:
    s = norm(text).replace("**", "").replace("*", "")
    return re.sub(r"[（）()\[\]【】<>《》:：,，.。、\-—/\\|]", "", s)


def strip_cell(text: str) -> str:
    s = (text or "").replace("<br/>", "\n").replace("<br>", "\n").replace("<br />", "\n")
    s = s.replace("**", "").replace("__", "").translate(FULLWIDTH_DIGITS)
    return re.sub(r"[ \t\u3000]+", " ", s).strip()


def is_placeholder(text: str) -> bool:
    s = strip_cell(text)
    key = norm(s).lower()
    return key in PLACEHOLDER_TOKENS or bool(PLACEHOLDER_PATTERN.match(norm(s)))


def proof_body(text: str) -> str:
    parts = [
        re.sub(
            r"^\s*(?:[（(]\s*[0-9一二三四五六七八九十]{1,3}\s*[)）]|"
            r"[0-9]{1,3}\s*[.、)）]|[一二三四五六七八九十]{1,3}\s*[、.])\s*",
            "", line,
        )
        for line in strip_cell(text).splitlines()
    ]
    return norm(" ".join(parts))


def is_separator_row(line: str) -> bool:
    return "|" in line and _is_sep(line)


def is_table_line(line: str) -> bool:
    s = line.strip()
    return (s.startswith("|") and s.endswith("|")) or is_table_row(s)


def split_md_row(line: str) -> List[str]:
    return [strip_cell(c) for c in split_table_row(line)]


def match_column(header_cell: str) -> Optional[str]:
    key = normalize_header(header_cell)
    if not key or key in ("页数", "总页数"):
        return None
    for canonical, aliases in COLUMN_ALIASES.items():
        if any(key == normalize_header(a) for a in aliases):
            return canonical
    for canonical, aliases in COLUMN_ALIASES.items():
        if any(len(normalize_header(a)) >= 2 and normalize_header(a) in key for a in aliases):
            return canonical
    return None


def map_header(cells: Sequence[str]) -> Dict[str, int]:
    mapping: Dict[str, int] = {}
    for idx, cell in enumerate(cells):
        canonical = match_column(cell)
        if canonical and canonical not in mapping:
            mapping[canonical] = idx
    return mapping


def locate_table(lines: Sequence[str]) -> Tuple[Optional[int], Dict[str, int], List[Tuple[int, List[str]]], List[str]]:
    candidates: List[Tuple[int, Dict[str, int], List[Tuple[int, List[str]]], List[str]]] = []
    idx, total = 0, len(lines)
    while idx < total:
        line = lines[idx]
        if is_table_row(line) and not is_separator_row(line):
            header_cells = split_md_row(line)
            mapping = map_header(header_cells)
            rows: List[Tuple[int, List[str]]] = []
            cursor = idx + 1
            while cursor < total and is_table_row(lines[cursor]):
                if not is_separator_row(lines[cursor]):
                    rows.append((cursor + 1, split_md_row(lines[cursor])))
                cursor += 1
            if mapping:
                candidates.append((idx + 1, mapping, rows, header_cells))
            idx = cursor
            continue
        idx += 1
    if not candidates:
        return None, {}, [], []
    candidates.sort(key=lambda item: (sum(c in item[1] for c in REQUIRED_COLUMNS), len(item[2])), reverse=True)
    return candidates[0]


def parse_pages(text: str) -> Optional[Tuple[int, int, bool]]:
    s = strip_cell(text)
    if not s:
        return None
    segments: List[Tuple[int, int]] = []
    consumed = s
    for m in PAGE_RANGE_RE.finditer(s):
        segments.append((int(m.group(1)), int(m.group(2))))
        consumed = consumed.replace(m.group(0), " ")
    for m in PAGE_SINGLE_RE.finditer(consumed):
        num = int(m.group(1))
        segments.append((num, num))
    if not segments:
        return None
    segments.sort()
    return segments[0][0], segments[-1][1], len(segments) > 1


def cell_of(mapping: Dict[str, int], cells: Sequence[str], col: str) -> str:
    pos = mapping.get(col)
    return cells[pos] if pos is not None and pos < len(cells) else ""


def row_label(mapping: Dict[str, int], lineno: int, cells: Sequence[str]) -> str:
    seq = strip_cell(cell_of(mapping, cells, "序号")) or "?"
    name = strip_cell(cell_of(mapping, cells, "证据名称")).replace("\n", " ")
    short = (name[:18] + "…") if len(name) > 18 else (name or "（名称为空）")
    return f"第 {lineno} 行（序号 {seq}：{short}）"


def extract_data_rows(
    raw_rows: Sequence[Tuple[int, List[str]]], mapping: Dict[str, int], header_lineno: Optional[int]
) -> Tuple[List[Tuple[int, List[str]]], List[str], List[str]]:
    data_rows: List[Tuple[int, List[str]]] = []
    empty_rows: List[int] = []
    checks, errors = [], []
    for lineno, cells in raw_rows:
        if not any(strip_cell(c) for c in cells):
            continue
        if all(is_placeholder(cell_of(mapping, cells, c)) for c in ("证据名称", "页码", "证明对象")):
            empty_rows.append(lineno)
            continue
        data_rows.append((lineno, cells))
    if header_lineno is not None and not data_rows:
        if empty_rows:
            errors.append(
                "空壳拦截：表格 %d 行数据全部为占位符（行号 %s），无任何实质证据"
                % (len(empty_rows), "、".join(str(n) for n in empty_rows))
            )
        else:
            errors.append("空壳拦截：只有表头（第 %d 行）没有任何数据行，属模板空壳" % header_lineno)
    elif empty_rows:
        errors.append("占位数据行：第 %s 行的证据名称/页码/证明对象全为占位符，须删除或补实"
                      % "、".join(str(n) for n in empty_rows))
    if data_rows:
        checks.append("清单规模：识别到 %d 份证据（数据行第 %d-%d 行）" % (len(data_rows), data_rows[0][0], data_rows[-1][0]))
    return data_rows, checks, errors


def check_row_fields(
    data_rows: Sequence[Tuple[int, List[str]]], mapping: Dict[str, int]
) -> Tuple[List[str], List[str], List[str]]:
    checks, warns, errors = [], [], []
    proof_ok = 0
    for lineno, cells in data_rows:
        lbl = row_label(mapping, lineno, cells)
        name = cell_of(mapping, cells, "证据名称")
        if is_placeholder(name):
            errors.append(f"{lbl} 证据名称为空或占位符")
        elif len(norm(name)) > 60:
            warns.append(f"{lbl} 证据名称 {len(norm(name))} 字，超出 SKILL.md 建议的 50 字上限")

        proof = cell_of(mapping, cells, "证明对象")
        if is_placeholder(proof):
            errors.append(f"{lbl} 证明对象为空或占位符（实际内容：「{strip_cell(proof) or '空'}」）——证明对象是证据清单的灵魂，禁止留空/占位交付")
        elif len(proof_body(proof)) < MIN_PROOF_LEN:
            errors.append(f"{lbl} 证明对象过短（去编号后仅 {len(proof_body(proof))} 字：「{strip_cell(proof)}」），不构成实质证明对象")
        else:
            proof_ok += 1
            if "证明" not in norm(proof):
                warns.append(f"{lbl} 证明对象未使用「证明……的事实」标准表述，建议按 SKILL.md统一措辞（不拦截）")

        copy_type = cell_of(mapping, cells, "原/复印件")
        if is_placeholder(copy_type):
            errors.append(f"{lbl} 原/复印件未标注（SKILL.md：未核实时应写「复印件（待核实）」）")
        elif not COPY_TYPE_RE.search(norm(copy_type)):
            warns.append(f"{lbl} 原/复印件取值为「{strip_cell(copy_type)}」，非「原件/复印件」常规写法，请人工确认")

    if data_rows and proof_ok == len(data_rows):
        checks.append(f"证明对象：{proof_ok} 份证据全部有实质证明对象（非空、非占位、达标字数）")
    return checks, warns, errors


def check_sequence_numbers(data_rows: Sequence[Tuple[int, List[str]]], mapping: Dict[str, int]) -> Tuple[List[str], List[str]]:
    checks, errors = [], []
    seq_values: List[Tuple[int, Optional[int], str]] = []
    for lineno, cells in data_rows:
        raw = strip_cell(cell_of(mapping, cells, "序号")).translate(FULLWIDTH_DIGITS)
        m = re.search(r"\d+", raw)
        seq_values.append((lineno, int(m.group(0)) if m else None, raw))
    bad_seq = [(ln, raw) for ln, val, raw in seq_values if val is None]
    for ln, raw in bad_seq:
        errors.append(f"第 {ln} 行 序号无法识别为数字（实际：「{raw or '空'}」）")
    nums = [(ln, val) for ln, val, _ in seq_values if val is not None]
    seq_bad = False
    for pos, (ln, val) in enumerate(nums, start=1):
        if val != pos:
            errors.append(f"序号不连续：第 {ln} 行应为 {pos}，实际为 {val}（SKILL.md 要求从 1 开始连续编号）")
            seq_bad = True
    if nums and not seq_bad and not bad_seq:
        checks.append(f"序号连续：1-{len(nums)} 无跳号无重复")
    return checks, errors


def _parse_page_rows(data_rows: Sequence[Tuple[int, List[str]]], mapping: Dict[str, int]):
    ranged, pending, missing, errors = [], [], [], []
    for lineno, cells in data_rows:
        raw = strip_cell(cell_of(mapping, cells, "页码"))
        if PAGE_PENDING_RE.search(norm(raw)):
            pending.append(lineno)
        elif is_placeholder(raw):
            missing.append((lineno, raw))
        else:
            info = parse_pages(raw)
            if info is None:
                errors.append(f"{row_label(mapping, lineno, cells)} 页码无法解析（实际：「{raw or '空'}」），须写为「1-3」或单页「5」")
            else:
                ranged.append((lineno, cells, info, raw))
    return ranged, pending, missing, errors


def check_page_numbers(
    data_rows: Sequence[Tuple[int, List[str]]], mapping: Dict[str, int], original_pages: bool
) -> Tuple[List[str], List[str], List[str]]:
    checks, warns = [], []
    ranged, pending, missing, errors = _parse_page_rows(data_rows, mapping)
    if missing:
        errors.append(
            "页码缺失/占位：第 %s 行页码为空或为「-」「—」等占位符（实际：「%s」）；SKILL.md 要求逐份标注页码范围"
            "（如「1-3」「5」），确实没有页码时应写「待确认」而非留空/画杠——整列留空或画杠等于未标页码"
            % ("、".join(str(n) for n, _ in missing), " / ".join(r or "空" for _, r in missing))
        )
    if pending:
        warns.append("页码待补：第 %s 行页码为「待确认/待核实」类标注，SKILL.md 允许该缺信息写法，交付前请提示用户补齐后重跑本门禁"
                     % "、".join(str(n) for n in pending))
    err_before = len(errors)
    for ln, cells, (start, end, multi), raw in ranged:
        if start > end:
            errors.append(f"{row_label(mapping, ln, cells)} 页码区间倒序（{raw}）")
        if multi:
            warns.append(f"{row_label(mapping, ln, cells)} 页码含多个区间（{raw}），已按最小起始页与最大结束页参与连续性校验")
    if len(ranged) >= 2:
        _check_page_continuity(ranged, mapping, original_pages, errors)
    if ranged and len(errors) == err_before:
        if len(ranged) < 2:
            checks.append(f"页码：单份材料（{len(ranged)} 份可解析页码），按 SKILL.md 沿用原始页码，不做重排校验")
        elif original_pages:
            checks.append(f"页码：{len(ranged)} 份沿用原始页码（--original-pages），无重叠无倒序")
        else:
            checks.append(f"页码重排合规：{len(ranged)} 份证据自第 1 页起连续无断层（{ranged[0][3]} → {ranged[-1][3]}）")
    return checks, warns, errors


def _check_page_continuity(ranged, mapping: Dict[str, int], original_pages: bool, errors: List[str]) -> None:
    first_ln, first_cells, first_info, _ = ranged[0]
    prev_end, prev_label = first_info[1], row_label(mapping, first_ln, first_cells)
    if not original_pages and first_info[0] != 1:
        errors.append(
            f"页码重排违规：{prev_label} 起始页为 {first_info[0]}，SKILL.md「页码重排规则」要求第 1 份证据从第 1 页开始"
            "（如确需沿用原始卷宗页码，请加 --original-pages 复跑）"
        )
    for ln, cells, info, raw in ranged[1:]:
        lbl = row_label(mapping, ln, cells)
        if not original_pages:
            expect = prev_end + 1
            if info[0] != expect:
                gap = "断档" if info[0] > expect else "重叠"
                errors.append(f"页码{gap}：{lbl} 起始页应为 {expect}（紧接{prev_label}的第 {prev_end} 页），实际为 {info[0]}（页码「{raw}」）")
        elif info[0] <= prev_end:
            errors.append(f"页码重叠/倒序：{lbl} 起始页 {info[0]} 未晚于上一份结束页 {prev_end}（--original-pages 模式仅放行“不连续”，不放行重叠）")
        prev_end, prev_label = max(prev_end, info[1]), lbl


def check_title_and_footer(lines: Sequence[str], body: str) -> Tuple[List[str], List[str], List[str]]:
    checks, warns, errors = [], [], []
    if re.search(r"证\s*据\s*清\s*单", body):
        checks.append("标题：全文含「证据清单」标题")
    else:
        errors.append("标题缺失：全文未找到「证据清单」标题")
    prov = PROVIDER_RE.search(norm(body))
    if prov:
        checks.append(f"提供者标识：标题/正文含「{prov.group(0)}」")
    else:
        warns.append("未见「XX提供」提供者标识；SKILL.md 异常处理允许无法确定时用通用标题「证据清单」，此处仅提示")

    table_idx = [i for i, ln in enumerate(lines) if is_table_line(ln)]
    last_table = max(table_idx) if table_idx else -1
    outside = [ln for i, ln in enumerate(lines) if i > last_table and ln.strip()]

    submitter = next((ln for ln in outside if SUBMITTER_RE.search(ln)), None)
    if submitter:
        checks.append(f"落款-提交人：表格外找到「{strip_cell(submitter)[:40]}」（SKILL.md 允许留空白下划线供手写）")
    else:
        errors.append("落款缺项：表格外（表格下方/文档末尾）缺「提交人（代理律师）：」行（依据 SKILL.md「表格下方信息」；表格单元格内文字不计入落款）")

    date_lines = [ln for ln in outside if SUBMIT_DATE_RE.search(ln)]
    if not date_lines:
        errors.append("落款缺项：表格外（表格下方/文档末尾）缺「提交日期：」行（依据 SKILL.md「表格下方信息」；表格单元格内文字不计入落款）")
    else:
        real = next((ln for ln in date_lines if DATE_REAL_RE.search(strip_cell(ln))), None)
        if real:
            m = DATE_REAL_RE.search(strip_cell(real))
            assert m is not None
            if not (1 <= int(m.group(2)) <= 12 and 1 <= int(m.group(3)) <= 31):
                errors.append(f"落款-提交日期非法：「{strip_cell(real)[:40]}」月份或日期越界")
            else:
                checks.append(f"落款-提交日期：{m.group(1)}年{m.group(2)}月{m.group(3)}日")
        else:
            errors.append(f"落款-提交日期为模板占位（实际：「{strip_cell(date_lines[0])[:40]}」），须填实际提交日期（YYYY年MM月DD日）")
    return checks, warns, errors
