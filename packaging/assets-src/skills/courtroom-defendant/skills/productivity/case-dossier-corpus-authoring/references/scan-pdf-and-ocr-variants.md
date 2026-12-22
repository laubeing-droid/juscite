# Scan-Style PDFs and OCR Variants (the fourth delivery form)

A dossier delivered only as Markdown + Word cannot test **document parsing / OCR** — both
always carry a text layer, so any extractor "passes" trivially. When the user asks to 补全
the corpus, or the corpus is meant for parsing/OCR evaluation, ship a fourth form.

## Two variants, two different jobs

| Variant | Filename pattern | Has text layer | Purpose |
|---|---|---|---|
| Visual facsimile (影印件) | `工程签证单（QZ-004）.pdf` | **yes** | Human-readable realism: demos, printing, "what a real file looks like" |
| Image-only scan | `工程签证单（QZ-004）-扫描图像版.pdf` | **no** | OCR / layout-parsing ground truth — the only variant that is a real test |

Name the image variant explicitly (`-扫描图像版`) and say in the README which is which; the
user cannot tell them apart by looking, and importing the wrong one silently makes an OCR
benchmark worthless.

## Which source documents to convert

Pick the documents that arrive as scans in real life — the ones with signatures, seals,
handwriting or bank/printout formatting:

- signed forms (visa/变更单, inspection records, handover sheets)
- bank statements and receipts (银行进账流水, 收据)
- official notices and letters (政府通告, 维修通知单, 律师函)
- stamped certificates (资质证书, 保证金凭证)

Do **not** rasterise the judgements, opinions and internal memos — those arrive as born-digital
PDFs/Word, and a corpus in which everything looks scanned is its own realism bug.

## Facsimile recipe (reportlab)

Elements that make it read as a scan, in rough order of payoff:

1. **Paper tint + noise** — fill the page `(0.965, 0.955, 0.925)` and scatter a few hundred
   faint grey dots at random radii.
2. **Global micro-rotation** — `translate(cx, cy) → rotate(±0.35°) → translate(-cx, -cy)`;
   wrap the whole page in `saveState()/restoreState()`.
3. **Table helper** — grid strokes + centred cells; feed `col_widths` and rows so tables look
   like photocopied forms rather than Word tables.
4. **Red seal (印章)** — double circle in seal red, a star, and the issuer's name wrapped
   around the arc (rotate each glyph to its angle). A 7° random tilt sells it.
5. **Handwriting signature** — a KaiTi/楷体 face, slight rotation, blue-black ink colour.
6. **Footer disclaimer** — the corpus' fictitious-material line, small and grey.

`scripts/make_scan_pdfs.py` implements all of this from a JSON spec — copy it into the
corpus' `_tools/` and drive it with per-document specs.

### API gotchas that waste an hour each

- **`reportlab` 5.x `Canvas` has no `setCharSpace`.** Character spacing is a *text object*
  property:
  ```python
  to = c.beginText(); to.setFont(font, size); to.setCharSpace(2)
  width = pdfmetrics.stringWidth(s, font, size) + 2 * max(len(s) - 1, 0)
  to.setTextOrigin(x if left else x - width / 2, y)   # do the centring yourself
  to.textOut(s); c.drawText(to)
  ```
- **Register CJK fonts explicitly** — `TTFont("FangSong", r"C:\Windows\Fonts\simfang.ttf")`
  etc. Prefer plain `.ttf` (simfang / simhei / simkai); `.ttc` collections need a
  `subfontIndex` and are easy to get wrong.
- Spacing-stretched titles extract with spaces between glyphs (`工 程 签 证 单`). Harmless for
  the facsimile; do not rely on the text layer for exact matching tests.

## Image-only variant (pymupdf)

```python
doc = pymupdf.open(src); out = pymupdf.open()
for page in doc:
    pix = page.get_pixmap(dpi=160)
    new = out.new_page(width=page.rect.width, height=page.rect.height)
    new.insert_image(new.rect, pixmap=pix)
out.save(dst, garbage=3, deflate=True)
```

`pip install pymupdf` if missing. 160 dpi is enough for OCR ground truth while keeping files
a few hundred KB.

## Verify before you claim it worked

```python
for f in variants:
    t = pymupdf.open(f)[0].get_text().strip()
    # facsimile: len(t) > 0    image-only: len(t) == 0
```

Assert both, print the byte sizes, and state in the reply which variant is which and what it
is for. An "OCR test PDF" that still carries a text layer is worse than shipping nothing —
it manufactures false confidence in the extractor.

## Word export pitfalls (same stage)

- **File locks.** `doc.save()` raises `PermissionError` while the target is open in
  Word/WPS. Catch it, skip that file, and tell the user which one to close — then note that
  if the document's Markdown did not change, the existing `.docx` is still current rather
  than stale.
- **CJK font fallback.** python-docx needs the font set twice — `run.font.name` *and* the
  `w:eastAsia` attribute on `rPr/rFonts` — or Chinese renders in a fallback face.
- **Regenerate, never patch.** After any content edit, re-run the converters; hand-editing a
  `.docx`/`.pdf` breaks the "one source, many artefacts" invariant that the whole corpus
  rests on.
