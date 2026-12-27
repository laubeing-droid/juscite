#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
民事起诉状 Word 文档生成脚本

使用方式：
    1) python3 generate_complaint.py --input data.json --output /path/to/out.docx
    2) python3 generate_complaint.py --output /path/to/out.docx < data.json
    3) python3 generate_complaint.py --input data.json
JSON 输入字段说明详见 references/script-usage.md
"""

from __future__ import annotations

import argparse
import sys
from datetime import datetime
from pathlib import Path

_SCRIPT_DIR = str(Path(__file__).resolve().parent)
_ASSETS_DIR = str(Path(__file__).resolve().parents[2])
for _p in (_ASSETS_DIR, _SCRIPT_DIR):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from _common.docx_common import set_page_a4, set_paragraph_spacing, set_run_font as _common_set_run_font  # noqa: E402
from complaint_common import (  # noqa: E402
    format_party_text as _format_party_text,
    load_json_arg_or_stdin,
    require_docx,
    resolve_output_path,
    short_name as _short_name,
    validate_complaint_data,
)

TITLE_FONT_CANDIDATES = ["微软雅黑", "Microsoft YaHei", "黑体", "SimHei", "宋体", "SimSun"]
HEADING_FONT_CANDIDATES = ["仿宋_GB2312", "仿宋", "FangSong", "FangSong_GB2312", "STFangsong", "宋体", "SimSun"]
BODY_FONT_CANDIDATES = ["仿宋_GB2312", "仿宋", "FangSong", "FangSong_GB2312", "STFangsong", "宋体", "SimSun"]

TITLE_SIZE_PT = 16
HEADING_SIZE_PT = 14
BODY_SIZE_PT = 14
INDENT_2_CHARS_PT = 28


def _set_run_font(run, east_asia_fonts, ascii_font="Times New Roman", size_pt=14, bold=None):
    """设置 run 的字体（中文用 east_asia 首项，西文用 ascii）。"""
    from docx.oxml.ns import qn

    _common_set_run_font(run, east_asia=east_asia_fonts[0], latin=ascii_font, size_pt=size_pt, bold=bold)
    rfonts = run._element.get_or_add_rPr().rFonts
    for attr in ("w:ascii", "w:hAnsi", "w:cs"):
        rfonts.set(qn(attr), ascii_font)


def _set_paper_and_margins(doc):
    """设置 A4 纸张与页边距（上下 2.54cm，左右 3.17cm）。"""
    set_page_a4(doc, top_cm=2.54, bottom_cm=2.54, left_cm=3.17, right_cm=3.17)


def _add_styled_paragraph(
    doc, text, *, alignment=None, indent_pt=None, space_before=0, space_after=0,
    line_spacing=1.5, fonts=BODY_FONT_CANDIDATES, size_pt=BODY_SIZE_PT, bold=False,
):
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Cm, Pt

    p = doc.add_paragraph()
    p.alignment = alignment if alignment is not None else WD_ALIGN_PARAGRAPH.LEFT
    set_paragraph_spacing(p, before_pt=space_before, after_pt=space_after, line_spacing=line_spacing)
    if indent_pt is not None:
        p.paragraph_format.first_line_indent = Pt(indent_pt) if indent_pt else Cm(0)
    run = p.add_run(text)
    _set_run_font(run, fonts, size_pt=size_pt, bold=bold)
    return p


def _add_blank_line(doc, size_pt=BODY_SIZE_PT):
    return _add_styled_paragraph(doc, "", size_pt=size_pt)


def _add_title(doc, text="民事起诉状"):
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_LINE_SPACING

    p = _add_styled_paragraph(
        doc, text, alignment=WD_ALIGN_PARAGRAPH.CENTER, space_after=12,
        line_spacing=None, fonts=TITLE_FONT_CANDIDATES, size_pt=TITLE_SIZE_PT, bold=True,
    )
    p.paragraph_format.line_spacing_rule = WD_LINE_SPACING.SINGLE
    return p


def _add_section_heading(doc, text):
    return _add_styled_paragraph(
        doc, text, indent_pt=INDENT_2_CHARS_PT, space_before=4, space_after=2,
        fonts=HEADING_FONT_CANDIDATES, size_pt=HEADING_SIZE_PT, bold=True,
    )


def _add_labeled_paragraph(doc, label, value, space_after=2):
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Pt

    p = doc.add_paragraph()
    p.alignment = WD_ALIGN_PARAGRAPH.LEFT
    set_paragraph_spacing(p, before_pt=0, after_pt=space_after, line_spacing=1.5)
    p.paragraph_format.first_line_indent = Pt(INDENT_2_CHARS_PT)
    _set_run_font(p.add_run(label), BODY_FONT_CANDIDATES, size_pt=BODY_SIZE_PT, bold=True)
    _set_run_font(p.add_run(value), BODY_FONT_CANDIDATES, size_pt=BODY_SIZE_PT)
    return p


def _add_cause_line(doc, cause_text):
    return _add_labeled_paragraph(doc, "案由：", cause_text)


def _add_body_paragraph(doc, text, indent=True, alignment=None):
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    align = alignment if alignment is not None else WD_ALIGN_PARAGRAPH.JUSTIFY
    return _add_styled_paragraph(doc, text, alignment=align, indent_pt=INDENT_2_CHARS_PT if indent else 0)


def _add_party_block(doc, role_label, party):
    """渲染当事人信息块；第一行角色标签加粗，后续行正常字重。"""
    lines = _format_party_text(role_label, party)
    if isinstance(lines, str):
        lines = [lines]
    label_prefix = f"{role_label}："
    paragraphs = []
    for idx, line_text in enumerate(lines):
        if idx == 0 and line_text.startswith(label_prefix):
            p = _add_labeled_paragraph(doc, label_prefix, line_text[len(label_prefix):])
        else:
            p = _add_styled_paragraph(doc, line_text, indent_pt=INDENT_2_CHARS_PT, space_after=2)
        paragraphs.append(p)
    return paragraphs[0] if paragraphs else None


def _validate(data):
    validate_complaint_data(
        data,
        required_top=("court", "plaintiffs", "defendants", "case_cause", "claims", "facts_and_reasons", "filing_date"),
        list_fields=("plaintiffs", "defendants", "claims"),
        require_claims=True,
    )


def _default_filename(data, mode="court"):
    p_name = _short_name((data.get("plaintiffs") or [{}])[0])
    d_name = _short_name((data.get("defendants") or [{}])[0])
    cause = data.get("case_cause", "民事纠纷")
    today = datetime.now().strftime("%Y%m%d")
    if mode == "arbitration":
        return f"仲裁申请书-{p_name}与{d_name}-{cause}-{today}.docx"
    return f"民事起诉状-{p_name}诉{d_name}-{cause}-{today}.docx"


def _split_paragraphs(text):
    if not text:
        return []
    return [c for c in (s.strip() for s in str(text).replace("\r\n", "\n").split("\n\n")) if c]


def _add_closing_and_signatures(doc, data, claimant_label):
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    _add_styled_paragraph(doc, "此致", indent_pt=INDENT_2_CHARS_PT)
    _add_styled_paragraph(doc, data.get("court", "") or "", indent_pt=0)
    _add_blank_line(doc)
    _add_blank_line(doc)
    for plaintiff in data.get("plaintiffs", []):
        name = plaintiff.get("name", "")
        if not name:
            continue
        ptype = plaintiff.get("type", "natural_person")
        if ptype in ("legal_person", "unincorporated"):
            _add_styled_paragraph(doc, f"{claimant_label}（盖章）：{name}", alignment=WD_ALIGN_PARAGRAPH.RIGHT, indent_pt=0)
            default_title = "法定代表人" if ptype == "legal_person" else "执行事务合伙人"
            rep_title = plaintiff.get("legal_rep_title", default_title)
            _add_styled_paragraph(doc, f"{rep_title}（签字）：          ", alignment=WD_ALIGN_PARAGRAPH.RIGHT, indent_pt=0)
        elif ptype == "individual_business":
            operator = plaintiff.get("operator_name", "") or name
            _add_styled_paragraph(doc, f"{claimant_label}（签字）：{operator}", alignment=WD_ALIGN_PARAGRAPH.RIGHT, indent_pt=0)
        else:
            _add_styled_paragraph(doc, f"{claimant_label}（签字）：{name}", alignment=WD_ALIGN_PARAGRAPH.RIGHT, indent_pt=0)
    _add_styled_paragraph(doc, data.get("filing_date", "") or "", alignment=WD_ALIGN_PARAGRAPH.RIGHT, indent_pt=0)


def build_document(data, output_path, mode="court"):
    docx = require_docx()
    doc = docx.Document()
    _set_paper_and_margins(doc)
    is_arb = mode == "arbitration"
    claimant_label = "申请人" if is_arb else "原告"
    respondent_label = "被申请人" if is_arb else "被告"

    _add_title(doc, "仲裁申请书" if is_arb else "民事起诉状")
    for role, key in ((claimant_label, "plaintiffs"), (respondent_label, "defendants"), ("第三人", "third_parties")):
        for party in data.get(key) or []:
            _add_party_block(doc, role, party)
    _add_blank_line(doc)

    if data.get("case_cause"):
        _add_cause_line(doc, data["case_cause"])
        _add_blank_line(doc)

    _add_section_heading(doc, "仲裁请求" if is_arb else "诉讼请求")
    for claim in data.get("claims", []):
        _add_body_paragraph(doc, claim, indent=True)
    _add_blank_line(doc)

    _add_section_heading(doc, "事实和理由")
    for para in _split_paragraphs(data.get("facts_and_reasons", "")):
        _add_body_paragraph(doc, para, indent=True)
    for opt_key in ("evidence_hint", "legal_basis"):
        if data.get(opt_key):
            _add_body_paragraph(doc, data[opt_key], indent=True)
    _add_blank_line(doc)

    _add_closing_and_signatures(doc, data, claimant_label)
    _add_blank_line(doc)

    attachments = data.get("attachments") or []
    if attachments:
        _add_section_heading(doc, "附件")
        for idx, att in enumerate(attachments, start=1):
            _add_body_paragraph(doc, f"{idx}. {att}", indent=True)

    doc.save(output_path)
    return output_path


def main():
    parser = argparse.ArgumentParser(description="民事起诉状 / 仲裁申请书 Word 生成器")
    parser.add_argument("--input", "-i", help="JSON 输入文件路径；不指定则从 stdin 读取")
    parser.add_argument("--output", "-o", help="输出 docx 文件路径；不指定则按规则自动命名")
    parser.add_argument("--output-dir", "-d", default=".", help="自动命名时使用的目录（默认当前目录）")
    parser.add_argument(
        "--mode", "-m", choices=["court", "arbitration"], default="court",
        help="文书模式：court=民事起诉状（默认）；arbitration=仲裁申请书",
    )
    args = parser.parse_args()
    data = load_json_arg_or_stdin(args.input)
    _validate(data)
    output_path = resolve_output_path(args.output, args.output_dir, lambda: _default_filename(data, args.mode))
    try:
        build_document(data, output_path, mode=args.mode)
    except SystemExit:
        raise
    except Exception as exc:
        sys.stderr.write(f"[错误] 文档生成失败：{type(exc).__name__}: {exc}\n")
        sys.exit(4)
    sys.stdout.write(f"{output_path}\n")


if __name__ == "__main__":
    main()
