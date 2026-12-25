"""P05-W59 法院文书下载同步叶子命令行入口（新文件，非技术储备）。

用法：<随包 Office Python> -I -B -X utf8 cli.py  （stdin JSON → stdout JSON）
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from court_document.leaf import main  # noqa: E402

if __name__ == "__main__":
    main()
