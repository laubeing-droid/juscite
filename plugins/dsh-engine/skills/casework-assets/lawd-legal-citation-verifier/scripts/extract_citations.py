#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""extract_citations.py — 从中文法律文本中提取法条引用与案号，输出 JSON。仅依赖标准库。"""

import argparse
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.legal_patterns import CASE_NO_STRICT_RE

_CN_NUM = "零〇一二三四五六七八九十百千"
_NUM = "[" + _CN_NUM + "0-9０-９]"
_ARTICLE = (
    "第" + _NUM + "+条"
    "(?:之[" + _CN_NUM + "]+)?"
    "(?:第" + _NUM + "+款)?"
    "(?:第[（(]?" + _NUM + "+[）)]?项)?"
)
LAW_CITATION_RE = re.compile(r"(《[^《》\n]{1,80}》)\s*(" + _ARTICLE + ")")
_SENTENCE_END_RE = re.compile(r"[。；！？!?;\n]")


def _snippet_after(text: str, end: int, max_len: int = 120) -> str:
    seg = text[end : end + 200].lstrip("，,、：: \u3000\t")
    m = _SENTENCE_END_RE.search(seg)
    if m:
        seg = seg[: m.start() + 1]
    return seg.strip()[:max_len]


def _normalize_case_no(raw: str) -> str:
    s = raw.strip()
    for ch in "（〔［【":
        s = s.replace(ch, "(")
    for ch in "）〕］】":
        s = s.replace(ch, ")")
    return re.sub(r"\s+", "", s)


def extract(text: str) -> dict:
    law_citations, seen_laws = [], set()
    for m in LAW_CITATION_RE.finditer(text):
        law_name, article_no = m.group(1)[1:-1], m.group(2)
        if (law_name, article_no) in seen_laws:
            continue
        seen_laws.add((law_name, article_no))
        law_citations.append({
            "law_name": law_name,
            "article_no": article_no,
            "snippet": _snippet_after(text, m.end()),
        })

    case_citations, seen_cases = [], set()
    for m in CASE_NO_STRICT_RE.finditer(text):
        case_no = _normalize_case_no(m.group(0))
        if case_no in seen_cases:
            continue
        seen_cases.add(case_no)
        case_citations.append({"case_no": case_no})

    return {"law_citations": law_citations, "case_citations": case_citations}


def main():
    parser = argparse.ArgumentParser(
        description="从中文法律文本中提取法条引用（《法规名》第X条，支持中文数字条号）与案号（如 (2023)京01民终5678号），输出 JSON 到 stdout。"
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--text", help="待提取的法律文本（直接传入字符串）")
    group.add_argument("--file", help="包含法律文本的文件路径（UTF-8 编码）")
    args = parser.parse_args()

    if args.text is not None:
        text = args.text
    else:
        try:
            text = Path(args.file).read_text(encoding="utf-8")
        except OSError as exc:
            print(f"无法读取文件: {exc}", file=sys.stderr)
            sys.exit(1)

    print(json.dumps(extract(text), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
