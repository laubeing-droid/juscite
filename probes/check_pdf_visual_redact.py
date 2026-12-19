#!/usr/bin/env python3
"""P10-W08 / A1255 / A1062 verify: CP311 offline-site PDF outline + visual burn checks.

Synthetic material only. Runs with the bundled CPython 3.11 (office-runtime) and
the offline py311-site (fitz/pikepdf when present) for the burn/outline assertions:
  * pdf_worker.py outline: nested bookmarks, duplicate titles, missing heading,
    rotated page, structure JSON override, scan-only PDF -> unresolved, no coords.
  * lcc_bridge.py pdf-render / pdf-burn (same commands renderVisualPage /
    rebuildVisualPdf call): 2-page PDF with only page-1 secret -> burn output is a
    whole-document image-only new PDF (no text layer/annots/attachments on any
    page), page sizes preserved, box black, non-box pixels preserved; missing bbox
    rejected; scan-only PDF burn works; original bytes unchanged.
"""
from __future__ import annotations

import base64
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
SCRIPTS = REPO / "packaging/assets-src/skills/legal_document_formatting/scripts"
WORKER = SCRIPTS / "pdf_worker.py"
BRIDGE = REPO / "packaging/assets-src/anonymizer-runtime/python/lcc_bridge.py"
BUNDLED_PY = REPO / "packaging/assets-src/office-runtime/python/python.exe"


def ensure_env() -> None:
    """Re-exec under bundled CPython 3.11 when the launcher lacks required wheels."""
    try:
        import pypdf  # noqa: F401
        import pdfplumber  # noqa: F401
        from reportlab.pdfgen import canvas  # noqa: F401
        from PIL import Image  # noqa: F401
        import pypdfium2  # noqa: F401
    except Exception:
        if BUNDLED_PY.is_file() and Path(sys.executable).resolve() != BUNDLED_PY.resolve():
            os.execv(str(BUNDLED_PY), [str(BUNDLED_PY), "-X", "utf8", str(Path(__file__).resolve()), *sys.argv[1:]])
        raise
    candidates = []
    env_site = os.environ.get("JUSCITE_PY311_SITE", "").strip()
    if env_site:
        candidates.append(Path(env_site))
    candidates += [
        REPO / "packaging/assets-src/watermark/py311-site",
        REPO / "packaging/out/app-dir/resources/watermark/py311-site",
        Path(r"<local>/1.法律工作区/竞品情报工作区/流程/代码精读-20261206/施工方案-逐条归位/补读源码/混合水印现成方案/py311-site"),
    ]
    for candidate in candidates:
        if candidate.is_dir() and str(candidate) not in sys.path:
            sys.path.append(str(candidate))


ensure_env()

import pypdf  # noqa: E402
import pypdfium2 as pdfium  # noqa: E402
from PIL import Image, ImageChops, ImageDraw  # noqa: E402
from reportlab.pdfgen import canvas  # noqa: E402
from pypdf import PdfReader, PdfWriter  # noqa: E402

checks: list[str] = []
CHILD_ENV = {**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'}


def check(name: str, condition: bool, detail: str = "") -> None:
    if not condition:
        raise AssertionError(f"{name}: {detail}")
    checks.append(name)


def run_bridge(command: str, payload: dict) -> dict:
    proc = subprocess.run(
        [sys.executable, "-X", "utf8", str(BRIDGE), command],
        input=json.dumps(payload).encode("utf-8"),
        capture_output=True, timeout=90, env=CHILD_ENV,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    check(f"bridge {command} exit 0", proc.returncode == 0, proc.stderr.decode("utf-8", "ignore")[-400:])
    return json.loads(proc.stdout.decode("utf-8"))


def render_png(pdf_bytes: bytes, page: int, scale: float = 2.0) -> tuple[bytes, int, int]:
    result = run_bridge("pdf-render", {"pdfBase64": base64.b64encode(pdf_bytes).decode("ascii"), "page": page, "scale": scale})
    return base64.b64decode(result["pngBase64"]), int(result["width"]), int(result["height"])


def mean_abs_diff(a: Image.Image, b: Image.Image) -> float:
    diff = ImageChops.difference(a.convert("L"), b.convert("L"))
    hist = diff.histogram()
    total = sum(i * n for i, n in enumerate(hist))
    return total / (a.width * a.height)


def build_text_pdf(path: Path) -> None:
    c = canvas.Canvas(str(path), pagesize=(400, 300))
    c.drawString(60, 250, "Chapter One")
    c.drawString(60, 200, "SECRETWORD 合成敏感词")
    c.showPage()
    c.drawString(60, 220, "VISIBLE SECOND PAGE")
    c.showPage()
    c.save()
    # add a text annotation + embedded attachment carrying the secret so the burn
    # assertion proves annotations/attachments do not survive the rasterized copy
    from pypdf.generic import ArrayObject, DictionaryObject, NameObject, NumberObject, TextStringObject
    with open(path, "rb") as handle:
        writer = PdfWriter(clone_from=PdfReader(handle))
    annotation = DictionaryObject({
        NameObject("/Type"): NameObject("/Annot"),
        NameObject("/Subtype"): NameObject("/Text"),
        NameObject("/Contents"): TextStringObject("SECRETWORD hidden annotation"),
        NameObject("/Rect"): ArrayObject([NumberObject(0), NumberObject(0), NumberObject(20), NumberObject(20)]),
        NameObject("/T"): TextStringObject("synthetic"),
    })
    if hasattr(writer, "add_annotation"):
        writer.add_annotation(0, annotation)
    else:
        writer.pages[0][NameObject("/Annots")] = ArrayObject([writer._add_object(annotation)])
    writer.add_attachment("secret.txt", b"SECRETWORD attachment")
    with open(path, "wb") as handle:
        writer.write(handle)


def build_outline_pdf(base: Path, path: Path) -> None:
    reader = PdfReader(str(base))
    writer = PdfWriter(clone_from=reader)
    root = writer.add_outline_item("Chapter One", 0)
    section = writer.add_outline_item("Section A", 1, parent=root)
    writer.add_outline_item("Missing Heading", 1, parent=root)
    writer.add_outline_item("Section A", 2, parent=root)
    writer.add_outline_item("Deep Child", 2, parent=section)
    with open(path, "wb") as handle:
        writer.write(handle)


def outline_worker(pdf_path: Path, output: Path, extra_args: tuple[str, ...] = (), mode: str = "outline") -> dict:
    command = ["--mode", "outline"] if mode == "alias" else ["outline"]
    proc = subprocess.run(
        [sys.executable, "-X", "utf8", str(WORKER), *command, *extra_args, "--input", str(pdf_path), "--output", str(output)],
        capture_output=True, text=True, encoding="utf-8", timeout=90, env=CHILD_ENV,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    check(f"outline worker exit 0 ({mode})", proc.returncode == 0, (proc.stderr or proc.stdout)[-400:])
    return json.loads(output.read_text(encoding="utf-8"))


def main() -> int:
    root = Path(tempfile.mkdtemp(prefix="p10-w08-pdf-probe-"))
    try:
        # ---------- outline ----------
        base_pdf = root / "base.pdf"
        c = canvas.Canvas(str(base_pdf), pagesize=(400, 300))
        c.drawString(60, 250, "Chapter One")
        c.showPage()
        c.drawString(60, 250, "Section A")
        c.drawString(60, 230, "Body line")
        c.showPage()
        c.drawString(60, 250, "Section A")
        c.drawString(60, 230, "Repeated heading")
        c.drawString(60, 210, "Deep Child")
        c.showPage()
        c.save()
        outline_pdf = root / "book.pdf"
        build_outline_pdf(base_pdf, outline_pdf)
        out = root / "outline.json"
        data = outline_worker(outline_pdf, out, mode="alias")
        summary = data["summary"]
        check("outline summary", summary["total"] == 5 and summary["matched"] == 4 and summary["unresolved"] == 1 and summary["maxDepth"] == 2, json.dumps(summary))
        by_title: dict[str, list[dict]] = {}
        for row in data["outline"]:
            by_title.setdefault(row["title"], []).append(row)
        section_rows = by_title["Section A"]
        check("duplicate bookmarks kept separately", len(section_rows) == 2 and section_rows[0]["id"] != section_rows[1]["id"])
        missing = by_title["Missing Heading"][0]
        check("unmatched heading unresolved without coordinates", missing["status"] == "unresolved" and missing["bounds"] is None and missing["tokens"] == [])
        deep = by_title["Deep Child"][0]
        check("nested level/page/parent", deep["level"] == 2 and deep["page"] == 3 and deep["status"] == "matched" and deep["parentId"] == section_rows[0]["id"], json.dumps(deep))
        check("matched bounds are real token boxes", deep["bounds"]["left"] < deep["bounds"]["right"] and deep["bounds"]["top"] < deep["bounds"]["bottom"] and deep["confidence"] >= 0.82, json.dumps(deep["bounds"]))

        # rotated page (page 2 rotated 90) still matches real page/token
        reader = PdfReader(str(outline_pdf))
        writer = PdfWriter(clone_from=reader)
        writer.pages[1].rotate(90)
        rotated = root / "rotated.pdf"
        with open(rotated, "wb") as handle:
            writer.write(handle)
        rotated_data = outline_worker(rotated, root / "outline-rotated.json")
        check("rotated page outline matched + unresolved", rotated_data["summary"]["matched"] == 4 and rotated_data["summary"]["unresolved"] == 1, json.dumps(rotated_data["summary"]))
        rotated_section = [row for row in rotated_data["outline"] if row["title"] == "Section A"][0]
        check("rotated page coordinates real", rotated_section["status"] == "matched" and rotated_section["bounds"] is not None and rotated_section["bounds"]["top"] >= 0)

        # structure JSON override: tokens provided by caller drive matching (structureSource=structure)
        structure = {"pages": [
            {"page": 1, "tokens": [{"x": 10, "y": 10, "width": 40, "height": 12, "text": "CHAPTER"}, {"x": 52, "y": 10, "width": 30, "height": 12, "text": "ONE"}]},
            {"page": 2, "tokens": [{"x": 10, "y": 10, "width": 45, "height": 12, "text": "SECTION"}, {"x": 57, "y": 10, "width": 10, "height": 12, "text": "A"}]},
        ]}
        structure_path = root / "structure.json"
        structure_path.write_text(json.dumps(structure), encoding="utf-8")
        struct_data = outline_worker(outline_pdf, root / "outline-structure.json", extra_args=("--structure", str(structure_path)))
        check("structure source honored", struct_data["structureSource"] == "structure")
        chapter = [row for row in struct_data["outline"] if row["title"] == "Chapter One"][0]
        check("structure bounds used", chapter["status"] == "matched" and chapter["bounds"]["left"] == 10.0 and chapter["bounds"]["top"] == 10.0, json.dumps(chapter))
        check("structure missing page 3 unresolved", any(row["title"] == "Section A" and row["page"] == 3 and row["status"] == "unresolved" for row in struct_data["outline"]), json.dumps([r for r in struct_data["outline"] if r["title"] == "Section A"]))

        # scan-only PDF: bookmarks exist but no text tokens -> unresolved, no fabricated boxes
        scan_pdf = root / "scan.pdf"
        c = canvas.Canvas(str(scan_pdf), pagesize=(400, 300))
        c.showPage()
        c.save()
        writer = PdfWriter(clone_from=PdfReader(str(scan_pdf)))
        writer.add_outline_item("Scanned Heading", 0)
        with open(scan_pdf, "wb") as handle:
            writer.write(handle)
        scan_data = outline_worker(scan_pdf, root / "outline-scan.json")
        check("scan-only outline unresolved no coords", scan_data["summary"]["matched"] == 0 and scan_data["summary"]["unresolved"] == 1 and scan_data["outline"][0]["bounds"] is None, json.dumps(scan_data["summary"]))

        # ---------- visual burn (A1255 + A1062 burn whole-new semantics) ----------
        text_pdf = root / "text.pdf"
        build_text_pdf(text_pdf)
        original = text_pdf.read_bytes()
        source_reader = PdfReader(io.BytesIO(original))
        check("source carries annotation + attachment before burn", "/Annots" in source_reader.pages[0] and "/Names" in source_reader.trailer["/Root"], str(source_reader.trailer["/Root"].keys()))
        pages_before = [(float(p.mediabox.width), float(p.mediabox.height)) for p in source_reader.pages]
        before_png0, w0, h0 = render_png(original, 0, 2.0)
        before_png1, w1, h1 = render_png(original, 1, 2.0)
        # box in PDF points, bottom-left origin covering "SECRETWORD" near (60,200) baseline
        burn = run_bridge("pdf-burn", {"pdfBase64": base64.b64encode(original).decode("ascii"), "scale": 2.0,
                                       "boxes": [{"page": 0, "x": 55, "y": 195, "w": 140, "h": 22}]})
        burned = base64.b64decode(burn["pdfBase64"])
        check("burn pages count", burn["pages"] == 2 and burn["pages"] == len(PdfReader(io.BytesIO(burned)).pages))
        check("burn source bytes unchanged", text_pdf.read_bytes() == original)
        burned_reader = PdfReader(io.BytesIO(burned))
        pages_after = [(float(p.mediabox.width), float(p.mediabox.height)) for p in burned_reader.pages]
        check("burn preserves all page sizes", pages_after == pages_before, f"{pages_after} vs {pages_before}")
        texts_after = [(page.extract_text() or "") for page in burned_reader.pages]
        check("burn output whole-document image-only (no text layer on any page)", all(t.strip() == "" for t in texts_after), json.dumps(texts_after))
        check("burn output no annotations / no attachments", all("/Annots" not in page for page in burned_reader.pages) and "/Names" not in burned_reader.trailer["/Root"], str(burned_reader.trailer["/Root"].keys()))
        check("burn no secret in raw bytes", b"SECRETWORD" not in burned and b"VISIBLE SECOND PAGE" not in burned)
        # render burned pages and check pixels
        after_png0, aw0, ah0 = render_png(burned, 0, 2.0)
        after_png1, aw1, ah1 = render_png(burned, 1, 2.0)
        check("burn render dims equal preview dims", (aw0, ah0) == (w0, h0) and (aw1, ah1) == (w1, h1), f"{(aw0,ah0)} vs {(w0,h0)}")
        img_b0 = Image.open(io.BytesIO(before_png0)).convert("L")
        img_a0 = Image.open(io.BytesIO(after_png0)).convert("L")
        img_b1 = Image.open(io.BytesIO(before_png1)).convert("L")
        img_a1 = Image.open(io.BytesIO(after_png1)).convert("L")
        # box: left=55*2=110, top=(300-195-22)*2=166, right=(55+140)*2=390, bottom=(300-195)*2=210
        crop = img_a0.crop((112, 168, 388, 208))
        check("burn box region black", crop.getextrema()[1] < 16, str(crop.getextrema()))
        outside = img_a0.crop((0, 0, 80, 80))
        check("burn non-box pixel preserved", outside.getextrema()[0] > 240, str(outside.getextrema()))
        check("burn page2 pixels preserved", mean_abs_diff(img_b1, img_a1) < 6.0, str(mean_abs_diff(img_b1, img_a1)))
        check("burn page1 outside box mostly preserved", mean_abs_diff(img_b0, img_a0) < 16.0, str(mean_abs_diff(img_b0, img_a0)))

        # missing bbox rejected (bridge exits non-zero, no output)
        proc = subprocess.run(
            [sys.executable, "-X", "utf8", str(BRIDGE), "pdf-burn"],
            input=json.dumps({"pdfBase64": base64.b64encode(original).decode("ascii"), "scale": 2.0, "boxes": [{"page": 0}]}).encode("utf-8"),
            capture_output=True, timeout=60, env=CHILD_ENV, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        check("missing bbox rejected", proc.returncode != 0)

        # scan-only PDF burn: image page, box black + non-box preserved, no text layer
        scan_img = Image.new("RGB", (400, 300), "white")
        draw = ImageDraw.Draw(scan_img)
        draw.rectangle([60, 80, 200, 120], fill=(20, 20, 20))
        draw.rectangle([60, 180, 200, 220], fill=(20, 20, 20))
        scan_rgb = root / "scan.png"
        scan_img.save(scan_rgb)
        scan2 = root / "scan-text.pdf"
        c = canvas.Canvas(str(scan2), pagesize=(400, 300))
        c.drawImage(str(scan_rgb), 0, 0, 400, 300)
        c.showPage()
        c.save()
        scan_bytes = scan2.read_bytes()
        before_scan_png, sw, sh = render_png(scan_bytes, 0, 2.0)
        scan_burn = run_bridge("pdf-burn", {"pdfBase64": base64.b64encode(scan_bytes).decode("ascii"), "scale": 2.0,
                                            "boxes": [{"page": 0, "x": 55, "y": 180, "w": 150, "h": 45}]})
        scan_burned = base64.b64decode(scan_burn["pdfBase64"])
        scan_reader = PdfReader(io.BytesIO(scan_burned))
        check("scan burn no text layer", (scan_reader.pages[0].extract_text() or "").strip() == "")
        check("scan burn page size preserved", (float(scan_reader.pages[0].mediabox.width), float(scan_reader.pages[0].mediabox.height)) == (400.0, 300.0))
        after_scan_png, _, _ = render_png(scan_burned, 0, 2.0)
        s_before = Image.open(io.BytesIO(before_scan_png)).convert("L")
        s_after = Image.open(io.BytesIO(after_scan_png)).convert("L")
        # burn box top pixel: y_top=(300-180-45)*2=150 .. (300-180)*2=240 ; x 110..410 (clipped to width)
        box_crop = s_after.crop((112, 152, min(408, s_after.width), 238))
        check("scan burn box black", box_crop.getextrema()[1] < 16, str(box_crop.getextrema()))
        other_crop = s_after.crop((112, 165, 400, 235))
        untouched = s_after.crop((0, 0, 80, 60))
        check("scan burn non-box preserved", untouched.getextrema()[0] > 240 and mean_abs_diff(s_before, s_after) < 16.0, f"{untouched.getextrema()} diff={mean_abs_diff(s_before, s_after)}")

        print(json.dumps({"status": "pass", "checks": checks, "count": len(checks)}, ensure_ascii=False))
        return 0
    finally:
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except AssertionError as exc:
        print("FAIL " + str(exc), file=sys.stderr)
        raise SystemExit(1)
