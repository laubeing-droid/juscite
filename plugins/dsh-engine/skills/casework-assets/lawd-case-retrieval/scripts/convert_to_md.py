#!/usr/bin/env python3
"""将裁判文书内容转换为结构化 Markdown 文件。"""

import argparse
import os
import re
import sys
from datetime import datetime


def sanitize_filename(case_no: str) -> str:
    """将案号转换为安全的文件名（含全角括号与半角括号）。"""
    sanitized = re.sub(r'[\\/*?:"<>|()\s\uFF08\uFF09]', "_", case_no)
    return re.sub(r"_+", "_", sanitized).strip("_")


def convert_to_markdown(
    case_no: str,
    court: str,
    date: str,
    parties: str,
    cause: str,
    content: str,
    judgment_result: str = "",
    dispute_focus: str = "",
    legal_basis: str = "",
) -> str:
    """将案例信息转换为 Markdown 格式。"""
    md_lines = [
        f"# 案例详情：{case_no}",
        "",
        "## 基本信息",
        "",
        "| 项目 | 内容 |",
        "|------|------|",
        f"| **案号** | {case_no} |",
        f"| **审理法院** | {court} |",
        f"| **判决日期** | {date} |",
        f"| **案由** | {cause} |",
        "",
    ]
    for heading, body in (
        ("当事人信息", parties),
        ("争议焦点", dispute_focus),
        ("裁判结果", judgment_result),
        ("援引法条", legal_basis),
        ("完整文书", content),
    ):
        if body:
            md_lines.extend([f"## {heading}", "", body, ""])

    md_lines.extend([
        "---",
        "",
        f"*生成时间：{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}*",
        "",
        "> **版权提示**：本文书内容来源于中国裁判文书网，仅限个人学习研究使用。",
        "",
    ])
    return "\n".join(md_lines)


def _compute_markdown_path(case_no: str, output_dir: str, on_collision: str, *, abort_exit: bool) -> str:
    os.makedirs(output_dir, exist_ok=True)
    safe_name = sanitize_filename(case_no)
    filepath = os.path.join(output_dir, f"{safe_name}_案例详情.md")
    if not os.path.exists(filepath) or on_collision == "overwrite":
        return filepath
    if on_collision == "abort":
        if abort_exit:
            print(f"FILE_EXISTS_ABORT:{filepath}", flush=True)
            sys.exit(2)
        return filepath
    ts = datetime.now().strftime("%Y%m%d_%H%M%S")
    return os.path.join(output_dir, f"{safe_name}_案例详情_{ts}.md")


def resolve_markdown_path(case_no: str, output_dir: str, on_collision: str) -> str:
    """解析最终 Markdown 路径；若 on_collision 为 abort 且默认名已存在，打印标记并退出。"""
    return _compute_markdown_path(case_no, output_dir, on_collision, abort_exit=True)


def dry_run_markdown_path(case_no: str, output_dir: str, on_collision: str) -> str:
    """计算拟写入路径（不写入、不因 abort 退出）。"""
    return _compute_markdown_path(case_no, output_dir, on_collision, abort_exit=False)


def save_markdown(
    md_content: str,
    case_no: str,
    output_dir: str,
    on_collision: str = "timestamp",
) -> str:
    """保存 Markdown 内容到文件并返回生成的文件路径。"""
    filepath = resolve_markdown_path(case_no, output_dir, on_collision)
    with open(filepath, "w", encoding="utf-8") as f:
        f.write(md_content)
    print(f"Markdown 文件已保存：{filepath}")
    return filepath


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="将裁判文书内容转换为 Markdown 文件")
    parser.add_argument("--case-no", required=True, help="案号")
    parser.add_argument("--court", required=True, help="审理法院")
    parser.add_argument("--date", required=True, help="判决日期")
    parser.add_argument("--parties", default="", help="当事人信息")
    parser.add_argument("--cause", required=True, help="案由")
    parser.add_argument("--content", required=True, help="完整文书内容")
    parser.add_argument("--judgment-result", default="", help="裁判结果")
    parser.add_argument("--dispute-focus", default="", help="争议焦点")
    parser.add_argument("--legal-basis", default="", help="援引法条")
    parser.add_argument("--output-dir", default="outputs", help="输出目录")
    parser.add_argument("--dry-run", action="store_true", help="不写入文件，仅输出拟写入路径与内容摘要")
    parser.add_argument(
        "--on-collision",
        choices=["abort", "timestamp", "overwrite"],
        default="timestamp",
        help="目标文件已存在时的策略（默认 timestamp 避免静默覆盖）",
    )
    return parser


def _print_dry_run(args: argparse.Namespace, md_content: str) -> None:
    safe_name = sanitize_filename(args.case_no)
    default_path = os.path.join(args.output_dir, f"{safe_name}_案例详情.md")
    if args.on_collision == "abort" and os.path.exists(default_path):
        print(f"DRY_RUN_WOULD_ABORT:{default_path}", flush=True)
    path = dry_run_markdown_path(args.case_no, args.output_dir, args.on_collision)
    preview = md_content[:500].replace("\n", " ")
    print(f"DRY_RUN_PATH:{path}", flush=True)
    print(f"DRY_RUN_SUMMARY:chars={len(md_content)} preview={preview!r}", flush=True)


def main():
    args = build_parser().parse_args()
    md_content = convert_to_markdown(
        case_no=args.case_no,
        court=args.court,
        date=args.date,
        parties=args.parties,
        cause=args.cause,
        content=args.content,
        judgment_result=args.judgment_result,
        dispute_focus=args.dispute_focus,
        legal_basis=args.legal_basis,
    )
    if args.dry_run:
        _print_dry_run(args, md_content)
        return

    filepath = save_markdown(
        md_content, args.case_no, args.output_dir, on_collision=args.on_collision
    )
    print(f"FILE_PATH:{filepath}")


if __name__ == "__main__":
    main()
