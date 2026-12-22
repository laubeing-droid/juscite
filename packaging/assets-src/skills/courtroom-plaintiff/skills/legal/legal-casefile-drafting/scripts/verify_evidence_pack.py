#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""03-证据材料 evidence-pack verifier (fictitious Chinese case corpus).

Run this INSTEAD of eyeballing a freshly written evidence pack. Checks, per .md file:
  * starts with a `# ` heading
  * last non-empty line is the standard fictitious-case disclaimer
  * 字数 = CJK codepoints (NOT bytes, NOT `wc -c`) against an optional band
  * required tokens (evidence number, 文号, key dates/amounts) are present
  * blacklist of real firms / judges is absent
  * WARN on amounts written without two decimals (e.g. `4,325,000 元`)
and, with `--sum`, re-adds invoice/ledger line items against the stated 合计.

Usage:
  python verify_evidence_pack.py <dir> [--band 1500-2400]
      [--tokens "证 15,安泰监字〔2022〕第 041 号,386,000.00"]
      [--blacklist "泽信,正衡,沈立群,方凯"]
  python verify_evidence_pack.py --sum 98500 76000 85600 62400 63500 --expect 386000

Exit code 1 if anything FAILed (0 if only WARNs).
"""
import argparse
import io
import os
import re
import sys

try:  # keep Chinese output readable on a Windows (gbk) console
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

DISCLAIMER = "*本文件为虚构案例材料，仅用于 RAG 知识库与法律实务演练，不构成法律意见。*"
MISSING_DECIMALS = re.compile(r"\d[\d,]{4,}(?![\d.])\s*元")


def cjk(text):
    """字数 = 汉字数. One CJK char is 3 bytes in UTF-8, so `wc -c` overstates ~3x."""
    return len(re.findall(r"[\u4e00-\u9fff]", text))


def check_sum(values, expect):
    total = sum(values)
    ok = abs(total - expect) < 0.005
    print("SUM   count={} total={:,.2f} expect={:,.2f} -> {}".format(
        len(values), total, expect, "OK" if ok else "FAIL"))
    return ok


def verify_file(path, band, tokens, blacklist):
    text = io.open(path, encoding="utf-8").read()
    name = os.path.basename(path)
    problems, warns = [], []

    if not text.startswith("# "):
        problems.append("does not start with a '# ' heading")
    body = text.rstrip()
    if not body.endswith(DISCLAIMER):
        problems.append("last line is not the standard disclaimer")

    n = cjk(text)
    if band:
        lo, hi = band
        if n < lo or n > hi:
            problems.append("字数 {} outside band {}-{}".format(n, lo, hi))

    for tok in tokens:
        if tok and tok not in text:
            problems.append("missing required token: {!r}".format(tok))

    for bad in blacklist:
        if bad and bad in text:
            problems.append("blacklisted name present: {!r}".format(bad))

    for m in MISSING_DECIMALS.finditer(text):
        warns.append("amount without two decimals: {}".format(m.group(0).strip()))

    status = "FAIL" if problems else ("WARN" if warns else "OK")
    print("{}  {}  (bytes={}, 汉字={})".format(status, name, len(text.encode("utf-8")), n))
    for p in problems:
        print("        ! " + p)
    for w in warns[:5]:
        print("        ~ " + w)
    if len(warns) > 5:
        print("        ~ ... {} more".format(len(warns) - 5))
    return not problems


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("target", nargs="?", help="directory holding the evidence .md files")
    ap.add_argument("--band", help="CJK char band, e.g. 1500-2400")
    ap.add_argument("--tokens", default="", help="comma-separated must-appear strings")
    ap.add_argument("--blacklist", default="", help="comma-separated forbidden names")
    ap.add_argument("--sum", dest="sums", nargs="*", type=float, default=None,
                    help="line-item amounts to re-add")
    ap.add_argument("--expect", type=float, default=None, help="stated 合计 for --sum")
    args = ap.parse_args()

    ok = True

    if args.sums is not None:
        if args.expect is None:
            print("FAIL  --sum given without --expect")
            ok = False
        else:
            ok &= check_sum(args.sums, args.expect)

    if args.target:
        band = None
        if args.band:
            lo, hi = (int(x) for x in args.band.split("-"))
            band = (lo, hi)
        tokens = [t.strip() for t in args.tokens.split(",") if t.strip()]
        blacklist = [b.strip() for b in args.blacklist.split(",") if b.strip()]
        files = sorted(f for f in os.listdir(args.target) if f.endswith(".md"))
        if not files:
            print("FAIL  no .md files in {}".format(args.target))
            ok = False
        for f in files:
            ok &= verify_file(os.path.join(args.target, f), band, tokens, blacklist)
    elif args.sums is None:
        ap.print_help()
        return 2

    print("\nRESULT: {}".format("ALL CHECKS PASSED" if ok else "DEFECTS FOUND"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
