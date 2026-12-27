"""SSOT Markdown -> Word (.docx) converter for lawd-analysis-report and lawd-company-info."""

from __future__ import annotations

import argparse
import re
import sys
from datetime import datetime
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from _common.docx_common import (
    set_page_a4,
    set_paragraph_indent,
    set_paragraph_spacing,
    set_run_font,
    unique_output_path,
)

HEADING_CONFIG = {
    1: {"font": "黑体", "size": 22, "center": True},
    2: {"font": "黑体", "size": 16, "center": False},
    3: {"font": "黑体", "size": 14, "center": False},
    4: {"font": "黑体", "size": 12, "center": False},
}

_INLINE_PATTERNS = [
    ("bold_italic", re.compile(r"\*\*\*(.+?)\*\*\*")),
    ("bold", re.compile(r"\*\*(.+?)\*\*")),
    ("italic", re.compile(r"(?<!\*)\*([^*]+?)\*(?!\*)")),
    ("code", re.compile(r"`([^`]+?)`")),
]

_HTML_SUBS = [
    (r"<h1[^>]*>(.*?)</h1>", r"# \1"),
    (r"<h2[^>]*>(.*?)</h2>", r"## \1"),
    (r"<h3[^>]*>(.*?)</h3>", r"### \1"),
    (r"<h4[^>]*>(.*?)</h4>", r"#### \1"),
    (r"<strong[^>]*>(.*?)</strong>", r"**\1**"),
    (r"<b[^>]*>(.*?)</b>", r"**\1**"),
    (r"<em[^>]*>(.*?)</em>", r"*\1*"),
    (r"<i[^>]*>(.*?)</i>", r"*\1*"),
    (r"<br\s*/?\s*>", "\n"),
    (r"<p[^>]*>(.*?)</p>", r"\n\1\n"),
    (r"</?center[^>]*>", ""),
    (r"</?div[^>]*>", ""),
    (r"</?span[^>]*>", ""),
    (r"<hr\s*/?\s*>", ""),
]


def parse_inline(text: str) -> List[Tuple[str, str]]:
    """Parse inline Markdown (**bold**, *italic*, ***bold_italic***, `code`)."""
    segments: List[Tuple[str, str]] = []
    pos = 0
    while pos < len(text):
        best_match, best_kind = None, None
        for kind, pat in _INLINE_PATTERNS:
            m = pat.search(text, pos)
            if m and (best_match is None or m.start() < best_match.start()):
                best_match, best_kind = m, kind
        if best_match is None:
            segments.append(("plain", text[pos:]))
            break
        if best_match.start() > pos:
            segments.append(("plain", text[pos : best_match.start()]))
        segments.append((best_kind, best_match.group(1)))
        pos = best_match.end()
    merged: List[Tuple[str, str]] = []
    for kind, content in segments:
        if not content:
            continue
        if merged and merged[-1][0] == kind:
            merged[-1] = (kind, merged[-1][1] + content)
        else:
            merged.append((kind, content))
    return merged or [("plain", text)]


def detect_heading_level(line: str) -> Tuple[int, Optional[str]]:
    m = re.match(r"^(#{1,4})\s+(.+)$", line.strip())
    return (len(m.group(1)), m.group(2).strip()) if m else (0, None)


def detect_list_item(line: str) -> Tuple[bool, Optional[str], int, Optional[str]]:
    stripped = line.strip()
    m = re.match(r"^[-*]\s+(.*)$", stripped)
    if m:
        return True, "bullet", (len(line) - len(line.lstrip())) // 2, m.group(1)
    m = re.match(r"^(\d+)[.、]\s*(.*)$", stripped)
    if m:
        return True, "number", (len(line) - len(line.lstrip())) // 2, f"{m.group(1)}. {m.group(2)}"
    return False, None, 0, None


def detect_blockquote(line: str) -> Tuple[bool, Optional[str]]:
    m = re.match(r"^>\s*(.*)$", line.strip())
    return (True, m.group(1)) if m else (False, None)


def is_table_row(line: str) -> bool:
    s = line.strip()
    return s.startswith("|") and s.endswith("|") and s.count("|") >= 2


def is_table_separator(line: str) -> bool:
    s = line.strip()
    if not s.startswith("|") or not s.endswith("|"):
        return False
    inner = s[1:-1]
    return bool(inner and re.match(r"^[\s\-:|]+$", inner) and "-" in inner)


def parse_table_cells(line: str) -> List[str]:
    s = line.strip().strip("|")
    return [cell.strip() for cell in s.split("|")]


def sanitize_html_tags(content: str) -> str:
    for pat, repl in _HTML_SUBS:
        content = re.sub(pat, repl, content, flags=re.IGNORECASE | re.DOTALL)
    content = re.sub(r"<[^>]+>", "", content)
    return re.sub(r"\n{4,}", "\n\n\n", content)


def _consume_table(lines: List[str], idx: int) -> Tuple[Dict, int]:
    rows: List[List[str]] = []
    while idx < len(lines):
        s = lines[idx].strip()
        if not s or not is_table_row(s):
            break
        if not is_table_separator(s):
            rows.append(parse_table_cells(s))
        idx += 1
    return {"type": "table", "rows": rows}, idx


def _consume_blockquote(lines: List[str], idx: int, first: str) -> Tuple[Dict, int]:
    quote_lines = [first]
    idx += 1
    while idx < len(lines):
        is_q, q_text = detect_blockquote(lines[idx].strip())
        if not is_q:
            break
        quote_lines.append(q_text)
        idx += 1
    full = "\n".join(quote_lines)
    return {"type": "blockquote", "text": full, "runs": parse_inline(full)}, idx


def parse_markdown_to_blocks(content: str) -> List[Dict]:
    lines = sanitize_html_tags(content).strip().split("\n")
    blocks: List[Dict] = []
    idx = 0
    while idx < len(lines):
        line = lines[idx]
        s = line.strip()
        if not s:
            blocks.append({"type": "blank"})
            idx += 1
            continue
        lvl, htxt = detect_heading_level(s)
        if lvl > 0:
            blocks.append({"type": "heading", "level": lvl, "text": htxt, "runs": parse_inline(htxt)})
            idx += 1
            continue
        if is_table_row(s):
            blk, idx = _consume_table(lines, idx)
            blocks.append(blk)
            continue
        is_q, q_text = detect_blockquote(s)
        if is_q:
            blk, idx = _consume_blockquote(lines, idx, q_text)
            blocks.append(blk)
            continue
        is_l, ltype, indent, ltxt = detect_list_item(line)
        if is_l:
            blocks.append({"type": "list_item", "list_type": ltype, "indent": indent, "text": ltxt, "runs": parse_inline(ltxt)})
            idx += 1
            continue
        blocks.append({"type": "paragraph", "text": s, "runs": parse_inline(s)})
        idx += 1
    return blocks


def add_runs_to_paragraph(
    paragraph,
    runs: List[Tuple[str, str]],
    font_name: str = "宋体",
    font_size: float = 12,
    base_bold: bool = False,
):
    for kind, content in runs:
        run = paragraph.add_run(content)
        east = "Courier New" if kind == "code" else font_name
        latin = "Courier New" if kind == "code" else "Times New Roman"
        sz = font_size - 1 if kind == "code" else font_size
        bold = base_bold or kind in ("bold", "bold_italic")
        italic = kind in ("italic", "bold_italic")
        set_run_font(run, east_asia=east, latin=latin, size_pt=sz, bold=bold, italic=italic)


def _render_blockquote(document, block: Dict):
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn

    p = document.add_paragraph()
    add_runs_to_paragraph(p, block["runs"], font_name="宋体", font_size=11)
    set_paragraph_spacing(p, before_pt=3, after_pt=3)
    set_paragraph_indent(p, left_pt=28)
    ppr = p._element.get_or_add_pPr()
    borders = OxmlElement("w:pBdr")
    left = OxmlElement("w:left")
    for k, v in (("val", "single"), ("sz", "12"), ("space", "8"), ("color", "999999")):
        left.set(qn(f"w:{k}"), v)
    borders.append(left)
    ppr.append(borders)


def _render_table(document, rows: List[List[str]]):
    from docx.enum.table import WD_TABLE_ALIGNMENT

    if not rows:
        return
    num_cols = max(len(r) for r in rows)
    table = document.add_table(rows=len(rows), cols=num_cols)
    table.style = "Table Grid"
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    for r_idx, row_data in enumerate(rows):
        for c_idx in range(num_cols):
            cell = table.cell(r_idx, c_idx)
            cell.text = ""
            p = cell.paragraphs[0]
            cell_text = row_data[c_idx] if c_idx < len(row_data) else ""
            add_runs_to_paragraph(p, parse_inline(cell_text), font_name="宋体", font_size=10.5, base_bold=(r_idx == 0))
            set_paragraph_spacing(p, before_pt=2, after_pt=2, line_spacing=1.15)
    after = document.add_paragraph()
    set_paragraph_spacing(after, before_pt=3, after_pt=3)


def _render_block(document, block: Dict):
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    btype = block.get("type")
    if btype == "blank":
        set_paragraph_spacing(document.add_paragraph(), before_pt=0, after_pt=0)
    elif btype == "heading":
        cfg = HEADING_CONFIG.get(block.get("level", 1), HEADING_CONFIG[4])
        p = document.add_paragraph()
        if cfg["center"]:
            p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        add_runs_to_paragraph(p, block["runs"], font_name=cfg["font"], font_size=cfg["size"], base_bold=True)
        set_paragraph_spacing(p, before_pt=12, after_pt=6)
    elif btype == "blockquote":
        _render_blockquote(document, block)
    elif btype == "table":
        _render_table(document, block.get("rows", []))
    elif btype == "list_item":
        p = document.add_paragraph()
        if block.get("list_type", "bullet") == "bullet":
            set_run_font(p.add_run("• "), east_asia="宋体", latin="Times New Roman", size_pt=12)
        add_runs_to_paragraph(p, block["runs"])
        set_paragraph_spacing(p, before_pt=0, after_pt=3)
        set_paragraph_indent(p, left_pt=24 + block.get("indent", 0) * 18)
    elif btype == "paragraph":
        p = document.add_paragraph()
        add_runs_to_paragraph(p, block["runs"])
        set_paragraph_spacing(p, before_pt=0, after_pt=6)


def generate_docx(
    workspace: str,
    content: str,
    filename: Optional[str] = None,
    *,
    default_prefix: str = "法律分析建议书",
) -> Path:
    try:
        from docx import Document
        from docx.oxml.ns import qn
        from docx.shared import Pt, RGBColor
    except ImportError:
        print("错误：缺少 python-docx 库，请运行: pip install python-docx", file=sys.stderr)
        sys.exit(1)

    if not content or not content.strip():
        print("错误：文档内容不能为空", file=sys.stderr)
        sys.exit(1)

    name = filename or f"{default_prefix}_{datetime.now().strftime('%Y%m%d_%H%M%S')}.docx"
    output_path = unique_output_path(Path(workspace), name)

    doc = Document()
    set_page_a4(doc)
    normal = doc.styles["Normal"]
    normal.font.name = "Times New Roman"
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")
    normal.font.size = Pt(12)
    normal.font.color.rgb = RGBColor(0, 0, 0)

    for block in parse_markdown_to_blocks(content):
        _render_block(doc, block)
    doc.save(str(output_path))
    return output_path


def run_cli(*, description: str, default_prefix: str, filename_help: str = "输出文件名（默认自动生成）"):
    parser = argparse.ArgumentParser(description=description)
    parser.add_argument("--workspace", required=True, help="输出工作空间目录路径")
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--content", help="Markdown 文档内容字符串")
    group.add_argument("--file", help="包含 Markdown 内容的文件路径")
    parser.add_argument("--filename", default=None, help=filename_help)
    args = parser.parse_args()

    if args.file:
        fp = Path(args.file)
        if not fp.exists():
            print(f"错误：文件不存在: {args.file}", file=sys.stderr)
            sys.exit(1)
        markdown_content = fp.read_text(encoding="utf-8")
    else:
        markdown_content = args.content

    Path(args.workspace).mkdir(parents=True, exist_ok=True)
    output_path = generate_docx(
        workspace=args.workspace,
        content=markdown_content,
        filename=args.filename,
        default_prefix=default_prefix,
    )
    print(f"成功生成 Word 文档: {output_path}")
