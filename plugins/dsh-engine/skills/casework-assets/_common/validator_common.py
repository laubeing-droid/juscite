"""SSOT for document loading (md/txt/docx XML), markdown table parsing, and JSON helpers."""

from __future__ import annotations

import json
import re
import zipfile
from pathlib import Path
from typing import Any, List, Optional, Sequence, Set, Tuple
from xml.etree import ElementTree as ET

from _common.legal_patterns import TEXT_SUFFIXES, W, norm


class InputError(Exception):
    """Input/IO error mapped to exit code 2 in validators."""


def _tag(name: str) -> str:
    return W + name


def read_text_file(
    path: Path,
    *,
    encodings: Sequence[str] = ("utf-8-sig", "utf-8", "gb18030"),
    error_cls: type[Exception] = InputError,
) -> str:
    for enc in encodings:
        try:
            return path.read_text(encoding=enc)
        except UnicodeDecodeError:
            continue
    raise error_cls("文本编码无法识别，请转换为 UTF-8")


def load_json_file(path: Path, error_cls: type[Exception] = InputError) -> Any:
    if not path.exists():
        raise error_cls(f"文件不存在：{path}")
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, json.JSONDecodeError) as exc:
        raise error_cls(f"JSON 读取失败（{path}）：{exc}") from exc


def load_text_or_docx_xml(path: Path, error_cls: type[Exception] = InputError) -> str:
    """Read md/txt or flat text from all word/*.xml parts inside a DOCX."""
    if not path.exists():
        raise error_cls(f"文件不存在：{path}")
    suffix = path.suffix.lower()
    if suffix in TEXT_SUFFIXES:
        return read_text_file(path, error_cls=error_cls)
    if suffix != ".docx" or not zipfile.is_zipfile(path):
        raise error_cls("仅支持 md/markdown/txt/合法 docx")
    parts: List[str] = []
    try:
        with zipfile.ZipFile(path) as zf:
            for name in zf.namelist():
                if name.startswith("word/") and name.endswith(".xml"):
                    root = ET.fromstring(zf.read(name))
                    for para in root.iter(_tag("p")):
                        line = "".join(n.text or "" for n in para.iter(_tag("t"))).strip()
                        if line:
                            parts.append(line)
    except (OSError, zipfile.BadZipFile, ET.ParseError) as exc:
        raise error_cls(f"DOCX 读取失败：{exc}") from exc
    return "\n".join(parts)


def _textbox_t_ids(element: ET.Element) -> Set[int]:
    ids: Set[int] = set()
    for box in element.iter(_tag("txbxContent")):
        for node in box.iter(_tag("t")):
            ids.add(id(node))
    return ids


def _para_text(para: ET.Element, skip_ids: Optional[Set[int]] = None) -> str:
    skip = skip_ids if skip_ids is not None else _textbox_t_ids(para)
    parts: List[str] = []
    for node in para.iter():
        if node.tag == _tag("t"):
            if id(node) not in skip:
                parts.append(node.text or "")
        elif node.tag in (_tag("tab"), _tag("br"), _tag("cr")):
            parts.append(" ")
    return "".join(parts).strip()


def _cell_text(cell: ET.Element) -> str:
    parts: List[str] = []
    for child in cell:
        if child.tag == _tag("p"):
            text = _para_text(child)
            if text:
                parts.append(text)
        elif child.tag == _tag("tbl"):
            parts.extend(_xml_table_lines(child))
    return " ".join(parts).strip()


def _xml_table_lines(table: ET.Element, *, collapse_single: bool = True) -> List[str]:
    lines: List[str] = []
    for row in table.findall(_tag("tr")):
        cells = [_cell_text(tc) for tc in row.findall(_tag("tc"))]
        if not any(cells):
            continue
        filled = {c for c in cells if c}
        if collapse_single and (len(cells) == 1 or len(filled) == 1):
            lines.extend(p for p in cells[0].splitlines() if p.strip())
        else:
            lines.append("| " + " | ".join(re.sub(r"\s+", " ", c) for c in cells) + " |")
    return lines


def _walk_xml_blocks(element: ET.Element):
    for child in element:
        if child.tag == _tag("p"):
            yield ("p", child)
        elif child.tag == _tag("tbl"):
            yield ("tbl", child)
        elif child.tag in (_tag("sdt"), _tag("sdtContent"), _tag("customXml")):
            yield from _walk_xml_blocks(child)


def _xml_textbox_texts(element: ET.Element) -> List[str]:
    out: List[str] = []
    for box in element.iter(_tag("txbxContent")):
        for para in box.iter(_tag("p")):
            text = "".join(n.text or "" for n in para.iter(_tag("t"))).strip()
            if text:
                out.append(text)
    return _dedup_by_norm(out)


def _dedup_by_norm(items: Sequence[str]) -> List[str]:
    seen: Set[str] = set()
    uniq: List[str] = []
    for item in items:
        key = norm(item)
        if key and key not in seen:
            seen.add(key)
            uniq.append(item)
    return uniq


def _collect_part_blocks(element: ET.Element, collapse_single: bool) -> List[str]:
    out: List[str] = []
    for kind, node in _walk_xml_blocks(element):
        if kind == "p":
            out.append(_para_text(node))
        else:
            out.extend(_xml_table_lines(node, collapse_single=collapse_single))
    return out


def load_docx_blocks(
    path: Path,
    *,
    collapse_single: bool = True,
    error_cls: type[Exception] = InputError,
) -> Tuple[List[str], List[str]]:
    """Read DOCX via stdlib zipfile/ET, returning (body_lines, header/footer/textbox_lines)."""
    if not zipfile.is_zipfile(path):
        raise error_cls(f"文件不是合法 DOCX ZIP 容器：{path.name}（.doc 请先转 .docx）")
    try:
        with zipfile.ZipFile(path) as zf:
            names = zf.namelist()
            if "word/document.xml" not in names:
                raise error_cls(f"DOCX 缺少 word/document.xml：{path.name}")
            raw = zf.read("word/document.xml")
            if b"<!DOCTYPE" in raw[:4096].upper() or b"<!ENTITY" in raw.upper():
                raise error_cls("DOCX 内 document.xml 含 DTD/实体声明，出于安全拒绝解析")
            body = ET.fromstring(raw).find(_tag("body"))
            if body is None:
                raise error_cls(f"DOCX 正文为空：{path.name}")
            blocks = _collect_part_blocks(body, collapse_single)
            extras = _xml_textbox_texts(body)
            for name in sorted(names):
                if re.fullmatch(r"word/(?:header|footer)\d*\.xml", name):
                    part = ET.fromstring(zf.read(name))
                    extras.extend(x for x in _collect_part_blocks(part, collapse_single) if x)
                    extras.extend(_xml_textbox_texts(part))
    except error_cls:
        raise
    except ET.ParseError as exc:
        raise error_cls(f"DOCX XML 解析失败：{exc}") from exc
    except Exception as exc:
        raise error_cls(f"无法读取 DOCX：{exc}") from exc
    return blocks, _dedup_by_norm(extras)


def load_document_blocks(
    path: Path,
    *,
    collapse_single: bool = True,
    error_cls: type[Exception] = InputError,
) -> Tuple[List[str], List[str]]:
    """Read md/txt/docx, returning (body_lines, extra_lines)."""
    suffix = path.suffix.lower()
    if suffix not in TEXT_SUFFIXES and suffix != ".docx":
        raise error_cls(
            f"不支持的文件类型：{path.name}（支持 .md/.markdown/.txt/.docx；.doc 请先转 .docx）"
        )
    if not path.exists():
        raise error_cls(f"文件不存在：{path}")
    if path.stat().st_size == 0:
        raise error_cls(f"文件为空：{path.name}")
    if suffix == ".docx":
        return load_docx_blocks(path, collapse_single=collapse_single, error_cls=error_cls)
    content = read_text_file(path, encodings=("utf-8", "gbk", "gb18030"), error_cls=error_cls)
    if not content.strip():
        raise error_cls(f"文件内容为空：{path.name}")
    return content.splitlines(), []


def load_document_lines(
    path: Path,
    *,
    collapse_single: bool = False,
    error_cls: type[Exception] = InputError,
) -> List[str]:
    lines, _ = load_document_blocks(path, collapse_single=collapse_single, error_cls=error_cls)
    return lines


def is_table_row(line: str, min_pipes: int = 3) -> bool:
    s = line.strip()
    return s.startswith("|") and s.count("|") >= min_pipes


def is_separator_row(line: str) -> bool:
    return bool(re.fullmatch(r"[|\s:：\-—–]+", line.strip()))


def table_cells(line: str) -> List[str]:
    s = line.strip().strip("|")
    return [c.strip() for c in s.split("|")]


def split_table_row(line: str) -> List[str]:
    raw = line.strip()
    if raw.startswith("|"):
        raw = raw[1:]
    if raw.endswith("|"):
        raw = raw[:-1]
    return [cell.strip() for cell in raw.split("|")]


def substantive_length(text: str) -> int:
    cleaned = re.sub(r"```[\s\S]*?```", "", text)
    cleaned = re.sub(r"[#>*|`\-_=~【】\[\]()（）\s。，、；：！？\"'.,;:!?]", "", cleaned)
    return len(cleaned)
