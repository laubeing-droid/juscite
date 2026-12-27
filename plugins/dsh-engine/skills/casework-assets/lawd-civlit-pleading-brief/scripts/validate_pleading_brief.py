#!/usr/bin/env python3
"""lawd-civlit-pleading-brief 代理词交付门禁（防幻觉 / 防缺漏 / 防模板空壳）。

用法：
    python3 scripts/validate_pleading_brief.py --outline 提纲.md --brief 代理词.docx --material-status complete
    python3 scripts/validate_pleading_brief.py --outline 空白提纲.md --material-status incomplete

退出码：0=通过；1=拦截；2=输入错误（含缺 --material-status、缺 --brief）。
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import List

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from _common.validator_common import InputError
from pleading_brief_checks import (
    Doc,
    check_brief_substance,
    check_citation_format,
    check_dual_output,
    check_evidence_anchor,
    check_focus_matrix,
    check_incomplete_delivery,
    check_routing,
)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="代理词交付门禁：场景路由 / 双输出对应 / 争点矩阵（防空壳）/ 证据锚定 / 法条引用格式 / 材料不足交付规范。支持 md/txt/docx。",
        epilog="退出码：0 通过 / 1 拦截 / 2 输入错误。",
    )
    parser.add_argument("--outline", "--md", dest="outline", required=True, type=Path, help="Markdown 提纲版路径（.md/.markdown/.txt/.docx）")
    parser.add_argument("--brief", "--docx", "--word", dest="brief", type=Path, default=None, help="Word 正式代理词路径（材料齐备时必填，除非显式 --outline-only）")
    parser.add_argument("--material-status", dest="status", default=None, choices=["complete", "incomplete"], help="【必填】材料是否达最低启动条件：complete=齐备；incomplete=不足")
    parser.add_argument("--outline-only", action="store_true", help="材料齐备但上游仅要结构化内容（SKILL.md:116），跳过 Word 校验")
    parser.add_argument("--gap-checklist", dest="gap", type=Path, default=None, help="材料缺口清单单独成文时的路径（默认在 --outline 同文件内查找）")
    parser.add_argument("--matrix", dest="matrix", type=Path, default=None, help="事实-证据-法律三联表单独成文时的路径（可选）")
    return parser


def _validate_args(args: argparse.Namespace) -> bool:
    if args.status is None:
        print(
            "输入错误：缺少 --material-status。\n"
            "  例（材料齐备）：python3 scripts/validate_pleading_brief.py --outline 提纲.md --brief 代理词.docx --material-status complete\n"
            "  例（材料不足）：python3 scripts/validate_pleading_brief.py --outline 空白提纲.md --material-status incomplete",
            file=sys.stderr,
        )
        return False
    if args.status == "complete" and args.brief is None and not args.outline_only:
        print("输入错误：--material-status complete 时缺少 --brief（若上游仅要结构化内容，请显式加 --outline-only）。", file=sys.stderr)
        return False
    if args.status == "incomplete" and args.outline_only:
        print("输入错误：--material-status incomplete 与 --outline-only 冲突（材料不足本就只交付提纲 + 缺口清单）", file=sys.stderr)
        return False
    return True


def _print_result(complete: bool, outline: Doc, brief: Doc | None, checks: List[str], warns: List[str], errors: List[str]) -> int:
    mode = "材料齐备" if complete else "材料不足"
    print(f"== 代理词交付门禁（{mode}模式）：{outline.name}{' + ' + brief.name if brief else ''}（通过清单）==")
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
        print(f"校验不通过：共拦截 {len(errors)} 项；未通过禁止交付", file=sys.stderr)
        return 1
    print(f"校验通过（{mode}模式）：场景路由、双输出对应、争点矩阵、证据锚定、法条引用{'与交付规范' if not complete else ''} 均合格")
    return 0


def main() -> int:
    args = build_parser().parse_args()
    if not _validate_args(args):
        return 2
    try:
        outline = Doc(args.outline, "提纲")
        brief = Doc(args.brief, "正式稿") if args.brief is not None else None
        gap = Doc(args.gap, "缺口清单") if args.gap is not None else None
        matrix = Doc(args.matrix, "三联表") if args.matrix is not None else None
    except InputError as exc:
        print(f"输入错误：{exc}", file=sys.stderr)
        return 2

    checks: List[str] = []
    warns: List[str] = []
    errors: List[str] = []
    for doc in [d for d in (outline, brief, gap, matrix) if d is not None]:
        if doc.extras:
            warns.append(f"已额外读取 {doc.name} 的页眉/页脚/文本框 {len(doc.extras)} 段文字参与校验")

    complete = args.status == "complete"
    docs = [d for d in (outline, brief, matrix) if d is not None]
    check_routing(docs if complete else [outline], complete, checks, warns, errors)
    if complete:
        check_dual_output(outline, brief, args.outline_only, checks, warns, errors)
        if brief is not None:
            check_brief_substance(outline, brief, checks, warns, errors)
        check_focus_matrix(docs, True, checks, warns, errors)
        check_evidence_anchor(docs, True, checks, warns, errors)
        check_citation_format(docs, True, checks, warns, errors)
    else:
        check_incomplete_delivery(outline, brief, gap, checks, warns, errors)
        check_focus_matrix([outline] + ([matrix] if matrix else []), False, checks, warns, errors)
        check_evidence_anchor([outline], False, checks, warns, errors)
        check_citation_format([outline], False, checks, warns, errors)

    return _print_result(complete, outline, brief, checks, warns, errors)


if __name__ == "__main__":
    raise SystemExit(main())
