#!/usr/bin/env python3
# 来源仓库与版本：mike-workflows @ 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1（MIT，全文见本目录 LICENSE.txt）
# 原文件路径：workflow-schema/generate-tabular-skills.py
# 改了什么（P12-W02/A0646）：
#   (a) ROOT 从母本仓根改为本脚本 parents[2]/'assets-src'/'skills'，rglob 递归
#       扫描全部子目录（含 packs/*/成员目录）；只处理 frontmatter 带
#       table-columns 的 SKILL.md，其余文件不触碰；
#   (b) 读/写两侧显式 encoding='utf-8'；
#   (c) Instructions 段替换 re.sub 的替换参数改为 lambda（原字符串替换会吃掉
#       替换文本里的 \ 反斜线转义）；canonical 块提取正则、## Instructions
#       边界正则（替换到下一二级标题）、无 Instructions 的具名 SystemExit
#       均按母本原样保留；校验先于写入（坏件不产生任何部分写入）。
#   (d) 仅更新正文有变化的文件，保留资产原有换行。

import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2] / "assets-src" / "skills"
SOURCE = Path(__file__).with_name("tabular-review-instructions.md")

match = re.search(r"```markdown\n(.*?)\n```", SOURCE.read_text(encoding="utf-8"), re.DOTALL)
if not match:
    raise SystemExit("Canonical tabular instruction block not found")

canonical = match.group(1)
frontmatter_pattern = re.compile(r"\A---\n(.*?)\n---\n", re.DOTALL)
pattern = re.compile(r"## Instructions\n.*?(?=\n## [^\n]+\n|\Z)", re.DOTALL)

candidates = []
for file in sorted(ROOT.rglob("SKILL.md")):
    text = file.read_text(encoding="utf-8")
    header = frontmatter_pattern.match(text)
    if not header or "table-columns" not in header.group(1):
        continue
    candidates.append((file, text))

for file, text in candidates:
    if not pattern.search(text):
        raise SystemExit(f"Instructions section not found: {file}")

for file, text in candidates:
    updated = pattern.sub(lambda m: canonical, text, count=1)
    if updated != text:
        newline = "\r\n" if b"\r\n" in file.read_bytes() else "\n"
        with file.open("w", encoding="utf-8", newline=newline) as stream:
            stream.write(updated)

print(f"Generated canonical instructions for {len(candidates)} tabular skills.")
