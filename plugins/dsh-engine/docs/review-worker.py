"""Plugin-owned deterministic OOXML comments and contract comparison (stdlib only)."""
import base64
import difflib
import hashlib
import importlib.util
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import posixpath
import re
import sys
import tempfile
from xml.dom import Node, minidom
from xml.etree import ElementTree
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
REL = "http://schemas.openxmlformats.org/package/2006/relationships"
CT = "http://schemas.openxmlformats.org/package/2006/content-types"
COMMENTS_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments"
COMMENTS_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.comments+xml"
FIXED_DATE = "2000-01-01T00:00:00Z"


def required_string(value, name):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name}必须是非空文本")
    return value.strip()


def parse_xml(data):
    if b"<!DOCTYPE" in data.upper() or b"<!ENTITY" in data.upper():
        raise ValueError("不支持含实体声明的 OOXML")
    return minidom.parseString(data)


def read_package(raw_path):
    path = Path(required_string(raw_path, "文书路径"))
    if not path.is_absolute() or path.suffix.lower() != ".docx":
        raise ValueError("文书路径必须是 .docx 绝对路径")
    if not path.is_file():
        raise FileNotFoundError("文书文件不存在")
    with ZipFile(path) as archive:
        names = archive.namelist()
        if len(names) != len(set(names)):
            raise ValueError("DOCX 存在重复部件名")
        parts = {}
        for entry in archive.infolist():
            if entry.file_size > 64 * 1024 * 1024 and entry.filename.endswith(".xml"):
                raise ValueError("OOXML 单部件超过 64 MiB")
            parts[entry.filename] = archive.read(entry)
    for name in ("[Content_Types].xml", "_rels/.rels", "word/document.xml"):
        if name not in parts:
            raise ValueError(f"DOCX 缺少部件：{name}")
    return path.resolve(), parts


def elements(root, name):
    return root.getElementsByTagNameNS(W, name)


def is_word(node, name):
    return node.nodeType == Node.ELEMENT_NODE and node.namespaceURI == W and node.localName == name


def text_content(node, deleted=False):
    if is_word(node, "del") and not deleted:
        return ""
    if is_word(node, "t") or (deleted and is_word(node, "delText")):
        return "".join(child.data for child in node.childNodes if child.nodeType in (Node.TEXT_NODE, Node.CDATA_SECTION_NODE))
    if is_word(node, "tab"):
        return "\t"
    if is_word(node, "br") or is_word(node, "cr"):
        return "\n"
    return "".join(text_content(child, deleted) for child in node.childNodes)


def paragraphs(document):
    return list(elements(document, "p"))


def word_element(document, name, attributes=None):
    root = document.documentElement
    prefix = root.prefix or "jcword"
    suffix = 1
    while root.getAttribute(f"xmlns:{prefix}") not in ("", W):
        prefix = f"jcword{suffix}"
        suffix += 1
    if root.getAttribute(f"xmlns:{prefix}") != W:
        root.setAttribute(f"xmlns:{prefix}", W)
    node = document.createElementNS(W, f"{prefix}:{name}")
    for key, value in (attributes or {}).items():
        node.setAttributeNS(W, f"{prefix}:{key}", str(value))
    return node


def xml_part(document):
    return document.toxml(encoding="utf-8")


def comments_parts(parts, create=False):
    rel_name = "word/_rels/document.xml.rels"
    relations = parse_xml(parts[rel_name]) if rel_name in parts else minidom.parseString(f'<Relationships xmlns="{REL}"/>')
    matching = [r for r in relations.getElementsByTagNameNS(REL, "Relationship") if r.getAttribute("Type") == COMMENTS_REL]
    if len(matching) > 1:
        raise ValueError("DOCX 存在多个批注部件关系")
    name = "word/comments.xml"
    if matching:
        relation = matching[0]
        if relation.getAttribute("TargetMode") == "External":
            raise ValueError("批注部件不得使用外部关系")
        name = posixpath.normpath(posixpath.join("word", relation.getAttribute("Target")))
        if name.startswith("../") or name.startswith("/") or "\\" in name:
            raise ValueError("批注部件路径无效")
    if name in parts:
        comments = parse_xml(parts[name])
        if comments.documentElement.namespaceURI != W or comments.documentElement.localName != "comments":
            raise ValueError("批注部件根节点无效")
    elif matching:
        raise ValueError("批注关系指向缺失的部件")
    else:
        comments = minidom.parseString(f'<w:comments xmlns:w="{W}"/>')
    types = parse_xml(parts["[Content_Types].xml"])
    overrides = [n for n in types.getElementsByTagNameNS(CT, "Override") if n.getAttribute("PartName") == f"/{name}"]
    if create:
        if not matching:
            ids = {r.getAttribute("Id") for r in relations.getElementsByTagNameNS(REL, "Relationship")}
            index = 1
            while f"rIdComments{index}" in ids:
                index += 1
            prefix = relations.documentElement.prefix
            relation = relations.createElementNS(REL, f"{prefix}:Relationship" if prefix else "Relationship")
            relation.setAttribute("Id", f"rIdComments{index}")
            relation.setAttribute("Type", COMMENTS_REL)
            relation.setAttribute("Target", posixpath.relpath(name, "word"))
            relations.documentElement.appendChild(relation)
        if not overrides:
            prefix = types.documentElement.prefix
            override = types.createElementNS(CT, f"{prefix}:Override" if prefix else "Override")
            override.setAttribute("PartName", f"/{name}")
            override.setAttribute("ContentType", COMMENTS_TYPE)
            types.documentElement.appendChild(override)
        elif len(overrides) != 1 or overrides[0].getAttribute("ContentType") != COMMENTS_TYPE:
            raise ValueError("批注 Content-Type 冲突")
        parts[rel_name] = xml_part(relations)
        parts["[Content_Types].xml"] = xml_part(types)
    return name, comments, bool(matching), len(overrides) == 1 and overrides[0].getAttribute("ContentType") == COMMENTS_TYPE


def inspect_comments(parts):
    document = parse_xml(parts["word/document.xml"])
    if not is_word(document.documentElement, "document") or len(elements(document, "body")) != 1:
        raise ValueError("DOCX 主文档根节点或正文结构无效")
    _, comments, has_relation, has_type = comments_parts(parts)
    records = []
    errors = []
    ids = set()
    anchors = {}
    active = set()
    counts = {name: {} for name in ("commentRangeStart", "commentRangeEnd", "commentReference")}

    def visit(node):
        if is_word(node, "del"):
            return
        if node.nodeType == Node.ELEMENT_NODE and node.namespaceURI == W and node.localName in counts:
            kind = node.localName
            cid = node.getAttributeNS(W, "id")
            counts[kind][cid] = counts[kind].get(cid, 0) + 1
            if kind == "commentRangeStart":
                active.add(cid)
                anchors.setdefault(cid, "")
            elif kind == "commentRangeEnd":
                if cid not in active:
                    errors.append(f"批注 {cid} 的范围结束早于开始")
                active.discard(cid)
        elif is_word(node, "t") or is_word(node, "tab") or is_word(node, "br"):
            for cid in active:
                anchors[cid] += text_content(node)
        for child in node.childNodes:
            visit(child)

    visit(document.documentElement)
    for node in elements(comments, "comment"):
        cid = node.getAttributeNS(W, "id")
        if cid in ids:
            errors.append(f"重复批注 id：{cid}")
        ids.add(cid)
        records.append({"id": cid, "author": node.getAttributeNS(W, "author"), "date": node.getAttributeNS(W, "date"),
                        "text": "\n".join(text_content(p) for p in paragraphs(node)), "anchor": anchors.get(cid, "")})
        start = counts["commentRangeStart"].get(cid, 0)
        end = counts["commentRangeEnd"].get(cid, 0)
        reference = counts["commentReference"].get(cid, 0)
        if reference != 1 or start != end or start > 1:
            errors.append(f"批注 {cid} 引用不闭合：start={start}, end={end}, reference={reference}")
    for kind, seen in counts.items():
        for cid in seen:
            if cid not in ids:
                errors.append(f"{kind} 引用了不存在的批注 {cid}")
    if records and not has_relation:
        errors.append("批注缺少 document.xml 关系")
    if records and not has_type:
        errors.append("批注缺少 Content-Type")
    return {"comments": records, "count": len(records), "valid": not errors, "errors": errors}


def split_run(run, offset):
    """Split only the selected run, retaining its formatting and sibling markup."""
    document = run.ownerDocument
    left = run.cloneNode(False)
    right = run.cloneNode(False)
    consumed = 0
    for child in run.childNodes:
        if is_word(child, "rPr"):
            left.appendChild(child.cloneNode(True))
            right.appendChild(child.cloneNode(True))
            continue
        value = text_content(child)
        end = consumed + len(value)
        if value and consumed < offset < end:
            if not is_word(child, "t"):
                raise ValueError("定位点落在不可拆分的域或内联对象中")
            for target, fragment in ((left, value[:offset-consumed]), (right, value[offset-consumed:])):
                node = child.cloneNode(False)
                node.setAttribute("xml:space", "preserve")
                node.appendChild(document.createTextNode(fragment))
                target.appendChild(node)
        elif end <= offset:
            left.appendChild(child.cloneNode(True))
        else:
            right.appendChild(child.cloneNode(True))
        consumed = end
    parent = run.parentNode
    parent.insertBefore(left, run)
    parent.insertBefore(right, run)
    parent.removeChild(run)
    return right


def boundary(paragraph, offset):
    consumed = 0
    for run in list(elements(paragraph, "r")):
        ancestor = run.parentNode
        skipped = False
        while ancestor is not paragraph:
            if ancestor is None or is_word(ancestor, "p") or is_word(ancestor, "del"):
                skipped = True
                break
            ancestor = ancestor.parentNode
        if skipped:
            continue
        size = len(text_content(run))
        if not size:
            continue
        if offset == consumed:
            return run.parentNode, run
        if consumed < offset < consumed + size:
            right = split_run(run, offset - consumed)
            return right.parentNode, right
        if offset == consumed + size:
            return run.parentNode, run.nextSibling
        consumed += size
    raise ValueError("无法将批注定位映射到文本 run")


def write_comments(parts, request):
    author = required_string(request.get("author"), "审查人")
    date = request.get("date", FIXED_DATE)
    if not isinstance(date, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z", date):
        raise ValueError("date 必须是 UTC ISO 时间（或省略使用固定元数据时间）")
    datetime.fromisoformat(date.replace("Z", "+00:00"))
    plan = request.get("comments")
    if not isinstance(plan, list) or not 1 <= len(plan) <= 500:
        raise ValueError("comments 必须含 1 至 500 项")
    original = inspect_comments(parts)
    if not original["valid"]:
        raise ValueError("原文书批注结构无效：" + "；".join(original["errors"]))
    document = parse_xml(parts["word/document.xml"])
    initial_text = text_content(document.documentElement)
    name, comments, _, _ = comments_parts(parts, create=True)
    existing = list(elements(comments, "comment"))
    next_id = max((int(n.getAttributeNS(W, "id")) for n in existing if n.getAttributeNS(W, "id").isdigit()), default=-1) + 1
    applied, skipped = [], []
    severity_names = {"critical": "严重", "high": "高", "medium": "中", "low": "低", "高风险": "高", "中风险": "中", "低风险": "低"}
    for position, item in enumerate(plan):
        if not isinstance(item, dict):
            raise ValueError(f"第 {position+1} 项批注必须是对象")
        target = required_string(item.get("search", item.get("target_text")), "批注定位文本")
        message = required_string(item.get("comment"), "批注内容")
        severity = item.get("severity", item.get("risk_level"))
        if severity is not None:
            if severity not in severity_names:
                raise ValueError("批注风险级别不在闭集中")
            message = f"风险等级：{severity_names[severity]}\n{message}"
        candidates = []
        for paragraph in paragraphs(document):
            content = text_content(paragraph)
            start = 0
            while True:
                at = content.find(target, start)
                if at < 0:
                    break
                candidates.append((paragraph, at))
                start = at + len(target)
        occurrence = item.get("occurrence")
        if occurrence is None:
            if len(candidates) != 1:
                raise ValueError(f"第 {position+1} 项定位命中 {len(candidates)} 处；请补 occurrence 精确指定，不作回退")
            paragraph, at = candidates[0]
        elif isinstance(occurrence, bool) or not isinstance(occurrence, int) or occurrence < 1 or occurrence > len(candidates):
            raise ValueError(f"第 {position+1} 项 occurrence 超出命中范围")
        else:
            paragraph, at = candidates[occurrence-1]
        scope = item.get("scope", "text")
        if scope not in ("text", "paragraph"):
            raise ValueError("scope 只允许 text 或 paragraph")
        anchor = target if scope == "text" else text_content(paragraph)
        # Reapplying the same review never grows duplicate comments.
        current = inspect_comments({**parts, name: xml_part(comments), "word/document.xml": xml_part(document)})
        duplicate = next((r for r in current["comments"] if r["author"] == author and r["text"] == message and r["anchor"] == anchor), None)
        if duplicate:
            skipped.append({"index": position, "id": duplicate["id"], "reason": "already_applied",
                            "segment": text_content(paragraph),
                            "range": [at if scope == "text" else 0,
                                      at + len(target) if scope == "text" else len(anchor)],
                            "before": target})
            continue
        cid = str(next_id)
        next_id += 1
        start = at if scope == "text" else 0
        end = at + len(target) if scope == "text" else len(anchor)
        parent, before = boundary(paragraph, end)
        end_node = word_element(document, "commentRangeEnd", {"id": cid})
        parent.insertBefore(end_node, before)
        ref = word_element(document, "r")
        properties = word_element(document, "rPr")
        properties.appendChild(word_element(document, "rStyle", {"val": "CommentReference"}))
        ref.appendChild(properties)
        ref.appendChild(word_element(document, "commentReference", {"id": cid}))
        parent.insertBefore(ref, end_node.nextSibling)
        parent, before = boundary(paragraph, start)
        parent.insertBefore(word_element(document, "commentRangeStart", {"id": cid}), before)
        comment = word_element(comments, "comment", {"id": cid, "author": author, "date": date})
        for line in message.split("\n"):
            paragraph_node = word_element(comments, "p")
            run = word_element(comments, "r")
            text = word_element(comments, "t")
            text.setAttribute("xml:space", "preserve")
            text.appendChild(comments.createTextNode(line))
            run.appendChild(text)
            paragraph_node.appendChild(run)
            comment.appendChild(paragraph_node)
        comments.documentElement.appendChild(comment)
        applied.append({"index": position, "id": cid, "anchor": anchor,
                        "segment": text_content(paragraph), "range": [start, end], "before": target})
    if text_content(document.documentElement) != initial_text:
        raise ValueError("批注处理改变正文，产物已拒绝")
    parts[name] = xml_part(comments)
    parts["word/document.xml"] = xml_part(document)
    verification = inspect_comments(parts)
    if not verification["valid"]:
        raise ValueError("批注校验失败：" + "；".join(verification["errors"]))
    return {"applied": applied, "skipped": skipped, "verification": verification}


def write_package(parts, source, raw_output):
    output = Path(required_string(raw_output, "输出路径"))
    if not output.is_absolute() or output.suffix.lower() != ".docx":
        raise ValueError("输出必须是 .docx 绝对路径")
    if output.resolve() == source:
        raise ValueError("禁止覆盖原件，请另选输出文件")
    output.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".docx-review-", dir=output.parent)
    os.close(fd)
    try:
        with ZipFile(temporary, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
            for name in sorted(parts):
                info = ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
                info.compress_type = ZIP_DEFLATED
                info.create_system = 0
                info.external_attr = 0
                archive.writestr(info, parts[name])
        with ZipFile(temporary) as archive:
            if archive.testzip() is not None:
                raise ValueError("DOCX ZIP 校验失败")
        os.replace(temporary, output)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return str(output)


# ==== P03-W52（A0116/WP3.2）：审查意见书命令 ======================================
# ElementCatalog report.rs build_opinion_md 字段顺序转写（抬头元信息→综合意见→风险概览→
# 逐项详见→未落痕事项→声明），只作字段/顺序边界对拍，不装第二 OOXML 写核：
# 本命令只产 Markdown 文本，docx 由 JS 交付层沿现 buildTrackedDocx 同款最小包写出。
# Python 字符串按 code point 处理中文（JS 端 UTF-16 代理对已在 /review/revisions
# 与交付层映射处转成整段文本再传入，本端不收 offset、不劈代理对）。
OPINION_STATUS = {
    "applied": "已在修订版正文直接修改并批注",
    "comment-only": "以批注形式提示",
    "not-found": "未在 Word 中落痕：原文未找到（缺条款无锚，首版不落稿）",
    "skipped": "未在 Word 中落痕，仅在本意见书提示",
}
OPINION_RISK = {"critical": "P0", "high": "P0", "medium": "P1", "low": "P2",
                "P0": "P0", "P1": "P1", "P2": "P2", "高风险": "P0", "中风险": "P1", "低风险": "P2"}


def opinion_command(request):
    """意见书 Markdown 组装：全部 skipped 仍入意见书；署名与批注一致（author）。"""
    author = str(request.get("author") or "juscite").strip() or "juscite"
    items = request.get("items")
    if not isinstance(items, list) or not items:
        raise ValueError("意见书需要非空 items 数组")
    rows = []
    for position, item in enumerate(items):
        if not isinstance(item, dict):
            raise ValueError(f"第 {position+1} 项意见必须是对象")
        clause = str(item.get("clause", "")).strip()
        status = str(item.get("status", "")).strip()
        if status not in OPINION_STATUS:
            raise ValueError(f"第 {position+1} 项 status 只允许 {'/'.join(sorted(OPINION_STATUS))}")
        risk = OPINION_RISK.get(str(item.get("risk", "")).strip())
        rows.append({
            "clause": clause or str(item.get("before", "")).strip() or f"第 {position+1} 项",
            "before": str(item.get("before", "")),
            "after": str(item.get("after", "")),
            "status": status,
            "reason": str(item.get("reason", "")).strip(),
            "risk": risk or "P2",
        })
    header = request.get("header") if isinstance(request.get("header"), dict) else {}
    counts = {status: sum(1 for row in rows if row["status"] == status) for status in OPINION_STATUS}
    risk_counts = {level: sum(1 for row in rows if row["risk"] == level) for level in ("P0", "P1", "P2")}

    md = ""
    for key, label in (("contract_type", "合同类型"), ("stance", "审查立场"), ("strictness", "审查口径")):
        value = str(header.get(key, "")).strip()
        if value:
            md += f"**{label}:**{value}\n\n"
    md += f"**出具日期:**{str(header.get('date') or datetime.now(timezone.utc).strftime('%Y-%m-%d'))}\n\n"
    md += f"**审查署名:**{author}（与修订/批注署名一致）\n\n"
    md += "---\n\n"

    md += "## 一、综合审查意见\n\n"
    summary = str(header.get("summary", "")).strip()
    if summary:
        md += summary + "\n\n"
    md += (f"本次所选 {len(rows)} 项：落稿修改 {counts['applied']} 项、仅批注 {counts['comment-only']} 项、"
           f"未找到 {counts['not-found']} 项、未落痕 {counts['skipped']} 项。"
           "未落稿项绝不写已改；接受建议与 Word 接受修订分别记录，均不表示对方同意或合同已签。\n\n")

    md += "## 二、风险概览\n\n"
    md += (f"本次共识别 **{len(rows)}** 项意见：P0(优先处理){risk_counts['P0']} 项、"
           f"P1(建议修改){risk_counts['P1']} 项、P2(优化项){risk_counts['P2']} 项。\n\n")

    md += "## 三、详细审查意见\n\n"
    for index, row in enumerate(rows, start=1):
        md += f"### {index}. [{row['risk']}] {row['clause']}\n\n"
        if row["before"]:
            md += f"- **原条款:**{row['before']}\n"
        if row["after"]:
            md += f"- **建议措辞:**{row['after']}\n"
        if row["reason"]:
            md += f"- **风险后果与依据:**{row['reason']}\n"
        md += f"- **处理方式:**{OPINION_STATUS[row['status']]}\n\n"

    pending = [row for row in rows if row["status"] in ("not-found", "skipped", "comment-only")]
    if pending:
        md += "## 四、未在 Word 中落痕、仅在本意见书提示的事项\n\n"
        md += "以下事项因定位限制（原文未找到/结构不支持/仅批注提示）未在修订版正文落痕，请在本意见书中查阅：\n\n"
        for index, row in enumerate(pending, start=1):
            line = f"{index}. [{row['risk']}] {row['clause']}"
            if row["reason"]:
                line += f"（{row['reason']}）"
            md += line + "\n"
        md += "\n"

    md += "---\n\n"
    md += ("> **声明:** 本意见书基于所提供合同文本及现有信息出具，仅供内部决策参考，"
           "不构成对交易最终法律判断；标注「待核实」「未提及/待补充」处需另行核实。"
           "最终接受/签章/递交由委托方律师作出，本意见书不代其决定。\n\n")
    md += f"> 本意见书由 Juscite（{author}）合同审查辅助生成。\n"
    return {"ok": True, "operation": "opinion", "author": author, "counts": counts,
            "risk_counts": risk_counts, "content": md, "legal_assessment": "not_performed"}


def compare(request):
    granularity = request.get('granularity', 'line')
    if granularity not in ('line', 'character'):
        raise ValueError('granularity 必须为 line 或 character')
    def content(key, path_key):
        if granularity == 'character' and key in request:
            if not isinstance(request[key], str):
                raise ValueError('逐字对照需要原始文本')
            return request[key]
        if key in request:
            return required_string(request[key], key).replace("\r\n", "\n")
        _, parts = read_package(request.get(path_key))
        return "\n".join(text_content(p) for p in paragraphs(parse_xml(parts["word/document.xml"])))
    def _diff_id(idx, before_s, after_s):
        import hashlib
        b8 = (before_s or "")[:8]
        a8 = (after_s or "")[:8]
        digest = hashlib.sha1((b8 + "\x00" + a8).encode("utf-8")).hexdigest()[:8]
        return f"d{idx + 1}_{digest}"

    before, after = content("before_text", "before_path"), content("after_text", "after_path")
    if granularity == 'character':
        changes = []
        report = ['# 合同逐字对照', '按 Unicode 码点计数，从 0 起、右端不含。不判断法律效力。']
        for kind, a, b, c, d in difflib.SequenceMatcher(None, before, after, autojunk=False).get_opcodes():
            if kind == 'equal':
                continue
            b_txt, a_txt = before[a:b], after[c:d]
            changes.append(dict(kind=kind, before=b_txt, after=a_txt,
                                diff_id=_diff_id(len(changes), b_txt, a_txt),
                                source=dict(before_line=before.count('\n', 0, a) + 1, after_line=after.count('\n', 0, c) + 1, paragraph_index=0),
                                char_offsets=dict(a_start=a, a_end=b, b_start=c, b_end=d)))
            report.append(f'{kind} · 原文 [{a},{b}) {b_txt!r} → 修订 [{c},{d}) {a_txt!r}')
        return dict(ok=True, identical=not changes, count=len(changes), changes=changes,
                    before=before, after=after, granularity='character', offset_unit='unicode_codepoint',
                    content='\n\n'.join(report), legal_assessment='not_performed')
    old, new = before.split("\n"), after.split("\n")
    changes = []
    for kind, a, b, c, d in difflib.SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
        if kind != "equal":
            b_lines, a_lines = old[a:b], new[c:d]
            changes.append({
                "kind": kind,
                "diff_id": _diff_id(len(changes), "\n".join(b_lines), "\n".join(a_lines)),
                "source": {"before_line": a + 1, "after_line": c + 1, "paragraph_index": a},
                "before_range": [a + 1, b],
                "after_range": [c + 1, d],
                "before": b_lines,
                "after": a_lines,
            })
    report = "# 合同比对\n\n" + f"共 {len(changes)} 处差异。\n\n" + "\n".join(
        f"## 差异 {i+1} · {row['kind']}\n\n原稿：\n\n" + "\n".join("> " + line for line in row["before"]) + "\n\n修订稿：\n\n" + "\n".join("> " + line for line in row["after"]) + "\n" for i, row in enumerate(changes))
    return {"ok": True, "identical": not changes, "count": len(changes), "changes": changes, "content": report,
            "view": "当前正文（插入可见、删除修订不计入）", "legal_assessment": "not_performed"}


def _docling_module():
    """P01-W10：仅 docling-import / sat-segment 分支 lazy import 私有原模块。

    upstream/contextgem/docling.py 按文件路径加载（避免与 pip docling 包撞名）；
    未装 docling-core 时模块导入即抛 ImportError（源 _check_docling_core 具名检查）。
    """
    path = Path(__file__).resolve().parent / "upstream" / "contextgem" / "docling.py"
    if not path.is_file():
        raise ValueError(f"私有 Docling 转换模块缺失: {path}")
    spec = importlib.util.spec_from_file_location("juscite_docling", path)
    module = importlib.util.module_from_spec(spec)
    # dataclass 解析注解会查 sys.modules.get(cls.__module__)，必须先注册再执行
    sys.modules["juscite_docling"] = module
    try:
        spec.loader.exec_module(module)
    except ImportError as error:
        del sys.modules["juscite_docling"]
        raise ValueError(f"docling-core 未安装，Docling JSON 导入仅此入口不可用（其余文书/OCR 路径不受影响）: {error}") from None
    return module


def _docling_convert(request):
    """读受控目录内已存在的 Docling JSON，转换成段落/图全要素（原件不改）。"""
    raw = required_string(request.get("path"), "Docling JSON 路径")
    path = Path(raw)
    if not path.is_file():
        raise FileNotFoundError("Docling JSON 文件不存在")
    module = _docling_module()
    from docling_core.types.doc import DoclingDocument
    document = DoclingDocument.load_from_json(str(path))
    paragraphs, images = module._convert_docling_document(document)
    return module, document, paragraphs, images


def docling_import(request):
    """Docling JSON → 普通 JSON（paragraphs/images/custom_data/未关联标记）。

    未关联原 PDF 时只回 JSON/prov 定位，不伪可打开原件；URL 图不请求网络；
    缺图分原因（无图数据/本地文件未授权/URL/数据不可读）；iCalendar 不在本转换器。
    """
    module, document, paragraphs, images = _docling_convert(request)
    paragraph_entries = [{
        "raw_text": paragraph.raw_text,
        "additional_context": paragraph.additional_context,
        "page_numbers": list(paragraph.page_numbers),
        "sentences": [{"raw_text": sentence.raw_text} for sentence in paragraph.sentences],
        "custom_data": paragraph.custom_data,
    } for paragraph in paragraphs]
    image_entries = [{
        "mime_type": image.mime_type,
        "base64_data": image.base64_data,
        "custom_data": image.custom_data,
    } for image in images]
    pictures = list(getattr(document, "pictures", []) or [])
    missing_by_reason = {}
    for picture in pictures:
        if module._image_data(picture, document) is None:
            reason = module._missing_image_source(picture)
            missing_by_reason[reason] = missing_by_reason.get(reason, 0) + 1
    return {
        "ok": True,
        "importer": "contextgem-docling",
        "paragraph_count": len(paragraph_entries),
        "image_count": len(image_entries),
        "paragraphs": paragraph_entries,
        "images": image_entries,
        "unattached": {
            "pictures_total": len(pictures),
            "images_attached": len(image_entries),
            "missing_by_reason": missing_by_reason,
            "note": "未关联原 PDF 时只回 JSON/prov 定位；URL 图不请求网络；iCalendar 内容归 schedule-links，不经本转换器",
        },
    }


def sat_segment(request):
    """同一私有原模块的段落/句子切分视图。

    离线不跑 SaT 分句模型：仅 one_sentence 段（标题/表行/表单字段等）自带整段句，
    其余段落整段标 unsegmented。
    """
    _, _, paragraphs, _ = _docling_convert(request)
    segments = []
    for paragraph in paragraphs:
        if paragraph.sentences:
            for sentence in paragraph.sentences:
                segments.append({
                    "raw_text": sentence.raw_text,
                    "additional_context": sentence.additional_context,
                    "page_numbers": list(sentence.page_numbers),
                    "custom_data": sentence.custom_data,
                })
        else:
            segments.append({
                "raw_text": paragraph.raw_text,
                "additional_context": paragraph.additional_context,
                "page_numbers": list(paragraph.page_numbers),
                "custom_data": paragraph.custom_data,
                "unsegmented": True,
            })
    return {"ok": True, "segment_count": len(segments), "segments": segments}


# ==== P03-W09（A0139/A0062/A0140/A0269）：审查状态 DOCX 部件读写 =====================
# docx-metadata.js 语义等价的 python-docx OPC part 实现（受管 Office Python 链）：
#   stamp     docProps/custom.xml 四属性 upsert（Juscite 键；旧 Vaquill 键读取兼容；
#             255 封顶不劈代理对；不删第三方 DMS 键）；
#   snapshot  审查快照 customXml part（root 命名空间族匹配；写=整 part upsert，
#             读=原文返回、解析在 JS 端容 ns 前缀与坏 payload）；
#   negotiation 谈判四态 customXml part（同上；valid-state 过滤在 JS 端）；
#   ledger    治理台账 customXml part（append=读-改-写一次往返 + 稳定序列化 SHA-256
#             重算；check=三态 not_present/unknown/verified/modified）。
# 写面产物同目录临时文件后原子替换，源 DOCX 不写回（复用 write_package 同款纪律）。

META_REVIEW_NS = "https://juscite.app/review/1"
META_NEGOTIATION_NS = "https://juscite.app/negotiation/1"
META_GOVERNANCE_NS = "https://juscite.app/governance/1"
META_NS_FAMILIES = {
    "snapshot": (META_REVIEW_NS, "https://vaquill.ai/review/1"),
    "negotiation": (META_NEGOTIATION_NS, "https://vaquill.ai/negotiation/1"),
    "ledger": (META_GOVERNANCE_NS, "https://vaquill.ai/governance/1"),
}
META_PROPS_NS = "http://schemas.openxmlformats.org/officeDocument/2006/custom-properties"
META_PROPS_VT = "http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"
META_PROPS_FMTID = "{D5CDD505-2E9C-101B-9397-08002B2CF9AE}"
META_STAMP_KEYS = {
    "status": "JusciteReviewStatus", "by": "JusciteReviewedBy",
    "at": "JusciteReviewedAt", "type": "JusciteContractType",
}
META_LEGACY_STAMP_KEYS = {
    "status": "VaquillReviewStatus", "by": "VaquillReviewedBy",
    "at": "VaquillReviewedAt", "type": "VaquillContractType",
}


def meta_docx_module():
    """受管 python-docx 惰性导入（stdlib-only 既有命令不受影响）；缺件具名 503。"""
    try:
        from docx.opc.constants import CONTENT_TYPE as CT
        from docx.opc.constants import RELATIONSHIP_TYPE as RT
        from docx.opc.package import OpcPackage
        from docx.opc.packuri import PackURI
        from docx.opc.part import Part
    except ImportError as error:
        raise ValueError("python-docx 未安装（受管 Office 运行时缺件）：DOCX 部件读写不可用，其余文书路径不受影响") from None
    return OpcPackage, Part, PackURI, RT, CT


def meta_root_ns(blob):
    """customXml part 的 root 命名空间；坏 XML 返回 None（不当作同族）。"""
    try:
        root = ElementTree.fromstring(blob)
    except Exception:
        return None
    tag = root.tag
    return tag[1:tag.index("}")] if tag.startswith("{") else ""


def meta_family_parts(package, content_type, ns_list):
    return [part for part in package.iter_parts()
            if part.content_type == content_type and meta_root_ns(part.blob) in ns_list]


def meta_read_custom_xml(package, content_type, ns_list):
    parts = meta_family_parts(package, content_type, ns_list)
    if not parts:
        return False, None
    return True, parts[0].blob.decode("utf-8")


def meta_upsert_custom_xml(package, content_type, part_cls, pack_uri, rel_type, ns_list, xml_bytes):
    """按 root 命名空间族整 part 替换（原件同族 part 摘除后按未占用 itemN.xml 重挂）。"""
    for rel_id, relationship in list(package.rels.items()):
        try:
            target = relationship.target_part
        except Exception:
            continue  # 外部关系无 target_part，跳过
        if target.content_type == content_type and meta_root_ns(target.blob) in ns_list:
            del package.rels[rel_id]
    taken = {str(part.partname) for part in package.iter_parts()}
    index = 1
    while f"/customXml/item{index}.xml" in taken:
        index += 1
    part = part_cls(pack_uri(f"/customXml/item{index}.xml"), content_type, xml_bytes, package)
    package.rels.add_relationship(rel_type, part, package.rels._next_rId)
    return f"/customXml/item{index}.xml"


def meta_properties_part(package, content_type):
    return next((part for part in package.iter_parts() if part.content_type == content_type), None)


def meta_properties_of(blob):
    """docProps/custom.xml 全部属性（name→值文本）；无部件返回空表。"""
    if blob is None:
        return {}
    document = parse_xml(blob)
    values = {}
    for node in document.getElementsByTagNameNS(META_PROPS_NS, "property"):
        name = node.getAttribute("name")
        text = "".join(child.firstChild.data if child.firstChild else ""
                       for child in node.childNodes if child.nodeType == Node.ELEMENT_NODE)
        values[name] = text
    return values


def meta_upsert_property(package, content_type, part_cls, pack_uri, rel_type, name, value):
    """单属性 upsert（properties.ts add() 语义：新建或覆写，不删其他键）；255 封顶。"""
    capped = str(value)[:255]  # Python 字符串按 code point 切片，天然不劈代理对
    part = meta_properties_part(package, content_type)
    if part is not None:
        document = parse_xml(part.blob)
    else:
        document = minidom.parseString(
            f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
            f'<Properties xmlns="{META_PROPS_NS}" xmlns:vt="{META_PROPS_VT}"/>')
    prefix = document.documentElement.prefix or ""
    vt_prefix = "vt"
    prop_tag = f"{prefix}:property" if prefix else "property"
    existing = [node for node in document.getElementsByTagNameNS(META_PROPS_NS, "property")
                if node.getAttribute("name") == name]
    if existing:
        node = existing[0]
    else:
        pids = [int(node.getAttribute("pid")) for node in document.getElementsByTagNameNS(META_PROPS_NS, "property")
                if str(node.getAttribute("pid")).isdigit()]
        node = document.createElementNS(META_PROPS_NS, prop_tag)
        node.setAttribute("fmtid", META_PROPS_FMTID)
        node.setAttribute("pid", str(max(pids, default=1) + 1))
        node.setAttribute("name", name)
        document.documentElement.appendChild(node)
    while node.firstChild:
        node.removeChild(node.firstChild)
    value_node = document.createElementNS(META_PROPS_VT, f"{vt_prefix}:lpwstr")
    value_node.appendChild(document.createTextNode(capped))
    node.appendChild(value_node)
    blob = document.toxml(encoding="utf-8")
    if part is None:
        new_part = part_cls(pack_uri("/docProps/custom.xml"), content_type, blob, package)
        package.rels.add_relationship(rel_type, new_part, package.rels._next_rId)
    else:
        part._blob = blob
    return name


def meta_stable_stringify(value):
    """lib/governance.ts stableStringify 语义等价（sorted keys；null 保留、无 undefined 概念；
    浮点仅限常规小数表示——台账值域为整数/字符串/布尔/null，登记为约束）。"""
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if isinstance(value, (int, float)):
        return json.dumps(value)
    if isinstance(value, str):
        return json.dumps(value, ensure_ascii=False)
    if isinstance(value, list):
        return "[" + ",".join(meta_stable_stringify(item) for item in value) + "]"
    if isinstance(value, dict):
        return "{" + ",".join(json.dumps(key, ensure_ascii=False) + ":" + meta_stable_stringify(value[key])
                              for key in sorted(value)) + "}"
    raise ValueError("台账值类型不可稳定序列化")


def meta_compute_integrity(ledger):
    payload = {key: value for key, value in ledger.items() if key != "integrity"}
    return hashlib.sha256(meta_stable_stringify(payload).encode("utf-8")).hexdigest()


def meta_ledger_from_xml(xml):
    if not xml:
        return None
    match = re.search(r">([A-Za-z0-9+/=\s]*)</(?:[A-Za-z0-9_.-]+:)?g>", xml)
    if not match:
        return None
    try:
        return json.loads(base64.b64decode(match.group(1).strip()).decode("utf-8"))
    except Exception:
        return None


def meta_ledger_to_xml(ledger):
    payload = base64.b64encode(json.dumps(ledger, ensure_ascii=False, separators=(",", ":")).encode("utf-8")).decode("ascii")
    return f'<g xmlns="{META_GOVERNANCE_NS}" v="1">{payload}</g>'


def meta_save_package(package, source, raw_output, verify=None):
    """python-docx 包序列化：同目录临时文件 + 完整性试开 +（可选）内容核验 + 原子替换；
    源 DOCX 不写回。verify(temp_path) 抛错即拒绝落位（临时文件已清理）。"""
    output = Path(required_string(raw_output, "输出路径"))
    if not output.is_absolute() or output.suffix.lower() != ".docx":
        raise ValueError("输出必须是 .docx 绝对路径")
    if output.resolve() == source:
        raise ValueError("禁止覆盖原件，请另选输出文件")
    output.parent.mkdir(parents=True, exist_ok=True)
    fd, temporary = tempfile.mkstemp(prefix=".docx-meta-", dir=output.parent, suffix=".docx")
    os.close(fd)
    try:
        package.save(temporary)
        OpcPackage, _, _, _, _ = meta_docx_module()
        OpcPackage.open(temporary)  # 试开完整性（失败即拒绝落位）
        if verify is not None:
            verify(temporary)
        os.replace(temporary, output)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return str(output)


def metadata_command(operation, request):
    """四个 metadata 命令的统一分派（fail/emit 沿既有协议：抛 ValueError→{ok:false}）。"""
    OpcPackage, Part, PackURI, RT, CT = meta_docx_module()
    action = request.get("action")
    source, _parts = read_package(request.get("path"))
    package = OpcPackage.open(str(source))
    if operation == "stamp":
        if action == "read":
            props_part = meta_properties_part(package, CT.OFC_CUSTOM_PROPERTIES)
            properties = meta_properties_of(props_part.blob if props_part is not None else None)
            # 读回形状对齐 properties.ts VaquillReviewStamp（status/by/at/contractType）。
            def stamp_shape(mapping):
                values = {short: properties.get(name, "") for short, name in mapping.items()}
                return {"status": values["status"], "by": values["by"], "at": values["at"],
                        "contractType": values["type"]}
            juscite = stamp_shape(META_STAMP_KEYS)
            legacy = stamp_shape(META_LEGACY_STAMP_KEYS)
            return {"ok": True, "present": bool(properties), "properties": properties,
                    "juscite": juscite, "legacy": legacy,
                    "source": "juscite" if juscite.get("status") else ("legacy" if legacy.get("status") else None)}
        if action == "props-write":
            prop = request.get("property") or {}
            written = meta_upsert_property(package, CT.OFC_CUSTOM_PROPERTIES, Part, PackURI, RT.CUSTOM_PROPERTIES,
                                           required_string(prop.get("key"), "属性名"), str(prop.get("value", "")))
            return {"ok": True, "written": written, "path": meta_save_package(package, source, request.get("output_path"))}
        if action != "write":
            raise ValueError("stamp action 只允许 write/props-write/read")
        stamp = request.get("stamp")
        if not isinstance(stamp, dict) or not str(stamp.get("status", "")).strip():
            raise ValueError("stamp.write 需要 stamp.status")
        # 键名对齐 properties.ts VaquillReviewStamp 形（status/by/at/contractType）→
        # META_STAMP_KEYS 短键（type）。
        raw = {key: str(stamp.get(key, "")).strip() for key in ("status", "by", "at", "contractType")}
        payload = {"status": raw["status"],
                   "at": raw["at"] or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
        if raw["by"]:
            payload["by"] = raw["by"]
        if raw["contractType"]:
            payload["type"] = raw["contractType"]
        written = {}
        for short, name in META_STAMP_KEYS.items():
            if short in payload:
                written[name] = meta_upsert_property(package, CT.OFC_CUSTOM_PROPERTIES, Part, PackURI,
                                                     RT.CUSTOM_PROPERTIES, name, payload[short])
        return {"ok": True, "written": list(written), "path": meta_save_package(package, source, request.get("output_path"))}
    if operation in ("snapshot", "negotiation"):
        ns = request.get("ns")
        if ns not in META_NS_FAMILIES[operation]:
            raise ValueError(f"{operation} 命名空间须为本产品族（含旧 Vaquill 兼容读取）：{META_NS_FAMILIES[operation]}")
        if action == "read":
            present, xml = meta_read_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, META_NS_FAMILIES[operation])
            return {"ok": True, "present": present, "xml": xml}
        if action != "write":
            raise ValueError(f"{operation} action 只允许 write/read")
        xml = request.get("xml")
        if not isinstance(xml, str) or not xml.strip():
            raise ValueError(f"{operation}.write 需要 xml（JS 端编解码器产物）")
        partname = meta_upsert_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, Part, PackURI,
                                          RT.CUSTOM_XML, META_NS_FAMILIES[operation], xml.encode("utf-8"))
        return {"ok": True, "partname": partname, "path": meta_save_package(package, source, request.get("output_path"))}
    # operation == "ledger"
    if action == "read":
        present, xml = meta_read_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, META_NS_FAMILIES["ledger"])
        return {"ok": True, "present": present, "xml": xml, "ledger": meta_ledger_from_xml(xml) if present else None}
    if action == "write":
        # 逐字 part upsert（writeCustomPart 通用面；台账内容与 integrity 由 JS 端编解码器负责）。
        xml = request.get("xml")
        if not isinstance(xml, str) or not xml.strip():
            raise ValueError("ledger.write 需要 xml（JS 端 ledgerToXml 产物）")
        partname = meta_upsert_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, Part, PackURI,
                                          RT.CUSTOM_XML, META_NS_FAMILIES["ledger"], xml.encode("utf-8"))
        return {"ok": True, "partname": partname, "path": meta_save_package(package, source, request.get("output_path"))}
    if action == "check":
        present, xml = meta_read_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, META_NS_FAMILIES["ledger"])
        if not present:
            return {"ok": True, "present": False, "integrity_state": "not_present"}
        ledger = meta_ledger_from_xml(xml)
        if ledger is None:
            return {"ok": True, "present": True, "ledger": None, "integrity_state": "unknown"}
        state = "unknown" if not ledger.get("integrity") else (
            "verified" if meta_compute_integrity(ledger) == ledger["integrity"] else "modified")
        return {"ok": True, "present": True, "ledger": ledger, "integrity_state": state}
    if action != "append":
        raise ValueError("ledger action 只允许 append/check/read")
    entries = request.get("entries")
    if not isinstance(entries, list) or not all(isinstance(entry, dict) for entry in entries) or not entries:
        raise ValueError("ledger.append 需要 entries（非空事件对象数组）")
    present, xml = meta_read_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, META_NS_FAMILIES["ledger"])
    ledger = meta_ledger_from_xml(xml) if present else {
        "version": 1, "status": "pending_signoff", "requiredLevel": None, "dealBreakerCount": 0,
        "summary": "", "reasons": [], "events": []}
    ledger.setdefault("events", [])
    for entry in entries:
        if not str(entry.get("at", "")).strip() or not str(entry.get("actor", "")).strip() \
                or not str(entry.get("action", "")).strip():
            raise ValueError("台账事件需要 at/actor/action（note 可选）")
        ledger["events"].append({key: entry[key] for key in ("at", "actor", "action", "note") if entry.get(key) is not None})
    if str(request.get("status", "")).strip():
        ledger["status"] = str(request["status"]).strip()
    ledger["integrity"] = meta_compute_integrity(ledger)
    partname = meta_upsert_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, Part, PackURI,
                                      RT.CUSTOM_XML, META_NS_FAMILIES["ledger"], meta_ledger_to_xml(ledger).encode("utf-8"))

    def verify_published(temp_path):
        """落位前回读核验（核验失败抛错：临时文件不替换输出）。"""
        _, reread_xml = meta_read_custom_xml(OpcPackage.open(temp_path), CT.OFC_CUSTOM_XML_PROPERTIES,
                                             META_NS_FAMILIES["ledger"])
        reread_ledger = meta_ledger_from_xml(reread_xml)
        if reread_ledger is None or reread_ledger.get("integrity") != ledger["integrity"]:
            raise ValueError("台账回读校验失败：写入 part 与预期不一致，产物已拒绝")

    return {"ok": True, "partname": partname, "ledger": ledger, "integrity_state": "verified",
            "path": meta_save_package(package, source, request.get("output_path"), verify=verify_published)}


def _meta_selfcheck():
    """受管环境自检（P03-W09 检查入口 --selfcheck，沿 docx_worker._selfcheck 同款具名失败）。"""
    meta_docx_module()
    print(json.dumps({"ok": True, "python-docx": "ok",
                      "commands": ["stamp", "snapshot", "negotiation", "ledger", "opinion"]}, ensure_ascii=False))


def _segmentation_module():
    """P06-W04：仅 --segment-sat / segment-sat 操作按文件路径加载可选分段模块。

    不预导入 wtpsplit_lite；缺依赖/缺本机权重由模块抛具名 sat_unavailable，不静默降级。
    """
    path = Path(__file__).resolve().parent / "upstream" / "contextgem" / "sentence_segmentation.py"
    if not path.is_file():
        raise ValueError(f"可选分段模块缺失: {path}")
    spec = importlib.util.spec_from_file_location("juscite_sentence_segmentation", path)
    module = importlib.util.module_from_spec(spec)
    sys.modules["juscite_sentence_segmentation"] = module
    try:
        spec.loader.exec_module(module)
    except Exception as error:  # pragma: no cover - import failure is named below
        sys.modules.pop("juscite_sentence_segmentation", None)
        raise ValueError(f"sat_unavailable: 分段模块导入失败: {type(error).__name__}") from None
    return module


def segment_sat_command(request):
    """可选 SaT 分段入口：args 支持 segment_sat 开关与 model_dir；缺权重具名 sat_unavailable。"""
    mode = str(request.get("mode") or "paragraphs").strip().lower()
    model_id = request.get("model_id") or request.get("sat_model_id")
    model_dir = request.get("model_dir") or request.get("sat_model_dir")
    module = _segmentation_module()
    try:
        if mode == "paragraphs":
            text = request.get("text")
            if not isinstance(text, str) or not text.strip():
                raise ValueError("segment-sat paragraphs 需要非空 text")
            paragraphs = module.segment_paragraphs(text, model_id=model_id, model_dir=model_dir)
            return {"ok": True, "mode": "paragraphs", "paragraphs": paragraphs, "count": len(paragraphs)}
        if mode == "sentences":
            paragraphs = request.get("paragraphs")
            if paragraphs is None and isinstance(request.get("text"), str):
                if request.get("split") == "newlines":
                    paragraphs = module._split_text_into_paragraphs(request["text"])
                else:
                    paragraphs = [request["text"]]
            segmented = module.segment_sentences(paragraphs, model_id=model_id, model_dir=model_dir)
            return {"ok": True, "mode": "sentences", "paragraphs": segmented, "count": len(segmented)}
        raise ValueError("segment-sat mode 只允许 paragraphs 或 sentences")
    except module.SegmentationError as error:
        code = getattr(error, "code", "sat_unavailable")
        return {"ok": False, "code": code, "error": str(error),
                "status": 503 if code == "sat_unavailable" else 400}
    finally:
        try:
            module.release_sat()
        except Exception:
            pass


def _segment_sat_cli(argv):
    """review-worker.py --segment-sat [--model-dir DIR] [--model-id ID] [--mode M] [request.json [response.json]]

    也支持 --text 直接给合成文本；未给 response.json 时把结果 JSON 打到 stdout。
    """
    args = list(argv)
    flags = {"segment_sat": False, "model_dir": None, "model_id": None, "mode": None, "text": None, "input": None}
    positional = []
    index = 0
    while index < len(args):
        item = args[index]
        if item == "--segment-sat":
            flags["segment_sat"] = True
        elif item in ("--model-dir", "--model-id", "--mode", "--text", "--input"):
            key = item[2:].replace("-", "_")
            if index + 1 >= len(args):
                raise ValueError(f"{item} 缺少参数值")
            flags[key] = args[index + 1]
            index += 1
        elif item.startswith("--model-dir=") or item.startswith("--model-id=") or item.startswith("--mode=") or item.startswith("--text=") or item.startswith("--input="):
            key, _, value = item[2:].partition("=")
            flags[key.replace("-", "_")] = value
        else:
            positional.append(item)
        index += 1
    request = {}
    if positional and Path(positional[0]).is_file():
        request = json.loads(Path(positional[0]).read_text(encoding="utf-8"))
    elif flags.get("input") and Path(flags["input"]).is_file():
        request = json.loads(Path(flags["input"]).read_text(encoding="utf-8"))
    for key in ("model_dir", "model_id", "mode", "text"):
        if flags.get(key) is not None:
            request[key] = flags[key]
    request.setdefault("operation", "segment-sat")
    try:
        result = segment_sat_command(request)
    except Exception as error:
        code = "sat_unavailable" if "sat_unavailable" in str(error) or isinstance(error, ImportError) else "segmentation_failed"
        result = {"ok": False, "code": code, "error": str(error), "status": 503 if code == "sat_unavailable" else 400}
    response_path = positional[1] if len(positional) > 1 else None
    text = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
    if response_path:
        Path(response_path).write_text(text, encoding="utf-8")
    else:
        print(text)
    return 0 if result.get("ok") else 1


def main(request):
    operation = request.get("operation")
    if operation == "segment-sat":
        return segment_sat_command(request)
    if operation == "docling-import":
        return docling_import(request)
    if operation == "sat-segment":
        return sat_segment(request)
    if operation == "compare":
        return compare(request)
    if operation == "opinion":
        return opinion_command(request)
    if operation in ("stamp", "snapshot", "negotiation", "ledger"):
        return metadata_command(operation, request)
    source, parts = read_package(request.get("path"))
    if operation in ("read", "verify"):
        return {"ok": True, **inspect_comments(parts)}
    if operation != "write":
        raise ValueError("operation 只允许 write/read/verify/compare/opinion")
    result = write_comments(parts, request)
    path = write_package(parts, source, request.get("output_path"))
    return {"ok": True, "path": path, "date_policy": "caller" if "date" in request else "fixed_metadata", **result}


if __name__ == "__main__":
    # P03-W09：--selfcheck 受管环境自检（检查入口指定；沿 docx_worker._selfcheck 拦截样板）。
    if "--selfcheck" in sys.argv[1:]:
        try:
            _meta_selfcheck()
            raise SystemExit(0)
        except SystemExit:
            raise
        except Exception as error:
            print(json.dumps({"ok": False, "error": str(error), "status": 503}, ensure_ascii=False))
            raise SystemExit(1)
    # P06-W04：可选 SaT 分段入口（不带 --segment-sat 时以下路径与现状逐字节一致）。
    if "--segment-sat" in sys.argv[1:]:
        try:
            raise SystemExit(_segment_sat_cli(sys.argv[1:]))
        except SystemExit:
            raise
        except Exception as error:
            print(json.dumps({"ok": False, "code": "sat_unavailable", "error": str(error), "status": 503}, ensure_ascii=False))
            raise SystemExit(1)
    try:
        request = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        result = main(request)
        code = 0
    except Exception as error:
        result = {"ok": False, "error": str(error), "status": 404 if isinstance(error, FileNotFoundError) else 400}
        code = 1
    Path(sys.argv[2]).write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    raise SystemExit(code)
