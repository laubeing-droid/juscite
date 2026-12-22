#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Assemble FAQ pair data into a platform FAQ schema JSON, and validate one.

Two modes
---------
assemble:  python pairs_to_faq_schema.py --parts partA.py partB.py partC.py \
              --out out.json [--example sample.json] [--expect 54]
validate:  python pairs_to_faq_schema.py --check out.json [--example sample.json]

Field names AND order come from --example when given (the user's sample file is the
contract), otherwise from DEFAULT_SCHEMA. Exit code is non-zero on any validation
failure, so this doubles as a pre-delivery gate.

Each --parts file must define a `DATA` list of dicts using the schema's field names.
"""
import argparse
import io
import json
import sys

DEFAULT_SCHEMA = ["standard_question", "answers", "similar_questions",
                  "negative_questions", "tag_name"]
LIST_FIELDS = ("answers", "similar_questions", "negative_questions")
# Markdown/formatting residue that must never survive into a pair (a literal "|"
# means a table row leaked through the rewrite).
RESIDUE = ["**", "|---", "<br>", "\t", "|"]


def load_rows(paths):
    rows = []
    for p in paths:
        ns = {}
        with io.open(p, encoding="utf-8") as f:
            src = f.read()
        exec(compile(src, p, "exec"), ns)          # noqa: S102 - trusted local data file
        data = ns.get("DATA")
        if not isinstance(data, list):
            sys.exit("no DATA list found in %s" % p)
        rows.extend(data)
    return rows


def schema_from(path):
    if not path:
        return list(DEFAULT_SCHEMA)
    with io.open(path, encoding="utf-8") as f:
        sample = json.load(f)
    if not isinstance(sample, list) or not sample:
        sys.exit("--example must be a non-empty JSON array")
    return list(sample[0].keys())


def project(rows, schema):
    """Keep only the schema's fields, in the schema's order, with trimmed lists."""
    out = []
    for r in rows:
        item = {}
        for k in schema:
            v = r.get(k)
            if k in LIST_FIELDS and isinstance(v, list):
                v = [x.strip() for x in v if isinstance(x, str) and x.strip()]
            item[k] = v
        out.append(item)
    return out


def validate(rows, schema):
    errs = []
    for i, it in enumerate(rows, 1):
        if list(it.keys()) != schema:
            errs.append("entry %d: key order %s != %s" % (i, list(it.keys()), schema))
            continue
        for k in schema:
            if k in LIST_FIELDS:
                if not isinstance(it[k], list) or not all(isinstance(x, str) for x in it[k]):
                    errs.append("entry %d: %s must be a list of strings" % (i, k))
            elif not isinstance(it[k], str) or not it[k].strip():
                errs.append("entry %d: %s must be a non-empty string" % (i, k))
        if isinstance(it.get("answers"), list) and not it["answers"]:
            errs.append("entry %d: answers is empty" % i)
        blob = json.dumps(it, ensure_ascii=False)
        for bad in RESIDUE:
            if bad in blob:
                errs.append("entry %d: markdown residue %r" % (i, bad))
    qs = [it.get("standard_question", "") for it in rows]
    dupes = sorted({q for q in qs if qs.count(q) > 1})
    if dupes:
        errs.append("duplicate standard_question: %s" % dupes)
    return errs


def stats(rows):
    tags = {}
    for it in rows:
        tags[it.get("tag_name", "")] = tags.get(it.get("tag_name", ""), 0) + 1
    print("entries: %d" % len(rows))
    for k in sorted(tags):
        print("  tag %s: %d" % (k, tags[k]))
    print("answers total: %d | similar: %d | negative: %d (entries carrying negative: %d)"
          % (sum(len(it.get("answers") or []) for it in rows),
             sum(len(it.get("similar_questions") or []) for it in rows),
             sum(len(it.get("negative_questions") or []) for it in rows),
             sum(1 for it in rows if it.get("negative_questions"))))
    if rows:
        print("answers per entry: min %d / max %d"
              % (min(len(it.get("answers") or []) for it in rows),
                 max(len(it.get("answers") or []) for it in rows)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--parts", nargs="*", default=[], help="python modules defining DATA")
    ap.add_argument("--out", help="write the assembled schema JSON here")
    ap.add_argument("--check", help="validate an existing schema JSON instead of assembling")
    ap.add_argument("--example", help="the user's sample file; source of truth for the schema")
    ap.add_argument("--expect", type=int, help="assert exactly N entries")
    a = ap.parse_args()

    schema = schema_from(a.example)

    if a.check:
        with io.open(a.check, encoding="utf-8") as f:
            rows = json.load(f)
        if a.example:
            problems = []
            for it in rows:
                problems += validate([it], schema)
            if problems:
                print("note: sample field order differs on some entries")
    else:
        if not a.parts:
            sys.exit("assemble mode needs --parts (or use --check)")
        rows = project(load_rows(a.parts), schema)
        if a.out:
            with io.open(a.out, "w", encoding="utf-8", newline="\n") as f:
                f.write(json.dumps(rows, ensure_ascii=False, indent=2))
            print("wrote %s (%d entries)" % (a.out, len(rows)))

    errs = validate(rows, schema)
    stats(rows)
    if a.expect is not None and len(rows) != a.expect:
        errs.append("expected %d entries, got %d" % (a.expect, len(rows)))
    print("schema: %s" % schema)
    print("validation: %s" % ("OK" if not errs else errs))
    sys.exit(1 if errs else 0)


if __name__ == "__main__":
    main()
