#!/usr/bin/env python3
# 来源仓库与版本：mike-workflows @ 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1（MIT，全文见本目录 LICENSE.txt）
# 原文件路径：workflow-schema/validate-workflows.py
# 改了什么（P12-W02/A0652，复制后适配）：只取母本 PROHIBITED_SKILL_PATTERNS 的
# 6 条母本中立性 regex（禁 generate_docx 类具名宿主命令/section object/table
# field/according to the host system/CLI 围栏/codex-claude-chatgpt 具名命令，
# 正则与规则名逐字照搬 validate-workflows.py:25-32），作用面改为：
#   ① 随包资产树只跑 packaging/assets-src/skills/packs/ 全树的 SKILL.md 正文；
#   ② --mike-root 参数（默认指向母本克隆仓 mike-workflows）指向的树逐文件跑同 6 条。
# 命中输出 {"文件","行号","规则名"} 并非零退出；Juscite 工具/路径适配写在
# assets-src/skills/README-workflow-host.md，不为过 lint 删模板行为，不进运行时。

import argparse
import json
import os
import re
import sys
from pathlib import Path


ASSETS_SKILLS_ROOT = Path(__file__).resolve().parents[2] / "assets-src" / "skills"
DEFAULT_MIKE_ROOT = (
    Path(os.environ["JUSCITE_MIKE_ROOT"])
    if os.environ.get("JUSCITE_MIKE_ROOT")
    else ASSETS_SKILLS_ROOT / "enterprise-legal-workflows"
)
FRONTMATTER_PATTERN = re.compile(r"\A---\n(.*?)\n---\n", re.DOTALL)
PROHIBITED_SKILL_PATTERNS = {
    re.compile(r"\bgenerate_docx\b", re.I): "named generate_docx tool",
    re.compile(r"\bsection object\b", re.I): "section-object implementation detail",
    re.compile(r"\btable field\b", re.I): "table-field implementation detail",
    re.compile(r"according to the host system", re.I): "host-system-specific output instruction",
    re.compile(r"```(?:bash|sh|shell|zsh|powershell)", re.I): "CLI command block",
    re.compile(r"\b(?:codex|claude|chatgpt)\s+[a-z-]+", re.I): "harness-specific command",
}


def lint_skill_file(file):
    """对单个 SKILL.md 正文跑 6 条 regex，命中回 {文件, 行号, 规则名} 列表。"""
    text = file.read_text(encoding="utf-8")
    frontmatter = FRONTMATTER_PATTERN.match(text)
    body_offset = frontmatter.end() if frontmatter else 0
    body = text[body_offset:]
    hits = []
    for pattern, label in PROHIBITED_SKILL_PATTERNS.items():
        for match in pattern.finditer(body):
            line = text.count("\n", 0, body_offset + match.start()) + 1
            hits.append({"文件": str(file), "行号": line, "规则名": label})
    return hits


def main():
    parser = argparse.ArgumentParser(description="母本中立性 lint（6 条 regex）")
    parser.add_argument(
        "--mike-root",
        type=Path,
        default=DEFAULT_MIKE_ROOT,
        help="母本对照树根目录（默认指向克隆仓 mike-workflows）",
    )
    args = parser.parse_args()

    targets = sorted((ASSETS_SKILLS_ROOT / "packs").rglob("SKILL.md"))
    mike_root = args.mike_root
    if not mike_root.is_dir():
        print(f"母本对照目录不存在：{mike_root}", file=sys.stderr)
        raise SystemExit(1)
    targets += sorted(mike_root.rglob("SKILL.md"))

    hits = []
    for file in targets:
        hits.extend(lint_skill_file(file))

    if hits:
        for hit in hits:
            print(json.dumps(hit, ensure_ascii=False), file=sys.stderr)
        print(f"母本中立性 lint：{len(hits)} 处命中，{len(set(h['文件'] for h in hits))} 个文件。", file=sys.stderr)
        raise SystemExit(1)

    print(f"母本中立性 lint 通过：扫描 {len(targets)} 个 SKILL.md，0 命中。")


if __name__ == "__main__":
    main()
