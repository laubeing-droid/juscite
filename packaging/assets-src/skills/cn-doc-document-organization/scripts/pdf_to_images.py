#!/usr/bin/env python3
"""
PDF 转图片工具：将 PDF 文件的每一页转换为 PNG 图片。

用法：
    python pdf_to_images.py <pdf_path> [--output_dir <dir>] [--dpi 200] [--quality 95]

参数：
    pdf_path       PDF 文件的绝对路径
    --output_dir   输出目录（默认与 PDF 同目录下的 pdf_images/ 子目录）
    --dpi          渲染 DPI（默认 200，兼顾清晰度与文件大小）
    --quality      PNG 压缩质量 0-100（默认 95）

输出：
    在 output_dir 目录下生成 <pdf文件名>_page_001.png, <pdf文件名>_page_002.png, ...
    返回 JSON 格式结果，包含成功/失败信息和图片路径列表。

依赖：
    pymupdf (fitz) >= 1.23
"""

import argparse
import json
import os
import sys
from pathlib import Path

# P01-W15 适配：按 P13-W08 软前置走“基本脚本直接吃本机原件”，渲染后端
# 依次尝试随包 pymupdf（fitz，py311 附加站台）与 Office runtime 自带 pypdfium2；
# 两者都缺时具名失败（success=False + error），不静默跳过。
def _ensure_dependency_paths() -> None:
    import sys as _sys
    candidates = []
    for key in ("JUSCITE_PY311_SITE", "JUSCITE_FITZ_SITE"):
        value = os.environ.get(key, "").strip()
        if value:
            candidates.append(Path(value))
    for parent in Path(_sys.executable).resolve().parents[:3]:
        candidates.append(parent / "watermark" / "py311-site")
    build_repo = os.environ.get("JUSCITE_BUILD_REPO", "").strip()
    if build_repo:
        root = Path(build_repo)
        candidates.append(root / "packaging" / "out" / "app-dir" / "resources" / "watermark" / "py311-site")
    for parent in Path(__file__).resolve().parents[:7]:
        candidates.append(parent / "packaging" / "out" / "app-dir" / "resources" / "watermark" / "py311-site")
        candidates.append(parent / "packaging" / "assets-src" / "watermark" / "py311-site")
    for candidate in candidates:
        try:
            text = str(candidate)
            if candidate.is_dir() and text not in _sys.path:
                _sys.path.append(text)
        except OSError:
            continue


def _load_renderer():
    try:
        import pymupdf
        return "pymupdf", pymupdf
    except ImportError:
        pass
    try:
        import fitz as pymupdf
        return "pymupdf", pymupdf
    except ImportError:
        pass
    try:
        import pypdfium2 as pdfium
        return "pypdfium2", pdfium
    except ImportError:
        return None, None


def convert_pdf_to_images(pdf_path: str, output_dir: str = None, dpi: int = 200, quality: int = 95) -> dict:
    """
    将 PDF 文件的每一页转换为 PNG 图片。

    Args:
        pdf_path: PDF 文件的绝对路径
        output_dir: 输出目录，默认为 PDF 同目录下的 pdf_images/
        dpi: 渲染 DPI
        quality: PNG 质量

    Returns:
        dict: {
            "success": bool,
            "pdf_path": str,
            "output_dir": str,
            "images": list[str],  # 生成的图片绝对路径列表
            "page_count": int,
            "error": str | None
        }
    """
    pdf_path = os.path.abspath(pdf_path)
    if not os.path.isfile(pdf_path):
        return {
            "success": False,
            "pdf_path": pdf_path,
            "output_dir": None,
            "images": [],
            "page_count": 0,
            "error": f"PDF file not found: {pdf_path}"
        }

    pdf_name = Path(pdf_path).stem
    if output_dir is None:
        output_dir = os.path.join(os.path.dirname(pdf_path), "pdf_images")
    else:
        output_dir = os.path.abspath(output_dir)

    os.makedirs(output_dir, exist_ok=True)

    _ensure_dependency_paths()
    backend, module = _load_renderer()
    if backend is None:
        return {
            "success": False,
            "pdf_path": pdf_path,
            "output_dir": output_dir,
            "images": [],
            "page_count": 0,
            "error": "pymupdf/pypdfium2 is not installed; PDF page rendering backend unavailable",
        }

    zoom = dpi / 72.0  # 72 is the default PDF DPI
    images = []
    if backend == "pypdfium2":
        try:
            document = module.PdfDocument(pdf_path)
        except Exception as e:
            return {
                "success": False, "pdf_path": pdf_path, "output_dir": output_dir,
                "images": [], "page_count": 0, "error": f"Failed to open PDF: {e}",
            }
        try:
            page_count = len(document)
            for page_num in range(page_count):
                page = document[page_num]
                bitmap = page.render(scale=zoom)
                img_filename = f"{pdf_name}_page_{page_num + 1:03d}.png"
                img_path = os.path.join(output_dir, img_filename)
                bitmap.to_pil().save(img_path)
                if os.path.isfile(img_path) and os.path.getsize(img_path) > 0:
                    images.append(os.path.abspath(img_path))
                else:
                    return {
                        "success": False, "pdf_path": pdf_path, "output_dir": output_dir,
                        "images": images, "page_count": page_num + 1,
                        "error": f"Failed to save page {page_num + 1} as image",
                    }
            return {
                "success": True, "pdf_path": pdf_path, "output_dir": output_dir,
                "images": images, "page_count": len(images), "error": None,
            }
        except Exception as e:
            return {
                "success": False, "pdf_path": pdf_path, "output_dir": output_dir,
                "images": images, "page_count": len(images), "error": f"Error during conversion: {e}",
            }
        finally:
            try:
                document.close()
            except Exception:
                pass

    try:
        doc = module.open(pdf_path)
    except Exception as e:
        return {
            "success": False,
            "pdf_path": pdf_path,
            "output_dir": output_dir,
            "images": [],
            "page_count": 0,
            "error": f"Failed to open PDF: {e}"
        }

    mat = module.Matrix(zoom, zoom)
    try:
        for page_num in range(len(doc)):
            page = doc.load_page(page_num)
            pix = page.get_pixmap(matrix=mat)

            img_filename = f"{pdf_name}_page_{page_num + 1:03d}.png"
            img_path = os.path.join(output_dir, img_filename)
            pix.save(img_path)

            if os.path.isfile(img_path) and os.path.getsize(img_path) > 0:
                images.append(os.path.abspath(img_path))
            else:
                return {
                    "success": False,
                    "pdf_path": pdf_path,
                    "output_dir": output_dir,
                    "images": images,
                    "page_count": page_num + 1,
                    "error": f"Failed to save page {page_num + 1} as image"
                }

        doc.close()
        return {
            "success": True,
            "pdf_path": pdf_path,
            "output_dir": output_dir,
            "images": images,
            "page_count": len(images),
            "error": None
        }
    except Exception as e:
        try:
            doc.close()
        except Exception:
            pass
        return {
            "success": False,
            "pdf_path": pdf_path,
            "output_dir": output_dir,
            "images": images,
            "page_count": len(images),
            "error": f"Error during conversion: {e}"
        }


def main():
    parser = argparse.ArgumentParser(description="Convert PDF pages to PNG images")
    parser.add_argument("pdf_path", help="Absolute path to the PDF file")
    parser.add_argument("--output_dir", default=None, help="Output directory (default: <pdf_dir>/pdf_images/)")
    parser.add_argument("--dpi", type=int, default=200, help="Render DPI (default: 200)")
    parser.add_argument("--quality", type=int, default=95, help="PNG quality 0-100 (default: 95)")

    args = parser.parse_args()

    result = convert_pdf_to_images(args.pdf_path, args.output_dir, args.dpi, args.quality)
    print(json.dumps(result, ensure_ascii=False, indent=2))

    if not result["success"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
