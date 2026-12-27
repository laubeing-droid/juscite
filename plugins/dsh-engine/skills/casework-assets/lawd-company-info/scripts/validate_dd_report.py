#!/usr/bin/env python3
"""lawd-company-info 企业尽调报告交付门禁（防模板/防降级假报告/防缺章/防空壳/防供应商回退/防形态自证）。

用法：
    python3 scripts/validate_dd_report.py <报告文件.md|.docx> [--registry-data auto|available|missing]

退出码：0=通过；1=拦截；2=输入错误。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import List, Sequence, Tuple

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common.validator_common import InputError, load_document_lines
from dd_report_checks import (
    check_blank_fields,
    check_downgrade_gate,
    check_form_consistency,
    check_report_shell,
    check_required_dimensions,
    check_risk_subblocks,
    check_shells,
    check_summary_gate,
    check_vendor,
    detect_registry_status,
    detect_summary_mode,
    is_template_report,
    match_sections,
    section_spans,
)


def load_document(path: Path) -> List[str]:
    return load_document_lines(path, collapse_single=False)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="validate_dd_report.py",
        description=(
            "企业尽调报告交付门禁：① 模板文件拦截 ② 摘要/降级态防假装完整报告 "
            "③ 13 章必填齐备 ④ 空壳与必需维度缺失不放行综合评级 ⑤ 供应商名哨兵（归一化匹配） "
            "⑥ 缺失字段须写 `数据缺失` ⑦ 完整 13 章 ⇄ 头部声明连接器数据源（形态一致性）。"
            "未通过以非零退出码阻断交付。"
        ),
        epilog=(
            "示例：\n"
            "  python3 scripts/validate_dd_report.py outputs/某公司_企业尽调报告.md\n"
            "  python3 scripts/validate_dd_report.py outputs/某公司_企业尽调报告.md --registry-data missing\n"
            "  python3 scripts/validate_dd_report.py outputs/某公司_企业尽调报告.docx\n"
            "\n退出码：0=通过；1=拦截；2=输入错误。\n"
            "报告头部须有必填声明行：**工商数据获取状态：** 已取得 / 未取得（SKILL.md §6.1）。\n"
            "含「⚠️ 公开信息摘要」强制声明的文件按 §1.6 摘要规则校验（本参数对其不生效）。\n"
            "模板文件（references/report-template.md 或其副本）会被识别并拦截（exit 1）。"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    parser.add_argument("report", type=Path, help="尽调报告文件路径（.md/.markdown/.txt/.docx）")
    parser.add_argument(
        "--registry-data",
        choices=("auto", "available", "missing"),
        default="auto",
        help="工商数据获取状态：auto=按报告声明行自动判定（默认）；"
             "available/missing=显式指定并与报告交叉校验（公开信息摘要形态下自动忽略）",
    )
    return parser


def _run_full_checks(
    text: str, lines: Sequence[str], found: dict, missing: Sequence[str], status_errors: Sequence[str]
) -> Tuple[List[str], List[str]]:
    errors: List[str] = []
    passes: List[str] = []
    if not status_errors:
        passes.append("工商数据获取状态 = 已取得，允许输出完整尽调报告")
    errors.extend(missing)
    if not missing:
        passes.append(f"13 个必填章节齐备（{len(found)}/13）")
    checks = [
        (check_risk_subblocks(lines, found), "九、风险评估" in found, "风险评估章四子块齐备（司法 / 经营 / 周边 / 交叉分析）"),
        (check_shells(lines, found), bool(found), f"章节实质内容校验通过（{len(found)} 章均有实质内容或显式缺失标注）"),
        (check_required_dimensions(lines, found), True, "必需维度实质内容校验通过（企业基本信息/股权结构/主要人员/知识产权/行业资质/风险评估）"),
        (check_report_shell(lines, found), True, "全篇空壳校验通过（至少一个章节含非缺失的实质信息）"),
        (check_blank_fields(lines), True, "缺失字段校验通过（无留空单元格、无未填充占位符）"),
        (check_form_consistency(text), True, "数据形态一致性校验通过（完整 13 章 ⇄ 头部声明连接器数据源）"),
    ]
    for errs, cond, pass_msg in checks:
        errors.extend(errs)
        if not errs and cond:
            passes.append(pass_msg)
    return errors, passes


def _print_report(header: str, errors: Sequence[str], passes: Sequence[str]) -> int:
    if errors:
        print(f"❌ 门禁未通过 — {header}", file=sys.stderr)
        print(f"拦截 {len(errors)} 项：", file=sys.stderr)
        for item in errors:
            print(f"- {item}", file=sys.stderr)
        if passes:
            print("已通过项：", file=sys.stderr)
            for item in passes:
                print(f"- {item}", file=sys.stderr)
        print("未通过禁止交付：请修复后重新运行本脚本。", file=sys.stderr)
        return 1
    print(f"✅ 门禁通过 — {header}")
    for item in passes:
        print(f"- {item}")
    return 0


def main() -> int:
    args = build_parser().parse_args()
    try:
        lines = load_document(args.report)
    except InputError as exc:
        print(f"输入错误：{exc}", file=sys.stderr)
        return 2
    text = "\n".join(lines)
    if not text.strip():
        print("输入错误：报告内容为空", file=sys.stderr)
        return 2
    if is_template_report(args.report.name, text):
        print(f"❌ 门禁未通过 — 报告：{args.report.name}｜模板文件，非报告", file=sys.stderr)
        print("- 拦截：该文件是报告模板（references/report-template.md 或其副本），不是实际尽调报告。"
              "请按 SKILL.md 流程基于真实查询数据填写后另存为正式报告文件"
              "（文件名不得含 report-template），再运行门禁；禁止交付模板本身。", file=sys.stderr)
        return 1

    found, missing = match_sections(section_spans(lines))
    errors: List[str] = []
    passes: List[str] = []
    if detect_summary_mode(text):
        mode_label = "公开信息摘要"
        sum_errors = check_summary_gate(text, lines, found)
        errors.extend(sum_errors)
        if not sum_errors:
            passes.append("公开信息摘要形态合规：含 ⚠️ 强制免责声明 + 实质内容，无评级结论，未套用 13 章结构")
    else:
        status, signals, status_errors = detect_registry_status(text, args.registry_data)
        errors.extend(status_errors)
        mode_label = "降级态（未取得）" if status == "未取得" else "完整报告（已取得）"
        if status == "未取得":
            gate_errors = check_downgrade_gate(text, lines, found, signals)
            errors.extend(gate_errors)
            if not gate_errors:
                passes.append(f"降级态（工商数据未取得）合规：{len(found)}/13 章未成完整报告结构，"
                              "含 ⚠️ 声明 + 未核验标注 + 连接器安装提示，无评级结论")
        else:
            full_err, full_pass = _run_full_checks(text, lines, found, missing, status_errors)
            errors.extend(full_err)
            passes.extend(full_pass)

    vendor_errors = check_vendor(lines)
    errors.extend(vendor_errors)
    if not vendor_errors:
        passes.append("供应商名哨兵通过（报告内无任何供应商 / 工具名）")
    header = f"报告：{args.report.name}｜形态：{mode_label}｜识别到章节 {len(found)}/13"
    return _print_report(header, errors, passes)


if __name__ == "__main__":
    raise SystemExit(main())
