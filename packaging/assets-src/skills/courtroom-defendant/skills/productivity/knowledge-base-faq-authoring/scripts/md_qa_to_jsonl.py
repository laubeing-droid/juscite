#!/usr/bin/env python3
"""Markdown Q&A doc -> KB export: JSONL + JSON array + CSV, for RAG ingestion.

Input format expected (see the parent skill for the full template):

    ## 一、Section title
    ### Q1. Question text?
    Answer body: paragraphs, tables, code, lists.
    ### Q2. Next question?
    ...

Usage:
    python md_qa_to_jsonl.py FAQ.md                       # writes .jsonl + .json + .csv
    python md_qa_to_jsonl.py FAQ.md --formats jsonl       # only FAQ.jsonl
    python md_qa_to_jsonl.py FAQ.md -o out.jsonl          # explicit JSONL path (siblings get the same stem)
    python md_qa_to_jsonl.py FAQ.md --check               # validate only, no write
    python md_qa_to_jsonl.py FAQ.md --check --expect 54   # also assert pair count

All three formats are emitted by default on purpose. Users routinely think `.jsonl`
is a typo for `.json` — or try `mv FAQ.jsonl FAQ.json` and get a parser error
("Extra data"), because JSONL is one object per line with no enclosing array, while
`.json` must be a single array. Shipping both removes the question; the `.csv`
(UTF-8 **with** BOM, so Excel renders Chinese correctly) is what the humans use to
proof-read content. Never rename between formats — regenerate.

Why this exists (do not hand-write the exports): the naive parser appends every line
after the last `### Qn.` heading, so the troubleshooting table, glossary and footer
that follow the final question get swallowed into its answer. Here an answer is
terminated by ANY heading (`## ` section or non-question `### `), and a `---`
horizontal rule also ends it. The --check mode re-verifies that no answer contains
section content.

Exit code 0 = clean, 1 = validation problems found.
"""

import argparse
import csv
import io
import json
import os
import re
import sys

Q_HEADING = re.compile(r"^###\s+(Q[\w\-]*\d+)\.\s*(.+?)\s*$")
SECTION_PREFIX = re.compile(r"^[一二三四五六七八九十]+、")
HRULE = re.compile(r"\n\s*-{3,}\s*\n")

FIELDS = ("id", "section", "question", "answer", "source")

# Strings that must never appear inside an answer (they mark trailing non-QA content).
LEAK_MARKERS = ("故障速查表", "术语表", "已启用的主要工具集", "Troubleshooting", "Glossary")


def parse_markdown(text):
    """Return a list of {id, section, question, answer} dicts. Leakage-safe."""
    section = ""
    rows = []
    cur = None
    in_answer = False

    for line in text.splitlines():
        if line.startswith("## "):
            section = SECTION_PREFIX.sub("", line[3:].strip())
            in_answer = False           # a section heading ends the previous answer
            continue

        if line.startswith("### "):
            m = Q_HEADING.match(line)
            if cur is not None:
                rows.append(cur)
                cur = None
            if m:
                cur = {"id": m.group(1), "section": section,
                       "question": m.group(2).strip(), "answer_lines": []}
                in_answer = True
            else:
                in_answer = False       # non-question sub-heading inside an answer
            continue

        if in_answer and cur is not None:
            cur["answer_lines"].append(line)

    if cur is not None:
        rows.append(cur)

    out = []
    for r in rows:
        answer = "\n".join(r["answer_lines"])
        answer = HRULE.split(answer)[0]          # drop a trailing --- separator
        out.append({"id": r["id"], "section": r["section"],
                    "question": r["question"], "answer": answer.strip()})
    return out


def validate(rows, source, expect=None):
    """Return a list of problem strings (empty = clean)."""
    problems = []

    if not rows:
        problems.append("no '### Qn.' blocks found — check the heading format")

    seen = set()
    for r in rows:
        if r["id"] in seen:
            problems.append("duplicate id: %s" % r["id"])
        seen.add(r["id"])
        if not r["question"]:
            problems.append("%s: empty question" % r["id"])
        if not r["answer"]:
            problems.append("%s: empty answer" % r["id"])
        for marker in LEAK_MARKERS:
            if marker in r["answer"]:
                problems.append("%s: answer contains follow-up-section marker %r "
                                "(section content leaked into the answer)"
                                % (r["id"], marker))
        if re.search(r"^## ", r["answer"], re.M):
            problems.append("%s: answer contains a section heading" % r["id"])

    if expect is not None and len(rows) != expect:
        problems.append("expected %d pairs, got %d" % (expect, len(rows)))

    try:
        for r in rows:
            json.loads(json.dumps(r, ensure_ascii=False))
    except (TypeError, ValueError) as exc:
        problems.append("JSON encoding failure: %s" % exc)

    if source and source.endswith("\ufeff"):
        problems.append("source file starts with a UTF-8 BOM — re-save as UTF-8 without BOM")

    return problems


def write_jsonl(rows, path):
    with io.open(path, "w", encoding="utf-8", newline="\n") as fh:
        for r in rows:
            fh.write(json.dumps(r, ensure_ascii=False) + "\n")


def write_json(rows, path):
    with io.open(path, "w", encoding="utf-8", newline="\n") as fh:
        fh.write(json.dumps(rows, ensure_ascii=False, indent=2))


def write_csv(rows, path):
    # utf-8-sig: Excel needs the BOM to detect UTF-8 and render Chinese correctly.
    with io.open(path, "w", encoding="utf-8-sig", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=list(FIELDS))
        writer.writeheader()
        for r in rows:
            writer.writerow({k: r.get(k, "") for k in FIELDS})


def count_records(paths):
    counts = {}
    for fmt, path in paths.items():
        try:
            if fmt == "jsonl":
                with io.open(path, encoding="utf-8") as fh:
                    counts[fmt] = sum(1 for line in fh if line.strip())
            elif fmt == "json":
                with io.open(path, encoding="utf-8") as fh:
                    counts[fmt] = len(json.load(fh))
            else:
                with io.open(path, encoding="utf-8-sig", newline="") as fh:
                    counts[fmt] = sum(1 for _ in csv.DictReader(fh))
        except Exception as exc:                     # noqa: BLE001
            counts[fmt] = "unreadable (%s)" % exc
    return counts


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("markdown", help="input Markdown FAQ file")
    ap.add_argument("-o", "--output", help="output JSONL path (default: <input>.jsonl)")
    ap.add_argument("--formats", default="jsonl,json,csv",
                    help="comma-separated subset of: jsonl,json,csv (default: all three)")
    ap.add_argument("--check", action="store_true",
                    help="validate only; do not write any export")
    ap.add_argument("--expect", type=int, default=None,
                    help="assert the pair count equals this number")
    args = ap.parse_args(argv)

    formats = [f.strip().lower() for f in args.formats.split(",") if f.strip()]
    unknown = [f for f in formats if f not in ("jsonl", "json", "csv")]
    if unknown:
        ap.error("unknown format(s): %s" % ", ".join(unknown))

    with io.open(args.markdown, encoding="utf-8") as fh:
        text = fh.read()

    rows = parse_markdown(text)
    source = os.path.basename(args.markdown)
    for r in rows:
        r["source"] = source

    problems = validate(rows, source, expect=args.expect)

    paths = {}
    if not args.check:
        stem = os.path.splitext(args.markdown)[0]
        if "jsonl" in formats:
            paths["jsonl"] = args.output or (stem + ".jsonl")
        if "json" in formats:
            paths["json"] = stem + ".json"
        if "csv" in formats:
            paths["csv"] = stem + ".csv"

        if "jsonl" in paths:
            write_jsonl(rows, paths["jsonl"])
        if "json" in paths:
            write_json(rows, paths["json"])
        if "csv" in paths:
            write_csv(rows, paths["csv"])

        counts = count_records(paths)
        for fmt, path in sorted(paths.items()):
            print("wrote %s (%s): %s records" % (path, fmt, counts.get(fmt)))
        real = [c for c in counts.values() if isinstance(c, int)]
        if len(set(real)) > 1:
            problems.append("format record counts disagree: %s" % counts)
        for path in paths.values():
            with open(path, "rb") as fh:
                if fh.read(3) == b"\xef\xbb\xbf" and not path.endswith(".csv"):
                    problems.append("%s: unexpected UTF-8 BOM (breaks KB ingestion)" % path)
    else:
        print("checked %s: %d pairs" % (source, len(rows)))
        print("(validated only — no files written)")

    sections = sorted({r["section"] for r in rows if r["section"]})
    print("sections (%d): %s" % (len(sections), ", ".join(sections)))
    if rows:
        lengths = [len(r["answer"]) for r in rows]
        print("answer length: min %d, max %d, avg %d"
              % (min(lengths), max(lengths), sum(lengths) // len(lengths)))
        print("ids: %s .. %s" % (rows[0]["id"], rows[-1]["id"]))

    if problems:
        print("\nPROBLEMS:")
        for p in problems:
            print("  - " + p)
        return 1

    print("\nOK: no structural problems found")
    return 0


if __name__ == "__main__":
    sys.exit(main())
