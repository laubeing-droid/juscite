#!/usr/bin/env python3
"""Calculate content-aware Word table column widths in twips."""

from __future__ import annotations

import argparse
import json
import math
import re
import unicodedata
from pathlib import Path
from typing import Any

HEADERS = ["序号", "证据名称", "证据来源", "证明内容", "证据种类", "页码", "原件/复印件", "备注"]
ROW_KEYS = ["serial", "name", "source", "proof", "type", "page", "original", "remark"]
MIN_WIDTHS = [520, 1500, 1000, 2200, 760, 760, 900, 700]
MAX_WIDTHS = [669, 2500, 1600, 4000, 900, 900, 1100, 1200]
TOTAL_WIDTH = 10137


def _text(value: Any) -> str:
    text = "" if value is None else str(value)
    text = re.sub(r"<[^>]+>", "", text)
    return re.sub(r"\s+", " ", text).strip()


def _display_units(value: Any) -> int:
    units = 0
    for character in _text(value):
        units += 2 if unicodedata.east_asian_width(character) in {"W", "F", "A"} else 1
    return units


def _percentile(values: list[int], fraction: float) -> int:
    if not values:
        return 0
    ordered = sorted(values)
    index = min(len(ordered) - 1, max(0, math.ceil(len(ordered) * fraction) - 1))
    return ordered[index]


def _normalize_rows(payload: Any) -> tuple[list[str], list[list[Any]]]:
    if isinstance(payload, dict):
        headers = [str(value) for value in payload.get("headers", HEADERS)]
        rows = payload.get("rows", [])
    elif isinstance(payload, list):
        headers = HEADERS
        rows = payload
    else:
        raise ValueError("Input must be a JSON object or row array.")
    normalized = []
    for row in rows:
        if isinstance(row, dict):
            normalized.append([row.get(key, "") for key in ROW_KEYS])
        elif isinstance(row, (list, tuple)):
            normalized.append(list(row))
        else:
            raise ValueError("Each row must be an object or array.")
    if len(headers) != 8:
        raise ValueError("Exactly eight headers are required.")
    return headers, normalized


def _allocate_exact(
    minimums: list[int],
    maximums: list[int],
    desired: list[int],
    total: int,
) -> list[int]:
    if sum(minimums) > total:
        raise ValueError("Minimum widths exceed the total table width.")
    if sum(maximums) < total:
        raise ValueError("Maximum widths cannot reach the total table width.")
    if sum(desired) <= total:
        widths = [max(minimums[i], min(maximums[i], desired[i])) for i in range(8)]
        remaining = total - sum(widths)
        weights = [max(1, desired[i] - minimums[i]) for i in range(8)]
    else:
        widths = list(minimums)
        remaining = total - sum(widths)
        weights = [max(1, desired[i] - minimums[i]) for i in range(8)]

    while remaining > 0:
        active = [index for index in range(8) if widths[index] < maximums[index]]
        if not active:
            raise ValueError("No column has room for the remaining width.")
        weight_sum = sum(weights[index] for index in active)
        shares = {
            index: remaining * weights[index] / weight_sum
            for index in active
        }
        allocated = 0
        for index, share in shares.items():
            increment = min(
                maximums[index] - widths[index],
                max(0, int(math.floor(share))),
            )
            widths[index] += increment
            allocated += increment
        if allocated == 0:
            widths[active[0]] += 1
            allocated = 1
        remaining -= allocated
    return widths


def calculate_widths(payload: Any, total_width: int = TOTAL_WIDTH) -> dict[str, Any]:
    headers, rows = _normalize_rows(payload)
    units = []
    desired = []
    for index, header in enumerate(headers):
        samples = [_display_units(row[index]) if index < len(row) else 0 for row in rows]
        column_units = max(_display_units(header), _percentile(samples, 0.9))
        units.append(column_units)
        estimated = column_units * 130 + 180
        desired.append(
            max(MIN_WIDTHS[index], min(MAX_WIDTHS[index], estimated))
        )
    widths = _allocate_exact(MIN_WIDTHS, MAX_WIDTHS, desired, total_width)
    return {
        "success": True,
        "headers": headers,
        "widths": widths,
        "total_width": sum(widths),
        "estimated_display_units": dict(zip(headers, units)),
        "desired_widths": dict(zip(headers, desired)),
        "percentages": {
            header: round(width / total_width * 100, 1)
            for header, width in zip(headers, widths)
        },
    }


def _selftest() -> int:
    """P07-W07：列宽自检入口（算法与常量保持原样）。"""
    assert len(HEADERS) == 8 and len(ROW_KEYS) == 8 and len(MIN_WIDTHS) == 8 and len(MAX_WIDTHS) == 8
    assert sum(MIN_WIDTHS) <= TOTAL_WIDTH <= sum(MAX_WIDTHS)
    rows = []
    for index in range(12):
        rows.append({
            "serial": str(index + 1),
            "name": "合成证据%d" % (index + 1),
            "source": "合成来源甲",
            "proof": "证明交付、付款与违约事实的详细说明" * 4 if index % 3 == 0 else "短证明目的",
            "type": "书证",
            "page": str(index + 1),
            "original": "原件",
            "remark": "",
        })
    result = calculate_widths({"headers": HEADERS, "rows": rows})
    assert result["success"] is True
    widths = result["widths"]
    assert len(widths) == 8
    assert sum(widths) == TOTAL_WIDTH == 10137
    assert all(lo <= value <= hi for value, lo, hi in zip(widths, MIN_WIDTHS, MAX_WIDTHS))
    # 长证明目的列（第4列）必须获得比短序号列更多的宽度。
    assert widths[3] > widths[0], widths
    assert set(result["headers"]) == set(HEADERS)
    print(json.dumps({
        "selftest": "ok",
        "widths": widths,
        "total_width": result["total_width"],
        "proof_column_wider_than_serial": widths[3] > widths[0],
    }, ensure_ascii=False))
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Calculate adaptive widths for the eight-column evidence table."
    )
    parser.add_argument("input", nargs="?", help="UTF-8 JSON file with headers and rows")
    parser.add_argument("--output", default=None, help="Optional JSON output path")
    parser.add_argument("--total-width", type=int, default=TOTAL_WIDTH)
    parser.add_argument("--selftest", action="store_true", help="Run built-in width assertions")
    args = parser.parse_args()
    if args.selftest:
        return _selftest()
    if not args.input:
        parser.error("input is required unless --selftest is given")
    try:
        payload = json.loads(Path(args.input).read_text(encoding="utf-8-sig"))
        result = calculate_widths(payload, total_width=args.total_width)
    except (OSError, ValueError, json.JSONDecodeError) as error:
        result = {"success": False, "error": str(error)}
    text = json.dumps(result, ensure_ascii=False, indent=2) + "\n"
    if args.output:
        output = Path(args.output).resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(text, encoding="utf-8")
    print(text, end="")
    return 0 if result.get("success") else 1


if __name__ == "__main__":
    raise SystemExit(main())
