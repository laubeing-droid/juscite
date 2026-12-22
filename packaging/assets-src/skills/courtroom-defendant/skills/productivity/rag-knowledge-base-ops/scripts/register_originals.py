#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""原件登记与变更检测：给大文件（图片/音视频/扫描件）做「轻量版本管理」。

思路：文件本体不进 Git，只把「清单（含 SHA256）+ 快照」纳入版本管理。
  · 首次运行：生成清单（Markdown 供人看 / JSON 供比对）
  · 再次运行 --check：报告相对上次的新增、内容变更、删除
  · 清单本身可以放 Git，于是"原件的变化"在版本历史里有据可查

用法：
    python scripts/register_originals.py "D:/案件原件/某案"
    python scripts/register_originals.py "D:/案件原件/某案" --check
    python scripts/register_originals.py "D:/案件原件/某案" --out 原件清单.md
"""
import argparse
import hashlib
import json
import os
import sys
import time
from pathlib import Path

KIND = {
    ".jpg": "图片", ".jpeg": "图片", ".png": "图片", ".bmp": "图片", ".gif": "图片",
    ".tif": "图片", ".tiff": "图片", ".webp": "图片", ".heic": "图片",
    ".mp3": "音频", ".wav": "音频", ".m4a": "音频", ".aac": "音频", ".amr": "音频", ".wma": "音频",
    ".mp4": "视频", ".mov": "视频", ".avi": "视频", ".mkv": "视频", ".wmv": "视频", ".flv": "视频",
    ".pdf": "PDF", ".docx": "Word", ".doc": "Word", ".xlsx": "Excel", ".xls": "Excel",
    ".txt": "文本", ".md": "文本", ".csv": "文本",
    ".zip": "压缩包", ".rar": "压缩包", ".7z": "压缩包",
}
BIG_MB = 20.0          # 超过此体积提示"不要进 Git"
GIT_WARN = {"音频", "视频", "图片"}


def sha256(path, chunk=1024 * 1024):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        while True:
            b = fh.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


def scan(root):
    rows = []
    for cur, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d != "__pycache__"]
        for f in sorted(files):
            if f.startswith("~$") or f.startswith("."):   # Office/Hidden 临时文件
                continue
            p = Path(cur) / f
            st = p.stat()
            rows.append({
                "path": p.relative_to(root).as_posix(),
                "name": f,
                "kind": KIND.get(p.suffix.lower(), "其他"),
                "size": st.st_size,
                "mtime": time.strftime("%Y-%m-%d %H:%M", time.localtime(st.st_mtime)),
                "sha256": sha256(p),
            })
    return rows


def main():
    ap = argparse.ArgumentParser(description="原件登记与变更检测")
    ap.add_argument("target", help="原件目录")
    ap.add_argument("--out", help="清单 Markdown 输出路径（默认 <目录>/原件清单.md）")
    ap.add_argument("--json", dest="json_path", help="清单 JSON 路径（默认 <目录>/.原件清单.json）")
    ap.add_argument("--check", action="store_true", help="与上次清单比对，报告变更")
    args = ap.parse_args()

    root = Path(args.target)
    if not root.exists():
        sys.exit("目录不存在：%s" % root)
    md_path = Path(args.out) if args.out else root / "原件清单.md"
    js_path = Path(args.json_path) if args.json_path else root / ".原件清单.json"

    rows = scan(root)
    total_mb = sum(r["size"] for r in rows) / 1024.0 / 1024.0
    old = None
    if js_path.exists():
        try:
            old = {r["path"]: r for r in json.loads(js_path.read_text(encoding="utf-8")).get("files", [])}
        except Exception:  # noqa: BLE001
            old = None

    if args.check and old is not None:
        new = {r["path"]: r for r in rows}
        added = [p for p in new if p not in old]
        removed = [p for p in old if p not in new]
        changed = [p for p in new if p in old and new[p]["sha256"] != old[p]["sha256"]]
        print("变更检测：%s" % root)
        print("  新增 %d 个%s" % (len(added), ("：" + "、".join(added[:5])) if added else ""))
        print("  内容变更 %d 个%s" % (len(changed), ("：" + "、".join(changed[:5])) if changed else ""))
        print("  删除 %d 个%s" % (len(removed), ("：" + "、".join(removed[:5])) if removed else ""))
        if not (added or removed or changed):
            print("  ✅ 与上次清单一致，原件未被改动")
    else:
        print("=" * 72)
        print("原件登记：%s" % root)
        print("  文件 %d 个 ｜ 合计 %.1f MB" % (len(rows), total_mb))
        by_kind = {}
        for r in rows:
            by_kind.setdefault(r["kind"], [0, 0])
            by_kind[r["kind"]][0] += 1
            by_kind[r["kind"]][1] += r["size"]
        for k, (c, s) in sorted(by_kind.items(), key=lambda x: -x[1][1]):
            flag = "  ⚠ 体积大，建议不入 Git" if (k in GIT_WARN and s / 1024 / 1024 > BIG_MB) else ""
            print("  %-6s %4d 个 ｜ %8.1f MB%s" % (k, c, s / 1024 / 1024, flag))
        big = sorted(rows, key=lambda r: -r["size"])[:5]
        print("\n  最大 5 个文件：")
        for r in big:
            print("    %8.1f MB  %s" % (r["size"] / 1024 / 1024, r["path"]))
        print("=" * 72)

    lines = ["# 原件清单", "", "目录：`%s`" % root, "",
             "登记时间：%s ｜ 文件 %d 个 ｜ 合计 %.1f MB" % (time.strftime("%Y-%m-%d %H:%M"), len(rows), total_mb),
             "", "| # | 文件 | 类型 | 大小(MB) | 修改时间 | SHA256(前16位) |", "|---|---|---|---|---|---|"]
    for i, r in enumerate(sorted(rows, key=lambda x: x["path"]), 1):
        lines.append("| %d | `%s` | %s | %.2f | %s | `%s` |"
                     % (i, r["path"], r["kind"], r["size"] / 1024 / 1024, r["mtime"], r["sha256"][:16]))
    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    js_path.write_text(json.dumps({"root": str(root), "time": time.strftime("%Y-%m-%d %H:%M:%S"),
                                   "files": rows}, ensure_ascii=False, indent=1), encoding="utf-8")
    print("\n清单：%s" % md_path)
    print("指纹：%s（供 --check 比对）" % js_path)


if __name__ == "__main__":
    main()
