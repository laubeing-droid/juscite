"""P03-W09: DOCX metadata parts (stamp/snapshot/negotiation/ledger) via python-docx OPC."""
import base64
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
from xml.dom import Node, minidom
from xml.etree import ElementTree

from py_workers.review_ooxml import parse_xml, read_package, required_string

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
META_STAMP_KEYS = {"status": "JusciteReviewStatus", "by": "JusciteReviewedBy", "at": "JusciteReviewedAt", "type": "JusciteContractType"}
META_LEGACY_STAMP_KEYS = {"status": "VaquillReviewStatus", "by": "VaquillReviewedBy", "at": "VaquillReviewedAt", "type": "VaquillContractType"}


def meta_docx_module():
    try:
        from docx.opc.constants import CONTENT_TYPE as CT
        from docx.opc.constants import RELATIONSHIP_TYPE as RT
        from docx.opc.package import OpcPackage
        from docx.opc.packuri import PackURI
        from docx.opc.part import Part
    except ImportError:
        raise ValueError("python-docx 未安装（受管 Office 运行时缺件）：DOCX 部件读写不可用，其余文书路径不受影响") from None
    return OpcPackage, Part, PackURI, RT, CT


def meta_root_ns(blob):
    try:
        root = ElementTree.fromstring(blob)
    except Exception:
        return None
    return root.tag[1:root.tag.index("}")] if root.tag.startswith("{") else ""


def meta_read_custom_xml(package, content_type, ns_list):
    parts = [p for p in package.iter_parts() if p.content_type == content_type and meta_root_ns(p.blob) in ns_list]
    return (True, parts[0].blob.decode("utf-8")) if parts else (False, None)


def meta_upsert_custom_xml(package, content_type, part_cls, pack_uri, rel_type, ns_list, xml_bytes):
    for rel_id, rel in list(package.rels.items()):
        try:
            target = rel.target_part
        except Exception:
            continue
        if target.content_type == content_type and meta_root_ns(target.blob) in ns_list:
            del package.rels[rel_id]
    taken = {str(p.partname) for p in package.iter_parts()}
    index = 1
    while f"/customXml/item{index}.xml" in taken:
        index += 1
    part = part_cls(pack_uri(f"/customXml/item{index}.xml"), content_type, xml_bytes, package)
    package.rels.add_relationship(rel_type, part, package.rels._next_rId)
    return f"/customXml/item{index}.xml"


def meta_properties_part(package, content_type):
    return next((p for p in package.iter_parts() if p.content_type == content_type), None)


def meta_properties_of(blob):
    if blob is None:
        return {}
    document = parse_xml(blob)
    values = {}
    for node in document.getElementsByTagNameNS(META_PROPS_NS, "property"):
        values[node.getAttribute("name")] = "".join(
            c.firstChild.data if c.firstChild else "" for c in node.childNodes if c.nodeType == Node.ELEMENT_NODE
        )
    return values


def meta_upsert_property(package, content_type, part_cls, pack_uri, rel_type, name, value):
    capped = str(value)[:255]
    part = meta_properties_part(package, content_type)
    document = parse_xml(part.blob) if part is not None else minidom.parseString(
        f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Properties xmlns="{META_PROPS_NS}" xmlns:vt="{META_PROPS_VT}"/>'
    )
    prefix = document.documentElement.prefix or ""
    prop_tag = f"{prefix}:property" if prefix else "property"
    existing = [n for n in document.getElementsByTagNameNS(META_PROPS_NS, "property") if n.getAttribute("name") == name]
    if existing:
        node = existing[0]
    else:
        pids = [int(n.getAttribute("pid")) for n in document.getElementsByTagNameNS(META_PROPS_NS, "property") if str(n.getAttribute("pid")).isdigit()]
        node = document.createElementNS(META_PROPS_NS, prop_tag)
        node.setAttribute("fmtid", META_PROPS_FMTID)
        node.setAttribute("pid", str(max(pids, default=1) + 1))
        node.setAttribute("name", name)
        document.documentElement.appendChild(node)
    while node.firstChild:
        node.removeChild(node.firstChild)
    vnode = document.createElementNS(META_PROPS_VT, "vt:lpwstr")
    vnode.appendChild(document.createTextNode(capped))
    node.appendChild(vnode)
    blob = document.toxml(encoding="utf-8")
    if part is None:
        package.rels.add_relationship(rel_type, part_cls(pack_uri("/docProps/custom.xml"), content_type, blob, package), package.rels._next_rId)
    else:
        part._blob = blob
    return name


def meta_stable_stringify(value):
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
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + meta_stable_stringify(value[k]) for k in sorted(value)) + "}"
    raise ValueError("台账值类型不可稳定序列化")


def meta_compute_integrity(ledger):
    payload = {k: v for k, v in ledger.items() if k != "integrity"}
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
        OpcPackage.open(temporary)
        if verify is not None:
            verify(temporary)
        os.replace(temporary, output)
    finally:
        if os.path.exists(temporary):
            os.unlink(temporary)
    return str(output)


def _stamp_command(action, request, package, source, opc):
    _, Part, PackURI, RT, CT = opc
    if action == "read":
        part = meta_properties_part(package, CT.OFC_CUSTOM_PROPERTIES)
        props = meta_properties_of(part.blob if part is not None else None)
        shape = lambda m: {"status": props.get(m["status"], ""), "by": props.get(m["by"], ""), "at": props.get(m["at"], ""), "contractType": props.get(m["type"], "")}
        juscite, legacy = shape(META_STAMP_KEYS), shape(META_LEGACY_STAMP_KEYS)
        return {"ok": True, "present": bool(props), "properties": props, "juscite": juscite, "legacy": legacy,
                "source": "juscite" if juscite.get("status") else ("legacy" if legacy.get("status") else None)}
    if action == "props-write":
        prop = request.get("property") or {}
        written = meta_upsert_property(package, CT.OFC_CUSTOM_PROPERTIES, Part, PackURI, RT.CUSTOM_PROPERTIES, required_string(prop.get("key"), "属性名"), str(prop.get("value", "")))
        return {"ok": True, "written": written, "path": meta_save_package(package, source, request.get("output_path"))}
    if action != "write":
        raise ValueError("stamp action 只允许 write/props-write/read")
    stamp = request.get("stamp")
    if not isinstance(stamp, dict) or not str(stamp.get("status", "")).strip():
        raise ValueError("stamp.write 需要 stamp.status")
    raw = {k: str(stamp.get(k, "")).strip() for k in ("status", "by", "at", "contractType")}
    payload = {"status": raw["status"], "at": raw["at"] or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}
    if raw["by"]:
        payload["by"] = raw["by"]
    if raw["contractType"]:
        payload["type"] = raw["contractType"]
    written = [meta_upsert_property(package, CT.OFC_CUSTOM_PROPERTIES, Part, PackURI, RT.CUSTOM_PROPERTIES, name, payload[short])
               for short, name in META_STAMP_KEYS.items() if short in payload]
    return {"ok": True, "written": written, "path": meta_save_package(package, source, request.get("output_path"))}


def _ledger_command(action, request, package, source, opc):
    OpcPackage, Part, PackURI, RT, CT = opc
    if action == "read":
        present, xml = meta_read_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, META_NS_FAMILIES["ledger"])
        return {"ok": True, "present": present, "xml": xml, "ledger": meta_ledger_from_xml(xml) if present else None}
    if action == "write":
        xml = request.get("xml")
        if not isinstance(xml, str) or not xml.strip():
            raise ValueError("ledger.write 需要 xml（JS 端 ledgerToXml 产物）")
        partname = meta_upsert_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, Part, PackURI, RT.CUSTOM_XML, META_NS_FAMILIES["ledger"], xml.encode("utf-8"))
        return {"ok": True, "partname": partname, "path": meta_save_package(package, source, request.get("output_path"))}
    if action == "check":
        present, xml = meta_read_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, META_NS_FAMILIES["ledger"])
        if not present:
            return {"ok": True, "present": False, "integrity_state": "not_present"}
        ledger = meta_ledger_from_xml(xml)
        if ledger is None:
            return {"ok": True, "present": True, "ledger": None, "integrity_state": "unknown"}
        state = "unknown" if not ledger.get("integrity") else ("verified" if meta_compute_integrity(ledger) == ledger["integrity"] else "modified")
        return {"ok": True, "present": True, "ledger": ledger, "integrity_state": state}
    if action != "append":
        raise ValueError("ledger action 只允许 append/check/read")
    entries = request.get("entries")
    if not isinstance(entries, list) or not all(isinstance(e, dict) for e in entries) or not entries:
        raise ValueError("ledger.append 需要 entries（非空事件对象数组）")
    present, xml = meta_read_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, META_NS_FAMILIES["ledger"])
    ledger = meta_ledger_from_xml(xml) if present else {"version": 1, "status": "pending_signoff", "requiredLevel": None, "dealBreakerCount": 0, "summary": "", "reasons": [], "events": []}
    ledger.setdefault("events", [])
    for entry in entries:
        if not str(entry.get("at", "")).strip() or not str(entry.get("actor", "")).strip() or not str(entry.get("action", "")).strip():
            raise ValueError("台账事件需要 at/actor/action（note 可选）")
        ledger["events"].append({k: entry[k] for k in ("at", "actor", "action", "note") if entry.get(k) is not None})
    if str(request.get("status", "")).strip():
        ledger["status"] = str(request["status"]).strip()
    ledger["integrity"] = meta_compute_integrity(ledger)
    partname = meta_upsert_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, Part, PackURI, RT.CUSTOM_XML, META_NS_FAMILIES["ledger"], meta_ledger_to_xml(ledger).encode("utf-8"))

    def verify_published(temp_path):
        _, reread_xml = meta_read_custom_xml(OpcPackage.open(temp_path), CT.OFC_CUSTOM_XML_PROPERTIES, META_NS_FAMILIES["ledger"])
        reread = meta_ledger_from_xml(reread_xml)
        if reread is None or reread.get("integrity") != ledger["integrity"]:
            raise ValueError("台账回读校验失败：写入 part 与预期不一致，产物已拒绝")

    return {"ok": True, "partname": partname, "ledger": ledger, "integrity_state": "verified",
            "path": meta_save_package(package, source, request.get("output_path"), verify=verify_published)}


def metadata_command(operation, request):
    opc = meta_docx_module()
    OpcPackage, Part, PackURI, RT, CT = opc
    action = request.get("action")
    source, _ = read_package(request.get("path"))
    package = OpcPackage.open(str(source))
    if operation == "stamp":
        return _stamp_command(action, request, package, source, opc)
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
        partname = meta_upsert_custom_xml(package, CT.OFC_CUSTOM_XML_PROPERTIES, Part, PackURI, RT.CUSTOM_XML, META_NS_FAMILIES[operation], xml.encode("utf-8"))
        return {"ok": True, "partname": partname, "path": meta_save_package(package, source, request.get("output_path"))}
    return _ledger_command(action, request, package, source, opc)


def meta_selfcheck():
    meta_docx_module()
    print(json.dumps({"ok": True, "python-docx": "ok", "commands": ["stamp", "snapshot", "negotiation", "ledger", "opinion"]}, ensure_ascii=False))
