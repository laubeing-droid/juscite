# vendor-registry law-review-local a962ac9a app/documents/bank_transactions.py (MIT). Juscite: account perspective, calendar, exact amounts, mapping and physical rows.
"""Bounded, explicit bank-statement parsing for E31-P3.

CSV remains the canonical interchange format. Spreadsheet support is limited
to value-only reads and feeds the exact same parser/validation contract.
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import re
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
from typing import Any

try:
    import openpyxl
except ImportError:  # pragma: no cover
    openpyxl = None

try:
    import xlrd
except ImportError:  # pragma: no cover
    xlrd = None

PARSER_VERSION = "bank-csv-v1"
MAX_ROWS = 100_000
MAX_CELL_LENGTH = 4_000
MAX_PAYLOAD_BYTES = 50 * 1024 * 1024

ALIASES = {
    "account": ("账号", "卡号", "账户", "本方账号", "账户号码"),
    "direction": ("收支方向", "借贷标志", "借贷方向", "收支"),
    "amount": ("交易金额", "发生额", "金额", "交易数额"),
    "time": ("交易日期", "交易时间", "日期", "入账日期"),
    "counterparty": ("对方户名", "交易对手", "对方账户", "对方账号", "交易对方"),
    "memo": ("摘要", "备注", "附言", "用途"),
    "currency": ("币种", "货币"),
}


def _norm_header(value: Any) -> str:
    return re.sub(r"[\s：:（）()_]", "", str(value or "").strip().lower().lstrip("\ufeff"))


def _header_map(headers: list[Any]) -> dict[str, int]:
    normalized = [_norm_header(item) for item in headers]
    result: dict[str, int] = {}
    for field, aliases in ALIASES.items():
        alias_set = {_norm_header(alias) for alias in aliases}
        match = next((i for i, header in enumerate(normalized) if header in alias_set), None)
        if match is not None:
            result[field] = match
    return result


def _amount_minor(raw: str, decimal=".") -> int | None:
    text = re.sub(r"^(?:人民币|CNY|¥|￥)|元$", "", raw.strip(), flags=re.I).strip().replace("，", ",")
    if decimal == ",":
        text = text.translate(str.maketrans(",.", ".,"))
    if not re.fullmatch(r"[+-]?(?:\d{1,16}|\d{1,3}(?:,\d{3}){1,5})(?:\.\d{1,2})?", text):
        return None
    amount = Decimal(text.replace(",", "")) * 100
    return int(amount) if amount.is_finite() and abs(amount) <= 9007199254740991 else None


def _direction(raw: str, amount: int | None, options=None) -> str:
    options = options or {}
    marker = raw.strip().lower()
    lookup = {"收入":"inflow","入账":"inflow","存入":"inflow","inflow":"inflow","credit":"inflow",
              "支出":"outflow","出账":"outflow","转出":"outflow","outflow":"outflow","debit":"outflow"}
    credit = "outflow" if options.get("perspective") == "ledger" else "inflow"
    lookup.update(dict.fromkeys(("贷方","贷"), credit))
    lookup.update(dict.fromkeys(("借方","借"), "inflow" if credit == "outflow" else "outflow"))
    lookup.update(options.get("directions", {}))
    if marker:
        direction = lookup.get(marker)
        if direction not in ("inflow","outflow") or (direction == "inflow" and amount is not None and amount < 0):
            return "unknown"
        return direction
    if amount is not None and amount < 0:
        return "outflow"
    return "inflow" if amount and options.get("signed") is True else "unknown"


def _date_value(raw: str) -> str | None:
    text = raw.strip().replace("年","-").replace("月","-").replace("日","").replace("/","-").replace(".","-")
    try:
        if re.fullmatch(r"\d{8}", text):
            return datetime.strptime(text,"%Y%m%d").date().isoformat()
        m = re.fullmatch(r"(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?", text)
        return datetime(*(int(v or 0) for v in m.groups())).date().isoformat() if m else None
    except ValueError:
        return None


def _cell_text(value: Any) -> str:
    if isinstance(value, datetime):
        return value.isoformat(sep=" ")
    if isinstance(value, date):
        return value.isoformat()
    return "" if value is None else str(value)


@dataclass(frozen=True)
class ParsedTransaction:
    account: str
    direction: str
    amount_minor: int | None
    currency: str
    amount_raw: str
    transaction_time: str | None
    time_raw: str
    counterparty: str
    memo: str
    source_sheet: str
    source_row_number: int
    raw_row_json: str
    parse_status: str
    warnings: list[str]
    row_fingerprint: str


def _parse_rows(headers: Iterable[Any], rows: Iterable[Iterable[Any]], *, sheet: str = "", options=None) -> list[ParsedTransaction]:
    options = options or {}
    headers = [_cell_text(item) for item in headers]
    if len(headers) > 256 or any(len(h)>MAX_CELL_LENGTH for h in headers):
        raise ValueError("流水表头超过限制")
    mapping = _header_map(headers)
    for field, name in options.get("columns", {}).items():
        if field not in ALIASES or headers.count(name) != 1:
            raise ValueError("流水列映射不唯一")
        mapping[field] = headers.index(name)
    required = ("account", "amount", "time", "counterparty")
    missing = [field for field in required if field not in mapping]
    parsed: list[ParsedTransaction] = []
    for row_number, values in enumerate(rows, start=options.get("skip",0)+2):
        if len(parsed) >= MAX_ROWS:
            raise ValueError(f"流水行数超过 {MAX_ROWS} 行上限")
        row = [_cell_text(value) for value in values]
        if not any(row):
            continue
        if len(row)>256 or any(len(v)>MAX_CELL_LENGTH for v in row):
            raise ValueError("流水单元格超过限制")
        raw = {(headers[i] if i<len(headers) and headers.count(headers[i])==1 else f"列{i+1}"):v for i,v in enumerate(row)}

        def get(field: str) -> str:
            index = mapping.get(field, -1)
            return row[index].strip() if 0 <= index < len(row) else ""

        amount_raw = get("amount")
        amount = _amount_minor(amount_raw, options.get("decimal","."))
        time_raw = get("time")
        transaction_time = _date_value(time_raw)
        warnings = [f"missing_{field}" for field in missing]
        for field in ("account", "amount", "time", "counterparty"):
            if field in mapping and not get(field):
                warnings.append(f"missing_{field}_value")
        if "[公式待核]" in row:
            warnings.append("formula_review")
        if get("currency").upper() not in ("","CNY","RMB","人民币","元"):
            warnings.append("unsupported_currency")
        if amount in (None, 0) and amount_raw:
            warnings.append("invalid_amount")
        if transaction_time is None and time_raw:
            warnings.append("invalid_date")
        direction = _direction(get("direction"), amount, options)
        if direction == "unknown":
            warnings.append("missing_direction" if "direction" not in mapping else "ambiguous_direction")
        fingerprint = hashlib.sha256(json.dumps(raw, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
        parsed.append(ParsedTransaction(
            account=get("account"), direction=direction,
            amount_minor=abs(amount) if amount is not None else None,
            currency=get("currency") or "CNY", amount_raw=amount_raw,
            transaction_time=transaction_time, time_raw=time_raw,
            counterparty=get("counterparty"), memo=get("memo"), source_sheet=sheet,
            source_row_number=row_number, raw_row_json=json.dumps(raw, ensure_ascii=False),
            parse_status="needs_review" if warnings else "parsed", warnings=warnings,
            row_fingerprint=fingerprint,
        ))
    return parsed


def parse_csv(payload: bytes, *, sheet: str = "", options=None) -> list[ParsedTransaction]:
    if len(payload) > MAX_PAYLOAD_BYTES:
        raise ValueError("流水文件超过 50MiB 解析上限")
    try:
        text = payload.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = payload.decode("gb18030")
    options = options or {}
    reader = csv.reader(io.StringIO(text), delimiter=options.get("delimiter",","), strict=True)
    for _ in range(options.get("skip",0)):
        next(reader, None)
    try:
        headers = next(reader)
    except StopIteration:
        return []
    return parse_matrix(headers, reader, sheet=sheet, options=options)


def parse_matrix(headers: Iterable[Any], rows: Iterable[Iterable[Any]], *, sheet: str, options=None) -> list[ParsedTransaction]:
    """Normalize worksheet values through the same bounded parser contract."""
    from collections import deque
    tail = (options or {}).get("tail",0)
    def selected():
        pending = deque()
        for row in rows:
            pending.append(row)
            if len(pending)>tail:
                yield pending.popleft()
    return _parse_rows(headers, selected(), sheet=sheet, options=options)


def parse_spreadsheet(payload: bytes, filename: str, options=None) -> list[ParsedTransaction]:
    """Read XLSX/XLS values only; formulas and macros are never executed."""
    if len(payload) > MAX_PAYLOAD_BYTES:
        raise ValueError("流水文件超过 50MiB 解析上限")
    lower = filename.lower()
    if lower.endswith(".xlsx"):
        if openpyxl is None:
            raise ValueError("缺少 XLSX 解析依赖")
        try:
            workbook = openpyxl.load_workbook(io.BytesIO(payload), read_only=True, data_only=False, keep_links=False)
        except Exception as exc:
            raise ValueError("XLSX 文件无法解析") from exc
        try:
            output: list[ParsedTransaction] = []
            if len(workbook.worksheets)>64:
                raise ValueError("工作表数量超过限制")
            for worksheet in workbook.worksheets:
                if (worksheet.max_column or 0)>256 or (worksheet.max_row or 0)>MAX_ROWS+1024:
                    raise ValueError("流水表格维度超过限制")
                def value(cell):
                    if cell.data_type=="f":
                        return "[公式待核]"
                    if isinstance(cell.value,int) and re.fullmatch("0{2,32}",cell.number_format or ""):
                        return str(cell.value).zfill(len(cell.number_format))
                    return cell.value
                iterator = ([value(cell) for cell in row] for row in worksheet.iter_rows())
                for _ in range((options or {}).get("skip",0)):
                    next(iterator,None)
                headers = list(next(iterator, ()))
                rows = parse_matrix(headers, iterator, sheet=worksheet.title, options=options)
                if len(output) + len(rows) > MAX_ROWS:
                    raise ValueError(f"流水行数超过 {MAX_ROWS} 行上限")
                output.extend(rows)
            return output
        finally:
            workbook.close()
    if lower.endswith(".xls"):
        if xlrd is None:
            raise ValueError("缺少 XLS 解析依赖")
        try:
            workbook = xlrd.open_workbook(file_contents=payload, on_demand=True)
        except Exception as exc:
            raise ValueError("XLS 文件无法解析") from exc
        output = []
        for worksheet in workbook.sheets():
            if worksheet.nrows:
                rows = parse_matrix(worksheet.row_values(0), (worksheet.row_values(i) for i in range(1, worksheet.nrows)), sheet=worksheet.name)
                if len(output) + len(rows) > MAX_ROWS:
                    raise ValueError(f"流水行数超过 {MAX_ROWS} 行上限")
                output.extend(rows)
        return output
    raise ValueError("流水文件必须是 CSV、XLSX 或 XLS")
