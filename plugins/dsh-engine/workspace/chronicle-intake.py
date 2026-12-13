"""本地摄入、逐页渲染及 OCR。输入只取宿主隔离目录中的选件。"""
import base64
import contextlib
import io
import json
import math
import os
from pathlib import Path
import re
import sys


def read_plain(request):
    if request.get("docReader"):
        import runpy
        text = runpy.run_path(request["docReader"])["read_doc"](request["source"])
    else:
        text = request["text"]
    if not text.strip():
        raise ValueError("intake_empty")
    if len(text) > 100000:
        raise ValueError("intake_split_required")
    return [{"page": 1, "status": "text", "text": text, "estimatedPages": math.ceil(len(text) / 1500)}]


def probe(page, number):
    import pypdfium2.raw as raw
    with contextlib.closing(page.get_textpage()) as parsed:
        text = parsed.get_text_bounded().strip()
        # 只有落在页脚且独占末行的页号才剥离。
        if text:
            footer = parsed.get_text_bounded(top=page.get_height() * .08).strip()
            if footer and re.fullmatch(r"(?:第\s*\d+\s*页|[-—–]\s*\d{1,5}\s*[-—–]|\d{1,5})", footer) and text.splitlines()[-1].strip() == footer:
                text = "\n".join(text.splitlines()[:-1]).rstrip()
    image = any(page.get_objects(filter=[raw.FPDF_PAGEOBJ_IMAGE]))
    status = ("mixed" if image else "text") if text else ("scanned" if image else "unknown")
    info = {"page": number, "status": status, "text": text, "dpi": 150}
    if status != "text":
        preview = render(page, 150, None)
        preview.thumbnail((720, 960))
        info["preview"] = encoded(preview)
    return info


def reconcile(rows, waived):
    for row in rows:
        row["readStatus"] = "waived" if waived else "read" if row["status"] == "text" else "unread"
    return {"ok": True, "pages": rows, "visualPages": sum(r["readStatus"] == "unread" for r in rows)}


def encoded(image):
    buf = io.BytesIO()
    image.save(buf, "PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def render(page, dpi, crop):
    if hasattr(page, "get_size"):
        w, h = page.get_size()
        if w <= 0 or h <= 0 or w * h * (dpi / 72) ** 2 > 40_000_000:
            raise ValueError("ocr_render_too_large")
        with contextlib.closing(page.render(scale=dpi / 72)) as bitmap:
            image = bitmap.to_pil().convert("RGB")
    else:
        if page.width * page.height > 40_000_000:
            raise ValueError("ocr_render_too_large")
        image = page.convert("RGB")
    if crop:
        x, y, w, h = (crop[k] for k in ("x", "y", "width", "height"))
        if min(x, y) < 0 or min(w, h) < 1 or x + w > image.width or y + h > image.height:
            raise ValueError("ocr_crop_out_of_bounds")
        image = image.crop((x, y, x+w, y+h))
    return image


def recognize(request, router, image):
    crop = request.get("crop") or {}
    x, y = crop.get("x", 0), crop.get("y", 0)
    if request["engine"] == "render":
        return {"image": encoded(image)}
    image.save("selected.png")
    paddle = request["engine"] == "pp-ocrv6"
    result = router.process("selected.png", profile_name="fast_local_ocr" if paddle else "browser_local",
                            language="ch" if paddle else request["language"], strict_language=True,
                            psm=request["psm"], dpi=request["dpi"])
    if not result.text.strip():
        return {"error": "ocr_no_text"}
    blocks = []
    for block in result.blocks:
        left, top, right, bottom = block["bbox"]
        blocks.append(dict(block, bbox=[left+x, top+y, right+x, bottom+y]))
    return {"text": result.text, "bbox": blocks, "confidence": result.confidence, "engine": request["engine"]}


def router_for(request):
    if request["engine"] == "render":
        return None
    sys.path.insert(0, str(Path(request["documentRoot"]).parent))
    paddle = request["engine"] == "pp-ocrv6"
    from document.ocr.router import OCRRouter, _paddle_model_dirs
    if paddle:
        if os.environ.get("JUSCITE_OCR_V6_PACKAGES"):
            sys.path.insert(0, os.environ["JUSCITE_OCR_V6_PACKAGES"])
        if os.name == "nt":
            libs = (Path(sys.prefix) / "Lib/site-packages/nvidia").glob("*/bin")
            os.environ["PATH"] = os.pathsep.join([*(str(p) for p in libs), os.environ.get("PATH", "")])
        models = _paddle_model_dirs()
        if Path(models.get("text_detection_model_dir", "")).name != "PP-OCRv6_medium_det":
            raise ValueError("ocr_v6_unavailable")
        import importlib.metadata
        if not importlib.metadata.version("paddleocr").startswith("3."):
            raise ValueError("ocr_v6_unavailable")
    else:
        import pytesseract
        pytesseract.pytesseract.tesseract_cmd = request["executable"]
        root = Path(request["tessdata"])
        if not all(lang in ("chi_sim", "eng") and (root/(lang+".traineddata")).is_file()
                   for lang in request["language"].split("+")):
            raise ValueError("ocr_language_unavailable")
        os.environ["TESSDATA_PREFIX"] = str(root)
    return OCRRouter()


def run(request):
    source = Path(request["source"])
    inspecting = request["mode"] == "intake_probe"
    if inspecting and ("text" in request or "docReader" in request):
        return reconcile(read_plain(request), request["waived"])
    from PIL import Image
    import pypdfium2 as pdfium
    pdf = source.suffix.lower() == ".pdf"
    with contextlib.ExitStack() as stack:
        document = stack.enter_context(pdfium.PdfDocument(source) if pdf else Image.open(source))
        total = len(document) if pdf else 1
        numbers = request.get("pages") or list(range(1, total+1))
        if not total or any(n < 1 or n > total for n in numbers):
            raise ValueError("ocr_page_out_of_range")
        if not inspecting and len(numbers) > 50:
            raise ValueError("ocr_split_at_50_pages")
        if not inspecting:
            print(json.dumps({"total": total, "selected": numbers}), flush=True)
            if request["engine"] == "count":
                return {"ok": True, "total": total}
            with contextlib.redirect_stdout(sys.stderr):
                router = router_for(request)
        rows = []
        chars = 0
        for n in numbers:
            with contextlib.closing(document[n-1]) if pdf else contextlib.nullcontext(document) as page:
                if inspecting:
                    row = probe(page, n) if pdf else {"page": n, "status": "scanned", "dpi": 150, "text": ""}
                    chars += len(row["text"])
                    if chars > 100000:
                        raise ValueError("intake_split_required")
                    rows.append(row)
                    continue
                try:
                    image = render(page, request["dpi"], request.get("crop"))
                    with contextlib.redirect_stdout(sys.stderr):
                        row = recognize(request, router, image)
                except ValueError as exc:
                    row = {"error": str(exc) if str(exc).startswith("ocr_") else "ocr_page_failed"}
                except Exception:
                    row = {"error": "ocr_page_failed"}
                print(json.dumps({"page": n, **row}, ensure_ascii=False), flush=True)
        return reconcile(rows, request["waived"]) if inspecting else {"ok": True, "total": total}
