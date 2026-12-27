#!/usr/bin/env python3
"""民事起诉状轻量交付门禁。退出码：0=通过；1=门禁拦截；2=输入错误。支持 md/txt/docx。"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.pleading_gate import check_pleading, run_pleading_gate

REQUIRED = [
    ("标题“民事起诉状”", r"民事起诉状"),
    ("原告信息", r"原告(?:（[^）]{0,20}）)?[：:]"),
    ("被告信息", r"被告(?:（[^）]{0,20}）)?[：:]"),
    ("诉讼请求章节", r"诉讼请求"),
    ("事实与理由章节", r"事实\s*[与和]\s*理由"),
    ("尾部“此致”", r"此\s*致"),
]


def check(args: argparse.Namespace, text: str) -> list[str]:
    return check_pleading(
        text,
        required=REQUIRED,
        request_re=r"诉讼请求(.*?)(?:事实\s*[与和]\s*理由)",
        request_min_len=15,
        request_short_msg="诉讼请求章节内容过短，疑似空壳",
        court_missing_msg="“此致”后缺少完整法院名称",
        signer_re=r"(?:具状人|原告)(?:（[^）]{0,20}）)?[：:]",
        signer_missing_msg="“此致”后缺少原告/具状人落款",
        role_values=(("原告", args.plaintiff), ("被告", args.defendant)),
        expected_amounts=args.amount,
        required_flags=re.MULTILINE,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="民事起诉状轻量交付门禁（机械检查，不判断法律正确性）")
    parser.add_argument("file", type=Path, help="待检查的 md/txt/docx 文件")
    parser.add_argument("--plaintiff", action="append", default=[], help="已确认的原告名称；多名可重复传入")
    parser.add_argument("--defendant", action="append", default=[], help="已确认的被告名称；多名可重复传入")
    parser.add_argument("--amount", action="append", default=[], help="必须与成稿一致的关键金额；可重复传入")
    return run_pleading_gate(
        parser,
        check,
        fail_header="GATE FAILED：民事起诉状未通过机械检查",
        pass_message="GATE PASSED：民事起诉状通过机械检查；不代表事实、法律或诉讼策略正确。",
    )


if __name__ == "__main__":
    raise SystemExit(main())
