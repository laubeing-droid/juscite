#!/usr/bin/env python3
"""民事上诉状轻量交付门禁。退出码：0=通过；1=门禁拦截；2=输入错误。支持 md/txt/docx。"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.pleading_gate import check_pleading, run_pleading_gate

REQUIRED = [
    ("标题“民事上诉状”", r"民事上诉状"),
    ("上诉人信息", r"上诉人(?:（[^）]{0,20}）)?[：:]"),
    ("被上诉人信息", r"被上诉人(?:（[^）]{0,20}）)?[：:]"),
    ("上诉请求章节", r"上诉请求"),
    ("上诉理由章节", r"(?:事实\s*[与和]\s*理由|上诉理由)"),
    ("不服原审裁判的起因表述", r"不服[^。；;]{0,180}(?:判决|裁定)"),
    ("尾部“此致”", r"此\s*致"),
]


def check(args: argparse.Namespace, text: str) -> list[str]:
    return check_pleading(
        text,
        required=REQUIRED,
        request_re=r"上诉请求(.*?)(?:事实\s*[与和]\s*理由|上诉理由)",
        request_min_len=15,
        request_short_msg="上诉请求章节内容过短，疑似空壳",
        court_missing_msg="“此致”后缺少完整二审法院名称",
        signer_re=r"上诉人(?:（[^）]{0,20}）)?[：:]",
        signer_missing_msg="“此致”后缺少上诉人落款",
        require_case_no="缺少格式完整的一审案号",
        role_values=(("上诉人", args.appellant), ("被上诉人", args.appellee)),
        case_nos=args.case_no,
        case_no_label="一审案号",
        expected_amounts=args.amount,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="民事上诉状轻量交付门禁（机械检查，不判断法律正确性）")
    parser.add_argument("file", type=Path, help="待检查的 md/txt/docx 文件")
    parser.add_argument("--appellant", action="append", default=[], help="已确认的上诉人名称；可重复")
    parser.add_argument("--appellee", action="append", default=[], help="已确认的被上诉人名称；可重复")
    parser.add_argument("--case-no", action="append", default=[], help="已确认的一审案号；可重复")
    parser.add_argument("--amount", action="append", default=[], help="必须与成稿一致的关键金额；可重复")
    return run_pleading_gate(
        parser,
        check,
        fail_header="GATE FAILED：民事上诉状未通过机械检查",
        pass_message="GATE PASSED：民事上诉状通过机械检查；不代表事实、法律或上诉策略正确。",
    )


if __name__ == "__main__":
    raise SystemExit(main())
