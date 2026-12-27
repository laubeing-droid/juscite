# -*- coding: utf-8 -*-
"""Shared low-level helpers for Python channel account adapters."""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple


def chunk_text_by(text: str, max_chars: int) -> List[str]:
    """Split over-long text into ordered chunks without silent truncation."""
    if not text:
        return []
    limit = max(1, int(max_chars))
    return [text[i:i + limit] for i in range(0, len(text), limit)]


def atomic_write_json(path: Path, payload: Any) -> None:
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    tmp.replace(path)


def aggregate_status(
    results: List[Dict[str, Any]],
    expected_count: Optional[int] = None,
    all_ok_label: str = "sent",
) -> str:
    if not results:
        return "failed"
    statuses = {r["status"] for r in results}
    if statuses == {"sent"} and (expected_count is None or len(results) == expected_count):
        return all_ok_label
    if "unknown" in statuses:
        return "unknown"
    if "sent" in statuses:
        return "partial"
    return "failed"


def run_stdio_loop(dispatch: Callable[[Dict[str, Any]], Tuple[Dict[str, Any], bool]]) -> None:
    """JSON-lines stdio loop shared by single-account channel workers."""
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        try:
            cmd = json.loads(line)
        except Exception as exc:
            sys.stdout.write(json.dumps({"ok": False, "error": f"bad_json:{exc}"}) + "\n")
            sys.stdout.flush()
            continue
        out, should_stop = dispatch(cmd)
        sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
        sys.stdout.flush()
        if should_stop:
            return
