# -*- coding: utf-8 -*-
"""批5-02（issue #9）W7 文书交付深检七项 —— docx 深检 CLI（主仓自持脚本）。

口径移植自 legal-harness src/legal_harness/word_template.py final_document_check
（:320-381，SPLIT-LOCAL-3 §13）：检查的就是将要交付的那份实际文件——正文、
表格、页眉脚、文本框、批注、修订、隐藏残留逐项真扫；占位符残留与禁值逐
part 扫。只抄口径零 import（不引入 harness、不引入 python-docx；OOXML 结构
用标准库 zipfile+ElementTree 直读，段落/表格计数取 word/document.xml 的
<w:p>/<w:tbl> 元素计数）。

协议（python-subprocess 通道，stdin JSON 进 / stdout JSON 出 / exit 0）：
  入参 {"path": str, "forbidden_values": [str], "allow_comments": bool,
        "allow_revisions": bool}
  PASS {"status": "PASS", "path": ..., "output_sha256": ...,
        "scanned_parts": n, "paragraph_count": n, "table_count": n,
        "hidden_text": false, "work_placeholders": false,
        "forbidden_values_checked": n,
        "checks": {"dtd": "pass", "ooxml": "pass", "placeholders": "pass",
                   "forbidden_values": "pass", "comments": "pass",
                   "hidden_text": "pass", "revisions": "pass"}}
  FAIL {"status": "FAIL", "error": "delivery_check/<code>:<detail>",
        "findings": [...]}   （ findings 具名到 part，篡改/残留保留现场）

边界声明（harness 同款如实写明）：本检查只对「传入的那份文件」负责——调用
方必须把真正交付的字节送进来（交付链在 rename 前后各检一次，见 documents-
shelf delivery-check 端点），检查 A 交付 B 的用法在本 CLI 之外，不设防。
"""
import hashlib
import json
import os
import posixpath
import re
import sys
import unicodedata
import xml.etree.ElementTree as ElementTree
import zipfile

# 占位符残留口径（harness word_template.py UNRESOLVED 同款）：
# {{...}} 或 【...】（NFC 归一后匹配）。
UNRESOLVED = re.compile(r"\{\{[^{}]+\}\}|【[^】]+】")
# DTD/ENTITY：合法 OOXML part 永不带（防 billion-laughs/外部实体）。
DTD_MARKERS = re.compile(rb"(?i)<!DOCTYPE|<!ENTITY")
# 隐藏文本与修订标记（word/* XML 体内直查）。
VANISH_RE = re.compile(r"<w:vanish\b")
REVISION_RE = re.compile(r"<w:(?:ins|del|moveFrom|moveTo)\b")
# 批注三件 part（存在即算批注面在场）。
COMMENT_PARTS = {"word/comments.xml", "word/commentsExtended.xml", "word/commentsIds.xml"}
W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


class CheckError(Exception):
    def __init__(self, code, detail):
        super().__init__(f"{code}:{detail}")
        self.code = code
        self.detail = detail


def emit(payload):
    sys.stdout.reconfigure(encoding="utf-8")
    json.dump(payload, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")


def fail(code, detail, findings):
    emit({"status": "FAIL", "error": f"delivery_check/{code}:{detail}", "findings": findings})
    sys.exit(0)


def sha256_file(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main():
    try:
        request = json.load(sys.stdin)
    except (ValueError, OSError) as exc:
        fail("request_invalid", str(exc), [])
    path = request.get("path")
    forbidden = request.get("forbidden_values") or []
    allow_comments = bool(request.get("allow_comments"))
    allow_revisions = bool(request.get("allow_revisions"))
    if not isinstance(path, str) or not path:
        fail("file_invalid", "path required", [])
    if not isinstance(forbidden, list) or len(forbidden) != len(set(forbidden)) or any(
        not isinstance(v, str) or not v.strip() for v in forbidden
    ):
        fail("forbidden_values_invalid", "forbidden_values must be unique non-empty strings", [])
    forbidden_norm = [unicodedata.normalize("NFC", v) for v in forbidden]
    resolved = os.path.realpath(path)
    if not os.path.isfile(resolved) or os.path.islink(path):
        fail("file_invalid", resolved, [])

    findings = []
    scanned_parts = 0
    document_xml = None
    try:
        archive = zipfile.ZipFile(resolved, "r")
    except (zipfile.BadZipFile, OSError) as exc:
        fail("document_unreadable", f"{exc}", [])
    with archive:
        names = set(archive.namelist())
        if "word/document.xml" not in names:
            fail("document_unreadable", "word/document.xml missing", [])
        document_xml = archive.read("word/document.xml")
        for name in sorted(names):
            if not name.endswith((".xml", ".rels")):
                continue
            data = archive.read(name)
            if DTD_MARKERS.search(data):
                fail("dtd_forbidden", name, findings)
            try:
                root = ElementTree.fromstring(data)
            except (ElementTree.ParseError, UnicodeError, ValueError) as exc:
                fail("ooxml_invalid", f"{name}: {exc}", findings)
            text = unicodedata.normalize("NFC", "".join(root.itertext()))
            scanned_parts += 1
            if UNRESOLVED.search(text):
                fail("work_placeholder_residue", name, findings)
            if any(v and v in text for v in forbidden_norm):
                fail("forbidden_value_residue", name, findings)
        comments_present = bool(names & COMMENT_PARTS)
        if comments_present and not allow_comments:
            findings.append("comments_present")
        for name in sorted(names):
            if not name.endswith(".xml") or not posixpath.normpath(name).startswith("word/"):
                continue
            body = archive.read(name).decode("utf-8", errors="strict")
            if VANISH_RE.search(body):
                fail("hidden_text_residue", name, findings)
            if not allow_revisions and REVISION_RE.search(body):
                findings.append(f"tracked_revision:{name}")
    if findings:
        fail("residue_found", ";".join(sorted(set(findings))), findings)

    # 正文可读性 + 段落/表格计数（word/document.xml 的 w:p/w:tbl 元素计数；
    # python-docx 不在依赖树——结构计数同语义零新依赖）。
    try:
        root = ElementTree.fromstring(document_xml)
        paragraph_count = 0
        table_count = 0
        for node in root.iter():
            tag = node.tag
            if tag == f"{W_NS}p":
                paragraph_count += 1
            elif tag == f"{W_NS}tbl":
                table_count += 1
    except (ElementTree.ParseError, UnicodeError, ValueError, KeyError, zipfile.BadZipFile) as exc:
        fail("document_unreadable", f"word/document.xml: {exc}", [])

    emit({
        "status": "PASS",
        "path": resolved,
        "output_sha256": sha256_file(resolved),
        "scanned_parts": scanned_parts,
        "paragraph_count": paragraph_count,
        "table_count": table_count,
        "hidden_text": False,
        "work_placeholders": False,
        "forbidden_values_checked": len(forbidden_norm),
        "checks": {
            "dtd": "pass",
            "ooxml": "pass",
            "placeholders": "pass",
            "forbidden_values": "pass",
            "comments": "pass",
            "hidden_text": "pass",
            "revisions": "pass",
        },
    })
    sys.exit(0)


if __name__ == "__main__":
    main()
