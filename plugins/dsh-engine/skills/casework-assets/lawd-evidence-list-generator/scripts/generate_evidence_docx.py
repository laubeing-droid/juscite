#!/usr/bin/env python3
"""Generate a DOCX evidence list from structured data.

Evidence format (pipe-separated):
  证据名称|页码|原/复印件|证明对象1|证明对象2|...
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Dict, List, Tuple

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


def set_run_font(run, size: int = 12, bold: bool = False, font_name: str = "宋体") -> None:
    """设置字体样式"""
    _common_set_run_font(run, east_asia=font_name, latin="Times New Roman", size_pt=size, bold=bold)


def set_paragraph_spacing(paragraph, before: float = 0, after: float = 6, line: float = 1.5) -> None:
    """设置段落间距"""
    _common_set_paragraph_spacing(paragraph, before_pt=before, after_pt=after, line_spacing=line)


def _fill_cell(cell, text: str, align, bold: bool = False, before: float = 4, after: float = 4, line: float = 1.5) -> None:
    cell.text = text
    paragraph = cell.paragraphs[0]
    paragraph.alignment = align
    set_paragraph_spacing(paragraph, before=before, after=after, line=line)
    for run in paragraph.runs:
        set_run_font(run, size=12, bold=bold, font_name="宋体")


def add_title(document, title: str) -> None:
    """添加标题（居中，黑体，二号）"""
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    paragraph = document.add_paragraph()
    paragraph.alignment = WD_ALIGN_PARAGRAPH.CENTER
    set_paragraph_spacing(paragraph, before=0, after=20, line=1.2)
    set_run_font(paragraph.add_run(title), size=22, bold=True, font_name="黑体")


def add_table_header(document):
    """添加表格表头"""
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH
    from docx.shared import Cm

    headers = ["序号", "证据名称", "页码", "原/复印件", "证明对象"]
    table = document.add_table(rows=1, cols=5)
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.style = "Table Grid"
    for idx, width in enumerate([Cm(1.8), Cm(6.8), Cm(2.3), Cm(2.7), Cm(9.0)]):
        table.columns[idx].width = width
    for idx, header in enumerate(headers):
        _fill_cell(table.rows[0].cells[idx], header, WD_ALIGN_PARAGRAPH.CENTER, bold=True, before=6, after=6, line=1.2)
    return table


def add_evidence_row(table, seq: int, name: str, page: str, copy_type: str, proof_objects: List[str]) -> None:
    """添加证据行"""
    from docx.enum.text import WD_ALIGN_PARAGRAPH

    row = table.add_row()
    _fill_cell(row.cells[0], str(seq), WD_ALIGN_PARAGRAPH.CENTER)
    _fill_cell(row.cells[1], name, WD_ALIGN_PARAGRAPH.LEFT)
    _fill_cell(row.cells[2], page, WD_ALIGN_PARAGRAPH.CENTER)
    _fill_cell(row.cells[3], copy_type, WD_ALIGN_PARAGRAPH.CENTER)

    cell = row.cells[4]
    cell.text = ""
    paragraph = cell.paragraphs[0]
    set_paragraph_spacing(paragraph, before=4, after=4, line=1.5)
    if proof_objects:
        paragraph.alignment = WD_ALIGN_PARAGRAPH.LEFT
        proof_text = "\n".join(f"{i + 1}. {obj}" for i, obj in enumerate(proof_objects))
        set_run_font(paragraph.add_run(proof_text), size=12, font_name="宋体")


def add_footer(document, submitter: str, submit_date: str) -> None:
    """添加底部提交人和日期"""
    document.add_paragraph()
    for text, after in ((f"提交人（代理律师）：{submitter}", 6), (f"提交日期：{submit_date}", 0)):
        paragraph = document.add_paragraph()
        set_paragraph_spacing(paragraph, before=0, after=after, line=1.5)
        set_run_font(paragraph.add_run(text), size=12, font_name="宋体")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Generate DOCX evidence list.")
    parser.add_argument("--title", type=str, default="证据清单（原告提供）", help="标题")
    parser.add_argument("--evidence", action="append", type=str, help="证据条目（管道分隔格式）")
    parser.add_argument("--submitter", type=str, default="", help="提交人")
    parser.add_argument("--submit-date", type=str, default="", help="提交日期")
    parser.add_argument("--output", "-o", type=Path, required=True, help="输出 .docx 路径")
    parser.add_argument("--json-input", type=Path, help="JSON 输入文件")
    return parser.parse_args()


def parse_evidence_pipe(pipe_str: str) -> Dict:
    """解析管道分隔的证据字符串"""
    parts = pipe_str.split("|")
    if len(parts) < 4:
        raise ValueError(f"证据格式错误，至少需要4个字段（证据名称|页码|原/复印件|证明对象）：{pipe_str}")
    return {
        "name": parts[0].strip(),
        "page": parts[1].strip(),
        "copy_type": parts[2].strip(),
        "proof_objects": [p.strip() for p in parts[3:] if p.strip()],
    }


def _parse_json_payload(data: Dict, title: str, submitter: str, submit_date: str) -> Tuple[str, str, str, List[Dict]]:
    evidence_list: List[Dict] = []
    for item in data.get("evidence", []):
        if isinstance(item, str):
            evidence_list.append(parse_evidence_pipe(item))
        elif isinstance(item, dict):
            evidence_list.append({
                "name": item.get("name", ""),
                "page": item.get("page", ""),
                "copy_type": item.get("copy_type", "复印件"),
                "proof_objects": item.get("proof_objects", []),
            })
    return (
        data.get("title", title),
        data.get("submitter", submitter),
        data.get("submit_date", submit_date),
        evidence_list,
    )


def _load_inputs(args: argparse.Namespace) -> Tuple[str, str, str, List[Dict]]:
    title, submitter, submit_date = args.title, args.submitter, args.submit_date
    evidence_list: List[Dict] = []
    if args.json_input:
        with open(args.json_input, "r", encoding="utf-8") as f:
            return _parse_json_payload(json.load(f), title, submitter, submit_date)
    if args.evidence:
        evidence_list = [parse_evidence_pipe(s) for s in args.evidence]
    if not evidence_list:
        try:
            stdin_data = sys.stdin.read()
            if stdin_data.strip():
                return _parse_json_payload(json.loads(stdin_data), title, submitter, submit_date)
        except Exception:
            pass
    return title, submitter, submit_date, evidence_list


def main() -> None:
    args = parse_args()
    title, submitter, submit_date, evidence_list = _load_inputs(args)
    if not evidence_list:
        raise SystemExit("No evidence data provided. Use --evidence, --json-input, or pipe JSON through stdin.")
    docx = _require_docx()
    document = docx.Document()
    set_page_a4(document, top_cm=2.54, bottom_cm=2.54, left_cm=3.17, right_cm=3.17)
    add_title(document, title)
    table = add_table_header(document)
    for idx, ev in enumerate(evidence_list, 1):
        add_evidence_row(table, seq=idx, name=ev["name"], page=ev["page"], copy_type=ev["copy_type"], proof_objects=ev["proof_objects"])
    add_footer(document, submitter, submit_date)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    document.save(args.output)
    print(f"Evidence list DOCX generated: {args.output}")


if __name__ == "__main__":
    main()
