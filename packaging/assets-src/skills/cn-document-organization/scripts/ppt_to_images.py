#!/usr/bin/env python3
"""Convert a PPT/PPTX deck to one PNG per slide via Microsoft PowerPoint COM (win32com).

Requires Windows + Microsoft PowerPoint + pywin32.

Usage:
    python ppt_to_images_win32.py <ppt_path> --output_dir <dir> [--dpi 150] [--resume]
    python ppt_to_images_win32.py <ppt_path> --output_dir <dir> --width 1920 --height 1080
"""

import argparse
import json
import os
import sys
import time
from pathlib import Path

try:
    import pythoncom
    import win32com.client
except ImportError:
    pythoncom = None
    win32com = None


def _load_manifest(path):
    if os.path.isfile(path):
        try:
            with open(path, encoding="utf-8") as handle:
                data = json.load(handle)
            data.setdefault("ppts", {})
            return data
        except (OSError, json.JSONDecodeError):
            pass
    return {"version": 1, "ppts": {}}


def _write_manifest(path, manifest):
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(manifest, handle, ensure_ascii=False, indent=2)


def _record_manifest(path, manifest, ppt_path, result):
    manifest["ppts"][ppt_path] = result
    _write_manifest(path, manifest)
    return result


def _image_complete(path):
    return os.path.isfile(path) and os.path.getsize(path) > 0


def _slide_pixel_size(presentation, dpi, width, height):
    if width and height:
        return int(width), int(height)
    page = presentation.PageSetup
    px_w = int(round(float(page.SlideWidth) / 72.0 * dpi))
    px_h = int(round(float(page.SlideHeight) / 72.0 * dpi))
    return max(px_w, 1), max(px_h, 1)


def _export_slide(slide, image_path, px_w, px_h):
    # FilterName is "PNG"; ScaleWidth/ScaleHeight are pixels.
    slide.Export(image_path, "PNG", px_w, px_h)
    if not _image_complete(image_path):
        raise RuntimeError(f"PowerPoint exported an empty file: {image_path}")


def convert(ppt_path, output_dir, resume=False, dpi=150, width=None, height=None):
    ppt_path = str(Path(ppt_path).resolve())
    output_dir = str(Path(output_dir).resolve())
    stem = Path(ppt_path).stem
    os.makedirs(output_dir, exist_ok=True)
    manifest_path = os.path.join(output_dir, "manifest.json")
    manifest = _load_manifest(manifest_path)

    def finish(result):
        return _record_manifest(manifest_path, manifest, ppt_path, result)

    if pythoncom is None or win32com is None:
        return finish({
            "success": False,
            "status": "failed",
            "ppt_path": ppt_path,
            "images": [],
            "page_count": 0,
            "skipped": 0,
            "seconds": 0.0,
            "error": "pywin32 is required; install it with: pip install pywin32",
        })

    if not os.path.isfile(ppt_path):
        return finish({
            "success": False,
            "status": "failed",
            "ppt_path": ppt_path,
            "images": [],
            "page_count": 0,
            "skipped": 0,
            "seconds": 0.0,
            "error": f"PPT file not found: {ppt_path}",
        })

    previous = manifest["ppts"].get(ppt_path)
    if resume and previous and previous.get("status") == "ok" and all(
        _image_complete(path) for path in previous.get("images", [])
    ):
        return previous

    pythoncom.CoInitialize()
    powerpoint = None
    presentation = None
    started_app = False
    started = time.perf_counter()
    images = []
    skipped = 0

    try:
        try:
            powerpoint = win32com.client.GetActiveObject("PowerPoint.Application")
        except Exception:
            powerpoint = win32com.client.Dispatch("PowerPoint.Application")
            started_app = True

        # Visible is required on many PowerPoint versions for Export to succeed.
        try:
            powerpoint.Visible = 1
        except Exception:
            pass
        try:
            powerpoint.DisplayAlerts = 0  # ppAlertsNone
        except Exception:
            pass

        # Open(FileName, ReadOnly, Untitled, WithWindow)
        presentation = powerpoint.Presentations.Open(ppt_path, True, False, False)
        page_count = int(presentation.Slides.Count)
        px_w, px_h = _slide_pixel_size(presentation, dpi, width, height)

        planned = [
            os.path.abspath(os.path.join(output_dir, f"{stem}_page_{index:03d}.png"))
            for index in range(1, page_count + 1)
        ]

        if resume and planned and all(_image_complete(path) for path in planned):
            presentation.Close()
            presentation = None
            return finish({
                "success": True,
                "status": "ok",
                "ppt_path": ppt_path,
                "images": planned,
                "page_count": page_count,
                "skipped": page_count,
                "width": px_w,
                "height": px_h,
                "seconds": round(time.perf_counter() - started, 2),
                "error": None,
            })

        for index in range(1, page_count + 1):
            image_path = planned[index - 1]
            if resume and _image_complete(image_path):
                images.append(image_path)
                skipped += 1
                continue
            _export_slide(presentation.Slides(index), image_path, px_w, px_h)
            images.append(image_path)

        presentation.Close()
        presentation = None
        return finish({
            "success": True,
            "status": "ok",
            "ppt_path": ppt_path,
            "images": images,
            "page_count": page_count,
            "skipped": skipped,
            "width": px_w,
            "height": px_h,
            "seconds": round(time.perf_counter() - started, 2),
            "error": None,
        })
    except Exception as exc:
        return finish({
            "success": False,
            "status": "failed",
            "ppt_path": ppt_path,
            "images": images,
            "page_count": len(images),
            "skipped": skipped,
            "seconds": round(time.perf_counter() - started, 2),
            "error": str(exc),
        })
    finally:
        try:
            if presentation is not None:
                presentation.Close()
        except Exception:
            pass
        if started_app and powerpoint is not None:
            try:
                powerpoint.Quit()
            except Exception:
                pass
        pythoncom.CoUninitialize()


def main():
    parser = argparse.ArgumentParser(
        description="Export PPT/PPTX slides as PNG images via PowerPoint COM"
    )
    parser.add_argument("ppt_path", help="Path to PPT/PPTX file")
    parser.add_argument("--output_dir", required=True, help="Output directory for PNGs")
    parser.add_argument("--dpi", type=int, default=150, help="Export DPI used to size pixels from slide size (default: 150)")
    parser.add_argument("--width", type=int, default=None, help="Override export width in pixels")
    parser.add_argument("--height", type=int, default=None, help="Override export height in pixels")
    parser.add_argument("--resume", action="store_true", help="Skip slides whose PNG already exists")
    args = parser.parse_args()

    if (args.width is None) ^ (args.height is None):
        parser.error("--width and --height must be provided together")

    result = convert(
        args.ppt_path,
        args.output_dir,
        resume=args.resume,
        dpi=args.dpi,
        width=args.width,
        height=args.height,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))
    if not result.get("success"):
        sys.exit(1)


if __name__ == "__main__":
    main()
