#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Verbatim-consistency checker for a fictional legal case-file corpus.

Run from the case root, e.g.::

    python verify_casefile_consistency.py \
        --baseline "00-案件总览/案件事实设定表（内部基准）.md" \
        --docs "06-裁判文书/民事判决书（一审）.md" \
               "06-裁判文书/民事上诉状.md" \
               "06-裁判文书/民事判决书（二审）.md" \
        --min-cjk 1200 --max-cjk 3500

    # 05-庭审与代理词 (transcripts + briefs) plus a real-entity blacklist:
    python verify_casefile_consistency.py \
        --baseline "00-案件总览/案件事实设定表（内部基准）.md" \
        --docs "05-庭审与代理词/"*.md \
        --min-cjk 2000 --max-cjk 4000 \
        --blacklist "锦天城,金杜,中伦,天同,国浩,君合,大成"

Checks
  1. Every BINDING clause of the baseline must appear VERBATIM in at least one
     --docs file. A clause is binding when it is a '>' blockquote line that
     carries a money amount, starts with 一、二、…, or starts with 如不服.
     (This is the section the baseline marks 「判决书须逐条照抄」.)
  2. Per-doc: bytes / total chars / CJK 汉字数. NOTE 字数 == CJK count, NOT
     bytes — one Chinese char is 3 bytes in UTF-8, so wc -c inflates ~3x.
  3. Dumps every Chinese-capitalised amount (…元整 / …元角分) so the operator can
     eyeball it against the Arabic figure, and flags ASCII letters glued to a
     capital-numeral run (a known garbling mode, e.g. 'WU佰叁拾贰万伍仟元整').
  4. Per-doc: '# ' title on the first line, italic disclaimer on the last
     non-empty line.
  5. WARNs on money-ish tokens of 5+ digits written WITHOUT the mandatory two
     decimals ('4,325,000 元'). Legitimate when quoting a baseline 证据目录 /
     清单 line verbatim, so this is a warning, never a failure.
  6. Fails if any --blacklist term (real law firms / judges / companies, which a
     fictional corpus must never name) appears in a document.

Exit code 1 if a binding clause is missing anywhere, a garbling marker is found,
or a blacklist term appears; 0 otherwise.  No third-party dependencies.
"""

from __future__ import annotations

import argparse
import io
import os
import re
import sys

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
MONEY_RE = re.compile(r"\d[\d,]*\.\d{2}")
NUMBERED_RE = re.compile(r"^[一二三四五六七八九十]+、")
CAP_RE = re.compile(
    r"([零壹贰叁肆伍陆柒捌玖拾佰仟万亿]{2,}(?:元整|元[零壹贰叁肆伍陆柒捌玖拾佰仟万亿]{0,6}[角分]))"
)
MARKER_RE = re.compile(r"(WU|TODO|FIXME|待补|XXXX|XXXXXX)")
DISCLAIMER_KEY = "不构成法律意见"
# Money-ish token with 5+ digits NOT followed by '.' or another digit: i.e. an
# amount written without the mandatory two decimals ("4,325,000 元").
# "20,330,000.00 元" does not match, because '.' follows the digit run.
INT_MONEY_RE = re.compile(r"\d[\d,]{4,}(?![\d.])\s*元")


def read_text(path: str) -> str:
    with io.open(path, encoding="utf-8") as fh:
        return fh.read()


def plain_clause(raw_line: str) -> str:
    """' > **x**' -> 'x' ; verbatim text as it must appear in the document."""
    return raw_line.strip().lstrip(">").strip().replace("**", "")


def is_binding(clause: str) -> bool:
    if not clause:
        return False
    return (
        bool(MONEY_RE.search(clause))
        or bool(NUMBERED_RE.match(clause))
        or clause.startswith("如不服")
    )


def binding_clauses(baseline_text: str):
    out = []
    for raw in baseline_text.splitlines():
        if not raw.strip().startswith(">"):
            continue
        clause = plain_clause(raw)
        if is_binding(clause) and clause not in out:
            out.append(clause)
    return out


def check_binding(clauses, docs) -> bool:
    print("== 1. binding clauses (must be verbatim) ==")
    print("   clauses found in baseline: %d" % len(clauses))
    ok = True
    for c in clauses:
        hits = [os.path.basename(p) for p, t in docs.items() if c in t]
        if hits:
            print("   OK    %-46s <- %s" % (c[:44], ",".join(hits)))
        else:
            ok = False
            print("   MISS  %s" % c[:100])
    return ok


def check_doc(path: str, text: str, min_cjk: int, max_cjk: int, blacklist=()) -> bool:
    ok = True
    name = os.path.basename(path)
    data = text.encode("utf-8")
    cjk = len(CJK_RE.findall(text))
    print("\n-- %s" % name)
    print("   bytes=%d  chars=%d  CJK 汉字数=%d" % (len(data), len(text), cjk))
    if min_cjk or max_cjk:
        if min_cjk and cjk < min_cjk:
            print("   WARN  汉字数低于目标下限 %d" % min_cjk)
        if max_cjk and cjk > max_cjk:
            print("   WARN  汉字数高于目标上限 %d (RAG 可接受约 +25%%)" % max_cjk)

    lines = [ln for ln in text.splitlines() if ln.strip()]
    if lines and lines[0].startswith("# "):
        print("   title: %s" % lines[0])
    else:
        ok = False
        print("   MISS  首行必须是 '# 标题'")

    if lines and DISCLAIMER_KEY in lines[-1]:
        print("   footer OK")
    else:
        ok = False
        print("   MISS  末行缺少虚构声明（含「%s」）" % DISCLAIMER_KEY)

    caps = CAP_RE.findall(text)
    if caps:
        print("   capitalised amounts (核对与阿拉伯数字是否一致):")
        for c in caps:
            print("      %s" % c)

    for m in re.finditer(r"[A-Za-z]{1,4}" + CAP_RE.pattern, text):
        ok = False
        print("   BAD   大写金额前粘连拉丁字母: %r" % m.group(0))

    for m in MARKER_RE.finditer(text):
        ok = False
        print("   BAD   可疑占位/坏字符: %r" % m.group(0))

    int_money = sorted({m.group(0).strip() for m in INT_MONEY_RE.finditer(text)})
    if int_money:
        print("   WARN  金额未保留两位小数（正文要求 x,xxx,xxx.00 元；"
              "若系逐字照抄基准的证据目录/清单原文则可忽略）:")
        for v in int_money:
            print("      %s" % v)

    for term in blacklist:
        if term and term in text:
            ok = False
            print("   BAD   出现真实主体名称/黑名单词: %r" % term)

    return ok


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        description="Verbatim/字数/大写 amount/黑名单 checker for a legal case corpus.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("--baseline", required=True, help="案件事实设定表（内部基准）.md")
    ap.add_argument("--docs", nargs="+", required=True, help="要校验的文书（可多份）")
    ap.add_argument("--min-cjk", type=int, default=0, help="每份文书的汉字数下限")
    ap.add_argument("--max-cjk", type=int, default=0, help="每份文书的汉字数上限")
    ap.add_argument(
        "--blacklist",
        default="",
        help="逗号分隔的真实主体名称黑名单（律所/法官/企业），命中即 FAIL",
    )
    args = ap.parse_args(argv)

    missing = [p for p in [args.baseline] + args.docs if not os.path.isfile(p)]
    if missing:
        for p in missing:
            print("ERROR: file not found: %s" % p, file=sys.stderr)
        return 2

    docs = {p: read_text(p) for p in args.docs}
    baseline = read_text(args.baseline)
    blacklist = [t.strip() for t in (args.blacklist or "").split(",") if t.strip()]

    ok = check_binding(binding_clauses(baseline), docs)
    for p in args.docs:
        ok &= check_doc(p, docs[p], args.min_cjk, args.max_cjk, blacklist)

    print("\n== RESULT: %s ==" % ("PASS" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
