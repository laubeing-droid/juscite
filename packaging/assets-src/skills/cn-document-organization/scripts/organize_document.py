#!/usr/bin/env python3
"""Recursively collect document files, convert them to PNG, group them, and build a DOCX."""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import sys
from pathlib import Path

# 脚本目录加入 sys.path（子进程以 -I 隔离模式调用时仍能导入同目录转换模块）。
_SCRIPT_DIR = str(Path(__file__).resolve().parent)
if _SCRIPT_DIR not in sys.path:
    sys.path.insert(0, _SCRIPT_DIR)

IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".bmp", ".webp", ".tiff", ".tif"}
PDF_EXTENSIONS = {".pdf"}
PPT_EXTENSIONS = {".ppt", ".pptx"}
VIDEO_EXTENSIONS = {
    ".mp4", ".mov", ".avi", ".mkv", ".webm", ".m4v", ".wmv", ".flv", ".mpeg", ".mpg"
}
SUPPORTED_EXTENSIONS = IMAGE_EXTENSIONS | PDF_EXTENSIONS | PPT_EXTENSIONS | VIDEO_EXTENSIONS
DEFAULT_WORK_DIR = ".document_work"
DEFAULT_OUTPUT = "output/document_list.docx"
UNNAMED_GROUP = "\u672a\u89c4\u8303\u547d\u540d\u6587\u6863"
FILENAME_GROUP_TYPE = "filename-classification"
CONTENT_GROUP_TYPE = "content-classification"
CLASSIFIED_FILENAME_GROUP_TYPE = "classified-by-filename"
CLASSIFIED_CONTENT_GROUP_TYPE = "classified-by-content"
CLASSIFICATION_FILENAME = "classification_template.json"
CLASSIFICATION_BATCH_SIZE = 12

# A4 content area with the required margins is 17.8cm x 26.1cm. Keep a small
# safety allowance for Word's line boxes and printer rounding.
DOCX_IMAGE_MAX_WIDTH_CM = 17.7
DOCX_IMAGE_MAX_HEIGHT_CM = 23.6
DOCX_SPLIT_WIDTH_MM = DOCX_IMAGE_MAX_WIDTH_CM * 10
# Leave 1mm below the 26.1cm page content height. The first image page has a
# group title and is scaled down to DOCX_IMAGE_MAX_HEIGHT_CM when inserted.
DOCX_SPLIT_HEIGHT_MM = 260.0

# P01-W15 适配：随包附加站台（pymupdf/opencv/pikepdf，存在时追加到 sys.path 尾部，
# 不覆盖 Office runtime 自带包）；缺后端时各转换器具名失败进入 partial。
SUMMARY_COLUMN_WIDTHS = (800, 2100, 900, 1400, 1400, 3492)
SUMMARY_HEADERS = ("组序", "组名", "图片数", "材料页", "物理页", "备注")
SUMMARY_LINE_PT = 24.0
SUMMARY_CELL_MARGIN_PT = 8.0
PAGE_CONTENT_HEIGHT_PT = 739.8
TITLE_BLOCK_PT = 24.0


def _ensure_dependency_paths() -> None:
    candidates = []
    for key in ("JUSCITE_PY311_SITE", "JUSCITE_FITZ_SITE"):
        value = os.environ.get(key, "").strip()
        if value:
            candidates.append(Path(value))
    for parent in Path(sys.executable).resolve().parents[:3]:
        candidates.append(parent / "watermark" / "py311-site")
    build_repo = os.environ.get("JUSCITE_BUILD_REPO", "").strip()
    if build_repo:
        root = Path(build_repo)
        candidates.append(root / "packaging" / "out" / "app-dir" / "resources" / "watermark" / "py311-site")
        candidates.append(root.parent.parent / "竞品情报工作区" / "流程" / "代码精读-20261206" / "施工方案-逐条归位" / "补读源码" / "混合水印现成方案" / "py311-site")
    for parent in Path(__file__).resolve().parents[:7]:
        candidates.append(parent / "packaging" / "out" / "app-dir" / "resources" / "watermark" / "py311-site")
        candidates.append(parent / "packaging" / "assets-src" / "watermark" / "py311-site")
        candidates.append(parent.parent.parent / "竞品情报工作区" / "流程" / "代码精读-20261206" / "施工方案-逐条归位" / "补读源码" / "混合水印现成方案" / "py311-site")
    for candidate in candidates:
        try:
            text = str(candidate)
            if candidate.is_dir() and text not in sys.path:
                sys.path.append(text)
        except OSError:
            continue


def _sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def _resource_key(source_fid: str, revision: str) -> str:
    safe_fid = re.sub(r"[^0-9A-Za-z._-]+", "_", str(source_fid)).strip("._") or "src"
    return f"{safe_fid[:64]}-{str(revision)[:12]}"


def _record_order_key(record: dict):
    return (record["source_relative"].lower(), record["page_index"], record["long_segment_index"], record["source_relative"])


def _estimate_text_lines(text: str, width_twips: int, font_pt: float = 14.0) -> int:
    usable = max(width_twips / 20.0 - SUMMARY_CELL_MARGIN_PT - 2.0, 1.0)
    total = 0.0
    for ch in str(text or ""):
        code = ord(ch)
        if code >= 0x2E80 or ch in "，。；：（）【】「」！？":
            total += font_pt
        else:
            total += font_pt * 0.55
    return max(1, math.ceil(total / usable))


def _summary_row_height(values) -> float:
    lines = max(_estimate_text_lines(value, width) for value, width in zip(values, SUMMARY_COLUMN_WIDTHS))
    return lines * SUMMARY_LINE_PT + SUMMARY_CELL_MARGIN_PT


def _summary_table_rows(groups: list[dict]) -> list[tuple]:
    rows = [SUMMARY_HEADERS]
    notes = {
        "directory": "按子目录归组",
        "normalized-name": "按规范命名归组",
        "unnamed": "文件名未规范",
    }
    notes[CLASSIFIED_FILENAME_GROUP_TYPE] = "按文件名相关性归组"
    notes[CLASSIFIED_CONTENT_GROUP_TYPE] = "按图片内容归组"
    notes["classified"] = "按内容相关性归组"
    for index, group in enumerate(groups, 1):
        rows.append((
            str(index), group["name"], str(len(group["images"])),
            f"第{group.get('materialPageStart', 0)}-{group.get('materialPageEnd', 0)}页",
            f"第{group.get('physicalPageStart', 0)}-{group.get('physicalPageEnd', 0)}页",
            notes.get(group["source_type"], ""),
        ))
    return rows


def _layout_page_map(groups: list[dict]) -> dict:
    """确定性地计算总表跨页与各组物理页映射（与 _build_docx 同一行高模型）。

    物理页起点取决于总表占用页数，而总表行高又取决于“物理页”列文本宽度，故按
    固定点迭代（通常 1-2 轮收敛）。"""
    def assign(summary_pages: int) -> None:
        physical = summary_pages + 1
        material_page = 0
        for group in groups:
            group["materialPageStart"] = material_page + 1
            group["physicalPageStart"] = physical
            for image in group["images"]:
                material_page += 1
                image["material_page"] = material_page
                image["physical_page"] = physical
                physical += 1
            group["materialPageEnd"] = material_page
            group["physicalPageEnd"] = physical - 1

    def measure() -> tuple:
        rows = _summary_table_rows(groups)
        pages, used, header_height = 0, TITLE_BLOCK_PT, 0.0
        row_pages = []
        for row_index, values in enumerate(rows):
            height = _summary_row_height(values)
            if row_index == 0:
                header_height = height
            if used + height > PAGE_CONTENT_HEIGHT_PT + 1e-6 and used > 0.0:
                pages += 1
                used = 0.0
                if row_index > 0:
                    used += header_height
            used += height
            row_pages.append(pages + 1)
        return pages + 1, row_pages

    summary_pages = 1
    row_pages = []
    for _ in range(6):
        assign(summary_pages)
        measured, row_pages = measure()
        if measured == summary_pages:
            break
        summary_pages = measured
    assign(summary_pages)
    page_map = []
    for group in groups:
        for image in group["images"]:
            page_map.append({
                "materialPage": image["material_page"], "physicalPage": image["physical_page"],
                "group": group["name"],
                "source_relative": image.get("source_relative", ""), "sourceFid": image.get("sourceFid", ""),
                "revision": image.get("revision", ""), "page_index": image.get("page_index", 1),
                "long_segment_index": image.get("long_segment_index", 1), "path": image.get("path", ""),
            })
    return {"summaryPages": summary_pages, "physicalPageCount": max(
                (g["physicalPageEnd"] for g in groups), default=summary_pages),
            "summaryRowPages": row_pages, "pageMap": page_map}


def _relative_key(path: Path, root: Path) -> str:
    return path.resolve().relative_to(root.resolve()).as_posix()


def _source_id(source: Path) -> str:
    return hashlib.sha1(str(source.resolve()).encode("utf-8")).hexdigest()[:12]


def _normalized_group(stem: str) -> str | None:
    """Recognize common group_001, group-page-001, and group-第1页 forms."""
    value = re.sub(r"\s+", " ", stem).strip()
    patterns = (
        r"^(?P<group>.+?)[ _-]+(?:page|slide|frame|keyframe|seg(?:ment)?)[ _-]*\d{1,4}$",
        r"^(?P<group>.+?)[ _-]+(?:第)?\d{1,4}(?:页|張|张)?$",
        r"^(?P<group>.+?)[ _-]+[（(]?(?:序号|编号)?\d{1,4}[）)]?$",
    )
    for pattern in patterns:
        match = re.match(pattern, value, flags=re.IGNORECASE)
        if match:
            group = re.sub(r"[ _-]+", " ", match.group("group")).strip(" _-")
            if group:
                return group
    return None


def _semantic_name_hint(stem: str) -> str | None:
    """Return meaningful filename content after removing common ordering prefixes/suffixes."""
    value = re.sub(r"\s+", " ", stem).strip()
    value = re.sub(
        r"^(?:\d{1,5}|[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e]+)"
        r"[\s._-]+",
        "",
        value,
    )
    value = re.sub(
        r"[\s._-]+(?:\d{1,5}|[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e]+)$",
        "",
        value,
    )
    value = re.sub(r"(?<=[\u4e00-\u9fff])\d{1,5}$", "", value)
    value = value.strip(" _-.")
    if (
        not value
        or re.fullmatch(r"(?:\d{1,5}|[\u4e00\u4e8c\u4e09\u56db\u4e94\u516d\u4e03\u516b\u4e5d\u5341\u767e]+)", value)
        or re.fullmatch(r"[\W_]+", value, flags=re.UNICODE)
    ):
        return None
    generic = re.sub(r"[\s._-]+", "", value).lower()
    if (
        re.fullmatch(r"(?:img|dsc|dscn|pic|photo|image|screenshot|capture)\d*", generic)
        or generic.startswith(
            ("微信图片", "截图", "屏幕截图", "未命名")
        )
    ):
        return None
    return value


def _scan(root: Path, excluded: set[Path]) -> list[Path]:
    files = []
    for path in root.rglob("*"):
        if not path.is_file() or path.suffix.lower() not in SUPPORTED_EXTENSIONS:
            continue
        resolved = path.resolve()
        if any(resolved == item or item in resolved.parents for item in excluded):
            continue
        files.append(path)
    return sorted(files, key=lambda item: _relative_key(item, root).lower())


def _copy_or_convert(source: Path, root: Path, work_dir: Path, video_count: int, dpi: int,
                     source_fid: str = "", revision: str = ""):
    _ensure_dependency_paths()
    relative_parent = source.parent.resolve().relative_to(root.resolve())
    destination = work_dir / "converted" / relative_parent / _resource_key(source_fid, revision)
    destination.mkdir(parents=True, exist_ok=True)
    suffix = source.suffix.lower()
    marker = destination / "conversion.json"
    if marker.is_file():
        try:
            data = json.loads(marker.read_text(encoding="utf-8"))
            images = [Path(item) for item in data.get("images", [])]
            if (data.get("sourceFid") == source_fid and data.get("revision") == revision
                    and data.get("success") is True and images
                    and all(p.is_file() and p.stat().st_size > 0 for p in images)):
                return images, {"kind": data.get("kind", ""), "success": True, "source": str(source),
                                "error": None, "resumed": True,
                                "timestamps_seconds": data.get("timestamps_seconds")}
        except (OSError, ValueError, TypeError):
            pass

    def remember(images, conversion):
        resolved = [Path(item) for item in images]
        if conversion.get("success"):
            try:
                marker.write_text(json.dumps({
                    "sourceFid": source_fid, "revision": revision, "kind": conversion.get("kind", ""),
                    "success": True, "images": [str(Path(item).resolve()) for item in resolved],
                    "timestamps_seconds": conversion.get("timestamps_seconds"),
                }, ensure_ascii=False, indent=2), encoding="utf-8")
            except OSError:
                pass
        return resolved, conversion

    if suffix in IMAGE_EXTENSIONS:
        return remember([source], {"kind": "image", "success": True, "source": str(source), "error": None})

    if suffix in PDF_EXTENSIONS:
        from pdf_to_images import convert_pdf_to_images

        result = convert_pdf_to_images(str(source), str(destination), dpi=dpi)
        return remember(result.get("images", []), {
            "kind": "pdf", "success": bool(result.get("success")), "source": str(source),
            "error": result.get("error"),
        })

    if suffix in PPT_EXTENSIONS:
        from ppt_to_images import convert

        result = convert(str(source), str(destination), dpi=150, resume=True)
        return remember(result.get("images", []), {
            "kind": "ppt", "success": bool(result.get("success")), "source": str(source),
            "error": result.get("error"),
        })

    from video_to_image import extract_keyframes

    result = extract_keyframes(str(source), str(destination), count=video_count, resume=True)
    return remember(result.get("images", []), {
        "kind": "video", "success": bool(result.get("success")), "source": str(source),
        "error": result.get("error"), "timestamps_seconds": result.get("timestamps_seconds"),
    })


def _split_for_pages(image: Path, split_dir: Path, split_long: bool) -> list[Path]:
    if not split_long:
        return [image]
    from split_long_image import split_long_image

    unique_split_dir = split_dir / _source_id(image)
    result = split_long_image(
        str(image),
        str(unique_split_dir),
        page_width_mm=DOCX_SPLIT_WIDTH_MM,
        page_height_mm=DOCX_SPLIT_HEIGHT_MM,
        overlap_px=100,
    )
    if not result.get("success"):
        raise RuntimeError(result.get("error") or f"Cannot process image: {image}")
    return [Path(item) for item in result["images"]]


def _group_for(source: Path, root: Path, generated: bool) -> tuple[str, str]:
    relative_parent = source.parent.resolve().relative_to(root.resolve())
    if str(relative_parent) != ".":
        return f"\u76ee\u5f55\uff1a{relative_parent.as_posix()}", "directory"
    hint = _semantic_name_hint(source.stem)
    if hint:
        return hint, FILENAME_GROUP_TYPE
    return UNNAMED_GROUP, CONTENT_GROUP_TYPE


def _build_classification_template(records: list[dict]) -> tuple[dict, list[dict]]:
    items = {}
    for record in records:
        if record["group_type"] not in {FILENAME_GROUP_TYPE, CONTENT_GROUP_TYPE}:
            continue
        key = record["source_relative"]
        item = items.setdefault(
            key,
            {
                "source_relative": key,
                "source": record["source"],
                "sourceFid": record.get("sourceFid", ""),
                "revision": record.get("revision", ""),
                "images": [],
                "grouping_basis": (
                    "filename" if record["group_type"] == FILENAME_GROUP_TYPE else "image"
                ),
                "name_hint": record["group"] if record["group_type"] == FILENAME_GROUP_TYPE else "",
                "requires_image_recognition": record["group_type"] == CONTENT_GROUP_TYPE,
                "group": "",
                "document_type": "",
                "content_summary": "",
                "confidence": "",
                "contact_sheets": [],
            },
        )
        if record["path"] not in item["images"]:
            item["images"].append(record["path"])
    ordered = sorted(items.values(), key=lambda item: item["source_relative"].lower())
    for index, item in enumerate(ordered, 1):
        item["source_index"] = index
        if item["grouping_basis"] == "filename":
            item["group"] = item["name_hint"]
            item["confidence"] = "\u6587\u4ef6\u540d"
    content_pages = []
    for item in ordered:
        if not item["requires_image_recognition"]:
            continue
        ordered_records = sorted(
            (record for record in records if record["source_relative"] == item["source_relative"]),
            key=_record_order_key,
        )
        for page_index, record in enumerate(ordered_records, 1):
            content_pages.append(
                {
                    "source_index": item["source_index"],
                    "source_relative": item["source_relative"],
                    "sourceFid": item.get("sourceFid", ""),
                    "revision": item.get("revision", ""),
                    "page_index": page_index,
                    "source_page_index": record["page_index"],
                    "long_segment_index": record["long_segment_index"],
                    "path": record["path"],
                }
            )
    template = {
        "version": 1,
        "instructions": (
            "Group filename-classification entries by filename semantics without image "
            "recognition. For image-classification entries, inspect the referenced contact "
            "sheets in batches, open individual images only when a tile is ambiguous, then "
            "fill group, document_type, content_summary, and confidence."
        ),
        "classifications": ordered,
    }
    return template, content_pages


def _build_contact_sheets(items: list[dict], output_dir: Path, batch_size: int) -> list[dict]:
    if not items:
        return []
    from PIL import Image, ImageDraw, ImageOps

    output_dir.mkdir(parents=True, exist_ok=True)
    columns = 4
    tile_width, tile_height = 320, 240
    label_height = 24
    sheets = []
    for sheet_number, start in enumerate(range(0, len(items), batch_size), 1):
        batch = items[start:start + batch_size]
        rows = math.ceil(len(batch) / columns)
        canvas = Image.new(
            "RGB",
            (columns * tile_width, rows * (tile_height + label_height)),
            "white",
        )
        draw = ImageDraw.Draw(canvas)
        mappings = []
        for offset, item in enumerate(batch):
            column = offset % columns
            row = offset // columns
            x = column * tile_width
            y = row * (tile_height + label_height)
            label = f"{item['source_index']:03d}-P{item['page_index']:02d}"
            draw.text((x + 6, y + 4), label, fill="black")
            try:
                with Image.open(item["path"]) as image:
                    thumb = ImageOps.exif_transpose(image).convert("RGB")
                    thumb.thumbnail((tile_width - 12, tile_height - 8))
                    paste_x = x + (tile_width - thumb.width) // 2
                    paste_y = y + label_height + (tile_height - thumb.height) // 2
                    canvas.paste(thumb, (paste_x, paste_y))
            except Exception:
                draw.text((x + 6, y + label_height + 8), "IMAGE READ ERROR", fill="red")
            mappings.append(
                {
                    "tile": label,
                    "source_index": item["source_index"],
                    "source_relative": item["source_relative"],
                    "page_index": item["page_index"],
                    "path": item["path"],
                }
            )
        sheet_path = output_dir / f"sheet_{sheet_number:03d}.jpg"
        canvas.save(sheet_path, quality=86)
        sheets.append(
            {
                "sheet": str(sheet_path.resolve()),
                "tiles": mappings,
            }
        )
    return sheets


def _attach_contact_sheets(template: dict, sheets: list[dict]) -> None:
    by_source = {}
    for sheet in sheets:
        for tile in sheet["tiles"]:
            by_source.setdefault(tile["source_relative"], []).append(
                {
                    "sheet": sheet["sheet"],
                    "tile": tile["tile"],
                    "page_index": tile["page_index"],
                }
            )
    for item in template["classifications"]:
        if item["requires_image_recognition"]:
            item["contact_sheets"] = by_source.get(item["source_relative"], [])


def _load_classifications(path: Path, root: Path) -> dict[str, dict]:
    resolved = path if path.is_absolute() else root / path
    if not resolved.is_file():
        raise FileNotFoundError(f"Classification file not found: {resolved}")
    data = json.loads(resolved.read_text(encoding="utf-8"))
    items = data.get("classifications") if isinstance(data, dict) else data
    if not isinstance(items, list):
        raise ValueError("Classification file must contain a 'classifications' list")
    result = {}
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("Each classification entry must be an object")
        key = str(item.get("source_relative", "")).strip()
        group = str(item.get("group", "")).strip()
        if not key or not group:
            raise ValueError("Each classification entry requires source_relative and group")
        grouping_basis = str(item.get("grouping_basis", "image")).strip()
        name_hint = str(item.get("name_hint", "")).strip()
        document_type = str(item.get("document_type", "")).strip()
        content_summary = str(item.get("content_summary", "")).strip()
        confidence = str(item.get("confidence", "")).strip()
        if grouping_basis == "filename":
            if not name_hint:
                name_hint = group
            document_type = document_type or name_hint
            content_summary = content_summary or f"\u6309\u6587\u4ef6\u540d\u5f52\u7ec4\uff1a{name_hint}"
            confidence = confidence or "\u6587\u4ef6\u540d"
        elif not document_type or not content_summary or not confidence:
            raise ValueError(
                "Each classification entry requires document_type, content_summary, "
                f"and confidence: {key}"
            )
        if key in result:
            raise ValueError(f"Duplicate classification entry: {key}")
        result[key] = {
            "group": group,
            "document_type": document_type,
            "content_summary": content_summary,
            "confidence": confidence,
            "grouping_basis": grouping_basis,
        }
    return result


def _apply_classifications(records: list[dict], classifications: dict[str, dict]) -> None:
    classifiable_keys = {record["source_relative"] for record in records}
    required_keys = {
        record["source_relative"]
        for record in records
        if record["group_type"] == CONTENT_GROUP_TYPE
    }
    missing = sorted(required_keys - classifications.keys())
    unknown = sorted(classifications.keys() - classifiable_keys)
    if missing:
        raise ValueError(
            "classification_incomplete: Classification is incomplete for: " + ", ".join(missing)
        )
    if unknown:
        raise ValueError(
            "classification_unknown: Classification contains unknown or already grouped sources: " + ", ".join(unknown)
        )
    for record in records:
        item = classifications.get(record["source_relative"])
        if not item:
            continue
        record["group"] = item["group"]
        record["group_type"] = (
            CLASSIFIED_FILENAME_GROUP_TYPE
            if item["grouping_basis"] == "filename"
            else CLASSIFIED_CONTENT_GROUP_TYPE
        )
        record["document_type"] = item["document_type"]
        record["content_summary"] = item["content_summary"]
        record["classification_confidence"] = item["confidence"]


def _set_cell_margins(cell, top=80, start=80, bottom=80, end=80):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    tc_pr = cell._tc.get_or_add_tcPr()
    tc_mar = tc_pr.first_child_found_in("w:tcMar")
    if tc_mar is None:
        tc_mar = OxmlElement("w:tcMar")
        tc_pr.append(tc_mar)
    for side, value in (("top", top), ("start", start), ("bottom", bottom), ("end", end)):
        node = tc_mar.find(qn(f"w:{side}"))
        if node is None:
            node = OxmlElement(f"w:{side}")
            tc_mar.append(node)
        node.set(qn("w:w"), str(value))
        node.set(qn("w:type"), "dxa")


def _set_cell_width(cell, width_twips: int) -> None:
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    tc_pr = cell._tc.get_or_add_tcPr()
    tc_w = tc_pr.first_child_found_in("w:tcW")
    if tc_w is None:
        tc_w = OxmlElement("w:tcW")
        tc_pr.append(tc_w)
    tc_w.set(qn("w:w"), str(width_twips))
    tc_w.set(qn("w:type"), "dxa")
    no_wrap = tc_pr.first_child_found_in("w:noWrap")
    if no_wrap is not None:
        tc_pr.remove(no_wrap)


def _set_paragraph_format(
    paragraph, line_twips: int, before=0, after=0, line_rule: str | None = None
) -> None:
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    fmt = paragraph.paragraph_format
    fmt.space_before = None
    fmt.space_after = None
    fmt.line_spacing = None
    p_pr = paragraph._p.get_or_add_pPr()
    spacing = p_pr.first_child_found_in("w:spacing")
    if spacing is None:
        spacing = OxmlElement("w:spacing")
        p_pr.append(spacing)
    spacing.set(qn("w:before"), str(before))
    spacing.set(qn("w:after"), str(after))
    spacing.set(qn("w:line"), str(line_twips))
    spacing.set(
        qn("w:lineRule"),
        line_rule or ("auto" if line_twips == 360 else "exact"),
    )


def _set_run_font(run, name: str, size_pt: int, bold: bool = False) -> None:
    from docx.oxml.ns import qn
    from docx.shared import Pt

    run.font.name = name
    run._element.get_or_add_rPr().get_or_add_rFonts().set(qn("w:eastAsia"), name)
    run.font.size = Pt(size_pt)
    run.bold = bold
    from docx.shared import RGBColor

    run.font.color.rgb = RGBColor(0, 0, 0)


def _set_table_fixed_layout(table) -> None:
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    table.autofit = False
    tbl_pr = table._tbl.tblPr
    layout = tbl_pr.first_child_found_in("w:tblLayout")
    if layout is None:
        layout = OxmlElement("w:tblLayout")
        tbl_pr.append(layout)
    layout.set(qn("w:type"), "fixed")


def _set_row_repeat_header(row) -> None:
    from docx.oxml import OxmlElement

    tr_pr = row._tr.get_or_add_trPr()
    if tr_pr.first_child_found_in("w:tblHeader") is None:
        tr_pr.append(OxmlElement("w:tblHeader"))
    if tr_pr.first_child_found_in("w:cantSplit") is None:
        tr_pr.append(OxmlElement("w:cantSplit"))


def _set_row_cant_split(row) -> None:
    from docx.oxml import OxmlElement

    tr_pr = row._tr.get_or_add_trPr()
    if tr_pr.first_child_found_in("w:cantSplit") is None:
        tr_pr.append(OxmlElement("w:cantSplit"))


def _build_docx(groups: list[dict], output: Path, title: str) -> dict:
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Cm, Pt

    document = Document()
    section = document.sections[0]
    section.page_width = Cm(21)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(1.8)
    section.bottom_margin = Cm(1.8)
    section.left_margin = Cm(1.6)
    section.right_margin = Cm(1.6)
    section.header_distance = Cm(1.27)
    section.footer_distance = Cm(1.27)

    heading = document.add_paragraph()
    heading.alignment = WD_ALIGN_PARAGRAPH.CENTER
    _set_paragraph_format(heading, 360, before=0, after=120)
    run = heading.add_run(title)
    _set_run_font(run, "黑体", 16, bold=False)

    table_rows = _summary_table_rows(groups)
    table = document.add_table(rows=1, cols=len(SUMMARY_COLUMN_WIDTHS))
    table.style = "Table Grid"
    _set_table_fixed_layout(table)
    from docx.shared import Twips
    for column_index, width in enumerate(SUMMARY_COLUMN_WIDTHS):
        table.columns[column_index].width = Twips(width)
    for column_index, (cell, text) in enumerate(zip(table.rows[0].cells, table_rows[0])):
        cell.text = text
        _set_cell_width(cell, SUMMARY_COLUMN_WIDTHS[column_index])
        _set_cell_margins(cell)
        paragraph = cell.paragraphs[0]
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        _set_paragraph_format(paragraph, 480, before=0, after=0)
        for cell_run in paragraph.runs:
            _set_run_font(cell_run, "宋体", 14, bold=False)
    _set_row_repeat_header(table.rows[0])
    for values in table_rows[1:]:
        row = table.add_row()
        _set_row_cant_split(row)
        for column_index, (cell, text) in enumerate(zip(row.cells, values)):
            cell.text = text
            _set_cell_width(cell, SUMMARY_COLUMN_WIDTHS[column_index])
            _set_cell_margins(cell)
            paragraph = cell.paragraphs[0]
            paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            _set_paragraph_format(paragraph, 480, before=0, after=0)
            for cell_run in paragraph.runs:
                _set_run_font(cell_run, "仿宋", 14, bold=False)

    embed_errors = []
    for group_index, group in enumerate(groups):
        for image_index, item in enumerate(group["images"]):
            if image_index == 0:
                paragraph = document.add_paragraph()
                paragraph.paragraph_format.page_break_before = True
                paragraph.paragraph_format.keep_with_next = True
                paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
                _set_paragraph_format(paragraph, 360, before=0, after=120)
                run = paragraph.add_run(group["name"])
                _set_run_font(run, "黑体", 16, bold=False)

            image_paragraph = document.add_paragraph()
            image_paragraph.paragraph_format.page_break_before = image_index > 0
            image_paragraph.paragraph_format.keep_together = True
            image_paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
            # The image is inline with this paragraph. An exact 12pt line
            # height can clip or overlap a taller inline drawing in Word.
            _set_paragraph_format(
                image_paragraph,
                240,
                before=0,
                after=0,
                line_rule="atLeast",
            )
            image_path = Path(item["path"])
            try:
                from PIL import Image

                with Image.open(image_path) as image:
                    width, height = image.size
                aspect_ratio = width / max(height, 1)
                width_cm = min(DOCX_IMAGE_MAX_WIDTH_CM, DOCX_IMAGE_MAX_HEIGHT_CM * aspect_ratio)
                height_cm = width_cm / max(aspect_ratio, 1e-9)
                image_paragraph.add_run().add_picture(
                    str(image_path),
                    width=Cm(width_cm),
                    height=Cm(height_cm),
                )
            except Exception as exc:
                image_paragraph.add_run(
                    f"[图片无法嵌入：{image_path.name}；{exc}]"
                )
                embed_errors.append({
                    "code": "image_embed_failed", "sourceFid": item.get("sourceFid", ""),
                    "revision": item.get("revision", ""), "source_relative": item.get("source_relative", ""),
                    "group": group["name"], "path": str(image_path),
                    "materialPage": item.get("material_page"), "error": str(exc),
                })

    output.parent.mkdir(parents=True, exist_ok=True)
    document.save(output)
    return {"errors": embed_errors}


def organize(root: Path, output: Path, video_count: int = 5, dpi: int = 200,
             split_long: bool = True, keep_work: bool = True,
             title_suffix: str = "", classification_path: Path | None = None,
             prepare_only: bool = False,
             classification_batch_size: int = CLASSIFICATION_BATCH_SIZE,
             sources_meta: dict | None = None,
             manifest_path: Path | None = None) -> dict:
    root = root.resolve()
    output = output.resolve()
    work_dir = root / DEFAULT_WORK_DIR
    excluded = {work_dir.resolve()}
    output_parent = output.parent.resolve()
    # 产物父目录在源根之外时排除整个产物目录；若产物父目录恰是源根的祖先
    # （例如输入在 exportsDir 下、产物也在 exportsDir 下），只能排除产物文件本身。
    if output_parent == root or root.is_relative_to(output_parent):
        excluded.add(output.resolve())
    else:
        excluded.add(output_parent)
    sources = _scan(root, excluded)
    split_dir = work_dir / "page_images"
    records, errors, source_records = [], [], []

    for source in sources:
        relative = _relative_key(source, root)
        record = (sources_meta or {}).get(relative) or (sources_meta or {}).get(source.name) or {}
        revision = str(record.get("revision") or record.get("sourceRevision") or "").strip() or _sha256_file(source)
        source_fid = str(record.get("sourceFid") or record.get("source_fid") or record.get("id") or "").strip()
        if not source_fid:
            source_fid = "src-" + hashlib.sha1(relative.encode("utf-8")).hexdigest()[:12]
        source_record = {
            "source": str(source.resolve()), "source_relative": relative,
            "sourceFid": source_fid, "revision": revision, "kind": "",
            "success": False, "error": None, "images": [],
        }
        pending_records = []
        try:
            images, conversion = _copy_or_convert(
                source, root, work_dir, video_count, dpi, source_fid, revision)
            source_record["kind"] = conversion.get("kind", "")
            if not conversion.get("success"):
                source_record["error"] = conversion.get("error") or "conversion failed"
                errors.append({
                    "code": "conversion_failed", "source": str(source.resolve()), "source_relative": relative,
                    "sourceFid": source_fid, "revision": revision, "kind": source_record["kind"],
                    "success": False, "error": source_record["error"],
                })
                source_records.append(source_record)
                continue
            generated = source.suffix.lower() not in IMAGE_EXTENSIONS
            group_name, source_type = _group_for(source, root, generated)
            for page_index, image in enumerate(images, 1):
                for long_segment_index, page_image in enumerate(
                        _split_for_pages(image, split_dir, split_long), 1):
                    pending_records.append({
                        "path": str(Path(page_image).resolve()),
                        "source": str(source.resolve()),
                        "source_relative": relative,
                        "sourceFid": source_fid,
                        "revision": revision,
                        "group": group_name,
                        "group_type": source_type,
                        "page_index": page_index,
                        "long_segment_index": long_segment_index,
                        "source_image": str(Path(image).resolve()),
                    })
            records.extend(pending_records)
            source_record["success"] = True
            source_record["images"] = [
                {"path": item["path"], "page_index": item["page_index"],
                 "long_segment_index": item["long_segment_index"]}
                for item in pending_records
            ]
        except Exception as exc:
            source_record["error"] = str(exc)
            errors.append({
                "code": "conversion_failed", "source": str(source.resolve()), "source_relative": relative,
                "sourceFid": source_fid, "revision": revision, "kind": source_record["kind"],
                "success": False, "error": str(exc),
            })
        source_records.append(source_record)

    classification_template, content_pages = _build_classification_template(records)
    classification_template_path = work_dir / CLASSIFICATION_FILENAME
    classification_template_path.parent.mkdir(parents=True, exist_ok=True)

    classification_applied = False
    classification_error = None
    classifications = {}
    classification_required = any(
        item["requires_image_recognition"]
        for item in classification_template["classifications"]
    )
    if classification_path is not None:
        try:
            classifications = _load_classifications(classification_path, root)
            _apply_classifications(records, classifications)
            classification_applied = True
        except Exception as exc:
            message = str(exc)
            classification_error = "classification_unknown" if "classification_unknown" in message else "classification_incomplete"
            errors.append({
                "code": classification_error, "source": "", "source_relative": "", "sourceFid": "",
                "revision": "", "success": False, "error": message,
            })
    else:
        contact_sheets = _build_contact_sheets(
            content_pages,
            work_dir / "classification_sheets",
            max(classification_batch_size, 1),
        )
        _attach_contact_sheets(classification_template, contact_sheets)
        classification_template_path.write_text(
            json.dumps(classification_template, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        if classification_required and not prepare_only:
            missing = sorted(item["source_relative"] for item in classification_template["classifications"]
                             if item["requires_image_recognition"])
            errors.append({
                "code": "classification_incomplete", "source": "", "source_relative": "", "sourceFid": "",
                "revision": "", "success": False,
                "error": "Unnamed images require content classification (run with --prepare-only, inspect every "
                         "listed image, fill classification_template.json, then rerun with --classification <path>): "
                         + ", ".join(missing),
            })

    grouped = {}
    for record in records:
        if record["group_type"] in {
            CLASSIFIED_FILENAME_GROUP_TYPE,
            CLASSIFIED_CONTENT_GROUP_TYPE,
        }:
            key = ("classified", record["group"])
        else:
            key = (record["group_type"], record["group"])
        grouped.setdefault(key, []).append(record)
    groups = [
        {
            "name": key[1],
            "source_type": key[0],
            "images": sorted(items, key=_record_order_key),
        }
        for key, items in grouped.items()
    ]
    group_order = {
        "directory": 0,
        "normalized-name": 1,
        CLASSIFIED_FILENAME_GROUP_TYPE: 2,
        CLASSIFIED_CONTENT_GROUP_TYPE: 3,
        "classified": 2,
        "unnamed": 4,
    }
    groups.sort(key=lambda item: (group_order.get(item["source_type"], 9), item["name"].lower()))

    blocked = classification_error is not None or (
        classification_path is None and classification_required and not prepare_only)
    layout = _layout_page_map(groups)
    title = "文档清单" + (title_suffix.strip() if title_suffix.strip() else "")
    if not prepare_only and not blocked:
        try:
            built = _build_docx(groups, output, title)
            errors.extend(built.get("errors", []))
        except Exception as exc:
            errors.append({
                "code": "docx_build_failed", "source": str(output), "source_relative": "", "sourceFid": "",
                "revision": "", "success": False, "error": str(exc),
            })
    if prepare_only:
        status = "partial" if errors else ("awaiting-classification" if classification_required else "ready")
    elif blocked or errors:
        status = "partial"
    else:
        status = "ready"
    manifest = {
        "version": 1,
        "root": str(root),
        "output": str(output),
        "status": status,
        "source_count": len(sources),
        "image_count": len(records),
        "group_count": len(groups),
        "classification_required": classification_required,
        "classification_applied": classification_applied,
        "classification_template": str(classification_template_path),
        "classified_item_count": (
            len(classifications) if classification_applied else 0
        ),
        "filename_grouping_count": sum(
            item["grouping_basis"] == "filename"
            for item in classification_template["classifications"]
        ),
        "content_recognition_count": sum(
            item["requires_image_recognition"]
            for item in classification_template["classifications"]
        ),
        "contact_sheet_count": len(
            {
                sheet["sheet"]
                for item in classification_template["classifications"]
                for sheet in item.get("contact_sheets", [])
            }
        ),
        "unnamed_item_count": len(
            {
                record["source_relative"]
                for record in records
                if record["group_type"] == CONTENT_GROUP_TYPE
            }
        ),
        "classification_candidates": classification_template["classifications"],
        "groups": groups,
        "sources": source_records,
        "errors": errors,
        "summaryPages": layout["summaryPages"],
        "physicalPageCount": layout["physicalPageCount"],
        "summaryRowPages": layout["summaryRowPages"],
        "pageMapping": layout["pageMap"],
        "materialPageDefinition": "材料页=按组序与源顺序连续编页(1..image_count)；物理页=产物 DOCX 实际页序（总表占 summaryPages 页后每组每图一页，首图与组名同行），summaryRowPages 为总表每行所在页",
    }
    serialized = json.dumps(manifest, ensure_ascii=False, indent=2)
    manifest_json_path = work_dir / "document_manifest.json"
    manifest_json_path.parent.mkdir(parents=True, exist_ok=True)
    manifest_json_path.write_text(serialized, encoding="utf-8")
    if manifest_path is not None:
        manifest_path = Path(manifest_path)
        manifest_path.parent.mkdir(parents=True, exist_ok=True)
        manifest_path.write_text(serialized, encoding="utf-8")
    if not keep_work:
        shutil.rmtree(work_dir, ignore_errors=True)
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Recursively organize document files and create a paginated DOCX")
    parser.add_argument("root", nargs="?", default=".", help="Workspace root to scan")
    parser.add_argument("--output", default=DEFAULT_OUTPUT, help="DOCX output path")
    parser.add_argument("--video-count", type=int, default=5, help="Keyframes per video (default: 5)")
    parser.add_argument("--dpi", type=int, default=200, help="PDF render DPI (default: 200)")
    parser.add_argument("--no-split-long", action="store_true", help="Do not split images taller than one page")
    parser.add_argument("--clean-work", action="store_true", help="Delete generated files after completion")
    parser.add_argument(
        "--prepare-only",
        action="store_true",
        help="Prepare converted images and the classification template without building DOCX",
    )
    parser.add_argument(
        "--classification",
        default=None,
        help="Classification JSON produced from classification_template.json",
    )
    parser.add_argument(
        "--classification-batch-size",
        type=int,
        default=CLASSIFICATION_BATCH_SIZE,
        help="Images per contact sheet for content recognition (default: 12)",
    )
    parser.add_argument(
        "--title-suffix",
        default="",
        help="Title suffix, for example: （一审第一次补充）",
    )
    parser.add_argument(
        "--sources-meta",
        default=None,
        help="Optional JSON mapping source relative path or name to {sourceFid, revision}",
    )
    parser.add_argument(
        "--manifest",
        default=None,
        help="Optional path to write document_manifest.json outside the work dir",
    )
    args = parser.parse_args()

    root = Path(args.root).resolve()
    output = Path(args.output)
    if not output.is_absolute():
        output = root / output
    sources_meta = None
    if args.sources_meta:
        loaded = json.loads(Path(args.sources_meta).read_text(encoding="utf-8-sig"))
        if isinstance(loaded, dict) and isinstance(loaded.get("sources"), list):
            loaded = {
                str(row.get("source_relative") or row.get("path") or row.get("name") or ""): row
                for row in loaded["sources"] if isinstance(row, dict)
            }
        if not isinstance(loaded, dict):
            raise SystemExit("--sources-meta must be a JSON object or {sources:[...]}")
        sources_meta = loaded
    result = organize(
        root,
        output,
        video_count=max(args.video_count, 1),
        dpi=max(args.dpi, 36),
        split_long=not args.no_split_long,
        keep_work=not args.clean_work,
        title_suffix=args.title_suffix,
        classification_path=Path(args.classification) if args.classification else None,
        prepare_only=args.prepare_only,
        classification_batch_size=max(args.classification_batch_size, 1),
        sources_meta=sources_meta,
        manifest_path=Path(args.manifest) if args.manifest else None,
    )
    # 单行 JSON：经 skill_runner 同 worker 通道回传（技术储备原型多行缩进会被取末行破坏）。
    print(json.dumps(result, ensure_ascii=False, separators=(",", ":")))
    if result["errors"]:
        sys.exit(2)


if __name__ == "__main__":
    main()
