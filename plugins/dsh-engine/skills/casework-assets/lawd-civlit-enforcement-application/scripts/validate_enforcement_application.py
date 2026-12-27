#!/usr/bin/env python3
"""强制执行申请书轻量交付门禁；不计算利息，也不判断法律正确性。退出码：0=通过；1=拦截；2=输入错误。"""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import to_amount
from _common.pleading_gate import check_pleading, run_pleading_gate
from _common.validator_common import InputError

TOTAL_RE = re.compile(
    r"(?:执行标的总额|申请执行总额|申请执行金额|请求执行金额|执行请求总额)\s*[：:]?\s*"
    r"(?:人民币\s*|[￥¥]\s*)?([0-9][0-9,]*(?:\.\d+)?)\s*(万)?\s*元"
)
REQUIRED = [
    ("标题“强制执行申请书”", r"强制执行申请书"),
    ("申请执行人信息", r"申请执行人[：:]"),
    ("被执行人信息", r"被执行人[：:]"),
    ("执行请求/申请事项章节", r"(?:执行请求|申请事项|请求事项)"),
    ("事实与理由章节", r"事实\s*[与和]\s*理由"),
    ("执行依据类型", r"(?:判决书|民事判决|裁定书|民事裁定|调解书|仲裁裁决书|公证债权文书|支付令)"),
    ("尾部“此致”", r"此\s*致"),
    ("附件/附项", r"(?:附件(?:清单)?|附[：:])"),
    ("AI辅助与非法律意见声明", r"(?:AI\s*辅助生成|人工智能辅助生成)[\s\S]{0,160}(?:不构成正式法律意见|金额计算仅供参考)"),
]


def _check_total_consistency(text: str, errors: list[str]) -> None:
    totals = {to_amount(raw, unit, error_cls=InputError) for raw, unit in TOTAL_RE.findall(text)}
    if len(totals) > 1:
        values = "、".join(f"{v}元" for v in sorted(totals))
        errors.append(f"执行总额前后不一致：{values}")


def check(args: argparse.Namespace, text: str) -> list[str]:
    return check_pleading(
        text,
        required=REQUIRED,
        request_re=r"(?:执行请求|申请事项|请求事项)(.*?)(?:事实\s*[与和]\s*理由)",
        request_min_len=20,
        request_short_msg="执行请求章节内容过短，疑似空壳",
        court_missing_msg="“此致”后缺少完整执行法院名称",
        signer_re=r"申请执行人(?:（[^）]{0,20}）)?[：:]",
        signer_missing_msg="“此致”后缺少申请执行人落款",
        require_case_no="缺少格式完整的执行依据案号",
        check_layout_tags=False,
        role_values=(("申请执行人", args.applicant), ("被执行人", args.respondent)),
        case_nos=args.case_no,
        case_no_label="执行依据案号",
        expected_amounts=args.amount,
        extra_check=_check_total_consistency,
        required_flags=re.MULTILINE | re.DOTALL | re.IGNORECASE,
    )


def main() -> int:
    parser = argparse.ArgumentParser(description="强制执行申请书轻量交付门禁（不计算利息，不判断法律正确性）")
    parser.add_argument("file", type=Path, help="待检查的 md/txt/docx 文件")
    parser.add_argument("--applicant", action="append", default=[], help="已确认的申请执行人名称；可重复")
    parser.add_argument("--respondent", action="append", default=[], help="已确认的被执行人名称；可重复")
    parser.add_argument("--case-no", action="append", default=[], help="已确认的执行依据案号；可重复")
    parser.add_argument("--amount", action="append", default=[], help="必须与成稿一致的关键金额；可重复")
    return run_pleading_gate(
        parser,
        check,
        fail_header="GATE FAILED：强制执行申请书未通过机械检查",
        pass_message="GATE PASSED：强制执行申请书通过机械检查；不代表事实、法律、金额或利息计算正确。",
    )


if __name__ == "__main__":
    raise SystemExit(main())
