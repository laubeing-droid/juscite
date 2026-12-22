# -*- coding: utf-8 -*-
"""Corpus final check: arithmetic closure + date chain + figure distribution + compliance.

Usage: python verify_all.py <corpus-root>
Exit code 0 = every assertion passed; 1 = at least one failure (so CI / re-runs are meaningful).

Replace the block marked PROJECT FACTS per corpus. Everything below §4 is generic.
"""
import os
import re
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else "."
SKIP_DIRS = {"_tools", "_Word版本", ".git"}
FAIL = []


def check(label, ok, detail=""):
    print("  %s %s%s" % ("[OK]" if ok else "[XX]", label, ("  " + detail) if detail else ""))
    if not ok:
        FAIL.append(label)


def eq(label, a, b, tol=0.01):
    check(label, abs(a - b) <= tol, "%s = %s" % (format(a, ",.2f"), format(b, ",.2f")))


def read_all():
    blobs = {}
    for base, dirs, names in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for n in sorted(names):
            if n.endswith((".md", ".py", ".txt")):
                p = os.path.join(base, n)
                with open(p, encoding="utf-8") as fh:
                    blobs[os.path.relpath(p, ROOT).replace(os.sep, "/")] = fh.read()
    return blobs


def main():
    blobs = read_all()
    alltext = "\n".join(blobs.values())

    # ===== PROJECT FACTS: rewrite this block for each corpus =========================
    print("\n【一】money chain closure")
    eq("delivered - paid = claimed", 102368742.65 - 78300000.00, 24068742.65)
    eq("undisputed + disputed = adjudged", 13850000.00 + 6480000.00, 20330000.00)
    eq("category amounts sum to disputed total", 1850000 + 1260000 + 1000000 + 690000, 4800000)
    eq("undisputed is reproducible", 92150000.00 - 78300000.00, 13850000.00)

    print("\n【二】derived figures reproduce from their own formula")
    # base x rate / 365 x whole days == stated interest   <-- the defect class to guard
    eq("principal x rate / 365 x days = interest", 19266000 * 0.0345 / 365 * 235, 427942.73)
    eq("principal + interest + fee = enforcement target",
       19266000.00 + 427942.73 + 130143.00, 19824085.73)
    eq("target + residuals = total recovered", 19824085.73 + 332744.82, 20156830.55)
    eq("instalments sum to total recovered", 6000000.00 + 14156830.55, 20156830.55)
    eq("settlement确认额 + agreed interest = total recovered", 19900000.00 + 256830.55, 20156830.55)
    eq("penalty interest = base x 1.75‱ x days", 19396143.00 * 0.000175 * 88, 298700.60, tol=1.0)

    print("\n【三】downstream derivations stay closed")
    eq("total x 8% = contingent fee", 20156830.55 * 0.08, 1612546.44)
    eq("fees sum", 280000.00 + 1612546.44, 1892546.44)
    eq("total - all costs = net recovery", 20156830.55 - 2004419.94, 18152410.61)

    print("\n【四】date chain (each step must follow its precondition)")
    for d in ["2024 年 11 月 20 日", "2024 年 12 月 10 日", "2024 年 12 月 20 日",
              "2024 年 12 月 21 日", "2024 年 12 月 23 日"]:
        check("date present: %s" % d, d in alltext)
    for stale in ["428,650.32", "19,824,793.32", "2024 年 12 月 5 日"]:
        check("superseded value cleared: %s" % stale, stale not in alltext)

    print("\n【五】key figures propagate across documents")
    for k, minimum in {"19,266,000.00": 8, "24,068,742.65": 8, "4,800,000.00": 6,
                       "20,156,830.55": 5, "427,942.73": 5}.items():
        n = sum(1 for t in blobs.values() if k in t)
        check("%-16s in %d file(s) (>=%d)" % (k, n, minimum), n >= minimum)

    print("\n【六】compliance")
    check("every .md carries the fictitious-case banner",
          all("虚构案例" in t for k, t in blobs.items() if k.endswith(".md")))
    check("no real institution names", not any(w in alltext for w in ["金杜", "君合", "中伦"]))
    check("one case-number format per instance",
          len(set(re.findall(r"\(\d{4}\)[\u4e00-\u9fff0-9]*号", alltext))) == 3)
    check("no unfinished placeholders", not any(w in alltext for w in ["待填", "TODO"]))
    # ===== end PROJECT FACTS =========================================================

    print("\n" + "=" * 60)
    if FAIL:
        print("%d assertion(s) FAILED:" % len(FAIL))
        for f in FAIL:
            print("  - %s" % f)
        sys.exit(1)
    print("all checks passed (closure / date chain / distribution / compliance)")


if __name__ == "__main__":
    main()
