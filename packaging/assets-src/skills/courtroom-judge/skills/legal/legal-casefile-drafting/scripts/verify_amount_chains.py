#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Amount-chain / cross-document self-consistency checker for a case corpus.

Companion to ``verify_casefile_consistency.py``.  That script checks verbatim
baseline clauses, CJK counts, capitalised amounts, garbling markers and
blacklisted real entities.  THIS script checks the other half of the corpus
contract — 「算术自洽」: that the numbers in each document actually ADD UP, and
that sibling documents quote the SAME figures.

    python verify_amount_chains.py --spec amount-chains.json
    python verify_amount_chains.py --spec amount-chains.json --quiet

Spec format (worked example: ``templates/amount-chains.example.json``)::

    {
      "docs": {"证7": "03-证据材料/证据三-工程结算书及送审明细.md"},
      "groups": [
        {"name": "结算汇总表",
         "items": {"分部分项工程费": 78650000.00, "措施项目费": 8420000.00},
         "total": 102368742.65,
         "appear_in": ["证7"]}
      ],
      "derivations": [
        {"name": "核减差额", "expr": "102368742.65 - 92150000.00",
         "expected": 10218742.65}
      ],
      "required_strings":  {"证7": ["证 7", "102,368,742.65"]},
      "forbidden_strings": {"证7": ["泽信律师事务所"]}
    }

Checks
  1. ``groups``: Σ items == total (float tolerance 0.005).  Each item and the
     total is also rendered as ``x,xxx,xxx.00`` and must literally appear in the
     named documents (default: every doc) — so a right sum with a wrong figure in
     the text still FAILS.
  2. ``derivations``: safe arithmetic evaluation of ``expr`` == ``expected``.
     Only numbers and + - * / ** are allowed (ast-whitelisted, no builtins).
  3. ``required_strings``: per doc, every listed literal must be present.  Use it
     to pin编号/日期/人名/备案号/页码 that the task mandated.
  4. ``forbidden_strings``: per doc, nothing listed may appear (real law firms,
     judges, companies).
  5. Per-doc sanity: bytes, total chars, CJK 汉字数 (字数 == CJK count, NOT
     bytes), ``# `` title on line 1, italic disclaimer on the last non-empty line.

Exit code 1 on any FAIL.  No third-party dependencies.
"""

from __future__ import annotations

import argparse
import ast
import io
import json
import os
import re
import sys

CJK_RE = re.compile(r"[\u4e00-\u9fff]")
DISCLAIMER_KEY = "不构成法律意见"
TOL = 0.005

_ALLOWED_NODES = (
    ast.Expression, ast.BinOp, ast.Constant, ast.UnaryOp,
    ast.Add, ast.Sub, ast.Mult, ast.Div, ast.Pow, ast.USub, ast.UAdd,
)


def safe_arith(expr: str) -> float:
    """Evaluate an arithmetic-only expression; reject anything else."""
    try:
        node = ast.parse(expr, mode="eval")
    except SyntaxError as exc:
        raise ValueError("表达式语法错误: %s (%s)" % (expr, exc))
    for n in ast.walk(node):
        if not isinstance(n, _ALLOWED_NODES):
            raise ValueError("表达式中不允许 %s（仅支持数字与 + - * / **）"
                             % type(n).__name__)
        if isinstance(n, ast.Constant) and not isinstance(n.value, (int, float)):
            raise ValueError("表达式中只允许数字常量: %r" % (n.value,))
    return float(eval(compile(node, "<spec>", "eval"), {"__builtins__": {}}, {}))


def money(v: float) -> str:
    """The corpus's mandatory rendering: thousands separators + two decimals."""
    return "{:,.2f}".format(round(float(v) + 1e-9, 2))


def read_text(path: str) -> str:
    with io.open(path, encoding="utf-8") as fh:
        return fh.read()


def relabel(g) -> str:
    return g.get("name", "(unnamed)")


def check_group(g, docs, quiet) -> bool:
    name = relabel(g)
    items = g.get("items") or {}
    total = float(g.get("total", 0.0))
    s = round(sum(float(v) for v in items.values()) + 1e-9, 2)
    ok = abs(s - total) < TOL
    print("[group] %s" % name)
    print("    Σ items = %s | declared total = %s | %s"
          % (money(s), money(total),
             "PASS" if ok else "FAIL (差 %s)" % money(s - total)))
    targets = g.get("appear_in") or list(docs)
    for label, v in list(items.items()) + [("total", total)]:
        tok = money(v)
        for d in targets:
            if d not in docs:
                ok = False
                print("    FAIL  spec 引用了未在 docs 中定义的文档: %s" % d)
            elif tok not in docs[d]:
                ok = False
                print("    FAIL  %s 的金额 %s 未出现在文档 %s" % (label, tok, d))
    return ok


def check_derivation(d, quiet) -> bool:
    name = relabel(d)
    expr = d.get("expr", "")
    expected = float(d.get("expected", 0.0))
    try:
        got = safe_arith(expr)
    except ValueError as exc:
        print("[deriv] %s\n    FAIL  %s" % (name, exc))
        return False
    ok = abs(got - expected) < TOL
    print("[deriv] %s" % name)
    print("    %s = %s | expected %s | %s"
          % (expr, money(got), money(expected),
             "PASS" if ok else "FAIL (差 %s)" % money(got - expected)))
    return ok


def check_strings(spec_map, docs, kind, quiet) -> bool:
    ok = True
    for tag, terms in (spec_map or {}).items():
        if tag not in docs:
            ok = False
            print("[%s] spec 引用了未定义的文档: %s" % (kind, tag))
            continue
        text = docs[tag]
        miss = [t for t in terms if t not in text]
        if kind == "required":
            if miss:
                ok = False
                print("[required] %s 缺失 %d 项: %s" % (tag, len(miss), miss))
            elif not quiet:
                print("[required] %s: %d 项全部命中" % (tag, len(terms)))
        else:
            hits = [t for t in terms if t in text]
            if hits:
                ok = False
                print("[forbidden] %s 出现禁用词: %s" % (tag, hits))
    return ok


def check_doc_sanity(tag, path, text, quiet) -> bool:
    ok = True
    data = text.encode("utf-8")
    cjk = len(CJK_RE.findall(text))
    lines = [ln for ln in text.splitlines() if ln.strip()]
    if not quiet:
        print("[doc] %s  %s" % (tag, os.path.basename(path)))
        print("    bytes=%d  chars=%d  CJK 汉字数=%d  lines=%d"
              % (len(data), len(text), cjk, len(lines)))
    if not (lines and lines[0].startswith("# ")):
        ok = False
        print("[doc] %s FAIL 首行必须是 '# 标题'" % tag)
    if not (lines and DISCLAIMER_KEY in lines[-1]):
        ok = False
        print("[doc] %s FAIL 末行缺少虚构声明（须含「%s」）" % (tag, DISCLAIMER_KEY))
    return ok


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        description="金额链条自洽 + 跨文书一致性校验（case corpus）。",
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("--spec", required=True, help="amount-chains JSON 规格文件")
    ap.add_argument("--base", default="", help="case 根目录（spec 内路径为相对路径时使用）")
    ap.add_argument("--quiet", action="store_true", help="只打印 FAIL 与汇总")
    args = ap.parse_args(argv)

    with io.open(args.spec, encoding="utf-8") as fh:
        spec = json.load(fh)

    docs = {}
    missing = []
    for tag, p in (spec.get("docs") or {}).items():
        full = p if os.path.isabs(p) or not args.base else os.path.join(args.base, p)
        if not os.path.isfile(full):
            missing.append(full)
            continue
        docs[tag] = read_text(full)
    if missing:
        for p in missing:
            print("ERROR: 文件不存在: %s" % p, file=sys.stderr)
        return 2
    if not docs:
        print("ERROR: spec 的 docs 为空", file=sys.stderr)
        return 2

    ok = True
    for g in spec.get("groups") or []:
        ok &= check_group(g, docs, args.quiet)
    for d in spec.get("derivations") or []:
        ok &= check_derivation(d, args.quiet)
    ok &= check_strings(spec.get("required_strings"), docs, "required", args.quiet)
    ok &= check_strings(spec.get("forbidden_strings"), docs, "forbidden", args.quiet)
    for tag, p in (spec.get("docs") or {}).items():
        if tag in docs:
            ok &= check_doc_sanity(tag, p, docs[tag], args.quiet)

    print("\n== RESULT: %s ==" % ("PASS" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
