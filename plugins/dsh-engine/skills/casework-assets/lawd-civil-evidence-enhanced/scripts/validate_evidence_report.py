#!/usr/bin/env python3
"""证据类报告交付门禁校验（单元 10「综合证据策略」）。

校验：1. 证据三性表格结构完整（模式 A/B）2. 证据链缺口标注完整（模式 A/C）
3. 证据编号连续无重复（模式 A/B/C）4. 无悬空主张（模式 C）。

用法：python3 validate_evidence_report.py report.md [--mode A|B|C|auto]
"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import compact
from _common.validator_common import split_table_row as _split_row

EMPTY_CELL_TOKENS = {
    "", "-", "—", "–", "/", "N/A", "n/a", "NA", "待填写", "待补充",
    "待定", "略", "TODO", "TBD", "...", "…", "[待补充]", "[待填写]",
}
THREE_CHARACTER_COLUMNS = ("真实性", "合法性", "关联性")
THREE_CHAR_SUFFIXES = ("", "意见", "审查", "认定")
THREE_CHARACTER_SECTION_PATTERNS = {
    col: re.compile(rf"{col}(?:分析|审查|意见)?[：:】]") for col in THREE_CHARACTER_COLUMNS
}
GAP_SECTION_PATTERNS = tuple(
    re.compile(p) for p in (r"证据链缺口", r"证据缺口", r"缺口清单", r"缺漏与补强", r"【缺口\s*\d+")
)
REMEDY_PATTERNS = tuple(
    re.compile(p) for p in (
        r"补强(?:方案|建议|措施|难度)", r"补救(?:建议|方案|措施)",
        r"补证(?:计划|建议)", r"补充(?:取证|证据)", r"替代(?:方案|路径)",
    )
)
EVIDENCE_NO_PATTERNS = (
    re.compile(r"(?:证据|原证|被证|证\s*据\s*编号|编号)\s*[第]?\s*(\d{1,3}(?:-\d{1,3})?)\s*[号]?"),
)
CLAIM_LIST_HEADER_PATTERNS = (re.compile(r"主张清单"), re.compile(r"法律主张清单"))
CLAIM_MAPPING_PATTERNS = tuple(
    re.compile(p) for p in (r"主张[-—–]?\s*证据映射", r"【主张\s*\d+", r"五层映射", r"举证要点映射")
)
GAP_MARK_PATTERNS = tuple(re.compile(p) for p in (r"缺失", r"缺口", r"无证据", r"待补", r"🔴", r"🟡"))
MODE_HINTS = {
    "A": (re.compile(r"证据专项分析报告"), re.compile(r"证明责任分配")),
    "B": (re.compile(r"质证意见"), re.compile(r"质证话术")),
    "C": (re.compile(r"证据链组织报告"), re.compile(r"主张[-—–]?\s*证据映射")),
}
SECTION_BOUNDARY_PATTERNS = (
    re.compile(r"^\s*[一二三四五六七八九十]+、"),
    re.compile(r"^\s*={3,}"),
    re.compile(r"^\s*#{1,6}\s"),
    re.compile(r"^\s*【(?:证据缺口|缺口清单|证明力总评|证据目录|类案裁判规则摘要|本案证据分析法律依据|证据体系弱点识别|必须补充的证据|建议补充的证据|印证关系图谱)"),
)


def is_empty_cell(value: str) -> bool:
    return value.strip() in EMPTY_CELL_TOKENS


def split_table_row(line: str) -> list[str]:
    return _split_row(line) if line.strip().startswith("|") else []


def is_separator_row(cells: list[str]) -> bool:
    return bool(cells) and all(re.fullmatch(r":?-{2,}:?", c.replace(" ", "")) for c in cells)


def parse_tables(lines: list[str]) -> list[dict]:
    """提取所有 Markdown 管道表格：{'header':[...], 'rows':[(lineno, cells)], 'start':lineno}"""
    tables: list[dict] = []
    idx, total = 0, len(lines)
    while idx < total:
        cells = split_table_row(lines[idx])
        if len(cells) >= 2:
            body, cursor, saw_sep = [], idx + 1, False
            while cursor < total:
                row = split_table_row(lines[cursor])
                if len(row) < 2:
                    break
                if is_separator_row(row):
                    saw_sep = True
                else:
                    body.append((cursor + 1, row))
                cursor += 1
            if saw_sep:
                tables.append({"header": cells, "rows": body, "start": idx + 1})
            idx = cursor
        else:
            idx += 1
    return tables


def find_column(header: list[str], keyword: str) -> int:
    return next((i for i, name in enumerate(header) if keyword in name), -1)


def find_three_char_column(header: list[str], keyword: str) -> int:
    """三性列严格匹配，避免「真实性保障」等描述性列名被误判。"""
    stripped = [str(name).strip() for name in header]
    for pos, name in enumerate(stripped):
        if any(name == keyword + s for s in THREE_CHAR_SUFFIXES):
            return pos
    for pos, name in enumerate(stripped):
        if "三性" in name and keyword in name:
            return pos
    return -1


def block_end(lines: list[str], start: int, hard_limit: int) -> int:
    for cursor in range(start + 1, hard_limit):
        if any(p.search(lines[cursor]) for p in SECTION_BOUNDARY_PATTERNS):
            return cursor
    return hard_limit


def detect_mode(text: str) -> str | None:
    scores = {m: sum(1 for p in pats if p.search(text)) for m, pats in MODE_HINTS.items()}
    best = max(scores, key=lambda k: scores[k])
    return best if scores[best] > 0 else None


def _check_three_char_table(table: dict, hits: list[str]) -> list[str]:
    missing_cols = [c for c in THREE_CHARACTER_COLUMNS if c not in hits]
    if missing_cols:
        return [f"第 {table['start']} 行的证据三性表格缺少列：{'、'.join(missing_cols)}"]
    positions = {c: find_three_char_column(table["header"], c) for c in THREE_CHARACTER_COLUMNS}
    name_pos = find_column(table["header"], "证据名称")
    label_pos = name_pos if name_pos >= 0 else 0
    errors: list[str] = []
    for lineno, row in table["rows"]:
        label = (row[label_pos] if label_pos < len(row) else (row[0] if row else "")).strip()
        blanks = [c for c, pos in positions.items() if pos >= len(row) or is_empty_cell(row[pos])]
        if blanks:
            errors.append(f"第 {lineno} 行证据「{label or '(未命名)'}」三性栏缺失或为空：{'、'.join(blanks)}")
    return errors


def check_three_characters(text: str, lines: list[str], tables: list[dict]) -> tuple[list[str], list[str]]:
    del lines
    errors, notes = [], []
    three_char_tables = [
        (t, hits) for t in tables
        if (hits := [c for c in THREE_CHARACTER_COLUMNS if find_three_char_column(t["header"], c) >= 0])
    ]
    for table, hits in three_char_tables:
        errors.extend(_check_three_char_table(table, hits))

    section_blocks = re.findall(r"【?(?:对方)?证据\s*\d{1,3}[】\)）]?[^\n]*", text)
    if not three_char_tables and section_blocks:
        missing = [c for c, p in THREE_CHARACTER_SECTION_PATTERNS.items() if not p.search(text)]
        if missing:
            errors.append("逐份质证部分缺少三性分析小节：" + "、".join(missing))
        else:
            notes.append(f"三性以小节形式呈现，三项齐备（识别到 {len(section_blocks)} 处证据标题）")
    if three_char_tables:
        row_count = sum(len(t["rows"]) for t, _ in three_char_tables)
        notes.append(f"证据三性表格 {len(three_char_tables)} 张、共 {row_count} 份证据，三栏齐备无空缺")
    elif not section_blocks:
        errors.append("未找到任何证据三性表格或三性分析小节（模式 A/B 必须包含）")
    return errors, notes


def _check_gap_tables(tables: list[dict]) -> tuple[list[str], int, list[dict]]:
    gap_tables = [
        t for t in tables
        if find_column(t["header"], "缺口") >= 0 or find_column(t["header"], "风险等级") >= 0
    ]
    errors, checked = [], 0
    for table in gap_tables:
        remedy_pos = next((p for kw in ("补救", "补强", "补证", "建议", "方案") if (p := find_column(table["header"], kw)) >= 0), -1)
        if remedy_pos < 0:
            if find_column(table["header"], "对应主张") >= 0 or find_column(table["header"], "序号") >= 0:
                errors.append(f"第 {table['start']} 行的缺口清单表格没有补强/补救建议列")
            continue
        for lineno, row in table["rows"]:
            checked += 1
            if remedy_pos >= len(row) or is_empty_cell(row[remedy_pos]):
                label = row[0] if row else ""
                errors.append(f"第 {lineno} 行缺口「{label or '(未命名)'}」未填写补强/补救建议")
    return errors, checked, gap_tables


def _check_empty_gap_section(lines: list[str]) -> list[str]:
    started, body_parts = False, []
    for line in lines:
        stripped = line.strip()
        if not started:
            if any(p.search(stripped) for p in GAP_SECTION_PATTERNS):
                started = True
            continue
        if re.match(r"^#{1,3}\s", stripped):
            break
        body_parts.append(stripped)
    if len(compact("".join(body_parts))) < 20:
        return [(
            "证据链缺口章节为空壳（无任何缺口条目，仅有占位文字）。"
            "请列出已识别缺口及补强建议；若确实无缺口，须写明审查依据而非仅写'无'"
        )]
    return []


def check_gap_annotation(text: str, lines: list[str], tables: list[dict]) -> tuple[list[str], list[str]]:
    if not any(p.search(text) for p in GAP_SECTION_PATTERNS):
        return ["缺少证据链缺口章节（模式 A/C 必须包含缺口识别）"], []
    errors, checked_rows, gap_tables = _check_gap_tables(tables)
    block_starts = [
        (i, m.group(0)) for i, ln in enumerate(lines)
        if (m := re.search(r"【缺口\s*(\d{1,3})[】\s]", ln))
    ]
    for pos, (idx, label) in enumerate(block_starts):
        limit = block_starts[pos + 1][0] if pos + 1 < len(block_starts) else len(lines)
        block = "\n".join(lines[idx:block_end(lines, idx, limit)])
        if not any(p.search(block) for p in REMEDY_PATTERNS):
            errors.append(f"第 {idx + 1} 行 {label} 未给出补强/补救建议")
        else:
            checked_rows += 1
    if checked_rows == 0 and not block_starts and not gap_tables:
        errors.extend(_check_empty_gap_section(lines))
    return errors, [f"缺口章节存在，已检查 {checked_rows} 条缺口条目的补强建议"]


def _extract_table_numbers(tables: list[dict]) -> tuple[list[int], list[str]]:
    numbers, errors = [], []
    for table in tables:
        if find_column(table["header"], "证据名称") < 0:
            continue
        no_pos = find_column(table["header"], "编号")
        if no_pos < 0:
            continue
        seen: set[int] = set()
        for lineno, row in table["rows"]:
            if no_pos >= len(row):
                continue
            m = re.search(r"(\d{1,3})", row[no_pos])
            if not m:
                continue
            val = int(m.group(1))
            numbers.append(val)
            if val in seen:
                errors.append(f"第 {lineno} 行证据编号重复：{val}")
            seen.add(val)
    return numbers, errors


def check_evidence_numbering(text: str, tables: list[dict]) -> tuple[list[str], list[str]]:
    numbers, errors = _extract_table_numbers(tables)
    if not numbers:
        for pat in EVIDENCE_NO_PATTERNS:
            numbers.extend(int(v.split("-")[0]) for v in pat.findall(text))
    if not numbers:
        return errors, ["未识别到证据编号，跳过编号连续性检查"]
    uniq = sorted(set(numbers))
    gaps = [v for v in range(uniq[0], uniq[-1] + 1) if v not in uniq]
    if gaps:
        errors.append("证据编号断号：" + "、".join(str(v) for v in gaps) + f"（现有编号 {uniq[0]}–{uniq[-1]}）")
    if uniq[0] != 1:
        errors.append(f"证据编号未从 1 开始，最小编号为 {uniq[0]}")
    notes = [] if errors else [f"证据编号 1–{uniq[-1]} 连续且无重复（共 {len(uniq)} 份）"]
    return errors, notes


def _extract_claims(lines: list[str]) -> list[tuple[int, str]]:
    claims, in_list = [], False
    for line in lines:
        if any(p.search(line) for p in CLAIM_LIST_HEADER_PATTERNS):
            in_list = True
            continue
        if in_list:
            m = re.match(r"\s*(\d{1,2})[\.、\)]\s*(.+)", line)
            if m:
                claims.append((int(m.group(1)), m.group(2).strip()))
            elif line.strip() != "":
                in_list = False
    return claims


def _extract_mapped_claims(text: str, tables: list[dict]) -> set[int]:
    mapped = {int(m.group(1)) for m in re.finditer(r"【主张\s*(\d{1,2})", text)}
    for table in tables:
        pos = find_column(table["header"], "主张")
        if pos < 0:
            continue
        for _, row in table["rows"]:
            if pos < len(row) and (m := re.search(r"主张\s*(\d{1,2})", row[pos])):
                mapped.add(int(m.group(1)))
    return mapped


def check_dangling_claims(text: str, lines: list[str], tables: list[dict]) -> tuple[list[str], list[str]]:
    if not any(p.search(text) for p in CLAIM_MAPPING_PATTERNS):
        return ["模式C 报告缺少主张-证据映射（五层映射表）"], []
    claims = _extract_claims(lines)
    mapped = _extract_mapped_claims(text, tables)
    errors = [f"悬空主张：主张 {n}「{t}」未出现在主张-证据映射中" for n, t in claims if n not in mapped]
    starts = [(i, int(m.group(1))) for i, ln in enumerate(lines) if (m := re.search(r"【主张\s*(\d{1,2})", ln))]
    for pos, (idx, num) in enumerate(starts):
        limit = starts[pos + 1][0] if pos + 1 < len(starts) else len(lines)
        block = "\n".join(lines[idx:block_end(lines, idx, limit)])
        if not re.search(r"证据\s*\d{1,3}", block) and not any(p.search(block) for p in GAP_MARK_PATTERNS):
            errors.append(f"第 {idx + 1} 行主张 {num} 既无支撑证据也未标注缺口（悬空主张）")
    notes = [] if errors else [f"主张清单 {len(claims)} 项、映射覆盖 {len(mapped)} 项，无悬空主张"]
    return errors, notes


def run_checks(text: str, mode: str) -> tuple[list[str], list[str]]:
    lines = text.splitlines()
    tables = parse_tables(lines)
    errors, passed = [], []
    plan = [
        (mode in ("A", "B"), "① 证据三性表格结构完整：", lambda: check_three_characters(text, lines, tables)),
        (mode in ("A", "C"), "② 证据链缺口标注完整：", lambda: check_gap_annotation(text, lines, tables)),
        (True, "③ 证据编号连续无重复：", lambda: check_evidence_numbering(text, tables)),
        (mode == "C", "④ 主张-证据映射无悬空主张：", lambda: check_dangling_claims(text, lines, tables)),
    ]
    for enabled, prefix, fn in plan:
        if not enabled:
            continue
        errs, notes = fn()
        errors.extend(errs)
        if not errs:
            passed.append(prefix + ("；".join(notes) or "通过"))
    return errors, passed


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="validate_evidence_report.py",
        description=(
            "证据类报告交付门禁校验（单元10 综合证据策略）。"
            "校验三性表格结构、证据链缺口标注、证据编号连续性、模式C 悬空主张；"
            "未通过以退出码 1 阻断交付。"
        ),
        epilog=(
            "示例：\n"
            "  python3 validate_evidence_report.py report.md --mode A\n"
            "  python3 validate_evidence_report.py report.md   # 自动识别模式\n"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("report", type=Path, help="待校验的报告文件（.md / .txt，Markdown 结构）")
    parser.add_argument(
        "--mode", choices=["A", "B", "C", "a", "b", "c", "auto"], default="auto",
        help="报告模式：A=综合证据分析 / B=质证意见 / C=证据链构建；默认 auto 自动识别",
    )
    return parser


def main() -> int:
    args = build_parser().parse_args()
    if not args.report.exists():
        print(f"校验失败：报告文件不存在：{args.report}", file=sys.stderr)
        return 1
    try:
        text = args.report.read_text(encoding="utf-8")
    except OSError as exc:
        print(f"校验失败：无法读取报告文件：{exc}", file=sys.stderr)
        return 1
    if not text.strip():
        print("校验失败：报告文件为空", file=sys.stderr)
        return 1

    mode = args.mode.upper()
    if mode == "AUTO":
        detected = detect_mode(text)
        if detected is None:
            print("校验失败：无法自动识别报告模式，请用 --mode A|B|C 显式指定", file=sys.stderr)
            return 1
        mode = detected
        print(f"自动识别模式：{mode}", flush=True)

    errors, passed = run_checks(text, mode)
    if errors:
        print(f"\n证据报告门禁校验未通过（模式{mode}），共 {len(errors)} 项拦截：", file=sys.stderr)
        for error in errors:
            print(f"- {error}", file=sys.stderr)
        print("\n禁止交付：请按上述清单修复报告后重新运行本脚本。", file=sys.stderr)
        return 1
    print(f"\n证据报告门禁校验通过（模式{mode}）：{args.report}")
    for item in passed:
        print(f"- {item}")
    print("可进入大纲确认与 docx 生成环节。")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
