import argparse
from contextlib import chdir
import ctypes as C
import hashlib
import io
import json
import os
from pathlib import Path
import sys
import threading

TESS_SIGS = [
    ("TessVersion", C.c_char_p, []), ("TessBaseAPICreate", C.c_void_p, []),
    ("TessBaseAPIInit3", C.c_int, [C.c_void_p, C.c_char_p, C.c_char_p]),
    ("TessBaseAPISetImage", None, [C.c_void_p, C.c_char_p, C.c_int, C.c_int, C.c_int, C.c_int]),
    ("TessBaseAPISetSourceResolution", None, [C.c_void_p, C.c_int]),
    ("TessBaseAPIGetUTF8Text", C.c_void_p, [C.c_void_p]), ("TessDeleteText", None, [C.c_void_p]),
    ("TessBaseAPIGetLoadedLanguagesAsVector", C.POINTER(C.c_char_p), [C.c_void_p]),
    ("TessDeleteTextArray", None, [C.POINTER(C.c_char_p)]), ("TessBaseAPIDelete", None, [C.c_void_p]),
]


class Missing(Exception):
    pass


def renderPage(pdfium, source, page_no, dpi):
    with pdfium.PdfDocument(source) as doc:
        page = doc[page_no - 1]
        w, h = page.get_size()
        if w * h * (dpi / 72) ** 2 > 24000000 or max(w, h) * dpi / 72 > 12000:
            raise Missing("page_too_large")
        return page.render(scale=dpi / 72, grayscale=True).to_pil().convert("L").copy(), len(doc)


def _load_tesseract(office, lang):
    root, data = office / "tesseract", office / "tesseract" / "tessdata"
    if not (root / "tesseract.exe").is_file() or not (root / "tesseract55.dll").is_file():
        raise Missing("engine_missing")
    for code in lang.split("+"):
        if not (data / (code + ".traineddata")).is_file():
            raise Missing("language_missing_" + code)
    try:
        with os.add_dll_directory(str(root)):
            lib = C.CDLL(str(root / "tesseract55.dll"))
    except OSError as exc:
        raise Missing("engine_load_failed") from exc
    for name, result, args in TESS_SIGS:
        fn = getattr(lib, name)
        fn.restype, fn.argtypes = result, args
    return lib, root


def _verify_languages(lib, api, lang):
    vector = lib.TessBaseAPIGetLoadedLanguagesAsVector(api)
    if not vector:
        raise Missing("language_load_failed")
    try:
        loaded, index = set(), 0
        while vector[index]:
            loaded.add(vector[index].decode())
            index += 1
        for code in lang.split("+"):
            if code not in loaded:
                raise Missing("language_missing_" + code)
    finally:
        lib.TessDeleteTextArray(vector)


def recognizePage(image, office, lang, dpi):
    lib, root = _load_tesseract(office, lang)
    api = lib.TessBaseAPICreate()
    if not api:
        raise Missing("engine_load_failed")
    try:
        with chdir(root):
            if lib.TessBaseAPIInit3(api, b"./tessdata", lang.encode()) != 0:
                raise Missing("language_load_failed")
        _verify_languages(lib, api, lang)
        lib.TessBaseAPISetImage(api, image.tobytes(), image.width, image.height, 1, image.width)
        lib.TessBaseAPISetSourceResolution(api, dpi)
        text = lib.TessBaseAPIGetUTF8Text(api)
        if not text:
            raise Missing("recognition_failed")
        try:
            return C.string_at(text).decode("utf-8").strip(), "Tesseract " + lib.TessVersion().decode()
        finally:
            lib.TessDeleteText(text)
    finally:
        lib.TessBaseAPIDelete(api)


def _parse_args():
    p = argparse.ArgumentParser()
    src = p.add_mutually_exclusive_group(required=True)
    src.add_argument("--pdf", type=Path)
    src.add_argument("--page-image", type=Path)
    src.add_argument("--readiness", action="store_true")
    p.add_argument("--page", type=int, default=1)
    p.add_argument("--count", action="store_true")
    p.add_argument("--out", type=Path)
    p.add_argument("--timeout", type=int, default=40)
    p.add_argument("--lang", choices=["chi_sim+eng"], default="chi_sim+eng")
    p.add_argument("--dpi", type=int, choices=[200, 300], default=300)
    return p.parse_args()


def _load_image(args, pdfium, Image):
    if args.page_image:
        with Image.open(args.page_image) as src:
            if src.width * src.height > 24000000:
                raise Missing("page_too_large")
            return src.convert("L"), 1
    pdf = args.pdf
    if args.readiness:
        from reportlab.pdfgen.canvas import Canvas
        pdf = io.BytesIO()
        sample = Canvas(pdf, pagesize=(320, 120))
        sample.setFont("Helvetica", 27)
        sample.drawString(36, 60, "VISION 23456")
        sample.save()
        pdf.seek(0)
    return renderPage(pdfium, pdf, args.page, args.dpi)


def _run_job(args, office, row):
    try:
        import pypdfium2 as pdfium
        from PIL import Image
    except (ImportError, OSError) as exc:
        raise Missing("renderer_missing") from exc
    if args.count:
        with pdfium.PdfDocument(args.pdf) as doc:
            row.update(totalPages=len(doc), status="ok")
        return
    image, total = _load_image(args, pdfium, Image)
    digest = hashlib.sha256(("%dx%d:" % image.size).encode())
    digest.update(image.tobytes())
    row.update(totalPages=total, sha256=digest.hexdigest())
    if image.getextrema()[0] >= 249:
        row["status"] = "blank"
        return
    row["calls"] = 1
    text, engine = recognizePage(image, office, args.lang, args.dpi)
    if args.readiness and "23456" not in text:
        raise Missing("self_test_failed")
    if not text:
        raise Missing("unreadable")
    if len(text) > 100000:
        raise Missing("text_too_large")
    row.update(text=text, engine=engine, status="ok")


def main():
    args = _parse_args()
    timer = threading.Timer(args.timeout, lambda: os._exit(124))
    timer.daemon = True
    timer.start()
    row = dict(page=args.page, status="failed", text="", engine="Tesseract", sha256="", lang=args.lang, calls=0)
    try:
        _run_job(args, Path(sys.executable).parent.parent, row)
    except Missing as exc:
        row["error"] = str(exc)
    except Exception as exc:
        row["error"] = "worker_" + type(exc).__name__
    finally:
        timer.cancel()
    data = json.dumps(row, ensure_ascii=False)
    args.out.write_text(data, encoding="utf-8") if args.out else print(data)
    return 2 if row["status"] == "failed" else 0


if __name__ == "__main__":
    sys.exit(main())
