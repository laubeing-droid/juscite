#!/usr/bin/env python3
"""Deterministic DOCX worker for Juscite's legal-document-formatting skill.

The worker emits one compact JSON object and never renders the whole document
into HTML. Unsupported-but-valid requests return exit code 0 with
status="unsupported" plus a one-time Office fallback ticket.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.parse
import uuid
import zipfile
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

UNSUPPORTED_MARKER = "JUSCITE_DOCUMENT_UNSUPPORTED"

try:
    from docx import Document
    from docx.enum.section import WD_ORIENT
    from docx.enum.style import WD_STYLE_TYPE
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
    from docx.enum.text import WD_LINE_SPACING
    from docx.opc.constants import RELATIONSHIP_TYPE as RT
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt, RGBColor
except Exception as exc:  # pragma: no cover - environment-dependent
    Document = None  # type: ignore[assignment]
    IMPORT_ERROR = str(exc)
else:
    IMPORT_ERROR = ""

# P02-W01（fixed_contract.render_boundary.docxtpl）：纯 Jinja 模板引擎——
# template-fill --engine docxtpl 走 docxtpl（StrictUndefined+autoescape）；与
# legacy 方括号是两套语法，engine 显式区分，不用字符串替换冒充等价。缺件时
# docxtpl 分支具名 unsupported，不静默降级 legacy。
try:
    from docxtpl import DocxTemplate
    import jinja2
    DOCXTPL_IMPORT_ERROR = ""
except Exception as exc:  # pragma: no cover - environment-dependent
    DocxTemplate = None  # type: ignore[assignment]
    jinja2 = None  # type: ignore[assignment]
    DOCXTPL_IMPORT_ERROR = str(exc)

PROFILES: dict[str, dict[str, Any]] = {
    "legal-default": {
        "body_east_asia": "宋体",
        "body_latin": "Times New Roman",
        "body_size": 12.0,
        "line_spacing": 1.5,
        "first_line_chars": 2.0,
        "page": {
            "width_cm": 21.0,
            "height_cm": 29.7,
            "top_cm": 2.54,
            "bottom_cm": 2.54,
            "left_cm": 3.17,
            "right_cm": 3.17,
            "header_cm": 1.5,
            "footer_cm": 1.75,
        },
        "title": {"east_asia": "黑体", "latin": "Times New Roman", "size": 18.0, "bold": True},
        "heading1": {"east_asia": "黑体", "latin": "Times New Roman", "size": 14.0, "bold": True},
        "heading2": {"east_asia": "黑体", "latin": "Times New Roman", "size": 12.0, "bold": True},
        "heading3": {"east_asia": "宋体", "latin": "Times New Roman", "size": 12.0, "bold": True},
    },
    "academic": {
        "body_east_asia": "宋体",
        "body_latin": "Times New Roman",
        "body_size": 12.0,
        "line_spacing": 1.5,
        "first_line_chars": 2.0,
        "page": {
            "width_cm": 21.0,
            "height_cm": 29.7,
            "top_cm": 2.54,
            "bottom_cm": 2.54,
            "left_cm": 3.17,
            "right_cm": 3.17,
            "header_cm": 1.5,
            "footer_cm": 1.75,
        },
        "title": {"east_asia": "黑体", "latin": "Times New Roman", "size": 18.0, "bold": True},
        "heading1": {"east_asia": "黑体", "latin": "Times New Roman", "size": 15.0, "bold": True},
        "heading2": {"east_asia": "黑体", "latin": "Times New Roman", "size": 14.0, "bold": True},
        "heading3": {"east_asia": "宋体", "latin": "Times New Roman", "size": 12.0, "bold": True},
    },
    "litigation": {
        "body_east_asia": "宋体",
        "body_latin": "Times New Roman",
        "body_size": 12.0,
        "line_spacing": 1.5,
        "first_line_chars": 2.0,
        "page": {
            "width_cm": 21.0,
            "height_cm": 29.7,
            "top_cm": 2.5,
            "bottom_cm": 2.5,
            "left_cm": 3.0,
            "right_cm": 2.5,
            "header_cm": 1.5,
            "footer_cm": 1.75,
        },
        "title": {"east_asia": "黑体", "latin": "Times New Roman", "size": 18.0, "bold": True},
        "heading1": {"east_asia": "黑体", "latin": "Times New Roman", "size": 14.0, "bold": True},
        "heading2": {"east_asia": "黑体", "latin": "Times New Roman", "size": 12.0, "bold": True},
        "heading3": {"east_asia": "宋体", "latin": "Times New Roman", "size": 12.0, "bold": True},
    },
    # P02-W06 A0060：法律意见书档（报告与意见书类交付客户文书；九节结构闸只
    # 作用 legal-opinion 子命令，标点归一只作用选定文种）。
    "legal-opinion": {
        "body_east_asia": "宋体",
        "body_latin": "Times New Roman",
        "body_size": 12.0,
        "line_spacing": 1.5,
        "first_line_chars": 2.0,
        "page": {
            "width_cm": 21.0,
            "height_cm": 29.7,
            "top_cm": 2.54,
            "bottom_cm": 2.54,
            "left_cm": 3.17,
            "right_cm": 3.17,
            "header_cm": 1.5,
            "footer_cm": 1.75,
        },
        "title": {"east_asia": "黑体", "latin": "Times New Roman", "size": 18.0, "bold": True},
        "heading1": {"east_asia": "黑体", "latin": "Times New Roman", "size": 14.0, "bold": True},
        "heading2": {"east_asia": "楷体", "latin": "Times New Roman", "size": 12.0, "bold": False},
        "heading3": {"east_asia": "宋体", "latin": "Times New Roman", "size": 12.0, "bold": True},
    },
    # P02-W06 A0421：法院排版档（case-ref docx_filing.rs Role 尺寸/页面/页眉
    # 页脚规则 1:1 并入；仅明示叠加在 base 之上——只在显式选择本 profile 时生效，
    # 不宣称所有法院统一强制格式）。
    "case-ref-filing": {
        "body_east_asia": "仿宋_GB2312",
        "body_latin": "Times New Roman",
        "body_size": 14.0,
        "line_spacing": 1.5,
        "first_line_chars": 2.0,
        "page": {
            "width_cm": 21.0,
            "height_cm": 29.7,
            "top_cm": 2.54,
            "bottom_cm": 2.54,
            "left_cm": 2.54,
            "right_cm": 2.54,
            "header_cm": 1.25,
            "footer_cm": 1.25,
        },
        "title": {"east_asia": "方正小标宋简体", "latin": "Times New Roman", "size": 16.0, "bold": False},
        "heading1": {"east_asia": "黑体", "latin": "Times New Roman", "size": 15.0, "bold": False},
        "heading2": {"east_asia": "黑体", "latin": "Times New Roman", "size": 14.0, "bold": False},
        "heading3": {"east_asia": "黑体", "latin": "Times New Roman", "size": 14.0, "bold": False},
        "font_note": "方正小标宋简体/仿宋_GB2312 未安装时由查看器以替代字体显示，文档保留原字体名",
    },
    # P02-W06 A0400：类案检索报告公文版式档（doc-bridge similar-cases-report-docx.md
    # 版式表 1:1；GB/T 9704 通行做法，报告不是发文——不加红头/发文字号等要素）。
    "doc-bridge-report": {
        "body_east_asia": "仿宋_GB2312",
        "body_latin": "Times New Roman",
        "body_size": 16.0,
        "line_spacing_pt": 28.0,
        "first_line_chars": 2.0,
        "page": {
            "width_cm": 21.0,
            "height_cm": 29.7,
            "top_cm": 3.7,
            "bottom_cm": 3.5,
            "left_cm": 2.8,
            "right_cm": 2.6,
            "header_cm": 1.5,
            "footer_cm": 1.75,
        },
        "title": {"east_asia": "方正小标宋简体", "latin": "Times New Roman", "size": 22.0, "bold": False},
        "heading1": {"east_asia": "黑体", "latin": "Times New Roman", "size": 16.0, "bold": False},
        "heading2": {"east_asia": "楷体_GB2312", "latin": "Times New Roman", "size": 16.0, "bold": False},
        "heading3": {"east_asia": "仿宋_GB2312", "latin": "Times New Roman", "size": 16.0, "bold": True},
        "heading_first_line_chars": {"Heading 2": 2.0, "Heading 3": 2.0},
        "table": {
            "east_asia": "仿宋_GB2312",
            "latin": "Times New Roman",
            "size": 14.0,
            "header_east_asia": "黑体",
            "header_size": 14.0,
        },
        "quote": {"east_asia": "楷体_GB2312", "latin": "Times New Roman", "size": 16.0, "indent_chars": 2.0},
        "footer_page_number": {
            "format": "— {page} —",
            "east_asia": "宋体",
            "latin": "Times New Roman",
            "size": 14.0,
            "odd_align": "right",
            "even_align": "left",
        },
        "font_note": "方正小标宋简体/仿宋_GB2312/楷体_GB2312 未安装时由查看器以替代字体显示，字体名保留在文档里",
    },
}

SPECIAL_STYLE_PREFIXES = (
    "title", "subtitle", "heading", "caption", "quote", "footnote",
    "header", "footer", "toc", "目录", "标题", "题注", "引文",
)


def emit(payload: dict[str, Any], exit_code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    raise SystemExit(exit_code)


def create_fallback_ticket(operation: str, reason: str, detail: Any | None) -> str:
    root = Path(tempfile.gettempdir()) / "juscite-office-fallback"
    root.mkdir(parents=True, exist_ok=True)
    ticket = root / f"ticket-{uuid.uuid4().hex}.json"
    payload = {
        "marker": UNSUPPORTED_MARKER,
        "status": "unsupported",
        "source": "legal-document-formatting",
        "operation": operation,
        "reason": reason,
        "detail": detail,
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
    ticket.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return str(ticket)


def unsupported(reason: str, *, operation: str, detail: Any | None = None) -> None:
    payload: dict[str, Any] = {
        "status": "unsupported",
        "marker": UNSUPPORTED_MARKER,
        "operation": operation,
        "reason": reason,
        "fallback": "office_mcp",
        "fallback_ticket": create_fallback_ticket(operation, reason, detail),
    }
    if detail is not None:
        payload["detail"] = detail
    emit(payload)


def fail(message: str, *, operation: str) -> None:
    emit({"status": "error", "operation": operation, "error": message}, 1)


def require_docx(operation: str) -> None:
    if Document is None:
        unsupported(f"python-docx unavailable: {IMPORT_ERROR}", operation=operation)


def ensure_docx_path(path: str, operation: str, must_exist: bool = True) -> Path:
    p = Path(path).expanduser().resolve()
    if must_exist and not p.is_file():
        fail(f"file not found: {p}", operation=operation)
    if p.suffix.lower() != ".docx":
        unsupported(f"only .docx is handled locally (got {p.suffix or 'no extension'})", operation=operation)
    return p


# P04-W02（A0011）：输出副本显式横向——交换各 section 页宽高（w:w↔w:h）并设
# orient=landscape，只作用于本次输出副本（copy_for_output 产物），不碰输入原件。
# 写法与 apply_page 同风格（python-docx section 对象属性）。
def set_landscape(doc) -> None:
    for section in doc.sections:
        width, height = section.page_width, section.page_height
        section.orientation = WD_ORIENT.LANDSCAPE
        section.page_width, section.page_height = max(width, height), min(width, height)


def apply_landscape(path: Path) -> int:
    doc = Document(str(path))
    set_landscape(doc)
    doc.save(str(path))
    return len(doc.sections)


def copy_for_output(src: Path, output: str, operation: str, landscape: bool = False) -> Path:
    dst = Path(output).expanduser().resolve()
    if dst.suffix.lower() != ".docx":
        fail("output must end with .docx", operation=operation)
    dst.parent.mkdir(parents=True, exist_ok=True)
    if src != dst:
        shutil.copy2(src, dst)
    if landscape:
        apply_landscape(dst)
    return dst


def detect_complex_features(path: Path) -> dict[str, bool]:
    features = {
        "tracked_changes": False,
        "comments": False,
        "content_controls": False,
        "fields": False,
        "macros": False,
    }
    try:
        with zipfile.ZipFile(path) as zf:
            names = set(zf.namelist())
            features["comments"] = "word/comments.xml" in names
            features["macros"] = any(name.lower().endswith("vbaproject.bin") for name in names)
            for name in ("word/document.xml", "word/footnotes.xml", "word/endnotes.xml"):
                if name not in names:
                    continue
                text = zf.read(name).decode("utf-8", errors="ignore")
                if "<w:ins" in text or "<w:del" in text or "<w:moveFrom" in text or "<w:moveTo" in text:
                    features["tracked_changes"] = True
                if "<w:sdt" in text:
                    features["content_controls"] = True
                if "<w:fldSimple" in text or "<w:instrText" in text:
                    features["fields"] = True
    except zipfile.BadZipFile:
        fail("invalid DOCX zip container", operation="inspect")
    return features


# P04-W12（A0648/G043）：--artifact-details 取证读面。只读 ZIP + 标准库 XML 遍历
# 正文/页眉脚/脚注尾注及各自 rels，输出真实对象清单——每个 w:hyperlink 的显示
# 文字与 r:id 实际 Target、每个 run 的 font/style 属性（原样 raw，不做样式继承
# 解析，未解析处一律 raw/unknown 不伪 computed）、comments/revisions/numbering
# 及其位置。不改任何 OOXML，不写输出 DOCX；缺省关闭（cmd_inspect 原调用行为
# 完全不变）。沿现 fail/emit 报错与输出，不新增验证框架。
_W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_R_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"
_PKG_REL_NS = "{http://schemas.openxmlformats.org/package/2006/relationships}"
_ARTIFACT_CAPS = {"runs": 400, "revisions": 200, "numbering": 200, "comments": 100}


def _text_of(element: Any) -> str:
    return "".join(node.text or "" for node in element.iter(f"{_W_NS}t"))


def _attr(element: Any, name: str) -> str:
    return element.get(f"{_W_NS}{name}") or ""


def _read_part_rels(zf: zipfile.ZipFile, part: str) -> dict[str, dict[str, str]]:
    base = part.rsplit("/", 1)
    rels_name = f"{base[0]}/_rels/{base[1]}.rels" if len(base) == 2 else f"_rels/{part}.rels"
    table: dict[str, dict[str, str]] = {}
    try:
        payload = zf.read(rels_name)
    except KeyError:
        return table
    import xml.etree.ElementTree as etree

    root = etree.fromstring(payload)
    for rel in root.iter(f"{_PKG_REL_NS}Relationship"):
        entry = {
            "target": rel.get("Target") or "",
            "mode": rel.get("TargetMode") or "internal",
        }
        table[rel.get("Id") or ""] = entry
    return table


def _scan_part_artifacts(
    part: str,
    payload: bytes,
    rels: dict[str, dict[str, str]],
    details: dict[str, Any],
    where: dict[str, int],
) -> None:
    import xml.etree.ElementTree as etree

    try:
        root = etree.fromstring(payload)
    except etree.ParseError:
        details.setdefault("unparsable_parts", []).append(part)
        return
    paragraph_index = 0
    run_index = 0
    for paragraph in root.iter(f"{_W_NS}p"):
        paragraph_index += 1
        run_index = 0
        for child in paragraph.iter():
            tag = child.tag
            if tag == f"{_W_NS}hyperlink":
                relationship_id = child.get(f"{_R_NS}id") or ""
                rel = rels.get(relationship_id)
                details["hyperlinks"].append({
                    "part": part,
                    "paragraph": paragraph_index,
                    "text": _text_of(child),
                    "r_id": relationship_id,
                    "target": rel["target"] if rel else "unknown",
                    "target_mode": rel["mode"] if rel else "missing_relationship",
                })
            elif tag == f"{_W_NS}r":
                run_index += 1
                text = _text_of(child)
                rpr = child.find(f"{_W_NS}rPr")
                fonts: dict[str, str] = {}
                size = None
                style = None
                if rpr is not None:
                    rfonts = rpr.find(f"{_W_NS}rFonts")
                    if rfonts is not None:
                        for key in ("ascii", "hAnsi", "eastAsia", "cs"):
                            value = rfonts.get(f"{_W_NS}{key}")
                            if value:
                                fonts[key] = value
                    size_value = rpr.find(f"{_W_NS}sz")
                    size = size_value.get(f"{_W_NS}val") if size_value is not None else None
                    style_value = rpr.find(f"{_W_NS}rStyle")
                    style = style_value.get(f"{_W_NS}val") if style_value is not None else None
                where["runs"] += 1
                entry = {
                    "part": part, "paragraph": paragraph_index, "run": run_index,
                    "fonts": fonts,
                    "size_half_points_raw": size,
                    "style_raw": style,
                    "text_sample": text[:120],
                }
                if where["runs"] <= _ARTIFACT_CAPS["runs"]:
                    details["runs"].append(entry)
            elif tag in (f"{_W_NS}ins", f"{_W_NS}del"):
                where["revisions"] += 1
                if where["revisions"] <= _ARTIFACT_CAPS["revisions"]:
                    details["revisions"].append({
                        "part": part, "paragraph": paragraph_index,
                        "kind": tag.rsplit("}", 1)[-1],
                        "id_raw": child.get(f"{_W_NS}id") or "",
                        "author": child.get(f"{_W_NS}author") or "",
                        "date_raw": child.get(f"{_W_NS}date") or "",
                        "text_sample": _text_of(child)[:120],
                    })
            elif tag == f"{_W_NS}numPr":
                num_id = child.find(f"{_W_NS}numId")
                ilvl = child.find(f"{_W_NS}ilvl")
                where["numbering"] += 1
                if where["numbering"] <= _ARTIFACT_CAPS["numbering"]:
                    details["numbering"].append({
                        "part": part, "paragraph": paragraph_index,
                        "num_id_raw": num_id.get(f"{_W_NS}val") if num_id is not None else "unknown",
                        "ilvl_raw": ilvl.get(f"{_W_NS}val") if ilvl is not None else "unknown",
                    })
    details["paragraphs_total"] = details.get("paragraphs_total", 0) + paragraph_index


def collect_artifact_details(path: Path) -> dict[str, Any]:
    details: dict[str, Any] = {
        "style_resolution": "raw",
        "note": "run/style values are raw OOXML attribute values; style inheritance is not resolved (unknown)",
        "hyperlinks": [], "runs": [], "revisions": [], "numbering": [], "comments": [],
        "paragraphs_total": 0,
    }
    where = {"runs": 0, "revisions": 0, "numbering": 0}
    scanned: list[str] = []
    with zipfile.ZipFile(path) as zf:
        names = set(zf.namelist())
        for part in sorted(
            name for name in names
            if name in ("word/document.xml", "word/footnotes.xml", "word/endnotes.xml")
            or (name.startswith("word/header") or name.startswith("word/footer")) and name.endswith(".xml")
        ):
            rels = _read_part_rels(zf, part)
            _scan_part_artifacts(part, zf.read(part), rels, details, where)
            scanned.append(part)
        if "word/comments.xml" in names:
            import xml.etree.ElementTree as etree

            try:
                comments_root = etree.fromstring(zf.read("word/comments.xml"))
                for comment in comments_root.iter(f"{_W_NS}comment"):
                    if len(details["comments"]) < _ARTIFACT_CAPS["comments"]:
                        details["comments"].append({
                            "id_raw": comment.get(f"{_W_NS}id") or "",
                            "author": comment.get(f"{_W_NS}author") or "",
                            "date_raw": comment.get(f"{_W_NS}date") or "",
                            "text_sample": _text_of(comment)[:120],
                        })
                    where["comments"] = where.get("comments", 0) + 1
            except etree.ParseError:
                details.setdefault("unparsable_parts", []).append("word/comments.xml")
    details["parts_scanned"] = scanned
    details["runs_total"] = where["runs"]
    details["runs_truncated"] = where["runs"] > _ARTIFACT_CAPS["runs"]
    details["revisions_total"] = where["revisions"]
    details["revisions_truncated"] = where["revisions"] > _ARTIFACT_CAPS["revisions"]
    details["numbering_total"] = where["numbering"]
    details["numbering_truncated"] = where["numbering"] > _ARTIFACT_CAPS["numbering"]
    details["comments_total"] = where.get("comments", len(details["comments"]))
    details["comments_truncated"] = where.get("comments", 0) > _ARTIFACT_CAPS["comments"]
    return details


def east_asia_font(run_or_style: Any) -> str | None:
    try:
        rpr = run_or_style._element.get_or_add_rPr()
        rfonts = rpr.rFonts
        return None if rfonts is None else rfonts.get(qn("w:eastAsia"))
    except Exception:
        return None


def set_font(
    target: Any,
    east_asia: str,
    latin: str,
    size_pt: float,
    bold: bool | None = None,
    *,
    force_black: bool = False,
) -> None:
    target.font.name = latin
    target.font.size = Pt(size_pt)
    if force_black:
        target.font.color.rgb = RGBColor(0, 0, 0)
    if bold is not None:
        target.font.bold = bold
    rfonts = target._element.get_or_add_rPr().get_or_add_rFonts()
    rfonts.set(qn("w:ascii"), latin)
    rfonts.set(qn("w:hAnsi"), latin)
    rfonts.set(qn("w:eastAsia"), east_asia)
    rfonts.set(qn("w:cs"), latin)
    rfonts.set(qn("w:hint"), "eastAsia")


def set_style_font(style: Any, east_asia: str, latin: str, size_pt: float, bold: bool | None = None) -> None:
    style.font.name = latin
    style.font.size = Pt(size_pt)
    style.font.color.rgb = RGBColor(0, 0, 0)
    if bold is not None:
        style.font.bold = bold
    rfonts = style._element.get_or_add_rPr().get_or_add_rFonts()
    rfonts.set(qn("w:ascii"), latin)
    rfonts.set(qn("w:hAnsi"), latin)
    rfonts.set(qn("w:eastAsia"), east_asia)
    rfonts.set(qn("w:cs"), latin)
    rfonts.set(qn("w:hint"), "eastAsia")


def _replace_staged_with_lock_retry(staged: Path, destination: Path, attempts: int = 3, delay_s: float = 0.3) -> bool:
    """Swap ``staged`` over ``destination``, retrying transient Windows locks.

    On Windows the destination file can be briefly held by an open preview
    pane, OneDrive/杀软/同步工具扫描, or an editor handshake right after the
    worker writes it. ``Path.replace`` then raises ``[WinError 5] 拒绝访问``.
    A short retry absorbs the transient lock. Returns ``False`` when the swap
    still fails so callers can degrade gracefully instead of failing the whole
    document delivery (the already-written DOCX stays valid on disk).
    """
    for attempt in range(max(1, attempts)):
        try:
            staged.replace(destination)
            return True
        except OSError:
            if attempt + 1 >= max(1, attempts):
                return False
            time.sleep(delay_s)
    return False


def ensure_generated_font_table(path: Path) -> None:
    """Declare Juscite's CJK fonts for stricter DOCX consumers.

    Word resolves ``w:rFonts`` without an explicit font-table entry, but some
    converters treat the missing declaration as an unavailable font and apply
    an arbitrary sans-serif fallback. Keep the user-facing run/style names as
    宋体/黑体 while making the package self-consistent.

    This is a best-effort post-processing step (mirroring inject_footnotes):
    the DOCX has already been written by the caller. If the staged swap is
    blocked by a transient Windows file lock, retry briefly and then keep the
    already-saved file rather than failing the tool call.
    """
    staged = path.with_name(f".{path.name}.font-table-{uuid.uuid4().hex}")
    try:
        with zipfile.ZipFile(path) as source, zipfile.ZipFile(staged, "w") as target:
            for info in source.infolist():
                payload = source.read(info.filename)
                if info.filename == "word/fontTable.xml":
                    text = payload.decode("utf-8", errors="strict")
                    entries: list[str] = []
                    if 'w:name="宋体"' not in text:
                        entries.append(
                            '<w:font w:name="宋体"><w:charset w:val="86"/>'
                            '<w:family w:val="roman"/><w:pitch w:val="variable"/></w:font>'
                        )
                    if 'w:name="黑体"' not in text:
                        entries.append(
                            '<w:font w:name="黑体"><w:charset w:val="86"/>'
                            '<w:family w:val="swiss"/><w:pitch w:val="variable"/></w:font>'
                        )
                    if entries:
                        text = text.replace("</w:fonts>", "".join(entries) + "</w:fonts>")
                        payload = text.encode("utf-8")
                target.writestr(info, payload)
        _replace_staged_with_lock_retry(staged, path)
    finally:
        staged.unlink(missing_ok=True)


def remove_xml_children(parent: Any, *qualified_names: str) -> None:
    if parent is None:
        return
    wanted = {qn(name) for name in qualified_names}
    for child in list(parent):
        if child.tag in wanted:
            parent.remove(child)


def normalize_legal_style_geometry(style: Any, name: str) -> None:
    """Remove visual residue from Word's built-in theme styles.

    python-docx starts from the stock Word template. Merely changing the font
    leaves Title/Heading theme colors, title borders and character spacing in
    place, which is inappropriate for monochrome Chinese legal documents.
    """
    ppr = style._element.get_or_add_pPr()
    rpr = style._element.get_or_add_rPr()
    remove_xml_children(ppr, "w:pBdr", "w:shd", "w:tabs")
    remove_xml_children(rpr, "w:spacing", "w:shd", "w:effect", "w:outline", "w:shadow")

    fmt = style.paragraph_format
    fmt.first_line_indent = Pt(0)
    fmt.keep_with_next = True
    fmt.keep_together = True
    if name == "Title":
        fmt.alignment = WD_ALIGN_PARAGRAPH.CENTER
        fmt.space_before = Pt(0)
        fmt.space_after = Pt(18)
        fmt.line_spacing = 1.0
    elif name == "Heading 1":
        fmt.alignment = WD_ALIGN_PARAGRAPH.LEFT
        fmt.space_before = Pt(12)
        fmt.space_after = Pt(6)
        fmt.line_spacing = 1.25
    elif name == "Heading 2":
        fmt.alignment = WD_ALIGN_PARAGRAPH.LEFT
        fmt.space_before = Pt(9)
        fmt.space_after = Pt(3)
        fmt.line_spacing = 1.25
    elif name == "Heading 3":
        fmt.alignment = WD_ALIGN_PARAGRAPH.LEFT
        fmt.space_before = Pt(6)
        fmt.space_after = Pt(0)
        fmt.line_spacing = 1.25


def is_body_paragraph(paragraph: Any) -> bool:
    name = (paragraph.style.name if paragraph.style is not None else "").strip().lower()
    return not any(name.startswith(prefix) for prefix in SPECIAL_STYLE_PREFIXES)


def is_list_paragraph(paragraph: Any) -> bool:
    name = (paragraph.style.name if paragraph.style is not None else "").strip().lower()
    ppr = paragraph._p.pPr
    return name.startswith("list") or (ppr is not None and ppr.numPr is not None)


def apply_academic_reference_layout(doc: Any, body_size_pt: float) -> int:
    """Give numbered bibliography entries a real hanging indent.

    Treating references as ordinary body paragraphs produces the inverse
    layout: the marker is indented while wrapped lines return to the margin.
    """
    in_references = False
    changed = 0
    for paragraph in doc.paragraphs:
        text = paragraph.text.strip()
        style_name = paragraph.style.name if paragraph.style is not None else ""
        if style_name.startswith("Heading") or style_name == "Title":
            in_references = bool(re.fullmatch(r"(?:[一二三四五六七八九十]+、\s*)?参考文献", text))
            continue
        if not in_references or not re.match(r"^\[\d+\]", text):
            continue
        fmt = paragraph.paragraph_format
        fmt.left_indent = Pt(body_size_pt * 2)
        fmt.right_indent = Pt(0)
        fmt.first_line_indent = Pt(-body_size_pt * 2)
        changed += 1
    return changed


def apply_page(section: Any, page: dict[str, float]) -> None:
    section.orientation = WD_ORIENT.PORTRAIT
    section.page_width = Cm(page["width_cm"])
    section.page_height = Cm(page["height_cm"])
    section.top_margin = Cm(page["top_cm"])
    section.bottom_margin = Cm(page["bottom_cm"])
    section.left_margin = Cm(page["left_cm"])
    section.right_margin = Cm(page["right_cm"])
    section.header_distance = Cm(page["header_cm"])
    section.footer_distance = Cm(page["footer_cm"])


def ensure_style(doc: Any, name: str, style_type: Any = WD_STYLE_TYPE.PARAGRAPH) -> Any:
    try:
        return doc.styles[name]
    except KeyError:
        return doc.styles.add_style(name, style_type)


def normalize_hex_color(value: Any) -> str:
    """主题色归一（response-schema themes.ex normalize_hex/expand_hex 语义）：去空白去 #，
    3/4 位逐字符加倍（4 位取前 3）、6 位原样、8 位截前 6，其余回 000000。"""
    text = str(value or "").strip()
    if text.startswith("#"):
        text = text[1:]
    size = len(text)
    if size == 3:
        return "".join(ch * 2 for ch in text)
    if size == 4:
        return "".join(ch * 2 for ch in text[:3])
    if size == 6:
        return text
    if size == 8:
        return text[:6]
    return "000000"


_FONT_ALIASES: dict[str, tuple[str, ...]] = {
    # Windows 注册表字体表 value 名多为英文名（如 KaiTi (TrueType)），
    # 常见中文字体按英文家族名对上；表外字体只按原名匹配，匹配不到=缺失。
    "宋体": ("simsun",),
    "新宋体": ("nsimsun",),
    "黑体": ("simhei",),
    "楷体": ("kaiti",),
    "仿宋": ("fangsong",),
    "微软雅黑": ("microsoft yahei",),
    "等线": ("dengxian",),
    "华文仿宋": ("stfangsong",),
    "华文楷体": ("stkaiti",),
    "华文中宋": ("stzhongsong",),
    "华文宋体": ("stsong",),
    "隶书": ("lisu",),
    "幼圆": ("youyuan",),
}


def font_installed(name: str) -> bool | None:
    """Windows 注册表字体表检测（含 HKLM/HKCU 与 WOW6432Node）。True/False=可判定；
    非 Windows 或注册表不可读返回 None（不能判定就不告警，不假称缺字体）。
    中文名先按原名、再按常见英文家族名别名匹配。"""
    if os.name != "nt":
        return None
    try:
        import winreg
    except ImportError:
        return None
    needle = name.casefold()
    aliases = _FONT_ALIASES.get(name.strip(), ())
    for root in (winreg.HKEY_LOCAL_MACHINE, winreg.HKEY_CURRENT_USER):
        for subkey in (
            r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Fonts",
            r"SOFTWARE\WOW6432Node\Microsoft\Windows NT\CurrentVersion\Fonts",
        ):
            try:
                key = winreg.OpenKey(root, subkey)
            except OSError:
                continue
            try:
                index = 0
                while True:
                    try:
                        value_name, _value, _regtype = winreg.EnumValue(key, index)
                    except OSError:
                        break
                    index += 1
                    folded = value_name.casefold()
                    if needle in folded or any(alias in folded for alias in aliases):
                        return True
            finally:
                winreg.CloseKey(key)
    return False


def _theme_scale_size(typescale: dict[str, Any], key: str, default: float) -> float:
    value = typescale.get(key)
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value <= 0:
        return default
    return float(value)


def apply_theme(doc: Any, profile: dict[str, Any], theme: dict[str, Any]) -> tuple[dict[str, int], list[str]]:
    """主题（字体/三色/字阶）真实写入 DOCX styles（OnlyOffice/Word 打开可见）：
    主体色→Normal，主色→Title/Heading 1，次色→Heading 2/3；中西文字体写全 slot；
    typescale 键 title/h1/h2/h3 覆盖对应字号。缺字体具名告警并回落本 profile 默认
    字体（不假成功）。返回 (changed, warnings)。"""
    changed: Counter[str] = Counter()
    warnings: list[str] = []
    east_asia = str(theme.get("font_east_asia") or "").strip()
    latin = str(theme.get("font_latin") or "").strip()
    typescale = theme.get("typescale") or {}
    if not isinstance(typescale, dict):
        fail("theme.typescale 必须是对象", operation="normalize")
    if east_asia and font_installed(east_asia) is False:
        warnings.append(f"缺字体: {east_asia}，已回落本 profile 默认 {profile['body_east_asia']}")
        east_asia = ""
    if latin and font_installed(latin) is False:
        warnings.append(f"缺字体: {latin}，已回落本 profile 默认 {profile['body_latin']}")
        latin = ""
    provided_colors = {
        "body": str(theme.get("body_color") or "").strip(),
        "primary": str(theme.get("primary_color") or "").strip(),
        "secondary": str(theme.get("secondary_color") or "").strip(),
    }
    colors = {key: normalize_hex_color(text) for key, text in provided_colors.items() if text}

    normal = ensure_style(doc, "Normal")
    set_style_font(normal, east_asia or profile["body_east_asia"], latin or profile["body_latin"], profile["body_size"])
    if "body" in colors:
        normal.font.color.rgb = RGBColor.from_string(colors["body"])
    changed["styles"] += 1

    style_map = {
        "Title": (profile["title"], "title", "primary"),
        "Heading 1": (profile["heading1"], "h1", "primary"),
        "Heading 2": (profile["heading2"], "h2", "secondary"),
        "Heading 3": (profile["heading3"], "h3", "secondary"),
    }
    for name, (cfg, scale_key, color_key) in style_map.items():
        style = ensure_style(doc, name)
        set_style_font(
            style,
            east_asia or cfg["east_asia"],
            latin or cfg["latin"],
            _theme_scale_size(typescale, scale_key, cfg["size"]),
            cfg["bold"],
        )
        if color_key in colors:
            style.font.color.rgb = RGBColor.from_string(colors[color_key])
        changed["styles"] += 1
    return dict(changed), warnings


def apply_profile(
    doc: Any,
    profile_name: str,
    scopes: set[str],
    theme: dict[str, Any] | None = None,
) -> tuple[dict[str, int], list[str]]:
    """Apply one deterministic profile (and optional theme overlay, P02-W02) to the
    document. Returns ``(changed, theme_warnings)`` — ``theme_warnings`` lists fonts
    that were missing and fell back to the profile defaults."""
    profile = PROFILES.get(profile_name)
    if profile is None:
        unsupported(f"unknown profile: {profile_name}", operation="normalize", detail={"profiles": sorted(PROFILES)})

    def body_line_spacing(fmt: Any) -> None:
        if "line_spacing_pt" in profile:
            fmt.line_spacing = Pt(profile["line_spacing_pt"])
            fmt.line_spacing_rule = WD_LINE_SPACING.EXACTLY
        else:
            fmt.line_spacing = profile["line_spacing"]

    changed = Counter()
    if "page" in scopes:
        for section in doc.sections:
            apply_page(section, profile["page"])
            changed["sections"] += 1

    if "styles" in scopes or "body" in scopes:
        normal = ensure_style(doc, "Normal")
        set_style_font(normal, profile["body_east_asia"], profile["body_latin"], profile["body_size"])
        pf = normal.paragraph_format
        body_line_spacing(pf)
        pf.space_before = Pt(0)
        pf.space_after = Pt(0)
        pf.first_line_indent = Pt(profile["body_size"] * profile["first_line_chars"])
        normal._element.get_or_add_pPr().append(OxmlElement("w:widowControl"))
        changed["styles"] += 1

    style_map = {
        "Title": profile["title"],
        "Heading 1": profile["heading1"],
        "Heading 2": profile["heading2"],
        "Heading 3": profile["heading3"],
    }
    if "styles" in scopes or "headings" in scopes:
        for name, cfg in style_map.items():
            style = ensure_style(doc, name)
            set_style_font(style, cfg["east_asia"], cfg["latin"], cfg["size"], cfg["bold"])
            normalize_legal_style_geometry(style, name)
            changed["styles"] += 1

    if "body" in scopes:
        for paragraph in doc.paragraphs:
            if not paragraph.text.strip() or not is_body_paragraph(paragraph):
                continue
            fmt = paragraph.paragraph_format
            fmt.alignment = WD_ALIGN_PARAGRAPH.JUSTIFY
            body_line_spacing(fmt)
            fmt.space_before = Pt(0)
            fmt.space_after = Pt(0)
            fmt.left_indent = Pt(0)
            fmt.right_indent = Pt(0)
            fmt.first_line_indent = Pt(0) if is_list_paragraph(paragraph) else Pt(
                profile["body_size"] * profile["first_line_chars"]
            )
            for run in paragraph.runs:
                set_font(run, profile["body_east_asia"], profile["body_latin"], profile["body_size"])
                changed["runs"] += 1
            changed["paragraphs"] += 1
        table_cfg = profile.get("table")
        for table in doc.tables:
            for r_idx, row in enumerate(table.rows):
                for cell in row.cells:
                    for paragraph in cell.paragraphs:
                        for run in paragraph.runs:
                            if table_cfg and r_idx == 0:
                                set_font(
                                    run,
                                    table_cfg["header_east_asia"],
                                    table_cfg["latin"],
                                    table_cfg["header_size"],
                                    True,
                                )
                                paragraph.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
                            elif table_cfg:
                                set_font(run, table_cfg["east_asia"], table_cfg["latin"], table_cfg["size"])
                            else:
                                set_font(run, profile["body_east_asia"], profile["body_latin"], profile["body_size"])
                            changed["table_runs"] += 1
            changed["tables"] += 1
        quote_cfg = profile.get("quote")
        if quote_cfg:
            quote_style = ensure_style(doc, "Quote")
            set_style_font(quote_style, quote_cfg["east_asia"], quote_cfg["latin"], quote_cfg["size"])
            changed["styles"] += 1

    if "headings" in scopes:
        heading_indents = profile.get("heading_first_line_chars", {})
        for paragraph in doc.paragraphs:
            style_name = paragraph.style.name if paragraph.style is not None else ""
            cfg = style_map.get(style_name)
            if not cfg:
                continue
            paragraph.paragraph_format.keep_with_next = True
            paragraph.paragraph_format.keep_together = True
            indent_chars = heading_indents.get(style_name, 0.0) if isinstance(heading_indents, dict) else 0.0
            paragraph.paragraph_format.first_line_indent = Pt(profile["body_size"] * indent_chars)
            if style_name == "Title":
                paragraph.paragraph_format.alignment = WD_ALIGN_PARAGRAPH.CENTER
            for run in paragraph.runs:
                set_font(
                    run,
                    cfg["east_asia"],
                    cfg["latin"],
                    cfg["size"],
                    cfg["bold"],
                    force_black=True,
                )
                changed["heading_runs"] += 1
            changed["headings"] += 1
    if profile_name == "academic" and "body" in scopes:
        changed["reference_paragraphs"] += apply_academic_reference_layout(doc, profile["body_size"])
    if "body" in scopes and "quote" in profile:
        quote_cfg = profile["quote"]
        indent = Pt(profile["body_size"] * quote_cfg["indent_chars"])
        for paragraph in doc.paragraphs:
            name = (paragraph.style.name if paragraph.style is not None else "").strip().lower()
            if not name.startswith("quote"):
                continue
            fmt = paragraph.paragraph_format
            fmt.left_indent = indent
            fmt.right_indent = indent
            fmt.first_line_indent = Pt(0)
            body_line_spacing(fmt)
            for run in paragraph.runs:
                set_font(run, quote_cfg["east_asia"], quote_cfg["latin"], quote_cfg["size"])
                changed["quote_runs"] += 1
            changed["quote_paragraphs"] += 1
    if theme is not None:
        theme_changed, theme_warnings = apply_theme(doc, profile, theme)
        changed.update(theme_changed)
        return dict(changed), theme_warnings
    return dict(changed), []


def summarize(doc: Any, path: Path) -> dict[str, Any]:
    style_counts = Counter((p.style.name if p.style is not None else "(none)") for p in doc.paragraphs if p.text.strip())
    sections = []
    for section in doc.sections[:8]:
        sections.append({
            "page_cm": [round(section.page_width.cm, 2), round(section.page_height.cm, 2)],
            "margins_cm": [
                round(section.top_margin.cm, 2), round(section.bottom_margin.cm, 2),
                round(section.left_margin.cm, 2), round(section.right_margin.cm, 2),
            ],
        })
    return {
        "file": str(path),
        "paragraphs": len(doc.paragraphs),
        "nonempty_paragraphs": sum(1 for p in doc.paragraphs if p.text.strip()),
        "tables": len(doc.tables),
        "sections": len(doc.sections),
        "top_styles": style_counts.most_common(8),
        "section_sample": sections,
        "features": detect_complex_features(path),
    }


def audit_profile(doc: Any, profile_name: str) -> dict[str, Any]:
    profile = PROFILES[profile_name]
    mismatches = Counter()
    checked = 0
    samples: list[dict[str, Any]] = []
    for idx, paragraph in enumerate(doc.paragraphs):
        if not paragraph.text.strip() or not is_body_paragraph(paragraph):
            continue
        checked += 1
        for run in paragraph.runs:
            if not run.text.strip():
                continue
            latin = run.font.name or paragraph.style.font.name
            ea = east_asia_font(run) or east_asia_font(paragraph.style)
            size = run.font.size.pt if run.font.size else (paragraph.style.font.size.pt if paragraph.style.font.size else None)
            bad = []
            if latin and latin != profile["body_latin"]:
                mismatches["latin_font"] += 1
                bad.append(f"latin={latin}")
            if ea and ea != profile["body_east_asia"]:
                mismatches["east_asia_font"] += 1
                bad.append(f"eastAsia={ea}")
            if size is not None and abs(size - profile["body_size"]) > 0.05:
                mismatches["font_size"] += 1
                bad.append(f"size={size}")
            if bad and len(samples) < 5:
                samples.append({"paragraph": idx + 1, "issues": bad, "text": paragraph.text[:80]})
    return {"checked_body_paragraphs": checked, "mismatches": dict(mismatches), "samples": samples}


def cmd_inspect(args: argparse.Namespace) -> None:
    operation = "inspect"
    require_docx(operation)
    path = ensure_docx_path(args.input, operation)
    try:
        payload: dict[str, Any] = {"status": "ok", "operation": operation, "summary": summarize(Document(str(path)), path)}
        # P04-W12：可选取证读面，缺省关闭；只读，不改输入字节。
        if getattr(args, "artifact_details", False):
            payload["artifact_details"] = collect_artifact_details(path)
        emit(payload)
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc), operation=operation)


def cmd_normalize(args: argparse.Namespace) -> None:
    operation = "normalize"
    require_docx(operation)
    src = ensure_docx_path(args.input, operation)
    features = detect_complex_features(src)
    if (features["tracked_changes"] or features["macros"]) and not args.allow_complex:
        unsupported(
            "document contains tracked changes or macros; local normalization would not guarantee full preservation",
            operation=operation,
            detail=features,
        )
    dst = copy_for_output(src, args.output, operation, landscape=getattr(args, "landscape", False))
    scopes = {part.strip() for part in args.scopes.split(",") if part.strip()}
    allowed = {"page", "styles", "body", "headings"}
    if not scopes or not scopes <= allowed:
        fail(f"invalid scopes: {sorted(scopes - allowed)}", operation=operation)
    try:
        doc = Document(str(dst))
        theme = _load_theme(getattr(args, "theme", None), operation)
        changes, theme_warnings = apply_profile(doc, args.profile, scopes, theme=theme)
        doc.save(str(dst))
        reloaded = Document(str(dst))
        audit = audit_profile(reloaded, args.profile) if "body" in scopes else {"checked_body_paragraphs": 0, "mismatches": {}}
        payload: dict[str, Any] = {
            "status": "ok",
            "operation": operation,
            "output": str(dst),
            "profile": args.profile,
            "scopes": sorted(scopes),
            "changes": changes,
            "audit": audit,
        }
        if theme_warnings:
            payload["theme_warnings"] = theme_warnings
        emit(payload)
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc), operation=operation)


def cmd_page(args: argparse.Namespace) -> None:
    operation = "page"
    require_docx(operation)
    src = ensure_docx_path(args.input, operation)
    dst = copy_for_output(src, args.output, operation, landscape=getattr(args, "landscape", False))
    try:
        doc = Document(str(dst))
        base = dict(PROFILES[args.profile]["page"])
        overrides = {
            "top_cm": args.top,
            "bottom_cm": args.bottom,
            "left_cm": args.left,
            "right_cm": args.right,
            "header_cm": args.header,
            "footer_cm": args.footer,
        }
        for key, value in overrides.items():
            if value is not None:
                base[key] = float(value)
        for section in doc.sections:
            apply_page(section, base)
        doc.save(str(dst))
        emit({"status": "ok", "operation": operation, "output": str(dst), "sections": len(doc.sections), "page": base})
    except Exception as exc:
        fail(str(exc), operation=operation)


def replace_in_container(paragraphs: Iterable[Any], old: str, new: str) -> tuple[int, int]:
    replaced = 0
    spanning = 0
    for paragraph in paragraphs:
        if old not in paragraph.text:
            continue
        local = 0
        for run in paragraph.runs:
            count = run.text.count(old)
            if count:
                run.text = run.text.replace(old, new)
                local += count
        if local:
            replaced += local
        elif old in paragraph.text:
            spanning += 1
    return replaced, spanning


def all_paragraphs(doc: Any) -> Iterable[Any]:
    yield from doc.paragraphs
    for table in doc.tables:
        for row in table.rows:
            for cell in row.cells:
                yield from cell.paragraphs


def cmd_replace(args: argparse.Namespace) -> None:
    operation = "replace"
    require_docx(operation)
    src = ensure_docx_path(args.input, operation)
    dst = copy_for_output(src, args.output, operation, landscape=getattr(args, "landscape", False))
    try:
        doc = Document(str(dst))
        replaced, spanning = replace_in_container(all_paragraphs(doc), args.old, args.new)
        if spanning and not args.allow_reflow:
            unsupported(
                "target text crosses Word run boundaries; safe local replacement would not preserve formatting",
                operation=operation,
                detail={"spanning_paragraphs": spanning, "single_run_replacements": replaced},
            )
        if spanning and args.allow_reflow:
            for paragraph in all_paragraphs(doc):
                if args.old in paragraph.text:
                    text = paragraph.text.replace(args.old, args.new)
                    paragraph.clear()
                    paragraph.add_run(text)
                    replaced += 1
        if replaced:
            doc.save(str(dst))
        emit({"status": "ok", "operation": operation, "output": str(dst), "replacements": replaced})
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc), operation=operation)


INLINE_MARKDOWN_RE = re.compile(
    r"\[([^\]]+)\]\((https?://[^)\s]+)\)"
    r"|\*\*([^*\n]+)\*\*"
    r"|__([^_\n]+)__"
    r"|`([^`\n]+)`"
    r"|(?<!\*)\*([^*\n]+)\*(?!\*)"
    r"|(?<!_)_([^_\n]+)_(?!_)"
)


def split_markdown_table_row(line: str) -> list[str]:
    source = line.strip().strip("|")
    cells: list[str] = []
    current: list[str] = []
    escaped = False
    for character in source:
        if escaped:
            current.append(character)
            escaped = False
        elif character == "\\":
            escaped = True
        elif character == "|":
            cells.append("".join(current).strip())
            current = []
        else:
            current.append(character)
    if escaped:
        current.append("\\")
    cells.append("".join(current).strip())
    return cells


def is_markdown_table_separator(line: str) -> bool:
    cells = split_markdown_table_row(line)
    return bool(cells) and all(re.fullmatch(r":?-{3,}:?", cell) for cell in cells)


def collect_footnotes(md_text: str) -> dict[int, str]:
    """从 markdown 原文收集 GFM 脚注定义 `[^N]: 内容`。

    返回 {id: 脚注文本}，仅保留正文实际引用到且定义了的内容。
    """
    definitions: dict[int, str] = {}
    for line in md_text.split("\n"):
        match = re.match(r"^\s*\[\^(\d+)\]\s*[:：]\s*(.+)$", line)
        if match:
            definitions[int(match.group(1))] = match.group(2).strip()
    referenced = set()
    for line in md_text.split("\n"):
        for m in re.finditer(r"\[\^(\d+)\]", line):
            referenced.add(int(m.group(1)))
    return {key: definitions[key] for key in sorted(referenced) if key in definitions}


def _inject_footnote_refs(doc_bytes: bytes, footnotes: dict[int, str]) -> bytes:
    """把 document.xml 里 `[^N]` 文本替换为合法的 Word 脚注引用。

    必须用 XML 解析而非裸字符串替换：直接把 `<w:footnoteReference/>` run 插进
    `<w:t>` 内部会产生非法嵌套，Word 会丢弃/损坏该段及后续内容（实测 4 千字
    正文只剩 1 千）。正确做法是把含 `[^N]` 的 `<w:t>` 拆成
    `<w:t>前文</w:t><w:r>脚注引用</w:r><w:t>后文</w:t>`。
    """
    try:
        from lxml import etree
    except Exception:
        return doc_bytes  # lxml 不可用时保持原样，不冒险破坏
    W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
    W = f"{{{W_NS}}}"
    try:
        root = etree.fromstring(doc_bytes)
    except Exception:
        return doc_bytes
    changed = False
    for t in root.iter(f"{W}t"):
        if t.text is None or "[^" not in t.text:
            continue
        parts: list[str] = []
        cursor = 0
        for match in re.finditer(r"\[\^(\d+)\]", t.text):
            fid = int(match.group(1))
            if fid not in footnotes:
                continue
            if match.start() > cursor:
                parts.append(t.text[cursor:match.start()])
            parts.append(f"\x00FN{fid}\x00")
            cursor = match.end()
            changed = True
        if not changed:
            continue
        if cursor < len(t.text):
            parts.append(t.text[cursor:])
        parent = t.getparent()
        if parent is None:
            continue
        # 拆分：文本片段 → w:t；脚注标记 → 独立 w:r（footnoteReference）。
        for part in parts:
            if part.startswith("\x00FN") and part.endswith("\x00"):
                fid = int(part[3:-1])
                run = etree.SubElement(parent, f"{W}r")
                rpr = etree.SubElement(run, f"{W}rPr")
                rstyle = etree.SubElement(rpr, f"{W}rStyle")
                rstyle.set(f"{W}val", "FootnoteReference")
                va = etree.SubElement(rpr, f"{W}vertAlign")
                va.set(f"{W}val", "superscript")
                ref = etree.SubElement(run, f"{W}footnoteReference")
                ref.set(f"{W}id", str(fid))
            else:
                if not part:
                    continue
                new_t = etree.SubElement(parent, f"{W}t")
                new_t.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
                new_t.text = part
        # 移除原 w:t
        parent.remove(t)
    if not changed:
        return doc_bytes
    return etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def inject_footnotes(path: Path, footnotes: dict[int, str]) -> None:
    """把 GFM 脚注注入 docx：document.xml 中 `[^N]` → 上标 footnoteReference，
    并写入 word/footnotes.xml、word/_rels/document.xml.rels、[Content_Types].xml。
    用 zipfile 重打包（与 ensure_generated_font_table 一致），失败静默返回。
    """
    if not footnotes:
        return
    staged = path.with_name(f".{path.name}.footnotes-{uuid.uuid4().hex}")
    try:
        with zipfile.ZipFile(path) as source, zipfile.ZipFile(staged, "w") as target:
            names = {info.filename for info in source.infolist()}
            for info in source.infolist():
                payload = source.read(info.filename)
                name = info.filename
                if name == "word/document.xml":
                    payload = _inject_footnote_refs(payload, footnotes)
                elif name == "word/settings.xml":
                    s = payload.decode("utf-8")
                    # 明确脚注位置在页面底部，避免 WPS/Word 因缺少声明而把脚注
                    # 回退显示到文档末尾。
                    if "<w:footnotePr>" not in s:
                        s = s.replace(
                            "<w:zoom",
                            '<w:footnotePr><w:pos w:val="pageBottom"/></w:footnotePr><w:zoom',
                            1,
                        )
                    payload = s.encode("utf-8")
                elif name == "word/_rels/document.xml.rels":
                    rels = payload.decode("utf-8")
                    if "footnotes" not in rels:
                        rels = rels.replace(
                            "</Relationships>",
                            '<Relationship Id="rIdFootnotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>',
                        )
                    payload = rels.encode("utf-8")
                elif name == "[Content_Types].xml":
                    ct = payload.decode("utf-8")
                    if "footnotes.xml" not in ct:
                        ct = ct.replace(
                            "</Types>",
                            '<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/></Types>',
                        )
                    payload = ct.encode("utf-8")
                target.writestr(info, payload)

            if "word/footnotes.xml" not in names:
                items = "".join(
                    '<w:footnote w:id="{fid}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>'
                    '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/><w:vertAlign w:val="superscript"/></w:rPr>'
                    '<w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> {text}</w:t></w:r></w:p></w:footnote>'.format(
                        fid=fid, text=_escape_xml(text)
                    )
                    for fid, text in footnotes.items()
                )
                fn_xml = (
                    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
                    '<w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                    '<w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>'
                    '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>'
                    f"{items}</w:footnotes>"
                )
                target.writestr("word/footnotes.xml", fn_xml.encode("utf-8"))
        staged.replace(path)
    except Exception:
        # 脚注注入是 best-effort，任何失败不阻塞主流程。
        if staged.exists():
            staged.unlink()


def _escape_xml(value: str) -> str:
    return (
        value.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def plain_inline_markdown(text: str) -> str:
    def replacement(match: re.Match[str]) -> str:
        if match.group(1) is not None:
            return match.group(1)
        return next((group for group in match.groups()[2:] if group is not None), "")
    return INLINE_MARKDOWN_RE.sub(replacement, text)


def add_hyperlink(paragraph: Any, text: str, url: str) -> None:
    relationship_id = paragraph.part.relate_to(url, RT.HYPERLINK, is_external=True)
    hyperlink = OxmlElement("w:hyperlink")
    hyperlink.set(qn("r:id"), relationship_id)
    run = OxmlElement("w:r")
    run_properties = OxmlElement("w:rPr")
    color = OxmlElement("w:color")
    color.set(qn("w:val"), "0563C1")
    underline = OxmlElement("w:u")
    underline.set(qn("w:val"), "single")
    fonts = OxmlElement("w:rFonts")
    fonts.set(qn("w:ascii"), "Times New Roman")
    fonts.set(qn("w:hAnsi"), "Times New Roman")
    fonts.set(qn("w:eastAsia"), "宋体")
    fonts.set(qn("w:cs"), "Times New Roman")
    size = OxmlElement("w:sz")
    size.set(qn("w:val"), "24")
    size_cs = OxmlElement("w:szCs")
    size_cs.set(qn("w:val"), "24")
    run_properties.append(fonts)
    run_properties.append(size)
    run_properties.append(size_cs)
    run_properties.append(color)
    run_properties.append(underline)
    run.append(run_properties)
    node = OxmlElement("w:t")
    node.text = text
    run.append(node)
    hyperlink.append(run)
    paragraph._p.append(hyperlink)


def add_markdown_runs(paragraph: Any, text: str) -> None:
    cursor = 0
    for match in INLINE_MARKDOWN_RE.finditer(text):
        if match.start() > cursor:
            paragraph.add_run(text[cursor:match.start()])
        if match.group(1) is not None and match.group(2) is not None:
            add_hyperlink(paragraph, match.group(1), match.group(2))
        elif match.group(3) is not None or match.group(4) is not None:
            run = paragraph.add_run(match.group(3) or match.group(4) or "")
            run.bold = True
        elif match.group(5) is not None:
            paragraph.add_run(match.group(5))
        else:
            run = paragraph.add_run(match.group(6) or match.group(7) or "")
            run.italic = True
        cursor = match.end()
    if cursor < len(text):
        paragraph.add_run(text[cursor:])


def parse_markdown_blocks(text: str) -> list[dict[str, Any]]:
    lines = text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    blocks: list[dict[str, Any]] = []
    paragraph: list[str] = []

    def flush() -> None:
        if paragraph:
            blocks.append({"type": "paragraph", "text": " ".join(part.strip() for part in paragraph).strip()})
            paragraph.clear()

    i = 0
    while i < len(lines):
        stripped = lines[i].strip()
        if not stripped:
            flush(); i += 1; continue
        heading = re.match(r"^(#{1,6})\s+(.+)$", stripped)
        if heading:
            heading_text = heading.group(2).strip()
            # 论文引注采用当页页下脚注，文末"参考文献"清单是多余的（agent 常
            # 同时写脚注定义和文末列表）。遇到参考文献标题就跳过其后的所有
            # 内容直到下一个标题或文件结束，只保留页下脚注。
            if re.match(r"^(?:参考)?文献(?:清单|列表)?$", heading_text):
                flush()
                i += 1
                while i < len(lines):
                    if re.match(r"^#{1,6}\s+", lines[i].strip()):
                        break
                    i += 1
                continue
            flush(); blocks.append({"type": "heading", "level": len(heading.group(1)), "text": heading_text}); i += 1; continue
        # P02-W06 A0059：显式 pagebreak 块标记（签名页由所选方法显式给该块，
        # 不靠模糊中文标题猜语义）→ 渲染成真实 Word 分页 w:br type=page。
        if re.fullmatch(r"<!--\s*pagebreak\s*-->", stripped, re.IGNORECASE):
            flush(); blocks.append({"type": "pagebreak"}); i += 1; continue
        if re.match(r"^[-*+]\s+", stripped):
            flush(); blocks.append({"type": "bullet", "text": re.sub(r"^[-*+]\s+", "", stripped)}); i += 1; continue
        if re.match(r"^\d+[.)、]\s*", stripped):
            flush(); blocks.append({"type": "number", "text": re.sub(r"^\d+[.)、]\s*", "", stripped)}); i += 1; continue
        if stripped.startswith(">"):
            flush(); blocks.append({"type": "quote", "text": re.sub(r"^>\s?", "", stripped)}); i += 1; continue
        if re.fullmatch(r"[-*_]{3,}", stripped):
            flush(); i += 1; continue
        if "|" in stripped and i + 1 < len(lines) and is_markdown_table_separator(lines[i + 1]):
            flush()
            rows = [split_markdown_table_row(stripped)]
            i += 2
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                rows.append(split_markdown_table_row(lines[i]))
                i += 1
            blocks.append({"type": "table", "rows": rows})
            continue
        paragraph.append(stripped)
        i += 1
    flush()
    return blocks


# ── P02-W06 A0059：合同编号模式（review-anchor chatTools.ts 编号纪律移植）──────────
# 编号纪律原句（chatTools.ts:108-113）：Numbering: all numbering MUST start from
# 1, never 0（每层）；Never duplicate the numbering prefix in heading text（模型
# 不写前缀，生成器计数）；heading hierarchy 不跳级；合同 preamble 不编号；签名
# 页独立（pagebreak 块）。取其确定性小算法（4 层计数/子层清零），中文序号/现
# 模板格式保原配置不改 Times New Roman。
CONTRACT_NUMBERING_MAX_DEPTH = 4
CONTRACT_HEADING_PREFIX_RE = re.compile(
    r"^\s*(?:[一二三四五六七八九十百]+、|（[一二三四五六七八九十百]+）"
    r"|\d+(?:\.\d+)*[.、)）]?\s*|[-*•●○]\s*)"
)


def assign_contract_numbering(blocks: list[dict[str, Any]]) -> dict[str, Any]:
    """合同编号模式：首 H1 题名不编号，层级从 H2 起由程序计数（下级清零）。

    返回 {prefixes: {block索引: 前缀}, numbered: n}；非法输入直接 fail 具名
    （跳级/越界/已有前缀/空标题），不产 0 或 NaN。
    """
    counters = [0] * CONTRACT_NUMBERING_MAX_DEPTH
    prefixes: dict[int, str] = {}
    numbered = 0
    started = False
    for idx, block in enumerate(blocks):
        if block.get("type") != "heading":
            continue
        level = int(block.get("level", 0))
        text = str(block.get("text", "")).strip()
        if level <= 1:
            continue  # 题名/序言层不编号
        depth = level - 1  # H2→第1层…H5→第4层
        if depth > CONTRACT_NUMBERING_MAX_DEPTH:
            fail(
                f"heading level {level} exceeds the {CONTRACT_NUMBERING_MAX_DEPTH}-level "
                f"contract numbering scheme: {text[:40]}",
                operation="from-markdown",
            )
        if not text:
            fail(f"empty heading text at block {idx + 1}; numbering needs a title", operation="from-markdown")
        if CONTRACT_HEADING_PREFIX_RE.match(text):
            fail(
                f"heading text already carries a numbering prefix (\"{text[:40]}\"); "
                "in numbering mode the generator counts levels — remove hand-written prefixes",
                operation="from-markdown",
            )
        if not started:
            if depth != 1:
                fail(
                    f"first numbered heading must be level 2, got level {level} (\"{text[:40]}\") — "
                    "do not skip levels",
                    operation="from-markdown",
                )
            started = True
        elif depth >= 2 and counters[depth - 1] == 0 and counters[depth - 2] == 0:
            fail(
                f"heading level skips to {level} before any level {level - 1} heading at \"{text[:40]}\" — "
                "heading hierarchy must not skip levels",
                operation="from-markdown",
            )
        counters[depth - 1] += 1
        for below in range(depth, CONTRACT_NUMBERING_MAX_DEPTH):
            counters[below] = 0  # 子层清零
        prefixes[idx] = ".".join(str(counters[k]) for k in range(depth)) + ("." if depth == 1 else "")
        numbered += 1
    return {"prefixes": prefixes, "numbered": numbered}


def cmd_from_markdown(args: argparse.Namespace) -> None:
    operation = "from-markdown"
    require_docx(operation)
    md = Path(args.input).expanduser().resolve()
    if not md.is_file():
        fail(f"file not found: {md}", operation=operation)
    out = Path(args.output).expanduser().resolve()
    if out.suffix.lower() != ".docx":
        fail("output must end with .docx", operation=operation)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        theme = _load_theme(getattr(args, "theme", None), operation)
        doc = Document()
        doc.core_properties.author = "Juscite"
        doc.core_properties.last_modified_by = "Juscite"
        apply_profile(doc, args.profile, {"page", "styles"})
        if args.landscape:
            set_landscape(doc)
        blocks = parse_markdown_blocks(md.read_text(encoding="utf-8"))
        numbering = {"mode": "none", "numbered": 0}
        number_prefixes: dict[int, str] = {}
        if getattr(args, "numbering", "none") == "contract":
            assigned = assign_contract_numbering(blocks)
            number_prefixes = assigned["prefixes"]
            numbering = {"mode": "contract", "numbered": assigned["numbered"]}
        table_reports: list[dict[str, Any]] = []
        table_index = 0
        for b_idx, block in enumerate(blocks):
            kind = block["type"]
            if kind == "heading":
                level = int(block["level"])
                text = block["text"]
                if b_idx in number_prefixes:
                    text = number_prefixes[b_idx] + " " + text
                p = doc.add_paragraph(style="Title" if level == 1 else f"Heading {min(3, level - 1)}")
                add_markdown_runs(p, text)
            elif kind == "pagebreak":
                p = doc.add_paragraph()
                p.add_run().add_break(WD_BREAK.PAGE)
            elif kind == "bullet":
                add_markdown_runs(doc.add_paragraph(style="List Bullet"), block["text"])
            elif kind == "number":
                add_markdown_runs(doc.add_paragraph(style="List Number"), block["text"])
            elif kind == "quote":
                add_markdown_runs(doc.add_paragraph(style="Quote"), block["text"])
            elif kind == "table":
                rows = block["rows"]
                header_columns = len(rows[0]) if rows else 0
                width = max((len(row) for row in rows), default=1)
                table = doc.add_table(rows=len(rows), cols=width)
                table.style = "Table Grid"
                short_padded = 0
                overflow = 0
                for r_idx, row in enumerate(rows):
                    if len(row) < width:
                        short_padded += 1
                    if r_idx > 0 and len(row) > header_columns:
                        overflow += len(row) - header_columns
                    for c_idx, value in enumerate(row):
                        cell = table.cell(r_idx, c_idx)
                        cell.text = plain_inline_markdown(value)
                        if r_idx == 0:
                            for run in cell.paragraphs[0].runs:
                                run.bold = True
                if rows:
                    header = OxmlElement("w:tblHeader")
                    header.set(qn("w:val"), "true")
                    table.rows[0]._tr.get_or_add_trPr().append(header)
                table_index += 1
                if short_padded or overflow:
                    table_reports.append({
                        "table": table_index,
                        "header_columns": header_columns,
                        "max_columns": width,
                        "rows_short_padded": short_padded,
                        "extra_cells_beyond_header": overflow,
                    })
            else:
                add_markdown_runs(doc.add_paragraph(style="Normal"), block["text"])
        _profile_changes, theme_warnings = apply_profile(doc, args.profile, {"body", "headings"}, theme=theme)
        if "footer_page_number" in PROFILES[args.profile]:
            apply_footer_page_numbers(doc, PROFILES[args.profile]["footer_page_number"])
        doc.save(str(out))
        # 注入 GFM 页下脚注（[^1]: 定义），把正文 [^N] 渲染为真 Word 脚注。
        inject_footnotes(out, collect_footnotes(md.read_text(encoding="utf-8")))
        ensure_generated_font_table(out)
        reloaded = Document(str(out))
        payload: dict[str, Any] = {
            "status": "ok",
            "operation": operation,
            "output": str(out),
            "profile": args.profile,
            "blocks": len(blocks),
            "numbering": numbering,
            "table_reports": table_reports,
            "summary": {"paragraphs": len(reloaded.paragraphs), "tables": len(reloaded.tables)},
            "audit": audit_profile(reloaded, args.profile),
        }
        if theme_warnings:
            payload["theme_warnings"] = theme_warnings
        emit(payload)
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc), operation=operation)


def docx_has_jinja_markers(path: Path) -> bool:
    """auto 引擎判定：word/*.xml 正文/页眉脚任一处含 {{ }} 即判 docxtpl 语法；
    其余（legacy 方括号/纯文本）走 legacy。"""
    try:
        with zipfile.ZipFile(path) as zf:
            for name in zf.namelist():
                if not name.startswith("word/") or not name.endswith(".xml") or "media/" in name:
                    continue
                if "{{" in zf.read(name).decode("utf-8", "ignore"):
                    return True
    except Exception:
        return False
    return False


def cmd_template_fill_docxtpl(src: Path, values_path: str, output: str, operation: str) -> None:
    """docxtpl 分支（ENG-DOCX-COMPLEX necessary_changes 逐点）：
    - values JSON 按 dict 读取，list/dict/bool 原类型不字符串化；
    - DocxTemplate(src) + Jinja2 StrictUndefined + render(values, jinja_env=env,
      autoescape=True)，save 由库完成；
    - 渲染成功前不写 dst：先存同目录临时 DOCX，os.replace 后 finally 清临时件；
    - StrictUndefined 阻断实际必需缺名称/嵌套字段（具名失败，不产半个文件）；
    - get_undeclared_template_variables 只列 potential_missing 供补件，不拦
      合法 default/is defined 分支；
    - 不捏造 replacements=len(values)：回真实 engine/potential_missing/输出路径。"""
    if DocxTemplate is None or jinja2 is None:
        unsupported(
            f"docxtpl engine unavailable in this runtime: {DOCXTPL_IMPORT_ERROR}",
            operation=operation,
            detail={"engine": "docxtpl", "reason": "docxtpl_dependency_missing"},
        )
    try:
        values = json.loads(Path(values_path).read_text(encoding="utf-8"))
    except Exception as exc:
        fail(f"values JSON could not be read: {exc}", operation=operation)
    if not isinstance(values, dict):
        fail("values JSON must be an object", operation=operation)
    dst = Path(output).expanduser().resolve()
    if dst.suffix.lower() != ".docx":
        fail("output must end with .docx", operation=operation)
    dst.parent.mkdir(parents=True, exist_ok=True)
    tmp = dst.parent / (dst.name + ".docxtpl-tmp")
    try:
        env = jinja2.Environment(undefined=jinja2.StrictUndefined, autoescape=True)
        doc = DocxTemplate(str(src))
        doc.render(values, jinja_env=env, autoescape=True)
        doc.save(str(tmp))  # 渲染成功才落临时件（源模板不写回，错误不登记为成功）
        os.replace(tmp, dst)
        # get_undeclared_template_variables 传 context：只列模板有而 values 未给
        # 的变量（potential_missing 供补件提示）；已提供的不再列。
        potential = sorted(doc.get_undeclared_template_variables(jinja_env=env, context=values))
        emit({
            "status": "ok",
            "operation": operation,
            "engine": "docxtpl",
            "output": str(dst),
            "potential_missing": potential,
        })
    except SystemExit:
        raise
    except Exception as exc:
        # StrictUndefined 的未定义变量错误原样具名上抛（带模板上下文），不回空成功。
        fail(str(exc), operation=operation)
    finally:
        try:
            tmp.unlink()
        except FileNotFoundError:
            pass


def cmd_template_fill(args: argparse.Namespace) -> None:
    operation = "template-fill"
    require_docx(operation)
    src = ensure_docx_path(args.input, operation)
    # P02-W01：--engine {auto,legacy,docxtpl}，缺省 auto 按 {{ }} 判 docxtpl，
    # 其余走 legacy（原无 --engine 调用行为兼容）。
    engine = (getattr(args, "engine", None) or "auto").lower()
    if engine not in ("auto", "legacy", "docxtpl"):
        fail(f"engine must be auto/legacy/docxtpl (got {engine})", operation=operation)
    if engine == "auto":
        engine = "docxtpl" if docx_has_jinja_markers(src) else "legacy"
    if engine == "docxtpl":
        cmd_template_fill_docxtpl(src, args.values, args.output, operation)
        return
    dst = copy_for_output(src, args.output, operation, landscape=getattr(args, "landscape", False))
    try:
        values = json.loads(Path(args.values).read_text(encoding="utf-8"))
        if not isinstance(values, dict):
            fail("values JSON must be an object", operation=operation)
        doc = Document(str(dst))
        unresolved: list[str] = []
        total = 0
        for key, value in values.items():
            old = "{{" + str(key) + "}}"
            replaced, spanning = replace_in_container(all_paragraphs(doc), old, str(value))
            total += replaced
            if spanning:
                unresolved.append(str(key))
        if unresolved:
            unsupported(
                "template placeholders cross Word run boundaries; local replacement cannot guarantee layout preservation",
                operation=operation,
                detail={"keys": unresolved[:20]},
            )
        doc.save(str(dst))
        emit({"status": "ok", "operation": operation, "engine": "legacy", "output": str(dst), "replacements": total})
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc), operation=operation)


# ── P02-W06 A0060：法律意见书九节结构闸 + 中文标点归一（legal-reasoning
# legal_opinion.py REQUIRED_SECTIONS/build_formal_legal_opinion/inspect_legal_opinion
# 复制适配）。修原三处：①inspect 仅标题子串 → 顺序位置判定 + 缺节具名；
# ②条目 [:10] 截断 → 全量保留；③normalise 破坏字面引用 → 引用字面保留。──
LEGAL_OPINION_SECTION_TITLES = (
    "一、声明与依据",
    "二、案件基本情况",
    "三、已确认事实",
    "四、争议焦点",
    "五、法律依据",
    "六、法律分析",
    "七、风险提示",
    "八、结论与建议",
    "九、保留事项",
)
CHINESE_NUMERALS = "一二三四五六七八九十"

_OPINION_PROTECTED_RE = re.compile(
    r"https?://[^\s，。；、）】》\"']+"                     # URL
    r"|（?\d{4}[）)]?[^\s，。；、]{0,20}?号"               # 案号（（2023）京01民终123号 / 2023民终123号）
    r"|\d+\.\d+"                                            # 小数
    r"|[A-Za-z0-9][A-Za-z0-9 ._&'/·-]*[A-Za-z0-9%]"        # 英文合同标识/编号串
)
_OPINION_QUOTE_RE = re.compile(r"“[^”]*”|「[^」]*」|『[^』]*』|《[^》]*》")


def _opinion_strip_markdown(value: str) -> str:
    text = value.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(r"^\s{0,3}#{1,6}\s*", "", text, flags=re.MULTILINE)
    text = re.sub(r"^\s*(?:---+|___+|\*\*\*+)\s*$", "", text, flags=re.MULTILINE)
    text = re.sub(r"\[([^\]]+)]\(([^)]+)\)", r"\1", text)
    text = re.sub(r"\*\*([^*]+)\*\*", r"\1", text)
    text = re.sub(r"__([^_]+)__", r"\1", text)
    text = text.replace("```", "").replace("`", "")
    text = re.sub(r"^\s*[-*•·]\s+", "", text, flags=re.MULTILINE)
    return text


def normalize_opinion_narrative(value: object, *, ensure_period: bool = False) -> str:
    """去模型格式残留 + 归一中文标点；引用字面（URL/案号/小数/英文标识/引号内
    文本）先摘出保护，归一只作用模型叙述段，不破坏字面引用。"""
    text = _opinion_strip_markdown(str(value or ""))
    # 建保护区：引用 URL/案号/小数/英文标识/引号段不参与归一。
    placeholders: dict[str, str] = {}
    def _protect(match: re.Match[str]) -> str:
        key = f"\x00{len(placeholders)}\x00"
        placeholders[key] = match.group(0)
        return key
    protected = _OPINION_QUOTE_RE.sub(_protect, text)
    protected = _OPINION_PROTECTED_RE.sub(_protect, protected)
    # 中文标点归一（只作用叙述；保护区已摘出）。
    protected = "".join(
        char for char in protected
        if unicodedata.category(char) != "So" and char not in {"→", "⇒", "◆", "◇", "■", "□"}
    )
    protected = protected.replace("……", "。").replace("......", "。").replace("…", "。")
    protected = re.sub(r"。{2,}", "。", protected)
    protected = re.sub(r"；{2,}", "；", protected)
    protected = re.sub(r"，{2,}", "，", protected)
    protected = re.sub(r"、{2,}", "、", protected)
    protected = re.sub(r"[。；，、]+[。；]", "。", protected)
    protected = re.sub(r"[；，、]+(?=[。！？])", "", protected)
    protected = re.sub(r"[ \t]+", " ", protected)
    protected = re.sub(r" *\n *", "\n", protected)
    protected = re.sub(r"\n{3,}", "\n\n", protected).strip()
    text = protected
    for key, literal in placeholders.items():
        text = text.replace(key, literal)
    if ensure_period and text and text[-1] not in "。！？；：）】》":
        text += "。"
    return text


def _opinion_items(items: Iterable[object], *, empty: str) -> list[str]:
    """条目全量保留（修原 [:10] 截断静默丢项）；空清单给具名缺省。"""
    cleaned = [normalize_opinion_narrative(item, ensure_period=True) for item in items]
    cleaned = [item for item in cleaned if item]
    if not cleaned:
        return [normalize_opinion_narrative(empty, ensure_period=True)]
    return [f"（{CHINESE_NUMERALS[index]}）{item}" if index < 10
            else f"（{index + 1}）{item}" for index, item in enumerate(cleaned)]


def _opinion_analyses(items: list[dict[str, Any]]) -> list[str]:
    rendered: list[str] = []
    for index, item in enumerate(items):
        title = normalize_opinion_narrative(item.get("title") or f"争议焦点{index + 1}")
        body = normalize_opinion_narrative(item.get("analysis"), ensure_period=True)
        rendered.append(f"（{CHINESE_NUMERALS[index] if index < 10 else index + 1}）关于{title}\n{body or '尚待律师补充分析。'}")
    return rendered or ["尚无经律师确认的逐项法律分析。"]


def build_legal_opinion_document(payload: dict[str, Any]) -> dict[str, Any]:
    """九节意见书纯文本构建（build_formal_legal_opinion 语义 + 不截断）。"""
    title = normalize_opinion_narrative(payload.get("case_title")) or "相关法律事项"
    claimant_text = normalize_opinion_narrative(payload.get("claimant")) or "待核实"
    respondent_text = normalize_opinion_narrative(payload.get("respondent")) or "待核实"
    summary = normalize_opinion_narrative(payload.get("case_summary"), ensure_period=True) or "案件基本情况以已确认材料为准。"
    issue_items = []
    for item in payload.get("issues") or []:
        issue_title = normalize_opinion_narrative(item.get("title") or "待核实争点")
        description = normalize_opinion_narrative(item.get("description"), ensure_period=True)
        issue_items.append(f"{issue_title}。{description}" if description else issue_title)

    lines: list[str] = [
        f"关于{title}的法律意见书",
        "",
        "致：委托人",
        "",
        "本意见书根据现有案件材料、已确认事实及已核验法律依据形成，供承办律师审阅、修改并签发。",
        "",
        LEGAL_OPINION_SECTION_TITLES[0],
        "本意见书以系统中已确认的材料版本、事实版本、争议焦点和法律研究结果为基础。对尚未核验的事实、证据及法律来源，不作为确定结论的依据。",
        "",
        LEGAL_OPINION_SECTION_TITLES[1],
        f"委托方或申请人：{claimant_text}。",
        f"相对方或被申请人：{respondent_text}。",
        summary,
        "",
        LEGAL_OPINION_SECTION_TITLES[2],
        *[_item for _item in _opinion_items(payload.get("facts") or [], empty="尚无已确认事实，需由承办律师补充核验。")],
        "",
        LEGAL_OPINION_SECTION_TITLES[3],
        *[_item for _item in _opinion_items(issue_items, empty="争议焦点尚待承办律师确认。")],
        "",
        LEGAL_OPINION_SECTION_TITLES[4],
        *[_item for _item in _opinion_items(payload.get("legal_basis") or [], empty="法律依据以已采用并经核验的法律研究来源为准。")],
        "",
        LEGAL_OPINION_SECTION_TITLES[5],
        *[_item for _item in _opinion_analyses(payload.get("analyses") or [])],
        "",
        LEGAL_OPINION_SECTION_TITLES[6],
        normalize_opinion_narrative(payload.get("risk_summary"), ensure_period=True),
        "",
        LEGAL_OPINION_SECTION_TITLES[7],
        *[_item for _item in _opinion_items(payload.get("recommendations") or [], empty="请结合证据核验结果和最新裁审口径确定后续方案。")],
        "",
        LEGAL_OPINION_SECTION_TITLES[8],
        "本意见书仅针对当前材料所反映的法律事项出具。若案件事实、证据状态、法律规范或裁审口径发生变化，相关结论应当重新评估。",
        "",
        "以上意见，谨供审阅。",
        "",
        "承办律师：待填写",
        "律师事务所：待填写",
        "出具日期：待填写",
    ]
    kept_counts = {
        "facts": len(payload.get("facts") or []),
        "issues": len(issue_items),
        "legal_basis": len(payload.get("legal_basis") or []),
        "analyses": len(payload.get("analyses") or []),
        "recommendations": len(payload.get("recommendations") or []),
    }
    return {"lines": lines, "title": title, "kept_counts": kept_counts}


def inspect_legal_opinion_text(value: str) -> dict[str, Any]:
    """意见书结构闸（inspect_legal_opinion 适配）：九节按文档序判定 + 缺节具名。

    修原缺陷：仅 `title in value` 子串判定 → 现按出现位置校验顺序，缺节逐节
    具名报告；质量分只反映结构/格式检查，不代表法律结论已核验。
    """
    issues: list[str] = []
    markdown_clean = not bool(
        re.search(r"(^|\n)\s*#{1,6}\s|\*\*|__|```|`|(^|\n)\s*[-*•]\s+", value)
    )
    punctuation_clean = not bool(re.search(r"[。！？；：，、]{2,}|\.{2,}", value))
    positions: list[int] = []
    missing_sections: list[str] = []
    for title in LEGAL_OPINION_SECTION_TITLES:
        pos = value.find(title)
        if pos < 0:
            missing_sections.append(title)
        else:
            positions.append(pos)
    sections_ordered = positions == sorted(positions)
    sections_complete = not missing_sections
    placeholders_present = all(label in value for label in ("承办律师：", "律师事务所：", "出具日期："))
    if not markdown_clean:
        issues.append("仍含 Markdown 或项目符号")
    if not punctuation_clean:
        issues.append("存在重复或冲突标点")
    if missing_sections:
        issues.append("正式意见书缺节：" + "、".join(missing_sections))
    elif not sections_ordered:
        issues.append("九节未按一至九顺序出现")
    if not placeholders_present:
        issues.append("缺少签发信息栏")
    score = max(0, 100 - 25 * len(issues))
    return {
        "score": score,
        "issues": issues,
        "quality_note": "质量分只反映结构与格式检查（节序/标点/签发栏），不代表法律结论已核验。",
        "checks": {
            "markdown_clean": markdown_clean,
            "punctuation_clean": punctuation_clean,
            "sections_complete": sections_complete,
            "sections_ordered": sections_ordered,
            "missing_sections": missing_sections,
            "signature_fields_present": placeholders_present,
        },
    }


def cmd_legal_opinion(args: argparse.Namespace) -> None:
    """法律意见书出稿（A0060）：九节 REQUIRED_SECTIONS 顺序、缺节具名、
    标点归一只作用选定文种、引用字面保留、条目不截断。"""
    operation = "legal-opinion"
    require_docx(operation)
    source = Path(args.input).expanduser().resolve()
    if not source.is_file():
        fail(f"file not found: {source}", operation=operation)
    out = Path(args.output).expanduser().resolve()
    if out.suffix.lower() != ".docx":
        fail("output must end with .docx", operation=operation)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        payload = json.loads(source.read_text(encoding="utf-8"))
        if not isinstance(payload, dict):
            fail("opinion JSON must be an object", operation=operation)
        built = build_legal_opinion_document(payload)
        doc = Document()
        doc.core_properties.author = "Juscite"
        doc.core_properties.last_modified_by = "Juscite"
        apply_profile(doc, "legal-opinion", {"page", "styles"})
        lines = built["lines"]
        # 标题行 → Title；九节标题行 → Heading 1；其余 → 正文段落。
        section_title_set = set(LEGAL_OPINION_SECTION_TITLES)
        title_done = False
        for line in lines:
            text = line.strip()
            if not text:
                continue
            if not title_done:
                p = doc.add_paragraph(style="Title")
                add_markdown_runs(p, text)
                title_done = True
            elif text in section_title_set:
                p = doc.add_paragraph(style="Heading 1")
                add_markdown_runs(p, text)
            else:
                add_markdown_runs(doc.add_paragraph(style="Normal"), text)
        apply_profile(doc, "legal-opinion", {"body", "headings"})
        doc.save(str(out))
        ensure_generated_font_table(out)
        reloaded = Document(str(out))
        full_text = "\n".join(p.text for p in reloaded.paragraphs)
        emit({
            "status": "ok",
            "operation": operation,
            "output": str(out),
            "profile": "legal-opinion",
            "kept_counts": built["kept_counts"],
            "quality": inspect_legal_opinion_text(full_text),
            "summary": {"paragraphs": len(reloaded.paragraphs), "tables": len(reloaded.tables)},
        })
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc), operation=operation)


# ── P02-W06 A0421/A0400：页眉页脚真实域（PAGE/NUMPAGES 走 OxmlElement fldChar，
# 不靠静态缓存文本伪称真页数；Word/OnlyOffice 更新域后存版本）────────────────
def _add_field_runs(paragraph: Any, instruction: str, cached: str = "1") -> None:
    """写一条 Word 域（fldChar begin → instrText → separate → 缓存值 → end）。"""
    begin = OxmlElement("w:fldChar")
    begin.set(qn("w:fldCharType"), "begin")
    instr = OxmlElement("w:instrText")
    instr.set(qn("xml:space"), "preserve")
    instr.text = f" {instruction} "
    separate = OxmlElement("w:fldChar")
    separate.set(qn("w:fldCharType"), "separate")
    value_run_text = OxmlElement("w:t")
    value_run_text.text = cached
    end = OxmlElement("w:fldChar")
    end.set(qn("w:fldCharType"), "end")
    run = paragraph.add_run()
    run._r.append(begin)
    run._r.append(instr)
    run._r.append(separate)
    run._r.append(value_run_text)
    run._r.append(end)


def _set_field_run_font(paragraph: Any, east_asia: str, latin: str, size_pt: float) -> None:
    for run in paragraph.runs:
        set_font(run, east_asia, latin, size_pt)


def _enable_update_fields(path: Path) -> None:
    """settings.xml 写 <w:updateFields w:val="true"/>（case-ref legal 模板同语义）：
    打开时刷新域，页码/页数以真实重排结果为准，不用静态缓存值。"""
    staged = path.with_name(f".{path.name}.updatefields-{uuid.uuid4().hex}")
    try:
        with zipfile.ZipFile(path) as source, zipfile.ZipFile(staged, "w") as target:
            for info in source.infolist():
                payload = source.read(info.filename)
                if info.filename == "word/settings.xml":
                    text = payload.decode("utf-8", errors="strict")
                    if "<w:updateFields" not in text:
                        if "<w:compat>" in text:
                            text = text.replace("<w:compat>", '<w:updateFields w:val="true"/><w:compat>', 1)
                        elif "<w:zoom" in text:
                            text = text.replace("<w:zoom", '<w:updateFields w:val="true"/><w:zoom', 1)
                        else:
                            text = text.replace("</w:settings>", '<w:updateFields w:val="true"/></w:settings>', 1)
                    payload = text.encode("utf-8")
                target.writestr(info, payload)
        _replace_staged_with_lock_retry(staged, path)
    finally:
        staged.unlink(missing_ok=True)


def apply_footer_page_numbers(doc: Any, cfg: dict[str, Any]) -> None:
    """奇偶页码（doc-bridge：页码「— 1 —」宋体四号，奇数页靠右、偶数页靠左）。

    走 evenAndOddHeaders + 两个页脚 + PAGE 真实域；未启用奇偶页设置时退化为
    单一居中页脚（工具做不到时如实退化，不假称奇偶分侧）。
    """
    aligns = {"right": WD_ALIGN_PARAGRAPH.RIGHT, "left": WD_ALIGN_PARAGRAPH.LEFT, "center": WD_ALIGN_PARAGRAPH.CENTER}
    odd_align = aligns.get(cfg.get("odd_align", "center"), WD_ALIGN_PARAGRAPH.CENTER)
    even_align = aligns.get(cfg.get("even_align", "center"), WD_ALIGN_PARAGRAPH.CENTER)
    try:
        doc.settings.element.append(OxmlElement("w:evenAndOddHeaders"))
    except Exception:
        pass
    for index, section in enumerate(doc.sections):
        footer = section.footer
        footer.is_linked_to_previous = False
        odd_paragraph = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
        odd_paragraph.text = ""
        odd_paragraph.alignment = odd_align
        text_before, text_after = cfg.get("format", "{page}").split("{page}", 1)
        if text_before:
            odd_paragraph.add_run(text_before)
        _add_field_runs(odd_paragraph, "PAGE")
        if text_after:
            odd_paragraph.add_run(text_after)
        _set_field_run_font(odd_paragraph, cfg.get("east_asia", "宋体"), cfg.get("latin", "Times New Roman"), cfg.get("size", 10.5))
        even_footer = section.even_page_footer
        even_footer.is_linked_to_previous = False
        even_paragraph = even_footer.paragraphs[0] if even_footer.paragraphs else even_footer.add_paragraph()
        even_paragraph.text = ""
        even_paragraph.alignment = even_align
        if text_before:
            even_paragraph.add_run(text_before)
        _add_field_runs(even_paragraph, "PAGE")
        if text_after:
            even_paragraph.add_run(text_after)
        _set_field_run_font(even_paragraph, cfg.get("east_asia", "宋体"), cfg.get("latin", "Times New Roman"), cfg.get("size", 10.5))


def apply_filing_header_footer(doc: Any, header_lines: list[str]) -> None:
    """法院文书页眉页脚（case-ref docx_filing.rs HeaderInputs/parse + render_header_xml
    + render_footer_xml 语义）：页眉居中仿宋_GB2312 9pt、末行下边框；页脚
    「第 PAGE 页 / 共 NUMPAGES 页」居中、PAGE/NUMPAGES 均为真实域。"""
    for index, section in enumerate(doc.sections):
        if header_lines:
            header = section.header
            header.is_linked_to_previous = False
            for line_index, line in enumerate(header_lines):
                paragraph = header.paragraphs[0] if line_index == 0 and header.paragraphs else header.add_paragraph()
                if line_index == 0:
                    paragraph.text = ""
                paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
                paragraph.add_run(line)
                _set_field_run_font(paragraph, "仿宋_GB2312", "Times New Roman", 9.0)
                if line_index + 1 == len(header_lines):
                    ppr = paragraph._p.get_or_add_pPr()
                    border = OxmlElement("w:pBdr")
                    bottom = OxmlElement("w:bottom")
                    bottom.set(qn("w:val"), "single")
                    bottom.set(qn("w:sz"), "6")
                    bottom.set(qn("w:space"), "4")
                    bottom.set(qn("w:color"), "808080")
                    border.append(bottom)
                    ppr.append(border)
        footer = section.footer
        footer.is_linked_to_previous = False
        paragraph = footer.paragraphs[0] if footer.paragraphs else footer.add_paragraph()
        paragraph.text = ""
        paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
        paragraph.add_run("第 ")
        _add_field_runs(paragraph, "PAGE")
        paragraph.add_run(" 页 / 共 ")
        _add_field_runs(paragraph, "NUMPAGES")
        paragraph.add_run(" 页")
        _set_field_run_font(paragraph, "仿宋_GB2312", "Times New Roman", 9.0)


def cmd_case-ref_filing(args: argparse.Namespace) -> None:
    """法院排版新文稿（A0421）：MD → base 忠实结构 + filing 明示叠加。

    filing 叠加语义（docx_filing.rs）：无序列表去圆点（并段为正文）、`---`
    分隔线丢弃、软换行并段（解析器既有行为）；页眉由可信署名数据组装；页脚
    PAGE/NUMPAGES 真实域；只导出新文稿——绝不拿原 DOCX 转 MD 重排覆盖原件。
    """
    operation = "case-ref-filing"
    require_docx(operation)
    md = Path(args.input).expanduser().resolve()
    if not md.is_file():
        fail(f"file not found: {md}", operation=operation)
    out = Path(args.output).expanduser().resolve()
    if out.suffix.lower() != ".docx":
        fail("output must end with .docx", operation=operation)
    out.parent.mkdir(parents=True, exist_ok=True)
    try:
        doc = Document()
        doc.core_properties.author = "Juscite"
        doc.core_properties.last_modified_by = "Juscite"
        apply_profile(doc, "case-ref-filing", {"page", "styles"})
        blocks = parse_markdown_blocks(md.read_text(encoding="utf-8"))
        for block in blocks:
            kind = block["type"]
            if kind == "heading":
                level = int(block["level"])
                p = doc.add_paragraph(style="Title" if level == 1 else f"Heading {min(3, level - 1)}")
                add_markdown_runs(p, block["text"])
            elif kind == "pagebreak":
                p = doc.add_paragraph()
                p.add_run().add_break(WD_BREAK.PAGE)
            elif kind == "bullet":
                # filing 明示叠加：无序列表去圆点，正文段落顶格接排。
                add_markdown_runs(doc.add_paragraph(style="Normal"), block["text"])
            elif kind == "number":
                # 有序列表编号写进文本（原语义），不加 Word 动态编号。
                add_markdown_runs(doc.add_paragraph(style="Normal"), block["text"])
            elif kind == "quote":
                add_markdown_runs(doc.add_paragraph(style="Normal"), block["text"])
            elif kind == "table":
                rows = block["rows"]
                width = max((len(row) for row in rows), default=1)
                table = doc.add_table(rows=len(rows), cols=width)
                table.style = "Table Grid"
                for r_idx, row in enumerate(rows):
                    for c_idx, value in enumerate(row):
                        cell = table.cell(r_idx, c_idx)
                        cell.text = plain_inline_markdown(value)
                        if r_idx == 0:
                            for run in cell.paragraphs[0].runs:
                                run.bold = True
                if rows:
                    header = OxmlElement("w:tblHeader")
                    header.set(qn("w:val"), "true")
                    table.rows[0]._tr.get_or_add_trPr().append(header)
            else:
                add_markdown_runs(doc.add_paragraph(style="Normal"), block["text"])
        apply_profile(doc, "case-ref-filing", {"body", "headings"})
        clean = lambda value: (value or "").strip()  # noqa: E731 - HeaderInputs.lines 同语义
        header_lines: list[str] = []
        law_firm = clean(getattr(args, "law_firm", None))
        if law_firm:
            header_lines.append(law_firm)
        case_line = " · ".join(part for part in (clean(args.case_name), clean(args.case_no)) if part)
        if case_line:
            header_lines.append(case_line)
        elif clean(args.document_title):
            header_lines.append(clean(args.document_title))
        apply_filing_header_footer(doc, header_lines)
        doc.save(str(out))
        ensure_generated_font_table(out)
        _enable_update_fields(out)
        reloaded = Document(str(out))
        emit({
            "status": "ok",
            "operation": operation,
            "output": str(out),
            "profile": "case-ref-filing",
            "header_lines": header_lines,
            "fonts": {
                "title": "方正小标宋简体",
                "headings": "黑体",
                "body_east_asia": "仿宋_GB2312",
                "body_latin": "Times New Roman",
                "note": PROFILES["case-ref-filing"]["font_note"],
            },
            "fields": {"footer": ["PAGE", "NUMPAGES"], "update_fields_on_open": True},
            "summary": {"paragraphs": len(reloaded.paragraphs), "tables": len(reloaded.tables)},
            "audit": audit_profile(reloaded, "case-ref-filing"),
        })
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc), operation=operation)


# ── P02-W06 A0992：格式检查 + 归一化副本 + 零改动断言（doc-worker documentFormat
# 九文件等价规则就近移植；原件为 upstream/doc-worker/main/services/documentFormat/
# *.shared.js，档位数值 1:1，不自创数值）。语义边界：文本零改动断言只覆盖
# word/document.xml 可见文本（w:t 文档序拼接）；域更新/分页/全 XML 保真不在
# 断言范围，未跑的如实 not_run。──
FORMAT_PROFILE_IDS = ("litigation", "report", "contract", "evidence", "academic", "govdoc")
MARGIN_TOLERANCE_CM = 0.65
SIZE_TOLERANCE_PT = 1.6
TABLE_MIN_FONT_PT = 10.5
FOOTNOTE_MIN_FONT_PT = 9
SERIF_CJK = ("宋体", "simsun", "songti sc", "songti sc regular", "noto serif cjk sc", "source han serif sc")
SERIF_LATIN = ("times new roman", "times", "liberation serif")
HEI_CJK = ("黑体", "simhei", "microsoft yahei", "noto sans cjk sc")
KAI_CJK = ("楷体_gb2312", "楷体", "kaiti", "kaiti sc")
FANGSONG_CJK = ("仿宋_gb2312", "仿宋", "fangsong")
XIAOBIAOSONG_CJK = ("方正小标宋简体", "小标宋", "华文中宋")
WHITELIST_AUDIT_PROFILES = frozenset({"litigation", "professional", "contract", "academic"})
A4_TOLERANCE_CM = 0.2
EMPTY_PARAGRAPH_MIN = 8
EMPTY_PARAGRAPH_RATIO = 0.08
FORMAT_FAKE_NUMBERING_RE = re.compile(r"^\s*(?:[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\d+[.、]|[-•●○])")
FORMAT_SPACE_ALIGNMENT_RE = re.compile(r"[ \u3000]{3,}")
FORMAT_LINE_SPACING_TOLERANCE = 0.2
FORMAT_INDENT_TOLERANCE_CHARS = 0.5
TWIP_PER_INDENT_CHAR = 240
FORMAT_COMPLEX_FIELD_RE = re.compile(r"\b(REF|HYPERLINK|MERGEFIELD|IF)\b")
FORMAT_SOFT_CODES = frozenset({"profile-margins", "profile-body-size"})
REQUIRED_PARTS = ("[Content_Types].xml", "word/document.xml", "word/styles.xml")
W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"

_FORMAT_A4 = {"width_twip": 11906, "height_twip": 16838}
_FORMAT_BASE_MARGINS = {"top_cm": 2.54, "bottom_cm": 2.54, "left_cm": 3.18, "right_cm": 3.18}
_FORMAT_BASE_BODY_FONT = {"east_asia": "宋体", "latin": "Times New Roman"}

FORMAT_PROFILES: dict[str, dict[str, Any]] = {
    "litigation": {
        "id": "litigation", "display_name": "诉讼文书档",
        "audit_profile": "litigation",
        "margins": dict(_FORMAT_BASE_MARGINS),
        "body_font": dict(_FORMAT_BASE_BODY_FONT),
        "body_size_pt": 12.0,
        "line_spacing": {"mode": "multiple", "multiple": 1.5},
        "first_line_indent_chars": 2.0,
        "table": {"structured_required": False},
    },
    "report": {
        "id": "report", "display_name": "报告与意见书档",
        "audit_profile": "professional",
        "margins": dict(_FORMAT_BASE_MARGINS),
        "body_font": dict(_FORMAT_BASE_BODY_FONT),
        "body_size_pt": 12.0,
        "line_spacing": {"mode": "multiple", "multiple": 1.5},
        "first_line_indent_chars": 2.0,
        "table": {"structured_required": False},
    },
    "contract": {
        "id": "contract", "display_name": "合同档",
        "audit_profile": "contract",
        "margins": {"top_cm": 2.5, "bottom_cm": 2.5, "left_cm": 2.75, "right_cm": 2.75},
        "body_font": dict(_FORMAT_BASE_BODY_FONT),
        "body_size_pt": 12.0,
        "line_spacing": {"mode": "multiple", "multiple": {"min": 1.35, "max": 1.5, "preferred": 1.5}},
        "first_line_indent_chars": None,
        "table": {"structured_required": False},
    },
    "evidence": {
        "id": "evidence", "display_name": "证据目录档",
        "audit_profile": "evidence",
        "margins": dict(_FORMAT_BASE_MARGINS),
        "body_font": dict(_FORMAT_BASE_BODY_FONT),
        "body_size_pt": 10.5,
        "line_spacing": {"mode": "multiple", "multiple": 1.5},
        "first_line_indent_chars": 2.0,
        "table": {"structured_required": True},
    },
    "academic": {
        "id": "academic", "display_name": "学术档",
        "audit_profile": "academic",
        "margins": dict(_FORMAT_BASE_MARGINS),
        "body_font": dict(_FORMAT_BASE_BODY_FONT),
        "body_size_pt": 10.5,
        "line_spacing": {"mode": "multiple", "multiple": 1.5},
        "first_line_indent_chars": 2.0,
        "table": {"structured_required": False},
    },
    "govdoc": {
        "id": "govdoc", "display_name": "党政机关公文档（GB/T 9704）",
        "audit_profile": "govdoc",
        "margins": {"top_cm": 3.7, "bottom_cm": 3.5, "left_cm": 2.8, "right_cm": 2.6},
        "body_font": {"east_asia": "仿宋_GB2312", "latin": "Times New Roman"},
        "body_size_pt": 16.0,
        "line_spacing": {"mode": "fixed", "fixed_pt": 28.0},
        "first_line_indent_chars": 2.0,
        "table": {"structured_required": False},
    },
}
FORMAT_AUDIT_PROFILE_MAP = {pid: FORMAT_PROFILES[pid]["audit_profile"] for pid in FORMAT_PROFILE_IDS}

_RPR_ORDER = (
    "w:rStyle", "w:rFonts", "w:b", "w:bCs", "w:i", "w:iCs", "w:caps", "w:smallCaps", "w:strike",
    "w:dstrike", "w:outline", "w:shadow", "w:emboss", "w:imprint", "w:noProof", "w:snapToGrid",
    "w:vanish", "w:webHidden", "w:color", "w:spacing", "w:w", "w:kern", "w:position", "w:sz",
    "w:szCs", "w:highlight", "w:u", "w:effect", "w:bdr", "w:shd", "w:fitText", "w:vertAlign",
    "w:rtl", "w:cs", "w:em", "w:lang", "w:eastAsianLayout", "w:specVanish", "w:oMath",
)
_PPR_ORDER = (
    "w:pStyle", "w:keepNext", "w:keepLines", "w:pageBreakBefore", "w:framePr", "w:widowControl",
    "w:numPr", "w:suppressLineNumbers", "w:pBdr", "w:shd", "w:tabs", "w:suppressAutoHyphens",
    "w:kinsoku", "w:wordWrap", "w:overflowPunct", "w:topLinePunct", "w:autoSpaceDE", "w:autoSpaceDN",
    "w:bidi", "w:adjustRightInd", "w:snapToGrid", "w:spacing", "w:ind", "w:contextualSpacing",
    "w:mirrorIndents", "w:suppressOverlap", "w:jc", "w:textDirection", "w:textAlignment",
    "w:textboxTightWrap", "w:outlineLvl", "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange",
)


def _w(tag: str) -> str:
    return f"{{{W_NS}}}{tag}"


def _require_lxml(operation: str) -> Any:
    try:
        from lxml import etree
    except Exception as exc:
        unsupported(f"lxml unavailable: {exc}", operation=operation)
        raise  # unreachable; unsupported emits
    return etree


def _parse_xml_bytes(payload: bytes) -> Any:
    from lxml import etree as _etree
    try:
        return _etree.fromstring(payload)
    except Exception:
        return None


def _serialize_xml_root(root: Any) -> bytes:
    from lxml import etree as _etree
    return _etree.tostring(root, xml_declaration=True, encoding="UTF-8", standalone=True)


def _direct(el: Any, tag_local: str) -> list[Any]:
    tag = _w(tag_local)
    return [child for child in el if child.tag == tag]


def _first(el: Any, tag_local: str) -> Any:
    if el is None:
        return None
    found = _direct(el, tag_local)
    return found[0] if found else None


def _descendants(el: Any, tag_local: str) -> list[Any]:
    return list(el.iter(_w(tag_local)))


def _qval(el: Any, attr_local: str) -> str | None:
    if el is None:
        return None
    value = el.get(_w(attr_local))
    return None if value is None or value == "" else value


def _text_of(el: Any) -> str:
    return "".join(node.text or "" for node in el.iter(_w("t")))


def _format_is_heading_style(p_style: str | None) -> bool:
    return bool(p_style) and (p_style.startswith("Heading") or p_style == "Title")


def _cm_from_twip(twip: float) -> float:
    return round(twip / (1440 / 2.54), 2)


def _to_number(value: str | None) -> float | None:
    if value is None:
        return None
    try:
        return float(value)
    except ValueError:
        return None


def _extract_run_props(rpr: Any) -> dict[str, float | str | None]:
    fonts = _first(rpr, "rFonts") if rpr is not None else None
    half = _to_number(_qval(_first(rpr, "sz") if rpr is not None else None, "val"))
    return {
        "east_asia": _qval(fonts, "eastAsia") if fonts is not None else None,
        "ascii": (_qval(fonts, "ascii") if fonts is not None else None) or (_qval(fonts, "hAnsi") if fonts is not None else None),
        "size_pt": half / 2 if half is not None else None,
    }


def _find_normal_style(styles_root: Any) -> Any:
    if styles_root is None:
        return None
    for style in _direct(styles_root, "style"):
        if style.get(_w("type")) != "paragraph":
            continue
        style_id = (style.get(_w("styleId")) or "").lower()
        name_node = _first(style, "name")
        name = (_qval(name_node, "val") or "").lower() if name_node is not None else ""
        if style_id == "normal" or name in ("normal", "正文"):
            return style
    return None


def _resolve_baseline(styles_root: Any) -> dict[str, Any]:
    empty = {"east_asia": None, "ascii": None, "size_pt": None}
    if styles_root is None:
        return {"defaults": dict(empty), "normal": dict(empty), "effective": dict(empty), "has_rpr_default": False}
    doc_defaults = _first(styles_root, "docDefaults")
    rpr_default = _first(_first(doc_defaults, "rPrDefault"), "rPr") if doc_defaults is not None else None
    defaults = _extract_run_props(rpr_default)
    normal_style = _find_normal_style(styles_root)
    normal = _extract_run_props(_first(normal_style, "rPr") if normal_style is not None else None)
    return {
        "defaults": defaults,
        "normal": normal,
        "effective": {
            "east_asia": normal["east_asia"] if normal["east_asia"] is not None else defaults["east_asia"],
            "ascii": normal["ascii"] if normal["ascii"] is not None else defaults["ascii"],
            "size_pt": normal["size_pt"] if normal["size_pt"] is not None else defaults["size_pt"],
        },
        "has_rpr_default": rpr_default is not None,
    }


def _describe_line_spacing_rule(rule: dict[str, Any]) -> str:
    if rule["mode"] == "fixed":
        return f"固定 {rule['fixed_pt']}pt"
    multiple = rule["multiple"]
    if isinstance(multiple, (int, float)):
        return f"{multiple} 倍"
    return f"{multiple['min']}–{multiple['max']} 倍"


def _check_line_spacing_deviation(rule: dict[str, Any], ppr: Any) -> dict[str, str] | None:
    spacing = _first(ppr, "spacing") if ppr is not None else None
    line = _to_number(_qval(spacing, "line")) if spacing is not None else None
    if line is None or line <= 0:
        return None
    line_rule = (_qval(spacing, "lineRule") if spacing is not None else None) or "auto"
    is_fixed_shape = line_rule in ("exact", "atLeast")
    expected = _describe_line_spacing_rule(rule)
    if rule["mode"] == "fixed":
        fixed_pt = rule["fixed_pt"]
        if is_fixed_shape:
            pt = line / 20
            return (
                None
                if abs(pt - fixed_pt) <= fixed_pt * FORMAT_LINE_SPACING_TOLERANCE
                else {"current": f"固定 {round(pt, 2)}pt", "expected": expected}
            )
        return {"current": f"{round(line / 240, 2)} 倍", "expected": expected}
    if is_fixed_shape:
        return {"current": f"固定 {round(line / 20, 2)}pt", "expected": expected}
    multiple = line / 240
    bounds_spec = rule["multiple"]
    if isinstance(bounds_spec, (int, float)):
        bounds = (bounds_spec * (1 - FORMAT_LINE_SPACING_TOLERANCE), bounds_spec * (1 + FORMAT_LINE_SPACING_TOLERANCE))
    else:
        bounds = (bounds_spec["min"], bounds_spec["max"])
    return (
        None
        if bounds[0] <= multiple <= bounds[1]
        else {"current": f"{round(multiple, 2)} 倍", "expected": expected}
    )


def _check_indent_deviation(expected_chars: float | None, ppr: Any) -> dict[str, str] | None:
    if expected_chars is None:
        return None
    ind = _first(ppr, "ind") if ppr is not None else None
    if ind is None:
        return None
    expected = f"{expected_chars} 字符"
    first_line_chars = _to_number(_qval(ind, "firstLineChars"))
    if first_line_chars is not None:
        chars = first_line_chars / 100
        return (
            None
            if abs(chars - expected_chars) <= FORMAT_INDENT_TOLERANCE_CHARS
            else {"current": f"{round(chars, 2)} 字符", "expected": expected}
        )
    first_line = _to_number(_qval(ind, "firstLine"))
    if first_line is None:
        return None
    chars = first_line / TWIP_PER_INDENT_CHAR
    return (
        None
        if abs(chars - expected_chars) <= FORMAT_INDENT_TOLERANCE_CHARS
        else {"current": f"{round(chars, 2)} 字符", "expected": expected}
    )


def _is_fake_indent_paragraph(text: str, ppr: Any) -> bool:
    if not re.match(r"^[ \u3000]{2,}", text):
        return False
    ind = _first(ppr, "ind") if ppr is not None else None
    if ind is None:
        return True
    return _qval(ind, "firstLine") is None and _qval(ind, "firstLineChars") is None


def _collect_body_paragraph_stats(body: Any, rule_set: dict[str, Any]) -> dict[str, Any]:
    stats: dict[str, Any] = {
        "total": 0,
        "style_usage": Counter(),
        "space_alignment_count": 0,
        "fake_numbering_count": 0,
        "empty_paragraph_count": 0,
        "fake_indent_count": 0,
        "trailing_space_count": 0,
        "line_spacing_deviations": [],
        "indent_deviations": [],
    }
    for index, paragraph in enumerate(_direct(body, "p")):
        text = _text_of(paragraph)
        ppr = _first(paragraph, "pPr")
        style_node = _first(ppr, "pStyle") if ppr is not None else None
        p_style = _qval(style_node, "val") if style_node is not None else None
        stats["total"] += 1
        stats["style_usage"][(p_style or "(none)")] += 1
        if FORMAT_SPACE_ALIGNMENT_RE.search(text):
            stats["space_alignment_count"] += 1
        has_num_pr = _first(ppr, "numPr") is not None if ppr is not None else False
        if not _format_is_heading_style(p_style) and FORMAT_FAKE_NUMBERING_RE.match(text) and not has_num_pr:
            stats["fake_numbering_count"] += 1
        if not text and not _descendants(paragraph, "drawing"):
            stats["empty_paragraph_count"] += 1
        if not _format_is_heading_style(p_style) and _is_fake_indent_paragraph(text, ppr):
            stats["fake_indent_count"] += 1
        if text.strip() and re.search(r"[ \u3000]$", text):
            stats["trailing_space_count"] += 1
        if _format_is_heading_style(p_style):
            continue
        spacing_deviation = _check_line_spacing_deviation(rule_set["line_spacing"], ppr)
        if spacing_deviation:
            stats["line_spacing_deviations"].append({**spacing_deviation, "index": index + 1})
        indent_deviation = _check_indent_deviation(rule_set["first_line_indent_chars"], ppr)
        if indent_deviation:
            stats["indent_deviations"].append({**indent_deviation, "index": index + 1})
    return stats


def _push_finding(findings: list[dict[str, Any]], severity: str, code: str, message: str, location: str = "") -> None:
    finding = {"severity": severity, "code": code, "message": message, "location": location}
    if code in FORMAT_SOFT_CODES:
        finding["soft"] = True
    findings.append(finding)


def _audit_format_sections(document_root: Any, profile_id: str, findings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    sections_out: list[dict[str, Any]] = []
    sect_prs = _descendants(document_root, "sectPr")
    if not sect_prs:
        _push_finding(findings, "error", "missing-section", "文档没有可识别的节属性。")
        return sections_out
    margins_rule = FORMAT_PROFILES[profile_id]["margins"]
    expected = [margins_rule["top_cm"], margins_rule["bottom_cm"], margins_rule["left_cm"], margins_rule["right_cm"]]
    for idx, sect in enumerate(sect_prs):
        index = idx + 1
        location = f"word/document.xml · 第 {index} 节"
        page = _first(sect, "pgSz")
        margins = _first(sect, "pgMar")
        width_twip = _to_number(_qval(page, "w") if page is not None else None)
        height_twip = _to_number(_qval(page, "h") if page is not None else None)
        width = None if width_twip is None else _cm_from_twip(width_twip)
        height = None if height_twip is None else _cm_from_twip(height_twip)
        quad = [
            _to_number(_qval(margins, side) if margins is not None else None)
            for side in ("top", "bottom", "left", "right")
        ]
        margins_cm = None if any(v is None for v in quad) else [_cm_from_twip(v) for v in quad]  # type: ignore[arg-type]
        sections_out.append({
            "index": index,
            "page_width_cm": width,
            "page_height_cm": height,
            "margins_cm": margins_cm,
        })
        if width is None or height is None:
            _push_finding(findings, "error", "missing-page-size", "节未显式设置纸张尺寸。", location)
        else:
            dims = sorted([round(width, 1), round(height, 1)])
            is_a4 = abs(dims[0] - 21.0) <= A4_TOLERANCE_CM and abs(dims[1] - 29.7) <= A4_TOLERANCE_CM
            if not is_a4:
                _push_finding(findings, "warning", "non-a4",
                              f"纸张尺寸为 {width} × {height} cm，不是 A4 → A4（21.0 × 29.7 cm）", location)
        if margins_cm is None:
            _push_finding(findings, "error", "missing-margins", "节未完整显式设置四周页边距。", location)
        else:
            actual = [margins_cm[0], margins_cm[1], margins_cm[2], margins_cm[3]]
            if any(abs(actual[i] - expected[i]) > MARGIN_TOLERANCE_CM for i in range(4)):
                _push_finding(findings, "warning", "profile-margins",
                              f"页边距 上 {actual[0]} / 下 {actual[1]} / 左 {actual[2]} / 右 {actual[3]} cm → "
                              f"上 {expected[0]} / 下 {expected[1]} / 左 {expected[2]} / 右 {expected[3]} cm", location)
    return sections_out


def _audit_format_styles(styles_root: Any, profile_id: str, findings: list[dict[str, Any]]) -> dict[str, Any]:
    baseline = _resolve_baseline(styles_root)
    if styles_root is None:
        _push_finding(findings, "error", "missing-styles", "缺少 styles.xml。")
        return baseline
    if not baseline["has_rpr_default"] and baseline["normal"]["east_asia"] is None \
            and baseline["normal"]["ascii"] is None and baseline["normal"]["size_pt"] is None:
        _push_finding(findings, "warning", "missing-normal-style", "未识别到正文/Normal 样式基线。")
        return baseline
    rule_set = FORMAT_PROFILES[profile_id]
    audit_profile = FORMAT_AUDIT_PROFILE_MAP[profile_id]
    cjk = (baseline["effective"]["east_asia"] or "").strip()
    latin = (baseline["effective"]["ascii"] or "").strip()
    if not cjk:
        _push_finding(findings, "warning", "missing-cjk-font", "正文样式未显式设置东亚字体。")
    elif cjk.lower() not in SERIF_CJK and audit_profile in WHITELIST_AUDIT_PROFILES:
        _push_finding(findings, "warning", "unexpected-cjk-font",
                      f"正文东亚字体 {cjk} → {rule_set['body_font']['east_asia']}（白名单内）")
    if not latin:
        _push_finding(findings, "warning", "missing-latin-font", "正文样式未显式设置西文字体。")
    elif latin.lower() not in SERIF_LATIN and audit_profile in WHITELIST_AUDIT_PROFILES:
        _push_finding(findings, "warning", "unexpected-latin-font",
                      f"正文西文字体 {latin} → {rule_set['body_font']['latin']}（白名单内）")
    size = baseline["effective"]["size_pt"]
    if size is None:
        _push_finding(findings, "warning", "missing-body-size", "正文样式未显式设置字号。")
    elif abs(size - rule_set["body_size_pt"]) > SIZE_TOLERANCE_PT:
        _push_finding(findings, "warning", "profile-body-size",
                      f"正文字号 {round(size, 2)}pt → {rule_set['body_size_pt']}pt")
    heading_count = 0
    missing_outline = 0
    for style in _direct(styles_root, "style"):
        if style.get(_w("type")) != "paragraph":
            continue
        style_id = style.get(_w("styleId")) or ""
        name_node = _first(style, "name")
        name = _qval(name_node, "val") or "" if name_node is not None else ""
        if re.search(r"(heading|标题)\s*[1-9一二三四五六七八九]", f"{style_id} {name}", re.IGNORECASE):
            heading_count += 1
            ppr = _first(style, "pPr")
            if _first(ppr, "outlineLvl") is None:
                missing_outline += 1
    if heading_count > 0 and missing_outline > 0:
        _push_finding(findings, "warning", "heading-outline",
                      f"{missing_outline}/{heading_count} 个标题样式没有显式大纲级别 → 补充 w:outlineLvl（目录和导航可能失效）")
    return baseline


def _audit_format_tables(document_root: Any, profile_id: str, findings: list[dict[str, Any]]) -> list[dict[str, Any]]:
    tables = _descendants(document_root, "tbl")
    rule_set = FORMAT_PROFILES[profile_id]
    if rule_set["table"]["structured_required"] and not tables:
        _push_finding(findings, "error", "table-required", f"{rule_set['display_name']}要求至少包含一个结构化表格。")
    infos: list[dict[str, Any]] = []
    missing_grid = 0
    missing_width = 0
    missing_header = 0
    exact_rows = 0
    for idx, table in enumerate(tables):
        grid = _first(table, "tblGrid")
        grid_cols = len(_direct(grid, "gridCol")) if grid is not None else 0
        rows = _direct(table, "tr")
        first_row = rows[0] if rows else None
        first_row_cells = len(_direct(first_row, "tc")) if first_row is not None else 0
        has_grid = grid is not None and (first_row_cells == 0 or grid_cols == first_row_cells)
        if not has_grid:
            missing_grid += 1
        tbl_pr = _first(table, "tblPr")
        tbl_w = _first(tbl_pr, "tblW") if tbl_pr is not None else None
        width_val = _qval(tbl_w, "w") if tbl_w is not None else None
        full_width = tbl_w is not None and _qval(tbl_w, "type") == "pct" and width_val in ("100%", "5000")
        if not full_width:
            missing_width += 1
        repeat_header = False
        if rows:
            header_row = rows[0]
            tr_pr = _first(header_row, "trPr")
            repeat_header = _first(tr_pr, "tblHeader") is not None if tr_pr is not None else False
            if not repeat_header:
                missing_header += 1
        fixed_row_height = False
        for row in rows:
            tr_pr = _first(row, "trPr")
            height = _first(tr_pr, "trHeight") if tr_pr is not None else None
            if height is not None and _qval(height, "hRule") == "exact":
                exact_rows += 1
                fixed_row_height = True
        infos.append({"index": idx + 1, "has_grid": has_grid, "full_width": full_width,
                      "repeat_header": repeat_header, "fixed_row_height": fixed_row_height})
    if missing_grid > 0:
        _push_finding(findings, "warning", "table-grid",
                      f"{missing_grid} 个表格缺少显式 tblGrid 或网格列不一致 → 显式 tblGrid 且列数一致")
    if missing_width > 0:
        _push_finding(findings, "warning", "table-width", f"{missing_width} 个表格缺少显式表宽 → w:tblW pct 100%")
    if missing_header > 0 and tables:
        _push_finding(findings, "warning", "repeat-header", f"{missing_header} 个表格首行未设置重复表头 → w:tblHeader")
    if exact_rows > 0:
        _push_finding(findings, "warning", "exact-row-height", f"{exact_rows} 行使用固定行高，可能截断文字 → 自动行高")
    return infos


def audit_docx_format(path: Path, profile_id: str, parts_map: dict[str, bytes] | None = None) -> dict[str, Any]:
    """只读格式检查（inspectDocxBuffer 等价移植）：损坏返回 invalid-docx 报告不抛。"""
    findings: list[dict[str, Any]] = []
    empty_baseline = {"default_font_east_asia": None, "default_font_latin": None,
                      "normal_font_east_asia": None, "normal_font_latin": None, "body_size_pt": None}
    empty_cleanup = {"fake_indent": 0, "trailing_space": 0, "empty_paragraph": 0, "fake_numbering": 0}
    empty_paragraphs = {"total": 0, "style_usage": [], "fake_indent_count": 0, "trailing_space_count": 0,
                        "empty_paragraph_count": 0, "fake_numbering_count": 0, "space_alignment_count": 0}

    def summarize(items: list[dict[str, Any]]) -> dict[str, Any]:
        error = sum(1 for f in items if f["severity"] == "error")
        warning = sum(1 for f in items if f["severity"] == "warning")
        info = sum(1 for f in items if f["severity"] == "info")
        return {"error": error, "warning": warning, "info": info, "compliant": error == 0 and warning == 0}

    if parts_map is None:
        try:
            with zipfile.ZipFile(path) as zf:
                parts_map = {name: zf.read(name) for name in zf.namelist()}
        except zipfile.BadZipFile as exc:
            return {
                "baseline": dict(empty_baseline), "sections": [], "paragraphs": dict(empty_paragraphs),
                "tables": [], "cleanup_preview": dict(empty_cleanup),
                "findings": [{"severity": "error", "code": "invalid-docx",
                              "message": f"无法打开 DOCX：{exc}", "location": ""}],
                "summary": {"error": 1, "warning": 0, "info": 0, "compliant": False},
            }
    assert parts_map is not None
    names = set(parts_map)
    missing_required = [name for name in REQUIRED_PARTS if name not in names]
    for missing in missing_required:
        if missing == "word/styles.xml":
            continue
        _push_finding(findings, "error", "missing-part", f"缺少 OOXML 部件：{missing}")
    if missing_required:
        _push_finding(findings, "error", "invalid-docx",
                      f"结构不完整：缺少必需部件 {'、'.join(missing_required)}", "")
    document_root = _parse_xml_bytes(parts_map["word/document.xml"]) if "word/document.xml" in parts_map else None
    styles_root = _parse_xml_bytes(parts_map["word/styles.xml"]) if "word/styles.xml" in parts_map else None
    baseline = dict(empty_baseline)
    sections: list[dict[str, Any]] = []
    tables: list[dict[str, Any]] = []
    paragraphs = dict(empty_paragraphs)
    cleanup_preview = dict(empty_cleanup)
    body = None
    if document_root is None or _first(document_root, "body") is None:
        _push_finding(findings, "error", "missing-document", "无法解析 word/document.xml。")
    else:
        body = _first(document_root, "body")
        rule_set = FORMAT_PROFILES[profile_id]
        sections = _audit_format_sections(document_root, profile_id, findings)
        style_baseline = _audit_format_styles(styles_root, profile_id, findings)
        baseline = {
            "default_font_east_asia": style_baseline["defaults"]["east_asia"],
            "default_font_latin": style_baseline["defaults"]["ascii"],
            "normal_font_east_asia": style_baseline["normal"]["east_asia"],
            "normal_font_latin": style_baseline["normal"]["ascii"],
            "body_size_pt": style_baseline["effective"]["size_pt"],
        }
        tables = _audit_format_tables(document_root, profile_id, findings)
        stats = _collect_body_paragraph_stats(body, rule_set)
        cleanup_preview = {
            "fake_indent": stats["fake_indent_count"],
            "trailing_space": stats["trailing_space_count"],
            "empty_paragraph": stats["empty_paragraph_count"],
            "fake_numbering": stats["fake_numbering_count"],
        }
        usage = [
            {"style_id": style_id, "count": count}
            for style_id, count in sorted(stats["style_usage"].items(), key=lambda kv: (-kv[1], kv[0]))
        ]
        paragraphs = {
            "total": stats["total"], "style_usage": usage,
            "fake_indent_count": stats["fake_indent_count"],
            "trailing_space_count": stats["trailing_space_count"],
            "empty_paragraph_count": stats["empty_paragraph_count"],
            "fake_numbering_count": stats["fake_numbering_count"],
            "space_alignment_count": stats["space_alignment_count"],
        }
        if stats["space_alignment_count"] > 0:
            _push_finding(findings, "info", "space-alignment",
                          f"{stats['space_alignment_count']} 个正文段落疑似用连续空格对齐。")
        if stats["fake_numbering_count"] > 0:
            _push_finding(findings, "info", "fake-numbering",
                          f"{stats['fake_numbering_count']} 个段落疑似手打编号或项目符号。")
        threshold = max(EMPTY_PARAGRAPH_MIN, int(stats["total"] * EMPTY_PARAGRAPH_RATIO))
        if stats["empty_paragraph_count"] > threshold:
            _push_finding(findings, "warning", "empty-paragraphs",
                          f"正文有 {stats['empty_paragraph_count']} 个空段落，疑似空段推版 → 删除多余空段")
        for deviation in stats["line_spacing_deviations"]:
            _push_finding(findings, "warning", "profile-line-spacing",
                          f"第 {deviation['index']} 段行距 {deviation['current']} → {deviation['expected']}",
                          f"word/document.xml · 第 {deviation['index']} 段")
        for deviation in stats["indent_deviations"]:
            _push_finding(findings, "warning", "profile-indent",
                          f"第 {deviation['index']} 段首行缩进 {deviation['current']} → {deviation['expected']}",
                          f"word/document.xml · 第 {deviation['index']} 段")
        instructions = " ".join(node.text or "" for node in _descendants(document_root, "instrText"))
        if re.search(r"\bTOC\b", instructions, re.IGNORECASE):
            _push_finding(findings, "info", "toc-field", "检测到自动目录字段。")
        if re.search(r"\bPAGE\b", instructions, re.IGNORECASE):
            _push_finding(findings, "info", "page-field", "检测到页码字段。")
        complex_fields = FORMAT_COMPLEX_FIELD_RE.findall(instructions)
        if complex_fields:
            _push_finding(findings, "info", "field-complex",
                          f"检测到复杂域（{'/'.join(sorted(set(complex_fields)))}）；按规范排版不处理。")
        if _descendants(document_root, "hidden") or _descendants(document_root, "vanish"):
            _push_finding(findings, "warning", "hidden-text", "文档包含隐藏文字。")
        if _descendants(document_root, "ins") or _descendants(document_root, "del"):
            _push_finding(findings, "warning", "tracked-changes", "文档包含修订记录；交付前确认保留或清理策略。")
        if _descendants(document_root, "object") or _descendants(document_root, "oMath"):
            _push_finding(findings, "info", "embedded-object", "检测到嵌入对象（OLE 对象或公式）；按规范排版不处理。")
    if "word/comments.xml" in parts_map:
        comments_root = _parse_xml_bytes(parts_map["word/comments.xml"])
        comment_count = len(_descendants(comments_root, "comment")) if comments_root is not None else 0
        if comment_count > 0:
            _push_finding(findings, "warning", "comments", f"文档包含 {comment_count} 条批注。")
    if "docProps/core.xml" in parts_map:
        core_text = parts_map["docProps/core.xml"].decode("utf-8", errors="ignore")
        tag_text = lambda tag: (re.search(rf"<(?:\w+:)?{tag}[^>]*>([\s\S]*?)</(?:\w+:)?{tag}>", core_text) or [None, None])[1]  # noqa: E731
        creator = (tag_text("creator") or "").strip()
        last_by = (tag_text("lastModifiedBy") or "").strip()
        if creator or last_by:
            _push_finding(findings, "info", "metadata", "文档包含作者/最后修改者元数据；对外交付时检查是否需要清理。")
    return {
        "baseline": baseline, "sections": sections, "paragraphs": paragraphs, "tables": tables,
        "cleanup_preview": cleanup_preview, "findings": findings, "summary": summarize(findings),
    }


def cmd_format_audit(args: argparse.Namespace) -> None:
    operation = "format-audit"
    if args.format_profile not in FORMAT_PROFILES:
        fail(f"unknown format profile: {args.format_profile} (valid: {', '.join(FORMAT_PROFILE_IDS)})",
             operation=operation)
    src = Path(args.input).expanduser().resolve()
    if not src.is_file():
        fail(f"file not found: {src}", operation=operation)
    if src.suffix.lower() != ".docx":
        unsupported(f"only .docx is handled locally (got {src.suffix or 'no extension'})", operation=operation)
    report = audit_docx_format(src, args.format_profile)
    emit({"status": "ok", "operation": operation, "input": str(src), "format_profile": args.format_profile,
          "report": report})


# ── A0992 归一化副本：六步引擎（docxNormalize + docxPseudoClean + docxZeroChange
# 等价移植）；写盘前零改动断言，失败拒不产半个文件。──
def _insert_in_order(parent: Any, child: Any, order: tuple[str, ...]) -> None:
    child_idx = order.index("w:" + child.tag.split("}")[-1]) if f"w:{child.tag.split('}')[-1]}" in order else -1
    for node in parent:
        node_idx = order.index("w:" + node.tag.split("}")[-1]) if f"w:{node.tag.split('}')[-1]}" in order else -1
        if child_idx != -1 and node_idx != -1 and node_idx > child_idx:
            node.addprevious(child)
            return
    parent.append(child)


def _ensure_ppr(paragraph: Any) -> Any:
    existing = _first(paragraph, "pPr")
    if existing is not None:
        return existing
    from lxml import etree as _etree
    ppr = _etree.SubElement(paragraph, _w("pPr"))
    paragraph.insert(0, ppr)
    return ppr


def _ensure_rpr(run: Any) -> Any:
    existing = _first(run, "rPr")
    if existing is not None:
        return existing
    from lxml import etree as _etree
    rpr = _etree.SubElement(run, _w("rPr"))
    run.insert(0, rpr)
    return rpr


def _resolve_format_spacing(rule: dict[str, Any]) -> dict[str, Any]:
    if rule["mode"] == "fixed":
        return {"line": round((rule["fixed_pt"] or 0) * 20), "line_rule": "exact"}
    multiple = rule["multiple"]
    value = multiple if isinstance(multiple, (int, float)) else (multiple["preferred"] if multiple else 1.5)
    return {"line": round(240 * value), "line_rule": "auto"}


def _format_set_run_font_size(rpr: Any, font: dict[str, str], size_val: str, etree_mod: Any) -> None:
    rfonts = _first(rpr, "rFonts")
    if rfonts is not None:
        rfonts.set(_w("ascii"), font["latin"])
        rfonts.set(_w("hAnsi"), font["latin"])
        rfonts.set(_w("eastAsia"), font["east_asia"])
        rfonts.set(_w("cs"), font["east_asia"])
    else:
        el = etree_mod.SubElement(rpr, _w("rFonts"))
        el.set(_w("ascii"), font["latin"])
        el.set(_w("hAnsi"), font["latin"])
        el.set(_w("eastAsia"), font["east_asia"])
        el.set(_w("cs"), font["east_asia"])
        rpr.remove(el)
        _insert_in_order(rpr, el, _RPR_ORDER)
    for tag in ("sz", "szCs"):
        existing = _first(rpr, tag)
        if existing is not None:
            existing.set(_w("val"), size_val)
        else:
            el = etree_mod.SubElement(rpr, _w(tag))
            el.set(_w("val"), size_val)
            rpr.remove(el)
            _insert_in_order(rpr, el, _RPR_ORDER)


def _format_set_spacing(ppr: Any, spacing: dict[str, Any], etree_mod: Any) -> None:
    el = _first(ppr, "spacing")
    if el is None:
        el = etree_mod.SubElement(ppr, _w("spacing"))
        ppr.remove(el)
        _insert_in_order(ppr, el, _PPR_ORDER)
    el.set(_w("line"), str(spacing["line"]))
    el.set(_w("lineRule"), spacing["line_rule"])


def _rewrite_doc_defaults(styles_root: Any, font: dict[str, str], size_val: str, spacing: dict[str, Any], etree_mod: Any) -> None:
    existing = _first(styles_root, "docDefaults")
    if existing is not None:
        styles_root.remove(existing)
    defaults = etree_mod.SubElement(styles_root, _w("docDefaults"))
    styles_root.remove(defaults)
    styles_root.insert(0, defaults)
    rpr_default = etree_mod.SubElement(defaults, _w("rPrDefault"))
    rpr = etree_mod.SubElement(rpr_default, _w("rPr"))
    rfonts = etree_mod.SubElement(rpr, _w("rFonts"))
    rfonts.set(_w("ascii"), font["latin"])
    rfonts.set(_w("hAnsi"), font["latin"])
    rfonts.set(_w("eastAsia"), font["east_asia"])
    rfonts.set(_w("cs"), font["east_asia"])
    for tag in ("sz", "szCs"):
        el = etree_mod.SubElement(rpr, _w(tag))
        el.set(_w("val"), size_val)
    lang = etree_mod.SubElement(rpr, _w("lang"))
    lang.set(_w("val"), "zh-CN")
    lang.set(_w("eastAsia"), "zh-CN")
    ppr_default = etree_mod.SubElement(defaults, _w("pPrDefault"))
    ppr = etree_mod.SubElement(ppr_default, _w("pPr"))
    spacing_el = etree_mod.SubElement(ppr, _w("spacing"))
    spacing_el.set(_w("line"), str(spacing["line"]))
    spacing_el.set(_w("lineRule"), spacing["line_rule"])


def _normalize_format_styles(styles_root: Any, font: dict[str, str], size_val: str, spacing: dict[str, Any], etree_mod: Any) -> None:
    for style in _direct(styles_root, "style"):
        if style.get(_w("type")) == "paragraph":
            ppr = _first(style, "pPr")
            if ppr is None:
                ppr = etree_mod.SubElement(style, _w("pPr"))
                style.remove(ppr)
                _insert_in_order(style, ppr, ("w:pPr", "w:rPr"))
            _format_set_spacing(ppr, spacing, etree_mod)
        rpr = _first(style, "rPr")
        if rpr is None:
            rpr = etree_mod.SubElement(style, _w("rPr"))
            style.remove(rpr)
            _insert_in_order(style, rpr, ("w:pPr", "w:rPr"))
        _format_set_run_font_size(rpr, font, size_val, etree_mod)


def _container_display_name(part_name: str) -> str:
    if part_name == "word/document.xml":
        return "正文"
    match = re.match(r"^word/header(\d*)\.xml$", part_name)
    if match:
        return f"页眉 {match.group(1) or 1}"
    match = re.match(r"^word/footer(\d*)\.xml$", part_name)
    if match:
        return f"页脚 {match.group(1) or 1}"
    mapping = {"word/footnotes.xml": "脚注", "word/endnotes.xml": "尾注", "word/comments.xml": "批注"}
    return mapping.get(part_name, part_name)


def _has_embedded_object(run: Any) -> bool:
    return bool(_descendants(run, "drawing") or _descendants(run, "object") or _descendants(run, "pict"))


def _normalize_format_container(root: Any, display_name: str, font: dict[str, str], size_val: str,
                                spacing: dict[str, Any], skipped: list[dict[str, str]], etree_mod: Any) -> Counter:
    changed: Counter = Counter()
    skipped_paragraphs: set[Any] = set()
    paragraph_numbers: dict[Any, int] = {}
    for number, paragraph in enumerate(_descendants(root, "p"), start=1):
        paragraph_numbers[paragraph] = number
        has_revision = bool(_direct(paragraph, "ins") or _direct(paragraph, "del"))
        has_complex_field = bool(_descendants(paragraph, "fldChar") or _descendants(paragraph, "instrText"))
        if has_revision or has_complex_field:
            skipped_paragraphs.add(paragraph)
            skipped.append({
                "code": "normalize",
                "location": f"{display_name} · 第 {number} 段",
                "reason": "修订标记" if has_revision else "复杂域（域代码）",
            })
            continue
        ppr = _ensure_ppr(paragraph)
        _format_set_spacing(ppr, spacing, etree_mod)
        changed["paragraphs"] += 1
        mark_rpr = _first(ppr, "rPr")
        if mark_rpr is not None:
            _format_set_run_font_size(mark_rpr, font, size_val, etree_mod)
    reported_paragraphs: set[Any] = set()
    for run in _descendants(root, "r"):
        node = run.getparent()
        inside_skipped = False
        while node is not None and node is not root:
            if node in skipped_paragraphs:
                inside_skipped = True
                break
            node = node.getparent()
        if inside_skipped:
            continue
        if _has_embedded_object(run):
            owner_node = run.getparent()
            while owner_node is not None and owner_node is not root and owner_node.tag != _w("p"):
                owner_node = owner_node.getparent()
            if owner_node is not None and owner_node not in reported_paragraphs:
                reported_paragraphs.add(owner_node)
                skipped.append({
                    "code": "normalize",
                    "location": f"{display_name} · 第 {paragraph_numbers.get(owner_node, 0)} 段",
                    "reason": "嵌入对象（跳过格式归一）",
                })
            continue
        _format_set_run_font_size(_ensure_rpr(run), font, size_val, etree_mod)
        changed["runs"] += 1
    return changed


def _consume_leading_chars(paragraph: Any, count: int) -> None:
    if count <= 0:
        return
    remaining = count
    for text_node in _descendants(paragraph, "t"):
        if remaining <= 0:
            break
        if not text_node.text:
            continue
        take = min(remaining, len(text_node.text))
        text_node.text = text_node.text[take:]
        remaining -= take


def _consume_trailing_chars(paragraph: Any, count: int) -> None:
    if count <= 0:
        return
    remaining = count
    for text_node in reversed(_descendants(paragraph, "t")):
        if remaining <= 0:
            break
        if not text_node.text:
            continue
        take = min(remaining, len(text_node.text))
        text_node.text = text_node.text[: len(text_node.text) - take]
        remaining -= take


def _empty_paragraph_preserve_reason(paragraph: Any) -> str | None:
    ppr = _first(paragraph, "pPr")
    if ppr is not None and _first(ppr, "sectPr") is not None:
        return "分节符"
    for br in _descendants(paragraph, "br"):
        if br.get(_w("type")) == "page":
            return "分页符"
    if _descendants(paragraph, "lastRenderedPageBreak"):
        return "分页符"
    previous = paragraph.getprevious()
    if previous is not None and previous.tag == _w("tbl"):
        return "表格边界"
    following = paragraph.getnext()
    if following is not None and following.tag == _w("tbl"):
        return "表格边界"
    for tag in ("bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd", "fldChar", "instrText"):
        if _descendants(paragraph, tag):
            return "锚点或域"
    return None


_CN_DIGITS = {"一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9}
_NUMBERING_LAYOUTS = {
    "chinese-dun": {"num_fmt": "chineseCounting", "lvl_text": "%1、"},
    "chinese-paren": {"num_fmt": "chineseCounting", "lvl_text": "（%1）"},
    "decimal-dot": {"num_fmt": "decimal", "lvl_text": "%1."},
    "decimal-dun": {"num_fmt": "decimal", "lvl_text": "%1、"},
    "bullet": {"num_fmt": "bullet", "lvl_text": "•"},
}


def _parse_chinese_number(text: str) -> int | None:
    if text == "十":
        return 10
    if len(text) == 1:
        return _CN_DIGITS.get(text)
    if text[0] == "十":
        ones = _CN_DIGITS.get(text[1])
        return 10 + ones if len(text) == 2 and ones else None
    if len(text) > 1 and text[1] == "十":
        tens = _CN_DIGITS.get(text[0])
        if not tens:
            return None
        if len(text) == 2:
            return tens * 10
        ones = _CN_DIGITS.get(text[2])
        return tens * 10 + ones if len(text) == 3 and ones else None
    return None


def _classify_prefix(prefix: str) -> dict[str, Any] | None:
    match = re.match(r"^\s*([一二三四五六七八九十]+)、", prefix)
    if match:
        return {"key": "chinese-dun", "value": _parse_chinese_number(match.group(1))}
    match = re.match(r"^\s*（([一二三四五六七八九十]+)）", prefix)
    if match:
        return {"key": "chinese-paren", "value": _parse_chinese_number(match.group(1))}
    match = re.match(r"^\s*(\d+)([.、])", prefix)
    if match:
        return {"key": "decimal-dot" if match.group(2) == "." else "decimal-dun", "value": int(match.group(1))}
    match = re.match(r"^\s*([-•●○])", prefix)
    if match:
        return {"key": "bullet", "value": None}
    return None


def _group_prefix_runs(candidates: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    runs: list[list[dict[str, Any]]] = []
    current: list[dict[str, Any]] = []
    for candidate in candidates:
        joins = False
        if current:
            last = current[-1]
            joins = (
                candidate["index"] == last["index"] + 1
                and candidate["key"] == last["key"]
                and (
                    candidate["key"] == "bullet"
                    or (candidate["value"] is not None and last["value"] is not None
                        and candidate["value"] == last["value"] + 1)
                )
            )
        if joins:
            current.append(candidate)
        else:
            if current:
                runs.append(current)
            current = [candidate]
    if current:
        runs.append(current)
    return runs


class _NumberingRegistry:
    """手打编号 → Word 原生编号挂接（docxPseudoClean createNumberingRegistry 移植）。"""

    def __init__(self, parts_map: dict[str, bytes], etree_mod: Any) -> None:
        self.etree = etree_mod
        self.parts_map = parts_map
        self.dirty = False
        existing = parts_map.get("word/numbering.xml")
        self.root = _parse_xml_bytes(existing) if existing else None
        if self.root is None and existing is not None:
            return  # 存在但不可解析 → 安全优先不挂接（root 保持 None）
        if self.root is None:
            self.root = etree_mod.fromstring(
                f'<w:numbering xmlns:w="{W_NS}"/>'.encode("utf-8")
            )
        abstract_ids = []
        for el in self.root.iter(_w("abstractNum")):
            value = el.get(_w("abstractNumId"))
            if value and value.lstrip("-").isdigit():
                abstract_ids.append(int(value))
        self.next_abstract = max(abstract_ids, default=-1) + 1
        num_ids = []
        for el in self.root.iter(_w("num")):
            value = el.get(_w("numId"))
            if value and value.isdigit():
                num_ids.append(int(value))
        self.next_num = max(num_ids, default=0) + 1
        self.abstract_cache: dict[str, int] = {}

    def allocate(self, key: str, start_value: int | None) -> int:
        abstract_id = self.abstract_cache.get(key)
        if abstract_id is None:
            abstract_id = self.next_abstract
            self.next_abstract += 1
            abstract_num = self.etree.SubElement(self.root, _w("abstractNum"))
            abstract_num.set(_w("abstractNumId"), str(abstract_id))
            multi = self.etree.SubElement(abstract_num, _w("multiLevelType"))
            multi.set(_w("val"), "singleLevel")
            lvl = self.etree.SubElement(abstract_num, _w("lvl"))
            lvl.set(_w("ilvl"), "0")
            start = self.etree.SubElement(lvl, _w("start"))
            start.set(_w("val"), "1")
            num_fmt = self.etree.SubElement(lvl, _w("numFmt"))
            num_fmt.set(_w("val"), _NUMBERING_LAYOUTS[key]["num_fmt"])
            suff = self.etree.SubElement(lvl, _w("suff"))
            suff.set(_w("val"), "nothing")
            lvl_text = self.etree.SubElement(lvl, _w("lvlText"))
            lvl_text.set(_w("val"), _NUMBERING_LAYOUTS[key]["lvl_text"])
            lvl_jc = self.etree.SubElement(lvl, _w("lvlJc"))
            lvl_jc.set(_w("val"), "left")
            lvl_ppr = self.etree.SubElement(lvl, _w("pPr"))
            ind = self.etree.SubElement(lvl_ppr, _w("ind"))
            ind.set(_w("left"), "0")
            ind.set(_w("hanging"), "0")
            nums = _direct(self.root, "num")
            self.root.remove(abstract_num)
            if nums:
                nums[0].addprevious(abstract_num)
            else:
                self.root.append(abstract_num)
            self.abstract_cache[key] = abstract_id
        num_id = self.next_num
        self.next_num += 1
        num = self.etree.SubElement(self.root, _w("num"))
        num.set(_w("numId"), str(num_id))
        ref = self.etree.SubElement(num, _w("abstractNumId"))
        ref.set(_w("val"), str(abstract_id))
        if key != "bullet" and start_value is not None:
            override = self.etree.SubElement(num, _w("lvlOverride"))
            override.set(_w("ilvl"), "0")
            start_override = self.etree.SubElement(override, _w("startOverride"))
            start_override.set(_w("val"), str(start_value))
        self.dirty = True
        return num_id

    def flush(self) -> None:
        if not self.dirty:
            return
        self.parts_map["word/numbering.xml"] = _serialize_xml_root(self.root)
        rels = self.parts_map.get("word/_rels/document.xml.rels")
        if rels is None:
            rels_root = self.etree.fromstring(
                '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>'.encode("utf-8")
            )
        else:
            rels_root = _parse_xml_bytes(rels)
        if rels_root is not None:
            has_numbering_rel = False
            max_rid = 0
            for rel in rels_root.iter():
                if rel.tag.endswith("Relationship"):
                    target = rel.get("Target") or ""
                    if target.endswith("numbering.xml"):
                        has_numbering_rel = True
                    match = re.match(r"^rId(\d+)$", rel.get("Id") or "")
                    if match:
                        max_rid = max(max_rid, int(match.group(1)))
            if not has_numbering_rel:
                rel_el = self.etree.SubElement(rels_root, "{http://schemas.openxmlformats.org/package/2006/relationships}Relationship")
                rel_el.set("Id", f"rId{max_rid + 1}")
                rel_el.set("Type", "http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering")
                rel_el.set("Target", "numbering.xml")
            self.parts_map["word/_rels/document.xml.rels"] = _serialize_xml_root(rels_root)
        ct = self.parts_map.get("[Content_Types].xml")
        ct_root = _parse_xml_bytes(ct) if ct else None
        if ct_root is not None:
            has_override = any(
                el.get("PartName") == "/word/numbering.xml" for el in ct_root.iter() if el.tag.endswith("Override")
            )
            if not has_override:
                override = self.etree.SubElement(ct_root, "Override")
                override.set("PartName", "/word/numbering.xml")
                override.set("ContentType", "application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml")
            self.parts_map["[Content_Types].xml"] = _serialize_xml_root(ct_root)


def _apply_format_pseudo_clean(parts_map: dict[str, bytes], cleanups: set[str], etree_mod: Any) -> dict[str, Any]:
    """四类伪格式清理（applyPseudoClean 移植；清理范围 = body 直接子级 w:p）。"""
    applied: list[dict[str, str]] = []
    skipped: list[dict[str, str]] = []
    document_root = _parse_xml_bytes(parts_map["word/document.xml"])
    if document_root is None:
        return {"applied": applied, "skipped": skipped, "document_root": None}
    body = _first(document_root, "body")
    if body is None:
        return {"applied": applied, "skipped": skipped, "document_root": document_root}
    scanned = [
        {"index": i + 1, "el": el, "original_text": _text_of(el)}
        for i, el in enumerate(_direct(body, "p"))
    ]
    if "fakeIndent" in cleanups:
        for item in scanned:
            ppr = _first(item["el"], "pPr")
            style_node = _first(ppr, "pStyle") if ppr is not None else None
            p_style = _qval(style_node, "val") if style_node is not None else None
            if _format_is_heading_style(p_style):
                continue
            if not _is_fake_indent_paragraph(item["original_text"], ppr):
                continue
            match = re.match(r"^[ \u3000]+", item["original_text"])
            if not match:
                continue
            _consume_leading_chars(item["el"], len(match.group(0)))
            applied.append({"code": "fakeIndent", "location": f"第 {item['index']} 段", "before": match.group(0), "after": ""})
    if "trailingSpace" in cleanups:
        for item in scanned:
            if not item["original_text"].strip():
                continue
            match = re.search(r"[ \u3000]+$", item["original_text"])
            if not match:
                continue
            _consume_trailing_chars(item["el"], len(match.group(0)))
            applied.append({"code": "trailingSpace", "location": f"第 {item['index']} 段", "before": match.group(0), "after": ""})
    if "emptyParagraph" in cleanups:
        to_delete: list[dict[str, Any]] = []
        for item in scanned:
            if item["original_text"] != "":
                continue
            if _descendants(item["el"], "drawing"):
                continue
            reason = _empty_paragraph_preserve_reason(item["el"])
            if reason:
                skipped.append({"code": "emptyParagraph", "location": f"第 {item['index']} 段",
                                "reason": f"承担排版语义（{reason}）"})
                continue
            to_delete.append(item)
        # 文本层提取（w:t 拼接）中空段无字符 → before="" 不参与零改动消费。
        for item in to_delete:
            applied.append({"code": "emptyParagraph", "location": f"第 {item['index']} 段", "before": "", "after": ""})
        for item in reversed(to_delete):
            parent = item["el"].getparent()
            if parent is not None:
                parent.remove(item["el"])
    if "fakeNumbering" in cleanups:
        candidates: list[dict[str, Any]] = []
        for item in scanned:
            if item["el"].getparent() is None:
                continue
            ppr = _first(item["el"], "pPr")
            style_node = _first(ppr, "pStyle") if ppr is not None else None
            p_style = _qval(style_node, "val") if style_node is not None else None
            if _format_is_heading_style(p_style):
                continue
            if not FORMAT_FAKE_NUMBERING_RE.match(item["original_text"]):
                continue
            if ppr is not None and _first(ppr, "numPr") is not None:
                continue
            current_text = _text_of(item["el"])
            match = FORMAT_FAKE_NUMBERING_RE.match(current_text)
            if not match:
                continue
            classified = _classify_prefix(match.group(0))
            if not classified:
                continue
            candidates.append({"index": item["index"], "el": item["el"], "prefix": match.group(0),
                               "key": classified["key"], "value": classified["value"]})
        runs = _group_prefix_runs(candidates)
        registry: _NumberingRegistry | None = None
        for run in runs:
            if len(run) < 2:
                for candidate in run:
                    skipped.append({"code": "fakeNumbering", "location": f"第 {candidate['index']} 段",
                                    "reason": "孤例/序列断裂"})
                continue
            if registry is None:
                registry = _NumberingRegistry(parts_map, etree_mod)
            if registry.root is None:
                for candidate in run:
                    skipped.append({"code": "fakeNumbering", "location": f"第 {candidate['index']} 段",
                                    "reason": "编号定义部件不可解析，未处理"})
                continue
            num_id = registry.allocate(run[0]["key"], run[0]["value"])
            for candidate in run:
                ppr = _ensure_ppr(candidate["el"])
                num_pr = etree_mod.SubElement(ppr, _w("numPr"))
                ppr.remove(num_pr)
                ilvl = etree_mod.SubElement(num_pr, _w("ilvl"))
                ilvl.set(_w("val"), "0")
                num_ref = etree_mod.SubElement(num_pr, _w("numId"))
                num_ref.set(_w("val"), str(num_id))
                _insert_in_order(ppr, num_pr, _PPR_ORDER)
                _consume_leading_chars(candidate["el"], len(candidate["prefix"]))
                applied.append({"code": "fakeNumbering", "location": f"第 {candidate['index']} 段",
                                "before": candidate["prefix"], "after": ""})
        if registry is not None:
            registry.flush()
    parts_map["word/document.xml"] = _serialize_xml_root(document_root)
    return {"applied": applied, "skipped": skipped, "document_root": document_root}


def assert_text_zero_change(original_text: str, copy_text: str, applied: list[dict[str, str]]) -> dict[str, Any]:
    """零改动断言（docxZeroChange assertTextZeroChange 流式差异对齐移植）。

    断言基准原件 = upstream/doc-worker/main/services/documentFormat/docxZeroChange.shared.js
    （探针用 JS 原件直跑）；本 Python 移植供 worker 写盘前守门，语义同源：
    副本与原件任意差异点必须由清单下一项 before 就地解释；清单项未消费即失败。
    """
    def paragraph_number(location: str) -> int:
        match = re.search(r"第\s*(\d+)\s*段", location or "")
        return int(match.group(1)) if match else 2**63 - 1

    ordered = sorted((item for item in applied if item.get("before")), key=lambda item: paragraph_number(item["location"]))
    lengths = f"（原件长度 {len(original_text)}，副本长度 {len(copy_text)}）"
    i = j = k = 0

    def context(text: str, at: int, span: int = 30) -> str:
        return text[max(0, at - span): at + span].replace("\n", "⏎")

    while i < len(original_text) and j < len(copy_text):
        if original_text[i] == copy_text[j]:
            i += 1
            j += 1
            continue
        nxt = ordered[k] if k < len(ordered) else None
        if nxt and original_text.startswith(nxt["before"], i):
            i += len(nxt["before"])
            k += 1
            continue
        return {
            "ok": False,
            "message": (
                f"副本文本与预期差异（原件第 {i} 字符 / 副本第 {j} 字符处）："
                + (f"预期依清单删除「{nxt['before']}」@{nxt['location']}" if nxt else "预期无更多清单项")
                + f"，实际副本为「{context(copy_text, j)}」，该处原件为「{context(original_text, i)}」"
                + lengths
            ),
        }
    while i < len(original_text):
        nxt = ordered[k] if k < len(ordered) else None
        if nxt and original_text.startswith(nxt["before"], i):
            i += len(nxt["before"])
            k += 1
            continue
        return {
            "ok": False,
            "message": (
                f"副本文本与预期差异（副本已到末尾、原件第 {i} 字符起仍有剩余）："
                + (f"预期依清单删除「{nxt['before']}」@{nxt['location']}" if nxt else "预期无更多清单项")
                + f"，实际原件剩余为「{context(original_text, i)}」"
                + lengths
            ),
        }
    if j < len(copy_text):
        return {
            "ok": False,
            "message": (
                f"副本文本与预期差异（副本第 {j} 字符起多出内容）：预期副本此处应到达末尾，"
                f"实际为「{context(copy_text, j)}」" + lengths
            ),
        }
    if k < len(ordered):
        return {
            "ok": False,
            "message": (
                f"副本文本与预期差异：预期清单项「{ordered[k]['before']}」@{ordered[k]['location']} "
                f"应产生删除，实际副本未见对应差异" + lengths
            ),
        }
    return {"ok": True}


def _visible_text_of_document(payload: bytes) -> str:
    root = _parse_xml_bytes(payload)
    if root is None:
        return ""
    return "".join(node.text or "" for node in root.iter(_w("t")))


def cmd_format_normalize(args: argparse.Namespace) -> None:
    """按文种出归一副本（A0992）：原件不覆盖、输出改变字段清单 + 零改动断言。

    --scopes page=只归一页面（节尺寸/边距），styles=docDefaults+全样式，body=全部件
    段落/run；只选 page 时不动正文与表格。--cleanup 只允许清单内清理项；未选
    cleanup 而可见文本改变 → 拒绝输出（不产半个文件）。
    """
    operation = "format-normalize"
    etree_mod = _require_lxml(operation)
    if args.format_profile not in FORMAT_PROFILES:
        fail(f"unknown format profile: {args.format_profile} (valid: {', '.join(FORMAT_PROFILE_IDS)})",
             operation=operation)
    src = Path(args.input).expanduser().resolve()
    if not src.is_file():
        fail(f"file not found: {src}", operation=operation)
    if src.suffix.lower() != ".docx":
        unsupported(f"only .docx is handled locally (got {src.suffix or 'no extension'})", operation=operation)
    dst = Path(args.output).expanduser().resolve()
    if dst.suffix.lower() != ".docx":
        fail("output must end with .docx", operation=operation)
    if dst == src:
        fail("normalized copy must not overwrite the original file", operation=operation)
    dst.parent.mkdir(parents=True, exist_ok=True)
    scopes = {part.strip() for part in args.scopes.split(",") if part.strip()}
    allowed = {"page", "styles", "body"}
    if not scopes or not scopes <= allowed:
        fail(f"invalid scopes: {sorted(scopes - allowed)} (allowed: {sorted(allowed)})", operation=operation)
    cleanups = {part.strip() for part in (args.cleanup or "").split(",") if part.strip()}
    cleanup_allowed = {"fakeIndent", "trailingSpace", "emptyParagraph", "fakeNumbering"}
    unknown = cleanups - cleanup_allowed
    if unknown:
        fail(f"unknown cleanup items: {sorted(unknown)} (allowed: {sorted(cleanup_allowed)})", operation=operation)
    try:
        with zipfile.ZipFile(src) as zf:
            parts_map = {name: zf.read(name) for name in zf.namelist()}
        missing_required = [name for name in REQUIRED_PARTS if name not in parts_map]
        if missing_required:
            fail(f"refuse to normalize: missing required parts {', '.join(missing_required)}", operation=operation)
        original_text = _visible_text_of_document(parts_map["word/document.xml"])
        rule = FORMAT_PROFILES[args.format_profile]
        changed: Counter = Counter()
        skipped: list[dict[str, str]] = []
        if "styles" in scopes:
            styles_root = _parse_xml_bytes(parts_map["word/styles.xml"])
            if styles_root is None:
                fail("unparsable word/styles.xml", operation=operation)
            spacing = _resolve_format_spacing(rule["line_spacing"])
            size_val = str(int(rule["body_size_pt"] * 2))
            font = rule["body_font"]
            _rewrite_doc_defaults(styles_root, font, size_val, spacing, etree_mod)
            _normalize_format_styles(styles_root, font, size_val, spacing, etree_mod)
            parts_map["word/styles.xml"] = _serialize_xml_root(styles_root)
            changed["styles"] = len(_direct(styles_root, "style"))
        if "body" in scopes:
            spacing = _resolve_format_spacing(rule["line_spacing"])
            size_val = str(int(rule["body_size_pt"] * 2))
            font = rule["body_font"]
            text_parts = ("word/document.xml", "word/footnotes.xml", "word/endnotes.xml", "word/comments.xml")
            text_parts += tuple(name for name in parts_map if re.match(r"^word/(header|footer)\d*\.xml$", name))
            for part_name in text_parts:
                if part_name not in parts_map:
                    continue
                root = _parse_xml_bytes(parts_map[part_name])
                if root is None:
                    skipped.append({"code": "normalize", "location": part_name, "reason": "部件不可解析"})
                    continue
                changed.update(_normalize_format_container(
                    root, _container_display_name(part_name), font, size_val, spacing, skipped, etree_mod))
                parts_map[part_name] = _serialize_xml_root(root)
        if "page" in scopes:
            document_root = _parse_xml_bytes(parts_map["word/document.xml"])
            if document_root is None:
                fail("unparsable word/document.xml", operation=operation)
            for sect in _descendants(document_root, "sectPr"):
                page = _first(sect, "pgSz")
                if page is None:
                    page = etree_mod.SubElement(sect, _w("pgSz"))
                page.set(_w("w"), str(_FORMAT_A4["width_twip"]))
                page.set(_w("h"), str(_FORMAT_A4["height_twip"]))
                margins = _first(sect, "pgMar")
                if margins is None:
                    margins = etree_mod.SubElement(sect, _w("pgMar"))
                twip_per_cm = 1440 / 2.54
                margins.set(_w("top"), str(round(rule["margins"]["top_cm"] * twip_per_cm)))
                margins.set(_w("bottom"), str(round(rule["margins"]["bottom_cm"] * twip_per_cm)))
                margins.set(_w("left"), str(round(rule["margins"]["left_cm"] * twip_per_cm)))
                margins.set(_w("right"), str(round(rule["margins"]["right_cm"] * twip_per_cm)))
                changed["sections"] += 1
            parts_map["word/document.xml"] = _serialize_xml_root(document_root)
        if cleanups:
            cleaned = _apply_format_pseudo_clean(parts_map, cleanups, etree_mod)
            applied = cleaned["applied"]
            skipped.extend(cleaned["skipped"])
        else:
            applied = []
        # 写盘前零改动断言（流式差异对齐）；失败即拒不出文件。
        copy_text = _visible_text_of_document(parts_map["word/document.xml"])
        zero_change = assert_text_zero_change(original_text, copy_text, applied)
        if not zero_change["ok"]:
            emit({
                "status": "error",
                "operation": operation,
                "error": "visible_text_changed: " + zero_change["message"],
                "zero_change": {"ok": False, "scope": "word/document.xml 可见文本（w:t 文档序拼接）"},
            }, 1)
        staged = dst.with_name(f".{dst.name}.normalize-{uuid.uuid4().hex}")
        try:
            with zipfile.ZipFile(staged, "w", zipfile.ZIP_DEFLATED) as target:
                for name, payload in parts_map.items():
                    target.writestr(name, payload)
            staged.replace(dst)
        finally:
            staged.unlink(missing_ok=True)
        emit({
            "status": "ok",
            "operation": operation,
            "output": str(dst),
            "format_profile": args.format_profile,
            "scopes": sorted(scopes),
            "changes": dict(changed),
            "applied": applied,
            "skipped": skipped,
            "zero_change": {"ok": True, "scope": "word/document.xml 可见文本（w:t 文档序拼接）",
                            "note": "只证明文本检查范围内零变更；域更新/分页/全 XML 保真不在断言范围"},
        })
    except SystemExit:
        raise
    except Exception as exc:
        fail(str(exc), operation=operation)


# ── P02-W06 A0160：Word→Markdown 派生读面（docassemble pandoc.py word_to_markdown
# DOCX 直转参数：--to=markdown_phpextra、60s 超时、缺 Pandoc/非零退出具名失败
# 不产假成功文件；MD 产物不覆盖 DOCX）。──
PANDOC_TIMEOUT_S = 60


def _pandoc_candidates(explicit: str | None) -> list[Path]:
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit).expanduser())
    env_value = os.environ.get("JUSCITE_PANDOC", "").strip()
    if env_value:
        candidates.append(Path(env_value).expanduser())
    binary = "pandoc.exe" if os.name == "nt" else "pandoc"
    resources_root = Path(__file__).resolve().parents[3]
    candidates.append(resources_root / "office-runtime" / "pandoc" / binary)
    which = shutil.which("pandoc")
    if which:
        candidates.append(Path(which))
    return candidates


def resolve_pandoc(operation: str, explicit: str | None = None) -> str:
    """打包 Pandoc 路径探测：受控目录（office-runtime/pandoc，随包分发）优先，
    开发态退本机 PATH；显式 --pandoc 指到不可用文件时直接具名失败（不静默回退）；
    全部候选缺失或 --version 非零退出 → 具名 dependency_unavailable，不产假成功文件。"""
    if explicit:
        candidate = Path(explicit).expanduser()
        if not candidate.is_file():
            fail(f"dependency_unavailable: --pandoc path not found: {candidate}", operation=operation)
        try:
            completed = subprocess.run([str(candidate), "--version"], capture_output=True, text=True,
                                       timeout=10, check=False)
        except Exception as exc:
            fail(f"dependency_unavailable: --pandoc failed to launch: {exc}", operation=operation)
        if completed.returncode != 0:
            fail(
                f"dependency_unavailable: pandoc at {candidate} exited {completed.returncode}: "
                f"{(completed.stderr or completed.stdout)[-200:]}",
                operation=operation,
            )
        return str(candidate)
    for candidate in _pandoc_candidates(None):
        if not candidate.is_file():
            continue
        try:
            completed = subprocess.run([str(candidate), "--version"], capture_output=True, text=True,
                                       timeout=10, check=False)
        except Exception:
            continue
        if completed.returncode == 0:
            return str(candidate)
        fail(
            f"dependency_unavailable: pandoc at {candidate} exited {completed.returncode}: "
            f"{(completed.stderr or completed.stdout)[-200:]}",
            operation=operation,
        )
    fail(
        "dependency_unavailable: pandoc not found (searched JUSCITE_PANDOC, office-runtime/pandoc, "
        "PATH); Word→Markdown 派生转换不可用，不产假成功文件",
        operation=operation,
    )
    raise AssertionError("unreachable")


def cmd_word_to_markdown(args: argparse.Namespace) -> None:
    operation = "word-to-markdown"
    src = Path(args.input).expanduser().resolve()
    if not src.is_file():
        fail(f"file not found: {src}", operation=operation)
    if src.suffix.lower() != ".docx":
        unsupported(f"only .docx converts to markdown locally (got {src.suffix or 'no extension'})", operation=operation)
    out = Path(args.output).expanduser().resolve()
    if out.suffix.lower() != ".md":
        fail("output must end with .md", operation=operation)
    if out == src:
        fail("markdown output must not overwrite the source DOCX", operation=operation)
    out.parent.mkdir(parents=True, exist_ok=True)
    pandoc = resolve_pandoc(operation, getattr(args, "pandoc", None))
    version = ""
    try:
        probe = subprocess.run([pandoc, "--version"], capture_output=True, text=True, timeout=10, check=False)
        if probe.returncode != 0:
            fail(f"dependency_unavailable: pandoc --version exited {probe.returncode}", operation=operation)
        version = (probe.stdout or "").splitlines()[0].strip()
        completed = subprocess.run(
            [pandoc, "--from=docx", "--to=markdown_phpextra", str(src), "-o", str(out)],
            capture_output=True, text=True, timeout=PANDOC_TIMEOUT_S, check=False,
        )
    except subprocess.TimeoutExpired:
        out.unlink(missing_ok=True)
        fail(f"dependency_unavailable: pandoc conversion timed out after {PANDOC_TIMEOUT_S}s", operation=operation)
    except Exception as exc:
        out.unlink(missing_ok=True)
        fail(f"dependency_unavailable: pandoc failed to launch: {exc}", operation=operation)
    if completed.returncode != 0:
        out.unlink(missing_ok=True)
        detail = (completed.stderr or completed.stdout or "pandoc returned no output")[-400:]
        fail(f"pandoc conversion failed (exit {completed.returncode}): {detail}", operation=operation)
    if not out.is_file():
        fail("pandoc reported success but no markdown file was produced", operation=operation)
    text = re.sub(r"\\([\$\[\]])", lambda m: m.group(1), out.read_text(encoding="utf-8"))
    out.write_text(text, encoding="utf-8")
    emit({
        "status": "ok",
        "operation": operation,
        "output": str(out),
        "source_docx": str(src),
        "pandoc": pandoc,
        "pandoc_version": version,
        "bytes": out.stat().st_size,
        "note": "Word→MD 是学习的派生读面，与原件更新分别进行；MD 产物不覆盖 DOCX。",
    })


def _load_theme(path: str | None, operation: str) -> dict[str, Any] | None:
    """读 --theme JSON 文件（P02-W02 主题叠加：字体/三色/字阶）；缺省 None=不叠加。"""
    if not path:
        return None
    theme_file = Path(path).expanduser().resolve()
    if not theme_file.is_file():
        fail(f"file not found: {theme_file}", operation=operation)
    try:
        theme = json.loads(theme_file.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        fail(f"invalid theme JSON: {exc}", operation=operation)
    if not isinstance(theme, dict):
        fail("theme 必须是 JSON 对象", operation=operation)
    return theme


# P02-W02 字段验证规则（与 docs 插件 forms.js validateField 同一套规则合同）：
# 原 response-schema validator.ex 的 17 种里 7 种真实规则照原逻辑（required/email/url/
# max_length/min_length/min_value/max_value），10 种原件 true 桩按 Python 标准库
# 真实现（re.fullmatch/datetime/Decimal 语义/os.stat）；未知 rule 具名失败不放行。
ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
DECIMAL_NUMBER_RE = re.compile(r"^[+-]?\d+(\.\d+)?$")
PHONE_NUMBER_RE = re.compile(r"^(?:1[3-9]\d{9}|0\d{2,3}-?\d{7,8})$")


def _is_valid_iso_date(value: Any) -> bool:
    if not isinstance(value, str) or not ISO_DATE_RE.match(value):
        return False
    try:
        datetime.strptime(value, "%Y-%m-%d")
    except ValueError:
        return False
    return True


def _to_number(value: Any) -> float | None:
    """数字先明确解析：布尔/非数值字样不跨类型排序；不可解析返回 None。"""
    if isinstance(value, bool) or value is None:
        return None
    if isinstance(value, (int, float)):
        return float(value)
    if isinstance(value, str):
        text = value.strip()
        if text and DECIMAL_NUMBER_RE.match(text):
            return float(text)
    return None


def _validate_single_rule(rule: str, standard: Any, user_input: Any, context: dict[str, Any]) -> str | None:
    """单规则执行。返回 None=通过；str=失败消息（默认消息，调用方用自定义 message 覆盖）。"""
    if rule == "required":
        if standard is not True:
            return None
        return "不能为空" if user_input is None or user_input == "" else None
    if rule == "email":
        return None if isinstance(user_input, str) and "@" in user_input else "须为合法邮箱"
    if rule == "url":
        if not isinstance(user_input, str):
            return "须为合法 URL"
        parsed = urllib.parse.urlparse(user_input)
        return None if parsed.scheme and parsed.netloc else "须为合法 URL"
    if rule == "regex":
        pattern = standard if isinstance(standard, str) else ""
        if not pattern:
            return "regex 规则缺少 pattern"
        try:
            if re.fullmatch(pattern, str(user_input if user_input is not None else "")):
                return None
            return "格式不符合要求"
        except re.error:
            return f"regex 规则不可用: {pattern}"
    if rule in ("max_length", "min_length"):
        length = len(str(user_input if user_input is not None else ""))
        try:
            limit = float(standard)
        except (TypeError, ValueError):
            return f"{rule} 规则缺少长度上限"
        if rule == "max_length":
            return None if length <= limit else f"长度不得超过 {standard}"
        return None if length >= limit else f"长度不得少于 {standard}"
    if rule in ("min_value", "max_value"):
        number = _to_number(user_input)
        if number is None:
            return "须为数字"
        bound = _to_number(standard)
        if bound is None:
            return f"{rule} 规则缺少数值"
        if rule == "min_value":
            return None if number >= bound else f"不得小于 {standard}"
        return None if number <= bound else f"不得大于 {standard}"
    if rule == "range":
        number = _to_number(user_input)
        if number is None:
            return "须为数字"
        if isinstance(standard, list) and len(standard) == 2:
            bounds: Any = {"min": standard[0], "max": standard[1]}
        elif isinstance(standard, dict):
            bounds = standard
        else:
            return "range 规则缺少 min/max"
        low = _to_number(bounds.get("min"))
        high = _to_number(bounds.get("max"))
        if low is None or high is None:
            return "range 规则缺少 min/max"
        return None if low <= number <= high else f"须在 {low:g} 到 {high:g} 之间"
    if rule == "decimal":
        text = ""
        if isinstance(user_input, (str, int, float)) and not isinstance(user_input, bool):
            text = str(user_input).strip()
        if not text or not DECIMAL_NUMBER_RE.match(text):
            return "须为十进制数字"
        if standard is not None and standard != "":
            scale = len(text.split(".")[1]) if "." in text else 0
            try:
                max_scale = int(standard)
            except (TypeError, ValueError):
                return "decimal 规则的小数位上限无效"
            if scale > max_scale:
                return f"小数位不得超过 {standard} 位"
        return None
    if rule == "date":
        return None if _is_valid_iso_date(user_input) else "须为合法日期（YYYY-MM-DD）"
    if rule in ("date_min", "date_max", "date_range"):
        if not _is_valid_iso_date(user_input):
            return "须为合法日期（YYYY-MM-DD）"
        if rule == "date_range":
            bounds = {"min": standard[0], "max": standard[1]} if isinstance(standard, list) and len(standard) == 2 else standard
            if not isinstance(bounds, dict) or not _is_valid_iso_date(bounds.get("min")) or not _is_valid_iso_date(bounds.get("max")):
                return "date_range 规则缺少 min/max 合法日期"
            return None if str(bounds["min"]) <= user_input <= str(bounds["max"]) else f"须在 {bounds['min']} 到 {bounds['max']} 之间"
        if not _is_valid_iso_date(standard):
            return f"{rule} 规则缺少合法日期"
        if rule == "date_min":
            return None if user_input >= standard else f"不得早于 {standard}"
        return None if user_input <= standard else f"不得晚于 {standard}"
    if rule == "options":
        allowed = standard if isinstance(standard, list) else []
        if not allowed:
            return "options 规则缺少可选项"
        return None if user_input in allowed else "不在可选项中"
    if rule == "phone_number":
        text = re.sub(r"\s+", "", user_input) if isinstance(user_input, str) else ""
        return None if PHONE_NUMBER_RE.match(text) else "须为合法电话号码"
    if rule == "file_size":
        path = user_input.strip() if isinstance(user_input, str) else ""
        if not path:
            return "须提供文件路径"
        try:
            size = os.stat(path).st_size
        except OSError:
            return f"文件不存在: {path}"
        limit = _to_number(standard)
        if limit is None or limit <= 0:
            return "file_size 规则缺少字节上限"
        return None if size <= limit else f"文件超过 {int(limit)} 字节"
    if rule == "date_after_field":
        source_key = str(standard or "")
        if not source_key:
            return "date_after_field 规则缺少开始日字段"
        end = user_input.strip() if isinstance(user_input, str) else ""
        if not _is_valid_iso_date(end):
            return "须为合法日期（YYYY-MM-DD）"
        start = context.get(source_key)
        start = start.strip() if isinstance(start, str) else ""
        if not _is_valid_iso_date(start):
            return f"开始日字段 {source_key} 缺少合法日期"
        return None if end >= start else f"不得早于开始日（{start}）"
    return f"未知验证规则: {rule}"


def cmd_fields_validate(args: argparse.Namespace) -> None:
    """P02-W02：字段元数据 JSON + 值 JSON 直跑同一套规则（批次入口预检）。
    schema: {"fields": [{"field_id"|"id", "machine_name"?, "validations": [
        {"validation": {"rule": ..., "value": ...}, "error_message": "自定义消息"}]}]}
    values: {"<machineName|字段名|field_id>": value}
    失败按字段回 fieldErrors（含 field_id 与自定义 message），不改任何文件。"""
    operation = "fields-validate"
    schema_path = Path(args.schema).expanduser().resolve()
    values_path = Path(args.values).expanduser().resolve()
    for path in (schema_path, values_path):
        if not path.is_file():
            fail(f"file not found: {path}", operation=operation)
    try:
        schema = json.loads(schema_path.read_text(encoding="utf-8"))
        values = json.loads(values_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        fail(f"invalid JSON: {exc}", operation=operation)
    fields = schema.get("fields") if isinstance(schema, dict) else None
    if not isinstance(fields, list):
        fail("schema 必须是含 fields 数组的 JSON 对象", operation=operation)
    if not isinstance(values, dict):
        fail("values 必须是 JSON 对象", operation=operation)
    known_keys: list[str] = []
    field_errors: list[dict[str, Any]] = []
    for field in fields:
        if not isinstance(field, dict):
            fail("schema.fields 每项必须是对象", operation=operation)
        field_id = str(field.get("field_id") or field.get("fieldId") or field.get("id") or "")
        machine = str(field.get("machine_name") or field.get("machineName") or field.get("name") or "")
        validations = field.get("validations") if isinstance(field.get("validations"), list) else []
        known_keys.extend(key for key in (field_id, machine) if key)
        value = next((values[key] for key in (machine, field_id) if key and key in values), None)
        message = None
        failed_rule = ""
        failed_validation: dict[str, Any] | None = None
        for validation in validations:
            if not isinstance(validation, dict):
                continue
            rule_spec = validation.get("validation") if isinstance(validation.get("validation"), dict) else validation
            rule = str(rule_spec.get("rule") or "")
            result = _validate_single_rule(rule, rule_spec.get("value"), value, values)
            if result is not None:
                message = result
                failed_rule = rule
                failed_validation = validation
                break
        if message is not None and failed_validation is not None:
            custom = str(failed_validation.get("error_message") or failed_validation.get("errorMessage") or "")
            field_errors.append({
                "field_id": field_id,
                "machine_name": machine,
                "rule": failed_rule,
                "message": custom or message,
            })
    unknown_values = [key for key in values if key not in set(known_keys)]
    emit({
        "status": "ok",
        "operation": operation,
        "ok": not field_errors,
        "fieldErrors": field_errors,
        "unknown_values": unknown_values,
        "checked": len(fields),
    })


# ── P03-W50 A1027：参考格式规范化（reference-format 命令）──────────────────
# 对齐仅限 --scope 选中源 section：页面几何（pgSz/pgMir/titlePg 镜像）与页眉/页脚
# （default/first/even 及 linkToPrevious 语义）换成参考件对应 section 的完整 part；
# 正文对象与未选 section 一律不读不改。页眉脚 part 复制走 docxcompose 2.2.0 关系
# 原语（Composer.add_relationship 同构递归：同名部件编号、rId 排序、rels.get_or_add）
# 并套上游两处 rId 重映射修正：
#   ①复制件 XML 的关系属性（r 命名空间任意属性：r:id/r:embed/r:link…）按记录的
#     旧rId→新rId 全量重绑——上游只按 rId 排序规避重映射，add_referenced_parts 只
#     补 r:id、漏 r:embed/r:link；
#   ②悬空 r:id 引用（rId5/rId9 空洞超链接）原样保留并具名记 skipped——上游
#     add_referenced_parts 直接 KeyError。
# 样式导入按逐 styleId 建映射（同 id 同属性沿用；同 id 不同属性新增独立 id），只把
# 匹配原 styleId 的引用改写到映射 id——修上游 composer.py:435-436 把映射 id 无差别
# 写回元素内全部样式引用的「混段全变同一 id」缺陷；编号走 Composer.add_numberings
# 原语（新增映射，不删目标既有定义，目标原列表继续）。PAGE 域构造随 part 原文保留，
# 不重建页脚、不清非 PAGE 文字；不以 Composer.append 混文档冒充保真格式对齐。
# --structure 结构识别输入只写段落大纲级别（w:outlineLvl）：乱序按 index 归位、
# 重复号/低置信(<0.6)留待确认候选、越界/非法具名拒绝；规则兜底只认显式章节形态、
# 明确标来源且不默用（修原 classifier 无条件一级命中，不误标正文）。

_RF_FILENAME_IDX_RE = re.compile(r"([a-zA-Z/_-]+)([1-9][0-9]*)?")
_RF_RID_IDX_RE = re.compile(r"rId([0-9]*)")
_RF_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_RF_HEADER_FOOTER_TYPES = ("default", "first", "even")
_RF_RULE_PATTERNS = (
    (re.compile(r"^第[一二三四五六七八九十百零0-9]+章[\s　]"), 1),
    (re.compile(r"^[一二三四五六七八九十]+、\s*\S"), 1),
    (re.compile(r"^[（(][一二三四五六七八九十]+[)）]\s*\S"), 2),
)


def _rf_sectpr_reference(sect_pr, kind, hf_type):
    for element in sect_pr.findall(qn("w:%sReference" % kind)):
        if element.get(qn("w:type")) == hf_type:
            return element
    return None


def _rf_insert_sectpr_reference(sect_pr, element):
    last = None
    for child in sect_pr:
        if child.tag in (qn("w:headerReference"), qn("w:footerReference")):
            last = child
    if last is not None:
        last.addnext(element)
    else:
        sect_pr.insert(0, element)


def _rf_next_part_number(package, name):
    used = []
    for part in package.iter_parts():
        match = _RF_FILENAME_IDX_RE.match(str(part.partname))
        if match is not None and match.group(1) == name and match.group(2) is not None:
            used.append(int(match.group(2)))
    number = 1
    while number in used:
        number += 1
    return number


def _rf_copy_part_tree(src_holder, dst_holder, relationship, maps, copied):
    """docxcompose 2.2.0 Composer.add_relationship 同构递归（同名部件编号、rId
    排序递归、rels.get_or_add），记录每级 旧rId→新rId；外部关系走
    get_or_add_ext_rel 原链。不调 Composer.append（不以混文档冒充对齐）。"""
    from docx.opc.packuri import PackURI
    from docx.opc.part import Part
    if relationship.is_external:
        new_rid = dst_holder.rels.get_or_add_ext_rel(relationship.reltype, relationship.target_ref)
        maps.setdefault(id(src_holder), {})[relationship.rId] = new_rid
        return
    part = relationship.target_part
    name_match = _RF_FILENAME_IDX_RE.match(str(part.partname))
    name = name_match.group(1) if name_match is not None else str(part.partname)
    next_number = _rf_next_part_number(dst_holder.package, name)
    new_part = Part(PackURI("%s%d.%s" % (name, next_number, part.partname.ext)),
                    part.content_type, part.blob, dst_holder.package)
    new_rel = dst_holder.rels.get_or_add(relationship.reltype, new_part)
    maps.setdefault(id(src_holder), {})[relationship.rId] = new_rel.rId
    # 只跟踪 XML 部件（页眉/页脚本体）做关系属性重绑与样式/编号导入；二进制部件
    # （图片 media 等）照 blob 复制即可，无 r 命名空间属性可重绑。
    if str(part.partname).endswith('.xml') and 'xml' in str(part.content_type):
        copied.append((new_part, part))
    for rel in sorted(part.rels.values(),
                      key=lambda rel: (lambda m: int(m.group(1)) if m else 0)(_RF_RID_IDX_RE.match(rel.rId))):
        _rf_copy_part_tree(part, new_part, rel, maps, copied)


def _rf_rebind_relationship_attrs(copied, maps, skipped):
    """修正①②：复制件 XML 的 r 命名空间属性按每级记录的 旧rId→新rId 全量重绑
    （覆盖 r:id/r:embed/r:link 全形态）；无对应关系记录的悬空引用原样保留并具名
    记 skipped，不断链不中断。"""
    from docx.opc.oxml import serialize_part_xml
    from docx.oxml import parse_xml
    rel_prefix = "{%s}" % _RF_REL_NS
    for new_part, original_part in copied:
        part_map = maps.get(id(original_part), {})
        root = parse_xml(new_part.blob)
        dangling = []
        for element in root.iter():
            for attr_name, attr_value in list(element.attrib.items()):
                if not attr_name.startswith(rel_prefix):
                    continue
                if attr_value in part_map:
                    element.set(attr_name, part_map[attr_value])
                elif attr_value not in dangling:
                    dangling.append(attr_value)
        if dangling:
            skipped.append({"item": "dangling-relationship-ref", "part": str(new_part.partname),
                            "reason": "references without a source relationship kept verbatim: " + ", ".join(sorted(set(dangling)))})
        new_part._blob = serialize_part_xml(root)


def _rf_import_styles(composer, ref_doc, master, roots, skipped):
    """逐 styleId 建映射（同 id 同属性沿用；同 id 不同属性新增独立 id），之后只把
    匹配原 styleId 的引用改写到映射 id——修上游 composer.py:435-436 的无差别全量
    改写（混段 pStyle/rStyle 不会全变同一 id）。页眉脚涉及的样式同样导入。"""
    from copy import deepcopy
    from docxcompose.composer import IGNORED_STYLE_TAGS
    from docxcompose.utils import increment_name, xml_elements_equal
    style_map = {}
    target_style_ids = [style.style_id for style in master.styles]
    used_ids = []
    for tag in ("w:tblStyle", "w:pStyle", "w:rStyle"):
        for root in roots:
            for element in root.iter(qn(tag)):
                value = element.get(qn("w:val"))
                if value and value not in used_ids:
                    used_ids.append(value)
    for style_id in used_ids:
        ref_match = ref_doc.styles.element.xpath('.//w:style[@w:styleId="%s"]' % style_id)
        if not ref_match:
            style_map[style_id] = style_id
            continue
        target_match = master.styles.element.xpath('.//w:style[@w:styleId="%s"]' % style_id)
        if target_match and xml_elements_equal(ref_match[0], target_match[0], ignored_tags=IGNORED_STYLE_TAGS):
            style_map[style_id] = style_id
            continue
        new_element = deepcopy(ref_match[0])
        new_id = increment_name(style_id)
        while new_id in target_style_ids or new_id in used_ids or new_id in style_map:
            new_id = increment_name(new_id)
        new_element.set(qn("w:styleId"), new_id)
        name_element = new_element.find(qn("w:name"))
        if name_element is not None:
            name_element.set(qn("w:val"), increment_name(name_element.get(qn("w:val")) or style_id))
        master.styles.element.append(new_element)
        target_style_ids.append(new_id)
        try:
            composer.add_numberings(ref_doc, new_element)
        except (KeyError, NotImplementedError):
            skipped.append({"item": "style-numbering", "style": style_id,
                            "reason": "reference has no numbering part; style numbering refs kept verbatim"})
        style_map[style_id] = new_id
    for tag in ("w:tblStyle", "w:pStyle", "w:rStyle"):
        for root in roots:
            for element in root.iter(qn(tag)):
                value = element.get(qn("w:val"))
                if value in style_map and style_map[value] != value:
                    element.set(qn("w:val"), style_map[value])
    return style_map


def _rf_copy_header_footers(composer, ref_doc, src_doc, ref_sect, src_sect, section_index, changes, skipped):
    """换装选中 section 的页眉/页脚：参考件本节显式引用 → 整 part 复制（图片/
    超链接/PAGE 域构造随 part 原文保留）；参考件本节未显式引用（linkToPrevious
    语义）→ 撤源节显式引用镜像链接。同一参考部件只复制一次。"""
    copied = []
    maps = {}
    copied_rids = {}
    for kind in ("header", "footer"):
        for hf_type in _RF_HEADER_FOOTER_TYPES:
            ref_element = _rf_sectpr_reference(ref_sect._sectPr, kind, hf_type)
            old_element = _rf_sectpr_reference(src_sect._sectPr, kind, hf_type)
            if ref_element is None:
                if old_element is not None:
                    src_sect._sectPr.remove(old_element)
                    changes["refs_unlinked"] += 1
                continue
            rid = ref_element.get("{%s}id" % _RF_REL_NS)
            if rid not in ref_doc.part.rels:
                skipped.append({"section": section_index, "item": "%s-%s" % (kind, hf_type),
                                "reason": "dangling reference rId %s kept verbatim" % rid})
                continue
            cache_key = rid
            if cache_key not in copied_rids:
                _rf_copy_part_tree(ref_doc.part, src_doc.part, ref_doc.part.rels[rid], maps, copied)
                copied_rids[cache_key] = maps[id(ref_doc.part)][rid]
            new_rid = copied_rids[cache_key]
            if old_element is not None:
                src_sect._sectPr.remove(old_element)
            new_element = OxmlElement("w:%sReference" % kind)
            new_element.set(qn("w:type"), hf_type)
            new_element.set(qn("r:id"), new_rid)
            _rf_insert_sectpr_reference(src_sect._sectPr, new_element)
            changes["%ss_copied" % kind] += 1
    _rf_rebind_relationship_attrs(copied, maps, skipped)
    # 样式/编号导入只作用于复制件根（正文样式不读不改）；PAGE 域构造随 part 原文。
    from docx.opc.oxml import serialize_part_xml
    from docx.oxml import parse_xml
    roots = []
    page_fields = 0
    for new_part, _original in copied:
        root = parse_xml(new_part.blob)
        roots.append(root)
        for instruction in root.iter(qn("w:instrText")):
            if instruction.text and "PAGE" in instruction.text:
                page_fields += 1
        # PAGE 域另一形态：fldSimple 用 w:instr 属性（与 instrText 元素并存）
        for field in root.iter(qn("w:fldSimple")):
            if "PAGE" in (field.get(qn("w:instr")) or ""):
                page_fields += 1
    if roots:
        style_map = _rf_import_styles(composer, ref_doc, src_doc, roots, skipped)
        for root in roots:
            try:
                composer.add_numberings(ref_doc, root)
            except (KeyError, NotImplementedError):
                skipped.append({"section": section_index, "item": "numbering",
                                "reason": "reference has no numbering part; numbering refs kept verbatim"})
        for (new_part, _original), root in zip(copied, roots):
            new_part._blob = serialize_part_xml(root)
        changes["page_fields_preserved"] = page_fields
        return style_map
    return {}


def _rf_copy_page_geometry(ref_sect, src_sect, section_index, changes, skipped):
    """拷参考节页面尺寸/方向/边距与页眉脚距离（pgSz/pgMar 属性级照抄）+ titlePg
    镜像；参考节缺元素的项具名记 skipped。"""
    ref_sect_pr, src_sect_pr = ref_sect._sectPr, src_sect._sectPr
    for tag, localname, attrs in (
        (qn("w:pgSz"), "pgSz", ("w:w", "w:h", "w:orient")),
        (qn("w:pgMar"), "pgMar", ("w:top", "w:right", "w:bottom", "w:left", "w:header", "w:footer", "w:gutter")),
    ):
        ref_element = ref_sect_pr.find(tag)
        if ref_element is None:
            skipped.append({"section": section_index, "item": localname,
                            "reason": "reference section has no %s; source left unchanged" % localname})
            continue
        src_element = getattr(src_sect_pr, "get_or_add_%s" % localname)()
        for attr in attrs:
            value = ref_element.get(qn(attr))
            if value is not None:
                src_element.set(qn(attr), value)
            else:
                # 属性级镜像：参考件没有的属性（如纵向页的 w:orient 缺省）源件也要
                # 撤掉，否则残留旧方向冒充已对齐（冒烟实证：横向节残留 orient）。
                src_element.attrib.pop(qn(attr), None)
    src_sect.different_first_page_header_footer = ref_sect.different_first_page_header_footer
    changes["page_sections_aligned"] += 1


def _rf_mirror_even_odd(ref_doc, src_doc, changes):
    """evenAndOddHeaders 镜像（doc 级设置）：参考件有源件无 → 补；参考件无源件有
    → 撤；否则不动。"""
    ref_settings = ref_doc.settings.element
    src_settings = src_doc.settings.element
    ref_flag = ref_settings.find(qn("w:evenAndOddHeaders")) is not None
    src_flag = src_settings.find(qn("w:evenAndOddHeaders")) is not None
    if ref_flag == src_flag:
        return
    existing = src_settings.find(qn("w:evenAndOddHeaders"))
    if ref_flag and existing is None:
        element = OxmlElement("w:evenAndOddHeaders")
        anchor = src_settings.find(qn("w:defaultTabStop"))
        if anchor is not None:
            anchor.addprevious(element)
        else:
            src_settings.append(element)
    elif not ref_flag and existing is not None:
        src_settings.remove(existing)
    changes.setdefault("settings_mirrored", []).append("evenAndOddHeaders=%s" % ref_flag)


def _rf_set_outline_level(paragraph, level):
    ppr = paragraph._p.get_or_add_pPr()
    existing = ppr.find(qn("w:outlineLvl"))
    if existing is not None:
        ppr.remove(existing)
    element = OxmlElement("w:outlineLvl")
    element.set(qn("w:val"), str(level - 1))
    ppr.insert_element_before(element, "w:divId", "w:cnfStyle", "w:rPr", "w:sectPr", "w:pPrChange")


def _rf_rule_fallback(paragraphs, covered, disputed):
    """规则兜底（明确标来源；不默用错误分类）：只认显式章节形态（第X章/一、/（一）），
    超长段、已编号列表、已有大纲级别的一律不动；无匹配不产条目。留待确认候选
    （重复号/低置信）的段落同样不动——候选等人工确认，不用规则悄悄裁掉争议。"""
    items = []
    for index, paragraph in enumerate(paragraphs):
        if index in covered or index in disputed:
            continue
        text = paragraph.text.strip()
        if not text or len(text) > 40:
            continue
        ppr = paragraph._p.pPr
        if ppr is not None and (ppr.find(qn("w:numPr")) is not None or ppr.find(qn("w:outlineLvl")) is not None):
            continue
        for pattern, level in _RF_RULE_PATTERNS:
            if pattern.match(text):
                items.append({"index": index, "level": level, "source": "rule-fallback"})
                break
    return items


def _rf_apply_structure(src_doc, items, skipped):
    """--structure 结构识别输入：只写段落大纲级别。乱序按 index 归位（不按到达
    顺序套段）；重复号/低置信(<0.6)留待确认候选不写；越界/非法 level 具名拒绝；
    少返的段落保持原样（covered 计数如实回报）。"""
    applied, pending, rejected = [], [], []
    by_index = {}
    disputed = set()
    for position, item in enumerate(items or []):
        if not isinstance(item, dict):
            rejected.append({"position": position, "reason": "structure item must be an object"})
            continue
        index = item.get("index")
        if not isinstance(index, int) or isinstance(index, bool) or index < 0:
            rejected.append({"position": position, "reason": "invalid index: %r" % (index,)})
            continue
        by_index.setdefault(index, []).append((position, item))
    for index in sorted(by_index):
        group = by_index[index]
        if len(group) < 2:
            continue
        disputed.add(index)
        for position, _item in group:
            pending.append({"position": position, "index": index, "reason": "duplicate index"})
    covered = set()
    paragraphs = src_doc.paragraphs
    for index in sorted(by_index):
        group = by_index[index]
        if len(group) > 1:
            continue
        position, item = group[0]
        if index >= len(paragraphs):
            rejected.append({"position": position, "index": index,
                             "reason": "index out of range (%d paragraphs)" % len(paragraphs)})
            continue
        level = item.get("level")
        if not isinstance(level, int) or isinstance(level, bool) or not 1 <= level <= 9:
            rejected.append({"position": position, "index": index, "reason": "invalid level: %r (need 1..9)" % (level,)})
            continue
        confidence = item.get("confidence")
        if confidence is not None and (isinstance(confidence, bool) or not isinstance(confidence, (int, float)) or confidence < 0.6):
            pending.append({"position": position, "index": index, "reason": "low confidence"})
            disputed.add(index)
            continue
        covered.add(index)
        _rf_set_outline_level(paragraphs[index], level)
        applied.append({"index": index, "level": level, "source": str(item.get("source") or "llm")})
    for entry in _rf_rule_fallback(paragraphs, covered, disputed):
        _rf_set_outline_level(paragraphs[entry["index"]], entry["level"])
        applied.append(entry)
    return {"applied": applied, "pending_candidates": pending, "rejected": rejected,
            "uncovered": len(paragraphs) - len(covered)}


def cmd_reference_format(args: argparse.Namespace) -> None:
    operation = "reference-format"
    require_docx(operation)
    src = ensure_docx_path(args.input, operation)
    ref = ensure_docx_path(args.reference, operation)
    if src == ref:
        fail("reference must not be the same file as the input", operation=operation)
    dst = Path(args.output).expanduser().resolve()
    if dst.suffix.lower() != ".docx":
        fail("output must end with .docx", operation=operation)
    if dst == src:
        fail("aligned result must not overwrite the original file", operation=operation)
    dst.parent.mkdir(parents=True, exist_ok=True)
    from docxcompose.composer import Composer

    src_doc = Document(str(src))
    ref_doc = Document(str(ref))
    source_total, reference_total = len(src_doc.sections), len(ref_doc.sections)
    scope_text = (args.scope or "all").strip()
    if scope_text.lower() == "all":
        selected = list(range(min(source_total, reference_total)))
    else:
        try:
            selected = sorted({int(part.strip()) for part in scope_text.split(",") if part.strip() != ""})
        except ValueError:
            fail("invalid scope: %r (comma-separated 0-based section indexes or 'all')" % scope_text, operation=operation)
        if not selected:
            fail("invalid scope: %r (no section indexes given)" % scope_text, operation=operation)
    for index in selected:
        if index >= source_total or index >= reference_total:
            fail("scope section %d out of range: source has %d sections, reference has %d"
                 % (index, source_total, reference_total), operation=operation)

    structure_result = None
    if args.structure:
        structure_path = Path(args.structure).expanduser().resolve()
        if not structure_path.is_file():
            fail("structure file not found: %s" % structure_path, operation=operation)
        try:
            structure_items = json.loads(structure_path.read_text(encoding="utf-8")).get("items") or []
        except Exception as exc:
            fail("structure file unreadable: %s" % exc, operation=operation)
        structure_result = _rf_apply_structure(src_doc, structure_items, [])

    changes = {"page_sections_aligned": 0, "headers_copied": 0, "footers_copied": 0,
               "refs_unlinked": 0, "page_fields_preserved": 0}
    skipped = []
    composer = Composer(src_doc)
    _rf_mirror_even_odd(ref_doc, src_doc, changes)
    style_map = {}
    for index in selected:
        ref_sect, src_sect = ref_doc.sections[index], src_doc.sections[index]
        _rf_copy_page_geometry(ref_sect, src_sect, index, changes, skipped)
        section_style_map = _rf_copy_header_footers(composer, ref_doc, src_doc, ref_sect, src_sect, index, changes, skipped)
        for style_id, mapped in section_style_map.items():
            style_map.setdefault(style_id, mapped)

    staged = dst.with_name(".%s.ref-format-%s" % (dst.name, uuid.uuid4().hex))
    try:
        src_doc.save(str(staged))
        _replace_staged_with_lock_retry(staged, dst)
    finally:
        staged.unlink(missing_ok=True)
    payload = {
        "status": "ok",
        "operation": operation,
        "output": str(dst),
        "sections": {"selected": selected, "source_total": source_total, "reference_total": reference_total},
        "changes": changes,
        "styles": {"mapped": style_map},
        "numberings": {"mapped": dict(getattr(composer, "num_id_mapping", {}))},
        "skipped": skipped,
        "source_untouched": "正文对象与未选 section 未写改；结果另存新文件，原件未覆盖",
    }
    if structure_result is not None:
        payload["structure"] = structure_result
    emit(payload)


def _selfcheck() -> None:
    """受管环境自检（P03-W50 检查入口）：python-docx / lxml / docxcompose 可导入、
    reference-format 命令已注册。缺件具名失败（exit 1），不假 ok。"""
    operation = "selfcheck"
    report = {}
    if Document is None:
        fail("python-docx unavailable: %s" % IMPORT_ERROR, operation=operation)
    report["python-docx"] = "ok"
    try:
        from lxml import etree  # noqa: F401
        report["lxml"] = "ok"
    except Exception as exc:
        fail("lxml unavailable: %s" % exc, operation=operation)
    try:
        from docxcompose.composer import Composer  # noqa: F401
        from docxcompose.utils import increment_name, xml_elements_equal, xpath  # noqa: F401
        try:
            from importlib.metadata import version as dist_version
            report["docxcompose"] = dist_version("docxcompose")
        except Exception:
            report["docxcompose"] = "installed(source)"
    except Exception as exc:
        fail("docxcompose unavailable: %s" % exc, operation=operation)
    parser = build_parser()
    subparsers = next((action for action in parser._actions
                       if getattr(action, "dest", "") == "command" and isinstance(getattr(action, "choices", None), dict)), None)
    if subparsers is None or "reference-format" not in subparsers.choices:
        fail("reference-format command not registered", operation=operation)
    report["reference-format"] = "registered"
    emit({"status": "ok", "operation": operation, **report})


def cmd_merge_docx(args: argparse.Namespace) -> None:
    from docxcompose.composer import Composer
    require_docx("merge-docx")
    output = Path(args.output)
    if output.exists() or not 1 <= len(args.input) <= 100:
        fail("DOCX_OUTPUT_INVALID", operation="merge-docx")
    try:
        composer = Composer(Document(args.input[0]))
        for path in args.input[1:]:
            composer.append(Document(path))
        with tempfile.TemporaryDirectory(dir=output.parent) as folder:
            staged = Path(folder) / "merged.docx"
            composer.save(staged)
            Document(staged)
            os.link(staged,output)
    except Exception:
        fail("DOCX_MERGE_FAILED", operation="merge-docx")
    emit({"status":"ok","operation":"merge-docx","bytes":output.stat().st_size})


_EVIDENCE_CATALOG_HEADERS = ["序号", "证据名称", "证据来源", "证明内容", "证据种类", "页码", "原件/复印件", "备注"]
_EVIDENCE_CATALOG_KEYS = ["serial", "name", "source", "proof", "type", "page", "original", "remark"]


def _load_column_widths_module() -> Any:
    """加载随包 cn-doc-evidence-list 的原 calculate_column_widths.py（算法不改）。"""
    script = Path(__file__).resolve().parents[2] / "cn-doc-evidence-list" / "scripts" / "calculate_column_widths.py"
    if not script.is_file():
        fail(f"列宽脚本缺失：{script}", operation="evidence-catalog")
    import importlib.util
    spec = importlib.util.spec_from_file_location("juscite_calculate_column_widths", str(script))
    if spec is None or spec.loader is None:
        fail("列宽脚本无法加载", operation="evidence-catalog")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _tblpr_insert(tblPr: Any, element: Any, successors: tuple[str, ...]) -> None:
    for child in list(tblPr):
        if child.tag in successors:
            child.addprevious(element)
            return
    tblPr.append(element)


def _set_cell_width(cell: Any, twips: int) -> None:
    """写 tcW（dxa）；不写 noWrap，让 Word 在列宽内换行而不截断文本。"""
    tcPr = cell._tc.get_or_add_tcPr()
    for old in tcPr.findall(qn("w:tcW")):
        tcPr.remove(old)
    tcW = OxmlElement("w:tcW")
    tcW.set(qn("w:w"), str(int(twips)))
    tcW.set(qn("w:type"), "dxa")
    # tcW 须在 tcPr 内靠前（gridSpan 之后、shd/noWrap/vAlign 之前）。
    inserted = False
    for child in list(tcPr):
        if child.tag in {qn("w:shd"), qn("w:noWrap"), qn("w:tcMar"), qn("w:vAlign"), qn("w:hideMark")}:
            child.addprevious(tcW)
            inserted = True
            break
    if not inserted:
        tcPr.append(tcW)


def _apply_table_widths(table: Any, widths: list[int]) -> None:
    total = int(sum(widths))
    tbl = table._tbl
    tblPr = tbl.tblPr
    old_w = tblPr.find(qn("w:tblW"))
    if old_w is not None:
        tblPr.remove(old_w)
    tblW = OxmlElement("w:tblW")
    tblW.set(qn("w:w"), str(total))
    tblW.set(qn("w:type"), "dxa")
    _tblpr_insert(tblPr, tblW, (qn("w:jc"), qn("w:tblCellSpacing"), qn("w:tblInd"), qn("w:tblBorders"),
                                qn("w:shd"), qn("w:tblLayout"), qn("w:tblCellMar"), qn("w:tblLook")))
    for old_layout in tblPr.findall(qn("w:tblLayout")):
        tblPr.remove(old_layout)
    layout = OxmlElement("w:tblLayout")
    layout.set(qn("w:type"), "fixed")
    _tblpr_insert(tblPr, layout, (qn("w:tblCellMar"), qn("w:tblLook")))
    table.autofit = False
    grid = tbl.tblGrid
    for old_col in list(grid.findall(qn("w:gridCol"))):
        grid.remove(old_col)
    for width in widths:
        col = OxmlElement("w:gridCol")
        col.set(qn("w:w"), str(int(width)))
        grid.append(col)


def _catalog_row_values(row: Any) -> list[str]:
    if isinstance(row, dict):
        return [str(row.get(key, "") if row.get(key) is not None else "") for key in _EVIDENCE_CATALOG_KEYS]
    if isinstance(row, (list, tuple)):
        values = [str(value if value is not None else "") for value in row[:8]]
        return values + [""] * (8 - len(values))
    return [""] * 8


def cmd_evidence_catalog(args: argparse.Namespace) -> None:
    """A0232：8 列证据目录 Word 出件（分组行/组末共证行/连续编号/附件一页一图）。

    输入 catalog.json（cases 侧快照）：rows 8 列数据、groups（rowIndexes/proofPurpose）、
    attachments（sourceId/page/frame/time/segment + dataBase64）。列宽由随包原
    calculate_column_widths.py 对全部行 90 分位一次计算（总宽 10137 twips）写
    tblGrid/tcW；未知案件信息留空；页码走 Page 域（不硬编码 1+图片数）。
    """
    operation = "evidence-catalog"
    require_docx(operation)
    payload_path = Path(args.input).expanduser().resolve()
    if not payload_path.is_file():
        fail(f"catalog file not found: {payload_path}", operation=operation)
    try:
        catalog = json.loads(payload_path.read_text(encoding="utf-8-sig"))
    except Exception as exc:
        fail(f"catalog json unreadable: {exc}", operation=operation)
    if not isinstance(catalog, dict) or not isinstance(catalog.get("rows"), list):
        fail("catalog must be an object with rows array", operation=operation)
    output = Path(args.output).expanduser().resolve()
    if output.suffix.lower() != ".docx":
        fail("output must end with .docx", operation=operation)
    headers = catalog.get("columns") or _EVIDENCE_CATALOG_HEADERS
    if not isinstance(headers, list) or len(headers) != 8:
        fail("evidence catalog requires exactly 8 columns", operation=operation)
    headers = [str(header) for header in headers]
    widths_module = _load_column_widths_module()
    raw_rows = catalog.get("rows") or []
    try:
        width_result = widths_module.calculate_widths({"headers": headers, "rows": raw_rows})
    except Exception as exc:
        fail(f"column width calculation failed: {exc}", operation=operation)
    widths = [int(value) for value in width_result["widths"]]
    if len(widths) != 8 or sum(widths) != int(widths_module.TOTAL_WIDTH):
        fail(f"column widths invalid: {widths}", operation=operation)

    doc = Document()
    section = doc.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(1.8)
    section.bottom_margin = Cm(1.8)
    section.left_margin = Cm(1.6)
    section.right_margin = Cm(1.6)
    title = str(catalog.get("title") or "证据目录")
    title_par = doc.add_paragraph()
    title_par.alignment = WD_ALIGN_PARAGRAPH.CENTER
    title_run = title_par.add_run(title)
    title_run.bold = True
    title_run.font.size = Pt(16)
    case_no = str(catalog.get("caseNo") or "")
    court = str(catalog.get("court") or "")
    # 未知案件信息留空：案号/法院为空时原样留空，不填数值或标题补造。
    doc.add_paragraph(f"案号：{case_no}　　法院：{court}")

    groups = catalog.get("groups") if isinstance(catalog.get("groups"), list) else []
    rows = raw_rows
    flat = bool(catalog.get("flat")) or not any(
        isinstance(group, dict) and (group.get("title") or group.get("proofPurpose")) for group in groups)
    sequence: list[tuple[str, Any]] = []
    used: set[int] = set()
    if flat:
        for row in rows:
            sequence.append(("item", row))
    else:
        for group in groups:
            if not isinstance(group, dict):
                continue
            group_title = str(group.get("title") or "")
            purpose = str(group.get("proofPurpose") or "")
            indexes = [index for index in (group.get("rowIndexes") or [])
                       if isinstance(index, int) and 0 <= index < len(rows)]
            if group_title:
                sequence.append(("group", group_title))
            for index in indexes:
                if index in used:
                    continue
                used.add(index)
                sequence.append(("item", rows[index]))
            if purpose:
                sequence.append(("group_end", f"以上证据证明：{purpose}"))
        for index, row in enumerate(rows):
            if index not in used:
                sequence.append(("item", row))

    table = doc.add_table(rows=1 + len(sequence), cols=8)
    try:
        table.style = "Table Grid"
    except Exception:
        pass
    header_cells = table.rows[0].cells
    for column, header in enumerate(headers):
        header_cells[column].text = header
        for paragraph in header_cells[column].paragraphs:
            for run in paragraph.runs:
                run.bold = True
                run.font.size = Pt(9.5)
    for offset, (kind, value) in enumerate(sequence, start=1):
        if kind == "item":
            values = _catalog_row_values(value)
            cells = table.rows[offset].cells
            for column in range(8):
                cells[column].text = values[column]
                for paragraph in cells[column].paragraphs:
                    for run in paragraph.runs:
                        run.font.size = Pt(9.5)
        else:
            merged = table.cell(offset, 0).merge(table.cell(offset, 7))
            merged.text = str(value)
            for paragraph in merged.paragraphs:
                for run in paragraph.runs:
                    run.bold = kind == "group"
                    run.font.size = Pt(9.5)
    _apply_table_widths(table, widths)
    for column in range(8):
        _set_cell_width(table.cell(0, column), widths[column])
    for offset, (kind, _value) in enumerate(sequence, start=1):
        if kind == "item":
            for column in range(8):
                _set_cell_width(table.cell(offset, column), widths[column])
        else:
            _set_cell_width(table.cell(offset, 0), sum(widths))

    attachments = catalog.get("attachments") if isinstance(catalog.get("attachments"), list) else []
    total_attachment_pages = 0
    image_width_emu = widths[3] * 635  # 90 分位「证明内容」列宽（twips → EMU），大图按列宽缩放
    usable_height_emu = int(Cm(24.0).emu)
    import base64
    from io import BytesIO
    from docx.shared import Emu
    try:
        from PIL import Image as PILImage
    except Exception:
        PILImage = None  # type: ignore[assignment]
    for attachment in attachments:
        if not isinstance(attachment, dict):
            continue
        source_id = str(attachment.get("sourceId") or "")
        pages = attachment.get("pages") if isinstance(attachment.get("pages"), list) else []
        for page in pages:
            if not isinstance(page, dict):
                continue
            page_no = int(page.get("page") or 0)
            raw = str(page.get("dataBase64") or "")
            try:
                image_bytes = base64.b64decode(raw, validate=True)
            except Exception as exc:
                fail(f"IMAGE_INVALID: 附件 {source_id} 第 {page_no} 页图片数据损坏：{exc}", operation=operation)
            if not image_bytes:
                fail(f"IMAGE_INVALID: 附件 {source_id} 第 {page_no} 页图片为空", operation=operation)
            if PILImage is None:
                fail("IMAGE_INVALID: PIL 不可用，无法校验附件图片", operation=operation)
            try:
                with PILImage.open(BytesIO(image_bytes)) as probe:
                    probe.verify()
                with PILImage.open(BytesIO(image_bytes)) as probe:
                    img_w, img_h = probe.size
            except Exception as exc:
                fail(f"IMAGE_INVALID: 附件 {source_id} 第 {page_no} 页图片损坏或无法解码：{exc}", operation=operation)
            if img_w <= 0 or img_h <= 0:
                fail(f"IMAGE_INVALID: 附件 {source_id} 第 {page_no} 页图片尺寸无效", operation=operation)
            caption_parts = [f"附件来源：{source_id}", f"第 {page_no} 页"]
            if page.get("segment") is not None:
                caption_parts.append(f"分段 {page.get('segment')}")
            if page.get("frame") is not None:
                caption_parts.append(f"帧 {page.get('frame')}")
            if page.get("time"):
                caption_parts.append(f"时间 {page.get('time')}")
            caption = "　".join(part for part in caption_parts if part)
            # 一页一图（原图/长图分段/PDF 页/视频选帧均独立分页）。
            scaled_height = int(img_h * (image_width_emu / max(1, img_w)))
            reserved = int(Cm(2.2).emu)
            max_chunk_height = max(1, usable_height_emu - reserved)
            if scaled_height <= max_chunk_height:
                chunks = [(0, img_h)]
            else:
                step = max(1, int(img_h * (max_chunk_height / scaled_height)))
                chunks = [(top, min(img_h, top + step)) for top in range(0, img_h, step)]
            for chunk_index, (top, bottom) in enumerate(chunks):
                doc.add_page_break()
                total_attachment_pages += 1
                if chunk_index == 0:
                    doc.add_paragraph(caption)
                else:
                    doc.add_paragraph(f"{caption}　分段续 {chunk_index + 1}/{len(chunks)}")
                if len(chunks) == 1:
                    stream = BytesIO(image_bytes)
                else:
                    with PILImage.open(BytesIO(image_bytes)) as source_img:
                        cropped = source_img.crop((0, top, img_w, bottom))
                        stream = BytesIO()
                        cropped.save(stream, format="PNG")
                    stream.seek(0)
                doc.add_picture(stream, width=Emu(image_width_emu))

    apply_footer_page_numbers(doc, {"format": "第 {page} 页"})
    try:
        doc.save(str(output))
        Document(str(output))
    except Exception as exc:
        fail(f"evidence catalog save failed: {exc}", operation=operation)
    emit({
        "status": "ok",
        "operation": operation,
        "output": str(output),
        "columns": len(headers),
        "widths": widths,
        "totalWidth": int(sum(widths)),
        "tableGridCols": len(headers),
        "rows": len(rows),
        "tableRows": 1 + len(sequence),
        "groups": sum(1 for kind, _value in sequence if kind == "group"),
        "groupEndRows": sum(1 for kind, _value in sequence if kind == "group_end"),
        "flat": flat,
        "attachments": len([item for item in attachments if isinstance(item, dict)]),
        "attachmentPages": total_attachment_pages,
        "imageWidthTwips": widths[3],
        "pageNumbering": "dynamic-field",
        "pageField": "PAGE",
        "caseNo": case_no,
        "court": court,
    })


def cmd_fields(args: argparse.Namespace) -> None:
    """P02-W52 (A0157): 抽取 DOCX 模板变量与出现位置（正文/表格/页眉/页脚）。"""
    operation = "fields"
    if DocxTemplate is None:
        unsupported(
            f"docxtpl engine unavailable in this runtime: {DOCXTPL_IMPORT_ERROR}",
            operation=operation,
            detail={"engine": "docxtpl", "reason": "docxtpl_dependency_missing"},
        )
    src = Path(args.input).expanduser().resolve()
    if not src.is_file():
        fail(f"input DOCX not found: {src}", operation=operation)
    try:
        tpl = DocxTemplate(str(src))
        # 用 docxtpl 原方法抽未声明变量（含 Jinja2 循环/条件/正文/表格/页眉变量）
        undeclared = sorted(str(v) for v in tpl.get_undeclared_template_variables())
    except Exception as exc:
        fail(f"DOCX template fields parse failed: {exc}", operation=operation)
    # 逐部件扫描出现位置（正文/表格/页眉/页脚），合并 {{ var }} 与 {% for x in var %} 命中
    var_re = re.compile(r"\{\{\s*([^{}|]+?)(?:\s*\|[^{}]*)?\s*\}\}")
    for_re = re.compile(r"\{%-?\s*for\s+\w+\s+in\s+([^\s%]+)\s*-?%\}")
    locations: dict[str, list[dict[str, str]]] = {}
    all_names: set[str] = set(undeclared)
    try:
        import xml.etree.ElementTree as ET
        with zipfile.ZipFile(src) as zf:
            for part_name in sorted(zf.namelist()):
                if not re.match(r"^word/(document|header\d*|footer\d*)\.xml$", part_name):
                    continue
                xml_bytes = zf.read(part_name)
                root = ET.fromstring(xml_bytes)
                ns_w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
                # Check body paragraphs and table cells separately
                def _scan_text(text: str, container: str) -> None:
                    for m in var_re.finditer(text):
                        raw = m.group(1).strip()
                        base = raw.split(".", 1)[0].strip()
                        if raw:
                            all_names.add(raw if "." not in raw else base)
                            key = raw if raw in all_names else base
                            locations.setdefault(key, []).append({"part": part_name, "container": container})
                    for m in for_re.finditer(text):
                        raw = m.group(1).strip().split(".", 1)[0].strip()
                        if raw:
                            all_names.add(raw)
                            locations.setdefault(raw, []).append({"part": part_name, "container": f"{container}:loop"})
                for p_el in root.iter(f"{ns_w}p"):
                    p_text = "".join(t.text or "" for t in p_el.iter(f"{ns_w}t"))
                    if p_text:
                        _scan_text(p_text, "paragraph")
                for tbl_el in root.iter(f"{ns_w}tbl"):
                    for tc_el in tbl_el.iter(f"{ns_w}tc"):
                        t_text = "".join(t.text or "" for t in tc_el.iter(f"{ns_w}t"))
                        if t_text:
                            _scan_text(t_text, "table")
    except Exception as exc:
        fail(f"DOCX XML location scan failed: {exc}", operation=operation)

    fields_out: list[dict[str, Any]] = []
    for name in sorted(all_names):
        if not name:
            continue
        locs = locations.get(name, [])
        # Deduplicate locations preserving order
        seen_locs: set[tuple[str, str]] = set()
        uniq_locs: list[dict[str, str]] = []
        for loc in locs:
            k = (loc["part"], loc["container"])
            if k not in seen_locs:
                seen_locs.add(k)
                uniq_locs.append(loc)
        is_loop = any(l["container"].endswith(":loop") for l in uniq_locs)
        fields_out.append({
            "id": name,
            "name": name,
            "label": name,
            "type": "list" if is_loop else "text",
            "required": True,
            "locations": uniq_locs,
        })
    emit({
        "status": "ok",
        "operation": operation,
        "engine": "docxtpl",
        "undeclared": undeclared,
        "fields": fields_out,
        "questions": [
            {
                "id": f["id"],
                "label": f["label"],
                "type": f["type"],
                "required": f["required"],
                "prompt": f"请填写「{f['label']}」",
                "locations": f["locations"],
            }
            for f in fields_out
        ],
    })


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Juscite deterministic DOCX worker")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("inspect")
    p.add_argument("--input", required=True)
    # P04-W12（A0648/G043）：可选取证读面——超链接目标/字体 run/批注修订清单；缺省关闭。
    p.add_argument("--artifact-details", action="store_true")
    p.set_defaults(func=cmd_inspect)

    p = sub.add_parser("normalize")
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--profile", choices=sorted(PROFILES), default="legal-default")
    p.add_argument("--scopes", default="page,styles,body,headings")
    p.add_argument("--allow-complex", action="store_true")
    # P04-W02（A0011）：显式横向输出副本；注意 --scopes page 的 profile 页面设置在其后
    # 生效（要横向请勿同时选 page scope）。
    p.add_argument("--landscape", action="store_true", help="输出副本横向（交换页宽高并设 orient=landscape），不影响输入原件")
    # P02-W02：主题叠加（字体/三色/字阶真实写入 styles；缺字体具名告警回落 profile 默认）。
    p.add_argument("--theme", default=None, help="主题 JSON 文件（font_east_asia/font_latin/body_color/primary_color/secondary_color/typescale）")
    p.set_defaults(func=cmd_normalize)

    p = sub.add_parser("page")
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--profile", choices=sorted(PROFILES), default="legal-default")
    p.add_argument("--top", type=float)
    p.add_argument("--bottom", type=float)
    p.add_argument("--left", type=float)
    p.add_argument("--right", type=float)
    p.add_argument("--header", type=float)
    p.add_argument("--footer", type=float)
    # P04-W02（A0011）：显式横向输出副本（--landscape 在 copy_for_output 处生效）。
    p.add_argument("--landscape", action="store_true", help="输出副本横向（交换页宽高并设 orient=landscape），不影响输入原件")
    p.set_defaults(func=cmd_page)

    p = sub.add_parser("replace")
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--old", required=True)
    p.add_argument("--new", required=True)
    p.add_argument("--allow-reflow", action="store_true")
    # P04-W02（A0011）：显式横向输出副本（--landscape 在 copy_for_output 处生效）。
    p.add_argument("--landscape", action="store_true", help="输出副本横向（交换页宽高并设 orient=landscape），不影响输入原件")
    p.set_defaults(func=cmd_replace)

    p = sub.add_parser("from-markdown")
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--profile", choices=sorted(PROFILES), default="legal-default")
    p.add_argument("--numbering", choices=("none", "contract"), default="none",
                   help="contract=显式编号模式：首 H1 题名不编号，H2 起程序计数（下级清零），"
                        "模型不给文字编号前缀；默认 none 保持现格式")
    # P02-W02：主题叠加（与 normalize 同参；缺字体具名告警回落 profile 默认）。
    p.add_argument("--theme", default=None, help="主题 JSON 文件（font_east_asia/font_latin/body_color/primary_color/secondary_color/typescale）")
    p.add_argument("--landscape", action="store_true", help="以横向页面创建新文档")
    p.set_defaults(func=cmd_from_markdown)

    p = sub.add_parser("fields")
    p.add_argument("--input", required=True, help="DOCX 模板路径（抽取 Jinja2 变量与出现位置）")
    p.set_defaults(func=cmd_fields)

    p = sub.add_parser("fields-validate")
    p.add_argument("--schema", required=True, help="字段元数据 JSON（fields[].validations）")
    p.add_argument("--values", required=True, help="输入值 JSON")
    p.set_defaults(func=cmd_fields_validate)

    p = sub.add_parser("legal-opinion")
    p.add_argument("--input", required=True, help="意见书素材 JSON")
    p.add_argument("--output", required=True)
    p.set_defaults(func=cmd_legal_opinion)

    p = sub.add_parser("case-ref-filing")
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--law-firm", default="")
    p.add_argument("--case-name", default="")
    p.add_argument("--case-no", default="")
    p.add_argument("--document-title", default="")
    p.set_defaults(func=cmd_case-ref_filing)

    p = sub.add_parser("format-audit")
    p.add_argument("--input", required=True)
    p.add_argument("--format-profile", choices=FORMAT_PROFILE_IDS, default="litigation")
    p.set_defaults(func=cmd_format_audit)

    p = sub.add_parser("format-normalize")
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--format-profile", choices=FORMAT_PROFILE_IDS, default="litigation")
    p.add_argument("--scopes", default="page,styles,body",
                   help="page=仅页面（节尺寸/边距），styles=docDefaults+样式，body=全部件段落/run")
    p.add_argument("--cleanup", default="",
                   help="逗号分隔清理项：fakeIndent,trailingSpace,emptyParagraph,fakeNumbering；"
                        "默认不清理——未选 cleanup 而可见文本改变将拒绝输出")
    p.set_defaults(func=cmd_format_normalize)

    p = sub.add_parser("word-to-markdown")
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--pandoc", default=None, help="显式 pandoc 可执行文件路径")
    p.set_defaults(func=cmd_word_to_markdown)

    p = sub.add_parser("template-fill")
    p.add_argument("--input", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--values", required=True)
    # P02-W01：纯 Jinja（循环/条件/表行）模板统一传 --engine docxtpl；缺省 auto
    # 按模板内 {{ }} 判 docxtpl、其余走 legacy（方括号/optional）。
    p.add_argument("--engine", choices=("auto", "legacy", "docxtpl"), default="auto",
                   help="docxtpl=纯 Jinja 语法（{{ }}/{%% %%}）；legacy=方括号标量替换；auto=按模板内 {{ }} 判定")
    # P04-W02（A0011）：显式横向输出副本（legacy 分支经 copy_for_output 生效）。
    p.add_argument("--landscape", action="store_true", help="输出副本横向（交换页宽高并设 orient=landscape），不影响输入原件")
    p.set_defaults(func=cmd_template_fill)

    # P03-W50 A1027：参考格式规范化——对齐仅限 --scope 选中源 section；页面几何/
    # 页眉脚取自参考件对应 section；--structure 结构识别 JSON 可选（乱序/重复/
    # 少返不错误套段）。
    p = sub.add_parser("reference-format")
    p.add_argument("--input", required=True)
    p.add_argument("--reference", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--scope", default="all",
                   help="逗号分隔 0-based 源 section 序号，或 all（默认与参考件逐一配对）")
    p.add_argument("--structure", default=None,
                   help="结构识别 JSON 文件（items:[{index,level,confidence?,source?}]）")
    p.set_defaults(func=cmd_reference_format)
    sub.add_parser("assemble_blocks").set_defaults(func=cmd_assemble_blocks)
    p = sub.add_parser("merge-docx")
    p.add_argument("--input", action="append", required=True)
    p.add_argument("--output", required=True)
    p.set_defaults(func=cmd_merge_docx)
    # P07-W07（A0232）：8 列证据目录 Word 出件（可选入口；既有模板调用不受影响）。
    p = sub.add_parser("evidence-catalog")
    p.add_argument("--input", required=True, help="cases 侧证据目录快照 JSON")
    p.add_argument("--output", required=True)
    p.set_defaults(func=cmd_evidence_catalog)
    return parser


def cmd_assemble_blocks(args: argparse.Namespace) -> None:
    """案件产出只在内存装配；注册与版本核对由案件、文书服务承担。"""
    import base64
    from io import BytesIO
    try:
        job = json.load(sys.stdin)
        output = BytesIO()
        target = job.get("format", "docx")
        if target == "xlsx":
            from openpyxl import Workbook
            from openpyxl.cell import WriteOnlyCell
            workbook = Workbook(write_only=True)
            sheet = workbook.create_sheet("案件历史")
            for row in job["rows"]:
                cells = []
                for text in row:
                    cell = WriteOnlyCell(sheet, value=str(text))
                    cell.data_type = "s"
                    cells.append(cell)
                sheet.append(cells)
            workbook.save(output)
        elif target == "pdf":
            from html import escape
            from reportlab.pdfbase import pdfmetrics
            from reportlab.pdfbase.cidfonts import UnicodeCIDFont
            from reportlab.lib.styles import ParagraphStyle
            from reportlab.platypus import Paragraph, SimpleDocTemplate
            from pypdf import PdfReader
            pdfmetrics.registerFont(UnicodeCIDFont("STSong-Light"))
            style = ParagraphStyle("记录", fontName="STSong-Light", fontSize=11, leading=18, wordWrap="CJK", spaceAfter=10)
            story = [Paragraph(escape(" · ".join(map(str, row))).replace("\n", "<br/>"), style) for row in job["rows"]]
            SimpleDocTemplate(output, title="案件历史").build(story)
            if not PdfReader(output).pages:
                raise ValueError("pdf")
        elif target == "docx":
            require_docx("assemble_blocks")
            doc = Document()
            profile = job["template"]
            if profile not in ("litigation", "legal-default", "academic"):
                raise ValueError("template")
            for block in job["blocks"]:
                kind = block["kind"]
                if kind == "heading":
                    doc.add_heading(block["text"], level=block.get("level", 1))
                elif kind == "text":
                    doc.add_paragraph(block["text"])
                elif kind == "page":
                    doc.add_page_break()
                elif kind == "table":
                    rows = block["rows"]
                    table = doc.add_table(rows=len(rows), cols=max(map(len, rows)), style="Table Grid")
                    for tr, row in zip(table.rows, rows):
                        for cell, text in zip(tr.cells, row):
                            cell.text = str(text)
                    table.rows[0]._tr.get_or_add_trPr().append(OxmlElement("w:tblHeader"))
                    doc.add_paragraph()
                elif kind == "image":
                    from PIL import Image
                    raw = base64.b64decode(block["base64"], validate=True)
                    with Image.open(BytesIO(raw), formats=("PNG", "JPEG")) as picture:
                        if picture.width * picture.height > 32000000:
                            raise ValueError("image")
                        width = min(14, 20 * picture.width / picture.height)
                        picture.verify()
                    doc.add_picture(BytesIO(raw), width=Cm(width))
                else:
                    raise ValueError("block")
            apply_profile(doc, profile, {"page", "styles"})
            apply_footer_page_numbers(doc, {"format": "— {page} —"})
            doc.core_properties.subject = job.get("sourceRevision", "")
            doc.save(output)
            Document(output)
        else:
            raise ValueError("format")
        if not 0 < len(output.getvalue()) <= 30 * 1024 * 1024:
            raise ValueError("size")
        emit({"status":"ok", "operation":"assemble_blocks", "contentBase64":base64.b64encode(output.getvalue()).decode("ascii")})
    except Exception as exc:
        fail(f"assemble_blocks_failed: {type(exc).__name__}", operation="assemble_blocks")


# ── P07-W14（K0426）：OOXML 有界抽取预检 ─────────────────────────────────────
# 原 legal-sidecar source_adapters._validate_archive_inventory/_xml（legal-sidecar
# src/legal-sidecar/source_adapters.py:1602-1654，见 PROVENANCE.md P07-W14 节）就近复制
# 并收口到本 worker 的输入外边界：固定上限只在这里一处（与 A0178 压缩包边界共用
# 同一组数值口径）；DOCX 读取前完整 ZIP inventory + XML 预算，全部只读不改原件，
# 每类违规具名 code。defusedxml==0.7.1 随 Office 离线依赖（requirements.txt）；
# 环境尚未装配该包时以标准库 ET + 显式 DTD/实体拒绝兜底（仍具名拒 DTD，不放宽）。
_MAX_ARCHIVE_MEMBERS = 20_000
_MAX_ARCHIVE_MEMBER_BYTES = 64 * 1024 * 1024
_MAX_ARCHIVE_EXPANDED_BYTES = 512 * 1024 * 1024
_MAX_COMPRESSION_RATIO = 200
_MAX_XML_NODES = 500_000
_MAX_XML_DEPTH = 256


class ArchivePreflightError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def _validate_archive_inventory(archive: zipfile.ZipFile, *, label: str = "DOCX") -> None:
    """完整 ZIP inventory：重复成员/路径穿越/符号链接/加密/名称非法/单体或累计超限/超压缩比分别具名拒绝。"""
    infos = archive.infolist()
    if not 1 <= len(infos) <= _MAX_ARCHIVE_MEMBERS:
        raise ArchivePreflightError("archive_member_count", f"{label}：ZIP 成员数超出上限（{len(infos)} > {_MAX_ARCHIVE_MEMBERS}）")
    names: set[str] = set()
    expanded_bytes = 0
    for info in infos:
        name = info.filename
        mode = info.external_attr >> 16
        if not name or path_is_traversal(name) or any(ord(c) < 32 or ord(c) == 127 for c in name):
            raise ArchivePreflightError("member_path_traversal", f"{label}：ZIP 成员路径非法或越界（{name!r}）")
        if stat.S_ISLNK(mode):
            raise ArchivePreflightError("member_symlink", f"{label}：ZIP 含符号链接成员（{name}）")
        if info.flag_bits & 0x1:
            raise ArchivePreflightError("member_encrypted", f"{label}：ZIP 含加密成员（{name}）")
        if name in names:
            raise ArchivePreflightError("member_duplicate", f"{label}：ZIP 含重复成员（{name}）")
        names.add(name)
        if info.is_dir():
            continue
        if info.file_size > _MAX_ARCHIVE_MEMBER_BYTES:
            raise ArchivePreflightError("member_too_large", f"{label}：ZIP 成员解压体积超限（{name}）")
        if info.compress_size and info.file_size / info.compress_size > _MAX_COMPRESSION_RATIO:
            raise ArchivePreflightError("member_compression_ratio", f"{label}：ZIP 成员压缩比异常（{name}）")
        expanded_bytes += info.file_size
        if expanded_bytes > _MAX_ARCHIVE_EXPANDED_BYTES:
            raise ArchivePreflightError("archive_expanded_too_large", f"{label}：ZIP 累计解压体积超限（{name}）")


def path_is_traversal(name: str) -> bool:
    if name.startswith("/") or "\\" in name or ":" in name:
        return True
    return any(part in ("..", ".") for part in name.split("/"))


def _xml_parse(payload: bytes, *, label: str) -> Any:
    """有界 XML 解析：体积/DTD/实体/节点数/深度分别具名；只读不写。"""
    if len(payload) > _MAX_ARCHIVE_MEMBER_BYTES:
        raise ArchivePreflightError("xml_too_large", f"{label}：XML 部件超过字节上限")
    try:
        from defusedxml import ElementTree as DefusedET  # type: ignore
        from defusedxml.common import DefusedXmlException  # type: ignore
    except Exception:  # 环境未装配 defusedxml：标准库 ET + 显式 DTD/实体拒绝兜底
        import xml.etree.ElementTree as ET
        upper = payload.upper()
        if b"<!DOCTYPE" in upper or b"<!ENTITY" in upper:
            raise ArchivePreflightError("xml_dtd_forbidden", f"{label}：XML 含 DTD/实体声明，拒绝解析")
        try:
            root = ET.fromstring(payload)
        except ET.ParseError as error:
            raise ArchivePreflightError("xml_invalid", f"{label}：XML 无法解析（{error}）") from error
    else:
        try:
            root = DefusedET.fromstring(payload)
        except DefusedXmlException as error:
            raise ArchivePreflightError("xml_dtd_forbidden", f"{label}：XML 含 DTD/实体/外部引用，拒绝解析") from error
        except Exception as error:
            raise ArchivePreflightError("xml_invalid", f"{label}：XML 无法解析（{type(error).__name__}）") from error
    node_count = 0
    stack = [(root, 1)]
    while stack:
        node, depth = stack.pop()
        node_count += 1
        if node_count > _MAX_XML_NODES:
            raise ArchivePreflightError("xml_node_limit", f"{label}：XML 节点数超过上限")
        children = list(node)
        if children and depth >= _MAX_XML_DEPTH:
            raise ArchivePreflightError("xml_depth_limit", f"{label}：XML 嵌套深度超过上限")
        stack.extend((child, depth + 1) for child in children)
    return root


def preflight_ooxml(path: str | Path) -> None:
    """DOCX 读取前外边界预检（只读）：ZIP inventory + 全部 XML/rels 有界解析。"""
    target = Path(path)
    label = target.name or str(target)
    try:
        with zipfile.ZipFile(target) as archive:
            _validate_archive_inventory(archive, label=label)
            xml_names = [n for n in archive.namelist() if n.lower().endswith((".xml", ".rels"))]
            if "word/document.xml" not in archive.namelist():
                raise ArchivePreflightError("archive_invalid", f"{label}：缺少 word/document.xml，不是 DOCX 包")
            for name in xml_names:
                _xml_parse(archive.read(name), label=f"{label}:{name}")
    except ArchivePreflightError:
        raise
    except zipfile.BadZipFile as error:
        raise ArchivePreflightError("archive_invalid", f"{label}：不是有效 ZIP/DOCX 容器") from error
    except OSError as error:
        raise ArchivePreflightError("archive_unreadable", f"{label}：无法读取（{type(error).__name__}）") from error


def _preflight_cli_inputs(args: argparse.Namespace) -> None:
    """主入口读 path 之后、打开 zip 之前：对 .docx 输入/参照路径跑有界预检。"""
    candidates: list[str] = []
    for attr in ("input", "reference"):
        value = getattr(args, attr, None)
        if isinstance(value, str):
            candidates.append(value)
        elif isinstance(value, (list, tuple)):
            candidates.extend(str(item) for item in value if isinstance(item, str))
    for value in candidates:
        if value.lower().endswith(".docx") and Path(value).is_file():
            preflight_ooxml(value)


def main() -> None:
    # P03-W50：--selfcheck 受管环境自检（子命令解析前截获；施工单第五节检查入口）。
    if "--selfcheck" in sys.argv[1:]:
        _selfcheck()
    # P07-W07（A0232）：可选入口 --evidence-catalog <catalog.json> 等价于
    # evidence-catalog --input <catalog.json>（其余 --output 参数原样透传）。
    if "--evidence-catalog" in sys.argv[1:]:
        index = sys.argv.index("--evidence-catalog")
        catalog_path = sys.argv[index + 1] if index + 1 < len(sys.argv) and not sys.argv[index + 1].startswith("--") else ""
        rest = sys.argv[1:index] + (sys.argv[index + 2:] if catalog_path else sys.argv[index + 1:])
        sys.argv = [sys.argv[0], "evidence-catalog", "--input", catalog_path, *rest]
    args = build_parser().parse_args()
    try:
        _preflight_cli_inputs(args)
    except ArchivePreflightError as error:
        emit({"status": "error", "operation": args.command, "code": error.code, "error": error.message}, 1)
    args.func(args)


if __name__ == "__main__":
    main()
