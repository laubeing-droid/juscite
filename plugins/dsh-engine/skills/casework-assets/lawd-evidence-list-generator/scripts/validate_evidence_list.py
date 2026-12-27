#!/usr/bin/env python3
"""lawd-evidence-list-generator 证据清单交付门禁（防缺列/防空证明对象/防页码断档/防模板空壳）。

用法：
    python3 scripts/validate_evidence_list.py --file 证据清单.md [--evidence-count N] [--original-pages]
    python3 scripts/validate_evidence_list.py --file 证据清单.docx

退出码：0=通过；1=拦截；2=输入错误。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common.validator_common import InputError, load_document_blocks
from evidence_list_checks import (
    REQUIRED_COLUMNS,
    check_page_numbers,
    check_row_fields,
    check_sequence_numbers,
    check_title_and_footer,
    extract_data_rows,
    locate_table,
)


def load_document(path: Path) -> List[str]:
    body_lines, extra_lines = load_document_blocks(path, collapse_single=False)
    lines = body_lines + extra_lines
    if not any(ln.strip() for ln in lines):
        raise InputError("文件内容为空")
    return lines


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "证据清单交付门禁：必备列齐备 / 证明对象非空非占位 / 页码连续性与重排"
            "规则 / 序号连续 / 落款齐备 / 防模板空壳。支持 md/txt/docx"
            "（docx 用 zipfile 直接解析，含表格文字，无需 python-docx）。"
        ),
        epilog=(
            "判据口径见 SKILL.md：「标准证据清单表格」五列、「页码重排规则」、"
            "「表格下方信息」。防误拦说明：页码写「待确认/待核实」按 SKILL.md 允许的"
            "缺信息标注处理，只提示不拦；但页码空单元格与「-」「—」等占位符一律拦截；"
            "落款必须位于表格之外（表格下方），表格单元格内的日期/提交人文字不计入落款；"
            "提交人保留空白下划线视为齐备；「原件（已核对）」等变体不拦；"
            "「份数」不属 SKILL.md 落款必备项，不查。"
            "退出码：0=通过，1=拦截，2=输入错误。"
        ),
    )
    parser.add_argument("--file", "--doc", "--docx", "--md", dest="path", required=True, type=Path,
                        help="证据清单文件路径（.md/.markdown/.txt/.docx）")
    parser.add_argument("--evidence-count", type=int, default=None,
                        help="用户提供的证据材料份数，用于防漏项核对（清单行数须等于该值）；不传则跳过该项并提示")
    parser.add_argument("--original-pages", action="store_true",
                        help="页码沿用原始材料页码（单份材料或法院要求保留卷宗页码）：跳过“从第1页起 + 紧接上一份”的重排校验，仅拦倒序/重叠")
    return parser


def _check_header(header_lineno: Optional[int], mapping: dict, header_cells: Sequence[str]):
    checks, warns, errors = [], [], []
    if header_lineno is None:
        errors.append("表格结构：全文未找到证据清单表格（未识别到任何含表头的表格行）")
        return checks, warns, errors
    missing = [c for c in REQUIRED_COLUMNS if c not in mapping]
    if missing:
        errors.append(
            "必备列缺失：缺 %s（表头第 %d 行实际为：%s）"
            % ("、".join(missing), header_lineno, " / ".join(header_cells) or "空")
        )
    else:
        checks.append(f"必备列齐备：序号 / 证据名称 / 页码 / 原-复印件 / 证明对象（表头第 {header_lineno} 行）")
    extra = [header_cells[i] for i in range(len(header_cells)) if i not in set(mapping.values()) and header_cells[i].strip()]
    if extra:
        warns.append("表头存在额外列（不影响门禁）：%s" % "、".join(extra))
    return checks, warns, errors


def run_validation(
    lines: Sequence[str], evidence_count: Optional[int], original_pages: bool
) -> Tuple[List[str], List[str], List[str], int]:
    header_lineno, mapping, raw_rows, header_cells = locate_table(lines)
    checks, warns, errors = _check_header(header_lineno, mapping, header_cells)
    if header_lineno is None:
        mapping, raw_rows = {}, []

    data_rows, row_checks, row_errors = extract_data_rows(raw_rows, mapping, header_lineno)
    checks.extend(row_checks)
    errors.extend(row_errors)

    for c, w, e in (
        check_row_fields(data_rows, mapping),
        check_page_numbers(data_rows, mapping, original_pages),
        check_title_and_footer(lines, "\n".join(lines)),
    ):
        checks.extend(c)
        warns.extend(w)
        errors.extend(e)

    seq_checks, seq_errors = check_sequence_numbers(data_rows, mapping)
    checks.extend(seq_checks)
    errors.extend(seq_errors)

    if evidence_count is None:
        warns.append("未传 --evidence-count：本次未核对「用户提供多少份就列多少份」（SKILL.md 完整性要求），建议按材料份数复跑一次")
    elif len(data_rows) != evidence_count:
        errors.append(f"完整性门禁：清单 {len(data_rows)} 份 ≠ 用户材料 {evidence_count} 份（SKILL.md 禁止自行筛选、遗漏或合并证据项）")
    else:
        checks.append(f"完整性：清单 {len(data_rows)} 份 = 用户材料 {evidence_count} 份")
    warns.append("提醒：交付前请按「对方当事人数量 + 1 份给法院」准备证据副本份数（SKILL.md 阶段六，不属本门禁拦截项）")
    return checks, warns, errors, len(data_rows)


def main() -> int:
    args = build_parser().parse_args()
    if args.evidence_count is not None and args.evidence_count < 1:
        print("输入错误：--evidence-count 必须 >= 1", file=sys.stderr)
        return 2
    try:
        lines = load_document(args.path)
    except InputError as exc:
        print(f"输入错误：{exc}", file=sys.stderr)
        return 2

    checks, warns, errors, count = run_validation(lines, args.evidence_count, args.original_pages)
    print(f"== 证据清单交付门禁：{args.path.name}（通过清单）==")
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
        print(f"校验不通过：共拦截 {len(errors)} 项，禁止交付", file=sys.stderr)
        return 1
    print(f"校验通过：{args.path.name} 必备列齐备；{count} 份证据的证明对象均有实质内容；页码与序号合规；落款齐备")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
