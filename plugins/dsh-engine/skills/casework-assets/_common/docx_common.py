"""SSOT for python-docx formatting helpers (lazy-imports python-docx inside functions)."""

from __future__ import annotations

from pathlib import Path
from typing import Optional


def set_run_font(
    run,
    east_asia: str = "宋体",
    latin: str = "Times New Roman",
    size_pt: Optional[float] = None,
    bold: Optional[bool] = None,
    italic: Optional[bool] = None,
    rgb: Optional[tuple[int, int, int]] = None,
):
    from docx.oxml.ns import qn
    from docx.shared import Pt, RGBColor

    run.font.name = latin
    rpr = run._element.get_or_add_rPr()
    rfonts = rpr.rFonts
    if rfonts is None:
        from docx.oxml import OxmlElement

        rfonts = OxmlElement("w:rFonts")
        rpr.insert(0, rfonts)
    rfonts.set(qn("w:eastAsia"), east_asia)
    if size_pt is not None:
        run.font.size = Pt(size_pt)
    if bold is not None:
        run.bold = bold
    if italic is not None:
        run.italic = italic
    if rgb is not None:
        run.font.color.rgb = RGBColor(*rgb)
    return run


def set_paragraph_spacing(
    paragraph,
    before_pt: float = 0,
    after_pt: float = 6,
    line_spacing: Optional[float] = 1.5,
):
    from docx.shared import Pt

    fmt = paragraph.paragraph_format
    fmt.space_before = Pt(before_pt)
    fmt.space_after = Pt(after_pt)
    if line_spacing is not None:
        fmt.line_spacing = line_spacing


def set_paragraph_indent(paragraph, left_pt: float = 0, first_line_pt: float = 0):
    from docx.shared import Pt

    fmt = paragraph.paragraph_format
    if left_pt:
        fmt.left_indent = Pt(left_pt)
    if first_line_pt:
        fmt.first_line_indent = Pt(first_line_pt)


def set_cell_shading(cell, fill_hex: str):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    tc_pr = cell._tc.get_or_add_tcPr()
    shd = OxmlElement("w:shd")
    shd.set(qn("w:val"), "clear")
    shd.set(qn("w:color"), "auto")
    shd.set(qn("w:fill"), fill_hex)
    tc_pr.append(shd)


def set_cell_borders(cell, color: str = "CCCCCC", sz: str = "4", sides: tuple[str, ...] = ("top", "left", "bottom", "right")):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    tc_pr = cell._tc.get_or_add_tcPr()
    tc_borders = OxmlElement("w:tcBorders")
    for side in sides:
        el = OxmlElement(f"w:{side}")
        el.set(qn("w:val"), "single")
        el.set(qn("w:sz"), sz)
        el.set(qn("w:space"), "0")
        el.set(qn("w:color"), color)
        tc_borders.append(el)
    tc_pr.append(tc_borders)


def set_page_a4(document, top_cm: float = 2.54, bottom_cm: float = 2.54, left_cm: float = 3.17, right_cm: float = 3.17):
    from docx.shared import Cm

    section = document.sections[0]
    section.page_width = Cm(21.0)
    section.page_height = Cm(29.7)
    section.top_margin = Cm(top_cm)
    section.bottom_margin = Cm(bottom_cm)
    section.left_margin = Cm(left_cm)
    section.right_margin = Cm(right_cm)
    return section


def unique_output_path(workspace: Path, filename: str) -> Path:
    if not filename.lower().endswith(".docx"):
        filename = f"{filename}.docx"
    output_path = workspace / filename
    if not output_path.exists():
        return output_path
    base, suffix = output_path.stem, output_path.suffix
    counter = 1
    while output_path.exists():
        output_path = workspace / f"{base}_{counter}{suffix}"
        counter += 1
    return output_path
