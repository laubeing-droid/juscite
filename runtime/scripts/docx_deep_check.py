# -*- coding: utf-8 -*-
"""批5-02（issue #9）W7 文书交付深检七项 —— docx 深检 CLI（主仓自持脚本）。

检查将要交付的实际文件——正文、表格、页眉脚、文本框、批注、修订、隐藏残留逐项真扫；
占位符残留与禁值逐 part 扫。纯标准库 zipfile + ElementTree 实现。

协议（stdin JSON 进 / stdout JSON 出 / exit 0）：
  入参 {"path": str, "forbidden_values": [str], "allow_comments": bool,
        "allow_revisions": bool}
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

UNRESOLVED = re.compile(r"\{\{[^{}]+\}\}|【[^】]+】")
DTD_MARKERS = re.compile(rb"(?i)<!DOCTYPE|<!ENTITY")
VANISH_RE = re.compile(r"<w:vanish\b")
REVISION_RE = re.compile(r"<w:(?:ins|del|moveFrom|moveTo)\b")
COMMENT_PARTS = {"word/comments.xml", "word/commentsExtended.xml", "word/commentsIds.xml"}
W_NS = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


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


def _parse_request():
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
    resolved = os.path.realpath(path)
    if not os.path.isfile(resolved) or os.path.islink(path):
        fail("file_invalid", resolved, [])
    return resolved, [unicodedata.normalize("NFC", v) for v in forbidden], allow_comments, allow_revisions


def _scan_archive(resolved, forbidden_norm, allow_comments, allow_revisions):
    findings, scanned_parts = [], 0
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
        if (names & COMMENT_PARTS) and not allow_comments:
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
    return document_xml, scanned_parts


def _count_elements(document_xml):
    try:
        root = ElementTree.fromstring(document_xml)
        p_tag, tbl_tag = f"{W_NS}p", f"{W_NS}tbl"
        paragraph_count = sum(1 for node in root.iter() if node.tag == p_tag)
        table_count = sum(1 for node in root.iter() if node.tag == tbl_tag)
        return paragraph_count, table_count
    except (ElementTree.ParseError, UnicodeError, ValueError, KeyError, zipfile.BadZipFile) as exc:
        fail("document_unreadable", f"word/document.xml: {exc}", [])


def main():
    resolved, forbidden_norm, allow_comments, allow_revisions = _parse_request()
    document_xml, scanned_parts = _scan_archive(resolved, forbidden_norm, allow_comments, allow_revisions)
    paragraph_count, table_count = _count_elements(document_xml)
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
            "dtd": "pass", "ooxml": "pass", "placeholders": "pass",
            "forbidden_values": "pass", "comments": "pass",
            "hidden_text": "pass", "revisions": "pass",
        },
    })
    sys.exit(0)


if __name__ == "__main__":
    main()
