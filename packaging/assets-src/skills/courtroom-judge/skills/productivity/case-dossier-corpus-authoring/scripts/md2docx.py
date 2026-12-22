# -*- coding: utf-8 -*-
"""Markdown -> .docx converter for the realistic-document delivery form.

Requires: pip install python-docx typing_extensions

Usage:
    python md2docx.py <root> "rel/path/to/doc.md" ["rel/path/to/other.md" ...]
    python md2docx.py <root> --list filelist.txt      # one relative path per line
Output: <root>/_Word版本/<stem>.docx

Chinese pitfall: setting run.font.name alone is NOT enough — Word falls back to a
Latin font unless the w:eastAsia element is set on every run (see style_run()).
"""
import os
import re
import sys

from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.shared import Cm, Pt

BOLD_RE = re.compile(r"\*\*(.+?)\*\*")
LINK_RE = re.compile(r"\[(.+?)\]\(.+?\)")
CODE_RE = re.compile(r"`(.+?)`")
OUT = "_Word版本"


def style_run(run, name="宋体", size=10.5, bold=False):
    run.font.name = name
    run.font.size = Pt(size)
    run.bold = bold
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.find(qn("w:rFonts"))
    if rfonts is None:
        rfonts = rpr.makeelement(qn("w:rFonts"), {})
        rpr.insert(0, rfonts)
    for attr in ("w:eastAsia", "w:ascii", "w:hAnsi"):
        rfonts.set(qn(attr), name)


def add_rich(paragraph, text, font="宋体", size=10.5, bold=False):
    text = LINK_RE.sub(r"\1", text)
    text = CODE_RE.sub(r"\1", text)
    pos = 0
    for m in BOLD_RE.finditer(text):
        if m.start() > pos:
            style_run(paragraph.add_run(text[pos:m.start()]), font, size, bold)
        style_run(paragraph.add_run(m.group(1)), font, size, True)
        pos = m.end()
    if pos < len(text):
        style_run(paragraph.add_run(text[pos:]), font, size, bold)


def parse_md(path):
    with open(path, encoding="utf-8") as fh:
        lines = fh.read().splitlines()
    doc = Document()
    sec = doc.sections[0]
    sec.left_margin = sec.right_margin = Cm(3.0)
    sec.top_margin = sec.bottom_margin = Cm(2.5)
    normal = doc.styles["Normal"]
    normal.font.name = "宋体"
    normal.font.size = Pt(10.5)
    normal.element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")

    i = 0
    while i < len(lines):
        s = lines[i].strip()
        if not s:
            i += 1
            continue
        if s.startswith("|") and s.endswith("|"):                      # table
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                cells = [c.strip() for c in lines[i].strip().strip("|").split("|")]
                if not all(re.fullmatch(r":?-{2,}:?", c or "-") for c in cells):
                    rows.append(cells)
                i += 1
            if rows:
                ncols = max(len(r) for r in rows)
                t = doc.add_table(rows=len(rows), cols=ncols)
                t.style = "Table Grid"
                for ri, row in enumerate(rows):
                    for ci in range(ncols):
                        cell = t.cell(ri, ci)
                        cell.text = ""
                        p = cell.paragraphs[0]
                        p.paragraph_format.space_after = Pt(0)
                        add_rich(p, row[ci] if ci < len(row) else "", size=9, bold=(ri == 0))
                doc.add_paragraph()
            continue
        if re.fullmatch(r"[-*_]{3,}", s):                              # rule
            i += 1
            continue
        m = re.match(r"^(#{1,6})\s+(.*)$", s)                          # heading
        if m:
            level = min(len(m.group(1)), 3)
            p = doc.add_paragraph()
            p.paragraph_format.space_before = Pt(16 if level == 1 else 10)
            p.paragraph_format.space_after = Pt(6)
            size = 18 if level == 1 else (14 if level == 2 else 12)
            if level == 1:
                p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            add_rich(p, m.group(2).strip(), "黑体", size, True)
            i += 1
            continue
        if s.startswith(">"):                                          # quote
            p = doc.add_paragraph()
            p.paragraph_format.left_indent = Pt(21)
            add_rich(p, s.lstrip("> ").strip())
            for r in p.runs:
                r.italic = True
            i += 1
            continue
        m = re.match(r"^[-*]\s+(.*)$", s)
        if m:
            p = doc.add_paragraph(style="List Bullet")
            add_rich(p, m.group(1))
            i += 1
            continue
        m = re.match(r"^(\d+)[.、]\s+(.*)$", s)
        if m:
            p = doc.add_paragraph(style="List Number")
            add_rich(p, m.group(2))
            i += 1
            continue
        if s.startswith("*") and s.endswith("*") and len(s) > 4 and "**" not in s:
            p = doc.add_paragraph()                                    # centred italic disclaimer
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
            add_rich(p, s.strip("*"))
            for r in p.runs:
                r.italic = True
            i += 1
            continue
        p = doc.add_paragraph()
        p.paragraph_format.space_after = Pt(4)
        p.paragraph_format.line_spacing = 1.5
        p.paragraph_format.first_line_indent = Pt(21)
        add_rich(p, s)
        i += 1
    return doc


def main():
    if len(sys.argv) < 3:
        print(__doc__)
        sys.exit(2)
    root = sys.argv[1]
    targets = sys.argv[2:]
    if targets[0] == "--list":
        with open(targets[1], encoding="utf-8") as fh:
            targets = [l.strip() for l in fh if l.strip()]
    outdir = os.path.join(root, OUT)
    os.makedirs(outdir, exist_ok=True)
    ok = 0
    for rel in targets:
        src = os.path.join(root, rel)
        if not os.path.isfile(src):
            print("  [skip] missing: %s" % rel)
            continue
        dst = os.path.join(outdir, os.path.splitext(os.path.basename(rel))[0] + ".docx")
        parse_md(src).save(dst)
        print("  [ok] %-52s -> %s (%d B)" % (rel, os.path.join(OUT, os.path.basename(dst)),
                                             os.path.getsize(dst)))
        ok += 1
    print("converted %d/%d" % (ok, len(targets)))


if __name__ == "__main__":
    main()
