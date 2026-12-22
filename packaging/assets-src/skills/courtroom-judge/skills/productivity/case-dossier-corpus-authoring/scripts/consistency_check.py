# -*- coding: utf-8 -*-
"""Corpus consistency scan: money frequency, identifiers, banned words, placeholders.

Usage: python consistency_check.py <corpus-root> [--ext .md,.py]

Reports (never modifies anything):
  【一】money distribution      — amounts appearing in <=2 files are usually invented detail;
                                 a *critical* amount in 1-2 files means it was never propagated
  【二】identifier distribution — case numbers / codes must have exactly one spelling
  【三】key entity coverage     — entities that appear in zero files (typos, renames)
  【四】banned content          — real institutions / real place prefixes
  【五】placeholder residue     — unfilled placeholders (redacted IDs are NOT placeholders)

Edit KEY_ENTITIES / FORBIDDEN / KEY_AMOUNTS per corpus before running.
"""
import collections
import os
import re
import sys

ROOT = sys.argv[1] if len(sys.argv) > 1 else "."
SKIP_DIRS = {"_tools", "_Word版本", ".git"}

MONEY = re.compile(r"(?<![\d,.])(\d{1,3}(?:,\d{3}){1,}(?:\.\d{2})?)(?![\d,])")
CASE_NO = re.compile(r"\(\d{4}\)[\u4e00-\u9fff0-9]*号")
CHECKSUM = re.compile(r"\([A-Za-z\u4e00-\u9fff]{0,6}\d{4}\u5e74?\d*\)")  # other id-ish forms

# Words that must never appear (real firms/institutions, real place prefixes that imply real entities)
FORBIDDEN = ["金杜", "君合", "中伦", "大成律师", "国浩", "锦天城"]
# Entities whose presence per file matters (a zero count = rename or typo somewhere)
KEY_ENTITIES = ["恒远建筑工程有限公司", "嘉盛置业有限公司", "浙江泽信律师事务所", "王海涛"]
# Placeholders that are genuinely unfinished (「（略）」 is legitimate extract brevity — not included)
PLACEHOLDERS = ["TODO", "待填", "某某", "【】", "（待填）"]
# An x-run is a placeholder only when NO digit sits within +-12 chars (otherwise it is a redacted id)
UNSIGNED_X = re.compile(r"(?<![0-9A-Za-z])[xX]{3,}(?![0-9A-Za-z])")
# Amount your corpus depends on and whose propagation you want to assert
KEY_AMOUNTS = ["19,266,000.00", "20,330,000.00", "24,068,742.65"]


def iter_files(exts=(".md", ".py", ".txt")):
    for base, dirs, names in os.walk(ROOT):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for n in sorted(names):
            if n.endswith(exts):
                yield os.path.join(base, n)


def main():
    files, money, case_hits = [], collections.defaultdict(list), collections.Counter()
    entities, forbidden, placeholders = collections.Counter(), [], []
    total_bytes = 0

    for path in iter_files():
        rel = os.path.relpath(path, ROOT).replace(os.sep, "/")
        with open(path, encoding="utf-8") as fh:
            text = fh.read()
        files.append(rel)
        total_bytes += len(text.encode("utf-8"))
        for m in MONEY.finditer(text):
            money[m.group(1)].append(rel)
        for m in CASE_NO.finditer(text):
            case_hits[m.group(0)] += 1
        for e in KEY_ENTITIES:
            if e in text:
                entities[e] += 1
        for f in FORBIDDEN:
            if f in text:
                i = text.find(f)
                forbidden.append("%s → %r" % (rel, text[max(0, i - 20):i + 20].replace("\n", " ")))
        for p in PLACEHOLDERS:
            if p in text:
                placeholders.append("%s → %s" % (rel, p))
        for m in UNSIGNED_X.finditer(text):
            ctx = text[max(0, m.start() - 12):m.end() + 12]
            if re.search(r"\d", ctx):
                continue  # redacted account/grading code, not a placeholder
            placeholders.append("%s → 未填占位符 %s" % (rel, m.group(0)))

    print("=" * 74)
    print("files: %d    text: %d bytes (%.1f KB)" % (len(files), total_bytes, total_bytes / 1024))
    print("=" * 74)

    print("\n【一】money distribution — amounts appearing in <=2 files (verify each)")
    rare = {k: v for k, v in money.items() if len(v) <= 2 and "," in k}
    for k in sorted(rare, key=lambda x: -len(rare[x])):
        print("  %-18s %2d file(s)  %s" % (k, len(rare[k]), "; ".join(sorted(set(rare[k]))[:3])))
    print("  (%d low-frequency among %d distinct amounts)" % (len(rare), len(money)))

    print("\n【二】key-amount propagation")
    for k in KEY_AMOUNTS:
        print("  %-18s appears in %d file(s)" % (k, len(set(money.get(k, [])))))

    print("\n【三】identifier distribution")
    for k, v in case_hits.most_common():
        print("  %-30s %d" % (k, v))

    print("\n【四】entity coverage (0 = missing everywhere)")
    for e in KEY_ENTITIES:
        print("  %-24s %d file(s)%s" % (e, entities[e], "  <-- CHECK" if entities[e] == 0 else ""))

    print("\n【五】banned content")
    print("  " + ("\n  ".join(forbidden[:20]) if forbidden else "none"))

    print("\n【六】placeholder residue")
    print("  " + ("\n  ".join(placeholders[:20]) if placeholders else "none"))

    print("\n【七】file inventory")
    for rel in files:
        print("  %8d B  %s" % (os.path.getsize(os.path.join(ROOT, rel)), rel))
    print("\ntotal: %d files, %d bytes" % (len(files), total_bytes))


if __name__ == "__main__":
    main()
