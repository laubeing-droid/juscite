"""SSOT lightweight formal pleading gate shared by appeal, complaint, and enforcement validators."""

from __future__ import annotations

import argparse
import re
import sys
from pathlib import Path
from typing import Callable, List, Optional, Sequence, Tuple

from _common.legal_patterns import (
    CASE_NO_RE,
    COURT_RE,
    DATE_RE,
    PLACEHOLDER_RE,
    compact,
    extract_amounts,
    parse_amount,
)
from _common.validator_common import InputError, load_text_or_docx_xml

LAYOUT_TAG_RE = re.compile(r"【/?(?:居中|右对齐)】|</?(?:div|p|span)\b", re.IGNORECASE)


def check_pleading(
    text: str,
    *,
    required: Sequence[Tuple[str, str]],
    request_re: str,
    request_min_len: int,
    request_short_msg: str,
    court_missing_msg: str,
    signer_re: str,
    signer_missing_msg: str,
    require_case_no: Optional[str] = None,
    check_layout_tags: bool = True,
    role_values: Sequence[Tuple[str, Sequence[str]]] = (),
    case_nos: Sequence[str] = (),
    case_no_label: str = "案号",
    expected_amounts: Sequence[str] = (),
    extra_check: Optional[Callable[[str, List[str]], None]] = None,
    required_flags: int = re.MULTILINE | re.DOTALL,
) -> List[str]:
    errors: List[str] = []
    dense = compact(text)
    for label, pattern in required:
        if not re.search(pattern, text, required_flags):
            errors.append(f"缺少{label}")
    req_match = re.search(request_re, text, re.DOTALL)
    if req_match and len(compact(req_match.group(1))) < request_min_len:
        errors.append(request_short_msg)
    if require_case_no and not CASE_NO_RE.search(text):
        errors.append(require_case_no)
    tail_start = text.rfind("此致")
    tail = text[tail_start:] if tail_start >= 0 else ""
    if tail:
        if not COURT_RE.search(compact(tail)):
            errors.append(court_missing_msg)
        if not re.search(signer_re, tail):
            errors.append(signer_missing_msg)
    if not DATE_RE.search(tail):
        errors.append("缺少完整落款日期")
    placeholders = sorted({m.group(0) for m in PLACEHOLDER_RE.finditer(text)})
    if placeholders:
        errors.append("仍含占位符：" + "、".join(placeholders[:8]))
    if check_layout_tags and LAYOUT_TAG_RE.search(text):
        errors.append("仍含排版标记或 HTML 标签")
    _check_confirmed_values(dense, text, role_values, case_nos, case_no_label, expected_amounts, errors)
    if extra_check:
        extra_check(text, errors)
    return errors


def _check_confirmed_values(
    dense: str,
    text: str,
    role_values: Sequence[Tuple[str, Sequence[str]]],
    case_nos: Sequence[str],
    case_no_label: str,
    expected_amounts: Sequence[str],
    errors: List[str],
) -> None:
    for role, values in role_values:
        for value in values:
            if compact(value) not in dense:
                errors.append(f"已确认的{role}名称未出现在成稿：{value}")
    for case_no in case_nos:
        if compact(case_no) not in dense:
            errors.append(f"已确认的{case_no_label}未出现在成稿：{case_no}")
    present = extract_amounts(text)
    for raw in expected_amounts:
        if parse_amount(raw, error_cls=InputError) not in present:
            errors.append(f"已确认金额未出现在成稿：{raw}")


def run_pleading_gate(
    parser: argparse.ArgumentParser,
    checker: Callable[[argparse.Namespace, str], List[str]],
    *,
    fail_header: str,
    pass_message: str,
) -> int:
    args = parser.parse_args()
    try:
        errors = checker(args, load_text_or_docx_xml(args.file, error_cls=InputError))
    except InputError as exc:
        print(f"INPUT ERROR: {exc}", file=sys.stderr)
        return 2
    if errors:
        print(fail_header, file=sys.stderr)
        for item in errors:
            print(f"- {item}", file=sys.stderr)
        return 1
    print(pass_message)
    return 0
