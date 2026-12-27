#!/usr/bin/env python3
"""Generate a professionally formatted Chinese legal case retrieval report."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from _common.docx_common import set_page_a4, set_run_font as _common_set_run_font  # noqa: E402
from _common.validator_common import load_json_file  # noqa: E402

MISSING = "检索结果未提供"
BODY_FONT = os.environ.get("LAWDING_DOCX_BODY_FONT", "Songti SC")
HEADING_FONT = os.environ.get("LAWDING_DOCX_HEADING_FONT", "Heiti SC")
_FONT_KEYS = ("w:ascii", "w:hAnsi", "w:eastAsia", "w:cs")


def text(value: Any) -> str:
    if value is None:
        return MISSING
    if isinstance(value, list):
        items = [str(item).strip() for item in value if str(item).strip()]
        return "、".join(items) if items else MISSING
    return str(value).strip() or MISSING


def case_fingerprint(cases: list[dict[str, Any]]) -> str:
    canonical = [
        {k: str(case.get(k) or "") for k in ("case_id", "title", "case_no", "court", "decision_date")}
        for case in cases
    ]
    return hashlib.sha256(json.dumps(canonical, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).hexdigest()


def set_run_font(run, chinese: str = BODY_FONT, size: float = 12, bold: bool | None = None):
    from docx.oxml.ns import qn

    _common_set_run_font(run, east_asia=chinese, latin=chinese, size_pt=size, bold=bold)
    fonts = run._element.get_or_add_rPr().get_or_add_rFonts()
    for key in _FONT_KEYS:
        fonts.set(qn(key), chinese)


def _apply_style_font(style, font: str, size: float, bold: bool | None = None, black: bool = False) -> None:
    from docx.oxml.ns import qn
    from docx.shared import Pt, RGBColor

    style.font.name, style.font.size = font, Pt(size)
    if bold is not None:
        style.font.bold = bold
    if black:
        style.font.color.rgb = RGBColor(0, 0, 0)
    fonts = style._element.get_or_add_rPr().get_or_add_rFonts()
    for key in _FONT_KEYS:
        fonts.set(qn(key), font)


def configure_styles(document) -> None:
    from docx.enum.style import WD_STYLE_TYPE
    from docx.enum.text import WD_LINE_SPACING
    from docx.oxml.ns import qn
    from docx.shared import Cm, Pt

    styles = document.styles
    normal = styles["Normal"]
    _apply_style_font(normal, BODY_FONT, 12)
    normal.paragraph_format.line_spacing_rule = WD_LINE_SPACING.ONE_POINT_FIVE
    normal.paragraph_format.space_after = Pt(6)

    for name, font, size in (("Title", BODY_FONT, 22), ("Heading 1", HEADING_FONT, 16), ("Heading 2", HEADING_FONT, 14), ("Heading 3", HEADING_FONT, 12)):
        style = styles[name]
        _apply_style_font(style, font, size, bold=True, black=True)
        style.paragraph_format.space_before, style.paragraph_format.space_after = Pt(12), Pt(6)
        ppr = style._element.get_or_add_pPr()
        border = ppr.find(qn("w:pBdr"))
        if border is not None:
            ppr.remove(border)

    if "Case Quote" not in styles:
        quote = styles.add_style("Case Quote", WD_STYLE_TYPE.PARAGRAPH)
        quote.base_style = normal
        quote.paragraph_format.left_indent = quote.paragraph_format.right_indent = Cm(0.74)
        quote.paragraph_format.space_before, quote.paragraph_format.space_after = Pt(4), Pt(8)
        _apply_style_font(quote, BODY_FONT, 11)


def add_page_number(paragraph) -> None:
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = paragraph.add_run()
    elems = []
    for tag, attr, val, txt in (
        ("w:fldChar", "w:fldCharType", "begin", None),
        ("w:instrText", "xml:space", "preserve", " PAGE "),
        ("w:fldChar", "w:fldCharType", "end", None),
    ):
        el = OxmlElement(tag)
        el.set(qn(attr), val)
        if txt:
            el.text = txt
        elems.append(el)
    run._r.extend(elems)


def add_bullet(document, value: Any) -> None:
    document.add_paragraph(style="List Bullet").add_run(text(value))


def add_numbered_items(document, values: Any, empty_message: str) -> None:
    from docx.shared import Cm

    if not isinstance(values, list) or not values:
        document.add_paragraph(empty_message)
        return
    for index, item in enumerate(values, start=1):
        p = document.add_paragraph()
        p.paragraph_format.left_indent, p.paragraph_format.first_line_indent = Cm(0.74), Cm(-0.74)
        p.add_run(f"{index}. {text(item)}")


def add_info_table(document, rows: list[tuple[str, Any]]) -> None:
    from docx.enum.table import WD_CELL_VERTICAL_ALIGNMENT
    from docx.shared import Cm

    table = document.add_table(rows=0, cols=2)
    table.style, table.autofit = "Table Grid", False
    for label, value in rows:
        cells = table.add_row().cells
        cells[0].width, cells[1].width = Cm(3.4), Cm(12.2)
        cells[0].vertical_alignment = cells[1].vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.CENTER
        cells[0].text, cells[1].text = label, text(value)
        for run in cells[0].paragraphs[0].runs:
            set_run_font(run, chinese=HEADING_FONT, size=10.5, bold=True)
        for run in cells[1].paragraphs[0].runs:
            set_run_font(run, size=10.5)


def add_constraints(document, constraints: dict[str, Any]) -> None:
    date_from = str(constraints.get("date_from") or "").strip()
    date_to = str(constraints.get("date_to") or "").strip()
    regions, levels, other = constraints.get("regions") or [], constraints.get("court_levels") or [], constraints.get("other") or []
    add_bullet(document, f"时间限制：{date_from or '未设定'} 至 {date_to or '未设定'}")
    add_bullet(document, f"地域限制：{text(regions) if regions else '未设定特定地域限制'}")
    add_bullet(document, f"法院层级：{text(levels) if levels else '未设定特定法院层级'}")
    if other:
        add_bullet(document, f"其他明确约束：{text(other)}")


def _init_document(report: dict[str, Any], cases: list[dict[str, Any]], title: str):
    from docx import Document
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Cm

    document = Document()
    configure_styles(document)
    section = set_page_a4(document, top_cm=2.5, bottom_cm=2.5, left_cm=2.7, right_cm=2.5)
    section.header_distance = section.footer_distance = Cm(1.2)

    props = document.core_properties
    props.title, props.subject, props.author = title, text(report.get("matter")), text(report.get("prepared_by"))
    props.comments = f"lawd-case-set-sha256={case_fingerprint(cases)};count={len(cases)}"

    header = section.header.paragraphs[0]
    header.text, header.alignment = title, WD_ALIGN_PARAGRAPH.CENTER
    for run in header.runs:
        set_run_font(run, chinese=BODY_FONT, size=9)
    add_page_number(section.footer.paragraphs[0])
    return document


def _add_cover(document, report: dict[str, Any], title: str) -> None:
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    p = document.add_paragraph(style="Title")
    p.alignment = WD_ALIGN_PARAGRAPH.CENTER
    p.add_run(title)
    if report.get("matter"):
        sub = document.add_paragraph()
        sub.alignment = WD_ALIGN_PARAGRAPH.CENTER
        set_run_font(sub.add_run(text(report.get("matter"))), chinese=HEADING_FONT, size=14)
    document.add_paragraph()
    add_info_table(document, [
        ("制作主体", report.get("prepared_by")), ("制作日期", report.get("prepared_at")),
        ("数据来源", report.get("data_source")), ("检索日期", report.get("retrieved_at")),
    ])
    document.add_page_break()


def _add_cases_section(document, cases: list[dict[str, Any]]) -> None:
    document.add_heading("四、检索内容", level=1)
    for index, case in enumerate(cases, start=1):
        document.add_heading(f"{index}. {text(case.get('title'))}【案号：{text(case.get('case_no'))}】", level=2)
        add_info_table(document, [
            ("审理法院", case.get("court")), ("裁判日期", case.get("decision_date")),
            ("审判人员", case.get("judges")), ("数据来源", case.get("source_url")),
            ("原始记录定位", case.get("raw_record_locator")),
        ])
        for heading, key in (("基本案情", "facts"), ("裁判要旨", "holding")):
            document.add_heading(heading, level=3)
            document.add_paragraph(text(case.get(key)))
        document.add_heading("裁判观点", level=3)
        reasoning = str(case.get("court_reasoning_quote") or "").strip()
        document.add_paragraph(reasoning or "该案例未提供‘本院认为’原文。", style="Case Quote")
        document.add_heading("法律依据", level=3)
        legal_basis = case.get("legal_basis")
        if isinstance(legal_basis, list) and legal_basis:
            for basis in legal_basis:
                add_bullet(document, basis)
        else:
            document.add_paragraph(MISSING)


def _add_attachments_section(document, cases: list[dict[str, Any]]) -> None:
    document.add_heading("五、附件", level=1)
    if not any(str(c.get("full_text") or "").strip() for c in cases):
        document.add_paragraph("本次检索数据未包含案例全文。以下列明案例来源定位信息：")
        for idx, c in enumerate(cases, start=1):
            add_bullet(document, f"{idx}. {text(c.get('title'))}；案号：{text(c.get('case_no'))}；来源：{text(c.get('source_url'))}；定位：{text(c.get('raw_record_locator'))}")
        return
    for idx, c in enumerate(cases, start=1):
        full_text = str(c.get("full_text") or "").strip()
        if not full_text:
            add_bullet(document, f"{idx}. {text(c.get('title'))}：本次检索数据未包含案例全文；来源定位：{text(c.get('raw_record_locator'))}")
            continue
        document.add_page_break()
        document.add_heading(f"附件 {idx}：{text(c.get('title'))}", level=2)
        document.add_paragraph(f"案号：{text(c.get('case_no'))}")
        for block in full_text.splitlines():
            if block.strip():
                document.add_paragraph(block.strip())


def generate(data: dict[str, Any], output: Path) -> None:
    report, cases = data.get("report", {}), data.get("cases", [])
    title = text(report.get("title")) if report.get("title") else "类案检索报告"
    document = _init_document(report, cases, title)
    _add_cover(document, report, title)

    document.add_heading("一、检索说明", level=1)
    add_info_table(document, [
        ("检索平台/数据来源", report.get("data_source")), ("检索方法", report.get("methods")),
        ("检索查询", data.get("query")), ("纳入案例数量", str(len(cases))),
    ])
    document.add_heading("用户明确约束", level=2)
    add_constraints(document, data.get("explicit_constraints", {}))

    document.add_heading("二、检索目标", level=1)
    add_numbered_items(document, data.get("retrieval_targets"), "未提供明确检索目标。")
    document.add_heading("三、检索结果", level=1)
    document.add_paragraph(f"以下结论仅基于本次纳入的 {len(cases)} 个案例：")
    add_numbered_items(document, data.get("conclusions"), "现有输入未提供可形成报告结论的分析内容。")

    _add_cases_section(document, cases)
    _add_attachments_section(document, cases)
    output.parent.mkdir(parents=True, exist_ok=True)
    document.save(output)


def main() -> int:
    parser = argparse.ArgumentParser(description="生成类案检索报告 DOCX")
    parser.add_argument("input_json", type=Path)
    parser.add_argument("output_docx", type=Path)
    args = parser.parse_args()

    if args.output_docx.suffix.lower() != ".docx":
        print("生成失败：输出文件必须使用 .docx 扩展名", file=sys.stderr)
        return 1

    validator = Path(__file__).with_name("validate_report_cases.py")
    validation = subprocess.run([sys.executable, str(validator), str(args.input_json)], check=False, text=True, capture_output=True)
    if validation.returncode != 0:
        print(validation.stderr or validation.stdout, file=sys.stderr, end="")
        return validation.returncode

    try:
        data = load_json_file(args.input_json)
        generate(data, args.output_docx)
    except Exception as exc:
        print(f"生成失败：{exc}", file=sys.stderr)
        return 1

    print(f"DOCX 已生成：{args.output_docx}（{len(data['cases'])} 个案例）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
