#!/usr/bin/env python3
"""Generate a DOCX civil appeal petition with precise formatting.

Usage:
  python3 scripts/generate_appeal_docx.py --json data.json --output "民事上诉状.docx"
  python3 scripts/generate_appeal_docx.py --appellant "..." --appellee "..." ... --output "民事上诉状.docx"
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, List, Optional

_ASSETS_DIR = str(Path(__file__).resolve().parents[2])
if _ASSETS_DIR not in sys.path:
    sys.path.insert(0, _ASSETS_DIR)

from _common.docx_common import (  # noqa: E402
    set_page_a4,
    set_paragraph_spacing as _common_set_paragraph_spacing,
    set_run_font as _common_set_run_font,
)


def _require_docx():
    try:
        import docx
        return docx
    except ImportError as exc:
        raise SystemExit(
            "Missing dependency: python-docx. Install it with: "
            "python3 -m pip install python-docx"
        ) from exc


def hex_to_rgb(hex_color: str) -> tuple:
    """Convert hex color to RGB tuple"""
    hex_color = hex_color.lstrip("#")
    return tuple(int(hex_color[i:i + 2], 16) for i in (0, 2, 4))


def set_run_font(run, size: int = 12, bold: bool = False, font_name: str = "宋体", color: Optional[str] = None) -> None:
    """设置字体样式"""
    from docx.oxml.ns import qn

    rgb = hex_to_rgb(color) if color else None
    _common_set_run_font(run, east_asia=font_name, latin=font_name, size_pt=size, bold=bold, rgb=rgb)
    rfonts = run._element.get_or_add_rPr().rFonts
    rfonts.set(qn("w:ascii"), "Times New Roman")
    rfonts.set(qn("w:hAnsi"), "Times New Roman")


def set_paragraph_spacing(
    paragraph, before: float = 0, after: float = 6,
    line_spacing: float = 1.5, first_line_indent: Optional[float] = None,
) -> None:
    """设置段落间距"""
    from docx.shared import Cm

    _common_set_paragraph_spacing(paragraph, before_pt=before, after_pt=after, line_spacing=line_spacing)
    if first_line_indent is not None:
        paragraph.paragraph_format.first_line_indent = Cm(first_line_indent)


def _set_xml_alignment(paragraph, val: str) -> None:
    from docx.oxml.ns import qn

    p_pr = paragraph._p.get_or_add_pPr()
    p_pr.append(p_pr.makeelement(qn("w:jc"), {qn("w:val"): val}))


def add_centered_title(document, title: str) -> None:
    """添加标题（居中，宋体，二号=22pt）"""
    paragraph = document.add_paragraph()
    set_paragraph_spacing(paragraph, before=0, after=12, line_spacing=1.0)
    _set_xml_alignment(paragraph, "center")
    set_run_font(paragraph.add_run(title), size=22, bold=True, font_name="宋体")


def add_paragraph(
    document, text: str, font_size: int = 16, font_name: str = "仿宋",
    bold: bool = False, alignment=None, first_line_indent: Optional[float] = 2.0,
    before: float = 0, after: float = 6, line_spacing: float = 1.5,
) -> None:
    """添加普通段落"""
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    align = alignment if alignment is not None else WD_ALIGN_PARAGRAPH.LEFT
    paragraph = document.add_paragraph()
    paragraph.alignment = align
    indent = first_line_indent if align == WD_ALIGN_PARAGRAPH.LEFT else None
    set_paragraph_spacing(paragraph, before=before, after=after, line_spacing=line_spacing, first_line_indent=indent)
    set_run_font(paragraph.add_run(text), size=font_size, bold=bold, font_name=font_name)


def add_right_aligned_block(
    document, lines: List[str], font_size: int = 16, font_name: str = "仿宋",
    before: float = 12, after: float = 6,
) -> None:
    """添加右对齐文本块（用于尾部）"""
    from docx.shared import Pt

    for line in lines:
        paragraph = document.add_paragraph()
        if line is None or line.strip() == "":
            paragraph.paragraph_format.space_before = Pt(0)
            paragraph.paragraph_format.space_after = Pt(6)
            continue
        paragraph.paragraph_format.space_before = Pt(before)
        paragraph.paragraph_format.space_after = Pt(after)
        _set_xml_alignment(paragraph, "right")
        set_run_font(paragraph.add_run(line), size=font_size, font_name=font_name)
        before = 0


def _add_appeal_body(document, data: Dict) -> None:
    if data.get("appellant"):
        add_paragraph(document, data["appellant"], first_line_indent=0, after=6)
    if data.get("appellee"):
        add_paragraph(document, data["appellee"], first_line_indent=0, after=12)

    judgment_type = data.get("judgment-type", "判决")
    if judgment_type not in ("判决", "裁定"):
        judgment_type = "判决"
    appeal_intro = (
        f"上诉人因与被上诉人{data.get('cause', '【案由待补充】')}一案，"
        f"不服{data.get('first-court', '【一审法院待补充】')}"
        f"于{data.get('judgment-date', '【裁判日期待补充】')}作出的"
        f"{data.get('case-no', '【案号待补充】')}民事{judgment_type}，现依法提起上诉。"
    )
    add_paragraph(document, appeal_intro, first_line_indent=2.0, after=12)

    add_paragraph(document, "上诉请求", font_size=14, bold=True, font_name="黑体", first_line_indent=0, after=6)
    for req_line in (data.get("requests") or "").strip().split("\n"):
        if req_line.strip():
            add_paragraph(document, req_line.strip(), first_line_indent=2.0, after=6)

    add_paragraph(document, "事实与理由", font_size=14, bold=True, font_name="黑体", first_line_indent=0, before=12, after=6)
    for para in (data.get("reasons") or "").strip().split("\n\n"):
        if para.strip():
            add_paragraph(document, para.strip(), first_line_indent=2.0, after=6)


def _add_appeal_tail(document, data: Dict) -> None:
    add_paragraph(document, "", first_line_indent=0, before=24, after=0)
    right_lines = [
        "此致", "",
        data.get("appeal-court", "【二审法院待补充】"), "",
        data.get("signature", "上诉人：【签名/盖章待补充】"), "",
        data.get("date", "【日期待补充】"), "",
        data.get("copies", "附：本上诉状副本【】份"),
    ]
    add_right_aligned_block(document, right_lines, before=0, after=6)


def generate_appeal_docx(data: Dict, output_path: str) -> str:
    """生成民事上诉状Word文档"""
    docx = _require_docx()
    document = docx.Document()
    set_page_a4(document, top_cm=3.7, bottom_cm=3.5, left_cm=2.8, right_cm=2.6)
    add_centered_title(document, "民事上诉状")
    _add_appeal_body(document, data)
    _add_appeal_tail(document, data)

    out_path = Path(output_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    document.save(str(out_path))
    return str(out_path)


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="生成民事上诉状Word文档")
    parser.add_argument("--json", type=str, help="JSON格式输入（文件或字符串）")
    parser.add_argument("--output", type=str, required=True, help="输出文件路径")
    for flag, help_text in (
        ("--appellant", "上诉人信息"), ("--appellee", "被上诉人信息"), ("--cause", "案由"),
        ("--first-court", "一审法院"), ("--case-no", "一审案号"), ("--judgment-date", "裁判日期"),
        ("--appeal-court", "二审法院"), ("--requests", "上诉请求（多行用\\n分隔）"),
        ("--reasons", "事实与理由（多段落用\\n\\n分隔）"), ("--signature", "签名"),
        ("--date", "日期"), ("--copies", "副本份数"),
    ):
        parser.add_argument(flag, type=str, help=help_text)
    parser.add_argument(
        "--judgment-type", type=str, choices=["判决", "裁定"], default="判决",
        help="一审裁判类型：判决（默认）或裁定，用于上诉起因句渲染",
    )
    return parser


def main():
    args = _build_parser().parse_args()
    if args.json:
        json_path = Path(args.json)
        data = json.loads(json_path.read_text(encoding="utf-8")) if json_path.exists() else json.loads(args.json)
    else:
        data = {
            "appellant": args.appellant, "appellee": args.appellee, "cause": args.cause,
            "first-court": args.first_court, "case-no": args.case_no, "judgment-date": args.judgment_date,
            "appeal-court": args.appeal_court, "requests": args.requests, "reasons": args.reasons,
            "signature": args.signature, "date": args.date, "copies": args.copies,
            "judgment-type": args.judgment_type,
        }
    output_file = generate_appeal_docx(data, args.output)
    print(f"✓ 民事上诉状已生成：{output_file}")


if __name__ == "__main__":
    main()
