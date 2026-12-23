#!/usr/bin/env python3
"""
长图分割工具：将过长的图片按 Word 页面高度分割为多段，每段适配一页。

用法：
    python split_long_image.py <image_path> [--output_dir <dir>] [--overlap 100]

参数：
    image_path     图片文件的绝对路径
    --output_dir   输出目录（默认与图片同目录下的 split_images/）
    --overlap      分割重叠区域，单位 px（默认 100，避免截断文字行）

输出：
    JSON 格式结果，包含是否分割、图片路径列表等信息。

判断逻辑：
    - A4 纸 + 本技能要求的页边距 → 正文安全区约 177mm × 260mm
    - 内容区宽高比 page_ratio = 260 / 177 ≈ 1.47
    - 若图片 高/宽 > 1.47，说明按正文宽度放置后高度会超出页面，需要分割
    - 每段高度 = 图片宽度 × page_ratio，确保缩放到页宽后刚好占满一页
    - 段与段之间保留 overlap 像素的重叠，避免正好切在文字行中间

依赖：
    Pillow >= 10.0
"""

import argparse
import json
import os
import sys
from pathlib import Path

from PIL import Image

# A4 with this skill's required margins, leaving a small safety allowance so
# Word cannot push a segment into the next page. The first image page reserves
# the group title during DOCX insertion and is scaled down there.
# Page: 210mm x 297mm; margins: top/bottom 18mm, left/right 16mm.
DEFAULT_PAGE_WIDTH_MM = 177.0
DEFAULT_PAGE_HEIGHT_MM = 260.0
DEFAULT_OVERLAP_PX = 100


def split_long_image(
    image_path: str,
    output_dir: str = None,
    page_width_mm: float = DEFAULT_PAGE_WIDTH_MM,
    page_height_mm: float = DEFAULT_PAGE_HEIGHT_MM,
    overlap_px: int = DEFAULT_OVERLAP_PX,
) -> dict:
    """
    检查图片是否过长，如果是则分割为多段。

    每段的宽高比与 Word 页面内容区一致，确保缩放到页面宽度后高度刚好适配一页。

    Returns:
        dict: {
            "success": bool,
            "original_path": str,
            "output_dir": str | None,
            "images": list[str],
            "split": bool,
            "segment_count": int,
            "original_size": [w, h],
            "error": str | None
        }
    """
    image_path = os.path.abspath(image_path)
    if not os.path.isfile(image_path):
        return {
            "success": False,
            "original_path": image_path,
            "output_dir": None,
            "images": [],
            "split": False,
            "segment_count": 0,
            "original_size": None,
            "error": f"Image file not found: {image_path}",
        }

    try:
        img = Image.open(image_path)
        img_width, img_height = img.size
    except Exception as e:
        return {
            "success": False,
            "original_path": image_path,
            "output_dir": None,
            "images": [],
            "split": False,
            "segment_count": 0,
            "original_size": None,
            "error": f"Failed to open image: {e}",
        }

    if img_width == 0 or img_height == 0:
        return {
            "success": False,
            "original_path": image_path,
            "output_dir": None,
            "images": [],
            "split": False,
            "segment_count": 0,
            "original_size": [img_width, img_height],
            "error": "Image has zero dimension",
        }

    # Page content area aspect ratio (height / width)
    page_ratio = page_height_mm / page_width_mm  # ~1.68

    # Image aspect ratio (height / width)
    img_ratio = img_height / img_width

    # No splitting needed — image fits within one page when scaled to page width
    if img_ratio <= page_ratio:
        return {
            "success": True,
            "original_path": image_path,
            "output_dir": None,
            "images": [image_path],
            "split": False,
            "segment_count": 1,
            "original_size": [img_width, img_height],
            "error": None,
        }

    # ---- Splitting needed ----
    # Each segment height (in image pixels) = img_width * page_ratio
    # This ensures: when segment is scaled to page content width,
    # its height = page content height (fits exactly one page)
    segment_height = int(img_width * page_ratio)

    # Step between segments (with overlap to avoid cutting through text)
    step = segment_height - overlap_px
    if step <= 0:
        # Overlap too large, fallback to no overlap
        step = segment_height

    # Calculate crop regions: (left, top, right, bottom)
    segments = []
    y = 0
    while y < img_height:
        top = y
        bottom = min(y + segment_height, img_height)
        segments.append((0, top, img_width, bottom))
        if bottom >= img_height:
            break
        y += step

    # Create output directory
    img_name = Path(image_path).stem
    img_ext = Path(image_path).suffix or ".png"
    if output_dir is None:
        output_dir = os.path.join(os.path.dirname(image_path), "split_images")
    else:
        output_dir = os.path.abspath(output_dir)
    os.makedirs(output_dir, exist_ok=True)

    # Crop and save each segment
    output_images = []
    for i, (left, top, right, bottom) in enumerate(segments):
        segment = img.crop((left, top, right, bottom))
        seg_filename = f"{img_name}_seg{i + 1:02d}{img_ext}"
        seg_path = os.path.join(output_dir, seg_filename)

        # Handle RGBA -> RGB conversion for JPEG
        if img_ext.lower() in (".jpg", ".jpeg") and segment.mode in ("RGBA", "P"):
            segment = segment.convert("RGB")

        segment.save(seg_path)

        if os.path.isfile(seg_path) and os.path.getsize(seg_path) > 0:
            output_images.append(os.path.abspath(seg_path))
        else:
            return {
                "success": False,
                "original_path": image_path,
                "output_dir": output_dir,
                "images": output_images,
                "split": True,
                "segment_count": len(output_images),
                "original_size": [img_width, img_height],
                "error": f"Failed to save segment {i + 1}",
            }

    return {
        "success": True,
        "original_path": image_path,
        "output_dir": output_dir,
        "images": output_images,
        "split": True,
        "segment_count": len(output_images),
        "original_size": [img_width, img_height],
        "error": None,
    }


def main():
    parser = argparse.ArgumentParser(
        description="Split long images into page-sized segments for Word documents"
    )
    parser.add_argument("image_path", help="Absolute path to the image file")
    parser.add_argument(
        "--output_dir",
        default=None,
        help="Output directory (default: <img_dir>/split_images/)",
    )
    parser.add_argument(
        "--page_width",
        type=float,
        default=DEFAULT_PAGE_WIDTH_MM,
        help=f"Page content width in mm (default: {DEFAULT_PAGE_WIDTH_MM})",
    )
    parser.add_argument(
        "--page_height",
        type=float,
        default=DEFAULT_PAGE_HEIGHT_MM,
        help=f"Page content height in mm (default: {DEFAULT_PAGE_HEIGHT_MM})",
    )
    parser.add_argument(
        "--overlap",
        type=int,
        default=DEFAULT_OVERLAP_PX,
        help=f"Overlap between segments in px (default: {DEFAULT_OVERLAP_PX})",
    )

    args = parser.parse_args()

    result = split_long_image(
        args.image_path,
        args.output_dir,
        args.page_width,
        args.page_height,
        args.overlap,
    )
    print(json.dumps(result, ensure_ascii=False, indent=2))

    if not result["success"]:
        sys.exit(1)


if __name__ == "__main__":
    main()
