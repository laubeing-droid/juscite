"""Plugin-owned deterministic OOXML comments and contract comparison (stdlib only)."""
import difflib
import importlib.util
from datetime import datetime
import json
import os
from pathlib import Path
import posixpath
import re
import sys
import tempfile
from xml.dom import Node, minidom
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
            skipped.append({"index": position, "id": duplicate["id"], "reason": "already_applied"})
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
        applied.append({"index": position, "id": cid, "anchor": anchor})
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


def compare(request):
    def content(key, path_key):
        if key in request:
            return required_string(request[key], key).replace("\r\n", "\n")
        _, parts = read_package(request.get(path_key))
        return "\n".join(text_content(p) for p in paragraphs(parse_xml(parts["word/document.xml"])))
    before, after = content("before_text", "before_path"), content("after_text", "after_path")
    old, new = before.split("\n"), after.split("\n")
    changes = []
    for kind, a, b, c, d in difflib.SequenceMatcher(None, old, new, autojunk=False).get_opcodes():
        if kind != "equal":
            changes.append({"kind": kind, "before_range": [a+1, b], "after_range": [c+1, d], "before": old[a:b], "after": new[c:d]})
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


def main(request):
    operation = request.get("operation")
    if operation == "docling-import":
        return docling_import(request)
    if operation == "sat-segment":
        return sat_segment(request)
    if operation == "compare":
        return compare(request)
    source, parts = read_package(request.get("path"))
    if operation in ("read", "verify"):
        return {"ok": True, **inspect_comments(parts)}
    if operation != "write":
        raise ValueError("operation 只允许 write/read/verify/compare")
    result = write_comments(parts, request)
    path = write_package(parts, source, request.get("output_path"))
    return {"ok": True, "path": path, "date_policy": "caller" if "date" in request else "fixed_metadata", **result}


if __name__ == "__main__":
    try:
        request = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
        result = main(request)
        code = 0
    except Exception as error:
        result = {"ok": False, "error": str(error), "status": 404 if isinstance(error, FileNotFoundError) else 400}
        code = 1
    Path(sys.argv[2]).write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    raise SystemExit(code)
