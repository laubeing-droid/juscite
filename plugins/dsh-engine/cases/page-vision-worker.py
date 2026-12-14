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


class Missing(Exception):
    pass


def renderPage(pdfium, source, page_no, dpi):
    with pdfium.PdfDocument(source) as doc:
        page = doc[page_no - 1]
        w, h = page.get_size()
        if w * h * (dpi / 72)**2 > 24000000 or max(w, h) * dpi / 72 > 12000:
            raise Missing("page_too_large")
        bitmap = page.render(scale=dpi / 72, grayscale=True)
        return bitmap.to_pil().convert("L").copy(), len(doc)


def recognizePage(image, office, lang, dpi):
    root = office / "tesseract"
    data = root / "tessdata"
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
    ptr, chars, integer = C.c_void_p, C.c_char_p, C.c_int
    languages = C.POINTER(chars)
    for name, result, args in [
        ("TessVersion", chars, []), ("TessBaseAPICreate", ptr, []),
        ("TessBaseAPIInit3", integer, [ptr, chars, chars]),
        ("TessBaseAPISetImage", None, [ptr, chars, integer, integer, integer, integer]),
        ("TessBaseAPISetSourceResolution", None, [ptr, integer]),
        ("TessBaseAPIGetUTF8Text", ptr, [ptr]), ("TessDeleteText", None, [ptr]),
        ("TessBaseAPIGetLoadedLanguagesAsVector", languages, [ptr]),
        ("TessDeleteTextArray", None, [languages]), ("TessBaseAPIDelete", None, [ptr])
    ]:
        fn = getattr(lib, name)
        fn.restype, fn.argtypes = result, args
    api = lib.TessBaseAPICreate()
    if not api:
        raise Missing("engine_load_failed")
    try:
        with chdir(root):
            initialized = lib.TessBaseAPIInit3(api, b"./tessdata", lang.encode())
        if initialized != 0:
            raise Missing("language_load_failed")
        # Init3 may silently retain just one working language.
        vector = lib.TessBaseAPIGetLoadedLanguagesAsVector(api)
        if not vector:
            raise Missing("language_load_failed")
        try:
            loaded = set()
            index = 0
            while vector[index]:
                loaded.add(vector[index].decode())
                index += 1
            for code in lang.split("+"):
                if code not in loaded:
                    raise Missing("language_missing_" + code)
        finally:
            lib.TessDeleteTextArray(vector)
        pixels = image.tobytes()
        lib.TessBaseAPISetImage(api, pixels, image.width, image.height, 1, image.width)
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


def main():
    parser = argparse.ArgumentParser()
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--pdf", type=Path)
    source.add_argument("--page-image", type=Path)
    source.add_argument("--readiness", action="store_true")
    parser.add_argument("--page", type=int, default=1)
    parser.add_argument("--count", action="store_true")
    parser.add_argument("--out", type=Path)
    parser.add_argument("--timeout", type=int, default=40)
    parser.add_argument("--lang", choices=["chi_sim+eng"], default="chi_sim+eng")
    parser.add_argument("--dpi", type=int, choices=[200, 300], default=300)
    args = parser.parse_args()
    timer = threading.Timer(args.timeout, lambda: os._exit(124))
    timer.daemon = True
    timer.start()
    office = Path(sys.executable).parent.parent
    row = dict(page=args.page, status="failed", text="", engine="Tesseract", sha256="", lang=args.lang, calls=0)
    try:
        try:
            import pypdfium2 as pdfium
            from PIL import Image
        except (ImportError, OSError) as exc:
            raise Missing("renderer_missing") from exc
        if args.count:
            with pdfium.PdfDocument(args.pdf) as doc:
                row.update(totalPages=len(doc), status="ok")
        else:
            pdf = args.pdf
            if args.readiness:
                from reportlab.pdfgen.canvas import Canvas
                pdf = io.BytesIO()
                sample = Canvas(pdf, pagesize=(320, 120))
                sample.setFont("Helvetica", 27)
                sample.drawString(36, 60, "VISION 23456")
                sample.save()
                pdf.seek(0)
            if args.page_image:
                with Image.open(args.page_image) as src:
                    if src.width * src.height > 24000000:
                        raise Missing("page_too_large")
                    image = src.convert("L")
                total = 1
            else:
                image, total = renderPage(pdfium, pdf, args.page, args.dpi)
            digest = hashlib.sha256(("%dx%d:" % image.size).encode())
            digest.update(image.tobytes())
            row.update(totalPages=total, sha256=digest.hexdigest())
            if image.getextrema()[0] >= 249:
                row["status"] = "blank"
            else:
                row["calls"] = 1
                text, engine = recognizePage(image, office, args.lang, args.dpi)
                if args.readiness and "23456" not in text:
                    raise Missing("self_test_failed")
                if not text:
                    raise Missing("unreadable")
                if len(text) > 100000:
                    raise Missing("text_too_large")
                row.update(text=text, engine=engine, status="ok")
    except Missing as exc:
        row["error"] = str(exc)
    except Exception as exc:
        row["error"] = "worker_" + type(exc).__name__
    finally:
        timer.cancel()
    data = json.dumps(row, ensure_ascii=False)
    if args.out:
        args.out.write_text(data, encoding="utf-8")
    else:
        print(data)
    return 2 if row["status"] == "failed" else 0


if __name__ == "__main__":
    sys.exit(main())
