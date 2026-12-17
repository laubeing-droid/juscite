#!/usr/bin/env python3
"""Compact deterministic XLSX worker for Juscite.

The worker deliberately supports a small set of high-value spreadsheet actions
and returns compact JSON only. It does not dump workbook XML or full cell data
into model history.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any

try:
    from openpyxl import Workbook, load_workbook
    from openpyxl.styles import Alignment, Font, PatternFill
except Exception as exc:  # pragma: no cover
    Workbook = None  # type: ignore[assignment]
    IMPORT_ERROR = str(exc)
else:
    IMPORT_ERROR = ""

MAX_SHEETS = 64
MAX_PREVIEW_ROWS = 8
MAX_PREVIEW_COLS = 8


def emit(payload: dict[str, Any], code: int = 0) -> None:
    print(json.dumps(payload, ensure_ascii=False, separators=(",", ":")))
    raise SystemExit(code)


def require_openpyxl(operation: str) -> None:
    if Workbook is None:
        emit({"status": "error", "operation": operation, "error": f"openpyxl unavailable: {IMPORT_ERROR}"}, 1)


def workbook_path(raw: str, operation: str) -> Path:
    path = Path(raw).expanduser().resolve()
    if not path.is_file():
        emit({"status": "error", "operation": operation, "error": f"file not found: {path}"}, 1)
    if path.suffix.lower() not in {".xlsx", ".xlsm"}:
        emit({"status": "error", "operation": operation, "error": "xlsx worker supports .xlsx/.xlsm only"}, 1)
    return path


def output_path(raw: str, operation: str) -> Path:
    path = Path(raw).expanduser().resolve()
    if path.suffix.lower() not in {".xlsx", ".xlsm"}:
        emit({"status": "error", "operation": operation, "error": "output must end with .xlsx or .xlsm"}, 1)
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


def preview_sheet(sheet: Any) -> list[list[Any]]:
    rows: list[list[Any]] = []
    max_row = min(sheet.max_row or 0, MAX_PREVIEW_ROWS)
    max_col = min(sheet.max_column or 0, MAX_PREVIEW_COLS)
    for row in sheet.iter_rows(min_row=1, max_row=max_row, min_col=1, max_col=max_col, values_only=True):
        rows.append([value for value in row])
    return rows


def cmd_inspect(args: argparse.Namespace) -> None:
    operation = "xlsx-inspect"
    require_openpyxl(operation)
    path = workbook_path(args.input, operation)
    keep_vba = path.suffix.lower() == ".xlsm"
    book = load_workbook(str(path), read_only=False, data_only=False, keep_vba=keep_vba)
    sheets = []
    for sheet in book.worksheets[:MAX_SHEETS]:
        sheets.append({
            "name": sheet.title,
            "rows": sheet.max_row,
            "columns": sheet.max_column,
            "merged_ranges": len(sheet.merged_cells.ranges),
            "freeze_panes": str(sheet.freeze_panes) if sheet.freeze_panes else None,
            "preview": preview_sheet(sheet) if args.preview else None,
        })
    emit({
        "status": "ok",
        "operation": operation,
        "input": str(path),
        "sheet_count": len(book.sheetnames),
        "sheets": sheets,
        "truncated": len(book.sheetnames) > MAX_SHEETS,
    })


def cmd_from_json(args: argparse.Namespace) -> None:
    operation = "xlsx-from-json"
    require_openpyxl(operation)
    spec_path = Path(args.spec).expanduser().resolve()
    if not spec_path.is_file():
        emit({"status": "error", "operation": operation, "error": f"spec not found: {spec_path}"}, 1)
    try:
        payload = json.loads(spec_path.read_text(encoding="utf-8"))
    except Exception as exc:
        emit({"status": "error", "operation": operation, "error": f"invalid JSON spec: {exc}"}, 1)
    sheets = payload.get("sheets") if isinstance(payload, dict) else None
    if not isinstance(sheets, list) or not sheets:
        emit({"status": "error", "operation": operation, "error": "spec must contain a non-empty sheets array"}, 1)
    output = output_path(args.output, operation)
    book = Workbook()
    book.remove(book.active)
    written_cells = 0
    for index, sheet_spec in enumerate(sheets[:MAX_SHEETS]):
        if not isinstance(sheet_spec, dict):
            continue
        title = str(sheet_spec.get("name") or f"Sheet{index + 1}")[:31]
        sheet = book.create_sheet(title=title)
        rows = sheet_spec.get("rows")
        if isinstance(rows, list):
            for row in rows:
                if not isinstance(row, list):
                    continue
                sheet.append(row)
                if (args.text_cells or args.header_style) and row:
                    for cell in sheet[sheet.max_row]:
                        if isinstance(cell.value, str):
                            cell.data_type = "s"
                written_cells += len(row)
        # P06-W51：from-json 可选导出样式（仅 --header-style 时启用；原调用行为不变）。
        if args.header_style:
            header_fill = PatternFill(fill_type="solid", fgColor="FFF3F4F6")
            header_font = Font(bold=True)
            header_align = Alignment(vertical="center", wrap_text=True)
            body_align = Alignment(vertical="top", wrap_text=True)
            if sheet.max_row >= 1:
                for cell in sheet[1]:
                    cell.font = header_font
                    cell.fill = header_fill
                    cell.alignment = header_align
            for data_row in range(2, sheet.max_row + 1):
                for cell in sheet[data_row]:
                    cell.alignment = body_align
            for col_idx in range(1, sheet.max_column + 1):
                sheet.column_dimensions[sheet.cell(row=1, column=col_idx).column_letter].width = 40
        if args.text_cells:
            highlighted = sheet_spec.get("highlight_rows", [])
            if not isinstance(highlighted, list) or any(type(n) is not int or n < 2 or n > sheet.max_row for n in highlighted):
                emit({"status": "error", "operation": operation, "error": "highlight_rows must point to existing data rows"}, 1)
            fill = PatternFill(fill_type="solid", fgColor="FFFFE49C")
            for row_number in highlighted:
                for cell in sheet[row_number]:
                    cell.fill = fill
        widths = sheet_spec.get("column_widths")
        if isinstance(widths, dict):
            for column, width in widths.items():
                try:
                    sheet.column_dimensions[str(column)].width = float(width)
                except Exception:
                    continue
        freeze = sheet_spec.get("freeze_panes")
        if isinstance(freeze, str) and freeze.strip():
            sheet.freeze_panes = freeze.strip()
        autofilter = sheet_spec.get("auto_filter")
        if isinstance(autofilter, str) and autofilter.strip():
            sheet.auto_filter.ref = autofilter.strip()
    book.save(str(output))
    emit({
        "status": "ok",
        "operation": operation,
        "output": str(output),
        "sheet_count": len(book.sheetnames),
        "written_cells": written_cells,
    })


def cmd_replace(args: argparse.Namespace) -> None:
    operation = "xlsx-replace"
    require_openpyxl(operation)
    source = workbook_path(args.input, operation)
    output = output_path(args.output, operation)
    keep_vba = source.suffix.lower() == ".xlsm" or output.suffix.lower() == ".xlsm"
    book = load_workbook(str(source), read_only=False, data_only=False, keep_vba=keep_vba)
    replaced = 0
    for sheet in book.worksheets:
        for row in sheet.iter_rows():
            for cell in row:
                if not isinstance(cell.value, str) or args.find not in cell.value:
                    continue
                cell.value = cell.value.replace(args.find, args.replace)
                replaced += 1
    book.save(str(output))
    emit({"status": "ok", "operation": operation, "output": str(output), "replaced_cells": replaced})


def cmd_bank(args):
    import base64
    import io
    import sys
    import zipfile
    sys.path.insert(0, str(Path(__file__).resolve().parent))
    import bank_transactions as bank
    try:
        spec = json.load(sys.stdin) if not args.input else {"filename": Path(args.input).name, "options": json.loads(args.options)}
        options = spec.get("options") or {}
        if (any(type(options.get(k,0)) is not int or not 0 <= options.get(k,0) <= 500 for k in ("skip","tail"))
                or options.get("decimal",".") not in (".",",") or options.get("delimiter",",") not in (",",";","|","\\t")):
            raise ValueError("流水参数错误")
        name = spec["filename"].lower()
        if name.endswith(".xls") and "sheets" in spec:
            rows = []
            for entry in spec["sheets"]:
                matrix = entry["matrix"][options.get("skip",0):]
                if matrix:
                    rows.extend(bank.parse_matrix(matrix[0], matrix[1:], sheet=entry["name"], options=options))
        else:
            payload = Path(args.input).read_bytes() if args.input else base64.b64decode(spec["base64"],validate=True)
            if name.endswith(".csv"):
                rows = bank.parse_csv(payload, sheet="CSV", options=options)
            else:
                if name.endswith(".xlsx"):
                    with zipfile.ZipFile(io.BytesIO(payload)) as book:
                        if sum(item.file_size for item in book.infolist())>100*1024**2:
                            raise ValueError("XLSX 展开超过限制")
                rows = bank.parse_spreadsheet(payload, name, options=options)
        if not rows or len(rows)>bank.MAX_ROWS:
            raise ValueError("流水行数无效")
        # 原表口径分币种，未知方向不冲抵收付。币种待核的行不进入人民币核销。
        totals = {}
        for r in rows:
            key = r.currency.upper()
            currency = "CNY" if key in {"RMB", "人民币", "元"} else key
            sums = totals.setdefault(currency, {"inflow":0,"outflow":0,"unknown":0})
            if r.amount_minor is not None:
                sums[r.direction] += r.amount_minor
        summary = [{"currency":k, **{name:str(amount) for name,amount in v.items()}} for k,v in totals.items()]
        emit({"status":"ok","operation":"bank-import","summary":summary,"rows":[{
            "sourceId":spec.get("sourceId"),"revision":spec.get("revision"),
            "sheet":r.source_sheet,"row":r.source_row_number,"raw":json.loads(r.raw_row_json),
            "currency":r.currency,"fingerprint":r.row_fingerprint,"account":r.account,"direction":r.direction,
            "amountCents":None if r.amount_minor is None else str(r.amount_minor),
            "date":r.transaction_time,"memo":r.memo,"counterparty":r.counterparty,
            "status":"imported" if not r.warnings else "needs_review","warnings":r.warnings
        } for r in rows]})
    except (ValueError,TypeError,KeyError,zipfile.BadZipFile,bank.csv.Error,OverflowError) as error:
        emit({"status":"error","operation":"bank-import","error":"bank_parse_failed","message":str(error)},1)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Juscite deterministic XLSX worker")
    sub = parser.add_subparsers(dest="command", required=True)

    bank = sub.add_parser("bank-import")
    bank.add_argument("--input")
    bank.add_argument("--options",default="{}")
    bank.set_defaults(func=cmd_bank)

    inspect = sub.add_parser("inspect")
    inspect.add_argument("--input", required=True)
    inspect.add_argument("--preview", action="store_true")
    inspect.set_defaults(func=cmd_inspect)

    create = sub.add_parser("from-json")
    create.add_argument("--spec", required=True)
    create.add_argument("--output", required=True)
    create.add_argument("--text-cells", action="store_true", help="以文本类型写入所有字符串")
    create.add_argument("--header-style", action="store_true", help="P06-W51：首行加粗灰底+wrap+列宽40，字符串按字面文本写入")
    create.set_defaults(func=cmd_from_json)

    replace = sub.add_parser("replace")
    replace.add_argument("--input", required=True)
    replace.add_argument("--output", required=True)
    replace.add_argument("--find", required=True)
    replace.add_argument("--replace", required=True)
    replace.set_defaults(func=cmd_replace)
    return parser


def main() -> None:
    args = build_parser().parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
