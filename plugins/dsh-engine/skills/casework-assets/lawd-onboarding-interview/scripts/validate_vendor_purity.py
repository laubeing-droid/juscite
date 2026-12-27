#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""供应商名纯净度门禁（办案画像 / 中枢输出文本）。退出码：0 通过 / 1 拦截 / 2 输入错误。"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.vendor_purity import MD_STRIP_RE, VENDOR_PATTERNS, main, normalize_line, scan

__all__ = ["VENDOR_PATTERNS", "MD_STRIP_RE", "normalize_line", "scan", "main"]

if __name__ == "__main__":
    sys.exit(main())
