# -*- coding: utf-8 -*-
"""Render realistic "scan-style" document PDFs from a JSON spec, optionally with
image-only (no text layer) raster variants for OCR / parsing tests.

Usage:
    python make_scan_pdfs.py spec.json --out _扫描件版本 [--raster]

Requires: reportlab  (pip install reportlab)
          pymupdf    (pip install pymupdf)  -- only for --raster

Spec format (coordinates are in points, origin bottom-left; omit x/y to auto-flow):

{
  "fonts": {"body": "C:/Windows/Fonts/simfang.ttf",
            "heading": "C:/Windows/Fonts/simhei.ttf",
            "hand": "C:/Windows/Fonts/simkai.ttf"},
  "paper": [0.965, 0.955, 0.925],
  "documents": [
    {
      "file": "工程签证单（QZ-004）.pdf",
      "title": "工 程 签 证 单",
      "subtitle": "（编号：QZ-004）",
      "blocks": [
        {"type": "kv",    "rows": [["工程名称", "..."], ["签证日期", "..."]]},
        {"type": "table", "widths": [90, 150], "rows": [["附件", "..."]]},
        {"type": "para",  "text": "..."},
        {"type": "heading", "text": "承包人意见："},
        {"type": "signature", "name": "顾晓峰", "note": "（现场负责人）", "x": 60, "y": 300},
        {"type": "stamp", "text": "恒远建筑工程有限公司", "bottom": "项目部",
         "x": 120, "y": 250, "r": 62}
      ],
      "footer": "本文件为虚构案例材料，仅用于 RAG 知识库与法律实务演练"
    }
  ]
}
"""
import argparse
import json
import math
import os
import random
import sys

from reportlab.lib.pagesizes import A4
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas as rl_canvas

W, H = A4
INK = (0.13, 0.13, 0.15)
SEAL = (0.72, 0.10, 0.12)

FONT_NAMES = {"body": "Body", "heading": "Heading", "hand": "Hand"}
_REGISTERED = set()


def register_fonts(spec):
    fonts = spec.get("fonts", {})
    paths = {
        "body": fonts.get("body", r"C:\Windows\Fonts\simfang.ttf"),
        "heading": fonts.get("heading", r"C:\Windows\Fonts\simhei.ttf"),
        "hand": fonts.get("hand", r"C:\Windows\Fonts\simkai.ttf"),
    }
    for role, path in paths.items():
        name = FONT_NAMES[role]
        if name in _REGISTERED:
            continue
        if not os.path.isfile(path):
            sys.exit("font not found: %s (set spec.fonts.%s)" % (path, role))
        pdfmetrics.registerFont(TTFont(name, path))
        _REGISTERED.add(name)
    return {role: FONT_NAMES[role] for role in paths}


def paper(c, tint, seed):
    rnd = random.Random(seed)
    c.setFillColorRGB(*tint)
    c.rect(0, 0, W, H, stroke=0, fill=1)
    for _ in range(500):
        g = rnd.uniform(0.72, 0.92)
        c.setFillColorRGB(g, g, g * 0.96)
        c.circle(rnd.uniform(0, W), rnd.uniform(0, H), rnd.uniform(0.25, 1.1), stroke=0, fill=1)
    c.setFillColorRGB(*INK)
    c.saveState()
    c.translate(W / 2, H / 2)
    c.rotate(rnd.uniform(-0.35, 0.35))
    c.translate(-W / 2, -H / 2)


def txt(c, x, y, s, font, size=11, align="left", color=INK):
    c.setFont(font, size)
    c.setFillColorRGB(*color)
    if align == "center":
        c.drawCentredString(x, y, s)
    elif align == "right":
        c.drawRightString(x, y, s)
    else:
        c.drawString(x, y, s)


def wrap(c, x, y, width, text, font, size=11, leading=20, indent=22):
    per_line = max(int((width - indent) // size), 8)
    first, rest = True, text
    while rest:
        take = per_line if not first else per_line - 2
        seg, rest = rest[:take], rest[take:]
        txt(c, x + (indent if first else 0), y, seg, font, size)
        y -= leading
        first = False
    return y


def table(c, x, y, widths, rows, font, heading_font, size=10.5, row_h=22):
    for ri, row in enumerate(rows):
        cx = x
        f = heading_font if ri == 0 else font
        for ci, cell in enumerate(row):
            w = widths[ci]
            c.setStrokeColorRGB(0.35, 0.35, 0.4)
            c.setLineWidth(0.6)
            c.rect(cx, y - row_h, w, row_h, stroke=1, fill=0)
            for k, ln in enumerate(str(cell).split("\n")):
                txt(c, cx + w / 2, y - row_h / 2 - size * 0.35 - k * size * 1.15,
                    ln, f, size, align="center")
            cx += w
        y -= row_h
    return y


def star(c, cx, cy, r):
    c.setFillColorRGB(*SEAL)
    pts = []
    for i in range(10):
        ang = math.pi / 2 + i * math.pi / 5
        rr = r if i % 2 == 0 else r * 0.42
        pts.append((cx + rr * math.cos(ang), cy + rr * math.sin(ang)))
    p = c.beginPath()
    p.moveTo(*pts[0])
    for pt in pts[1:]:
        p.lineTo(*pt)
    p.close()
    c.drawPath(p, stroke=0, fill=1)


def stamp(c, cx, cy, r, top, bottom, font, seed=3):
    c.saveState()
    c.translate(cx, cy)
    c.rotate(random.Random(seed).uniform(-7, 7))
    c.setStrokeColorRGB(*SEAL)
    c.setLineWidth(1.5)
    c.circle(0, 0, r, stroke=1, fill=0)
    c.setLineWidth(0.7)
    c.circle(0, 0, r - 3.2, stroke=1, fill=0)
    star(c, 0, r * 0.30, r * 0.16)
    n = max(len(top) - 1, 1)
    for i, ch in enumerate(top):
        ang = math.radians(200 - i * (220 / n))
        c.saveState()
        c.translate((r - 9) * math.cos(ang), (r - 9) * math.sin(ang))
        c.rotate(math.degrees(ang) - 90)
        c.setFont(font, r * 0.20)
        c.setFillColorRGB(*SEAL)
        c.drawCentredString(0, 0, ch)
        c.restoreState()
    if bottom:
        c.setFont(font, r * 0.155)
        c.setFillColorRGB(*SEAL)
        c.drawCentredString(0, -r * 0.52, bottom)
    c.restoreState()


def render(spec_doc, fonts, tint, path):
    c = rl_canvas.Canvas(path, pagesize=A4)
    paper(c, tint, seed=abs(hash(spec_doc["file"])) % 9999)
    body, heading, hand = fonts["body"], fonts["heading"], fonts["hand"]

    if spec_doc.get("title"):
        txt(c, W / 2, H - 26 * 28.35 / 10, spec_doc["title"], heading, 19, align="center")
    if spec_doc.get("subtitle"):
        txt(c, W / 2, H - 33 * 28.35 / 10, spec_doc["subtitle"], body, 11, align="center")

    y = H - 40 * 28.35 / 10
    margin = 20 * 28.35 / 10
    usable = W - 2 * margin

    for blk in spec_doc.get("blocks", []):
        kind = blk.get("type")
        if kind == "kv":
            rows = blk["rows"]
            y = table(c, margin, y, [usable * 0.28, usable * 0.72], rows, body, heading,
                      row_h=blk.get("row_h", 26))
            y -= 10
        elif kind == "table":
            widths = blk.get("widths") or [usable / len(blk["rows"][0])] * len(blk["rows"][0])
            y = table(c, margin, y, widths, blk["rows"], body, heading, row_h=blk.get("row_h", 22))
            y -= 10
        elif kind == "heading":
            txt(c, margin, y, blk["text"], heading, 11.5)
            y -= 20
        elif kind == "para":
            y = wrap(c, margin, y, usable, blk["text"], body, 11) - 6
        elif kind == "signature":
            c.saveState()
            c.translate(blk.get("x", margin), blk.get("y", y))
            c.rotate(-3)
            txt(c, 0, 0, blk["name"], hand, 17, color=(0.10, 0.12, 0.35))
            c.restoreState()
            if blk.get("note"):
                txt(c, blk.get("x", margin), blk.get("y", y) - 6, blk["note"], body, 9)
        elif kind == "stamp":
            stamp(c, blk.get("x", W - 60), blk.get("y", y), blk.get("r", 56),
                  blk["text"], blk.get("bottom", ""), heading)
        elif kind == "text":
            txt(c, blk.get("x", margin), blk.get("y", y), blk["text"], body,
                blk.get("size", 11), blk.get("align", "left"))
        else:
            sys.exit("unknown block type: %r" % kind)

    if spec_doc.get("footer"):
        txt(c, W / 2, 14 * 28.35 / 10, spec_doc["footer"], body, 8,
            align="center", color=(0.45, 0.45, 0.45))
    c.saveState()
    c.showPage()
    c.save()
    c.restoreState()


def rasterise(path):
    """Produce a no-text-layer twin so an OCR pipeline has something real to read."""
    try:
        import pymupdf
    except ImportError:
        print("  [skip] pymupdf not installed; --raster needs it (pip install pymupdf)")
        return False
    doc = pymupdf.open(path)
    out = pymupdf.open()
    for page in doc:
        pix = page.get_pixmap(dpi=160)
        new = out.new_page(width=page.rect.width, height=page.rect.height)
        new.insert_image(new.rect, pixmap=pix)
    dst = path[:-4] + "-扫描图像版.pdf"
    out.save(dst, garbage=3, deflate=True)
    out.close()
    doc.close()
    assert pymupdf.open(dst)[0].get_text().strip() == "", "raster variant still has text layer"
    print("  [OK] %-46s %8d B（无文本层）" % (os.path.basename(dst), os.path.getsize(dst)))
    return True


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("spec")
    ap.add_argument("--out", default="_扫描件版本")
    ap.add_argument("--raster", action="store_true")
    args = ap.parse_args()

    with open(args.spec, encoding="utf-8") as fh:
        spec = json.load(fh)
    fonts = register_fonts(spec)
    tint = tuple(spec.get("paper", (0.965, 0.955, 0.925)))
    os.makedirs(args.out, exist_ok=True)

    made = []
    for doc_spec in spec["documents"]:
        path = os.path.join(args.out, doc_spec["file"])
        render(doc_spec, fonts, tint, path)
        made.append(path)
        print("  [OK] %-46s %8d B" % (doc_spec["file"], os.path.getsize(path)))

    if args.raster:
        for path in made:
            rasterise(path)

    # Verify the text-layer variant is actually readable
    try:
        import pymupdf
        for path in made:
            n = len(pymupdf.open(path)[0].get_text().strip())
            print("  文本层检查：%-46s %d 字符" % (os.path.basename(path), n))
    except ImportError:
        pass
    print("完成：%d 份影印件" % len(made))


if __name__ == "__main__":
    main()
