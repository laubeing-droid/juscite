#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Export a FAQ as plain TXT (no markup, no special symbols) in three encodings.

    python plain_text_export.py --schema pairs.json --md FAQ.md --base Lawyer-FAQ \
        --tags 产品定位,能力概览,诉讼场景,非诉场景,核心能力,保密合规,使用指南,运维管理,使用边界 \
        --glossary "## 十一" --appendix "## 附二"

Writes  <base>.txt  (UTF-8, no BOM)   <- default for modern systems / KB ingestion
        <base>-UTF8BOM.txt            <- Windows Notepad double-click
        <base>-GBK.txt                <- legacy / domestic help-desk systems

The Q&A body comes from the ALREADY-REWRITTEN answer sentences in --schema (the FAQ
pair JSON). Never re-strip markup from the Markdown: table rows and ** survive that
pass. Only the glossary (2-column table) and appendix (numbered list) are read from
the Markdown.

Exit code is non-zero if blacklist characters survive the sanitizer.
"""
import argparse
import collections
import io
import json
import re
import sys

CN = "一二三四五六七八九十"
BLACKLIST = ["*", "`", "#", "|", ">", "<", "~", "_", "【", "】", "「", "」", '"', "'"]


def cn_num(i):
    """1-based Chinese numeral for chapter headings (一 … 二十, then arabic)."""
    if 1 <= i <= 10:
        return CN[i - 1]
    if 11 <= i <= 20:
        return "十" + CN[i - 11]
    return str(i)


def sanitize(t):
    """Strip markup and typographic decoration; keep ordinary Chinese punctuation."""
    t = re.sub(r"\*\*(.+?)\*\*", r"\1", t)
    t = re.sub(r"\*(.+?)\*", r"\1", t)
    t = re.sub(r"`(.+?)`", r"\1", t)
    t = t.replace("_", "、")                  # NEVER blind-delete: glues 日期_当事人 together
    t = re.sub(r"\s*\+\s*", "、", t)           # "配置 + 技能" -> "配置、技能"
    for ch in ['"', "'"]:
        t = t.replace(ch, "")
    for ch in ["*", "`", "#", "|", ">", "<", "~", "「", "」", "【", "】"]:
        t = t.replace(ch, "")
    t = t.replace("——", "，").replace("--", "-")
    return re.sub(r"[ \t]+", " ", t).strip()


def md_section(md, start_prefix, end_prefix):
    out, on = [], False
    for ln in md.splitlines():
        if ln.startswith(start_prefix):
            on = True
            continue
        if on and end_prefix and ln.startswith(end_prefix):
            break
        if on:
            out.append(ln)
    return out


def flatten_table(block, skip_headers=("术语",)):
    """Markdown table -> 'first column：rest; rest' lines (header row dropped)."""
    res = []
    for ln in block:
        s = ln.strip()
        if not s.startswith("|"):
            continue
        cells = [sanitize(c) for c in s.strip("|").split("|")]
        if all(re.fullmatch(r":?-{2,}:?", c or "-") for c in cells):
            continue                                  # separator row
        if len(cells) < 2 or not cells[0] or cells[0] in skip_headers:
            continue                                  # header row would ship as data
        res.append("%s：%s" % (cells[0], "；".join(c for c in cells[1:] if c)))
    return res


def numbered_list(block):
    res = []
    for ln in block:
        m = re.match(r"^\d+\.\s+(.+)$", ln.strip())
        if m:
            res.append(sanitize(m.group(1)))
    return res


def build(schema_path, md_path, tags, glossary_head, appendix_head, title):
    with io.open(schema_path, encoding="utf-8") as f:
        entries = json.load(f)
    with io.open(md_path, encoding="utf-8") as f:
        md = f.read()

    L = [title, ""]
    L += ["文档用途：内部知识库问答、新人培训",
          "重要提示：本工具是效率工具，不能替代专业人士的判断与责任。", ""]

    cur, n = None, 0
    for it in entries:
        tag = it.get("tag_name", "")
        if tag != cur:
            cur = tag
            idx = tags.index(tag) + 1 if tag in tags else len(tags) + 1
            L += ["", "%s、%s" % (cn_num(idx), tag), ""]
        n += 1
        L.append("%d. %s" % (n, sanitize(it["standard_question"])))
        L.append("答：")
        for k, a in enumerate(it["answers"], 1):
            L.append("（%d）%s" % (k, sanitize(a)))
        L.append("")

    if glossary_head:
        L += ["", "%s、术语说明" % cn_num(len(tags) + 1), ""]
        L += flatten_table(md_section(md, glossary_head, appendix_head))
    if appendix_head:
        L += ["", "%s、常用指令模板（可直接改用）" % cn_num(len(tags) + 2), ""]
        L += ["%d. %s" % (i, t) for i, t in enumerate(numbered_list(md_section(md, appendix_head, "")), 1)]
    L.append("")

    text = re.sub(r"\n{4,}", "\n\n\n", "\n".join(L))
    return text, n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--schema", required=True, help="FAQ pair JSON (source of the answers)")
    ap.add_argument("--md", required=True, help="Markdown FAQ (source of glossary/appendix)")
    ap.add_argument("--base", required=True, help="output stem, e.g. Case-Orchestrator-FAQ")
    ap.add_argument("--tags", default="", help="comma-separated chapter order (tag_name values)")
    ap.add_argument("--glossary", default="", help="Markdown heading prefix of the glossary")
    ap.add_argument("--appendix", default="", help="Markdown heading prefix of the appendix")
    ap.add_argument("--title", default="常见问题解答")
    a = ap.parse_args()

    tags = [t.strip() for t in a.tags.split(",") if t.strip()]
    text, n = build(a.schema, a.md, tags, a.glossary, a.appendix, a.title)

    files = [("", "utf-8"), ("-UTF8BOM", "utf-8-sig"), ("-GBK", "gbk")]
    for suffix, enc in files:
        path = "%s%s.txt" % (a.base, suffix)
        with io.open(path, "w", encoding=enc, errors="replace", newline="\r\n") as f:
            f.write(text)
        print("wrote %s (%s)" % (path, enc))

    print("questions: %d | chapters: %d | chars: %d | lines: %d"
          % (n, len(tags), len(text), text.count("\n") + 1))

    residue = [c for c in BLACKLIST if c in text]
    asc = collections.Counter(c for c in text if ord(c) < 128 and not c.isalnum()
                              and c not in " \r\n")
    print("blacklist residue: %s" % (residue if residue else "none"))
    print("residual ASCII punctuation (expected: version dots/dashes, paths, /commands): %s"
          % dict(asc))
    sys.exit(1 if residue else 0)


if __name__ == "__main__":
    main()
