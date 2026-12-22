#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""案件材料分诊器：扫描一个目录，按「入库处理方式」给材料分类并出报表。

用法：
    python scripts/triage_materials.py "D:/某案卷宗"
    python scripts/triage_materials.py "D:/某案卷宗" --out 分诊报告.md

分类逻辑：
    · .md/.txt            → 直接入库（质量最佳）
    · .docx/.doc          → 直接入库（平台解析）；排版复杂建议先转 Markdown 核对
    · .xlsx/.xls/.csv     → 直接入库；复杂表格建议另存 CSV
    · .pdf（有文本层）     → 直接入库
    · .pdf（无文本层）     → 需 OCR 解析引擎
    · 图片(.png/.jpg/...)  → 需 OCR 或多模态；聊天截图建议先结构化转录
    · 其他/压缩包          → 需人工处理

依赖：标准库即可；装了 pymupdf 才能判定 PDF 是否有文本层（否则 PDF 一律提示人工确认）。
"""
import argparse
import os
import sys
from collections import defaultdict
from pathlib import Path

try:
    import pymupdf
except Exception:  # noqa: BLE001
    try:
        import fitz as pymupdf  # 旧别名
    except Exception:  # noqa: BLE001
        pymupdf = None

RULES = {
    "md": ("直接入库", "Markdown/纯文本，解析质量最佳"),
    "docx": ("直接入库", "Word（平台可解析）；排版复杂建议先转 Markdown 核对"),
    "xlsx": ("直接入库", "Excel；复杂表格建议另存 CSV 提升解析质量"),
    "pdf_text": ("直接入库", "PDF 有文本层，可直接解析"),
    "pdf_scan": ("需 OCR", "PDF 无文本层（扫描件），需选 OCR 解析引擎"),
    "image": ("需 OCR/转录", "图片类：截图/照片建议人工结构化转录后再入库"),
    "other": ("人工处理", "压缩包/音视频/其他格式，需先转换或解压"),
}
EXT_MAP = {
    ".md": "md", ".markdown": "md", ".txt": "md",
    ".docx": "docx", ".doc": "docx",
    ".xlsx": "xlsx", ".xls": "xlsx", ".csv": "xlsx",
    ".png": "image", ".jpg": "image", ".jpeg": "image", ".bmp": "image",
    ".gif": "image", ".tif": "image", ".tiff": "image", ".webp": "image",
    ".pdf": "pdf",
}
ORDER = ["md", "docx", "pdf_text", "xlsx", "pdf_scan", "image", "other"]


def pdf_has_text(path, max_pages=3, min_chars=50):
    """前 max_pages 页累计可见字符数 >= min_chars 视为有文本层；None 表示无法判定。"""
    if pymupdf is None:
        return None
    try:
        doc = pymupdf.open(str(path))
        chars = 0
        for i, page in enumerate(doc):
            if i >= max_pages:
                break
            chars += len((page.get_text() or "").strip())
        doc.close()
        return chars >= min_chars
    except Exception:  # noqa: BLE001
        return None


def main():
    ap = argparse.ArgumentParser(description="案件材料分诊")
    ap.add_argument("target", help="要扫描的目录")
    ap.add_argument("--out", help="把明细报告写到该文件（Markdown）")
    args = ap.parse_args()

    root = Path(args.target)
    if not root.exists():
        sys.exit("目录不存在：%s" % root)

    buckets = defaultdict(list)
    for cur, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d != "__pycache__"]
        for f in sorted(files):
            if f.startswith("~$") or f.startswith("."):   # Office/Hidden 临时文件
                continue
            p = Path(cur) / f
            kind = EXT_MAP.get(p.suffix.lower())
            if kind is None:
                buckets["other"].append(p)
            elif kind == "pdf":
                has = pdf_has_text(p)
                buckets["pdf_text" if has else "pdf_scan"].append(p)
            else:
                buckets[kind].append(p)

    total = sum(len(v) for v in buckets.values())
    print("=" * 72)
    print("材料分诊：%s" % root)
    print("共 %d 个文件" % total)
    print("=" * 72)
    lines = ["# 材料分诊报告", "", "目录：`%s`" % root, "", "共 %d 个文件" % total, "",
             "| 类别 | 数量 | 处理方式 | 说明 |", "|---|---|---|---|"]
    for k in ORDER:
        items = buckets.get(k) or []
        if not items:
            continue
        action, note = RULES[k]
        size = sum(p.stat().st_size for p in items) / 1024.0 / 1024.0
        print("\n[%s] %d 个（%.2f MB）→ %s" % (k, len(items), size, action))
        print("    %s" % note)
        for p in items[:5]:
            print("      · %s" % p.relative_to(root).as_posix())
        if len(items) > 5:
            print("      … 其余 %d 个" % (len(items) - 5))
        lines.append("| %s | %d | %s | %s |" % (k, len(items), action, note))

    need = sum(len(buckets.get(k) or []) for k in ("pdf_scan", "image", "other"))
    print("\n" + "-" * 72)
    print("按建议可直接入库：%d 个" % (total - need))
    print("需额外处理（OCR/转录/转换）：%d 个" % need)
    print("-" * 72)

    if args.out:
        out = Path(args.out)
        detail = list(lines) + ["", "## 文件明细", ""]
        for k in ORDER:
            items = buckets.get(k) or []
            if not items:
                continue
            detail.append("### %s（%d）" % (k, len(items)))
            detail.append("")
            for p in items:
                detail.append("- `%s`（%.1f KB）" % (p.relative_to(root).as_posix(),
                                                    p.stat().st_size / 1024.0))
            detail.append("")
        out.write_text("\n".join(detail), encoding="utf-8")
        print("明细已写入：%s" % out)


if __name__ == "__main__":
    main()
