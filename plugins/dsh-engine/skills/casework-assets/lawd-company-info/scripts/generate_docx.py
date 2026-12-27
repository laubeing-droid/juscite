#!/usr/bin/env python3
"""企业尽调报告 Markdown → Word 转换脚本（跨平台）。"""

import sys
from pathlib import Path
from typing import Optional

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from _common.md_to_docx import generate_docx as _generate_docx, parse_markdown_to_blocks, run_cli


def generate_docx(workspace: str, content: str, filename: Optional[str] = None) -> Path:
    return _generate_docx(workspace, content, filename, default_prefix="企业尽调报告")


def main():
    run_cli(
        description="企业尽调报告 Markdown → Word 转换脚本",
        default_prefix="企业尽调报告",
        filename_help="输出文件名（默认：企业尽调报告_时间戳.docx）",
    )


if __name__ == "__main__":
    main()
