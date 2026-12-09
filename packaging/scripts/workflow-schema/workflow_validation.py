# 来源仓库与版本：mike-workflows @ 20bed204ce9ef07e1bc2df0b16b35ee8ad997fb1（MIT，全文见本目录 LICENSE.txt）
# 原文件路径：workflow-schema/workflow_validation.py
# 改了什么（P12-W02/A0651，其余——_markdown_link_destinations/
# _normalize_docx_reference/docx_references/docx_assets/validate_docx 原算法逐字不动）：
#   (a) validate_docx 的检查结果文案末尾固定追加「（仅结构检查，不代表 Word 可打开）」；
#   (b) 本文件末尾新增 DEFAULT_ROOT（指向 packaging/assets-src/skills）与 main：
#       对该树全部 SKILL.md 跑引用↔资产双向对账 + DOCX ZIP 最低结构检查
#       （规则取自母本 validate-workflows.py:139-174，目录类型按 table-columns.yaml
#       有无判定——母本按 assistant-workflows/tabular-review-workflows 顶层目录判定，
#       本资产树扁平化后以该文件为同一信号）。

import re
import sys
import zipfile
from pathlib import Path, PurePosixPath
from urllib.parse import unquote


INLINE_CODE_PATTERN = re.compile(r"(?<!`)`([^`\n]+)`(?!`)")
FENCED_CODE_BLOCK_PATTERN = re.compile(
    r"(?ms)^[ ]{0,3}(`{3,}|~{3,})[^\n]*\n.*?^[ ]{0,3}\1[ \t]*(?:\n|\Z)"
)
HTML_COMMENT_PATTERN = re.compile(r"<!--.*?-->", re.DOTALL)
REQUIRED_DOCX_MEMBERS = {"[Content_Types].xml", "word/document.xml"}


def _markdown_link_destinations(text):
    """Yield destinations from inline Markdown links and images."""
    position = 0
    while True:
        opening = text.find("](", position)
        if opening == -1:
            return

        cursor = opening + 2
        while cursor < len(text) and text[cursor] in " \t":
            cursor += 1

        if cursor < len(text) and text[cursor] == "<":
            cursor += 1
            destination_start = cursor
            while cursor < len(text):
                if text[cursor] == ">" and text[cursor - 1] != "\\":
                    yield text[destination_start:cursor]
                    position = cursor + 1
                    break
                cursor += 1
            else:
                position = opening + 2
            continue

        destination_start = cursor
        nesting = 0
        escaped = False
        while cursor < len(text):
            character = text[cursor]
            if escaped:
                escaped = False
            elif character == "\\":
                escaped = True
            elif character == "(":
                nesting += 1
            elif character == ")":
                if nesting == 0:
                    yield text[destination_start:cursor]
                    position = cursor + 1
                    break
                nesting -= 1
            elif character in " \t\n" and nesting == 0:
                # A bare link destination ends before an optional title.
                yield text[destination_start:cursor]
                position = cursor + 1
                break
            cursor += 1
        else:
            position = opening + 2


def _normalize_docx_reference(value, *, decode_url=False):
    reference = unquote(value) if decode_url else value
    reference = re.sub(r"\\([\\()`])", r"\1", reference.strip())
    path = PurePosixPath(reference)
    if (
        len(path.parts) >= 2
        and path.parts[0] == "assets"
        and path.suffix.lower() == ".docx"
    ):
        return reference
    return None


def docx_references(markdown):
    """Return DOCX asset paths referenced by Markdown links or inline code."""
    searchable = HTML_COMMENT_PATTERN.sub("", markdown)
    searchable = FENCED_CODE_BLOCK_PATTERN.sub("", searchable)

    references = set()
    for match in INLINE_CODE_PATTERN.finditer(searchable):
        reference = _normalize_docx_reference(match.group(1))
        if reference:
            references.add(reference)

    for destination in _markdown_link_destinations(searchable):
        reference = _normalize_docx_reference(destination, decode_url=True)
        if reference:
            references.add(reference)

    return references


def docx_assets(workflow_directory):
    """Return DOCX files under assets/, matching the extension case-insensitively."""
    assets_directory = Path(workflow_directory) / "assets"
    if not assets_directory.is_dir():
        return []
    return sorted(
        path for path in assets_directory.rglob("*")
        if path.is_file() and path.suffix.lower() == ".docx"
    )


def validate_docx(path):
    """Return an error message when path is not a minimally valid DOCX package.
    检查结果文案末尾固定追加结构检查边界说明（P12-W02 适配 b；三条检查本体不动）。"""
    message = None
    try:
        with zipfile.ZipFile(path) as archive:
            members = set(archive.namelist())
            missing = sorted(REQUIRED_DOCX_MEMBERS - members)
            if missing:
                message = f"missing required package member(s): {', '.join(missing)}"
            else:
                corrupt_member = archive.testzip()
                if corrupt_member:
                    message = f"corrupt package member: {corrupt_member}"
    except (OSError, RuntimeError, zipfile.BadZipFile) as error:
        message = f"invalid OOXML ZIP package: {error}"
    return None if message is None else f"{message}（仅结构检查，不代表 Word 可打开）"


DEFAULT_ROOT = Path(__file__).resolve().parents[2] / "assets-src" / "skills"
FRONTMATTER_PATTERN = re.compile(r"\A---\n(.*?)\n---\n", re.DOTALL)


def main(root=None):
    """引用↔资产双向对账 + DOCX ZIP 最低结构检查（母本 validate-workflows.py
    139-174 行同规则；只跑合成 fixture 与随包资产树，不做 Word 真实打开验证）。"""
    scan_root = Path(root) if root is not None else DEFAULT_ROOT
    errors = []
    files = sorted(scan_root.rglob("SKILL.md"))
    for file in files:
        text = file.read_text(encoding="utf-8")
        frontmatter = FRONTMATTER_PATTERN.match(text)
        if not frontmatter:
            errors.append(f"{file}: missing YAML frontmatter")
            continue
        body = text[frontmatter.end():]
        workflow_type = "tabular" if (file.parent / "table-columns.yaml").is_file() else "assistant"

        referenced_documents = docx_references(body)
        asset_documents = docx_assets(file.parent)
        if (referenced_documents or asset_documents) and workflow_type != "assistant":
            errors.append(f"{file}: DOCX assets are only supported for assistant workflows")

        for reference in sorted(referenced_documents):
            reference_path = PurePosixPath(reference)
            valid_path = (
                reference == reference_path.as_posix()
                and len(reference_path.parts) >= 2
                and reference_path.parts[0] == "assets"
                and ".." not in reference_path.parts
            )
            if not valid_path:
                errors.append(f"{file}: invalid DOCX reference: {reference}")
                continue

            target = file.parent / reference
            within_workflow = target.resolve().is_relative_to(file.parent.resolve())
            if not within_workflow or target.is_symlink() or not target.is_file():
                errors.append(f"{file}: missing DOCX asset: {reference}")

        for asset_document in asset_documents:
            reference = asset_document.relative_to(file.parent).as_posix()
            within_workflow = asset_document.resolve().is_relative_to(file.parent.resolve())
            if not within_workflow or asset_document.is_symlink() or not asset_document.is_file():
                errors.append(f"{file}: invalid DOCX asset: {reference}")
                continue
            docx_error = validate_docx(asset_document)
            if docx_error:
                errors.append(f"{file}: invalid DOCX asset {reference}: {docx_error}")
            if reference not in referenced_documents:
                errors.append(f"{file}: SKILL.md must reference {reference}")

    if errors:
        print("\n".join(errors), file=sys.stderr)
        raise SystemExit(1)

    print(f"Validated DOCX references/assets for {len(files)} skills under {scan_root}.")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else None)
